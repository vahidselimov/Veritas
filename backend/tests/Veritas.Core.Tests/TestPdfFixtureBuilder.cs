using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;

namespace Veritas.Core.Tests
{
    internal static class TestPdfFixtureBuilder
    {
        public sealed record PlacedWord(string Text, double X, double Y, double FontSize = 9.0, string Matrix = "1 0 0 1");

        public static string EscapePdfText(string raw) =>
            raw.Replace("\\", "\\\\").Replace("(", "\\(").Replace(")", "\\)");

        public static double EstimateWordWidth(string word, double fontSize)
        {
            double total = 0;
            foreach (char ch in word)
            {
                if ("il.,:;|! ".Contains(ch)) total += fontSize * 0.34;
                else if (ch == 'M' || ch == 'W') total += fontSize * 0.88;
                else if (char.IsUpper(ch)) total += fontSize * 0.72;
                else if (char.IsDigit(ch)) total += fontSize * 0.58;
                else total += fontSize * 0.54;
            }
            return total;
        }

        public static string EmitSentenceWords(string sentence, double startX, double y, double fontSize)
        {
            double x = startX;
            var sb = new StringBuilder();
            foreach (var word in sentence.Split(' ', StringSplitOptions.RemoveEmptyEntries))
            {
                int ix = (int)Math.Round(x);
                int iy = (int)Math.Round(y);
                sb.Append("BT /F1 ")
                  .Append(fontSize.ToString("0.##", CultureInfo.InvariantCulture))
                  .Append(" Tf 1 0 0 1 ")
                  .Append(ix)
                  .Append(' ')
                  .Append(iy)
                  .Append(" Tm (")
                  .Append(EscapePdfText(word))
                  .AppendLine(") Tj ET");

                x += EstimateWordWidth(word, fontSize) + fontSize * 0.45;
            }
            return sb.ToString();
        }

        public static string EmitWords(IEnumerable<PlacedWord> words)
        {
            var sb = new StringBuilder();
            foreach (var w in words)
            {
                sb.Append("BT /F1 ")
                  .Append(w.FontSize.ToString("0.##", CultureInfo.InvariantCulture))
                  .Append(" Tf ")
                  .Append(w.Matrix)
                  .Append(' ')
                  .Append(w.X.ToString("0.##", CultureInfo.InvariantCulture))
                  .Append(' ')
                  .Append(w.Y.ToString("0.##", CultureInfo.InvariantCulture))
                  .Append(" Tm (")
                  .Append(EscapePdfText(w.Text))
                  .AppendLine(") Tj ET");
            }
            return sb.ToString();
        }

        public static string WriteTempPdf(
            IEnumerable<(string ContentStream, int[] MediaBox, int[]? CropBox, int Rotate)> pages,
            bool includeToUnicodeLigatures = false)
        {
            var pageList = pages.ToList();
            var objects = new List<string>();

            var kidsRefs = new List<string>();
            int nextObjId = 3;
            var pageObjectInfos = new List<(int PageId, int ContentId, string Stream, int[] MediaBox, int[]? CropBox, int Rotate)>();
            foreach (var p in pageList)
            {
                int pageId = nextObjId++;
                int contentId = nextObjId++;
                kidsRefs.Add($"{pageId} 0 R");
                pageObjectInfos.Add((pageId, contentId, p.ContentStream, p.MediaBox, p.CropBox, p.Rotate));
            }
            int fontObjId = nextObjId++;
            int? toUnicodeObjId = includeToUnicodeLigatures ? nextObjId++ : null;

            objects.Add("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj");
            objects.Add($"2 0 obj\n<< /Type /Pages /Kids [{string.Join(" ", kidsRefs)}] /Count {pageObjectInfos.Count} >>\nendobj");

            foreach (var p in pageObjectInfos)
            {
                string media = $"[{string.Join(" ", p.MediaBox)}]";
                string crop = p.CropBox != null ? $" /CropBox [{string.Join(" ", p.CropBox)}]" : string.Empty;
                string rot = p.Rotate != 0 ? $" /Rotate {p.Rotate}" : string.Empty;
                objects.Add($"{p.PageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox {media}{crop}{rot} /Contents {p.ContentId} 0 R /Resources << /Font << /F1 {fontObjId} 0 R >> >> >>\nendobj");

                int byteLen = Encoding.UTF8.GetByteCount(p.Stream);
                objects.Add($"{p.ContentId} 0 obj\n<< /Length {byteLen} >>\nstream\n{p.Stream}\nendstream\nendobj");
            }

            if (toUnicodeObjId.HasValue)
            {
                string cmap = string.Join("\n",
                    "/CIDInit /ProcSet findresource begin",
                    "12 dict begin",
                    "begincmap",
                    "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
                    "/CMapName /Adobe-Identity-UCS def",
                    "/CMapType 2 def",
                    "1 begincodespacerange",
                    "<00> <FF>",
                    "endcodespacerange",
                    "5 beginbfchar",
                    "<81> <FB01>",
                    "<8D> <FB02>",
                    "<8F> <FB03>",
                    "<AD> <00AD>",
                    "<A0> <00A0>",
                    "endbfchar",
                    "1 beginbfrange",
                    "<20> <7E> <0020>",
                    "endbfrange",
                    "endcmap",
                    "CMapName currentdict /CMap defineresource pop",
                    "end",
                    "end");
                objects.Add($"{fontObjId} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding << /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences [ 129 /fi 141 /fl 143 /ff 173 /sfthyphen ] >> /ToUnicode {toUnicodeObjId.Value} 0 R >>\nendobj");
                objects.Add($"{toUnicodeObjId.Value} 0 obj\n<< /Length {Encoding.UTF8.GetByteCount(cmap)} >>\nstream\n{cmap}\nendstream\nendobj");
            }
            else
            {
                objects.Add($"{fontObjId} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj");
            }

            var sb = new StringBuilder();
            sb.Append("%PDF-1.4\n");
            var offsets = new List<int> { 0 };
            foreach (var obj in objects)
            {
                offsets.Add(Encoding.UTF8.GetByteCount(sb.ToString()));
                sb.Append(obj).Append('\n');
            }
            int xrefOffset = Encoding.UTF8.GetByteCount(sb.ToString());
            sb.Append($"xref\n0 {objects.Count + 1}\n");
            sb.Append("0000000000 65535 f \n");
            for (int i = 1; i < offsets.Count; i++)
            {
                sb.Append($"{offsets[i]:D10} 00000 n \n");
            }
            sb.Append($"trailer << /Size {objects.Count + 1} /Root 1 0 R >>\nstartxref\n{xrefOffset}\n%%EOF\n");

            string path = Path.Combine(Path.GetTempPath(), $"veritas-test-{Guid.NewGuid():N}.pdf");
            File.WriteAllText(path, sb.ToString(), Encoding.UTF8);
            return path;
        }
    }
}
