using System;
using System.Collections.Generic;
using Veritas.Core.Domain.Entities;
using Veritas.Core.Infrastructure.Services;
using Xunit;

namespace Veritas.Core.Tests
{
    public class HybridRetrievalTests
    {
        private static double DotProduct(float[] a, float[] b)
        {
            double sum = 0.0;
            for (int i = 0; i < a.Length && i < b.Length; i++)
            {
                sum += a[i] * (double)b[i];
            }
            return sum;
        }

        [Fact]
        public void DeterministicEmbeddingProducesUnitVectorsWithSemanticSimilarity()
        {
            var query = DeterministicEmbeddingService.ComputeDeterministicEmbedding(
                "asynchronous CUDA pinned host memory allocation");
            var relevant = DeterministicEmbeddingService.ComputeDeterministicEmbedding(
                "The CUDA host allocator eliminates runtime kernel page locking faults with asynchronous DMA transfers.");
            var unrelated = DeterministicEmbeddingService.ComputeDeterministicEmbedding(
                "Medieval terracotta ceramic kilns operated at regulated oak charcoal temperatures.");

            Assert.Equal(1536, query.Length);
            Assert.Equal(1536, relevant.Length);

            double queryNorm = Math.Sqrt(DotProduct(query, query));
            Assert.InRange(queryNorm, 0.999, 1.001);

            double relSim = DotProduct(query, relevant);
            double unrelSim = DotProduct(query, unrelated);
            Assert.True(relSim > unrelSim + 0.12, $"Expected semantic similarity rel={relSim:F4} >> unrel={unrelSim:F4}");
        }

        [Fact]
        public void RrfFusionEngineRespectsWeightsConsensusBoostAndTopK()
        {
            var chunkA = new DocumentChunk { Id = Guid.NewGuid(), ChunkIndex = 0, PageNumber = 1, Content = "Consensus hit" };
            var chunkB = new DocumentChunk { Id = Guid.NewGuid(), ChunkIndex = 1, PageNumber = 1, Content = "Dense only hit" };
            var chunkC = new DocumentChunk { Id = Guid.NewGuid(), ChunkIndex = 2, PageNumber = 1, Content = "Sparse only hit" };

            var dense = new List<RrfFusionEngine.RankedEntry>
            {
                new(chunkB, "doc.pdf", Rank: 1, Score: 0.92),
                new(chunkA, "doc.pdf", Rank: 2, Score: 0.85),
            };
            var sparse = new List<RrfFusionEngine.RankedEntry>
            {
                new(chunkC, "doc.pdf", Rank: 1, Score: 18.4),
                new(chunkA, "doc.pdf", Rank: 2, Score: 12.1),
            };

            // Hybrid 65/35: Consensus chunk A (rank 2 in both => 1/62 = 0.016129) beats B (0.65/61) and C (0.35/61)
            var balanced = RrfFusionEngine.Fuse(dense, sparse, rawDenseWeight: 65, topK: 10);
            Assert.Equal(3, balanced.Count);
            Assert.Equal(chunkA.Id, balanced[0].Chunk.Id);
            Assert.Equal(chunkB.Id, balanced[1].Chunk.Id);
            Assert.Equal(chunkC.Id, balanced[2].Chunk.Id);
            Assert.Equal(1.0 / 62.0, balanced[0].RrfScore, precision: 6);
            Assert.Equal(2, balanced[0].DenseRank);
            Assert.Equal(2, balanced[0].SparseRank);

            // Pure dense (weight 1.0): only B and A score > 0
            var denseOnly = RrfFusionEngine.Fuse(dense, sparse, rawDenseWeight: 1.0, topK: 2);
            Assert.Equal(2, denseOnly.Count);
            Assert.Equal(chunkB.Id, denseOnly[0].Chunk.Id);
            Assert.Equal(chunkA.Id, denseOnly[1].Chunk.Id);

            // Pure sparse (weight 0.0): C beats A
            var sparseOnly = RrfFusionEngine.Fuse(dense, sparse, rawDenseWeight: 0.0, topK: 1);
            Assert.Single(sparseOnly);
            Assert.Equal(chunkC.Id, sparseOnly[0].Chunk.Id);
        }

        [Fact]
        public void HybridQuerySanitizersBuildSafeTsQueryAndVectorLiterals()
        {
            string tsQuery = HybridSearchService.BuildOrTsQueryText("How does CUDA_DMA / ring-buffer work?!! --");
            Assert.Equal("how | does | cuda | dma | ring | buffer | work", tsQuery);
            Assert.Equal(string.Empty, HybridSearchService.BuildOrTsQueryText("!!!   ---"));

            var vec = DeterministicEmbeddingService.ComputeDeterministicEmbedding("veritas hybrid search");
            string literal = HybridSearchService.BuildVectorLiteral(vec);
            Assert.StartsWith("[", literal);
            Assert.EndsWith("]", literal);
            Assert.Equal(1536, literal.Split(',').Length);
        }

        [Fact]
        public void SecondStageRerankerBoostsExactPhraseAndProximityOverScatter()
        {
            var scattered = new DocumentChunk
            {
                Id = Guid.NewGuid(),
                ChunkIndex = 0,
                PageNumber = 1,
                BlockType = "paragraph",
                Content = "Ring structures exist in many algebraic fields whereas pinned memory happens separately.",
            };
            var exactPhrase = new DocumentChunk
            {
                Id = Guid.NewGuid(),
                ChunkIndex = 1,
                PageNumber = 2,
                BlockType = "heading",
                Content = "Custom Pinned Memory Ring Buffer Allocation",
            };

            // Give scattered slightly higher initial RRF rank (Rank 1 vs Rank 2)
            var candidates = RrfFusionEngine.Fuse(
                new List<RrfFusionEngine.RankedEntry>
                {
                    new(scattered, "doc.pdf", Rank: 1, Score: 0.90),
                    new(exactPhrase, "doc.pdf", Rank: 2, Score: 0.88),
                },
                new List<RrfFusionEngine.RankedEntry>
                {
                    new(scattered, "doc.pdf", Rank: 1, Score: 12.0),
                    new(exactPhrase, "doc.pdf", Rank: 2, Score: 11.8),
                },
                rawDenseWeight: 65,
                topK: 10);

            var reranked = RrfFusionEngine.ApplySecondStageRerank(
                candidates,
                "pinned memory ring buffer",
                enableRerank: true);

            Assert.Equal(2, reranked.Count);
            Assert.Equal(exactPhrase.Id, reranked[0].Chunk.Id);
            Assert.True(reranked[0].RerankScore > reranked[1].RerankScore);
            Assert.Contains("pinned", reranked[0].MatchedTerms);
            Assert.Contains("buffer", reranked[0].MatchedTerms);

            // Disabling rerank preserves raw RRF order (scattered stays #1)
            var rawOrder = RrfFusionEngine.ApplySecondStageRerank(
                candidates,
                "pinned memory ring buffer",
                enableRerank: false);
            Assert.Equal(scattered.Id, rawOrder[0].Chunk.Id);
        }
    }
}
