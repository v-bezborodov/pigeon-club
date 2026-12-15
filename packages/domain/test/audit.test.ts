import { describe, expect, it } from 'vitest';
import {
  auditTimer,
  auditTimers,
  type ArrivalEvent,
  type ClockCheckEvent,
  type PigeonEvent,
  type PowerOnEvent,
} from '../src/index.js';

const arrival = (seq: number, clock: string, ring = 'A', race_id = 'R1'): ArrivalEvent => ({
  type: 'arrival',
  timer_id: 'T1',
  seq,
  race_id,
  ring,
  clock,
});
const powerOn = (seq: number, clock: string): PowerOnEvent => ({ type: 'power_on', timer_id: 'T1', seq, clock });
const check = (seq: number, clock: string, true_time: string): ClockCheckEvent => ({
  type: 'clock_check',
  timer_id: 'T1',
  seq,
  clock,
  true_time,
});

const audit = (log: Array<ArrivalEvent | PowerOnEvent | ClockCheckEvent>) => auditTimer('T1', log, []);
const types = (log: Parameters<typeof audit>[0]) => audit(log).findings.map((f) => f.type);

describe('auditTimer', () => {
  it('passes an honest timer through a power cut and checks', () => {
    const result = audit([
      check(1, '2026-06-01T06:00:00Z', '2026-06-01T06:00:00Z'),
      arrival(2, '2026-06-01T08:00:00Z'),
      powerOn(3, '2000-01-01T00:00:00Z'),
      arrival(4, '2000-01-01T00:10:00Z'),
      check(5, '2000-01-01T01:00:00Z', '2026-06-01T10:00:00Z'),
      check(6, '2000-01-01T03:00:00Z', '2026-06-01T12:00:00Z'), // same offset
    ]);
    expect(result).toMatchObject({ status: 'ok', power_cuts: 1, clock_checks: 3, arrivals: 2, findings: [] });
  });

  it('flags a clock that is wrong before any power cut', () => {
    const result = audit([check(1, '2026-06-01T06:40:00Z', '2026-06-01T07:00:00Z')]);
    expect(result.status).toBe('suspicious');
    expect(result.findings[0]).toMatchObject({ type: 'clock_wrong_before_power_cut', seq: 1 });
    expect(result.findings[0]!.message).toContain('20m behind');
  });

  it('flags checks in one period that disagree', () => {
    expect(
      types([
        powerOn(1, '2000-01-01T00:00:00Z'),
        check(2, '2000-01-01T01:00:00Z', '2026-06-01T09:00:00Z'),
        check(3, '2000-01-01T02:00:00Z', '2026-06-01T10:15:00Z'), // 15 min more offset
      ]),
    ).toEqual(['checks_disagree']);
  });

  it('flags a clock going backwards without a power cut', () => {
    expect(types([arrival(1, '2026-06-01T08:00:00Z'), arrival(2, '2026-06-01T07:50:00Z')])).toEqual([
      'clock_went_backwards',
    ]);
  });

  it('does not flag the reset after a power cut as going backwards', () => {
    expect(types([arrival(1, '2026-06-01T08:00:00Z'), powerOn(2, '2000-01-01T00:00:00Z')])).toEqual([
      'unchecked_after_power_cut',
    ]);
  });

  it('marks a timer with an unchecked power cut as unverified, not suspicious', () => {
    const result = audit([powerOn(1, '2000-01-01T00:00:00Z'), arrival(2, '2000-01-01T00:10:00Z')]);
    expect(result.status).toBe('unverified');
    expect(result.findings[0]!.message).toContain('1 arrival(s)');
  });

  it('tolerates a judge reading the clock a second off', () => {
    expect(types([check(1, '2026-06-01T06:59:59Z', '2026-06-01T07:00:00Z')])).toEqual([]);
  });

  it('uses seq order, not delivery order', () => {
    const log = [arrival(2, '2026-06-01T07:50:00Z'), arrival(1, '2026-06-01T08:00:00Z')];
    expect(types(log)).toEqual(['clock_went_backwards']);
    expect(types([...log].reverse())).toEqual(['clock_went_backwards']);
  });
});

describe('auditTimers', () => {
  it('infers the loft from entered birds the timer recorded and lists suspicious timers first', () => {
    const events: PigeonEvent[] = [
      {
        type: 'race',
        race_id: 'R1',
        release_at: '2026-06-01T07:00:00Z',
        entries: [{ ring: 'A', loft_id: 'loft-7' }],
        distances_m: { 'loft-7': 100_000 },
      },
      { type: 'ring_replaced', old_ring: 'A', new_ring: 'B' },
      arrival(1, '2026-06-01T08:40:00Z', 'B'),
      { type: 'clock_check', timer_id: 'T0', seq: 1, clock: '2026-06-01T07:00:00Z', true_time: '2026-06-01T07:00:00Z' },
      { type: 'clock_check', timer_id: 'T2', seq: 1, clock: '2026-06-01T06:00:00Z', true_time: '2026-06-01T07:00:00Z' },
    ];
    const result = auditTimers(events);
    expect(result.map((t) => [t.timer_id, t.status])).toEqual([
      ['T2', 'suspicious'],
      ['T0', 'ok'],
      ['T1', 'ok'],
    ]);
    expect(result.find((t) => t.timer_id === 'T1')!.lofts).toEqual(['loft-7']);
  });
});
