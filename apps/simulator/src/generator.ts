import {
  formatIso,
  speedMPerMin,
  type PigeonEvent,
  type RaceEvent,
  type RaceResult,
  type TimerEvent,
} from '@pigeon/domain';
import { Rng } from './rng.js';

/**
 * Generates a race together with its ground truth. The simulator knows when
 * every bird really arrived, so `expected` is what a correct API must return.
 *
 * Failure modes modelled so far: entries before release, repeated entries,
 * unentered birds, lost birds, power cuts (clock reset, power_on, later
 * clock_check; nothing recorded while the power is off). Delivery failures
 * (duplicates, shuffling) are added by the sender. Planned: lost rings.
 */

export interface Loft {
  loftId: string;
  timerId: string;
  rings: string[];
  /**
   * true time − timer clock. A reset clock stays wrong after the judge's
   * check (the check reports, it does not fix), so this carries across races.
   */
  clockErrorMs: number;
}

export interface Club {
  lofts: Loft[];
}

export interface ClubOptions {
  loftCount?: number;
  birdsPerLoft?: number;
  /**
   * Prefix for timer ids. The simulator does not persist timer clock state,
   * so each run uses its own timers rather than inherit offsets it cannot know.
   */
  timerPrefix?: string;
}

export function generateClub(rng: Rng, { loftCount = 5, birdsPerLoft = 4, timerPrefix = 'timer' }: ClubOptions = {}): Club {
  let ringNo = 0;
  const lofts = Array.from({ length: loftCount }, (_, i) => ({
    loftId: `loft-${String(i + 1).padStart(2, '0')}`,
    // Timers are devices, not lofts: deliberately different ids.
    timerId: `${timerPrefix}-${String.fromCharCode(65 + i)}`,
    rings: Array.from({ length: birdsPerLoft }, () => `UA-26-${String(++ringNo).padStart(4, '0')}`),
    clockErrorMs: 0,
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
export const DAY = 24 * HOUR;

export function generateRace(rng: Rng, club: Club, opts: RaceOptions): RaceScenario {
  const releaseAtMs = roundToSecond(opts.releaseAtMs);
  const entries: RaceEvent['entries'] = [];
  const distances: Record<string, number> = {};
  const timerEvents: TimerEvent[] = [];
  const expected: RaceResult[] = [];

  for (const loft of club.lofts) {
    const distanceM = rng.int(80_000, 400_000);
    distances[loft.loftId] = distanceM;
    const entered = new Set<string>();
    const log: Array<{ ring: string; atMs: number }> = [];
    const visit = (ring: string, atMs: number) => log.push({ ring, atMs: roundToSecond(atMs) });

    for (const ring of loft.rings) {
      if (!rng.chance(0.8)) {
        // Unentered bird stays home and wanders in and out around the race.
        visit(ring, releaseAtMs + rng.int(-2 * HOUR, 6 * HOUR));
        continue;
      }
      entries.push({ ring, loft_id: loft.loftId });
      entered.add(ring);

      if (rng.chance(0.3)) visit(ring, releaseAtMs - rng.int(1 * HOUR, 3 * HOUR)); // before basketing
      if (rng.chance(0.1)) continue; // lost: never comes home

      const speed = rng.int(900, 1600); // m/min
      const arrivalMs = releaseAtMs + (distanceM / speed) * MINUTE;
      visit(ring, arrivalMs);
      const reentries = rng.int(0, 2);
      for (let i = 0; i < reentries; i++) visit(ring, arrivalMs + rng.int(1 * MINUTE, 2 * HOUR));
    }

    const power = planPowerCuts(rng, releaseAtMs);
    // While the power is off the timer records nothing.
    const recorded = log.filter((v) => !power.some((p) => v.atMs >= p.cutMs && v.atMs < p.backMs));

    // Ground truth: the first recorded entry after release, in true time.
    for (const ring of entered) {
      const firstMs = Math.min(
        ...recorded.filter((v) => v.ring === ring && v.atMs > releaseAtMs).map((v) => v.atMs),
      );
      if (Number.isFinite(firstMs)) {
        expected.push({ ring, speed_m_per_min: speedMPerMin(distanceM, firstMs - releaseAtMs) });
      }
    }

    timerEvents.push(...timerLog(loft, recorded, power, opts));
    const lastCut = power.at(-1);
    if (lastCut) loft.clockErrorMs = lastCut.backMs - lastCut.resetClockMs;
  }

  expected.sort((a, b) => b.speed_m_per_min - a.speed_m_per_min || a.ring.localeCompare(b.ring));
  const race: RaceEvent = {
    type: 'race',
    race_id: opts.raceId,
    release_at: formatIso(releaseAtMs),
    entries,
    distances_m: distances,
  };
  return { raceId: opts.raceId, events: [race, ...timerEvents], expected };
}

/**
 * A power cut: nothing is recorded in [cutMs, backMs); at backMs the clock
 * restarts from resetClockMs and power_on is sent; a judge checks it at checkMs.
 * Every cut gets its check before the next cut, so the data is complete.
 */
interface PowerCut {
  cutMs: number;
  backMs: number;
  resetClockMs: number;
  checkMs: number;
}

const RESET_EPOCH_MS = Date.parse('2000-01-01T00:00:00Z');

function planPowerCuts(rng: Rng, releaseAtMs: number): PowerCut[] {
  const count = rng.chance(0.4) ? (rng.chance(0.3) ? 2 : 1) : 0;
  const cuts: PowerCut[] = [];
  let cursor = releaseAtMs - 3 * HOUR + rng.int(0, 6 * HOUR);
  for (let i = 0; i < count; i++) {
    const cutMs = roundToSecond(cursor);
    const backMs = cutMs + rng.int(1, 15) * MINUTE;
    const checkMs = backMs + rng.int(5, 300) * MINUTE;
    cuts.push({ cutMs, backMs, resetClockMs: RESET_EPOCH_MS + rng.int(0, 3600) * SECOND, checkMs });
    cursor = checkMs + rng.int(10, 240) * MINUTE;
  }
  return cuts;
}

/** Turns one timer's true-time history into protocol events, as its own clock records them. */
function timerLog(
  loft: Loft,
  recorded: Array<{ ring: string; atMs: number }>,
  power: PowerCut[],
  opts: RaceOptions,
): TimerEvent[] {
  const timerId = loft.timerId;
  type Pending = { atMs: number; order: number; make: (seq: number, clock: string) => TimerEvent };
  const pending: Pending[] = recorded.map((v) => ({
    atMs: v.atMs,
    order: 1,
    make: (seq, clock) => ({ type: 'arrival', timer_id: timerId, seq, race_id: opts.raceId, ring: v.ring, clock }),
  }));
  for (const p of power) {
    pending.push({
      atMs: p.backMs,
      order: 0, // power_on precedes anything recorded at the same instant
      make: (seq, clock) => ({ type: 'power_on', timer_id: timerId, seq, clock }),
    });
    pending.push({
      atMs: p.checkMs,
      order: 1,
      make: (seq, clock) => ({
        type: 'clock_check',
        timer_id: timerId,
        seq,
        clock,
        true_time: formatIso(p.checkMs),
      }),
    });
  }

  // What the timer's clock shows at a true instant: its error carried from
  // earlier races until a power cut here, then counting from the reset value.
  const clockAt = (atMs: number) => {
    const last = power.filter((p) => p.backMs <= atMs).at(-1);
    return formatIso(last ? last.resetClockMs + (atMs - last.backMs) : atMs - loft.clockErrorMs);
  };

  return pending
    .sort((a, b) => a.atMs - b.atMs || a.order - b.order)
    .map((p, i) => p.make(opts.seqBase + i, clockAt(p.atMs)));
}

function roundToSecond(ms: number): number {
  return Math.round(ms / SECOND) * SECOND;
}
