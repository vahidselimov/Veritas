using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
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

        public async Task<CoordinateCacheResult> GetOrLoadChunksAsync(
            Guid documentId,
            int? pageNumber = null,
            CancellationToken cancellationToken = default)
        {
            var sw = Stopwatch.StartNew();
            long version = GetCurrentVersion(documentId);
            string cacheKey = GetDataKey(documentId, version, pageNumber);

            if (_cache.TryGetValue(cacheKey, out List<DocumentChunk>? cachedChunks) && cachedChunks != null)
            {
                sw.Stop();
                return BuildResult(documentId, pageNumber, cachedChunks, cacheHit: true, sw.Elapsed.TotalMilliseconds);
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
            return BuildResult(documentId, pageNumber, loadedChunks, cacheHit: false, sw.Elapsed.TotalMilliseconds);
        }

        public void WarmDocumentCache(Guid documentId, IEnumerable<DocumentChunk> chunks)
        {
            long newVersion = DateTime.UtcNow.Ticks;
            _cache.Set(GetVersionKey(documentId), newVersion, EntryOptions);

            var chunkList = chunks
                .OrderBy(c => c.PageNumber)
                .ThenBy(c => c.ReadingOrder)
                .ThenBy(c => c.ChunkIndex)
                .ToList();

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

        private static CoordinateCacheResult BuildResult(
            Guid documentId,
            int? pageNumber,
            List<DocumentChunk> chunks,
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

                if (!IsBoxInNormalizedBounds(chunk.Bbox))
                {
                    boundsVerified = false;
                }

                if (chunk.LineBboxes != null)
                {
                    foreach (var line in chunk.LineBboxes)
                    {
                        if (!IsBoxInNormalizedBounds(line))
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
