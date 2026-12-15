import {
  canonicalJson,
  dedupKey,
  raceDedupKey,
  type ArrivalEvent,
  type ClockCheckEvent,
  type PigeonEvent,
  type PowerOnEvent,
  type RaceEvent,
  type RaceInput,
  type RingReplacedEvent,
} from '@pigeon/domain';
import type { Kysely } from 'kysely';
import type { Database } from '../db/schema.js';
import type { AppendOutcome, EventStore } from './event-store.js';

export class PgEventStore implements EventStore {
  constructor(private readonly db: Kysely<Database>) {}

  async append(event: PigeonEvent): Promise<AppendOutcome> {
    const key = dedupKey(event);
    // ON CONFLICT makes concurrent retries of the same event safe without locks.
    const inserted = await this.db
      .insertInto('events')
      .values({
        type: event.type,
        dedup_key: key,
        race_id: 'race_id' in event ? event.race_id : null,
        timer_id: 'timer_id' in event ? event.timer_id : null,
        seq: 'seq' in event ? event.seq : null,
        payload: JSON.stringify(event),
      })
      .onConflict((oc) => oc.column('dedup_key').doNothing())
      .returning('id')
      .executeTakeFirst();
    if (inserted) return 'inserted';

    const existing = await this.db
      .selectFrom('events')
      .select('payload')
      .where('dedup_key', '=', key)
      .executeTakeFirstOrThrow();
    return canonicalJson(existing.payload) === canonicalJson(event) ? 'duplicate' : 'conflict';
  }

  async loadRaceInput(raceId: string): Promise<RaceInput | null> {
    const raceRow = await this.db
      .selectFrom('events')
      .select('payload')
      .where('dedup_key', '=', raceDedupKey(raceId))
      .executeTakeFirst();
    if (!raceRow) return null;

    const arrivals = (
      await this.db
        .selectFrom('events')
        .select('payload')
        .where('type', '=', 'arrival')
        .where('race_id', '=', raceId)
        .execute()
    ).map((r) => r.payload as ArrivalEvent);

    const timerIds = [...new Set(arrivals.map((a) => a.timer_id))];
    const timerEvents =
      timerIds.length === 0
        ? []
        : (
            await this.db
              .selectFrom('events')
              .select('payload')
              .where('type', 'in', ['power_on', 'clock_check'])
              .where('timer_id', 'in', timerIds)
              .execute()
          ).map((r) => r.payload as PowerOnEvent | ClockCheckEvent);

    const ringReplacements = (
      await this.db.selectFrom('events').select('payload').where('type', '=', 'ring_replaced').execute()
    ).map((r) => r.payload as RingReplacedEvent);

    return { race: raceRow.payload as RaceEvent, arrivals, timerEvents, ringReplacements };
  }

  async loadEventsOfTypes(types: PigeonEvent['type'][]): Promise<PigeonEvent[]> {
    if (types.length === 0) return [];
    const rows = await this.db.selectFrom('events').select('payload').where('type', 'in', types).execute();
    return rows.map((r) => r.payload as PigeonEvent);
  }
}
