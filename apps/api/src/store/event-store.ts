import type { PigeonEvent, RaceInput } from '@pigeon/domain';

/**
 * - inserted:  first time this dedupKey is seen
 * - duplicate: same key, same content (a retry), nothing changed
 * - conflict:  same key, different content (a sender bug), the stored event wins
 */
export type AppendOutcome = 'inserted' | 'duplicate' | 'conflict';

/** Append-only log of protocol events. Results are derived from it on read. */
export interface EventStore {
  append(event: PigeonEvent): Promise<AppendOutcome>;
  /** null if the race event itself has not been received. */
  loadRaceInput(raceId: string): Promise<RaceInput | null>;
  /** Every stored event of the given types, for season-wide views such as the clock audit. */
  loadEventsOfTypes(types: PigeonEvent['type'][]): Promise<PigeonEvent[]>;
}
