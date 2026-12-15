import { Migrator, sql, type Kysely, type Migration } from 'kysely';

// Migrations live in code (not files on disk) so they ship inside the compiled bundle.
const migrations: Record<string, Migration> = {
  '001_events': {
    async up(db: Kysely<any>) {
      await db.schema
        .createTable('events')
        .addColumn('id', 'bigserial', (c) => c.primaryKey())
        .addColumn('type', 'text', (c) => c.notNull())
        .addColumn('dedup_key', 'text', (c) => c.notNull().unique())
        .addColumn('race_id', 'text')
        .addColumn('timer_id', 'text')
        .addColumn('seq', 'bigint')
        .addColumn('payload', 'jsonb', (c) => c.notNull())
        .addColumn('received_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
        .execute();
      await db.schema.createIndex('events_type_race_idx').on('events').columns(['type', 'race_id']).execute();
      await db.schema.createIndex('events_type_timer_idx').on('events').columns(['type', 'timer_id']).execute();
    },
    async down(db: Kysely<any>) {
      await db.schema.dropTable('events').execute();
    },
  },
};

export async function migrateToLatest(db: Kysely<any>): Promise<void> {
  const migrator = new Migrator({ db, provider: { getMigrations: async () => migrations } });
  const { error, results } = await migrator.migrateToLatest();
  for (const r of results ?? []) {
    if (r.status === 'Error') console.error(`migration ${r.migrationName} failed`);
  }
  if (error) throw error;
}
