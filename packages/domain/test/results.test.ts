import { describe, expect, it } from 'vitest';
import {
  computeResults,
  speedMPerMin,
  type ArrivalEvent,
  type RaceEvent,
  type RaceInput,
} from '../src/index.js';

const race: RaceEvent = {
  type: 'race',
  race_id: 'R1',
  release_at: '2026-06-01T07:00:00Z',
  entries: [
    { ring: 'A', loft_id: 'L1' },
    { ring: 'B', loft_id: 'L2' },
  ],
  distances_m: { L1: 100_000, L2: 60_000 },
};

let seq = 0;
function arrival(ring: string, clock: string, timer_id = 'T1'): ArrivalEvent {
  return { type: 'arrival', timer_id, seq: ++seq, race_id: 'R1', ring, clock };
}

function input(arrivals: ArrivalEvent[]): RaceInput {
  return { race, arrivals, timerEvents: [], ringReplacements: [] };
}

describe('computeResults', () => {
  it('ranks entered birds fastest first', () => {
    const results = computeResults(
      input([arrival('A', '2026-06-01T08:40:00Z'), arrival('B', '2026-06-01T07:50:00Z')]),
    );
    expect(results).toEqual([
      { ring: 'B', speed_m_per_min: 1200 }, // 60 km in 50 min
      { ring: 'A', speed_m_per_min: 1000 }, // 100 km in 100 min
    ]);
  });

  it('breaks speed ties by ring so the order is deterministic', () => {
    const results = computeResults(
      input([arrival('B', '2026-06-01T08:00:00Z'), arrival('A', '2026-06-01T08:40:00Z')]),
    );
    expect(results.map((r) => r.ring)).toEqual(['A', 'B']);
  });

  it('uses the first arrival after release, ignoring entries before it and re-entries after', () => {
    const results = computeResults(
      input([
        arrival('A', '2026-06-01T06:00:00Z'), // at home before release
        arrival('A', '2026-06-01T09:00:00Z'), // re-entry
        arrival('A', '2026-06-01T08:40:00Z'), // the flight (delivered out of order)
      ]),
    );
    expect(results).toEqual([{ ring: 'A', speed_m_per_min: 1000 }]);
  });

  it('rejects an arrival exactly at release and one faster than the plausible maximum', () => {
    // 100 km at 3000 m/min needs at least 33m20s
    const results = computeResults(
      input([arrival('A', '2026-06-01T07:00:00Z'), arrival('A', '2026-06-01T07:20:00Z')]),
    );
    expect(results).toEqual([]);
  });

  it('accepts an arrival exactly at the plausible maximum speed', () => {
    const results = computeResults(input([arrival('A', '2026-06-01T07:33:20Z')]));
    expect(results).toEqual([{ ring: 'A', speed_m_per_min: 3000 }]);
  });

  it('ignores birds that were not entered and arrivals of other races', () => {
    const other = { ...arrival('A', '2026-06-01T08:40:00Z'), race_id: 'R2' };
    expect(computeResults(input([arrival('Z', '2026-06-01T08:00:00Z'), other]))).toEqual([]);
  });

  it('omits entered birds that never arrived', () => {
    expect(computeResults(input([arrival('B', '2026-06-01T08:00:00Z')]))).toEqual([
      { ring: 'B', speed_m_per_min: 1000 },
    ]);
  });
});

describe('speedMPerMin', () => {
  it('rounds half-up to two decimals', () => {
    // 1000 m in 7 min = 142.857… → 142.86
    expect(speedMPerMin(1000, 7 * 60_000)).toBe(142.86);
    // 1234.565 m/min exactly → 1234.57 (a float would give 1234.56)
    expect(speedMPerMin(1234.565, 60_000)).toBe(1234.57);
  });
});
