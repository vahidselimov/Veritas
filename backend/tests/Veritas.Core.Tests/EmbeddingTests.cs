using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Veritas.Core.Domain.Entities;
using Veritas.Core.Domain.Interfaces;
using Veritas.Core.Infrastructure.Services;
using Xunit;

namespace Veritas.Core.Tests
{
    public class EmbeddingTests
    {
        private sealed class StubServer : HttpMessageHandler
        {
            private readonly Func<HttpResponseMessage> _answer;
            public StubServer(Func<HttpResponseMessage> answer) => _answer = answer;
            public int Requests { get; private set; }

            protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
            {
                Requests++;
                return Task.FromResult(_answer());
            }
        }

        private static HttpResponseMessage Json(string body) =>
            new(HttpStatusCode.OK) { Content = new StringContent(body, Encoding.UTF8, "application/json") };

        private static RemoteEmbeddingService Service(StubServer server) =>
            new(new EmbeddingSettings("test-model", "http://model.test/v1", null), server);

        private static EmbeddingSettings? Read(params (string Name, string Value)[] variables) =>
            EmbeddingSettings.Read(name => variables.FirstOrDefault(v => v.Name == name).Value);

        [Fact]
        public void SettingsNameAModelOrFallBackToBuiltInVectors()
        {
            Assert.Null(Read());
            Assert.Null(Read(("EMBEDDING_MODEL", " ")));
            Assert.Equal(
                new EmbeddingSettings("bge-m3", "http://llm/v1", "k"),
                Read(("EMBEDDING_MODEL", "bge-m3"), ("LLM_BASE_URL", "http://llm/v1/"), ("LLM_API_KEY", "k")));
            Assert.Equal("https://api.openai.com/v1", Read(("OPENAI_API_KEY", "k"))?.BaseUrl);
        }

        [Fact]
        public void AnswerModelKeyIsNotSentToASeparateEmbeddingServer()
        {
            Assert.Null(Read(("EMBEDDING_MODEL", "m"), ("EMBEDDING_BASE_URL", "http://other/v1"), ("LLM_API_KEY", "secret"))!.ApiKey);
        }

        [Fact]
        public async Task ShortVectorsGetUnitLengthAndPadding()
        {
            using var service = Service(new StubServer(() => Json("{\"data\":[{\"embedding\":[3,4,0]}]}")));
            var vector = await service.EmbedTextAsync("heat");
            Assert.Equal(1536, vector!.Length);
            Assert.Equal(new[] { 0.6f, 0.8f, 0f, 0f }, vector.Take(4));
        }

        [Fact]
        public async Task TheSameQuestionReachesTheModelOnce()
        {
            var server = new StubServer(() => Json("{\"data\":[{\"embedding\":[1]}]}"));
            using var service = Service(server);
            await service.EmbedTextAsync("heat");
            await service.EmbedTextAsync("heat");
            Assert.Equal(1, server.Requests);
        }

        [Fact]
        public async Task AFailingServerNeverYieldsOtherVectors()
        {
            using var service = Service(new StubServer(() => new HttpResponseMessage(HttpStatusCode.NotFound)));
            Assert.Null(await service.EmbedTextAsync("heat"));
            var error = await Assert.ThrowsAsync<EmbeddingUnavailableException>(() => service.EmbedBatchAsync(new[] { "heat" }));
            Assert.False(error.TextRefused);

            using var refusing = Service(new StubServer(() => new HttpResponseMessage(HttpStatusCode.BadRequest)));
            error = await Assert.ThrowsAsync<EmbeddingUnavailableException>(() => refusing.EmbedBatchAsync(new[] { "heat" }));
            Assert.True(error.TextRefused);
        }

        // The same case with the same numbers is in scripts/tests/embeddings.test.ts.
        [Fact]
        public void OneSharedWordDoesNotOutvoteTheMeaning()
        {
            var meaning = new DocumentChunk { Id = Guid.NewGuid(), ChunkIndex = 0, PageNumber = 1, Content = "Excess warmth leaves through the radiator." };
            var oneWord = new DocumentChunk { Id = Guid.NewGuid(), ChunkIndex = 1, PageNumber = 1, Content = "The engine room has two doors." };
            List<SearchCandidate> Rank(bool semanticVectors) => RrfFusionEngine.RankCandidates(
                new List<RrfFusionEngine.RankedEntry> { new(meaning, "d", 1, 0.7), new(oneWord, "d", 8, 0.4) },
                new List<RrfFusionEngine.RankedEntry> { new(oneWord, "d", 1, 3) },
                "Where does engine heat go?",
                semanticVectors: semanticVectors);

            Assert.Equal(oneWord.Id, Rank(false)[0].Chunk.Id);
            var ranked = Rank(true);
            Assert.Equal(new[] { meaning.Id, oneWord.Id }, ranked.Select(c => c.Chunk.Id));
            Assert.Equal(new[] { 0.624, 0.60628 }, ranked.Select(c => Math.Round(c.FinalScore, 5)));
        }
    }
}
