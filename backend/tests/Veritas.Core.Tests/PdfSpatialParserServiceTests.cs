using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using Veritas.Core.Domain.Entities;
using Veritas.Core.Infrastructure.Services;
using Xunit;

namespace Veritas.Core.Tests
{
    public class PdfSpatialParserServiceTests
    {
        private readonly PdfSpatialParserService _parser = new();

        private static void AssertStrictNormalizedBounds(IEnumerable<DocumentChunk> chunks)
        {
            foreach (var chunk in chunks)
            {
                AssertBoxValid(chunk.Bbox, $"Chunk {chunk.ChunkIndex}");
                Assert.True(chunk.CharEndIndex > chunk.CharStartIndex);

                foreach (var line in chunk.LineBboxes)
                {
                    AssertBoxValid(line, $"Chunk {chunk.ChunkIndex} Line {line.CharStart}..{line.CharEnd}");
                    Assert.True(line.CharStart >= chunk.CharStartIndex);
                    Assert.True(line.CharEnd <= chunk.CharEndIndex);
                    Assert.NotEmpty(line.Spans);

                    int prevEnd = line.CharStart - 1;
                    foreach (var span in line.Spans)
                    {
                        AssertBoxValid(span, $"Chunk {chunk.ChunkIndex} Span {span.CharStart}..{span.CharEnd}");
                        Assert.True(span.CharStart >= line.CharStart);
                        Assert.True(span.CharEnd <= line.CharEnd);
                        Assert.True(span.CharEnd > span.CharStart);
                        Assert.True(span.CharStart > prevEnd);
                        prevEnd = span.CharEnd;

                        string slice = chunk.Content.Substring(
                            span.CharStart - chunk.CharStartIndex,
                            span.CharEnd - span.CharStart);
                        Assert.False(string.IsNullOrWhiteSpace(slice));
                        Assert.Equal(span.CharEnd - span.CharStart, slice.Length);
                    }
                }
            }
        }

        private static void AssertBoxValid(BoundingBox box, string label)
        {
            Assert.True(box.X >= 0.0, $"{label} X={box.X} < 0");
            Assert.True(box.Y >= 0.0, $"{label} Y={box.Y} < 0");
            Assert.True(box.W > 0.0, $"{label} W={box.W} <= 0");
            Assert.True(box.H > 0.0, $"{label} H={box.H} <= 0");
            Assert.True(box.X + box.W <= 1.0005, $"{label} X+W={box.X + box.W} > 1");
            Assert.True(box.Y + box.H <= 1.0005, $"{label} Y+H={box.Y + box.H} > 1");
        }

        [Theory]
        [InlineData(0)]
        [InlineData(90)]
        [InlineData(180)]
        [InlineData(270)]
        public async Task CropBoxAndRotationNormalizationProjectsTopHeadingAboveBody(int rotate)
        {
            // Asymmetric CropBox inside A4 [0 0 595 842] with an off-page watermark at (10, 10)
            int[] mediaBox = { 0, 0, 595, 842 };
            int[]? cropBox = { 40, 50, 560, 790 };

            string stream = rotate switch
            {
                0 => string.Join("\n",
                    TestPdfFixtureBuilder.EmitSentenceWords("1. Upright Heading", 80, 720, 14),
                    TestPdfFixtureBuilder.EmitSentenceWords("Body paragraph sits cleanly below heading inside CropBox.", 80, 560, 10),
                    TestPdfFixtureBuilder.EmitWords(new[] { new TestPdfFixtureBuilder.PlacedWord("OUTSIDE_CROPBOX", 10, 10, 10) })),
                90 => TestPdfFixtureBuilder.EmitWords(new[]
                {
                    new TestPdfFixtureBuilder.PlacedWord("1. Rotated 90 Heading", 95, 160, 14, "0 1 -1 0"),
                    new TestPdfFixtureBuilder.PlacedWord("Body paragraph sits cleanly below rotated heading inside CropBox.", 260, 160, 10, "0 1 -1 0"),
                    new TestPdfFixtureBuilder.PlacedWord("OUTSIDE_CROPBOX", 10, 10, 10, "0 1 -1 0"),
                }),
                180 => TestPdfFixtureBuilder.EmitWords(new[]
                {
                    new TestPdfFixtureBuilder.PlacedWord("1. Rotated 180 Heading", 480, 120, 14, "-1 0 0 -1"),
                    new TestPdfFixtureBuilder.PlacedWord("Body paragraph sits cleanly below inverted heading inside CropBox.", 480, 280, 10, "-1 0 0 -1"),
                    new TestPdfFixtureBuilder.PlacedWord("OUTSIDE_CROPBOX", 10, 10, 10, "-1 0 0 -1"),
                }),
                270 => TestPdfFixtureBuilder.EmitWords(new[]
                {
                    new TestPdfFixtureBuilder.PlacedWord("1. Rotated 270 Heading", 490, 620, 14, "0 -1 1 0"),
                    new TestPdfFixtureBuilder.PlacedWord("Body paragraph sits cleanly below rotated heading inside CropBox.", 320, 620, 10, "0 -1 1 0"),
                    new TestPdfFixtureBuilder.PlacedWord("OUTSIDE_CROPBOX", 10, 10, 10, "0 -1 1 0"),
                }),
                _ => throw new ArgumentOutOfRangeException(nameof(rotate))
            };

            string path = TestPdfFixtureBuilder.WriteTempPdf(
                new (string ContentStream, int[] MediaBox, int[]? CropBox, int Rotate)[]
                {
                    (stream, mediaBox, cropBox, rotate)
                });
            try
            {
                var chunks = await _parser.ExtractChunksWithBBoxAsync(path, Guid.NewGuid());
                Assert.True(chunks.Count >= 2);
                AssertStrictNormalizedBounds(chunks);
                Assert.DoesNotContain(chunks, c => c.Content.Contains("OUTSIDE_CROPBOX"));

                var heading = chunks.First(c => c.BlockType == "heading");
                var body = chunks.First(c => c.BlockType == "paragraph");
                Assert.True(heading.Bbox.Y < body.Bbox.Y, $"Rotation {rotate}: expected heading.Y ({heading.Bbox.Y}) < body.Y ({body.Bbox.Y})");
                Assert.True(heading.ReadingOrder < body.ReadingOrder);
            }
            finally
            {
                if (File.Exists(path)) File.Delete(path);
            }
        }

        [Fact]
        public async Task MixedAcademicLayoutPeelsHeadingsPreservesColumnsAndProtectsTables()
        {
            string stream = string.Join("\n",
                TestPdfFixtureBuilder.EmitSentenceWords("VERITAS Spatial Layout Architecture", 125, 765, 14),
                TestPdfFixtureBuilder.EmitSentenceWords("Left column establishes reading.", 48, 705, 9),
                TestPdfFixtureBuilder.EmitSentenceWords("Deterministic bounds keep left.", 48, 687, 9),
                TestPdfFixtureBuilder.EmitSentenceWords("Each subpixel token stays bounded.", 48, 669, 9),
                TestPdfFixtureBuilder.EmitSentenceWords("Right column tracks char offsets.", 335, 705, 9),
                TestPdfFixtureBuilder.EmitSentenceWords("Gutter detection splits columns.", 335, 687, 9),
                TestPdfFixtureBuilder.EmitSentenceWords("Citations lock amber spans.", 335, 669, 9),
                TestPdfFixtureBuilder.EmitSentenceWords("Table 1: Dual Engine Benchmark Matrix", 48, 615, 9),
                TestPdfFixtureBuilder.EmitWords(new[]
                {
                    new TestPdfFixtureBuilder.PlacedWord("Engine", 52, 588, 9),
                    new TestPdfFixtureBuilder.PlacedWord("Latency", 255, 588, 9),
                    new TestPdfFixtureBuilder.PlacedWord("Status", 435, 588, 9),
                    new TestPdfFixtureBuilder.PlacedWord("PdfPig", 52, 570, 9),
                    new TestPdfFixtureBuilder.PlacedWord("4.2ms", 255, 570, 9),
                    new TestPdfFixtureBuilder.PlacedWord("PASS", 435, 570, 9),
                    new TestPdfFixtureBuilder.PlacedWord("PdfJs", 52, 552, 9),
                    new TestPdfFixtureBuilder.PlacedWord("5.8ms", 255, 552, 9),
                    new TestPdfFixtureBuilder.PlacedWord("PASS", 435, 552, 9),
                }));

            string path = TestPdfFixtureBuilder.WriteTempPdf(new[] { (stream, new[] { 0, 0, 595, 842 }, (int[]?)null, 0) });
            try
            {
                var chunks = await _parser.ExtractChunksWithBBoxAsync(path, Guid.NewGuid());
                AssertStrictNormalizedBounds(chunks);

                var heading = chunks.First(c => c.BlockType == "heading");
                var leftCol = chunks.First(c => c.Content.Contains("subpixel"));
                var rightCol = chunks.First(c => c.Content.Contains("offsets"));
                var caption = chunks.First(c => c.BlockType == "caption");
                var table = chunks.First(c => c.BlockType == "table");

                Assert.Equal(0, leftCol.ColumnIndex);
                Assert.True(rightCol.ColumnIndex >= 1);
                Assert.True(leftCol.Bbox.X < rightCol.Bbox.X);

                Assert.True(heading.ReadingOrder < leftCol.ReadingOrder);
                Assert.True(leftCol.ReadingOrder < rightCol.ReadingOrder);
                Assert.True(rightCol.ReadingOrder < caption.ReadingOrder);
                Assert.True(caption.ReadingOrder < table.ReadingOrder);

                Assert.Contains("Engine", table.Content);
                Assert.Contains("4.2ms", table.Content);
                Assert.Contains("PASS", table.Content);
                Assert.Equal(3, table.LineBboxes.Count);

                var subpixelSpan = leftCol.LineBboxes
                    .SelectMany(l => l.Spans)
                    .FirstOrDefault(sp =>
                        leftCol.Content.Substring(sp.CharStart - leftCol.CharStartIndex, sp.CharEnd - sp.CharStart) == "subpixel");
                Assert.NotNull(subpixelSpan);
            }
            finally
            {
                if (File.Exists(path)) File.Delete(path);
            }
        }

        [Fact]
        public async Task ThreeColumnAcademicLayoutPreservesColumnOrderAndMonotonicOffsets()
        {
            string stream = string.Join("\n",
                TestPdfFixtureBuilder.EmitSentenceWords("Three Column Proceedings", 160, 770, 14),
                TestPdfFixtureBuilder.EmitSentenceWords("Col one line alpha beta.", 45, 710, 8),
                TestPdfFixtureBuilder.EmitSentenceWords("Col one wraps sentence.", 45, 694, 8),
                TestPdfFixtureBuilder.EmitSentenceWords("Col one third line here.", 45, 678, 8),
                TestPdfFixtureBuilder.EmitSentenceWords("Col two middle narrative.", 225, 710, 8),
                TestPdfFixtureBuilder.EmitSentenceWords("Col two second sentence.", 225, 694, 8),
                TestPdfFixtureBuilder.EmitSentenceWords("Col two third sentence.", 225, 678, 8),
                TestPdfFixtureBuilder.EmitSentenceWords("Col three closing proofs.", 405, 710, 8),
                TestPdfFixtureBuilder.EmitSentenceWords("Col three next theorem.", 405, 694, 8),
                TestPdfFixtureBuilder.EmitSentenceWords("Col three verified end.", 405, 678, 8));

            string path = TestPdfFixtureBuilder.WriteTempPdf(new[] { (stream, new[] { 0, 0, 595, 842 }, (int[]?)null, 0) });
            try
            {
                var chunks = await _parser.ExtractChunksWithBBoxAsync(path, Guid.NewGuid());
                AssertStrictNormalizedBounds(chunks);

                var c1 = chunks.First(c => c.Content.Contains("Col one"));
                var c2 = chunks.First(c => c.Content.Contains("Col two"));
                var c3 = chunks.First(c => c.Content.Contains("Col three"));

                Assert.True(c1.ColumnIndex < c2.ColumnIndex);
                Assert.True(c2.ColumnIndex < c3.ColumnIndex);
                Assert.True(c1.ReadingOrder < c2.ReadingOrder);
                Assert.True(c2.ReadingOrder < c3.ReadingOrder);
                Assert.True(c1.Bbox.X < c2.Bbox.X && c2.Bbox.X < c3.Bbox.X);
            }
            finally
            {
                if (File.Exists(path)) File.Delete(path);
            }
        }

        [Fact]
        public async Task MultiPageMarginArtifactsAndAllStructuralBlockTypesClassifyCleanly()
        {
            string page1 = string.Join("\n",
                TestPdfFixtureBuilder.EmitSentenceWords("VERITAS Research Header", 48, 805, 9),
                TestPdfFixtureBuilder.EmitSentenceWords("1. Architecture Overview", 48, 725, 13),
                TestPdfFixtureBuilder.EmitSentenceWords("R(t) = Σ(B_k) / T_DMA (4.2)", 48, 675, 10),
                TestPdfFixtureBuilder.EmitSentenceWords("const latencyMs = computeRrf(60);", 48, 640, 10),
                TestPdfFixtureBuilder.EmitSentenceWords("- Deterministic line span extraction", 48, 605, 10),
                TestPdfFixtureBuilder.EmitSentenceWords("Figure 1: Memory ring buffer topology", 48, 570, 9),
                TestPdfFixtureBuilder.EmitSentenceWords("Page 1", 275, 25, 9));

            string page2 = string.Join("\n",
                TestPdfFixtureBuilder.EmitSentenceWords("VERITAS Research Header", 48, 805, 9),
                TestPdfFixtureBuilder.EmitSentenceWords("Continuing empirical evaluation in standard body paragraph prose across the second page.", 48, 720, 10),
                TestPdfFixtureBuilder.EmitSentenceWords("Page 2", 275, 25, 9));

            string path = TestPdfFixtureBuilder.WriteTempPdf(new[]
            {
                (page1, new[] { 0, 0, 595, 842 }, (int[]?)null, 0),
                (page2, new[] { 0, 0, 595, 842 }, (int[]?)null, 0),
            });

            try
            {
                var chunks = await _parser.ExtractChunksWithBBoxAsync(path, Guid.NewGuid());
                AssertStrictNormalizedBounds(chunks);

                var types = chunks.Select(c => c.BlockType).ToHashSet(StringComparer.OrdinalIgnoreCase);
                Assert.Contains("header_footer", types);
                Assert.Contains("heading", types);
                Assert.Contains("equation", types);
                Assert.Contains("code", types);
                Assert.Contains("list_item", types);
                Assert.Contains("caption", types);
                Assert.Contains("paragraph", types);

                // Page 2 body prose must remain a paragraph while repeating headers/footers become header_footer
                Assert.Contains(chunks, c => c.PageNumber == 2 && c.BlockType == "paragraph");
                Assert.Contains(chunks, c => c.BlockType == "header_footer" && c.Content.Contains("VERITAS Research Header"));
            }
            finally
            {
                if (File.Exists(path)) File.Delete(path);
            }
        }

        [Fact]
        public async Task EmptyPagePdfReturnsZeroChunksWithoutThrowing()
        {
            string blankPage = "q Q";
            string path = TestPdfFixtureBuilder.WriteTempPdf(new[] { (blankPage, new[] { 0, 0, 595, 842 }, (int[]?)null, 0) });
            try
            {
                var chunks = await _parser.ExtractChunksWithBBoxAsync(path, Guid.NewGuid());
                Assert.Empty(chunks);
            }
            finally
            {
                if (File.Exists(path)) File.Delete(path);
            }
        }

        [Fact]
        public async Task LigatureAndSoftHyphenCanonicalizationProducesCleanAsciiTokens()
        {
            // Uses ToUnicode hex strings: <81>=ﬁ, <8D>=ﬂ, <AD>=soft-hyphen
            string stream = string.Join("\n",
                "BT /F1 11 Tf 1 0 0 1 50 740 Tm <816E64> Tj ET",
                "BT /F1 11 Tf 1 0 0 1 82 740 Tm <8D7578> Tj ET",
                "BT /F1 11 Tf 1 0 0 1 115 740 Tm <636FAD6F7264696E617465> Tj ET");

            string path = TestPdfFixtureBuilder.WriteTempPdf(
                new[] { (stream, new[] { 0, 0, 595, 842 }, (int[]?)null, 0) },
                includeToUnicodeLigatures: true);
            try
            {
                var result = await _parser.ExtractLayoutWithBBoxAsync(path, Guid.NewGuid());
                AssertStrictNormalizedBounds(result.Chunks);

                string full = string.Join(" ", result.Chunks.Select(c => c.Content));
                Assert.Contains("find", full);
                Assert.Contains("flux", full);
                Assert.Contains("coordinate", full);
                Assert.DoesNotContain("\uFB01", full, StringComparison.Ordinal);
                Assert.DoesNotContain("\uFB02", full, StringComparison.Ordinal);
                Assert.DoesNotContain("\u00AD", full, StringComparison.Ordinal);
            }
            finally
            {
                if (File.Exists(path)) File.Delete(path);
            }
        }

        [Fact]
        public async Task SubscriptAndSuperscriptFragmentsAttachToAdjacentEquationLine()
        {
            string stream = string.Join("\n",
                TestPdfFixtureBuilder.EmitWords(new[]
                {
                    new TestPdfFixtureBuilder.PlacedWord("1. Formula Verification", 48, 760, 14),
                    new TestPdfFixtureBuilder.PlacedWord("E", 48, 700, 12),
                    new TestPdfFixtureBuilder.PlacedWord("=", 62, 700, 12),
                    new TestPdfFixtureBuilder.PlacedWord("x", 75, 700, 12),
                    new TestPdfFixtureBuilder.PlacedWord("2", 83, 706, 7),
                    new TestPdfFixtureBuilder.PlacedWord("+", 92, 700, 12),
                    new TestPdfFixtureBuilder.PlacedWord("B", 104, 700, 12),
                    new TestPdfFixtureBuilder.PlacedWord("k", 113, 697, 7),
                    new TestPdfFixtureBuilder.PlacedWord("=", 123, 700, 12),
                    new TestPdfFixtureBuilder.PlacedWord("0", 136, 700, 12),
                }),
                TestPdfFixtureBuilder.EmitSentenceWords("Normal prose below the formula stays separated cleanly.", 48, 650, 11));

            string path = TestPdfFixtureBuilder.WriteTempPdf(new[] { (stream, new[] { 0, 0, 595, 842 }, (int[]?)null, 0) });
            try
            {
                var result = await _parser.ExtractLayoutWithBBoxAsync(path, Guid.NewGuid());
                AssertStrictNormalizedBounds(result.Chunks);

                var eqChunk = result.Chunks.FirstOrDefault(c => c.Content.Contains("E = x") && c.Content.Contains("B k"));
                Assert.NotNull(eqChunk);
                Assert.Equal("equation", eqChunk!.BlockType);
                Assert.Single(eqChunk.LineBboxes);
                Assert.DoesNotContain(result.Chunks, c => c.Id != eqChunk.Id && (c.Content.Trim() == "2" || c.Content.Trim() == "k"));
            }
            finally
            {
                if (File.Exists(path)) File.Delete(path);
            }
        }

        [Fact]
        public async Task ExtractLayoutWithBBoxReturnsLandscapeAndRotationPageMetrics()
        {
            string rotatedLandscapePage = TestPdfFixtureBuilder.EmitWords(new[]
            {
                new TestPdfFixtureBuilder.PlacedWord("Landscape Benchmark Report", 95, 160, 14, "0 1 -1 0"),
                new TestPdfFixtureBuilder.PlacedWord("Wide coordinate canvas renders upright.", 180, 160, 10, "0 1 -1 0"),
            });
            string blankLandscapePage = "q Q";

            string path = TestPdfFixtureBuilder.WriteTempPdf(new[]
            {
                (rotatedLandscapePage, new[] { 0, 0, 595, 842 }, (int[]?)null, 90),
                (blankLandscapePage, new[] { 0, 0, 842, 595 }, (int[]?)null, 0),
            });

            try
            {
                var result = await _parser.ExtractLayoutWithBBoxAsync(path, Guid.NewGuid());
                AssertStrictNormalizedBounds(result.Chunks);

                Assert.Equal(2, result.PageMetrics.Count);

                var p1 = result.PageMetrics[0];
                Assert.Equal(1, p1.PageNumber);
                Assert.True(p1.Width > 800 && p1.Height < 620, $"Expected landscape swapped dims, got {p1.Width}x{p1.Height}");
                Assert.True(p1.AspectRatio > 1.35, $"Expected aspectRatio > 1.35, got {p1.AspectRatio}");
                Assert.Equal("landscape", p1.Orientation);
                Assert.Equal(90, p1.Rotation);

                var p2 = result.PageMetrics[1];
                Assert.Equal(2, p2.PageNumber);
                Assert.Equal("landscape", p2.Orientation);
                Assert.Equal(0, p2.Rotation);
            }
            finally
            {
                if (File.Exists(path)) File.Delete(path);
            }
        }

        [Fact]
        public async Task NonZeroCropBoxOriginShiftsNormalizedCoordinatesAccurately()
        {
            string cs = TestPdfFixtureBuilder.EmitWords(new[]
            {
                new TestPdfFixtureBuilder.PlacedWord("OriginCheck", 140, 580, 12),
            });

            string path = TestPdfFixtureBuilder.WriteTempPdf(new[]
            {
                (cs, new[] { 0, 0, 595, 842 }, (int[]?)new[] { 100, 100, 500, 700 }, 0),
            });

            try
            {
                var result = await _parser.ExtractLayoutWithBBoxAsync(path, Guid.NewGuid());
                AssertStrictNormalizedBounds(result.Chunks);

                Assert.Single(result.PageMetrics);
                Assert.Equal(400.0, result.PageMetrics[0].Width);
                Assert.Equal(600.0, result.PageMetrics[0].Height);
                Assert.Equal("portrait", result.PageMetrics[0].Orientation);

                var chunk = Assert.Single(result.Chunks);
                // (140 - 100) / 400 = 0.10, proving CropBox lower-left origin is subtracted properly
                Assert.InRange(chunk.Bbox.X, 0.08, 0.14);
            }
            finally
            {
                if (File.Exists(path)) File.Delete(path);
            }
        }

        [Fact]
        public async Task MixedPortraitLandscapeBlankStressAndLatencyBenchmark()
        {
            string portraitColPage = string.Join("\n",
                TestPdfFixtureBuilder.EmitSentenceWords("VERITAS Quarterly Audit Header", 48, 805, 9),
                TestPdfFixtureBuilder.EmitSentenceWords("Left col analysis.", 55, 700, 9),
                TestPdfFixtureBuilder.EmitSentenceWords("Left col continued.", 55, 682, 9),
                TestPdfFixtureBuilder.EmitSentenceWords("Right col telemetry.", 325, 700, 9),
                TestPdfFixtureBuilder.EmitSentenceWords("Right col verified.", 325, 682, 9));

            string rotated270Landscape = TestPdfFixtureBuilder.EmitWords(new[]
            {
                new TestPdfFixtureBuilder.PlacedWord("Wide Landscape Section", 500, 760, 14, "0 -1 1 0"),
                new TestPdfFixtureBuilder.PlacedWord("Left", 430, 760, 10, "0 -1 1 0"),
                new TestPdfFixtureBuilder.PlacedWord("column", 430, 738, 10, "0 -1 1 0"),
                new TestPdfFixtureBuilder.PlacedWord("prose", 430, 700, 10, "0 -1 1 0"),
                new TestPdfFixtureBuilder.PlacedWord("runs", 430, 670, 10, "0 -1 1 0"),
                new TestPdfFixtureBuilder.PlacedWord("line", 412, 760, 10, "0 -1 1 0"),
                new TestPdfFixtureBuilder.PlacedWord("two", 412, 740, 10, "0 -1 1 0"),
                new TestPdfFixtureBuilder.PlacedWord("cleanly", 412, 718, 10, "0 -1 1 0"),
                new TestPdfFixtureBuilder.PlacedWord("here.", 412, 682, 10, "0 -1 1 0"),
                new TestPdfFixtureBuilder.PlacedWord("Right", 430, 380, 10, "0 -1 1 0"),
                new TestPdfFixtureBuilder.PlacedWord("column", 430, 352, 10, "0 -1 1 0"),
                new TestPdfFixtureBuilder.PlacedWord("metrics", 430, 314, 10, "0 -1 1 0"),
                new TestPdfFixtureBuilder.PlacedWord("stay", 430, 276, 10, "0 -1 1 0"),
                new TestPdfFixtureBuilder.PlacedWord("remain", 412, 380, 10, "0 -1 1 0"),
                new TestPdfFixtureBuilder.PlacedWord("ordered", 412, 344, 10, "0 -1 1 0"),
                new TestPdfFixtureBuilder.PlacedWord("together", 412, 305, 10, "0 -1 1 0"),
                new TestPdfFixtureBuilder.PlacedWord("here.", 412, 264, 10, "0 -1 1 0"),
            });

            var pages = new List<(string, int[], int[]?, int)>();
            for (int i = 0; i < 4; i++)
            {
                pages.Add((portraitColPage, new[] { 0, 0, 595, 842 }, null, 0));
                pages.Add((rotated270Landscape, new[] { 0, 0, 595, 842 }, null, 270));
                pages.Add(("q Q", new[] { 0, 0, 595, 842 }, null, 0));
            }

            string path = TestPdfFixtureBuilder.WriteTempPdf(pages);
            try
            {
                var sw = System.Diagnostics.Stopwatch.StartNew();
                var result = await _parser.ExtractLayoutWithBBoxAsync(path, Guid.NewGuid());
                sw.Stop();

                AssertStrictNormalizedBounds(result.Chunks);
                Assert.Equal(12, result.PageMetrics.Count);
                Assert.Equal("portrait", result.PageMetrics[0].Orientation);
                Assert.Equal("landscape", result.PageMetrics[1].Orientation);
                Assert.Equal(270, result.PageMetrics[1].Rotation);
                Assert.Equal(0, result.PageMetrics[2].Rotation);

                // Blank pages (3, 6, 9, 12) produce 0 chunks while geometry remains captured
                Assert.DoesNotContain(result.Chunks, c => c.PageNumber % 3 == 0);
                Assert.Contains(result.Chunks, c => c.PageNumber == 2 && c.ColumnIndex >= 1);
                Assert.True(sw.ElapsedMilliseconds < 4000, $"12-page spatial stress parse took {sw.ElapsedMilliseconds}ms");
            }
            finally
            {
                if (File.Exists(path)) File.Delete(path);
            }
        }
    }
}
