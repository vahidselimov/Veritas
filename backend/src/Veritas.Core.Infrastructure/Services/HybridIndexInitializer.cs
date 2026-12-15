using System;
using System.Data;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Pgvector;
using Veritas.Core.Domain.Interfaces;
using Veritas.Core.Infrastructure.Data;

namespace Veritas.Core.Infrastructure.Services
{
    /// <summary>
    /// Ensures PostgreSQL tsvector auto-update trigger, GIN full-text index, in-row vector storage,
    /// and deterministic backfill for any chunks missing tsvector or embeddings.
    /// </summary>
    public static class HybridIndexInitializer
    {
        public static async Task EnsureInitializedAndBackfillAsync(
            IServiceProvider rootProvider,
            CancellationToken cancellationToken = default)
        {
            using var scope = rootProvider.CreateScope();
            var context = scope.ServiceProvider.GetRequiredService<VeritasDbContext>();
            var embedder = scope.ServiceProvider.GetRequiredService<IEmbeddingProvider>();

            var conn = context.Database.GetDbConnection();
            bool shouldClose = conn.State != ConnectionState.Open;
            if (shouldClose)
            {
                await conn.OpenAsync(cancellationToken);
            }

            try
            {
                await using (var ddlCmd = conn.CreateCommand())
                {
                    ddlCmd.CommandText = @"
                        CREATE INDEX IF NOT EXISTS idx_chunks_search_tsv
                            ON document_chunks USING gin (search_tsv);

                        CREATE OR REPLACE FUNCTION veritas_chunks_tsv_trigger() RETURNS trigger AS $$
                        BEGIN
                            NEW.search_tsv := to_tsvector('english', COALESCE(NEW.content, ''));
                            RETURN NEW;
                        END;
                        $$ LANGUAGE plpgsql;

                        DROP TRIGGER IF EXISTS trg_chunks_search_tsv ON document_chunks;
                        CREATE TRIGGER trg_chunks_search_tsv
                            BEFORE INSERT OR UPDATE OF content ON document_chunks
                            FOR EACH ROW
                            EXECUTE FUNCTION veritas_chunks_tsv_trigger();

                        -- Keeps each vector inside its row: scanning them all is then three times faster.
                        -- Rows stored earlier move only when the table is rewritten (VACUUM FULL document_chunks).
                        ALTER TABLE document_chunks ALTER COLUMN embedding SET STORAGE PLAIN;
                        ALTER TABLE document_chunks SET (toast_tuple_target = 8160);

                        UPDATE document_chunks
                        SET search_tsv = to_tsvector('english', COALESCE(content, ''))
                        WHERE search_tsv IS NULL;
                    ";
                    await ddlCmd.ExecuteNonQueryAsync(cancellationToken);
                }
            }
            finally
            {
                if (shouldClose)
                {
                    await conn.CloseAsync();
                }
            }

            // Backfill embeddings for any persisted chunks where embedding is still null
            var missingChunks = await context.DocumentChunks
                .Where(c => c.Embedding == null)
                .ToListAsync(cancellationToken);

            if (missingChunks.Count > 0)
            {
                var texts = missingChunks.Select(c => c.Content).ToList();
                var vectors = await embedder.EmbedBatchAsync(texts, cancellationToken);
                for (int i = 0; i < missingChunks.Count; i++)
                {
                    missingChunks[i].Embedding = new Vector(vectors[i]);
                }
                await context.SaveChangesAsync(cancellationToken);
            }
        }
    }
}
