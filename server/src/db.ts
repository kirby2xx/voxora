import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { PrismaClient } from './generated/prisma/client.js';
import { config } from './config.js';
import { log } from './lib/log.js';

export const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: config.DATABASE_URL }) });
export { Prisma } from './generated/prisma/client.js';

/**
 * Applies prisma/migrations in order when the server starts. It writes the same
 * _prisma_migrations table as `prisma migrate deploy`, so either can be used.
 */
export async function migrate() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const dir = [path.join(here, '../prisma/migrations'), path.join(here, 'prisma/migrations'), path.resolve('prisma/migrations')].find((d) => existsSync(d));
  if (!dir) throw new Error('prisma/migrations was not found next to the server.');
  let client: pg.Client;
  for (let attempt = 1; ; attempt++) {
    client = new pg.Client({ connectionString: config.DATABASE_URL });
    try { await client.connect(); break; } catch (e) {
      if (attempt >= 10) throw new Error(`Could not connect to PostgreSQL: ${(e as Error).message}`);
      log.warn('waiting for PostgreSQL', { attempt });
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  try {
    await client.query('SELECT pg_advisory_lock(7236180)');
    await client.query(`CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
      id VARCHAR(36) PRIMARY KEY NOT NULL, checksum VARCHAR(64) NOT NULL, finished_at TIMESTAMPTZ, migration_name VARCHAR(255) NOT NULL,
      logs TEXT, rolled_back_at TIMESTAMPTZ, started_at TIMESTAMPTZ NOT NULL DEFAULT now(), applied_steps_count INTEGER NOT NULL DEFAULT 0)`);
    const done = new Set((await client.query('SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL')).rows.map((r) => r.migration_name));
    for (const name of readdirSync(dir).sort()) {
      const file = path.join(dir, name, 'migration.sql');
      if (done.has(name) || !existsSync(file)) continue;
      const sql = readFileSync(file, 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO "_prisma_migrations" (id, checksum, migration_name, finished_at, applied_steps_count) VALUES ($1,$2,$3,now(),1)',
          [randomUUID(), createHash('sha256').update(sql).digest('hex'), name]);
        await client.query('COMMIT');
        log.info('database migration applied', { name });
      } catch (e) { await client.query('ROLLBACK'); throw e; }
    }
  } finally { await client.end(); }
}
