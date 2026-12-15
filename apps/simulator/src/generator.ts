import {
  formatIso,
  speedMPerMin,
  type ArrivalEvent,
  type PigeonEvent,
  type RaceEvent,
  type RaceResult,
} from '@pigeon/domain';
import { Rng } from './rng.js';

/**
 * Generates a race together with its ground truth. The simulator knows when
 * every bird really arrived, so `expected` is what a correct API must return.
 *
 * Failure modes modelled so far: entries before release, repeated entries,
 * unentered birds, lost birds. Delivery failures (duplicates, shuffling) are
 * added by the sender. Planned: power cuts with clock_check, lost rings.
 */

export interface Loft {
  loftId: string;
  timerId: string;
  rings: string[];
}

export interface Club {
  lofts: Loft[];
}

export function generateClub(rng: Rng, loftCount = 5, birdsPerLoft = 4): Club {
  let ringNo = 0;
  const lofts = Array.from({ length: loftCount }, (_, i) => ({
    loftId: `loft-${String(i + 1).padStart(2, '0')}`,
    // Timers are devices, not lofts: deliberately different ids.
    timerId: `timer-${String.fromCharCode(65 + i)}`,
    rings: Array.from({ length: birdsPerLoft }, () => `UA-26-${String(++ringNo).padStart(4, '0')}`),
  }));
  return { lofts };
}

export interface RaceScenario {
  raceId: string;
  /** In logical order: race first, then each timer's events in seq order. */
  events: PigeonEvent[];
  expected: RaceResult[];
}

export interface RaceOptions {
  raceId: string;
  releaseAtMs: number;
  /** First seq for this race; must exceed every seq the timers already used. */
  seqBase: number;
}

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

export function generateRace(rng: Rng, club: Club, opts: RaceOptions): RaceScenario {
  const releaseAtMs = roundToSecond(opts.releaseAtMs);
  const entries: RaceEvent['entries'] = [];
  const distances: Record<string, number> = {};
  const expectedFlights: Array<{ ring: string; distanceM: number; flightMs: number }> = [];
  const entriesByTimer = new Map<string, Array<{ ring: string; atMs: number }>>();

  for (const loft of club.lofts) {
    const distanceM = rng.int(80_000, 400_000);
    distances[loft.loftId] = distanceM;
    const log: Array<{ ring: string; atMs: number }> = [];
    entriesByTimer.set(loft.timerId, log);

    for (const ring of loft.rings) {
      const entered = rng.chance(0.8);
      if (!entered) {
        // Unentered bird stays home and wanders in and out around the race.
        log.push({ ring, atMs: releaseAtMs + rng.int(-2 * HOUR, 6 * HOUR) });
        continue;
      }
      entries.push({ ring, loft_id: loft.loftId });

      if (rng.chance(0.3)) {
        // Entered the loft before being basketed for the release.
        log.push({ ring, atMs: releaseAtMs - rng.int(1 * HOUR, 3 * HOUR) });
      }
      if (rng.chance(0.1)) continue; // lost: never comes home

      const speed = rng.int(900, 1600); // m/min
      const flightMs = roundToSecond((distanceM / speed) * MINUTE);
      const arrivalMs = releaseAtMs + flightMs;
      log.push({ ring, atMs: arrivalMs });
      expectedFlights.push({ ring, distanceM, flightMs });

      const reentries = rng.int(0, 2);
      for (let i = 0; i < reentries; i++) log.push({ ring, atMs: arrivalMs + rng.int(1 * MINUTE, 2 * HOUR) });
    }
  }

  const race: RaceEvent = {
    type: 'race',
    race_id: opts.raceId,
    release_at: formatIso(releaseAtMs),
    entries,
    distances_m: distances,
  };

  const timerEvents: ArrivalEvent[] = [];
  for (const [timerId, log] of entriesByTimer) {
    log.sort((a, b) => a.atMs - b.atMs);
    log.forEach((entry, i) =>
      timerEvents.push({
        type: 'arrival',
        timer_id: timerId,
        seq: opts.seqBase + i,
        race_id: opts.raceId,
        ring: entry.ring,
        clock: formatIso(roundToSecond(entry.atMs)),
      }),
    );
  }

  const expected = expectedFlights
    .map((f) => ({ ring: f.ring, speed_m_per_min: speedMPerMin(f.distanceM, f.flightMs) }))
    .sort((a, b) => b.speed_m_per_min - a.speed_m_per_min || a.ring.localeCompare(b.ring));

  return { raceId: opts.raceId, events: [race, ...timerEvents], expected };
}

function roundToSecond(ms: number): number {
  return Math.round(ms / SECOND) * SECOND;
}
