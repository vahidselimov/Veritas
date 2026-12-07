using System;
using System.Collections.Generic;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Veritas.Core.Domain.Interfaces;

namespace Veritas.Core.Infrastructure.Services
{
    /// <summary>
    /// Dual-mode 1536-dimensional embedding provider:
    /// Uses OpenAI text-embedding-3-small when OPENAI_API_KEY is configured, and falls back seamlessly
    /// to deterministic FNV-1a signed feature-hashing (unigrams, bigrams, char 3-grams) synced 1:1 with Node.js parity.
    /// </summary>
    public class DeterministicEmbeddingService : IEmbeddingProvider
    {
        public const int EmbeddingDimensions = 1536;
        private const uint FnvOffsetBasis = 2166136261u;
        private const uint FnvPrime = 16777619u;

        private static readonly Regex TokenRegex = new("[a-z0-9_]{2,}", RegexOptions.Compiled);
        private static readonly HttpClient SharedHttpClient = new() { Timeout = TimeSpan.FromSeconds(10) };

        private readonly string? _openAiApiKey;

        public DeterministicEmbeddingService()
        {
            _openAiApiKey = Environment.GetEnvironmentVariable("OPENAI_API_KEY");
        }

        public int Dimensions => EmbeddingDimensions;

        public string ProviderName =>
            !string.IsNullOrWhiteSpace(_openAiApiKey)
                ? "openai-text-embedding-3-small+deterministic-fallback"
                : "deterministic-fnv1a-1536d";

        public async Task<float[]> EmbedTextAsync(string text, CancellationToken cancellationToken = default)
        {
            var batch = await EmbedBatchAsync(new[] { text }, cancellationToken);
            return batch[0];
        }

        public async Task<List<float[]>> EmbedBatchAsync(
            IReadOnlyList<string> texts,
            CancellationToken cancellationToken = default)
        {
            if (texts.Count == 0)
            {
                return new List<float[]>();
            }

            if (!string.IsNullOrWhiteSpace(_openAiApiKey))
            {
                var remote = await TryEmbedWithOpenAiAsync(texts, _openAiApiKey, cancellationToken);
                if (remote != null && remote.Count == texts.Count)
                {
                    return remote;
                }
            }

            var result = new List<float[]>(texts.Count);
            foreach (var text in texts)
            {
                result.Add(ComputeDeterministicEmbedding(text));
            }
            return result;
        }

        public static float[] ComputeDeterministicEmbedding(string? text)
        {
            var vec = new float[EmbeddingDimensions];
            if (string.IsNullOrWhiteSpace(text))
            {
                vec[0] = 1.0f;
                return vec;
            }

            var normalized = text.ToLowerInvariant();
            var matches = TokenRegex.Matches(normalized);
            if (matches.Count == 0)
            {
                ProjectFeature(vec, $"raw:{normalized.Trim()}", 1.0f);
                NormalizeL2(vec);
                return vec;
            }

            string? prevToken = null;
            foreach (Match match in matches)
            {
                string tok = match.Value;
                ProjectFeature(vec, $"w:{tok}", 2.0f);

                if (prevToken != null)
                {
                    ProjectFeature(vec, $"b:{prevToken}_{tok}", 1.4f);
                }

                if (tok.Length >= 4)
                {
                    int gramLimit = Math.Min(tok.Length - 2, 18);
                    for (int i = 0; i < gramLimit; i++)
                    {
                        ProjectFeature(vec, $"g:{tok.Substring(i, 3)}", 0.65f);
                    }
                }

                prevToken = tok;
            }

            NormalizeL2(vec);
            return vec;
        }

        private static void ProjectFeature(float[] vec, string feature, float weight)
        {
            uint h1 = ComputeFnv1a(feature);
            uint h2 = ComputeFnv1a(feature + "#2");

            int idx1 = (int)(h1 % EmbeddingDimensions);
            int idx2 = (int)(h2 % EmbeddingDimensions);
            float s1 = ((h1 >> 31) & 1u) == 0u ? 1.0f : -1.0f;
            float s2 = ((h2 >> 31) & 1u) == 0u ? 1.0f : -1.0f;

            vec[idx1] += s1 * weight;
            vec[idx2] += s2 * (weight * 0.75f);
        }

        private static uint ComputeFnv1a(string input)
        {
            byte[] bytes = Encoding.UTF8.GetBytes(input);
            uint hash = FnvOffsetBasis;
            unchecked
            {
                foreach (byte b in bytes)
                {
                    hash ^= b;
                    hash *= FnvPrime;
                }
            }
            return hash;
        }

        private static void NormalizeL2(float[] vec)
        {
            double sumSq = 0.0;
            for (int i = 0; i < vec.Length; i++)
            {
                sumSq += vec[i] * (double)vec[i];
            }

            if (sumSq <= 1e-12)
            {
                vec[0] = 1.0f;
                return;
            }

            float invNorm = (float)(1.0 / Math.Sqrt(sumSq));
            for (int i = 0; i < vec.Length; i++)
            {
                vec[i] *= invNorm;
            }
        }

        private static async Task<List<float[]>?> TryEmbedWithOpenAiAsync(
            IReadOnlyList<string> texts,
            string apiKey,
            CancellationToken cancellationToken)
        {
            try
            {
                using var req = new HttpRequestMessage(HttpMethod.Post, "https://api.openai.com/v1/embeddings");
                req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", apiKey);

                var payload = JsonSerializer.Serialize(new
                {
                    model = "text-embedding-3-small",
                    input = texts,
                    dimensions = EmbeddingDimensions
                });
                req.Content = new StringContent(payload, Encoding.UTF8, "application/json");

                using var res = await SharedHttpClient.SendAsync(req, cancellationToken);
                if (!res.IsSuccessStatusCode) return null;

                await using var stream = await res.Content.ReadAsStreamAsync(cancellationToken);
                using var doc = await JsonDocument.ParseAsync(stream, cancellationToken: cancellationToken);
                if (!doc.RootElement.TryGetProperty("data", out var dataProp) || dataProp.ValueKind != JsonValueKind.Array)
                {
                    return null;
                }

                var vectors = new List<float[]>(texts.Count);
                foreach (var item in dataProp.EnumerateArray())
                {
                    if (!item.TryGetProperty("embedding", out var embProp)) return null;
                    var arr = new float[EmbeddingDimensions];
                    int i = 0;
                    foreach (var v in embProp.EnumerateArray())
                    {
                        if (i < EmbeddingDimensions)
                        {
                            arr[i++] = v.GetSingle();
                        }
                    }
                    NormalizeL2(arr);
                    vectors.Add(arr);
                }
                return vectors;
            }
            catch
            {
                return null;
            }
        }
    }
}
