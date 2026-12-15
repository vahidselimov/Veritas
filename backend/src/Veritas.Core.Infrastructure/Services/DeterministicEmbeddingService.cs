using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Veritas.Core.Domain.Interfaces;

namespace Veritas.Core.Infrastructure.Services
{
    /// <summary>
    /// Built-in vectors that need no model: FNV-1a signed feature hashing of words, word pairs and letter triples,
    /// bit-identical in the Node.js engine. They match word forms, not meaning; see RemoteEmbeddingService for that.
    /// </summary>
    public class DeterministicEmbeddingService : IEmbeddingProvider
    {
        public const int EmbeddingDimensions = 1536;
        private const uint FnvOffsetBasis = 2166136261u;
        private const uint FnvPrime = 16777619u;

        private static readonly Regex TokenRegex = new("[a-z0-9_]{2,}", RegexOptions.Compiled);

        /// <summary>Synced with HASHED_MODEL in hybrid-search.ts.</summary>
        public const string ModelName = "deterministic-fnv1a-1536d";

        public int Dimensions => EmbeddingDimensions;
        public string ProviderName => ModelName;
        public bool IsSemantic => false;

        public Task<float[]?> EmbedTextAsync(string text, CancellationToken cancellationToken = default) =>
            Task.FromResult<float[]?>(ComputeDeterministicEmbedding(text));

        public Task<List<float[]>> EmbedBatchAsync(
            IReadOnlyList<string> texts,
            CancellationToken cancellationToken = default) =>
            Task.FromResult(texts.Select(ComputeDeterministicEmbedding).ToList());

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
    }
}
