using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using Veritas.Core.Domain.Entities;

namespace Veritas.Core.Domain.Interfaces
{
    public interface IPdfCoordinateExtractor
    {
        Task<List<DocumentChunk>> ExtractChunksWithBBoxAsync(
            string filePath,
            Guid documentId,
            CancellationToken cancellationToken = default
        );

        Task<PdfExtractionResult> ExtractLayoutWithBBoxAsync(
            string filePath,
            Guid documentId,
            CancellationToken cancellationToken = default
        );
    }

    public interface IOcrService
    {
        /// <summary>The recognized layout of a scanned PDF, or null when it cannot be read on this machine.</summary>
        Task<PdfExtractionResult?> RecognizeAsync(
            string pdfPath,
            int pageCount,
            Guid documentId,
            CancellationToken cancellationToken = default
        );
    }

    public class CoordinateCacheResult
    {
        public Guid DocumentId { get; set; }
        public int? PageNumber { get; set; }
        public bool CacheHit { get; set; }
        public double LookupMs { get; set; }
        public int ColumnCount { get; set; }
        public int TotalCharacters { get; set; }
        public int TotalSpans { get; set; }
        public bool BoundsVerified { get; set; } = true;
        public Dictionary<string, int> BlockTypeCounts { get; set; } = new();
        public List<PageMetric> PageMetrics { get; set; } = new();
        public List<DocumentChunk> Chunks { get; set; } = new();
    }

    public interface ICoordinateCacheService
    {
        Task<CoordinateCacheResult> GetOrLoadChunksAsync(
            Guid documentId,
            int? pageNumber = null,
            CancellationToken cancellationToken = default
        );

        void WarmDocumentCache(
            Guid documentId,
            IEnumerable<DocumentChunk> chunks,
            IEnumerable<PageMetric>? pageMetrics = null
        );
        void InvalidateDocumentCache(Guid documentId);
    }

    public class IngestionValidationResult
    {
        public bool IsValid { get; set; }
        public string ErrorCode { get; set; } = string.Empty;
        public string ErrorMessage { get; set; } = string.Empty;
        public string Extension { get; set; } = string.Empty;
        public bool HasOpenAction { get; set; }
    }

    public class BatchIngestionItemResult
    {
        public string FileName { get; set; } = string.Empty;
        public string Status { get; set; } = "indexed"; // indexed | duplicate | ocr_required | rejected
        public bool IsDuplicate { get; set; }
        public int ChunkCount { get; set; }
        public int TotalPages { get; set; }
        public string? ErrorCode { get; set; }
        public string? ErrorMessage { get; set; }
        public Document? Document { get; set; }
    }

    public class BatchIngestionResponse
    {
        public int TotalFiles { get; set; }
        public int IndexedCount { get; set; }
        public int DuplicateCount { get; set; }
        public int OcrRequiredCount { get; set; }
        public int RejectedCount { get; set; }
        public List<BatchIngestionItemResult> Results { get; set; } = new();
    }

    public interface IIngestionValidationService
    {
        IngestionValidationResult ValidateUpload(string fileName, long length, byte[] headerAndSampleBytes);
        string SanitizeExtractedText(string rawText);
    }

    public class SearchCandidate
    {
        public DocumentChunk Chunk { get; set; } = new DocumentChunk();
        public string DocumentName { get; set; } = string.Empty;
        public double DenseScore { get; set; }
        public double SparseScore { get; set; }
        public double RrfScore { get; set; }
        public double RerankScore { get; set; }
        public double FinalScore { get; set; }
        public List<string> MatchedTerms { get; set; } = new();
        public int? DenseRank { get; set; }
        public int? SparseRank { get; set; }
    }

    public class HybridSearchResponse
    {
        public string Query { get; set; } = string.Empty;
        public double EffectiveDenseWeight { get; set; }
        public double EffectiveSparseWeight { get; set; }
        public int RrfK { get; set; } = 60;
        public int TopK { get; set; }
        public string Engine { get; set; } = "pgvector-exact+tsvector-rrf";
        /// <summary>"ready", "indexing" while passages wait for their vectors, or "unavailable" when the model does not answer.</summary>
        public string SemanticStatus { get; set; } = "ready";
        public bool Reranked { get; set; } = true;
        public string RerankerModel { get; set; } = "veritas-cross-proximity-v1";
        public double LookupMs { get; set; }
        public int TotalCandidatesConsidered { get; set; }
        public List<SearchCandidate> Candidates { get; set; } = new();
        /// <summary>Ids of the candidates an answer may cite, best first.</summary>
        public List<Guid> SourceChunkIds { get; set; } = new();
    }

    public interface IEmbeddingProvider
    {
        int Dimensions { get; }
        /// <summary>Stored with each vector. Only vectors of the same provider are compared.</summary>
        string ProviderName { get; }
        /// <summary>True when the vectors carry meaning, false when they only reflect the words.</summary>
        bool IsSemantic { get; }
        /// <summary>Returns null when the model cannot be reached.</summary>
        Task<float[]?> EmbedTextAsync(string text, CancellationToken cancellationToken = default);
        /// <exception cref="EmbeddingUnavailableException">The model gave no vectors.</exception>
        Task<List<float[]>> EmbedBatchAsync(IReadOnlyList<string> texts, CancellationToken cancellationToken = default);
    }

    public class EmbeddingUnavailableException : Exception
    {
        public EmbeddingUnavailableException(string message, bool textRefused = false) : base(message)
        {
            TextRefused = textRefused;
        }

        /// <summary>The server works but does not accept this text.</summary>
        public bool TextRefused { get; }
    }

    public interface IEmbeddingIndexer
    {
        /// <summary>Passages that have no vector of the current model yet.</summary>
        int Pending { get; }
        void Enqueue(int passages);
    }

    public interface IHybridSearchService
    {
        Task<List<SearchCandidate>> SearchAsync(
            string query,
            float[] queryEmbedding,
            double denseWeight = 0.65,
            int topK = 40,
            CancellationToken cancellationToken = default
        );

        Task<HybridSearchResponse> SearchDetailedAsync(
            string query,
            float[]? queryEmbedding = null,
            double denseWeight = 0.65,
            int topK = 40,
            Guid? documentId = null,
            IReadOnlyCollection<string>? blockTypes = null,
            bool enableRerank = true,
            int rrfK = 60,
            int sourceLimit = 5,
            IReadOnlyCollection<Guid>? documentIds = null,
            Guid? userId = null,
            CancellationToken cancellationToken = default
        );
    }
}
