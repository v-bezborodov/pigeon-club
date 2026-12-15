import type {
  ArrivalEvent,
  ClockCheckEvent,
  PigeonEvent,
  PowerOnEvent,
  RaceEvent,
  RingReplacedEvent,
} from './events.js';
import { speedMPerMin } from './speed.js';
import { parseIso } from './time.js';

export interface ResultsConfig {
  /**
   * Fastest physically plausible speed. An arrival earlier than
   * release_at + distance / maxSpeedMPerMin is not a flight (the bird never
   * left, or a timer glitch) and is skipped like a pre-release entry.
   */
  maxSpeedMPerMin: number;
}

export const DEFAULT_RESULTS_CONFIG: ResultsConfig = { maxSpeedMPerMin: 3000 };

/** Everything needed to compute one race, in any order. */
export interface RaceInput {
  race: RaceEvent;
  arrivals: ArrivalEvent[];
  /** power_on / clock_check of every timer that reported an arrival for this race. */
  timerEvents: Array<PowerOnEvent | ClockCheckEvent>;
  ringReplacements: RingReplacedEvent[];
}

export interface RaceResult {
  ring: string;
  speed_m_per_min: number;
}

/**
 * Pure function: same events in, same results out, whatever order they arrived in.
 *
 * Pipeline:
 *   1. keep arrivals of this race
 *   2. correct timer clock               — TODO: offsets from power_on/clock_check
 *   3. map arrival ring → entry ring     — TODO: ring_replaced chains
 *   4. per bird, earliest plausible arrival after release
 *   5. speed = distance of the bird's own loft / flight time, fastest first
 */
export function computeResults(
  input: RaceInput,
  config: ResultsConfig = DEFAULT_RESULTS_CONFIG,
): RaceResult[] {
  const { race } = input;
  const releaseMs = parseIso(race.release_at);
  const entryByRing = new Map(race.entries.map((entry) => [entry.ring, entry]));
  const bestFlightMs = new Map<string, number>();

  for (const arrival of input.arrivals) {
    if (arrival.race_id !== race.race_id) continue;

    const entry = entryByRing.get(arrival.ring);
    if (!entry) continue; // bird not entered in this race

    const flightMs = parseIso(arrival.clock) - releaseMs;
    const distanceM = race.distances_m[entry.loft_id]!;
    if (!isPlausibleFlight(distanceM, flightMs, config)) continue;

    const best = bestFlightMs.get(entry.ring);
    if (best === undefined || flightMs < best) bestFlightMs.set(entry.ring, flightMs);
  }

  return [...bestFlightMs]
    .map(([ring, flightMs]) => {
      const distanceM = race.distances_m[entryByRing.get(ring)!.loft_id]!;
      return { ring, speed_m_per_min: speedMPerMin(distanceM, flightMs) };
    })
    .sort((a, b) => b.speed_m_per_min - a.speed_m_per_min || a.ring.localeCompare(b.ring));
}

/** Strictly after release, and no faster than the configured maximum speed. */
export function isPlausibleFlight(distanceM: number, flightMs: number, config: ResultsConfig): boolean {
  if (flightMs <= 0) return false;
  return flightMs * config.maxSpeedMPerMin >= distanceM * 60_000;
}

/**
 * Picks the events relevant to one race out of an unordered event log.
 * Returns null if the race itself is unknown. The Postgres store does the same in SQL.
 */
export function selectRaceInput(events: Iterable<PigeonEvent>, raceId: string): RaceInput | null {
  const all = [...events];
  const race = all.find((e): e is RaceEvent => e.type === 'race' && e.race_id === raceId);
  if (!race) return null;

  const arrivals = all.filter((e): e is ArrivalEvent => e.type === 'arrival' && e.race_id === raceId);
  const timerIds = new Set(arrivals.map((a) => a.timer_id));
  const timerEvents = all.filter(
    (e): e is PowerOnEvent | ClockCheckEvent =>
      (e.type === 'power_on' || e.type === 'clock_check') && timerIds.has(e.timer_id),
  );
  const ringReplacements = all.filter((e): e is RingReplacedEvent => e.type === 'ring_replaced');

  return { race, arrivals, timerEvents, ringReplacements };
}
