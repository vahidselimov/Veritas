using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Veritas.Core.Domain.Entities;
using Veritas.Core.Domain.Interfaces;
using Veritas.Core.Infrastructure.Data;

namespace Veritas.Core.Infrastructure.Services
{
    /// <summary>
    /// Normalized bounding box and layout coordinate cache backed by IMemoryCache and PostgreSQL.
    /// Eliminates redundant DB/JSON deserialization during canvas page flips and citation jumps.
    /// </summary>
    public class CoordinateCacheService : ICoordinateCacheService
    {
        private readonly IMemoryCache _cache;
        private readonly VeritasDbContext _context;

        private static readonly MemoryCacheEntryOptions EntryOptions = new MemoryCacheEntryOptions()
            .SetSlidingExpiration(TimeSpan.FromMinutes(30))
            .SetAbsoluteExpiration(TimeSpan.FromHours(4));

        public CoordinateCacheService(IMemoryCache cache, VeritasDbContext context)
        {
            _cache = cache;
            _context = context;
        }

        private string GetVersionKey(Guid documentId) => $"veritas:coord:ver:{documentId}";

        private long GetCurrentVersion(Guid documentId)
        {
            var versionKey = GetVersionKey(documentId);
            if (!_cache.TryGetValue(versionKey, out long version))
            {
                version = 1;
                _cache.Set(versionKey, version, EntryOptions);
            }
            return version;
        }

        private string GetDataKey(Guid documentId, long version, int? pageNumber) =>
            $"veritas:coord:data:{documentId}:v{version}:p{(pageNumber.HasValue ? pageNumber.Value.ToString() : "all")}";

        private string GetMetricsKey(Guid documentId, long version) =>
            $"veritas:coord:metrics:{documentId}:v{version}";

        public async Task<CoordinateCacheResult> GetOrLoadChunksAsync(
            Guid documentId,
            int? pageNumber = null,
            CancellationToken cancellationToken = default)
        {
            var sw = Stopwatch.StartNew();
            long version = GetCurrentVersion(documentId);
            string cacheKey = GetDataKey(documentId, version, pageNumber);
            string metricsKey = GetMetricsKey(documentId, version);

            if (_cache.TryGetValue(cacheKey, out List<DocumentChunk>? cachedChunks) && cachedChunks != null)
            {
                _cache.TryGetValue(metricsKey, out List<PageMetric>? cachedMetrics);
                sw.Stop();
                return BuildResult(
                    documentId,
                    pageNumber,
                    cachedChunks,
                    FilterMetricsForPage(cachedMetrics, pageNumber),
                    cacheHit: true,
                    sw.Elapsed.TotalMilliseconds);
            }

            var query = _context.DocumentChunks
                .AsNoTracking()
                .Where(c => c.DocumentId == documentId);

            if (pageNumber.HasValue)
            {
                query = query.Where(c => c.PageNumber == pageNumber.Value);
            }

            var loadedChunks = await query
                .OrderBy(c => c.PageNumber)
                .ThenBy(c => c.ReadingOrder)
                .ThenBy(c => c.ChunkIndex)
                .ToListAsync(cancellationToken);

            var docMetrics = await GetOrLoadDocumentMetricsAsync(documentId, metricsKey, cancellationToken);

            _cache.Set(cacheKey, loadedChunks, EntryOptions);

            // Also warm per-page buckets if the full document was fetched
            if (!pageNumber.HasValue && loadedChunks.Count > 0)
            {
                foreach (var pageGroup in loadedChunks.GroupBy(c => c.PageNumber))
                {
                    var pageKey = GetDataKey(documentId, version, pageGroup.Key);
                    _cache.Set(pageKey, pageGroup.ToList(), EntryOptions);
                }
            }

            sw.Stop();
            return BuildResult(
                documentId,
                pageNumber,
                loadedChunks,
                FilterMetricsForPage(docMetrics, pageNumber),
                cacheHit: false,
                sw.Elapsed.TotalMilliseconds);
        }

        public void WarmDocumentCache(
            Guid documentId,
            IEnumerable<DocumentChunk> chunks,
            IEnumerable<PageMetric>? pageMetrics = null)
        {
            long newVersion = DateTime.UtcNow.Ticks;
            _cache.Set(GetVersionKey(documentId), newVersion, EntryOptions);

            var chunkList = chunks
                .OrderBy(c => c.PageNumber)
                .ThenBy(c => c.ReadingOrder)
                .ThenBy(c => c.ChunkIndex)
                .ToList();

            var metricList = (pageMetrics ?? Enumerable.Empty<PageMetric>())
                .OrderBy(m => m.PageNumber)
                .ToList();
            _cache.Set(GetMetricsKey(documentId, newVersion), metricList, EntryOptions);

            _cache.Set(GetDataKey(documentId, newVersion, null), chunkList, EntryOptions);

            foreach (var pageGroup in chunkList.GroupBy(c => c.PageNumber))
            {
                _cache.Set(GetDataKey(documentId, newVersion, pageGroup.Key), pageGroup.ToList(), EntryOptions);
            }
        }

        public void InvalidateDocumentCache(Guid documentId)
        {
            _cache.Set(GetVersionKey(documentId), DateTime.UtcNow.Ticks, EntryOptions);
        }

        private async Task<List<PageMetric>> GetOrLoadDocumentMetricsAsync(
            Guid documentId,
            string metricsKey,
            CancellationToken cancellationToken)
        {
            if (_cache.TryGetValue(metricsKey, out List<PageMetric>? metrics) && metrics != null)
            {
                return metrics;
            }

            string? metaJson = await _context.Documents
                .AsNoTracking()
                .Where(d => d.Id == documentId)
                .Select(d => d.MetadataJson)
                .FirstOrDefaultAsync(cancellationToken);

            var parsed = ExtractMetricsFromMetadata(metaJson);
            _cache.Set(metricsKey, parsed, EntryOptions);
            return parsed;
        }

        private static List<PageMetric> ExtractMetricsFromMetadata(string? metaJson)
        {
            if (string.IsNullOrWhiteSpace(metaJson))
            {
                return new List<PageMetric>();
            }

            try
            {
                using var doc = JsonDocument.Parse(metaJson);
                if (doc.RootElement.TryGetProperty("pageMetrics", out var metricsProp) &&
                    metricsProp.ValueKind == JsonValueKind.Array)
                {
                    var parsed = JsonSerializer.Deserialize<List<PageMetric>>(metricsProp.GetRawText());
                    if (parsed != null) return parsed;
                }
            }
            catch
            {
                // Ignore malformed metadata JSON
            }

            return new List<PageMetric>();
        }

        private static List<PageMetric> FilterMetricsForPage(List<PageMetric>? metrics, int? pageNumber)
        {
            if (metrics == null || metrics.Count == 0)
            {
                return new List<PageMetric>();
            }
            if (!pageNumber.HasValue)
            {
                return metrics;
            }
            return metrics.Where(m => m.PageNumber == pageNumber.Value).ToList();
        }

        private static CoordinateCacheResult BuildResult(
            Guid documentId,
            int? pageNumber,
            List<DocumentChunk> chunks,
            List<PageMetric> pageMetrics,
            bool cacheHit,
            double elapsedMs)
        {
            int columnCount = chunks.Count > 0
                ? chunks.Max(c => c.ColumnIndex) + 1
                : 0;

            int totalChars = chunks.Count > 0
                ? chunks.Max(c => c.CharEndIndex)
                : 0;

            var blockCounts = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
            bool boundsVerified = true;
            int totalSpans = 0;

            foreach (var chunk in chunks)
            {
                string key = string.IsNullOrWhiteSpace(chunk.BlockType) ? "paragraph" : chunk.BlockType.ToLowerInvariant();
                blockCounts[key] = blockCounts.GetValueOrDefault(key, 0) + 1;

                if (!IsBoxInNormalizedBounds(chunk.Bbox) || chunk.CharEndIndex <= chunk.CharStartIndex)
                {
                    boundsVerified = false;
                }

                if (chunk.LineBboxes != null)
                {
                    foreach (var line in chunk.LineBboxes)
                    {
                        if (!IsBoxInNormalizedBounds(line) ||
                            line.CharStart < chunk.CharStartIndex ||
                            line.CharEnd > chunk.CharEndIndex ||
                            line.CharEnd <= line.CharStart)
                        {
                            boundsVerified = false;
                        }

                        if (line.Spans != null)
                        {
                            totalSpans += line.Spans.Count;
                            foreach (var span in line.Spans)
                            {
                                if (!IsBoxInNormalizedBounds(span) ||
                                    span.CharStart < line.CharStart ||
                                    span.CharEnd > line.CharEnd ||
                                    span.CharEnd <= span.CharStart)
                                {
                                    boundsVerified = false;
                                }
                            }
                        }
                    }
                }
            }

            return new CoordinateCacheResult
            {
                DocumentId = documentId,
                PageNumber = pageNumber,
                CacheHit = cacheHit,
                LookupMs = Math.Round(elapsedMs, 3),
                ColumnCount = columnCount,
                TotalCharacters = totalChars,
                TotalSpans = totalSpans,
                BoundsVerified = boundsVerified,
                BlockTypeCounts = blockCounts,
                PageMetrics = pageMetrics,
                Chunks = chunks
            };
        }

        private static bool IsBoxInNormalizedBounds(BoundingBox? box)
        {
            if (box == null) return false;
            return box.X >= 0.0 &&
                   box.Y >= 0.0 &&
                   box.W > 0.0 &&
                   box.H > 0.0 &&
                   box.X + box.W <= 1.0005 &&
                   box.Y + box.H <= 1.0005;
        }
    }
}
