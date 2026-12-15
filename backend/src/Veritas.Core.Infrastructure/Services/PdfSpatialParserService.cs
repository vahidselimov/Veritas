using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using UglyToad.PdfPig;
using UglyToad.PdfPig.Content;
using UglyToad.PdfPig.Core;
using Veritas.Core.Domain.Entities;
using Veritas.Core.Domain.Interfaces;

namespace Veritas.Core.Infrastructure.Services
{
    /// <summary>
    /// Deterministic PDF spatial parser implementing CropBox/rotation geometry normalization,
    /// Recursive XY-Cut column ordering, header/footer isolation, structural block classification,
    /// character offset mapping, and bounded [0..1] sub-pixel bounding box extraction.
    /// </summary>
    public class PdfSpatialParserService : IPdfCoordinateExtractor
    {
        private static readonly Regex PaginationRegex = new(
            @"^(?:page\s+\d+(?:\s*(?:of|/)\s*\d+)?|\d+\s*/\s*\d+|[-\u2013\u2014]\s*\d+\s*[-\u2013\u2014]|\d{1,4})$",
            RegexOptions.IgnoreCase | RegexOptions.Compiled);

        private static readonly Regex CaptionRegex = new(
            @"^(?:figure|fig\.?|table|listing|algorithm|chart)\s+\d+(?:[:.\-\s]|$)",
            RegexOptions.IgnoreCase | RegexOptions.Compiled);

        private static readonly Regex EquationNumberRegex = new(
            @"(?:^equation\s+\d+|\(\d+(?:\.\d+)?\)$)",
            RegexOptions.IgnoreCase | RegexOptions.Compiled);

        private static readonly Regex OrderedListRegex = new(
            @"^(?:\d+[.)]\s+|\([a-z0-9]+\)\s+|[a-z]\)\s+)",
            RegexOptions.IgnoreCase | RegexOptions.Compiled);

        private static readonly Regex CodePrefixRegex = new(
            @"^(?:public|private|protected|async|const|let|var|function|class|interface|export|import|SELECT|CREATE\s+TABLE|return)\b",
            RegexOptions.Compiled);

        private static readonly Regex DigitsRegex = new(@"\d+", RegexOptions.Compiled);

        private sealed record WordBox(
            string Text,
            double Left,
            double Right,
            double Bottom,
            double Top,
            double Height
        )
        {
            public double MidY => (Bottom + Top) / 2.0;
        }

        private sealed record LayoutSegment(List<WordBox> Words, int ColumnIndex);

        private sealed class VisualLine
        {
            public int PageNumber { get; init; }
            public int ColumnIndex { get; init; }
            public List<WordBox> Words { get; init; } = new();
            public string Text { get; init; } = string.Empty;
            public double Left { get; init; }
            public double Right { get; init; }
            public double Bottom { get; init; }
            public double Top { get; init; }
            public double MedianHeight { get; init; }
            public int InternalColumnGapCount { get; init; }
            public string BlockType { get; set; } = "paragraph";
            public bool IsMarginArtifact { get; set; }
            public bool StartsListItem { get; set; }
        }

        private sealed class PageLayoutFrame
        {
            public int PageNumber { get; init; }
            public double DisplayWidth { get; init; }
            public double DisplayHeight { get; init; }
            public double MedianHeight { get; init; }
            public List<VisualLine> OrderedLines { get; init; } = new();
        }

        public async Task<List<DocumentChunk>> ExtractChunksWithBBoxAsync(
            string filePath,
            Guid documentId,
            CancellationToken cancellationToken = default)
        {
            var result = await ExtractLayoutWithBBoxAsync(filePath, documentId, cancellationToken);
            return result.Chunks;
        }

        public Task<PdfExtractionResult> ExtractLayoutWithBBoxAsync(
            string filePath,
            Guid documentId,
            CancellationToken cancellationToken = default)
        {
            if (!File.Exists(filePath))
            {
                throw new FileNotFoundException($"PDF file not found at: {filePath}");
            }

            var pageFrames = new List<PageLayoutFrame>();
            var pageMetrics = new List<PageMetric>();

            using (var document = PdfDocument.Open(filePath))
            {
                foreach (var page in document.GetPages())
                {
                    cancellationToken.ThrowIfCancellationRequested();

                    double displayW = page.Width > 0 ? page.Width : 595.28;
                    double displayH = page.Height > 0 ? page.Height : 841.89;
                    int rotation = ((page.Rotation.Value % 360) + 360) % 360;
                    double aspectRatio = Math.Round(displayW / Math.Max(1.0, displayH), 4);
                    string orientation = displayW > displayH ? "landscape" : "portrait";

                    pageMetrics.Add(new PageMetric
                    {
                        PageNumber = page.Number,
                        Width = Math.Round(displayW, 2),
                        Height = Math.Round(displayH, 2),
                        AspectRatio = aspectRatio,
                        Orientation = orientation,
                        Rotation = rotation,
                    });

                    var rawWordBoxes = ReadWords(page)
                        .Where(w => !string.IsNullOrWhiteSpace(w.Text))
                        .Select(w => NormalizeWordToDisplaySpace(
                            SanitizeText(w.Text.Trim()),
                            w.BoundingBox,
                            displayW,
                            displayH))
                        .Where(w => w != null && !string.IsNullOrEmpty(w.Text))
                        .Cast<WordBox>()
                        .ToList();

                    var wordBoxes = rawWordBoxes
                        .SelectMany(SplitWordBoxIfNeeded)
                        .ToList();

                    if (wordBoxes.Count == 0)
                    {
                        continue;
                    }

                    double medianHeight = ComputeMedian(wordBoxes.Select(w => w.Height));

                    // 1. Recursive XY-Cut partitions multi-column pages without interleaving columns
                    var orderedSegments = PartitionWithXyCut(wordBoxes, medianHeight, columnStart: 0);

                    // 2. Group ordered words inside each column segment into visual text lines
                    var orderedLines = new List<VisualLine>();
                    foreach (var segment in orderedSegments)
                    {
                        orderedLines.AddRange(
                            GroupWordsIntoLines(segment.Words, page.Number, segment.ColumnIndex, medianHeight));
                    }

                    pageFrames.Add(new PageLayoutFrame
                    {
                        PageNumber = page.Number,
                        DisplayWidth = displayW,
                        DisplayHeight = displayH,
                        MedianHeight = medianHeight,
                        OrderedLines = orderedLines,
                    });
                }
            }

            // 3. Cross-page running header/footer detection & structural block classification
            MarkMarginArtifacts(pageFrames);
            foreach (var frame in pageFrames)
            {
                foreach (var line in frame.OrderedLines)
                {
                    ClassifyVisualLine(line, frame.MedianHeight);
                }
            }

            // 4. Semantic + structural chunking with monotonic character offsets and bounded [0..1] BBoxes
            var chunks = new List<DocumentChunk>();
            int globalChunkIndex = 0;
            int globalCharCursor = 0;

            foreach (var frame in pageFrames)
            {
                cancellationToken.ThrowIfCancellationRequested();
                var pageChunks = BuildSemanticChunks(
                    frame.OrderedLines,
                    documentId,
                    frame.PageNumber,
                    frame.DisplayWidth,
                    frame.DisplayHeight,
                    frame.MedianHeight,
                    ref globalChunkIndex,
                    ref globalCharCursor);
                chunks.AddRange(pageChunks);
            }

            return Task.FromResult(new PdfExtractionResult
            {
                Chunks = chunks,
                PageMetrics = pageMetrics,
            });
        }

        /// <summary>
        /// OCR text needs its own grouping. Tesseract stretches an invisible font over each scanned word, which breaks
        /// the letter distances that PdfPig groups by when a page is askew. It prints one word per command, though.
        /// </summary>
        private static IEnumerable<Word> ReadWords(Page page)
        {
            if (!page.Letters.Any(l => l.FontName?.Contains("GlyphLessFont", StringComparison.Ordinal) == true))
            {
                return page.GetWords();
            }

            return page.Letters
                .Where(l => !string.IsNullOrWhiteSpace(l.Value))
                .GroupBy(l => l.TextSequence)
                .Select(word => new Word(word.ToList()));
        }

        private static WordBox? NormalizeWordToDisplaySpace(
            string text,
            PdfRectangle bbox,
            double displayW,
            double displayH)
        {
            if (string.IsNullOrEmpty(text))
            {
                return null;
            }

            // UglyToad.PdfPig already projects page.Width, page.Height, and Word.BoundingBox
            // into rotated CropBox display coordinates, though inverted glyph matrices on some
            // rotated PDFs can invert Left/Right or Bottom/Top.
            double rawLeft = Math.Min(bbox.Left, bbox.Right);
            double rawRight = Math.Max(bbox.Left, bbox.Right);
            double rawBottom = Math.Min(bbox.Bottom, bbox.Top);
            double rawTop = Math.Max(bbox.Bottom, bbox.Top);

            if (rawRight <= 0 || rawLeft >= displayW || rawTop <= 0 || rawBottom >= displayH)
            {
                return null;
            }

            double uLeft = Clamp(rawLeft, 0, displayW);
            double uRight = Clamp(rawRight, uLeft, displayW);
            double uBottom = Clamp(rawBottom, 0, displayH);
            double uTop = Clamp(rawTop, uBottom, displayH);

            double h = Math.Max(1.0, uTop - uBottom);
            return new WordBox(text, uLeft, uRight, uBottom, uTop, h);
        }

        private static IEnumerable<WordBox> SplitWordBoxIfNeeded(WordBox box)
        {
            string raw = box.Text;
            bool hasSpace = false;
            for (int i = 0; i < raw.Length; i++)
            {
                if (char.IsWhiteSpace(raw[i]))
                {
                    hasSpace = true;
                    break;
                }
            }

            if (!hasSpace)
            {
                yield return box;
                yield break;
            }

            double width = Math.Max(1.0, box.Right - box.Left);
            int totalLen = Math.Max(1, raw.Length);
            int idx = 0;
            while (idx < raw.Length)
            {
                while (idx < raw.Length && char.IsWhiteSpace(raw[idx])) idx++;
                if (idx >= raw.Length) break;
                int start = idx;
                while (idx < raw.Length && !char.IsWhiteSpace(raw[idx])) idx++;
                int end = idx;

                string token = raw.Substring(start, end - start);
                double tokLeft = box.Left + (start / (double)totalLen) * width;
                double tokRight = box.Left + (end / (double)totalLen) * width;
                if (tokRight <= tokLeft) tokRight = tokLeft + 1.0;

                yield return new WordBox(token, tokLeft, tokRight, box.Bottom, box.Top, box.Height);
            }
        }

        private static void MarkMarginArtifacts(List<PageLayoutFrame> frames)
        {
            var marginSignatures = new Dictionary<string, HashSet<int>>(StringComparer.Ordinal);
            var candidateLines = new List<(VisualLine Line, int Page, string Key)>();

            foreach (var frame in frames)
            {
                foreach (var line in frame.OrderedLines)
                {
                    double normTop = (frame.DisplayHeight - line.Top) / frame.DisplayHeight;
                    double normBottom = (frame.DisplayHeight - line.Bottom) / frame.DisplayHeight;
                    bool inTopMargin = normTop < 0.068;
                    bool inBottomMargin = normBottom > 0.932;

                    if (!inTopMargin && !inBottomMargin)
                    {
                        continue;
                    }

                    string trimmed = line.Text.Trim();
                    if (PaginationRegex.IsMatch(trimmed))
                    {
                        line.IsMarginArtifact = true;
                        continue;
                    }

                    string band = inTopMargin ? "TOP" : "BOT";
                    string normalizedSig = $"{band}:{DigitsRegex.Replace(trimmed.ToLowerInvariant(), "#")}";
                    if (!marginSignatures.TryGetValue(normalizedSig, out var pages))
                    {
                        pages = new HashSet<int>();
                        marginSignatures[normalizedSig] = pages;
                    }
                    pages.Add(frame.PageNumber);
                    candidateLines.Add((line, frame.PageNumber, normalizedSig));
                }
            }

            foreach (var (line, _, key) in candidateLines)
            {
                if (marginSignatures.TryGetValue(key, out var pages) && pages.Count >= 2)
                {
                    line.IsMarginArtifact = true;
                }
            }
        }

        private static void ClassifyVisualLine(VisualLine line, double pageMedianHeight)
        {
            string trimmed = line.Text.Trim();
            if (line.IsMarginArtifact)
            {
                line.BlockType = "header_footer";
                return;
            }

            if (CaptionRegex.IsMatch(trimmed))
            {
                line.BlockType = "caption";
                return;
            }

            if (EquationNumberRegex.IsMatch(trimmed) ||
                (HasSpecialMathSymbol(trimmed) && (trimmed.Contains('=') || trimmed.Contains('→') || line.Words.Count <= 18)))
            {
                line.BlockType = "equation";
                return;
            }

            if (IsLikelyHeading(line, pageMedianHeight))
            {
                line.BlockType = "heading";
                return;
            }

            if (IsMultiCellTabularRow(line))
            {
                line.BlockType = "table";
                return;
            }

            if (IsLikelyCode(trimmed))
            {
                line.BlockType = "code";
                return;
            }

            if (IsLikelyEquation(trimmed, line.Words.Count))
            {
                line.BlockType = "equation";
                return;
            }

            if (IsListItemStart(trimmed))
            {
                line.BlockType = "list_item";
                line.StartsListItem = true;
                return;
            }

            line.BlockType = "paragraph";
        }

        private sealed record RawRow(
            List<WordBox> Words,
            double Left,
            double Right,
            double Bottom,
            double Top,
            double MidY,
            double MedianHeight,
            int InternalGapCount,
            string Text);

        private static List<RawRow> GroupRawRows(List<WordBox> words, double medianHeight)
        {
            if (words.Count == 0)
            {
                return new List<RawRow>();
            }

            double lineTolerance = Math.Max(2.5, medianHeight * 0.55);
            var ySorted = words.OrderByDescending(w => w.MidY).ThenBy(w => w.Left).ToList();

            var rawGroups = new List<List<WordBox>>();
            var currentLine = new List<WordBox> { ySorted[0] };
            double anchorMidY = ySorted[0].MidY;

            for (int i = 1; i < ySorted.Count; i++)
            {
                var w = ySorted[i];
                if (Math.Abs(w.MidY - anchorMidY) <= lineTolerance)
                {
                    currentLine.Add(w);
                    anchorMidY = currentLine.Average(x => x.MidY);
                }
                else
                {
                    rawGroups.Add(currentLine);
                    currentLine = new List<WordBox> { w };
                    anchorMidY = w.MidY;
                }
            }
            rawGroups.Add(currentLine);

            // Attach mathematical sub/superscript & small inline citation fragments to adjacent taller host lines
            AttachScriptFragments(rawGroups, medianHeight);

            return rawGroups
                .Select(group =>
                {
                    var ordered = group.OrderBy(w => w.Left).ToList();
                    double lineMedH = ComputeMedian(ordered.Select(w => w.Height));
                    double gapCutoff = Math.Max(16.0, lineMedH * 1.9);
                    int gapCount = 0;
                    for (int idx = 1; idx < ordered.Count; idx++)
                    {
                        if (ordered[idx].Left - ordered[idx - 1].Right > gapCutoff)
                        {
                            gapCount++;
                        }
                    }

                    return new RawRow(
                        ordered,
                        ordered.Min(w => w.Left),
                        ordered.Max(w => w.Right),
                        ordered.Min(w => w.Bottom),
                        ordered.Max(w => w.Top),
                        ordered.Average(w => w.MidY),
                        lineMedH,
                        gapCount,
                        string.Join(" ", ordered.Select(w => w.Text)));
                })
                .OrderByDescending(r => r.MidY)
                .ThenBy(r => r.Left)
                .ToList();
        }

        private static void AttachScriptFragments(List<List<WordBox>> rawGroups, double medianHeight)
        {
            if (rawGroups.Count <= 1) return;

            var attached = new bool[rawGroups.Count];
            double scriptMaxH = medianHeight * 0.78;
            double maxXGap = Math.Max(14.0, medianHeight * 1.35);

            for (int i = 0; i < rawGroups.Count; i++)
            {
                var frag = rawGroups[i];
                if (frag.Count == 0 || frag.Count > 3) continue;

                int fragCharLen = 0;
                double fragMaxH = 0.0;
                double fragLeft = double.MaxValue;
                double fragRight = double.MinValue;
                double fragBottom = double.MaxValue;
                double fragTop = double.MinValue;

                foreach (var w in frag)
                {
                    fragCharLen += w.Text.Length;
                    if (w.Height > fragMaxH) fragMaxH = w.Height;
                    if (w.Left < fragLeft) fragLeft = w.Left;
                    if (w.Right > fragRight) fragRight = w.Right;
                    if (w.Bottom < fragBottom) fragBottom = w.Bottom;
                    if (w.Top > fragTop) fragTop = w.Top;
                }

                if (fragCharLen > 12 || fragMaxH > scriptMaxH)
                {
                    continue;
                }

                double fragMidY = frag.Average(w => w.MidY);
                int bestHostIdx = -1;
                double bestScore = double.MaxValue;

                for (int hIdx = 0; hIdx < rawGroups.Count; hIdx++)
                {
                    if (hIdx == i || attached[hIdx]) continue;
                    var host = rawGroups[hIdx];
                    if (host.Count == 0) continue;

                    double hostMaxH = host.Max(w => w.Height);
                    if (hostMaxH <= fragMaxH * 1.15 || hostMaxH <= scriptMaxH)
                    {
                        continue;
                    }

                    double minWordGapX = double.MaxValue;
                    bool matchesAnyWordVertically = false;

                    foreach (var hw in host)
                    {
                        double dx = fragLeft > hw.Right
                            ? fragLeft - hw.Right
                            : (hw.Left > fragRight ? hw.Left - fragRight : 0.0);
                        if (dx > maxXGap) continue;

                        double vPad = Math.Max(2.0, hw.Height * 0.30);
                        bool overlapsVert = fragBottom <= hw.Top + vPad && fragTop >= hw.Bottom - vPad;
                        bool midClose = Math.Abs(fragMidY - hw.MidY) <= Math.Max(4.0, hw.Height * 0.95);
                        if (!overlapsVert || !midClose) continue;

                        matchesAnyWordVertically = true;
                        if (dx < minWordGapX) minWordGapX = dx;
                    }

                    if (!matchesAnyWordVertically) continue;

                    double hostMidY = host.Where(w => w.Height >= fragMaxH * 1.15)
                        .DefaultIfEmpty(host[0])
                        .Average(w => w.MidY);
                    double score = minWordGapX * 2.0 + Math.Abs(fragMidY - hostMidY);
                    if (score < bestScore)
                    {
                        bestScore = score;
                        bestHostIdx = hIdx;
                    }
                }

                if (bestHostIdx >= 0)
                {
                    rawGroups[bestHostIdx].AddRange(frag);
                    attached[i] = true;
                }
            }

            for (int i = rawGroups.Count - 1; i >= 0; i--)
            {
                if (attached[i])
                {
                    rawGroups.RemoveAt(i);
                }
            }
        }

        private static List<LayoutSegment> PartitionWithXyCut(
            List<WordBox> words,
            double medianHeight,
            int columnStart)
        {
            if (words.Count == 0)
            {
                return new List<LayoutSegment>();
            }

            var rawRows = GroupRawRows(words, medianHeight);
            if (words.Count <= 2 || rawRows.Count <= 1)
            {
                var sortedLeaf = words
                    .OrderByDescending(w => Math.Round(w.MidY / Math.Max(2.0, medianHeight * 0.5)))
                    .ThenBy(w => w.Left)
                    .ToList();
                return new List<LayoutSegment> { new(sortedLeaf, columnStart) };
            }

            double minY = words.Min(w => w.Bottom);
            double maxY = words.Max(w => w.Top);
            double regionHeight = maxY - minY;
            double gutterThreshold = Math.Max(14.0, medianHeight * 1.35);

            // Step 1: Peel spanning full-width bands (titles/abstracts/tables/captions) or table-to-prose
            // transitions BEFORE locking into vertical multi-column cuts.
            var (hasBandCut, bandCutY) = FindBandCutSplittingSpanningContent(rawRows, medianHeight, gutterThreshold);
            if (hasBandCut)
            {
                var topWords = words.Where(w => w.MidY >= bandCutY).ToList();
                var bottomWords = words.Where(w => w.MidY < bandCutY).ToList();
                if (topWords.Count > 0 && bottomWords.Count > 0)
                {
                    var result = new List<LayoutSegment>();
                    result.AddRange(PartitionWithXyCut(topWords, medianHeight, columnStart));
                    result.AddRange(PartitionWithXyCut(bottomWords, medianHeight, columnStart));
                    return result;
                }
            }

            // Step 2: Vertical column gutter split (guarded against slicing aligned tables vertically)
            var (hasXCut, xCutPos, _) = regionHeight > medianHeight * 2.1 && words.Count >= 4
                ? FindWidestColumnGutter(words, gutterThreshold, medianHeight)
                : (false, 0.0, 0.0);

            if (hasXCut && !IsMultiColumnTableRegion(rawRows, xCutPos, medianHeight))
            {
                var leftWords = words.Where(w => (w.Left + w.Right) / 2.0 <= xCutPos).ToList();
                var rightWords = words.Where(w => (w.Left + w.Right) / 2.0 > xCutPos).ToList();
                if (leftWords.Count > 0 && rightWords.Count > 0)
                {
                    var leftSegments = PartitionWithXyCut(leftWords, medianHeight, columnStart);
                    int nextCol = leftSegments.Count > 0
                        ? leftSegments.Max(s => s.ColumnIndex) + 1
                        : columnStart + 1;
                    var rightSegments = PartitionWithXyCut(rightWords, medianHeight, nextCol);

                    leftSegments.AddRange(rightSegments);
                    return leftSegments;
                }
            }

            // Step 3: Horizontal whitespace cut inside column/table band
            var (hasYCut, yCutPos, yGap) = FindWidestYCut(words);
            if (hasYCut && yGap >= Math.Max(1.0, medianHeight * 0.12))
            {
                var topWords = words.Where(w => w.MidY >= yCutPos).ToList();
                var bottomWords = words.Where(w => w.MidY < yCutPos).ToList();
                if (topWords.Count > 0 && bottomWords.Count > 0)
                {
                    var result = new List<LayoutSegment>();
                    result.AddRange(PartitionWithXyCut(topWords, medianHeight, columnStart));
                    result.AddRange(PartitionWithXyCut(bottomWords, medianHeight, columnStart));
                    return result;
                }
            }

            var leafWords = words
                .OrderByDescending(w => Math.Round(w.MidY / Math.Max(2.0, medianHeight * 0.5)))
                .ThenBy(w => w.Left)
                .ToList();
            return new List<LayoutSegment> { new(leafWords, columnStart) };
        }

        private static (bool Found, double CutY) FindBandCutSplittingSpanningContent(
            List<RawRow> rows,
            double medianHeight,
            double minGutterWidth)
        {
            if (rows.Count < 3)
            {
                return (false, 0.0);
            }

            // Collect candidate interior column gutters from non-table rows with gaps scaled to row font size
            var candidateCuts = new List<double>();
            foreach (var row in rows)
            {
                if (IsMultiCellTabularRow(row.InternalGapCount, row.Words.Count, row.Text)) continue;
                double rowMinGap = Math.Max(minGutterWidth, row.MedianHeight * 1.65);
                for (int i = 1; i < row.Words.Count; i++)
                {
                    double gap = row.Words[i].Left - row.Words[i - 1].Right;
                    if (gap >= rowMinGap)
                    {
                        candidateCuts.Add((row.Words[i - 1].Right + row.Words[i].Left) / 2.0);
                    }
                }
            }

            if (candidateCuts.Count == 0)
            {
                return (false, 0.0);
            }

            // Cluster nearby cut positions within 12pt and evaluate strongest column axis
            candidateCuts.Sort();
            var dedupedCuts = new List<double>();
            foreach (double cx in candidateCuts)
            {
                if (dedupedCuts.Count == 0 || cx - dedupedCuts[^1] > 12.0)
                {
                    dedupedCuts.Add(cx);
                }
            }

            double bestCutX = 0.0;
            double bestAxisScore = 0.0;

            foreach (double cutX in dedupedCuts)
            {
                var nonBridgingWords = new List<WordBox>();
                int splitRows = 0;
                double minSplitGap = double.PositiveInfinity;

                foreach (var row in rows)
                {
                    bool rowIsTable =
                        IsMultiCellTabularRow(row.InternalGapCount, row.Words.Count, row.Text) &&
                        !IsLongProseBothSides(row, cutX);

                    if (!RowBridgesX(row, cutX, minGutterWidth))
                    {
                        if (!rowIsTable)
                        {
                            double? rowGap = MeasureSplitGapAtX(row, cutX);
                            if (rowGap.HasValue)
                            {
                                splitRows++;
                                if (rowGap.Value < minSplitGap) minSplitGap = rowGap.Value;
                            }
                            nonBridgingWords.AddRange(row.Words);
                        }
                    }
                }

                if (splitRows >= 2 && HasMultiLineContentOnBothSides(nonBridgingWords, cutX, medianHeight))
                {
                    double clampedMinGap = double.IsInfinity(minSplitGap) ? minGutterWidth : Math.Min(minSplitGap, 160.0);
                    double axisScore = splitRows * 20.0 + clampedMinGap;
                    if (axisScore > bestAxisScore)
                    {
                        bestAxisScore = axisScore;
                        bestCutX = cutX;
                    }
                }
            }

            if (bestAxisScore <= 0.0)
            {
                return (false, 0.0);
            }

            // Classify rows by whether they bridge bestCutX or form a multi-cell table block
            var isBandBarrier = new bool[rows.Count];
            var looksTabular = new bool[rows.Count];
            for (int i = 0; i < rows.Count; i++)
            {
                looksTabular[i] = IsMultiCellTabularRow(rows[i].InternalGapCount, rows[i].Words.Count, rows[i].Text) &&
                                  !IsLongProseBothSides(rows[i], bestCutX);
                isBandBarrier[i] = RowBridgesX(rows[i], bestCutX, minGutterWidth);
            }

            // Also mark contiguous >=2 tabular runs as band barriers so aligned tables don't slice into columns
            int rIdx = 0;
            while (rIdx < rows.Count)
            {
                if (!looksTabular[rIdx])
                {
                    rIdx++;
                    continue;
                }
                int end = rIdx;
                while (end + 1 < rows.Count && looksTabular[end + 1]) end++;
                if (end - rIdx + 1 >= 2)
                {
                    for (int k = rIdx; k <= end; k++) isBandBarrier[k] = true;
                }
                rIdx = end + 1;
            }

            // Attach captions directly above a barrier band (e.g. "Table 1: ..." above a table)
            for (int i = rows.Count - 2; i >= 0; i--)
            {
                if (!isBandBarrier[i] && isBandBarrier[i + 1] && CaptionRegex.IsMatch(rows[i].Text.Trim()))
                {
                    isBandBarrier[i] = true;
                }
            }

            // Find the cleanest transition between a barrier band and a multi-column band
            for (int i = 0; i < rows.Count - 1; i++)
            {
                if (isBandBarrier[i] != isBandBarrier[i + 1])
                {
                    double gap = rows[i].Bottom - rows[i + 1].Top;
                    if (gap >= -medianHeight * 0.25)
                    {
                        double cutY = (rows[i].Bottom + rows[i + 1].Top) / 2.0;
                        return (true, cutY);
                    }
                }
            }

            return (false, 0.0);
        }

        private static double? MeasureSplitGapAtX(RawRow row, double cutX)
        {
            double maxLeftRight = double.NegativeInfinity;
            double minRightLeft = double.PositiveInfinity;
            bool hasLeft = false;
            bool hasRight = false;

            foreach (var w in row.Words)
            {
                double mid = (w.Left + w.Right) / 2.0;
                if (mid <= cutX)
                {
                    hasLeft = true;
                    if (w.Right > maxLeftRight) maxLeftRight = w.Right;
                }
                else
                {
                    hasRight = true;
                    if (w.Left < minRightLeft) minRightLeft = w.Left;
                }
            }

            return hasLeft && hasRight ? (minRightLeft - maxLeftRight) : null;
        }

        private static bool RowBridgesX(RawRow row, double cutX, double minGutterWidth)
        {
            double maxLeftRight = double.NegativeInfinity;
            double minRightLeft = double.PositiveInfinity;
            bool hasLeft = false;
            bool hasRight = false;

            foreach (var w in row.Words)
            {
                if (w.Left <= cutX && w.Right >= cutX)
                {
                    return true;
                }

                double mid = (w.Left + w.Right) / 2.0;
                if (mid <= cutX)
                {
                    hasLeft = true;
                    if (w.Right > maxLeftRight) maxLeftRight = w.Right;
                }
                else
                {
                    hasRight = true;
                    if (w.Left < minRightLeft) minRightLeft = w.Left;
                }
            }

            if (!hasLeft || !hasRight)
            {
                return false;
            }

            return (minRightLeft - maxLeftRight) < minGutterWidth;
        }

        private static bool IsLongProseBothSides(RawRow row, double cutX)
        {
            int leftWords = row.Words.Count(w => (w.Left + w.Right) / 2.0 <= cutX);
            int rightWords = row.Words.Count(w => (w.Left + w.Right) / 2.0 > cutX);
            return leftWords >= 4 && rightWords >= 4;
        }

        private static bool IsMultiColumnTableRegion(
            List<RawRow> rows,
            double cutX,
            double medianHeight)
        {
            if (rows.Count < 2)
            {
                return false;
            }

            int sharedBaselineRows = 0;
            int threePlusColRows = 0;
            int tabularTelemetryRows = 0;
            var leftWordCounts = new List<int>();
            var rightWordCounts = new List<int>();

            foreach (var row in rows)
            {
                var left = row.Words.Where(w => (w.Left + w.Right) / 2.0 <= cutX).ToList();
                var right = row.Words.Where(w => (w.Left + w.Right) / 2.0 > cutX).ToList();

                if (left.Count > 0 && right.Count > 0)
                {
                    double leftMidY = left.Average(w => w.MidY);
                    double rightMidY = right.Average(w => w.MidY);
                    if (Math.Abs(leftMidY - rightMidY) <= Math.Max(3.0, medianHeight * 0.4))
                    {
                        sharedBaselineRows++;
                        leftWordCounts.Add(left.Count);
                        rightWordCounts.Add(right.Count);

                        if (row.InternalGapCount >= 2)
                        {
                            threePlusColRows++;
                        }
                        if (LooksLikeTabularRow(row.Text))
                        {
                            tabularTelemetryRows++;
                        }
                    }
                }
            }

            if (sharedBaselineRows < 2 || sharedBaselineRows < rows.Count * 0.65)
            {
                return false;
            }

            double medLeft = ComputeMedian(leftWordCounts.Select(x => (double)x));
            double medRight = ComputeMedian(rightWordCounts.Select(x => (double)x));

            // 3+ aligned horizontal cell columns -> definitely a table, never vertical prose columns
            if (threePlusColRows >= Math.Max(2, (int)Math.Ceiling(sharedBaselineRows * 0.6)) &&
                medLeft <= 4 &&
                medRight <= 4)
            {
                return true;
            }

            // 2-column compact key-value / telemetry benchmark table
            return medLeft <= 3 &&
                   medRight <= 3 &&
                   tabularTelemetryRows >= Math.Ceiling(sharedBaselineRows * 0.5);
        }

        private static (bool Found, double CutY, double Gap) FindWidestYCut(List<WordBox> words)
        {
            var sorted = words.OrderByDescending(w => w.Top).ToList();
            double coveredBottom = sorted[0].Bottom;
            double bestGap = 0;
            double bestCutY = 0;

            for (int i = 1; i < sorted.Count; i++)
            {
                var w = sorted[i];
                if (w.Top < coveredBottom)
                {
                    double gap = coveredBottom - w.Top;
                    if (gap > bestGap)
                    {
                        bestGap = gap;
                        bestCutY = w.Top + gap / 2.0;
                    }
                    coveredBottom = w.Bottom;
                }
                else if (w.Bottom < coveredBottom)
                {
                    coveredBottom = w.Bottom;
                }
            }

            return (bestGap > 0.5, bestCutY, bestGap);
        }

        private static (bool Found, double CutX, double Gap) FindWidestColumnGutter(
            List<WordBox> words,
            double minGutterWidth,
            double medianHeight)
        {
            var sorted = words.OrderBy(w => w.Left).ToList();
            double coveredRight = sorted[0].Right;
            double bestGap = 0;
            double bestCutX = 0;

            for (int i = 1; i < sorted.Count; i++)
            {
                var w = sorted[i];
                if (w.Left > coveredRight)
                {
                    double gap = w.Left - coveredRight;
                    if (gap >= minGutterWidth && gap > bestGap)
                    {
                        double candidateCutX = coveredRight + gap / 2.0;
                        if (HasMultiLineContentOnBothSides(words, candidateCutX, medianHeight))
                        {
                            bestGap = gap;
                            bestCutX = candidateCutX;
                        }
                    }
                    coveredRight = w.Right;
                }
                else if (w.Right > coveredRight)
                {
                    coveredRight = w.Right;
                }
            }

            return (bestGap >= minGutterWidth, bestCutX, bestGap);
        }

        private static bool HasMultiLineContentOnBothSides(
            List<WordBox> words,
            double cutX,
            double medianHeight)
        {
            var left = words.Where(w => (w.Left + w.Right) / 2.0 <= cutX).ToList();
            var right = words.Where(w => (w.Left + w.Right) / 2.0 > cutX).ToList();

            if (left.Count < 2 || right.Count < 2)
            {
                return false;
            }

            double leftSpanY = left.Max(w => w.Top) - left.Min(w => w.Bottom);
            double rightSpanY = right.Max(w => w.Top) - right.Min(w => w.Bottom);
            double leftSpanX = left.Max(w => w.Right) - left.Min(w => w.Left);
            double rightSpanX = right.Max(w => w.Right) - right.Min(w => w.Left);

            double minColWidth = Math.Max(82.0, medianHeight * 8.5);
            return leftSpanY > medianHeight * 1.4 &&
                   rightSpanY > medianHeight * 1.4 &&
                   leftSpanX >= minColWidth &&
                   rightSpanX >= minColWidth;
        }

        private static bool IsMultiCellTabularRow(VisualLine line) =>
            IsMultiCellTabularRow(line.InternalColumnGapCount, line.Words.Count, line.Text);

        private static bool IsMultiCellTabularRow(int gapCount, int wordCount, string text)
        {
            string trimmed = text.Trim();
            if (gapCount >= 1 && wordCount >= 2 && LooksLikeTabularRow(trimmed))
            {
                return true;
            }
            if (gapCount >= 2)
            {
                double avgWordsPerCell = wordCount / (double)(gapCount + 1);
                return avgWordsPerCell <= 2.6;
            }
            return false;
        }

        private static List<VisualLine> GroupWordsIntoLines(
            List<WordBox> words,
            int pageNumber,
            int columnIndex,
            double medianHeight)
        {
            return GroupRawRows(words, medianHeight)
                .Select(row => new VisualLine
                {
                    PageNumber = pageNumber,
                    ColumnIndex = columnIndex,
                    Words = row.Words,
                    Text = row.Text,
                    Left = row.Left,
                    Right = row.Right,
                    Bottom = row.Bottom,
                    Top = row.Top,
                    MedianHeight = row.MedianHeight,
                    InternalColumnGapCount = row.InternalGapCount
                })
                .ToList();
        }

        private static List<DocumentChunk> BuildSemanticChunks(
            List<VisualLine> lines,
            Guid documentId,
            int pageNumber,
            double pageW,
            double pageH,
            double medianHeight,
            ref int globalChunkIndex,
            ref int globalCharCursor)
        {
            var chunks = new List<DocumentChunk>();
            if (lines.Count == 0)
            {
                return chunks;
            }

            const int targetMinWords = 45;
            const int targetMaxWords = 130;

            var bucket = new List<VisualLine>();
            int bucketWords = 0;

            for (int i = 0; i < lines.Count; i++)
            {
                var line = lines[i];

                if (bucket.Count > 0)
                {
                    var prevLine = bucket[^1];
                    string leadType = bucket[0].BlockType;
                    bool columnChanged = line.ColumnIndex != prevLine.ColumnIndex;
                    double verticalGap = prevLine.Bottom - line.Top;
                    // Heights here are glyph ink (about 0.76 em), so the thresholds are larger than in the Node parser.
                    bool paragraphBreak = verticalGap > medianHeight * 1.3;
                    bool distant = verticalGap > medianHeight * 3.0;
                    bool prevEndedSentence = EndsWithSentencePunctuation(prevLine.Text);

                    bool typeBoundary =
                        line.BlockType != leadType &&
                        !(leadType == "list_item" && line.BlockType == "paragraph" && !paragraphBreak);

                    bool isolateSingleType =
                        leadType == "header_footer" ||
                        leadType == "equation" ||
                        leadType == "caption" ||
                        (leadType == "heading" && (paragraphBreak || bucket.Count >= 2));

                    bool newListStarts = leadType == "list_item" && line.StartsListItem;

                    bool shouldFlush =
                        columnChanged ||
                        distant ||
                        typeBoundary ||
                        isolateSingleType ||
                        newListStarts ||
                        bucketWords >= targetMaxWords ||
                        (bucketWords >= targetMinWords && (paragraphBreak || prevEndedSentence));

                    if (shouldFlush)
                    {
                        chunks.Add(FinalizeChunk(
                            bucket,
                            documentId,
                            pageNumber,
                            pageW,
                            pageH,
                            ref globalChunkIndex,
                            ref globalCharCursor));
                        bucket.Clear();
                        bucketWords = 0;
                    }
                }

                bucket.Add(line);
                bucketWords += line.Words.Count;
            }

            if (bucket.Count > 0)
            {
                chunks.Add(FinalizeChunk(
                    bucket,
                    documentId,
                    pageNumber,
                    pageW,
                    pageH,
                    ref globalChunkIndex,
                    ref globalCharCursor));
            }

            return chunks;
        }

        private static DocumentChunk FinalizeChunk(
            List<VisualLine> lines,
            Guid documentId,
            int pageNumber,
            double pageW,
            double pageH,
            ref int globalChunkIndex,
            ref int globalCharCursor)
        {
            int chunkCharStart = globalCharCursor;
            var lineBboxes = new List<LineBoundingBox>(lines.Count);
            var textParts = new List<string>(lines.Count);

            for (int i = 0; i < lines.Count; i++)
            {
                var line = lines[i];
                if (i > 0)
                {
                    globalCharCursor += 1;
                }

                int lineStart = globalCharCursor;
                int spanCursor = lineStart;
                var wordSpans = new List<SpanBoundingBox>(line.Words.Count);
                for (int wIdx = 0; wIdx < line.Words.Count; wIdx++)
                {
                    var word = line.Words[wIdx];
                    if (wIdx > 0)
                    {
                        spanCursor += 1;
                    }
                    int spanStart = spanCursor;
                    int spanEnd = spanStart + word.Text.Length;
                    spanCursor = spanEnd;

                    var (sx, sy, sw, sh) = NormalizeRect(
                        word.Left, word.Right, WithDescenders(word.Bottom, word.Top), word.Top, pageW, pageH, 0.002);
                    wordSpans.Add(new SpanBoundingBox(sx, sy, sw, sh, spanStart, spanEnd));
                }

                int lineEnd = lineStart + line.Text.Length;
                globalCharCursor = lineEnd;

                var (lx, ly, lw, lh) = NormalizeRect(
                    line.Left, line.Right, WithDescenders(line.Bottom, line.Top), line.Top, pageW, pageH, 0.004);

                lineBboxes.Add(new LineBoundingBox(lx, ly, lw, lh, lineStart, lineEnd, wordSpans));
                textParts.Add(line.Text);
            }

            int chunkCharEnd = globalCharCursor;
            globalCharCursor += 1;

            string content = SanitizeText(string.Join(" ", textParts));
            double minPdfX = lines.Min(l => l.Left);
            double maxPdfX = lines.Max(l => l.Right);
            double minPdfY = lines.Min(l => WithDescenders(l.Bottom, l.Top));
            double maxPdfY = lines.Max(l => l.Top);

            var (cx, cy, cw, ch) = NormalizeRect(
                minPdfX, maxPdfX, minPdfY, maxPdfY, pageW, pageH, 0.008);

            string blockType = lines[0].BlockType;
            int order = globalChunkIndex++;

            return new DocumentChunk
            {
                Id = Guid.NewGuid(),
                DocumentId = documentId,
                ChunkIndex = order,
                ReadingOrder = order,
                ColumnIndex = lines[0].ColumnIndex,
                CharStartIndex = chunkCharStart,
                CharEndIndex = chunkCharEnd,
                BlockType = blockType,
                PageNumber = pageNumber,
                Content = content,
                TokenCount = (int)Math.Ceiling(content.Length / 4.0),
                Bbox = new BoundingBox(cx, cy, cw, ch),
                LineBboxes = lineBboxes,
                CreatedAt = DateTime.UtcNow
            };
        }

        // PdfPig word boxes end at the baseline, so boxes reach down by this share of their height for descenders.
        private const double DescenderShare = 0.28;

        private static double WithDescenders(double bottom, double top) => bottom - (top - bottom) * DescenderShare;

        private static (double X, double Y, double W, double H) NormalizeRect(
            double left,
            double right,
            double bottom,
            double top,
            double pageW,
            double pageH,
            double minSize)
        {
            double x = Math.Round(Clamp(left / pageW, 0.0, 1.0 - minSize), 4);
            double y = Math.Round(Clamp((pageH - top) / pageH, 0.0, 1.0 - minSize), 4);

            double rawW = Math.Round(Clamp((right - left) / pageW, minSize, 1.0), 4);
            double rawH = Math.Round(Clamp((top - bottom) / pageH, minSize, 1.0), 4);

            double w = Math.Round(Math.Min(rawW, Math.Max(0.0, 1.0 - x)), 4);
            double h = Math.Round(Math.Min(rawH, Math.Max(0.0, 1.0 - y)), 4);

            if (x + w > 1.0) w = Math.Floor((1.0 - x) * 10000.0) / 10000.0;
            if (y + h > 1.0) h = Math.Floor((1.0 - y) * 10000.0) / 10000.0;

            return (x, y, Math.Max(0.001, w), Math.Max(0.001, h));
        }

        private static bool EndsWithSentencePunctuation(string text)
        {
            if (string.IsNullOrWhiteSpace(text)) return false;
            char last = text.TrimEnd()[^1];
            return last == '.' || last == '!' || last == '?' || last == ':';
        }

        private static bool IsLikelyHeading(VisualLine line, double pageMedianHeight)
        {
            string trimmed = line.Text.Trim();
            if (line.Words.Count == 0 ||
                line.Words.Count > 14 ||
                EndsWithSentencePunctuation(trimmed) ||
                trimmed.EndsWith(';') ||
                trimmed.Contains('=') ||
                IsLikelyCode(trimmed))
            {
                return false;
            }

            if (line.MedianHeight >= pageMedianHeight * 1.15)
            {
                return true;
            }

            return IsAllCapsHeading(trimmed, line.Words.Count);
        }

        private static bool IsAllCapsHeading(string text, int wordCount)
        {
            if (wordCount > 8 || text.Length < 4 || text.Length > 68) return false;
            int letters = 0, upper = 0;
            foreach (char c in text)
            {
                if (!char.IsLetter(c)) continue;
                letters++;
                if (char.IsUpper(c)) upper++;
            }
            return letters >= 4 && upper == letters;
        }

        private static readonly char[] SpecialMathChars =
        {
            '∑', '∫', '≈', '≤', '≥', '≠', '≡', '∂', '∇', '∞', 'Γ', 'Σ', 'Δ', 'λ', 'θ', 'η'
        };

        private static bool HasSpecialMathSymbol(string text) =>
            text.IndexOfAny(SpecialMathChars) >= 0;

        private static bool IsLikelyEquation(string text, int wordCount)
        {
            if (EquationNumberRegex.IsMatch(text)) return true;

            if (HasSpecialMathSymbol(text) && (text.Contains('=') || text.Contains('→') || wordCount <= 18))
            {
                return true;
            }

            return text.Contains('=') && wordCount <= 12 && !text.EndsWith('.');
        }

        private static bool LooksLikeTabularRow(string text)
        {
            int digitTokens = 0;
            foreach (var tok in text.Split(' ', StringSplitOptions.RemoveEmptyEntries))
            {
                if (tok.Any(char.IsDigit) || tok == "PASS" || tok == "FAIL" || tok == "HIT" || tok == "MISS")
                {
                    digitTokens++;
                }
            }
            return digitTokens >= 1 && text.Length <= 110;
        }

        private static bool IsLikelyCode(string text)
        {
            return CodePrefixRegex.IsMatch(text) ||
                   text.Contains("=>") ||
                   text.Contains("();") ||
                   (text.Contains('{') && text.Contains('}')) ||
                   text.Contains("cudaHost");
        }

        private static bool IsListItemStart(string text)
        {
            if (string.IsNullOrEmpty(text)) return false;
            char first = text[0];
            if (first == '•' || first == '▪' || first == '▫' || first == '◦' || first == '‣')
            {
                return true;
            }
            if ((text.StartsWith("- ") || text.StartsWith("* ")) && text.Length > 3)
            {
                return true;
            }
            return OrderedListRegex.IsMatch(text);
        }

        private static double ComputeMedian(IEnumerable<double> values)
        {
            var sorted = values.OrderBy(v => v).ToList();
            if (sorted.Count == 0) return 11.0;
            int mid = sorted.Count / 2;
            return sorted.Count % 2 == 0
                ? (sorted[mid - 1] + sorted[mid]) / 2.0
                : sorted[mid];
        }

        private static string SanitizeText(string raw)
        {
            if (string.IsNullOrEmpty(raw)) return string.Empty;
            var sb = new System.Text.StringBuilder(raw.Length);
            foreach (char c in raw)
            {
                if (c == '\0' || c == '\u00AD' || (c >= '\u200B' && c <= '\u200D') || c == '\uFEFF')
                {
                    continue;
                }
                if (c < ' ' && c != '\t' && c != '\n' && c != '\r')
                {
                    continue;
                }

                switch (c)
                {
                    case '\u00A0':
                    case '\u2007':
                    case '\u202F':
                        sb.Append(' ');
                        break;
                    case '\uFB00':
                        sb.Append("ff");
                        break;
                    case '\uFB01':
                        sb.Append("fi");
                        break;
                    case '\uFB02':
                        sb.Append("fl");
                        break;
                    case '\uFB03':
                        sb.Append("ffi");
                        break;
                    case '\uFB04':
                        sb.Append("ffl");
                        break;
                    case '\uFB05':
                    case '\uFB06':
                        sb.Append("st");
                        break;
                    default:
                        sb.Append(c);
                        break;
                }
            }
            return sb.ToString();
        }

        private static double Clamp(double val, double min, double max) =>
            Math.Max(min, Math.Min(max, val));
    }
}
