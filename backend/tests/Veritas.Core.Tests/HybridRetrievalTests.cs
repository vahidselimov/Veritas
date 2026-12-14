using System;
using System.Collections.Generic;
using Veritas.Core.Domain.Entities;
using Veritas.Core.Domain.Interfaces;
using Veritas.Core.Infrastructure.Services;
using Xunit;

namespace Veritas.Core.Tests
{
    public class HybridRetrievalTests
    {
        private static double DotProduct(float[] a, float[] b)
        {
            double sum = 0.0;
            for (int i = 0; i < a.Length && i < b.Length; i++)
            {
                sum += a[i] * (double)b[i];
            }
            return sum;
        }

        [Fact]
        public void DeterministicEmbeddingProducesUnitVectorsWithSemanticSimilarity()
        {
            var query = DeterministicEmbeddingService.ComputeDeterministicEmbedding(
                "asynchronous CUDA pinned host memory allocation");
            var relevant = DeterministicEmbeddingService.ComputeDeterministicEmbedding(
                "The CUDA host allocator eliminates runtime kernel page locking faults with asynchronous DMA transfers.");
            var unrelated = DeterministicEmbeddingService.ComputeDeterministicEmbedding(
                "Medieval terracotta ceramic kilns operated at regulated oak charcoal temperatures.");

            Assert.Equal(1536, query.Length);
            Assert.Equal(1536, relevant.Length);

            double queryNorm = Math.Sqrt(DotProduct(query, query));
            Assert.InRange(queryNorm, 0.999, 1.001);

            double relSim = DotProduct(query, relevant);
            double unrelSim = DotProduct(query, unrelated);
            Assert.True(relSim > unrelSim + 0.12, $"Expected semantic similarity rel={relSim:F4} >> unrel={unrelSim:F4}");
        }

        [Fact]
        public void EqualScoresRankInDocumentOrder()
        {
            RrfFusionEngine.RankedEntry Entry(int index, double score) =>
                new(new DocumentChunk { Id = Guid.NewGuid(), ChunkIndex = index, PageNumber = 1 }, "doc.pdf", Rank: 0, Score: score);

            var ranked = RrfFusionEngine.RankByScore(new[] { Entry(3, 0.5), Entry(2, 0.5), Entry(1, 0.9), Entry(0, 0.5) });

            Assert.Equal(new[] { 1, 0, 2, 3 }, ranked.Select(r => r.Chunk.ChunkIndex));
            Assert.Equal(new[] { 1, 2, 3, 4 }, ranked.Select(r => r.Rank));
        }

        [Fact]
        public void RrfFusionEngineRespectsWeightsConsensusBoostAndTopK()
        {
            var chunkA = new DocumentChunk { Id = Guid.NewGuid(), ChunkIndex = 0, PageNumber = 1, Content = "Consensus hit" };
            var chunkB = new DocumentChunk { Id = Guid.NewGuid(), ChunkIndex = 1, PageNumber = 1, Content = "Dense only hit" };
            var chunkC = new DocumentChunk { Id = Guid.NewGuid(), ChunkIndex = 2, PageNumber = 1, Content = "Sparse only hit" };

            var dense = new List<RrfFusionEngine.RankedEntry>
            {
                new(chunkB, "doc.pdf", Rank: 1, Score: 0.92),
                new(chunkA, "doc.pdf", Rank: 2, Score: 0.85),
            };
            var sparse = new List<RrfFusionEngine.RankedEntry>
            {
                new(chunkC, "doc.pdf", Rank: 1, Score: 18.4),
                new(chunkA, "doc.pdf", Rank: 2, Score: 12.1),
            };

            // Hybrid 65/35: Consensus chunk A (rank 2 in both => 1/62 = 0.016129) beats B (0.65/61) and C (0.35/61)
            var balanced = RrfFusionEngine.Fuse(dense, sparse, rawDenseWeight: 65, topK: 10);
            Assert.Equal(3, balanced.Count);
            Assert.Equal(chunkA.Id, balanced[0].Chunk.Id);
            Assert.Equal(chunkB.Id, balanced[1].Chunk.Id);
            Assert.Equal(chunkC.Id, balanced[2].Chunk.Id);
            Assert.Equal(1.0 / 62.0, balanced[0].RrfScore, precision: 6);
            Assert.Equal(2, balanced[0].DenseRank);
            Assert.Equal(2, balanced[0].SparseRank);

            // Pure dense (weight 1.0): only B and A score > 0
            var denseOnly = RrfFusionEngine.Fuse(dense, sparse, rawDenseWeight: 1.0, topK: 2);
            Assert.Equal(2, denseOnly.Count);
            Assert.Equal(chunkB.Id, denseOnly[0].Chunk.Id);
            Assert.Equal(chunkA.Id, denseOnly[1].Chunk.Id);

            // Pure sparse (weight 0.0): C beats A
            var sparseOnly = RrfFusionEngine.Fuse(dense, sparse, rawDenseWeight: 0.0, topK: 1);
            Assert.Single(sparseOnly);
            Assert.Equal(chunkC.Id, sparseOnly[0].Chunk.Id);
        }

        [Fact]
        public void HybridQuerySanitizersBuildSafeTsQueryAndVectorLiterals()
        {
            string tsQuery = HybridSearchService.BuildOrTsQueryText("How does CUDA_DMA / ring-buffer work?!! --");
            Assert.Equal("cuda | dma | ring | buffer | work", tsQuery);
            Assert.Equal(string.Empty, HybridSearchService.BuildOrTsQueryText("!!!   ---"));

            var vec = DeterministicEmbeddingService.ComputeDeterministicEmbedding("veritas hybrid search");
            string literal = HybridSearchService.BuildVectorLiteral(vec);
            Assert.StartsWith("[", literal);
            Assert.EndsWith("]", literal);
            Assert.Equal(1536, literal.Split(',').Length);
        }

        [Fact]
        public void SecondStageRerankerBoostsExactPhraseAndProximityOverScatter()
        {
            var scattered = new DocumentChunk
            {
                Id = Guid.NewGuid(),
                ChunkIndex = 0,
                PageNumber = 1,
                BlockType = "paragraph",
                Content = "Ring structures exist in many algebraic fields whereas pinned memory happens separately.",
            };
            var exactPhrase = new DocumentChunk
            {
                Id = Guid.NewGuid(),
                ChunkIndex = 1,
                PageNumber = 2,
                BlockType = "heading",
                Content = "Custom Pinned Memory Ring Buffer Allocation",
            };

            // Give scattered slightly higher initial RRF rank (Rank 1 vs Rank 2)
            var candidates = RrfFusionEngine.Fuse(
                new List<RrfFusionEngine.RankedEntry>
                {
                    new(scattered, "doc.pdf", Rank: 1, Score: 0.90),
                    new(exactPhrase, "doc.pdf", Rank: 2, Score: 0.88),
                },
                new List<RrfFusionEngine.RankedEntry>
                {
                    new(scattered, "doc.pdf", Rank: 1, Score: 12.0),
                    new(exactPhrase, "doc.pdf", Rank: 2, Score: 11.8),
                },
                rawDenseWeight: 65,
                topK: 10);

            var reranked = RrfFusionEngine.ApplySecondStageRerank(
                candidates,
                "pinned memory ring buffer",
                enableRerank: true);

            Assert.Equal(2, reranked.Count);
            Assert.Equal(exactPhrase.Id, reranked[0].Chunk.Id);
            Assert.True(reranked[0].RerankScore > reranked[1].RerankScore);
            Assert.Contains("pinned", reranked[0].MatchedTerms);
            Assert.Contains("buffer", reranked[0].MatchedTerms);

            // Disabling rerank preserves raw RRF order (scattered stays #1)
            var rawOrder = RrfFusionEngine.ApplySecondStageRerank(
                candidates,
                "pinned memory ring buffer",
                enableRerank: false);
            Assert.Equal(scattered.Id, rawOrder[0].Chunk.Id);
        }

        private static SearchCandidate Candidate(string content, double finalScore, string blockType = "paragraph") => new()
        {
            Chunk = new DocumentChunk { Id = Guid.NewGuid(), Content = content, BlockType = blockType },
            FinalScore = finalScore,
        };

        [Fact]
        public void FinalSourcesAreCappedAtLimitAndKeepRankOrder()
        {
            var ranked = new List<SearchCandidate>();
            for (int i = 0; i < 12; i++) ranked.Add(Candidate($"Passage {i}", 1.0 - i * 0.01));

            var sources = RrfFusionEngine.SelectFinalSources(ranked, 5);

            Assert.Equal(ranked.GetRange(0, 5), sources);
        }

        [Fact]
        public void FinalSourcesSkipDuplicatePassagesAndPageFurniture()
        {
            var first = Candidate("Pinned memory  avoids faults.", 0.9);
            var copy = Candidate("pinned memory avoids\nfaults.", 0.8);
            var footer = Candidate("Page 4", 0.7, "header_footer");
            var second = Candidate("DMA needs page-locked buffers.", 0.6);

            var sources = RrfFusionEngine.SelectFinalSources(
                new List<SearchCandidate> { first, copy, footer, second }, 5);

            Assert.Equal(new[] { first, second }, sources);
        }

        [Fact]
        public void RerankerCanPromoteCandidatesFromBelowTheTopKCutoff()
        {
            var dense = new List<RrfFusionEngine.RankedEntry>();
            for (int rank = 1; rank <= 5; rank++)
            {
                dense.Add(new(new DocumentChunk { Id = Guid.NewGuid(), ChunkIndex = rank, Content = $"Unrelated filler {rank}" }, "doc.pdf", rank, 0.9));
            }
            var exact = new DocumentChunk { Id = Guid.NewGuid(), ChunkIndex = 6, Content = "The pinned memory ring buffer is reused." };
            dense.Add(new(exact, "doc.pdf", 6, 0.8));

            var ranked = RrfFusionEngine.RankCandidates(
                dense, new List<RrfFusionEngine.RankedEntry>(), "pinned memory ring buffer", 1.0, topK: 3);

            Assert.Equal(3, ranked.Count);
            Assert.Equal(exact.Id, ranked[0].Chunk.Id);
        }

        [Fact]
        public void RerankerIgnoresStopWordsButKeepsQueriesMadeOnlyOfThem()
        {
            var chunk = Candidate("The log is written to disk before the page.", 0.0);
            chunk.RrfScore = 0.01;
            var list = new List<SearchCandidate> { chunk };

            RrfFusionEngine.ApplySecondStageRerank(list, "Why is the log written before the page?");
            Assert.Equal(new[] { "log", "written", "before", "page" }, chunk.MatchedTerms);

            RrfFusionEngine.ApplySecondStageRerank(list, "is the");
            Assert.Equal(new[] { "is", "the" }, chunk.MatchedTerms);
        }

        [Fact]
        public void PhraseScoreSurvivesStopWordsInsideThePhrase()
        {
            var exact = Candidate("The rate of change is measured.", 0.0);
            var scattered = Candidate("The change rate is measured.", 0.0);
            exact.RrfScore = scattered.RrfScore = 0.01;

            RrfFusionEngine.ApplySecondStageRerank(new List<SearchCandidate> { exact, scattered }, "How is the rate of change computed?");

            Assert.True(exact.RerankScore > scattered.RerankScore + 0.1, $"exact={exact.RerankScore} scattered={scattered.RerankScore}");
        }

        [Fact]
        public void TsQueryDropsStopWordsBeforeTheSixteenTermLimit()
        {
            string filler = string.Join(' ', System.Linq.Enumerable.Repeat("how does the", 3)) + " a1 a2 a3 a4 a5 a6 a7 a8 a9 b1 b2 b3 b4 b5 b6 topic";
            Assert.EndsWith("topic", HybridSearchService.BuildOrTsQueryText(filler));
        }
    }
}

