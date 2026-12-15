using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Extensions.Logging;
using Veritas.Core.Domain.Entities;
using Veritas.Core.Domain.Interfaces;

namespace Veritas.Core.Infrastructure.Services
{
    /// <summary>
    /// Reads scanned PDFs. Poppler draws each page, Tesseract writes a PDF that holds only the recognized words at
    /// their places, and the usual parser reads that file, so scans get the same boxes and reading order as other PDFs.
    /// Both tools are optional. Keep the settings in step with src/lib/ocr.ts.
    /// </summary>
    public class OcrService : IOcrService
    {
        private const int MaxPages = 50;
        /// <summary>Long side in pixels: 300 dpi on A4, and a fixed ceiling for pages of any claimed size.</summary>
        private const int PagePixels = 3508;
        private static readonly TimeSpan Timeout = TimeSpan.FromMinutes(4);
        /// <summary>Tesseract keeps several cores busy, so documents take turns.</summary>
        private static readonly SemaphoreSlim Turn = new(1, 1);

        private readonly IPdfCoordinateExtractor _extractor;
        private readonly ILogger<OcrService>? _logger;

        public OcrService(IPdfCoordinateExtractor extractor, ILogger<OcrService>? logger = null)
        {
            _extractor = extractor;
            _logger = logger;
        }

        public async Task<PdfExtractionResult?> RecognizeAsync(
            string pdfPath, int pageCount, Guid documentId, CancellationToken cancellationToken = default)
        {
            if (pageCount > MaxPages)
            {
                _logger?.LogWarning("OCR skipped for {DocumentId}: {Pages} pages, limit {Limit}", documentId, pageCount, MaxPages);
                return null;
            }

            await Turn.WaitAsync(cancellationToken);
            var workDir = Directory.CreateTempSubdirectory("veritas-ocr-").FullName;
            using var limit = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            limit.CancelAfter(Timeout);
            try
            {
                await RunAsync("pdftoppm", limit.Token,
                    "-png", "-gray", "-cropbox", "-scale-to", $"{PagePixels}", Path.GetFullPath(pdfPath), Path.Combine(workDir, "page"));

                // pdftoppm pads the page numbers, so names sort in page order
                var pages = Directory.GetFiles(workDir, "page-*.png").OrderBy(p => p, StringComparer.Ordinal);
                var list = Path.Combine(workDir, "pages.txt");
                await File.WriteAllLinesAsync(list, pages, limit.Token);

                var output = Path.Combine(workDir, "text");
                var languages = Environment.GetEnvironmentVariable("OCR_LANGUAGES");
                await RunAsync("tesseract", limit.Token,
                    list, output, "-l", string.IsNullOrWhiteSpace(languages) ? "eng+aze+rus" : languages, "-c", "textonly_pdf=1", "pdf");

                return await _extractor.ExtractLayoutWithBBoxAsync(output + ".pdf", documentId, limit.Token);
            }
            catch (Exception ex) when (!cancellationToken.IsCancellationRequested)
            {
                _logger?.LogWarning(ex, "OCR failed for document {DocumentId}", documentId);
                return null;
            }
            finally
            {
                Turn.Release();
                try { Directory.Delete(workDir, recursive: true); }
                catch (IOException ex) { _logger?.LogWarning(ex, "Could not remove {Directory}", workDir); }
            }
        }

        private static async Task RunAsync(string tool, CancellationToken ct, params string[] arguments)
        {
            var start = new ProcessStartInfo(tool) { RedirectStandardError = true, UseShellExecute = false, CreateNoWindow = true };
            foreach (var argument in arguments) start.ArgumentList.Add(argument);

            Process process;
            try
            {
                process = Process.Start(start)!;
            }
            catch (Win32Exception ex)
            {
                throw new InvalidOperationException($"'{tool}' is not installed.", ex);
            }

            using (process)
            {
                try
                {
                    var errors = await process.StandardError.ReadToEndAsync(ct);
                    await process.WaitForExitAsync(ct);
                    if (process.ExitCode != 0)
                        throw new InvalidOperationException($"'{tool}' failed with code {process.ExitCode}: {errors}");
                }
                finally
                {
                    if (!process.HasExited) process.Kill(entireProcessTree: true);
                }
            }
        }
    }
}
