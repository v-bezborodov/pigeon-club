import type { ArrivalEvent, ClockCheckEvent, PowerOnEvent } from './events.js';
import { parseIso } from './time.js';

/**
 * Timer clock correction.
 *
 * A timer clock runs at the right rate. Until the first power cut it shows the
 * right time. A power cut resets it to an arbitrary value; the timer then sends
 * power_on. Later a judge compares it with the true time and the timer sends
 * clock_check { clock, true_time }.
 *
 * So each timer's history splits into periods by power_on, ordered by seq
 * (never by clock: the clock is what is wrong). Within one period the error
 * is constant:
 *
 *   period 0 (before the first power_on)  offset = 0
 *   period k (after the k-th power_on)    offset = true_time − clock of the
 *                                         first clock_check in that period
 *
 * An arrival recorded after power_on but before the check is corrected by the
 * later check of the same period. A period with no check yet has an unknown
 * offset: its arrivals cannot be placed in time.
 */
export interface ClockCorrector {
  /** True time of the arrival in epoch ms, or null if its period has no clock_check yet. */
  trueTimeMs(arrival: ArrivalEvent): number | null;
}

interface Period {
  /** seq of the power_on that opened the period; -Infinity for period 0. */
  startSeq: number;
  /** Offset in ms, or null when the period has not been checked. */
  offsetMs: number | null;
}

export function buildClockCorrector(timerEvents: Array<PowerOnEvent | ClockCheckEvent>): ClockCorrector {
  const periodsByTimer = new Map<string, Period[]>();

  const byTimer = new Map<string, Array<PowerOnEvent | ClockCheckEvent>>();
  for (const event of timerEvents) {
    const list = byTimer.get(event.timer_id) ?? [];
    list.push(event);
    byTimer.set(event.timer_id, list);
  }

  for (const [timerId, events] of byTimer) {
    events.sort((a, b) => a.seq - b.seq);
    const periods: Period[] = [{ startSeq: -Infinity, offsetMs: 0 }];
    for (const event of events) {
      const current = periods[periods.length - 1]!;
      if (event.type === 'power_on') {
        periods.push({ startSeq: event.seq, offsetMs: null });
      } else if (current.startSeq !== -Infinity && current.offsetMs === null) {
        // First check of a post-power-cut period wins. Checks in period 0 are
        // ignored: the clock is correct there by definition.
        current.offsetMs = parseIso(event.true_time) - parseIso(event.clock);
      }
    }
    periodsByTimer.set(timerId, periods);
  }

  return {
    trueTimeMs(arrival) {
      const periods = periodsByTimer.get(arrival.timer_id);
      const clockMs = parseIso(arrival.clock);
      if (!periods) return clockMs; // timer never lost power
      const period = findPeriod(periods, arrival.seq);
      return period.offsetMs === null ? null : clockMs + period.offsetMs;
    },
  };
}

/** Last period whose opening power_on has a lower seq than the event. */
function findPeriod(periods: Period[], seq: number): Period {
  let lo = 0;
  let hi = periods.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (periods[mid]!.startSeq < seq) lo = mid;
    else hi = mid - 1;
  }
  return periods[lo]!;
}
