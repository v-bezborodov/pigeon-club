import type { ColumnType, Generated } from 'kysely';

export interface EventsTable {
  id: Generated<string>;
  type: string;
  /** Unique; see dedupKey() in @pigeon/domain. */
  dedup_key: string;
  race_id: string | null;
  timer_id: string | null;
  /** bigint comes back from pg as a string. */
  seq: ColumnType<string | null, number | null, never>;
  /** The validated event as received; the source of truth. */
  payload: ColumnType<unknown, string, never>;
  received_at: Generated<Date>;
}

export interface Database {
  events: EventsTable;
}
