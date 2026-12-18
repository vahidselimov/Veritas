using System;
using System.Collections.Generic;
using System.Data;
using System.Diagnostics;
using System.Globalization;
using System.Linq;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Pgvector;
using Veritas.Core.Domain.Entities;
using Veritas.Core.Domain.Interfaces;
using Veritas.Core.Infrastructure.Data;

namespace Veritas.Core.Infrastructure.Services
{
    /// <summary>
    /// Deterministic Reciprocal Rank Fusion (RRF k=60) combining exact dense pgvector cosine similarity
    /// with sparse PostgreSQL tsvector BM25 length-normalized ranking (ts_rank_cd normalization=32).
    /// </summary>
    public static class RrfFusionEngine
    {
        public const int DefaultRrfK = 60;
        public const int DefaultSourceLimit = 5;
        public const int MaxSourceLimit = 10;

        public sealed record RankedEntry(
            DocumentChunk Chunk,
            string DocumentName,
            int Rank,
            double Score);

            /// <summary>Numbers entries by score; ties follow document order, so a ranking never depends on row order.</summary>
            public static List<RankedEntry> RankByScore(IEnumerable<RankedEntry> entries) => entries
                .OrderByDescending(e => e.Score)
                .ThenBy(e => e.Chunk.PageNumber)
                .ThenBy(e => e.Chunk.ChunkIndex)
                .Select((e, i) => e with { Rank = i + 1 })
                .ToList();

        public static (double DenseWeight, double SparseWeight) NormalizeWeights(double rawDenseWeight)
        {
            double normalized = rawDenseWeight > 1.0 ? rawDenseWeight / 100.0 : rawDenseWeight;
            double dense = Math.Clamp(normalized, 0.0, 1.0);
            double sparse = Math.Round(1.0 - dense, 4);
            return (Math.Round(dense, 4), sparse);
        }

        public static List<SearchCandidate> Fuse(
            IReadOnlyList<RankedEntry> denseResults,
            IReadOnlyList<RankedEntry> sparseResults,
            double rawDenseWeight = 0.65,
            int topK = 40,
            int rrfK = DefaultRrfK,
            Func<DocumentChunk, double>? lexicalTrust = null)
        {
            var (wDense, wSparse) = NormalizeWeights(rawDenseWeight);
            int effectiveK = Math.Max(1, topK);

            var merged = new Dictionary<Guid, SearchCandidate>();

            foreach (var d in denseResults)
            {
                if (!merged.TryGetValue(d.Chunk.Id, out var cand))
                {
                    cand = new SearchCandidate
                    {
                        Chunk = d.Chunk,
                        DocumentName = d.DocumentName,
                    };
                    merged[d.Chunk.Id] = cand;
                }

                cand.DenseScore = Math.Round(d.Score, 6);
                cand.DenseRank = d.Rank;
            }

            foreach (var s in sparseResults)
            {
                if (!merged.TryGetValue(s.Chunk.Id, out var cand))
                {
                    cand = new SearchCandidate
                    {
                        Chunk = s.Chunk,
                        DocumentName = s.DocumentName,
                    };
                    merged[s.Chunk.Id] = cand;
                }

                cand.SparseScore = Math.Round(s.Score, 6);
                cand.SparseRank = s.Rank;
            }

            foreach (var cand in merged.Values)
            {
                double denseTerm = cand.DenseRank.HasValue && wDense > 0.0
                    ? wDense / (rrfK + cand.DenseRank.Value)
                    : 0.0;
                double sparseTerm = cand.SparseRank.HasValue && wSparse > 0.0
                    ? wSparse * (lexicalTrust?.Invoke(cand.Chunk) ?? 1.0) / (rrfK + cand.SparseRank.Value)
                    : 0.0;

                cand.RrfScore = Math.Round(denseTerm + sparseTerm, 8);
                cand.FinalScore = cand.RrfScore;
            }

            return merged.Values
                .Where(c => c.RrfScore > 0.0)
                .OrderByDescending(c => c.RrfScore)
                .ThenByDescending(c => Math.Max(c.DenseScore, c.SparseScore))
                .ThenBy(c => c.Chunk.PageNumber)
                .ThenBy(c => c.Chunk.ChunkIndex)
                .Take(effectiveK)
                .ToList();
        }

        /// <summary>
        /// Reranks the whole fused pool and only then cuts to topK, so the reranker can promote
        /// passages that RRF alone would have dropped. With vectors that carry meaning, shared words count only as far
        /// as the passage holds the words of the question: one common word must not outvote the meaning.
        /// </summary>
        public static List<SearchCandidate> RankCandidates(
            IReadOnlyList<RankedEntry> denseResults,
            IReadOnlyList<RankedEntry> sparseResults,
            string query,
            double rawDenseWeight = 0.65,
            int topK = 40,
            int rrfK = DefaultRrfK,
            bool enableRerank = true,
            bool semanticVectors = false)
        {
            // Without vector results, as with a weight of zero, words are all there is.
            bool weighWords = semanticVectors && denseResults.Count > 0 && NormalizeWeights(rawDenseWeight).DenseWeight > 0.0;
            Func<DocumentChunk, double>? lexicalTrust = null;
            if (weighWords)
            {
                var queryTerms = ExtractQueryTerms((query ?? string.Empty).ToLowerInvariant());
                lexicalTrust = chunk =>
                {
                    var words = RerankTokenRegex.Matches((chunk.Content ?? string.Empty).ToLowerInvariant()).Select(m => m.Value).ToHashSet(StringComparer.Ordinal);
                    return LexicalTrust(queryTerms.Count(words.Contains), queryTerms.Count);
                };
            }

            var pool = Fuse(denseResults, sparseResults, rawDenseWeight, denseResults.Count + sparseResults.Count, rrfK, lexicalTrust);
            return ApplySecondStageRerank(pool, query ?? string.Empty, enableRerank, weighWords).Take(Math.Max(1, topK)).ToList();
        }

        /// <summary>The square of the share of question words found in the passage. Synced with lexicalTrust in hybrid-search.ts.</summary>
        private static double LexicalTrust(int matched, int queryTerms) =>
            queryTerms == 0 ? 0.0 : Math.Pow((double)matched / queryTerms, 2);

        /// <summary>
        /// Picks the passages an answer may cite: best ranked first, without page furniture or repeated text.
        /// </summary>
        public static List<SearchCandidate> SelectFinalSources(
            IReadOnlyList<SearchCandidate> ranked,
            int limit = DefaultSourceLimit)
        {
            var seen = new HashSet<string>(StringComparer.Ordinal);
            return ranked
                .Where(c => !string.Equals(c.Chunk.BlockType?.Trim(), "header_footer", StringComparison.OrdinalIgnoreCase))
                .Where(c => seen.Add(Regex.Replace((c.Chunk.Content ?? string.Empty).Trim().ToLowerInvariant(), @"\s+", " ")))
                .Take(Math.Clamp(limit, 1, MaxSourceLimit))
                .ToList();
        }

        private static readonly Regex RerankTokenRegex = new("[a-z0-9]{2,}", RegexOptions.Compiled);

        /// <summary>Question words and fillers that carry no topic. Synced with STOP_WORDS in hybrid-search.ts.</summary>
        private static readonly HashSet<string> StopWords = new(
            ("an and are as at be by can do does for from how if in is it its of on " +
             "or that the their this to was what when where which who why will with you your").Split(' '),
            StringComparer.Ordinal);

        /// <summary>Distinct query terms without stop words; a query made only of stop words keeps them all.</summary>
        private static List<string> ExtractQueryTerms(string lowerQuery)
        {
            var terms = RerankTokenRegex.Matches(lowerQuery).Select(m => m.Value).Distinct(StringComparer.Ordinal).ToList();
            return WithoutStopWords(terms);
        }

        /// <summary>Removes stop words unless nothing else would be left.</summary>
        internal static List<string> WithoutStopWords(List<string> terms)
        {
            var content = terms.Where(t => !StopWords.Contains(t)).ToList();
            return content.Count > 0 ? content : terms;
        }

        public static List<SearchCandidate> ApplySecondStageRerank(
            List<SearchCandidate> candidates,
            string query,
            bool enableRerank = true,
            bool weighWords = false)
        {
            if (candidates.Count == 0) return candidates;

            string safeLower = Regex.Replace((query ?? string.Empty).Trim().ToLowerInvariant(), @"\s+", " ");
            var queryTerms = ExtractQueryTerms(safeLower);

            double maxRrf = candidates.Max(c => c.RrfScore);
            if (maxRrf <= 0.0) maxRrf = 1.0;

            foreach (var cand in candidates)
            {
                string contentLower = Regex.Replace((cand.Chunk.Content ?? string.Empty).ToLowerInvariant(), @"\s+", " ");
                var docTokens = RerankTokenRegex.Matches(contentLower).Select(m => m.Value).ToList();
                var docSet = new HashSet<string>(docTokens, StringComparer.Ordinal);

                var matched = queryTerms.Where(t => docSet.Contains(t)).ToList();
                cand.MatchedTerms = matched;

                double coverageScore = queryTerms.Count > 0
                    ? 0.25 * ((double)matched.Count / queryTerms.Count)
                    : 0.0;

                double phraseScore = 0.0;
                if (queryTerms.Count > 1 && !string.IsNullOrEmpty(safeLower))
                {
                    if (contentLower.Contains(safeLower, StringComparison.Ordinal))
                    {
                        phraseScore = 0.35;
                    }
                    else
                    {
                        // Pairs come from the original wording, so "rate of change" still counts.
                        var words = RerankTokenRegex.Matches(safeLower).Select(m => m.Value).ToList();
                        var bigrams = words.Zip(words.Skip(1))
                            .Where(p => !StopWords.Contains(p.First) || !StopWords.Contains(p.Second))
                            .Select(p => $"{p.First} {p.Second}")
                            .Distinct(StringComparer.Ordinal)
                            .ToList();
                        if (bigrams.Count > 0)
                        {
                            int bigramHits = bigrams.Count(b => contentLower.Contains(b, StringComparison.Ordinal));
                            phraseScore = 0.25 * ((double)bigramHits / bigrams.Count);
                        }
                    }
                }
                else if (matched.Count == 1)
                {
                    phraseScore = 0.15;
                }

                double proximityScore = 0.0;
                if (matched.Count >= 2)
                {
                    var matchedSet = new HashSet<string>(matched, StringComparer.Ordinal);
                    var positions = new Dictionary<string, int>(StringComparer.Ordinal);
                    int minSpan = int.MaxValue;
                    for (int idx = 0; idx < docTokens.Count; idx++)
                    {
                        string tok = docTokens[idx];
                        if (!matchedSet.Contains(tok)) continue;
                        positions[tok] = idx;
                        if (positions.Count == matchedSet.Count)
                        {
                            int span = idx - positions.Values.Min() + 1;
                            if (span < minSpan) minSpan = span;
                        }
                    }
                    if (minSpan < int.MaxValue)
                    {
                        int extraGap = Math.Max(0, minSpan - matched.Count);
                        proximityScore = 0.30 / (1.0 + extraGap * 0.20);
                    }
                }
                else if (matched.Count == 1)
                {
                    proximityScore = 0.10;
                }

                string blockType = (cand.Chunk.BlockType ?? "paragraph").Trim().ToLowerInvariant();
                // Next to vectors that carry meaning, a bonus for headings only pushes the passage that answers behind its title.
                double structuralPrior = blockType switch
                {
                    not "header_footer" when weighWords => 0.06,
                    "heading" => 0.10,
                    "equation" or "table" or "code" or "caption" => 0.09,
                    "header_footer" => 0.0,
                    _ => 0.06,
                };

                double trust = weighWords ? LexicalTrust(matched.Count, queryTerms.Count) : 1.0;
                cand.RerankScore = Math.Round(
                    Math.Clamp(trust * (coverageScore + phraseScore + proximityScore) + structuralPrior, 0.0, 1.0),
                    6);

                double normalizedRrf = cand.RrfScore / maxRrf;
                cand.FinalScore = enableRerank
                    ? Math.Round(0.60 * normalizedRrf + 0.40 * cand.RerankScore, 6)
                    : Math.Round(normalizedRrf, 6);
            }

            if (!enableRerank)
            {
                return candidates;
            }

            return candidates
                .OrderByDescending(c => c.FinalScore)
                .ThenByDescending(c => c.RrfScore)
                .ThenBy(c => c.Chunk.PageNumber)
                .ThenBy(c => c.Chunk.ChunkIndex)
                .ToList();
        }
    }

    public class HybridSearchService : IHybridSearchService
    {
        private static readonly Regex AlnumTokenRegex = new("[a-zA-Z0-9]{2,}", RegexOptions.Compiled);

        private readonly VeritasDbContext _context;
        private readonly IEmbeddingProvider _embeddingProvider;
        private readonly IEmbeddingIndexer _indexer;

        public HybridSearchService(
            VeritasDbContext context,
            IEmbeddingProvider embeddingProvider,
            IEmbeddingIndexer indexer)
        {
            _context = context;
            _embeddingProvider = embeddingProvider;
            _indexer = indexer;
        }

        public async Task<List<SearchCandidate>> SearchAsync(
            string query,
            float[] queryEmbedding,
            double denseWeight = 0.65,
            int topK = 40,
            CancellationToken cancellationToken = default)
        {
            var res = await SearchDetailedAsync(
                query,
                queryEmbedding,
                denseWeight,
                topK,
                documentId: null,
                blockTypes: null,
                enableRerank: true,
                rrfK: RrfFusionEngine.DefaultRrfK,
                cancellationToken: cancellationToken);
            return res.Candidates;
        }

        public async Task<HybridSearchResponse> SearchDetailedAsync(
            string query,
            float[]? queryEmbedding = null,
            double denseWeight = 0.65,
            int topK = 40,
            Guid? documentId = null,
            IReadOnlyCollection<string>? blockTypes = null,
            bool enableRerank = true,
            int rrfK = RrfFusionEngine.DefaultRrfK,
            int sourceLimit = RrfFusionEngine.DefaultSourceLimit,
            IReadOnlyCollection<Guid>? documentIds = null,
            Guid? userId = null,
            CancellationToken cancellationToken = default)
        {
            var sw = Stopwatch.StartNew();
            var (wDense, wSparse) = RrfFusionEngine.NormalizeWeights(denseWeight);
            int boundedTopK = Math.Clamp(topK, 1, 200);
            int boundedRrfK = Math.Clamp(rrfK, 10, 200);
            int poolSize = Math.Clamp(boundedTopK * 2, 40, 250);

            string safeQuery = query?.Trim() ?? string.Empty;
            float[]? effectiveVec = null;
            string semanticStatus = _indexer.Pending > 0 ? "indexing" : "ready";
            if (wDense > 0.0)
            {
                effectiveVec = queryEmbedding != null && queryEmbedding.Length == DeterministicEmbeddingService.EmbeddingDimensions
                    ? queryEmbedding
                    : await _embeddingProvider.EmbedTextAsync(safeQuery, cancellationToken);
                if (effectiveVec == null)
                {
                    // The model does not answer, so this search uses words alone.
                    (wDense, wSparse) = (0.0, 1.0);
                    semanticStatus = "unavailable";
                }
            }

            var normalizedBlockTypes = blockTypes?
                .Where(b => !string.IsNullOrWhiteSpace(b))
                .Select(b => b.Trim().ToLowerInvariant())
                .Distinct(StringComparer.Ordinal)
                .ToArray();

            // A chosen set of documents wins over the single-document scope.
            Guid[]? documentFilter = documentIds is { Count: > 0 }
                ? documentIds.Distinct().ToArray()
                : documentId.HasValue ? new[] { documentId.Value } : null;

            var conn = _context.Database.GetDbConnection();
            bool shouldClose = conn.State != ConnectionState.Open;
            if (shouldClose)
            {
                await conn.OpenAsync(cancellationToken);
            }

            var denseResults = new List<RrfFusionEngine.RankedEntry>();
            var sparseResults = new List<RrfFusionEngine.RankedEntry>();

            try
            {
                if (effectiveVec != null)
                {
                    denseResults = await QueryDenseExactAsync(
                        conn,
                        effectiveVec,
                        _embeddingProvider.ProviderName,
                        poolSize,
                        documentFilter,
                        normalizedBlockTypes,
                        userId,
                        cancellationToken);
                }

                if (wSparse > 0.0 && !string.IsNullOrWhiteSpace(safeQuery))
                {
                    sparseResults = await QuerySparseTsvectorAsync(
                        conn,
                        safeQuery,
                        poolSize,
                        documentFilter,
                        normalizedBlockTypes,
                        userId,
                        cancellationToken);
                }
            }
            finally
            {
                if (shouldClose)
                {
                    await conn.CloseAsync();
                }
            }

            var ranked = RrfFusionEngine.RankCandidates(
                denseResults,
                sparseResults,
                safeQuery,
                wDense,
                boundedTopK,
                boundedRrfK,
                enableRerank,
                _embeddingProvider.IsSemantic);
            var sources = RrfFusionEngine.SelectFinalSources(ranked, sourceLimit);

            sw.Stop();

            int totalConsidered = denseResults
                .Select(d => d.Chunk.Id)
                .Union(sparseResults.Select(s => s.Chunk.Id))
                .Count();

            return new HybridSearchResponse
            {
                Query = safeQuery,
                EffectiveDenseWeight = wDense,
                EffectiveSparseWeight = wSparse,
                RrfK = boundedRrfK,
                TopK = boundedTopK,
                Engine = $"pgvector-exact+tsvector-rrf ({_embeddingProvider.ProviderName})",
                SemanticStatus = semanticStatus,
                Reranked = enableRerank,
                RerankerModel = enableRerank ? "veritas-cross-proximity-v1" : "disabled",
                LookupMs = Math.Round(sw.Elapsed.TotalMilliseconds, 3),
                TotalCandidatesConsidered = totalConsidered,
                Candidates = ranked,
                SourceChunkIds = sources.Select(s => s.Chunk.Id).ToList(),
            };
        }

        public static string BuildVectorLiteral(float[] vector) =>
            "[" + string.Join(",", vector.Select(v => v.ToString("G9", CultureInfo.InvariantCulture))) + "]";

        public static string BuildOrTsQueryText(string rawQuery)
        {
            if (string.IsNullOrWhiteSpace(rawQuery)) return string.Empty;
            var all = AlnumTokenRegex.Matches(rawQuery.ToLowerInvariant())
                .Select(m => m.Value)
                .Distinct(StringComparer.Ordinal)
                .ToList();
            var tokens = RrfFusionEngine.WithoutStopWords(all).Take(16).ToList();
            return string.Join(" | ", tokens);
        }

        private static async Task<List<RrfFusionEngine.RankedEntry>> QueryDenseExactAsync(
            System.Data.Common.DbConnection conn,
            float[] vector,
            string model,
            int poolSize,
            Guid[]? documentIds,
            string[]? blockTypes,
            Guid? userId,
            CancellationToken ct)
        {
            await using var cmd = conn.CreateCommand();
            var docClause = documentIds != null ? " AND c.document_id = ANY(@docIds)" : string.Empty;
            var blockClause = blockTypes != null && blockTypes.Length > 0
                ? " AND LOWER(c.block_type) = ANY(@blockTypes)"
                : string.Empty;

            // "+ 0" keeps PostgreSQL off the HNSW index. On the built-in hashed vectors that index returned 23% of the
            // true ten nearest passages at 10,000 passages and 8% at 50,000 (npm run eval:performance).
            cmd.CommandText = $@"
                SELECT c.id, c.document_id, d.name, c.chunk_index, c.page_number, c.column_index,
                       c.reading_order, c.char_start_index, c.char_end_index, c.block_type,
                       c.content, c.bbox::text, c.line_bboxes::text, c.token_count, c.created_at,
                       GREATEST(0.0, 1.0 - nearest.distance) AS dense_score
                FROM (
                    SELECT c.id, (c.embedding <=> CAST(@qvec AS vector(1536))) + 0 AS distance
                    FROM document_chunks c
                    WHERE c.embedding IS NOT NULL AND c.embedding_model = @model
                      {DocumentAccess.SqlClause(userId)}
                      {docClause}
                      {blockClause}
                    ORDER BY distance ASC
                    LIMIT @pool
                ) nearest
                INNER JOIN document_chunks c ON c.id = nearest.id
                INNER JOIN documents d ON d.id = c.document_id
                ORDER BY nearest.distance ASC";

            AddParam(cmd, "@qvec", BuildVectorLiteral(vector));
            AddParam(cmd, "@model", model);
            AddParam(cmd, "@pool", poolSize);
            if (userId != null) AddParam(cmd, "@userId", userId.Value);
            if (documentIds != null) AddParam(cmd, "@docIds", documentIds);
            if (blockTypes != null && blockTypes.Length > 0) AddParam(cmd, "@blockTypes", blockTypes);

            var list = new List<RrfFusionEngine.RankedEntry>();
            int rank = 1;
            await using var reader = await cmd.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct))
            {
                var chunk = ReadChunkRow(reader, out string docName);
                double score = reader.IsDBNull(15) ? 0.0 : reader.GetDouble(15);
                list.Add(new RrfFusionEngine.RankedEntry(chunk, docName, rank++, score));
            }
            return RrfFusionEngine.RankByScore(list);
        }

        /// <summary>
        /// ts_rank_cd reads every word position and costs about ten times more than ts_rank, so on a large corpus
        /// it only scores the passages ts_rank puts first. With fewer matches than this the ranking is exact.
        /// </summary>
        private const int LexicalShortlist = 2000;

        private static async Task<List<RrfFusionEngine.RankedEntry>> QuerySparseTsvectorAsync(
            System.Data.Common.DbConnection conn,
            string rawQuery,
            int poolSize,
            Guid[]? documentIds,
            string[]? blockTypes,
            Guid? userId,
            CancellationToken ct)
        {
            string orQuery = BuildOrTsQueryText(rawQuery);
            if (string.IsNullOrEmpty(orQuery))
            {
                return new List<RrfFusionEngine.RankedEntry>();
            }

            await using var cmd = conn.CreateCommand();
            var docClause = documentIds != null ? " AND c.document_id = ANY(@docIds)" : string.Empty;
            var blockClause = blockTypes != null && blockTypes.Length > 0
                ? " AND LOWER(c.block_type) = ANY(@blockTypes)"
                : string.Empty;

            cmd.CommandText = $@"
                WITH q AS (
                    SELECT
                        to_tsquery('english', @orQuery) AS or_tsq,
                        websearch_to_tsquery('english', @rawQuery) AS exact_tsq
                )
                SELECT c.id, c.document_id, d.name, c.chunk_index, c.page_number, c.column_index,
                       c.reading_order, c.char_start_index, c.char_end_index, c.block_type,
                       c.content, c.bbox::text, c.line_bboxes::text, c.token_count, c.created_at,
                       (
                         ts_rank_cd(c.search_tsv, q.or_tsq, 32)
                         + CASE WHEN numnode(q.exact_tsq) > 0 AND c.search_tsv @@ q.exact_tsq
                                THEN ts_rank_cd(c.search_tsv, q.exact_tsq, 32) * 1.5
                                ELSE 0.0
                           END
                       ) AS sparse_score
                FROM (
                    SELECT c.id
                    FROM document_chunks c
                    WHERE c.search_tsv @@ to_tsquery('english', @orQuery)
                      {DocumentAccess.SqlClause(userId)}
                      {docClause}
                      {blockClause}
                    ORDER BY (c.search_tsv @@ websearch_to_tsquery('english', @rawQuery)) DESC,
                             ts_rank(c.search_tsv, to_tsquery('english', @orQuery), 32) DESC,
                             c.page_number ASC, c.chunk_index ASC
                    LIMIT {LexicalShortlist}
                ) shortlist
                INNER JOIN document_chunks c ON c.id = shortlist.id
                INNER JOIN documents d ON d.id = c.document_id
                CROSS JOIN q
                ORDER BY sparse_score DESC, c.page_number ASC, c.chunk_index ASC
                LIMIT @pool";

            AddParam(cmd, "@orQuery", orQuery);
            AddParam(cmd, "@rawQuery", rawQuery);
            AddParam(cmd, "@pool", poolSize);
            if (userId != null) AddParam(cmd, "@userId", userId.Value);
            if (documentIds != null) AddParam(cmd, "@docIds", documentIds);
            if (blockTypes != null && blockTypes.Length > 0) AddParam(cmd, "@blockTypes", blockTypes);

            var list = new List<RrfFusionEngine.RankedEntry>();
            int rank = 1;
            await using var reader = await cmd.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct))
            {
                var chunk = ReadChunkRow(reader, out string docName);
                double score = reader.IsDBNull(15) ? 0.0 : reader.GetDouble(15);
                list.Add(new RrfFusionEngine.RankedEntry(chunk, docName, rank++, score));
            }
            return list;
        }

        private static DocumentChunk ReadChunkRow(System.Data.Common.DbDataReader reader, out string docName)
        {
            docName = reader.IsDBNull(2) ? string.Empty : reader.GetString(2);
            string bboxJson = reader.IsDBNull(11) ? "{}" : reader.GetString(11);
            string lineBboxJson = reader.IsDBNull(12) ? "[]" : reader.GetString(12);

            return new DocumentChunk
            {
                Id = reader.GetGuid(0),
                DocumentId = reader.GetGuid(1),
                ChunkIndex = reader.GetInt32(3),
                PageNumber = reader.GetInt32(4),
                ColumnIndex = reader.GetInt32(5),
                ReadingOrder = reader.GetInt32(6),
                CharStartIndex = reader.GetInt32(7),
                CharEndIndex = reader.GetInt32(8),
                BlockType = reader.IsDBNull(9) ? "paragraph" : reader.GetString(9),
                Content = reader.IsDBNull(10) ? string.Empty : reader.GetString(10),
                Bbox = JsonSerializer.Deserialize<BoundingBox>(bboxJson) ?? new BoundingBox(),
                LineBboxes = JsonSerializer.Deserialize<List<LineBoundingBox>>(lineBboxJson) ?? new List<LineBoundingBox>(),
                TokenCount = reader.GetInt32(13),
                CreatedAt = reader.GetDateTime(14),
            };
        }

        private static void AddParam(System.Data.Common.DbCommand cmd, string name, object value)
        {
            var p = cmd.CreateParameter();
            p.ParameterName = name;
            p.Value = value;
            cmd.Parameters.Add(p);
        }
    }
}
