using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Pgvector;
using Veritas.Core.Domain.Entities;
using Veritas.Core.Domain.Interfaces;
using Veritas.Core.Infrastructure;
using Veritas.Core.Infrastructure.Data;
using Veritas.Core.Infrastructure.Services;

namespace Veritas.Core.Api.Controllers
{
    [ApiController]
    [Route("api/v1/[controller]")]
    public class DocumentsController : ControllerBase
    {
        private const int MaxBatchFiles = 25;
        private const int MinTextCharsBeforeOcrFallback = 50;

        private readonly VeritasDbContext _context;
        private readonly IPdfCoordinateExtractor _coordinateExtractor;
        private readonly ICoordinateCacheService _coordinateCache;
        private readonly IIngestionValidationService _validator;
        private readonly IEmbeddingProvider _embeddingProvider;
        private readonly IEmbeddingIndexer? _indexer;
        private readonly IOcrService? _ocr;
        private readonly IWebHostEnvironment _env;
        private readonly ILogger<DocumentsController>? _logger;

        public DocumentsController(
            VeritasDbContext context,
            IPdfCoordinateExtractor coordinateExtractor,
            ICoordinateCacheService coordinateCache,
            IIngestionValidationService validator,
            IWebHostEnvironment env,
            IEmbeddingProvider? embeddingProvider = null,
            IOcrService? ocr = null,
            IEmbeddingIndexer? indexer = null,
            ILogger<DocumentsController>? logger = null)
        {
            _logger = logger;
            _context = context;
            _coordinateExtractor = coordinateExtractor;
            _coordinateCache = coordinateCache;
            _validator = validator;
            _env = env;
            _ocr = ocr;
            _indexer = indexer;
            _embeddingProvider = embeddingProvider ?? new DeterministicEmbeddingService();
        }

        /// <summary>Null when the document does not exist or belongs to someone else: callers must not tell the two apart.</summary>
        private Task<Document?> FindVisibleAsync(Guid id) =>
            _context.Documents.VisibleTo(HttpContext.UserId()).FirstOrDefaultAsync(d => d.Id == id);

        private Task<bool> IsVisibleAsync(Guid id) =>
            _context.Documents.VisibleTo(HttpContext.UserId()).AnyAsync(d => d.Id == id);

        [HttpGet]
        public async Task<ActionResult<IEnumerable<Document>>> GetDocuments()
        {
            return await _context.Documents.VisibleTo(HttpContext.UserId()).OrderByDescending(d => d.CreatedAt).ToListAsync();
        }

        [HttpGet("summary")]
        public async Task<ActionResult<IEnumerable<object>>> GetDocumentSummaries()
        {
            var docs = await _context.Documents
                .AsNoTracking()
                .VisibleTo(HttpContext.UserId())
                .OrderByDescending(d => d.CreatedAt)
                .ToListAsync();

            var chunkStats = await _context.DocumentChunks
                .AsNoTracking()
                .GroupBy(c => c.DocumentId)
                .Select(g => new
                {
                    DocumentId = g.Key,
                    ChunkCount = g.Count(),
                    MaxColumn = g.Max(c => c.ColumnIndex),
                    TotalChars = g.Max(c => c.CharEndIndex)
                })
                .ToDictionaryAsync(x => x.DocumentId);

            var summaries = docs.Select(d =>
            {
                chunkStats.TryGetValue(d.Id, out var stat);
                return new
                {
                    d.Id,
                    d.Name,
                    d.FilePath,
                    d.MimeType,
                    d.FileSizeBytes,
                    d.TotalPages,
                    d.Checksum,
                    d.Status,
                    d.IsPrivate,
                    ChunkCount = stat?.ChunkCount ?? 0,
                    ColumnCount = stat != null ? stat.MaxColumn + 1 : 1,
                    TotalCharacters = stat?.TotalChars ?? 0,
                    d.CreatedAt
                };
            });

            return Ok(summaries);
        }

        [HttpGet("{id}")]
        public async Task<ActionResult<Document>> GetDocument(Guid id)
        {
            var doc = await FindVisibleAsync(id);
            if (doc == null) return NotFound();
            return doc;
        }

        [HttpDelete("{id}")]
        public async Task<IActionResult> DeleteDocument(Guid id)
        {
            var doc = await FindVisibleAsync(id);
            if (doc == null) return NotFound();

            var resolvedPath = Path.IsPathRooted(doc.FilePath)
                ? doc.FilePath
                : Path.Combine(_env.ContentRootPath, doc.FilePath.Replace("/", Path.DirectorySeparatorChar.ToString()));

            _context.Documents.Remove(doc);
            await _context.SaveChangesAsync();
            _coordinateCache.InvalidateDocumentCache(id);

            if (System.IO.File.Exists(resolvedPath))
            {
                System.IO.File.Delete(resolvedPath);
            }

            return Ok(new { deleted = true, id });
        }

        [HttpGet("{id}/chunks")]
        public async Task<ActionResult<IEnumerable<DocumentChunk>>> GetDocumentChunks(Guid id, [FromQuery] int? pageNumber)
        {
            if (!await IsVisibleAsync(id)) return NotFound();
            var cached = await _coordinateCache.GetOrLoadChunksAsync(id, pageNumber, HttpContext.RequestAborted);
            Response.Headers["X-Coordinate-Cache"] = cached.CacheHit ? "HIT" : "MISS";
            Response.Headers["X-Coordinate-Lookup-Ms"] = cached.LookupMs.ToString("F3", CultureInfo.InvariantCulture);
            Response.Headers["Cache-Control"] = "private, no-store";
            return Ok(cached.Chunks);
        }

        [HttpGet("{id}/coordinates")]
        public async Task<ActionResult<CoordinateCacheResult>> GetDocumentCoordinates(Guid id, [FromQuery] int? pageNumber)
        {
            if (!await IsVisibleAsync(id)) return NotFound();
            var cached = await _coordinateCache.GetOrLoadChunksAsync(id, pageNumber, HttpContext.RequestAborted);
            Response.Headers["X-Coordinate-Cache"] = cached.CacheHit ? "HIT" : "MISS";
            Response.Headers["X-Coordinate-Lookup-Ms"] = cached.LookupMs.ToString("F3", CultureInfo.InvariantCulture);
            Response.Headers["Cache-Control"] = "private, no-store";
            return Ok(cached);
        }

        [HttpPost("{id}/reparse")]
        public async Task<ActionResult<CoordinateCacheResult>> ReparseDocument(Guid id)
        {
            var doc = await FindVisibleAsync(id);
            if (doc == null) return NotFound();

            var resolvedPath = Path.IsPathRooted(doc.FilePath)
                ? doc.FilePath
                : Path.Combine(_env.ContentRootPath, doc.FilePath.Replace("/", Path.DirectorySeparatorChar.ToString()));

            if (!System.IO.File.Exists(resolvedPath))
            {
                return NotFound(new { error = $"Source file not found on disk: {doc.FilePath}" });
            }

            if (!doc.Name.EndsWith(".pdf", StringComparison.OrdinalIgnoreCase))
            {
                return BadRequest(new { error = "Reparse is currently supported only for PDF documents." });
            }

            var existingChunks = await _context.DocumentChunks.Where(c => c.DocumentId == id).ToListAsync();
            if (existingChunks.Count > 0)
            {
                _context.DocumentChunks.RemoveRange(existingChunks);
            }

            var layout = await ExtractPdfAsync(resolvedPath, id, doc.Name, HttpContext.RequestAborted);
            var newChunks = layout.Chunks;
            if (newChunks.Count > 0)
            {
                await PopulateChunkEmbeddingsAsync(newChunks, HttpContext.RequestAborted);
                await _context.DocumentChunks.AddRangeAsync(newChunks);
            }

            doc.Status = layout.Status;
            doc.TotalPages = layout.PageMetrics.Count > 0 ? layout.PageMetrics.Count : doc.TotalPages;
            doc.MetadataJson = JsonSerializer.Serialize(new
            {
                originalFileName = doc.Name,
                reparsedAt = DateTime.UtcNow.ToString("O"),
                parser = "PdfPig-XYCut-v2.2-Metrics",
                ocr = layout.UsedOcr,
                chunkCount = newChunks.Count,
                totalCharacters = newChunks.Count > 0 ? newChunks.Max(c => c.CharEndIndex) : 0,
                pageMetrics = layout.PageMetrics
            });
            doc.UpdatedAt = DateTime.UtcNow;
            await _context.SaveChangesAsync();
            QueueForEmbedding(newChunks);

            _coordinateCache.WarmDocumentCache(id, newChunks, layout.PageMetrics);
            var warmResult = await _coordinateCache.GetOrLoadChunksAsync(id, null, HttpContext.RequestAborted);
            return Ok(warmResult);
        }

        [HttpPost("upload")]
        [RequestSizeLimit(125_829_120)] // 120 MB limit
        [Consumes("multipart/form-data")]
        public async Task<ActionResult<Document>> UploadDocument(IFormFile file)
        {
            if (file == null || file.Length == 0)
            {
                return BadRequest(new { error = "No file uploaded or file is empty.", code = "EMPTY_FILE" });
            }

            var result = await IngestSingleFileAsync(file, new Dictionary<string, Document>(), HttpContext.RequestAborted);
            if (result.Status == "rejected" || result.Document == null)
            {
                return BadRequest(new { error = result.ErrorMessage ?? "Upload validation failed.", code = result.ErrorCode });
            }

            if (result.IsDuplicate)
            {
                Response.Headers["X-Veritas-Duplicate"] = "true";
                return Ok(result.Document);
            }

            Response.Headers["X-Veritas-Duplicate"] = "false";
            return CreatedAtAction(nameof(GetDocument), new { id = result.Document.Id }, result.Document);
        }

        [HttpPost("upload-batch")]
        [RequestSizeLimit(262_144_000)] // 250 MB batch ceiling
        [Consumes("multipart/form-data")]
        public async Task<ActionResult<BatchIngestionResponse>> UploadBatch(List<IFormFile> files)
        {
            if (files == null || files.Count == 0)
            {
                return BadRequest(new { error = "No files provided in batch.", code = "EMPTY_BATCH" });
            }

            if (files.Count > MaxBatchFiles)
            {
                return BadRequest(new
                {
                    error = $"Batch limit is {MaxBatchFiles} files per request.",
                    code = "BATCH_LIMIT_EXCEEDED"
                });
            }

            var response = new BatchIngestionResponse
            {
                TotalFiles = files.Count
            };

            var batchSeen = new Dictionary<string, Document>(StringComparer.Ordinal);
            foreach (var file in files)
            {
                var item = await IngestSingleFileAsync(file, batchSeen, HttpContext.RequestAborted);
                response.Results.Add(item);

                switch (item.Status)
                {
                    case "indexed":
                        response.IndexedCount++;
                        break;
                    case "duplicate":
                        response.DuplicateCount++;
                        break;
                    case "ocr_required":
                        response.OcrRequiredCount++;
                        break;
                    default:
                        response.RejectedCount++;
                        break;
                }
            }

            return Ok(response);
        }

        private sealed record ParsedPdf(List<DocumentChunk> Chunks, List<PageMetric> PageMetrics, string Status, bool UsedOcr);

        /// <summary>Parses a PDF, and reads it with OCR when it holds almost no text.</summary>
        private async Task<ParsedPdf> ExtractPdfAsync(string filePath, Guid docId, string name, CancellationToken ct)
        {
            static int CountChars(PdfExtractionResult layout) => layout.Chunks.Sum(c => c.Content.Length);

            var layout = await _coordinateExtractor.ExtractLayoutWithBBoxAsync(filePath, docId, ct);
            int pages = layout.PageMetrics.Count;
            int chars = CountChars(layout);
            bool usedOcr = false;
            if (chars < MinTextCharsBeforeOcrFallback && _ocr != null)
            {
                var recognized = await _ocr.RecognizeAsync(filePath, pages, docId, ct);
                if (recognized != null && CountChars(recognized) >= MinTextCharsBeforeOcrFallback)
                {
                    layout = recognized;
                    usedOcr = true;
                }
            }

            foreach (var chunk in layout.Chunks)
            {
                chunk.Content = _validator.SanitizeExtractedText(chunk.Content);
            }

            bool unread = !usedOcr && chars < MinTextCharsBeforeOcrFallback;
            if (unread && layout.Chunks.Count == 0)
            {
                var notice = $"[OCR_REQUIRED] {name} appears to be a scanned/image PDF ({chars} extractable chars across {pages} pages). Its text could not be read.";
                var box = new BoundingBox(0.05, 0.08, 0.9, 0.12);
                layout.Chunks.Add(new DocumentChunk
                {
                    Id = Guid.NewGuid(),
                    DocumentId = docId,
                    ChunkIndex = 0,
                    ReadingOrder = 0,
                    ColumnIndex = 0,
                    CharStartIndex = 0,
                    CharEndIndex = notice.Length,
                    BlockType = "ocr_needed",
                    PageNumber = 1,
                    Content = notice,
                    TokenCount = (int)Math.Ceiling(notice.Length / 4.0),
                    Bbox = box,
                    LineBboxes = new List<LineBoundingBox>
                    {
                        new LineBoundingBox(box.X, box.Y, box.W, box.H, 0, notice.Length, BuildProportionalSpans(notice, 0, box))
                    },
                    CreatedAt = DateTime.UtcNow
                });
            }

            return new ParsedPdf(layout.Chunks, layout.PageMetrics, unread ? "ocr_required" : "indexed", usedOcr);
        }

        private async Task<BatchIngestionItemResult> IngestSingleFileAsync(
            IFormFile file,
            Dictionary<string, Document> batchSeen,
            CancellationToken ct)
        {
            var safeName = Path.GetFileName(file.FileName ?? "unnamed");

            if (file.Length == 0)
            {
                return Rejected(safeName, "EMPTY_FILE", $"File '{safeName}' is empty (0 bytes).");
            }

            // Read into memory buffer (capped at 120 MB) to validate magic bytes & compute SHA-256 before disk write
            if (file.Length > 125_829_120)
            {
                return Rejected(safeName, "FILE_TOO_LARGE", $"File '{safeName}' exceeds 120 MB maximum size.");
            }

            byte[] fileBytes;
            await using (var ms = new MemoryStream((int)Math.Min(file.Length, 125_829_120)))
            {
                await file.CopyToAsync(ms, ct);
                fileBytes = ms.ToArray();
            }

            // The whole file is scanned: padding must not hide an active PDF trigger
            var validation = _validator.ValidateUpload(safeName, fileBytes.Length, fileBytes);

            if (!validation.IsValid)
            {
                return Rejected(safeName, validation.ErrorCode, validation.ErrorMessage);
            }

            string checksum = Convert.ToHexString(SHA256.HashData(fileBytes)).ToLowerInvariant();

            // Deduplicate against both current batch and persisted PostgreSQL documents of the same owner
            var ownerId = HttpContext.UserId();
            if (batchSeen.TryGetValue(checksum, out var seenDoc))
            {
                int seenChunks = await _context.DocumentChunks.CountAsync(c => c.DocumentId == seenDoc.Id, ct);
                return new BatchIngestionItemResult
                {
                    FileName = safeName,
                    Status = "duplicate",
                    IsDuplicate = true,
                    ChunkCount = seenChunks,
                    TotalPages = seenDoc.TotalPages,
                    Document = seenDoc
                };
            }

            var existingDoc = await _context.Documents.FirstOrDefaultAsync(d => d.Checksum == checksum && d.OwnerId == ownerId, ct);
            if (existingDoc != null)
            {
                batchSeen[checksum] = existingDoc;
                int existingChunks = await _context.DocumentChunks.CountAsync(c => c.DocumentId == existingDoc.Id, ct);
                return new BatchIngestionItemResult
                {
                    FileName = safeName,
                    Status = "duplicate",
                    IsDuplicate = true,
                    ChunkCount = existingChunks,
                    TotalPages = existingDoc.TotalPages,
                    Document = existingDoc
                };
            }

            var uploadsDir = Path.Combine(_env.ContentRootPath, "uploads");
            if (!Directory.Exists(uploadsDir))
            {
                Directory.CreateDirectory(uploadsDir);
            }

            var docId = Guid.NewGuid();
            var storedFileName = $"{docId}_{safeName}";
            var filePath = Path.Combine(uploadsDir, storedFileName);
            await System.IO.File.WriteAllBytesAsync(filePath, fileBytes, ct);

            int totalPages = 1;
            var extractedChunks = new List<DocumentChunk>();
            var pageMetrics = new List<PageMetric>();
            string docStatus = "indexed";
            bool usedOcr = false;

            if (validation.Extension == ".pdf")
            {
                try
                {
                    var parsed = await ExtractPdfAsync(filePath, docId, safeName, ct);
                    extractedChunks = parsed.Chunks;
                    pageMetrics = parsed.PageMetrics;
                    totalPages = Math.Max(1, pageMetrics.Count);
                    docStatus = parsed.Status;
                    usedOcr = parsed.UsedOcr;
                }
                catch (Exception ex)
                {
                    _logger?.LogWarning(ex, "PDF parse failed for document {DocumentId}", docId);
                    if (System.IO.File.Exists(filePath)) System.IO.File.Delete(filePath);
                    return Rejected(safeName, "CORRUPT_PDF", $"Failed to parse PDF '{safeName}'.");
                }
            }
            else
            {
                var rawText = _validator.SanitizeExtractedText(Encoding.UTF8.GetString(fileBytes));
                extractedChunks = ChunkPlainText(rawText, docId);
                totalPages = extractedChunks.Count > 0 ? extractedChunks.Max(c => c.PageNumber) : 1;
            }

            var doc = new Document
            {
                Id = docId,
                Name = safeName,
                FilePath = Path.Combine("uploads", storedFileName).Replace("\\", "/"),
                MimeType = file.ContentType ?? (validation.Extension == ".pdf" ? "application/pdf" : "text/plain"),
                FileSizeBytes = fileBytes.Length,
                TotalPages = totalPages,
                Checksum = checksum,
                Status = docStatus,
                OwnerId = ownerId,
                MetadataJson = JsonSerializer.Serialize(new
                {
                    originalFileName = safeName,
                    uploadedAt = DateTime.UtcNow.ToString("O"),
                    parser = validation.Extension == ".pdf" ? "PdfPig-XYCut-v2.2-Metrics" : "TextStream-v2.2",
                    hasOpenAction = validation.HasOpenAction,
                    ocr = usedOcr,
                    chunkCount = extractedChunks.Count,
                    totalCharacters = extractedChunks.Count > 0 ? extractedChunks.Max(c => c.CharEndIndex) : 0,
                    pageMetrics
                }),
                CreatedAt = DateTime.UtcNow,
                UpdatedAt = DateTime.UtcNow
            };

            await _context.Documents.AddAsync(doc, ct);
            if (extractedChunks.Count > 0)
            {
                await PopulateChunkEmbeddingsAsync(extractedChunks, ct);
                await _context.DocumentChunks.AddRangeAsync(extractedChunks, ct);
            }

            await _context.SaveChangesAsync(ct);
            QueueForEmbedding(extractedChunks);

            if (extractedChunks.Count > 0)
            {
                _coordinateCache.WarmDocumentCache(doc.Id, extractedChunks, pageMetrics);
            }

            batchSeen[checksum] = doc;

            return new BatchIngestionItemResult
            {
                FileName = safeName,
                Status = docStatus,
                IsDuplicate = false,
                ChunkCount = extractedChunks.Count,
                TotalPages = totalPages,
                Document = doc
            };
        }

        /// <summary>A model takes about 0.15 s per passage without a graphics card, so the upload does not wait for it.</summary>
        private void QueueForEmbedding(List<DocumentChunk> chunks)
        {
            if (_embeddingProvider.IsSemantic && chunks.Count > 0) _indexer?.Enqueue(chunks.Count);
        }

        private async Task PopulateChunkEmbeddingsAsync(List<DocumentChunk> chunks, CancellationToken ct)
        {
            if (chunks.Count == 0 || _embeddingProvider.IsSemantic) return;
            var texts = chunks.Select(c => c.Content).ToList();
            var vectors = await _embeddingProvider.EmbedBatchAsync(texts, ct);
            for (int i = 0; i < chunks.Count && i < vectors.Count; i++)
            {
                chunks[i].Embedding = new Vector(vectors[i]);
                chunks[i].EmbeddingModel = _embeddingProvider.ProviderName;
            }
        }

        private static List<DocumentChunk> ChunkPlainText(string rawText, Guid documentId)
        {
            var chunks = new List<DocumentChunk>();
            var paragraphs = rawText
                .Replace("\r\n", "\n")
                .Split("\n\n", StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);

            int cursor = 0;
            double yCursor = 0.06;

            for (int i = 0; i < paragraphs.Length; i++)
            {
                var rawPara = paragraphs[i].Trim();
                var clean = string.Join(" ", rawPara.TrimStart('#').Trim().Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
                if (clean.Length > 1200) clean = clean[..1200];
                if (clean.Length == 0) continue;

                int start = cursor;
                int end = start + clean.Length;
                cursor = end + 1;

                double h = Math.Min(0.18, Math.Max(0.04, Math.Ceiling(clean.Length / 90.0) * 0.024));
                double y = Math.Clamp(yCursor, 0.05, 0.85);
                yCursor = y + h + 0.025 > 0.92 ? 0.06 : y + h + 0.025;
                int pageNumber = (chunks.Count / 6) + 1;

                string blockType = "paragraph";
                if (rawPara.StartsWith('#') || (clean.Length < 70 && !clean.EndsWith('.')))
                    blockType = "heading";
                else if (rawPara.StartsWith("```", StringComparison.Ordinal) || clean.Contains("=>") || clean.Contains("();"))
                    blockType = "code";
                else if (clean.StartsWith("- ") || clean.StartsWith("* ") || clean.StartsWith("•"))
                    blockType = "list_item";
                else if (clean.Contains('=') && clean.Length < 110 && !clean.EndsWith('.'))
                    blockType = "equation";

                var bbox = new BoundingBox(0.07, Math.Round(y, 4), 0.86, Math.Round(h, 4));
                var spans = BuildProportionalSpans(clean, start, bbox);
                chunks.Add(new DocumentChunk
                {
                    Id = Guid.NewGuid(),
                    DocumentId = documentId,
                    ChunkIndex = chunks.Count,
                    ReadingOrder = chunks.Count,
                    ColumnIndex = 0,
                    CharStartIndex = start,
                    CharEndIndex = end,
                    BlockType = blockType,
                    PageNumber = pageNumber,
                    Content = clean,
                    TokenCount = (int)Math.Ceiling(clean.Length / 4.0),
                    Bbox = bbox,
                    LineBboxes = new List<LineBoundingBox>
                    {
                        new LineBoundingBox(bbox.X, bbox.Y, bbox.W, bbox.H, start, end, spans)
                    },
                    CreatedAt = DateTime.UtcNow
                });
            }

            return chunks;
        }

        private static List<SpanBoundingBox> BuildProportionalSpans(string text, int baseStart, BoundingBox box)
        {
            var spans = new List<SpanBoundingBox>();
            int len = Math.Max(1, text.Length);
            int i = 0;
            while (i < text.Length)
            {
                while (i < text.Length && char.IsWhiteSpace(text[i])) i++;
                if (i >= text.Length) break;
                int tokStart = i;
                while (i < text.Length && !char.IsWhiteSpace(text[i])) i++;
                int tokEnd = i;

                double sx = Math.Round(Math.Clamp(box.X + (tokStart / (double)len) * box.W, 0.0, 0.999), 4);
                double rawW = ((tokEnd - tokStart) / (double)len) * box.W;
                double sw = Math.Round(Math.Clamp(rawW, 0.001, Math.Max(0.001, 1.0 - sx)), 4);
                if (sx + sw > 1.0) sw = Math.Floor((1.0 - sx) * 10000.0) / 10000.0;

                spans.Add(new SpanBoundingBox(
                    sx,
                    box.Y,
                    Math.Max(0.001, sw),
                    box.H,
                    baseStart + tokStart,
                    baseStart + tokEnd));
            }
            return spans;
        }

        private static BatchIngestionItemResult Rejected(string fileName, string code, string message) =>
            new()
            {
                FileName = fileName,
                Status = "rejected",
                IsDuplicate = false,
                ErrorCode = code,
                ErrorMessage = message
            };
    }
}
