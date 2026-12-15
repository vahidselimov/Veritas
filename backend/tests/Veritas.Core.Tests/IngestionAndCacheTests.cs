using System;
using System.Collections.Generic;
using System.Text;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Veritas.Core.Domain.Entities;
using Veritas.Core.Infrastructure.Data;
using Veritas.Core.Infrastructure.Services;
using Xunit;

namespace Veritas.Core.Tests
{
    public class IngestionAndCacheTests
    {
        private readonly IngestionValidationService _validator = new();

        [Fact]
        public void ValidateUploadAcceptsValidPdfAndDetectsOpenAction()
        {
            byte[] validBytes = Encoding.Latin1.GetBytes("%PDF-1.7\n1 0 obj << /OpenAction 5 0 R >> endobj");
            var res = _validator.ValidateUpload("paper.pdf", validBytes.Length, validBytes);

            Assert.True(res.IsValid);
            Assert.Equal(".pdf", res.Extension);
            Assert.True(res.HasOpenAction);
        }

        [Theory]
        [InlineData("/JavaScript")]
        [InlineData("/JS (app.alert(1))")]
        [InlineData("/Launch")]
        [InlineData("/SubmitForm")]
        [InlineData("/ImportData")]
        [InlineData("/S/J#61vaScript")]
        [InlineData("/JS\n(app)")]
        [InlineData("/JS[1]")]
        [InlineData("/#4a#53 (x)")]
        [InlineData("/S/L#61unch")]
        public void ValidateUploadBlocksActivePdfTriggers(string trigger)
        {
            byte[] unsafePdf = Encoding.Latin1.GetBytes($"%PDF-1.4\n1 0 obj << {trigger} >> endobj");
            var res = _validator.ValidateUpload("malicious.pdf", unsafePdf.Length, unsafePdf);

            Assert.False(res.IsValid);
            Assert.Equal("SECURITY_ACTIVE_CONTENT_BLOCKED", res.ErrorCode);
        }

        [Theory]
        [InlineData("<</JSON 1 /LaunchPad 2>>")]
        [InlineData("<</Length 9>>\nstream\nx/JS (y\nendstream")]
        public void ValidateUploadIgnoresLongerNamesAndCompressedBytes(string body)
        {
            byte[] pdf = Encoding.Latin1.GetBytes($"%PDF-1.4\n{body}");
            Assert.True(_validator.ValidateUpload("ok.pdf", pdf.Length, pdf).IsValid);
        }

        [Fact]
        public void ValidateUploadRejectsNameTooLongForDisk()
        {
            byte[] text = Encoding.UTF8.GetBytes("hi");
            var res = _validator.ValidateUpload(new string('a', 250) + ".txt", text.Length, text);
            Assert.Equal("INVALID_NAME", res.ErrorCode);
        }

        [Fact]
        public void ValidateUploadRejectsBadMagicBytesUnsupportedExtensionsAndBinaryText()
        {
            byte[] badMagic = Encoding.UTF8.GetBytes("NOT_A_PDF_HEADER");
            var badPdfRes = _validator.ValidateUpload("broken.pdf", badMagic.Length, badMagic);
            Assert.False(badPdfRes.IsValid);
            Assert.Equal("INVALID_PDF_HEADER", badPdfRes.ErrorCode);

            var extRes = _validator.ValidateUpload("script.exe", badMagic.Length, badMagic);
            Assert.False(extRes.IsValid);
            Assert.Equal("UNSUPPORTED_EXTENSION", extRes.ErrorCode);

            byte[] binaryTxt = { 0x41, 0x00, 0x42 };
            var binTxtRes = _validator.ValidateUpload("notes.txt", binaryTxt.Length, binaryTxt);
            Assert.False(binTxtRes.IsValid);
            Assert.Equal("BINARY_CONTENT_IN_TEXT", binTxtRes.ErrorCode);

            var oversized = _validator.ValidateUpload("huge.pdf", IngestionValidationService.MaxFileSizeBytes + 1, Encoding.ASCII.GetBytes("%PDF-1.4"));
            Assert.False(oversized.IsValid);
            Assert.Equal("FILE_TOO_LARGE", oversized.ErrorCode);
        }

        [Fact]
        public void SanitizeExtractedTextStripsNullAndControlCharacters()
        {
            string dirty = "Clean\0Line\u0007\u001B\tTabbed\nEnd";
            string clean = _validator.SanitizeExtractedText(dirty);
            Assert.Equal("CleanLine\tTabbed\nEnd", clean);
        }

        [Fact]
        public async Task CoordinateCacheTracksSpansPageBucketsAndBoundsIntegrity()
        {
            using var memoryCache = new MemoryCache(new MemoryCacheOptions());
            var dbOptions = new DbContextOptionsBuilder<VeritasDbContext>()
                .UseNpgsql("Host=127.0.0.1;Port=5433;Database=veritas;Username=postgres;Password=postgres")
                .Options;
            await using var dbContext = new VeritasDbContext(dbOptions);
            var service = new CoordinateCacheService(memoryCache, dbContext);

            Guid docId = Guid.NewGuid();
            var chunks = new List<DocumentChunk>
            {
                new()
                {
                    DocumentId = docId,
                    ChunkIndex = 0,
                    ReadingOrder = 0,
                    ColumnIndex = 0,
                    PageNumber = 1,
                    CharStartIndex = 0,
                    CharEndIndex = 11,
                    BlockType = "heading",
                    Content = "Title Block",
                    Bbox = new BoundingBox(0.1, 0.1, 0.8, 0.05),
                    LineBboxes = new List<LineBoundingBox>
                    {
                        new(0.1, 0.1, 0.8, 0.05, 0, 11, new List<SpanBoundingBox>
                        {
                            new(0.1, 0.1, 0.3, 0.05, 0, 5),
                            new(0.45, 0.1, 0.45, 0.05, 6, 11),
                        })
                    }
                },
                new()
                {
                    DocumentId = docId,
                    ChunkIndex = 1,
                    ReadingOrder = 1,
                    ColumnIndex = 1,
                    PageNumber = 2,
                    CharStartIndex = 12,
                    CharEndIndex = 20,
                    BlockType = "equation",
                    Content = "E = mc^2",
                    Bbox = new BoundingBox(0.5, 0.2, 0.3, 0.04),
                    LineBboxes = new List<LineBoundingBox>
                    {
                        new(0.5, 0.2, 0.3, 0.04, 12, 20, new List<SpanBoundingBox>
                        {
                            new(0.5, 0.2, 0.05, 0.04, 12, 13),
                        })
                    }
                }
            };

            service.WarmDocumentCache(docId, chunks);

            var all = await service.GetOrLoadChunksAsync(docId, null);
            Assert.True(all.CacheHit);
            Assert.True(all.BoundsVerified);
            Assert.Equal(2, all.ColumnCount);
            Assert.Equal(20, all.TotalCharacters);
            Assert.Equal(3, all.TotalSpans);
            Assert.Equal(1, all.BlockTypeCounts["heading"]);
            Assert.Equal(1, all.BlockTypeCounts["equation"]);

            var page2 = await service.GetOrLoadChunksAsync(docId, 2);
            Assert.True(page2.CacheHit);
            Assert.Single(page2.Chunks);
            Assert.Equal(1, page2.TotalSpans);

            // Out-of-bounds span triggers BoundsVerified = false
            Guid badDocId = Guid.NewGuid();
            service.WarmDocumentCache(badDocId, new[]
            {
                new DocumentChunk
                {
                    DocumentId = badDocId,
                    PageNumber = 1,
                    CharStartIndex = 0,
                    CharEndIndex = 4,
                    Content = "test",
                    Bbox = new BoundingBox(0.1, 0.1, 0.2, 0.04),
                    LineBboxes = new List<LineBoundingBox>
                    {
                        new(0.1, 0.1, 0.2, 0.04, 0, 4, new List<SpanBoundingBox>
                        {
                            new(0.95, 0.1, 0.2, 0.04, 0, 4) // X + W > 1.0005
                        })
                    }
                }
            });

            var badResult = await service.GetOrLoadChunksAsync(badDocId, null);
            Assert.False(badResult.BoundsVerified);
        }
    }
}
