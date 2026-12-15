/** Brings the database to the current schema before the engines start. Reads the standard PG* variables. */
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';

if (!process.env.PGHOST) {
  console.log('[migrate] PGHOST is not set, so there is no database to prepare.');
  process.exit(0);
}

const sql = postgres({ max: 1, onnotice: () => undefined });
try {
  await migrate(drizzle(sql), { migrationsFolder: 'drizzle' });
  console.log('[migrate] The database schema is up to date.');
} finally {
  await sql.end();
}
