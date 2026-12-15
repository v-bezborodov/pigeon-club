import type {
  ArrivalEvent,
  ClockCheckEvent,
  PigeonEvent,
  PowerOnEvent,
  RaceEvent,
  RingReplacedEvent,
} from './events.js';
import { buildClockCorrector } from './clock.js';
import { buildRingResolver } from './rings.js';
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
 *   2. correct the timer clock (see clock.ts)
 *   3. map arrival ring → entry ring through ring_replaced (see rings.ts)
 *   4. per bird, earliest plausible arrival after release
 *   5. speed = distance of the bird's own loft / flight time, fastest first
 *
 * A bird is left out, rather than shown with a wrong speed, while one of its
 * arrivals has an unknown time (no clock_check yet) and may have been its
 * first. On the same timer seq gives the true order, so an unknown arrival
 * with a higher seq than the chosen one cannot be earlier and does not block.
 */
export function computeResults(
  input: RaceInput,
  config: ResultsConfig = DEFAULT_RESULTS_CONFIG,
): RaceResult[] {
  const { race } = input;
  const releaseMs = parseIso(race.release_at);
  const entryByRing = new Map(race.entries.map((entry) => [entry.ring, entry]));
  const clock = buildClockCorrector(input.timerEvents);
  const rings = buildRingResolver(entryByRing.keys(), input.ringReplacements);

  const best = new Map<string, { flightMs: number; arrival: ArrivalEvent }>();
  const unknownTime = new Map<string, ArrivalEvent[]>();

  for (const arrival of input.arrivals) {
    if (arrival.race_id !== race.race_id) continue;

    const entryRing = rings.entryRingFor(arrival.ring);
    if (entryRing === null) continue; // not entered, or a new ring nobody reported
    const entry = entryByRing.get(entryRing)!;

    const trueMs = clock.trueTimeMs(arrival);
    if (trueMs === null) {
      unknownTime.set(entry.ring, [...(unknownTime.get(entry.ring) ?? []), arrival]);
      continue;
    }

    const flightMs = trueMs - releaseMs;
    const distanceM = race.distances_m[entry.loft_id]!;
    if (!isPlausibleFlight(distanceM, flightMs, config)) continue;

    const current = best.get(entry.ring);
    if (current === undefined || flightMs < current.flightMs) best.set(entry.ring, { flightMs, arrival });
  }

  return [...best]
    .filter(([ring, { arrival }]) =>
      (unknownTime.get(ring) ?? []).every((u) => u.timer_id === arrival.timer_id && u.seq > arrival.seq),
    )
    .map(([ring, { flightMs }]) => {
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
