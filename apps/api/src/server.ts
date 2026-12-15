import { Kysely, PostgresDialect } from 'kysely';
import pg from 'pg';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { migrateToLatest } from './db/migrations.js';
import type { Database } from './db/schema.js';
import { PgEventStore } from './store/pg-store.js';

const config = loadConfig(process.env);

const db = new Kysely<Database>({
  dialect: new PostgresDialect({ pool: new pg.Pool({ connectionString: config.DATABASE_URL }) }),
});
await migrateToLatest(db);

const app = buildApp({
  store: new PgEventStore(db),
  resultsConfig: { maxSpeedMPerMin: config.MAX_SPEED_M_PER_MIN },
  auditConfig: { toleranceMs: config.CLOCK_TOLERANCE_MS },
  logger: { level: config.LOG_LEVEL },
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await app.close();
    await db.destroy();
    process.exit(0);
  });
}

await app.listen({ host: '0.0.0.0', port: config.PORT });
