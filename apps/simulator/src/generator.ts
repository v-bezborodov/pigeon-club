import {
  formatIso,
  speedMPerMin,
  type PigeonEvent,
  type RaceEvent,
  type RaceResult,
  type RingReplacedEvent,
  type TimerEvent,
} from '@pigeon/domain';
import { Rng } from './rng.js';

/**
 * Generates a race together with its ground truth. The simulator knows when
 * every bird really arrived, so `expected` is what a correct API must return.
 *
 * Failure modes modelled so far: entries before release, repeated entries,
 * unentered birds, lost birds, power cuts (clock reset, power_on, later
 * clock_check; nothing recorded while the power is off), lost rings (between
 * entry and race, or after it; the owner reports it, or forgets to).
 * Delivery failures (duplicates, shuffling, so ring_replaced often arrives
 * after the arrivals it explains) are added by the sender.
 *
 * Judges also check clocks routinely, at basketing and after the race.
 * Optionally (cheatRate) an owner sets the timer clock back by hand between
 * the basketing check and the arrivals, so birds look faster. `expected` is
 * always the truth: for a cheating timer the protocol answer differs from it,
 * and the clock audit is what should catch that.
 */

export interface Bird {
  /** The ring the bird wears now; changes when it loses one. */
  ring: string;
}

export interface Loft {
  loftId: string;
  timerId: string;
  birds: Bird[];
  /**
   * true time − timer clock. A reset clock stays wrong after the judge's
   * check (the check reports, it does not fix), so this carries across races.
   */
  clockErrorMs: number;
}

export interface Club {
  lofts: Loft[];
  /** Ring numbers are never reused. */
  ringPrefix: string;
  nextRingNo: number;
}

function newRing(club: Club): string {
  return `${club.ringPrefix}-${String(club.nextRingNo++).padStart(4, '0')}`;
}

export interface ClubOptions {
  loftCount?: number;
  birdsPerLoft?: number;
  /**
   * Prefix for timer ids. The simulator does not persist timer clock state,
   * so each run uses its own timers rather than inherit offsets it cannot know.
   */
  timerPrefix?: string;
  /**
   * Prefix for ring numbers. Ring numbers are unique in the real world and
   * ring_replaced links rings globally, so each simulated club needs its own.
   */
  ringPrefix?: string;
}

export function generateClub(
  rng: Rng,
  { loftCount = 5, birdsPerLoft = 4, timerPrefix = 'timer', ringPrefix = 'UA-26' }: ClubOptions = {},
): Club {
  let ringNo = 0;
  const lofts: Loft[] = Array.from({ length: loftCount }, (_, i) => ({
    loftId: `loft-${String(i + 1).padStart(2, '0')}`,
    // Timers are devices, not lofts: deliberately different ids.
    timerId: `${timerPrefix}-${String.fromCharCode(65 + i)}`,
    birds: Array.from({ length: birdsPerLoft }, () => ({ ring: `${ringPrefix}-${String(++ringNo).padStart(4, '0')}` })),
    clockErrorMs: 0,
  }));
  return { lofts, ringPrefix, nextRingNo: 5000 };
}

export interface RaceScenario {
  raceId: string;
  /** In logical order: race, each timer's events in seq order, ring replacements. */
  events: PigeonEvent[];
  expected: RaceResult[];
  /** Timers whose clock was set back by hand in this race. */
  cheaters: string[];
}

export interface RaceOptions {
  raceId: string;
  releaseAtMs: number;
  /** First seq for this race; must exceed every seq the timers already used. */
  seqBase: number;
  /** Probability that a timer's owner sets its clock back in this race. Default 0. */
  cheatRate?: number;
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
  const ringEvents: RingReplacedEvent[] = [];
  const expected: RaceResult[] = [];
  const cheaters: string[] = [];

  /** Ring loss: the bird gets a new ring; the owner may forget to report it. */
  const loseRing = (bird: Bird): { reported: boolean } => {
    const event: RingReplacedEvent = { type: 'ring_replaced', old_ring: bird.ring, new_ring: newRing(club) };
    bird.ring = event.new_ring;
    const reported = !rng.chance(0.3);
    if (reported) ringEvents.push(event);
    return { reported };
  };

  for (const loft of club.lofts) {
    const distanceM = rng.int(80_000, 400_000);
    distances[loft.loftId] = distanceM;
    // Who each entered bird is in this race, and whether a correct system can know it.
    const entered: Array<{ bird: Bird; entryRing: string; identifiable: boolean }> = [];
    const log: Array<{ bird: Bird; ring: string; atMs: number }> = [];
    const visit = (bird: Bird, atMs: number) => log.push({ bird, ring: bird.ring, atMs: roundToSecond(atMs) });

    for (const bird of loft.birds) {
      if (!rng.chance(0.8)) {
        // Unentered bird stays home and wanders in and out around the race.
        visit(bird, releaseAtMs + rng.int(-2 * HOUR, 6 * HOUR));
        continue;
      }
      const entryRing = bird.ring;
      entries.push({ ring: entryRing, loft_id: loft.loftId });
      // Lost the ring after being entered: the timer will read a ring that is not in entries.
      const identifiable = rng.chance(0.15) ? loseRing(bird).reported : true;
      entered.push({ bird, entryRing, identifiable });

      if (rng.chance(0.3)) visit(bird, releaseAtMs - rng.int(1 * HOUR, 3 * HOUR)); // before basketing
      if (rng.chance(0.1)) continue; // lost: never comes home

      const speed = rng.int(900, 1600); // m/min
      const arrivalMs = releaseAtMs + (distanceM / speed) * MINUTE;
      visit(bird, arrivalMs);
      const reentries = rng.int(0, 2);
      for (let i = 0; i < reentries; i++) visit(bird, arrivalMs + rng.int(1 * MINUTE, 2 * HOUR));
    }

    // A cheater keeps the power on this race so the tampering is the only clock change.
    const cheating = rng.chance(opts.cheatRate ?? 0);
    const power = cheating ? [] : planPowerCuts(rng, releaseAtMs);
    const clock = new ClockTimeline(loft.clockErrorMs);
    for (const p of power) clock.change(p.backMs, p.backMs - p.resetClockMs);

    const checks = power.map((p) => p.checkMs);
    if (rng.chance(0.5)) checks.push(releaseAtMs - rng.int(30, 120) * MINUTE); // at basketing
    if (cheating) {
      // After the judge has gone and before the birds are back: set the clock back.
      const atMs = releaseAtMs - rng.int(1, 25) * MINUTE;
      clock.change(atMs, clock.errorAt(atMs) + rng.int(5, 30) * MINUTE);
      cheaters.push(loft.timerId);
    }
    // A cheater always meets a judge after the race, so the tampering leaves evidence.
    if (cheating || rng.chance(0.5)) checks.push(releaseAtMs + 12 * HOUR); // after the race

    // While the power is off the timer records nothing and cannot be checked.
    const powered = (atMs: number) => !power.some((p) => atMs >= p.cutMs && atMs < p.backMs);
    const recorded = log.filter((v) => powered(v.atMs));

    // Ground truth: the first recorded entry after release, in true time,
    // reported under the entry ring. A bird whose new ring was never reported
    // cannot be identified, so a correct system leaves it out.
    for (const { bird, entryRing, identifiable } of entered) {
      if (!identifiable) continue;
      const firstMs = Math.min(
        ...recorded.filter((v) => v.bird === bird && v.atMs > releaseAtMs).map((v) => v.atMs),
      );
      if (Number.isFinite(firstMs)) {
        expected.push({ ring: entryRing, speed_m_per_min: speedMPerMin(distanceM, firstMs - releaseAtMs) });
      }
    }
    // Some birds lose a ring after the race; it only matters for later races.
    for (const bird of loft.birds) if (rng.chance(0.05)) loseRing(bird);

    timerEvents.push(
      ...timerLog(loft.timerId, recorded, power.map((p) => p.backMs), checks.filter(powered), clock, opts),
    );
    loft.clockErrorMs = clock.errorAt(Infinity);
  }

  expected.sort((a, b) => b.speed_m_per_min - a.speed_m_per_min || a.ring.localeCompare(b.ring));
  const race: RaceEvent = {
    type: 'race',
    race_id: opts.raceId,
    release_at: formatIso(releaseAtMs),
    entries,
    distances_m: distances,
  };
  return { raceId: opts.raceId, events: [race, ...timerEvents, ...ringEvents], expected, cheaters };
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

/**
 * A timer clock's error (true time − clock) over true time. It changes only
 * when the power comes back (reset) or someone sets the clock by hand.
 */
class ClockTimeline {
  private readonly changes: Array<{ atMs: number; errorMs: number }> = [];

  constructor(private readonly initialErrorMs: number) {}

  change(atMs: number, errorMs: number): void {
    this.changes.push({ atMs, errorMs });
    this.changes.sort((a, b) => a.atMs - b.atMs);
  }

  errorAt(atMs: number): number {
    return this.changes.filter((c) => c.atMs <= atMs).at(-1)?.errorMs ?? this.initialErrorMs;
  }

  clockAt(atMs: number): string {
    return formatIso(atMs - this.errorAt(atMs));
  }
}

/** Turns one timer's true-time history into protocol events, as its own clock records them. */
function timerLog(
  timerId: string,
  recorded: Array<{ ring: string; atMs: number }>,
  powerOnsMs: number[],
  checksMs: number[],
  clock: ClockTimeline,
  opts: RaceOptions,
): TimerEvent[] {
  type Pending = { atMs: number; order: number; make: (seq: number, clock: string) => TimerEvent };
  const pending: Pending[] = [
    ...recorded.map((v): Pending => ({
      atMs: v.atMs,
      order: 1,
      make: (seq, c) => ({ type: 'arrival', timer_id: timerId, seq, race_id: opts.raceId, ring: v.ring, clock: c }),
    })),
    ...powerOnsMs.map((atMs): Pending => ({
      atMs,
      order: 0, // power_on precedes anything recorded at the same instant
      make: (seq, c) => ({ type: 'power_on', timer_id: timerId, seq, clock: c }),
    })),
    ...checksMs.map((atMs): Pending => ({
      atMs,
      order: 1,
      make: (seq, c) => ({ type: 'clock_check', timer_id: timerId, seq, clock: c, true_time: formatIso(atMs) }),
    })),
  ];

  return pending
    .sort((a, b) => a.atMs - b.atMs || a.order - b.order)
    .map((p, i) => p.make(opts.seqBase + i, clock.clockAt(p.atMs)));
}

function roundToSecond(ms: number): number {
  return Math.round(ms / SECOND) * SECOND;
}
