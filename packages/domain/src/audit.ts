import type { ArrivalEvent, ClockCheckEvent, PigeonEvent, PowerOnEvent, RaceEvent, RingReplacedEvent } from './events.js';
import { buildRingResolver } from './rings.js';
import { parseIso } from './time.js';

/**
 * Clock audit: "whose loft cheats with time".
 *
 * The protocol fixes three physical invariants of an honest timer:
 *   1. before the first power cut its clock is right: every clock_check there
 *      shows true_time = clock;
 *   2. its clock runs at the right rate, so within one period (between two
 *      power_on) every clock_check shows the same offset;
 *   3. for the same reason, within a period the clock never goes backwards
 *      in seq order.
 * Only someone setting the clock by hand breaks them. Setting it back makes
 * birds look faster, so a broken invariant is evidence of cheating.
 *
 * The audit never changes results: those follow the protocol. It tells the
 * judge which timers not to trust.
 */

export type FindingType =
  | 'clock_wrong_before_power_cut'
  | 'checks_disagree'
  | 'clock_went_backwards'
  | 'unchecked_after_power_cut';

export interface Finding {
  type: FindingType;
  /** tampering: a broken invariant; info: not evidence, but results are withheld */
  severity: 'tampering' | 'info';
  seq: number;
  message: string;
}

export type TimerStatus = 'suspicious' | 'unverified' | 'ok';

export interface TimerAudit {
  timer_id: string;
  status: TimerStatus;
  /** Lofts whose entered birds this timer recorded, most frequent first. */
  lofts: string[];
  power_cuts: number;
  clock_checks: number;
  arrivals: number;
  findings: Finding[];
}

export interface AuditConfig {
  /** Slack for a judge reading the clock by eye. */
  toleranceMs: number;
}

export const DEFAULT_AUDIT_CONFIG: AuditConfig = { toleranceMs: 1000 };

type TimerLogEvent = ArrivalEvent | PowerOnEvent | ClockCheckEvent;

/** Audits every timer that appears in the events, suspicious first. */
export function auditTimers(events: Iterable<PigeonEvent>, config: AuditConfig = DEFAULT_AUDIT_CONFIG): TimerAudit[] {
  const all = [...events];
  const byTimer = new Map<string, TimerLogEvent[]>();
  for (const e of all) {
    if (e.type === 'arrival' || e.type === 'power_on' || e.type === 'clock_check') {
      byTimer.set(e.timer_id, [...(byTimer.get(e.timer_id) ?? []), e]);
    }
  }
  const lofts = inferLofts(all);
  const rank: Record<TimerStatus, number> = { suspicious: 0, unverified: 1, ok: 2 };
  return [...byTimer]
    .map(([timerId, log]) => auditTimer(timerId, log, lofts.get(timerId) ?? [], config))
    .sort((a, b) => rank[a.status] - rank[b.status] || a.timer_id.localeCompare(b.timer_id));
}

export function auditTimer(
  timerId: string,
  log: TimerLogEvent[],
  lofts: string[],
  config: AuditConfig = DEFAULT_AUDIT_CONFIG,
): TimerAudit {
  const tol = config.toleranceMs;
  const findings: Finding[] = [];
  const sorted = [...log].sort((a, b) => a.seq - b.seq);

  let period = 0;
  let periodStartSeq = 0;
  let periodOffset: number | null = 0; // period 0 is right by definition
  let periodArrivals = 0;
  let lastClock: { ms: number; seq: number } | null = null;
  let powerCuts = 0;
  let checks = 0;
  let arrivals = 0;

  const closePeriod = () => {
    if (period > 0 && periodOffset === null) {
      findings.push({
        type: 'unchecked_after_power_cut',
        severity: 'info',
        seq: periodStartSeq,
        message: `no clock_check since power_on #${periodStartSeq}; ${periodArrivals} arrival(s) cannot be timed`,
      });
    }
  };

  for (const e of sorted) {
    const clockMs = parseIso(e.clock);

    if (e.type === 'power_on') {
      closePeriod();
      period++;
      powerCuts++;
      periodStartSeq = e.seq;
      periodOffset = null;
      periodArrivals = 0;
      lastClock = { ms: clockMs, seq: e.seq };
      continue;
    }

    if (lastClock && clockMs < lastClock.ms - tol) {
      findings.push({
        type: 'clock_went_backwards',
        severity: 'tampering',
        seq: e.seq,
        message: `clock went back ${formatDuration(lastClock.ms - clockMs)} after #${lastClock.seq} without a power_on`,
      });
    }
    lastClock = { ms: clockMs, seq: e.seq };

    if (e.type === 'arrival') {
      arrivals++;
      periodArrivals++;
      continue;
    }

    checks++;
    const offset = parseIso(e.true_time) - clockMs;
    if (period === 0) {
      if (Math.abs(offset) > tol) {
        findings.push({
          type: 'clock_wrong_before_power_cut',
          severity: 'tampering',
          seq: e.seq,
          message: `clock ${describeOffset(offset)} with no power cut before it`,
        });
      }
    } else if (periodOffset === null) {
      periodOffset = offset;
    } else if (Math.abs(offset - periodOffset) > tol) {
      findings.push({
        type: 'checks_disagree',
        severity: 'tampering',
        seq: e.seq,
        message: `clock moved ${formatDuration(Math.abs(offset - periodOffset))} ${
          offset > periodOffset ? 'back' : 'forward'
        } since the previous check, with no power cut between`,
      });
    }
  }
  closePeriod();

  const status: TimerStatus = findings.some((f) => f.severity === 'tampering')
    ? 'suspicious'
    : findings.length > 0
      ? 'unverified'
      : 'ok';

  return { timer_id: timerId, status, lofts, power_cuts: powerCuts, clock_checks: checks, arrivals, findings };
}

/**
 * The protocol does not say which timer is in which loft. A timer that
 * records entered birds of a loft is in that loft: count them per timer.
 */
function inferLofts(events: PigeonEvent[]): Map<string, string[]> {
  const races = new Map<string, RaceEvent>();
  const replacements: RingReplacedEvent[] = [];
  for (const e of events) {
    if (e.type === 'race') races.set(e.race_id, e);
    if (e.type === 'ring_replaced') replacements.push(e);
  }
  const resolvers = new Map(
    [...races].map(([id, race]) => [id, buildRingResolver(race.entries.map((x) => x.ring), replacements)]),
  );

  const counts = new Map<string, Map<string, number>>();
  for (const e of events) {
    if (e.type !== 'arrival') continue;
    const race = races.get(e.race_id);
    const ring = resolvers.get(e.race_id)?.entryRingFor(e.ring);
    const loft = ring ? race!.entries.find((x) => x.ring === ring)?.loft_id : undefined;
    if (!loft) continue;
    const perLoft = counts.get(e.timer_id) ?? new Map<string, number>();
    perLoft.set(loft, (perLoft.get(loft) ?? 0) + 1);
    counts.set(e.timer_id, perLoft);
  }
  return new Map(
    [...counts].map(([timer, perLoft]) => [
      timer,
      [...perLoft].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([loft]) => loft),
    ]),
  );
}

function describeOffset(offsetMs: number): string {
  // offset = true − clock: positive means the clock is behind (birds look faster)
  return offsetMs > 0 ? `${formatDuration(offsetMs)} behind true time` : `${formatDuration(-offsetMs)} ahead of true time`;
}

function formatDuration(ms: number): string {
  const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return [h ? `${h}h` : '', m ? `${m}m` : '', sec || (!h && !m) ? `${sec}s` : ''].filter(Boolean).join(' ');
}
