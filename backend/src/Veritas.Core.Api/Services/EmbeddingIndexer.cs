using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Pgvector;
using Veritas.Core.Domain.Interfaces;
using Veritas.Core.Infrastructure.Data;

namespace Veritas.Core.Api.Services
{
    /// <summary>
    /// Gives every passage a vector of the current embedding model, in the background: new uploads, passages left
    /// over from an earlier model, and passages that arrived while the model server was down.
    /// </summary>
    public sealed class EmbeddingIndexer : BackgroundService, IEmbeddingIndexer
    {
        private const int BatchSize = 16;
        private static readonly TimeSpan RetryDelay = TimeSpan.FromSeconds(20);

        private readonly IServiceScopeFactory _scopes;
        private readonly IEmbeddingProvider _provider;
        private readonly ILogger<EmbeddingIndexer> _logger;
        private readonly SemaphoreSlim _wake = new(0, 1);
        private int _pending;
        private string? _lastProblem;

        public EmbeddingIndexer(IServiceScopeFactory scopes, IEmbeddingProvider provider, ILogger<EmbeddingIndexer> logger)
        {
            _scopes = scopes;
            _provider = provider;
            _logger = logger;
        }

        public int Pending => Volatile.Read(ref _pending);

        public void Enqueue(int passages)
        {
            Interlocked.Add(ref _pending, passages);
            try
            {
                _wake.Release();
            }
            catch (SemaphoreFullException)
            {
                // It is already due to run.
            }
        }

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            while (!stoppingToken.IsCancellationRequested)
            {
                try
                {
                    while (await IndexNextBatchAsync(stoppingToken)) { }
                    _lastProblem = null;
                    await _wake.WaitAsync(stoppingToken);
                }
                catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
                {
                    return;
                }
                catch (Exception ex)
                {
                    if (_lastProblem != ex.Message)
                    {
                        _logger.LogWarning("Passages wait for their vectors, trying again every {Seconds}s: {Problem}", RetryDelay.TotalSeconds, ex.Message);
                        _lastProblem = ex.Message;
                    }
                    await Task.Delay(RetryDelay, stoppingToken).ContinueWith(_ => { }, CancellationToken.None);
                }
            }
        }

        private async Task<bool> IndexNextBatchAsync(CancellationToken ct)
        {
            using var scope = _scopes.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<VeritasDbContext>();
            string model = _provider.ProviderName;

            var waiting = db.DocumentChunks.AsNoTracking().Where(c => c.EmbeddingModel == null || c.EmbeddingModel != model);
            int pending = await waiting.CountAsync(ct);
            Volatile.Write(ref _pending, pending);
            if (pending == 0) return false;

            // Newest first, so a fresh upload does not wait behind a whole corpus that changes its model.
            var batch = await waiting
                .OrderByDescending(c => c.CreatedAt).ThenBy(c => c.ChunkIndex)
                .Take(BatchSize)
                .Select(c => new { c.Id, c.Content })
                .ToListAsync(ct);
            var vectors = await EmbedAsync(batch.Select(c => c.Content).ToList(), ct);

            for (int i = 0; i < batch.Count; i++)
            {
                Guid id = batch[i].Id;
                Vector? vector = vectors[i] is { } values ? new Vector(values) : null;
                await db.DocumentChunks.Where(c => c.Id == id).ExecuteUpdateAsync(
                    set => set.SetProperty(c => c.Embedding, vector).SetProperty(c => c.EmbeddingModel, model), ct);
            }
            return true;
        }

        /// <summary>A passage the model refuses gets no vector, so it cannot hold up the others; words still find it.</summary>
        private async Task<List<float[]?>> EmbedAsync(List<string> texts, CancellationToken ct)
        {
            try
            {
                return (await _provider.EmbedBatchAsync(texts, ct)).Cast<float[]?>().ToList();
            }
            catch (EmbeddingUnavailableException ex) when (ex.TextRefused)
            {
                if (texts.Count == 1) return new List<float[]?> { null };
                var one = new List<float[]?>();
                foreach (string text in texts) one.AddRange(await EmbedAsync(new List<string> { text }, ct));
                return one;
            }
        }
    }
}
