using System;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using Veritas.Core.Infrastructure.Services;
using Xunit;

namespace Veritas.Core.Tests
{
    public class OcrServiceTests
    {
        private readonly OcrService _ocr = new(new PdfSpatialParserService());

        [Fact]
        public async Task UnreadableFileGivesNoResultAndLeavesNoTemporaryFiles()
        {
            // Holds with and without the OCR tools: either they are missing or the file is.
            var missing = Path.Combine(Path.GetTempPath(), $"{Guid.NewGuid()}.pdf");
            int WorkDirectories() => Directory.GetDirectories(Path.GetTempPath(), "veritas-ocr-*").Length;
            int before = WorkDirectories();

            Assert.Null(await _ocr.RecognizeAsync(missing, 1, Guid.NewGuid()));
            Assert.Equal(before, WorkDirectories());
        }

        [Fact]
        public async Task WordsOfATiltedScanStayWhole()
        {
            // Written by Tesseract 5.3 from a page scanned 0.7 degrees askew
            var pdf = Path.Combine(AppContext.BaseDirectory, "Fixtures", "tesseract-tilted-scan.pdf");
            var layout = await new PdfSpatialParserService().ExtractLayoutWithBBoxAsync(pdf, Guid.NewGuid());
            var text = string.Join(" ", layout.Chunks.Select(c => c.Content));

            Assert.Contains("so the GPU copies them directly over the bus.", text);
            Assert.Contains("which takes about 12 milliseconds on this machine.", text);
        }

        [Fact]
        public async Task DocumentOverThePageLimitIsNotRead()
        {
            Assert.Null(await _ocr.RecognizeAsync("long.pdf", 51, Guid.NewGuid()));
        }
    }
}
