using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Extensions.Caching.Memory;
using Veritas.Core.Domain.Interfaces;

namespace Veritas.Core.Infrastructure.Services
{
    /// <summary>Where the embedding model runs. Synced with embeddingSettings in embeddings.ts.</summary>
    public sealed record EmbeddingSettings(string Model, string BaseUrl, string? ApiKey)
    {
        /// <summary>Returns null when no model is configured: the built-in hashed vectors are used then.</summary>
        public static EmbeddingSettings? Read(Func<string, string?> variable)
        {
            string? Value(string name) => string.IsNullOrWhiteSpace(variable(name)) ? null : variable(name)!.Trim();

            if (Value("EMBEDDING_MODEL") is { } model)
            {
                string baseUrl = Value("EMBEDDING_BASE_URL") ?? Value("LLM_BASE_URL") ?? "http://localhost:11434/v1";
                // The key of the answer model goes only to the server it belongs to.
                string? key = Value("EMBEDDING_API_KEY") ?? (Value("EMBEDDING_BASE_URL") == null ? Value("LLM_API_KEY") : null);
                return new EmbeddingSettings(model, baseUrl.TrimEnd('/'), key);
            }

            return Value("OPENAI_API_KEY") is { } openAiKey
                ? new EmbeddingSettings("text-embedding-3-small", "https://api.openai.com/v1", openAiKey)
                : null;
        }
    }

    /// <summary>
    /// Embeds text with a model behind any OpenAI-compatible API. When the server does not answer it says so
    /// instead of returning other vectors: vectors of two models cannot be compared.
    /// </summary>
    public sealed class RemoteEmbeddingService : IEmbeddingProvider, IDisposable
    {
        /// <summary>The size of the database column. Shorter vectors are padded with zeros, which keeps their cosine.</summary>
        private const int StoredDimensions = DeterministicEmbeddingService.EmbeddingDimensions;

        /// <summary>Same limit in embeddings.ts. Keeps a passage inside the context of small models.</summary>
        private const int MaxCharacters = 6000;

        private static readonly TimeSpan QueryTimeout = TimeSpan.FromSeconds(4);
        private static readonly TimeSpan BatchTimeout = TimeSpan.FromMinutes(3);

        private readonly EmbeddingSettings _settings;
        private readonly HttpClient _http;
        private readonly MemoryCache _queries = new(new MemoryCacheOptions { SizeLimit = 500 });

        public RemoteEmbeddingService(EmbeddingSettings settings, HttpMessageHandler? handler = null)
        {
            _settings = settings;
            _http = new HttpClient(handler ?? new HttpClientHandler()) { Timeout = Timeout.InfiniteTimeSpan };
        }

        public int Dimensions => StoredDimensions;
        public string ProviderName => _settings.Model;
        public bool IsSemantic => true;

        public async Task<float[]?> EmbedTextAsync(string text, CancellationToken cancellationToken = default)
        {
            // Moving a search slider asks for the same question again.
            if (_queries.TryGetValue(text, out float[]? known)) return known;
            try
            {
                var vector = (await RequestAsync(new[] { text }, QueryTimeout, cancellationToken))[0];
                return _queries.Set(text, vector, new MemoryCacheEntryOptions { Size = 1 });
            }
            catch (EmbeddingUnavailableException)
            {
                return null;
            }
        }

        public Task<List<float[]>> EmbedBatchAsync(
            IReadOnlyList<string> texts,
            CancellationToken cancellationToken = default) =>
            texts.Count == 0
                ? Task.FromResult(new List<float[]>())
                : RequestAsync(texts, BatchTimeout, cancellationToken);

        private async Task<List<float[]>> RequestAsync(IReadOnlyList<string> texts, TimeSpan timeout, CancellationToken ct)
        {
            using var timer = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timer.CancelAfter(timeout);
            try
            {
                using var request = new HttpRequestMessage(HttpMethod.Post, $"{_settings.BaseUrl}/embeddings")
                {
                    Content = JsonContent.Create(new
                    {
                        model = _settings.Model,
                        input = texts.Select(t => t.Length > MaxCharacters ? t[..MaxCharacters] : t),
                    }),
                };
                if (_settings.ApiKey != null)
                {
                    request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _settings.ApiKey);
                }

                using var response = await _http.SendAsync(request, timer.Token);
                if (!response.IsSuccessStatusCode)
                {
                    throw new EmbeddingUnavailableException(
                        $"The embedding server answered {(int)response.StatusCode} for model '{_settings.Model}'.",
                        textRefused: response.StatusCode == HttpStatusCode.BadRequest);
                }

                await using var stream = await response.Content.ReadAsStreamAsync(timer.Token);
                using var json = await JsonDocument.ParseAsync(stream, cancellationToken: timer.Token);
                var vectors = json.RootElement.GetProperty("data").EnumerateArray()
                    .Select(item => ToStoredVector(item.GetProperty("embedding")))
                    .ToList();
                return vectors.Count == texts.Count
                    ? vectors
                    : throw new EmbeddingUnavailableException("The embedding server returned a different number of vectors.");
            }
            catch (OperationCanceledException) when (!ct.IsCancellationRequested)
            {
                throw new EmbeddingUnavailableException("The embedding server did not answer in time.");
            }
            catch (Exception ex) when (ex is HttpRequestException or JsonException or KeyNotFoundException or InvalidOperationException)
            {
                throw new EmbeddingUnavailableException($"The embedding server gave no usable answer: {ex.Message}");
            }
        }

        private float[] ToStoredVector(JsonElement embedding)
        {
            int length = embedding.GetArrayLength();
            if (length is 0 or > StoredDimensions)
            {
                throw new EmbeddingUnavailableException(
                    $"Model '{_settings.Model}' returns {length} dimensions; 1 to {StoredDimensions} are supported.");
            }

            var vector = new float[StoredDimensions];
            int i = 0;
            foreach (var value in embedding.EnumerateArray()) vector[i++] = value.GetSingle();

            double norm = Math.Sqrt(vector.Sum(v => v * (double)v));
            if (norm <= 1e-9) throw new EmbeddingUnavailableException("The embedding server returned an empty vector.");
            for (i = 0; i < length; i++) vector[i] = (float)(vector[i] / norm);
            return vector;
        }

        public void Dispose()
        {
            _http.Dispose();
            _queries.Dispose();
        }
    }
}
