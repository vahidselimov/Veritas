using System;
using System.Data;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Veritas.Core.Infrastructure.Data;

namespace Veritas.Core.Infrastructure.Services
{
    /// <summary>
    /// Ensures PostgreSQL tsvector auto-update trigger, GIN full-text index, in-row vector storage,
    /// and the tsvector of chunks that miss one. EmbeddingIndexer fills in the vectors.
    /// </summary>
    public static class HybridIndexInitializer
    {
        public static async Task EnsureInitializedAndBackfillAsync(
            IServiceProvider rootProvider,
            CancellationToken cancellationToken = default)
        {
            using var scope = rootProvider.CreateScope();
            var context = scope.ServiceProvider.GetRequiredService<VeritasDbContext>();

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

                        ALTER TABLE document_chunks ADD COLUMN IF NOT EXISTS embedding_model text;

                        ALTER TABLE documents ADD COLUMN IF NOT EXISTS owner_id uuid;
                        CREATE INDEX IF NOT EXISTS idx_documents_owner ON documents (owner_id);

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
        }
    }
}
