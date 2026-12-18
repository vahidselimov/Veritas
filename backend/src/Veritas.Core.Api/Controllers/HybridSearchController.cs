using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Mvc;
using Veritas.Core.Domain.Interfaces;

namespace Veritas.Core.Api.Controllers
{
    public class SearchRequest
    {
        public string Query { get; set; } = string.Empty;
        public float[]? Embedding { get; set; }
        public double DenseWeight { get; set; } = 0.65;
        public int TopK { get; set; } = 40;
        public Guid? DocumentId { get; set; }
        public List<Guid>? DocumentIds { get; set; }
        public List<string>? BlockTypes { get; set; }
        public bool EnableRerank { get; set; } = true;
        public int RrfK { get; set; } = 60;
        public int SourceLimit { get; set; } = 5;
    }

    [ApiController]
    [Route("api/v1/[controller]")]
    public class HybridSearchController : ControllerBase
    {
        /// <summary>Same limit in the Next.js search route.</summary>
        private const int MaxQueryLength = 1000;

        private readonly IHybridSearchService _hybridSearch;

        public HybridSearchController(IHybridSearchService hybridSearch)
        {
            _hybridSearch = hybridSearch;
        }

        [HttpPost]
        public async Task<ActionResult<HybridSearchResponse>> Search(
            [FromBody] SearchRequest request,
            CancellationToken cancellationToken)
        {
            if (request == null || (string.IsNullOrWhiteSpace(request.Query) && (request.Embedding == null || request.Embedding.Length == 0)))
            {
                return BadRequest(new { error = "A non-empty search query or embedding vector is required.", code = "EMPTY_QUERY" });
            }

            var query = request.Query ?? string.Empty;
            if (query.Trim().Length > MaxQueryLength)
            {
                return BadRequest(new { error = $"The query is longer than {MaxQueryLength} characters.", code = "QUERY_TOO_LONG" });
            }

            var result = await _hybridSearch.SearchDetailedAsync(
                query,
                request.Embedding,
                request.DenseWeight,
                request.TopK,
                request.DocumentId,
                request.BlockTypes,
                request.EnableRerank,
                request.RrfK,
                request.SourceLimit,
                request.DocumentIds,
                HttpContext.UserId(),
                cancellationToken);

            Response.Headers["X-Veritas-RRF-K"] = result.RrfK.ToString();
            Response.Headers["X-Veritas-Reranked"] = result.Reranked ? "true" : "false";
            Response.Headers["X-Veritas-Search-Ms"] = result.LookupMs.ToString("F3", System.Globalization.CultureInfo.InvariantCulture);

            return Ok(result);
        }
    }
}
