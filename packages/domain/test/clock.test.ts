import { describe, expect, it } from 'vitest';
import {
  buildClockCorrector,
  computeResults,
  type ArrivalEvent,
  type ClockCheckEvent,
  type PowerOnEvent,
  type RaceEvent,
} from '../src/index.js';

const iso = (s: string) => Date.parse(s);

const arrival = (seq: number, clock: string, ring = 'A', timer_id = 'T1'): ArrivalEvent => ({
  type: 'arrival',
  timer_id,
  seq,
  race_id: 'R1',
  ring,
  clock,
});
const powerOn = (seq: number, clock: string, timer_id = 'T1'): PowerOnEvent => ({
  type: 'power_on',
  timer_id,
  seq,
  clock,
});
const check = (seq: number, clock: string, true_time: string, timer_id = 'T1'): ClockCheckEvent => ({
  type: 'clock_check',
  timer_id,
  seq,
  clock,
  true_time,
});

describe('buildClockCorrector', () => {
  it('trusts the clock of a timer that never lost power', () => {
    const c = buildClockCorrector([]);
    expect(c.trueTimeMs(arrival(1, '2026-06-01T08:10:00Z'))).toBe(iso('2026-06-01T08:10:00Z'));
  });

  it('keeps arrivals before the first power cut as recorded', () => {
    const c = buildClockCorrector([
      powerOn(11, '2000-01-01T00:00:00Z'),
      check(13, '2000-01-01T01:00:00Z', '2026-06-01T09:00:00Z'),
    ]);
    expect(c.trueTimeMs(arrival(10, '2026-06-01T08:10:00Z'))).toBe(iso('2026-06-01T08:10:00Z'));
  });

  it('corrects an arrival recorded after power_on but before the check (the worked example)', () => {
    // power back at true 08:00, clock reset to 2000-01-01T00:00; judge at true 09:00 sees 01:00
    const c = buildClockCorrector([
      powerOn(11, '2000-01-01T00:00:00Z'),
      check(13, '2000-01-01T01:00:00Z', '2026-06-01T09:00:00Z'),
    ]);
    expect(c.trueTimeMs(arrival(12, '2000-01-01T00:20:00Z'))).toBe(iso('2026-06-01T08:20:00Z'));
  });

  it('corrects arrivals after the check with the same offset', () => {
    const c = buildClockCorrector([
      powerOn(11, '2000-01-01T00:00:00Z'),
      check(12, '2000-01-01T01:00:00Z', '2026-06-01T09:00:00Z'),
    ]);
    expect(c.trueTimeMs(arrival(13, '2000-01-01T01:30:00Z'))).toBe(iso('2026-06-01T09:30:00Z'));
  });

  it('uses a separate offset for each power cut', () => {
    const c = buildClockCorrector([
      powerOn(2, '2000-01-01T00:00:00Z'),
      check(3, '2000-01-01T01:00:00Z', '2026-06-01T09:00:00Z'), // offset: period 1
      powerOn(5, '1999-12-31T00:00:00Z'),
      check(7, '1999-12-31T00:30:00Z', '2026-06-01T12:00:00Z'), // offset: period 2
    ]);
    expect(c.trueTimeMs(arrival(4, '2000-01-01T02:00:00Z'))).toBe(iso('2026-06-01T10:00:00Z'));
    expect(c.trueTimeMs(arrival(6, '1999-12-31T00:10:00Z'))).toBe(iso('2026-06-01T11:40:00Z'));
  });

  it('returns null for a period whose clock_check has not arrived', () => {
    const c = buildClockCorrector([powerOn(11, '2000-01-01T00:00:00Z')]);
    expect(c.trueTimeMs(arrival(12, '2000-01-01T00:20:00Z'))).toBeNull();
  });

  it('does not let a check from a later period correct an earlier one', () => {
    const c = buildClockCorrector([
      powerOn(2, '2000-01-01T00:00:00Z'),
      powerOn(5, '2000-01-01T00:00:00Z'),
      check(6, '2000-01-01T01:00:00Z', '2026-06-01T09:00:00Z'),
    ]);
    expect(c.trueTimeMs(arrival(3, '2000-01-01T00:20:00Z'))).toBeNull();
  });

  it('ignores a clock_check before the first power cut', () => {
    const c = buildClockCorrector([check(1, '2026-06-01T07:00:00Z', '2026-06-01T07:05:00Z')]);
    expect(c.trueTimeMs(arrival(2, '2026-06-01T08:00:00Z'))).toBe(iso('2026-06-01T08:00:00Z'));
  });

  it('uses the first check of a period when two disagree', () => {
    const c = buildClockCorrector([
      powerOn(1, '2000-01-01T00:00:00Z'),
      check(3, '2000-01-01T01:00:00Z', '2026-06-01T09:00:00Z'),
      check(2, '2000-01-01T00:30:00Z', '2026-06-01T08:30:00Z'),
      check(4, '2000-01-01T02:00:00Z', '2026-06-01T11:00:00Z'), // disagrees
    ]);
    expect(c.trueTimeMs(arrival(5, '2000-01-01T02:30:00Z'))).toBe(iso('2026-06-01T10:30:00Z'));
  });

  it('keeps timers independent', () => {
    const c = buildClockCorrector([powerOn(1, '2000-01-01T00:00:00Z', 'T2')]);
    expect(c.trueTimeMs(arrival(2, '2026-06-01T08:00:00Z', 'A', 'T1'))).toBe(iso('2026-06-01T08:00:00Z'));
  });
});

describe('computeResults with power cuts', () => {
  const race: RaceEvent = {
    type: 'race',
    race_id: 'R1',
    release_at: '2026-06-01T07:00:00Z',
    entries: [
      { ring: 'A', loft_id: 'L1' },
      { ring: 'B', loft_id: 'L1' },
    ],
    distances_m: { L1: 100_000 },
  };
  // Power back at true 07:30 with clock 2000-01-01T00:00; offset = 26y + 7h30m.
  const cut = [powerOn(10, '2000-01-01T00:00:00Z'), check(20, '2000-01-01T01:00:00Z', '2026-06-01T08:30:00Z')];

  it('rescues an arrival whose raw clock reads before the release', () => {
    const results = computeResults({
      race,
      arrivals: [arrival(11, '2000-01-01T01:10:00Z')], // true 08:40 → 100 min
      timerEvents: cut,
      ringReplacements: [],
    });
    expect(results).toEqual([{ ring: 'A', speed_m_per_min: 1000 }]);
  });

  it('withholds a bird while an earlier arrival of it has an unknown time', () => {
    const input = {
      race,
      // A arrived only in the unchecked period; B arrived before the power cut
      arrivals: [arrival(11, '2000-01-01T01:10:00Z'), arrival(5, '2026-06-01T08:00:00Z', 'B')],
      timerEvents: [powerOn(10, '2000-01-01T00:00:00Z')],
      ringReplacements: [],
    };
    expect(computeResults(input).map((r) => r.ring)).toEqual(['B']);
  });

  it('does not withhold a bird for an unknown-time re-entry after its known arrival', () => {
    const results = computeResults({
      race,
      arrivals: [arrival(5, '2026-06-01T08:40:00Z'), arrival(11, '2000-01-01T00:10:00Z')],
      timerEvents: [powerOn(10, '2000-01-01T00:00:00Z')],
      ringReplacements: [],
    });
    expect(results).toEqual([{ ring: 'A', speed_m_per_min: 1000 }]);
  });

  it('withholds a bird with an unknown-time arrival on another timer', () => {
    const results = computeResults({
      race,
      arrivals: [arrival(5, '2026-06-01T08:40:00Z'), arrival(11, '2000-01-01T00:10:00Z', 'A', 'T2')],
      timerEvents: [powerOn(10, '2000-01-01T00:00:00Z', 'T2')],
      ringReplacements: [],
    });
    expect(results).toEqual([]);
  });

  it('gives the same answer whatever order events arrive in', () => {
    const arrivals = [arrival(11, '2000-01-01T01:10:00Z'), arrival(5, '2026-06-01T06:00:00Z')];
    const a = computeResults({ race, arrivals, timerEvents: cut, ringReplacements: [] });
    const b = computeResults({
      race,
      arrivals: [...arrivals].reverse(),
      timerEvents: [...cut].reverse(),
      ringReplacements: [],
    });
    expect(a).toEqual(b);
  });
});
