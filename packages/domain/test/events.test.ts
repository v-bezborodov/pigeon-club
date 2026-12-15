import { describe, expect, it } from 'vitest';
import { canonicalJson, dedupKey, parseEvent } from '../src/index.js';

const race = {
  type: 'race',
  race_id: 'R1',
  release_at: '2026-06-01T07:00:00Z',
  entries: [{ ring: 'UA-26-0001', loft_id: 'loft-1' }],
  distances_m: { 'loft-1': 100_000 },
};

describe('parseEvent', () => {
  it('accepts every protocol event type', () => {
    const events = [
      race,
      { type: 'arrival', timer_id: 'T1', seq: 1, race_id: 'R1', ring: 'UA-26-0001', clock: '2026-06-01T08:00:00Z' },
      { type: 'power_on', timer_id: 'T1', seq: 2, clock: '2000-01-01T00:00:00Z' },
      { type: 'clock_check', timer_id: 'T1', seq: 3, clock: '2000-01-01T01:00:00Z', true_time: '2026-06-01T09:00:00Z' },
      { type: 'ring_replaced', old_ring: 'UA-26-0001', new_ring: 'UA-26-0099' },
    ];
    for (const e of events) expect(parseEvent(e).ok, JSON.stringify(e)).toBe(true);
  });

  it('normalises numeric ids to strings', () => {
    const r = parseEvent({ type: 'power_on', timer_id: 7, seq: 1, clock: '2026-06-01T08:00:00Z' });
    expect(r.ok && r.event.type === 'power_on' && r.event.timer_id).toBe('7');
  });

  it.each([
    ['unknown type', { type: 'landing' }],
    ['missing field', { type: 'power_on', timer_id: 'T1', clock: '2026-06-01T08:00:00Z' }],
    ['non-UTC time', { type: 'power_on', timer_id: 'T1', seq: 1, clock: '2026-06-01T08:00:00+02:00' }],
    ['negative seq', { type: 'power_on', timer_id: 'T1', seq: -1, clock: '2026-06-01T08:00:00Z' }],
    ['entry loft without distance', { ...race, entries: [{ ring: 'X', loft_id: 'nowhere' }] }],
    ['duplicate ring in entries', { ...race, entries: [race.entries[0], race.entries[0]] }],
    ['ring replaced by itself', { type: 'ring_replaced', old_ring: 'A', new_ring: 'A' }],
    ['not an object', 'hello'],
  ])('rejects %s', (_name, input) => {
    expect(parseEvent(input).ok).toBe(false);
  });
});

describe('dedupKey', () => {
  it('keys timer events by timer_id and seq, regardless of type', () => {
    expect(dedupKey({ type: 'power_on', timer_id: 'T1', seq: 5, clock: '2026-06-01T08:00:00Z' })).toBe('timer:T1:5');
  });

  it('keys ring replacements by the ring pair', () => {
    expect(dedupKey({ type: 'ring_replaced', old_ring: 'A', new_ring: 'B' })).toBe('ring:A>B');
  });
});

describe('canonicalJson', () => {
  it('ignores key order', () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe(canonicalJson({ a: { c: 3, d: 2 }, b: 1 }));
  });
});
