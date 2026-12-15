import { canonicalJson, dedupKey, selectRaceInput, type PigeonEvent, type RaceInput } from '@pigeon/domain';
import type { AppendOutcome, EventStore } from './event-store.js';

/** In-memory store for tests; same semantics as PgEventStore. */
export class MemoryEventStore implements EventStore {
  private readonly byKey = new Map<string, PigeonEvent>();

  async append(event: PigeonEvent): Promise<AppendOutcome> {
    const key = dedupKey(event);
    const existing = this.byKey.get(key);
    if (!existing) {
      this.byKey.set(key, event);
      return 'inserted';
    }
    return canonicalJson(existing) === canonicalJson(event) ? 'duplicate' : 'conflict';
  }

  async loadRaceInput(raceId: string): Promise<RaceInput | null> {
    return selectRaceInput(this.byKey.values(), raceId);
  }

  async loadEventsOfTypes(types: PigeonEvent['type'][]): Promise<PigeonEvent[]> {
    return [...this.byKey.values()].filter((e) => types.includes(e.type));
  }
}
