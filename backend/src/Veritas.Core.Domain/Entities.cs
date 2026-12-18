using System;
using System.Collections.Generic;
using System.Text.Json.Serialization;
using Pgvector;

namespace Veritas.Core.Domain.Entities
{
    public class BoundingBox
    {
        [JsonPropertyName("x")]
        public double X { get; set; } // 0.0 - 1.0 (relative to page width)

        [JsonPropertyName("y")]
        public double Y { get; set; } // 0.0 - 1.0 (relative to page height)

        [JsonPropertyName("w")]
        public double W { get; set; } // 0.0 - 1.0

        [JsonPropertyName("h")]
        public double H { get; set; } // 0.0 - 1.0

        public BoundingBox() { }

        public BoundingBox(double x, double y, double w, double h)
        {
            X = x;
            Y = y;
            W = w;
            H = h;
        }
    }

    public class SpanBoundingBox : BoundingBox
    {
        [JsonPropertyName("charStart")]
        public int CharStart { get; set; }

        [JsonPropertyName("charEnd")]
        public int CharEnd { get; set; }

        public SpanBoundingBox() { }

        public SpanBoundingBox(double x, double y, double w, double h, int charStart, int charEnd)
            : base(x, y, w, h)
        {
            CharStart = charStart;
            CharEnd = charEnd;
        }
    }

    public class LineBoundingBox : BoundingBox
    {
        [JsonPropertyName("charStart")]
        public int CharStart { get; set; }

        [JsonPropertyName("charEnd")]
        public int CharEnd { get; set; }

        [JsonPropertyName("spans")]
        public List<SpanBoundingBox> Spans { get; set; } = new();

        public LineBoundingBox() { }

        public LineBoundingBox(
            double x,
            double y,
            double w,
            double h,
            int charStart,
            int charEnd,
            List<SpanBoundingBox>? spans = null)
            : base(x, y, w, h)
        {
            CharStart = charStart;
            CharEnd = charEnd;
            Spans = spans ?? new List<SpanBoundingBox>();
        }
    }

    public class PageMetric
    {
        [JsonPropertyName("pageNumber")]
        public int PageNumber { get; set; }

        [JsonPropertyName("width")]
        public double Width { get; set; }

        [JsonPropertyName("height")]
        public double Height { get; set; }

        [JsonPropertyName("aspectRatio")]
        public double AspectRatio { get; set; }

        [JsonPropertyName("orientation")]
        public string Orientation { get; set; } = "portrait";

        [JsonPropertyName("rotation")]
        public int Rotation { get; set; }
    }

    public class PdfExtractionResult
    {
        public List<DocumentChunk> Chunks { get; set; } = new();
        public List<PageMetric> PageMetrics { get; set; } = new();
    }

    public class Document
    {
        public Guid Id { get; set; } = Guid.NewGuid();
        public string Name { get; set; } = string.Empty;
        public string FilePath { get; set; } = string.Empty;
        public string MimeType { get; set; } = "application/pdf";
        public long FileSizeBytes { get; set; }
        public int TotalPages { get; set; } = 1;
        public string Checksum { get; set; } = string.Empty;
        public string Status { get; set; } = "indexed"; // 'uploading', 'processing', 'indexed', 'failed'
        public string MetadataJson { get; set; } = "{}";

        /// <summary>Who uploaded it. Null means everyone sees it.</summary>
        [JsonIgnore]
        public Guid? OwnerId { get; set; }

        public bool IsPrivate => OwnerId != null;

        public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
        public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
    }

    public class DocumentChunk
    {
        public Guid Id { get; set; } = Guid.NewGuid();
        public Guid DocumentId { get; set; }
        public Document? Document { get; set; }
        public int ChunkIndex { get; set; }
        public int PageNumber { get; set; }
        public int ColumnIndex { get; set; } = 0;
        public int ReadingOrder { get; set; } = 0;
        public int CharStartIndex { get; set; } = 0;
        public int CharEndIndex { get; set; } = 0;
        public string BlockType { get; set; } = "paragraph";
        public string Content { get; set; } = string.Empty;
        public BoundingBox Bbox { get; set; } = new BoundingBox();
        public List<LineBoundingBox> LineBboxes { get; set; } = new();
        public int TokenCount { get; set; }
        
        [JsonIgnore]
        public Vector? Embedding { get; set; } // 1536-dimensional vector via Pgvector

        /// <summary>The provider that made the vector. Null until the passage has been through one.</summary>
        [JsonIgnore]
        public string? EmbeddingModel { get; set; }
        
        public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    }
}
