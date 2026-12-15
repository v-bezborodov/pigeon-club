import { describe, expect, it } from 'vitest';
import {
  buildRingResolver,
  computeResults,
  type ArrivalEvent,
  type RaceEvent,
  type RingReplacedEvent,
} from '../src/index.js';

const replaced = (old_ring: string, new_ring: string): RingReplacedEvent => ({
  type: 'ring_replaced',
  old_ring,
  new_ring,
});

describe('buildRingResolver', () => {
  it('matches a ring that is itself in entries', () => {
    expect(buildRingResolver(['A'], []).entryRingFor('A')).toBe('A');
  });

  it('maps a new ring back to the entered one', () => {
    expect(buildRingResolver(['A'], [replaced('A', 'B')]).entryRingFor('B')).toBe('A');
  });

  it('follows chains in any order of delivery', () => {
    const resolver = buildRingResolver(['A'], [replaced('C', 'D'), replaced('A', 'B'), replaced('B', 'C')]);
    expect(resolver.entryRingFor('D')).toBe('A');
  });

  it('maps an old ring to the entered new one (bird entered after a replacement)', () => {
    expect(buildRingResolver(['B'], [replaced('A', 'B')]).entryRingFor('A')).toBe('B');
  });

  it('leaves an unreported new ring unmatched', () => {
    expect(buildRingResolver(['A'], []).entryRingFor('B')).toBeNull();
  });

  it('leaves a ring unmatched when it links to two entries, but keeps direct matches', () => {
    // A→C and B→C: contradictory, C could be either bird
    const resolver = buildRingResolver(['A', 'B'], [replaced('A', 'C'), replaced('B', 'C')]);
    expect(resolver.entryRingFor('C')).toBeNull();
    expect(resolver.entryRingFor('A')).toBe('A');
  });

  it('does not link rings of unrelated birds', () => {
    expect(buildRingResolver(['A', 'X'], [replaced('A', 'B')]).entryRingFor('X')).toBe('X');
  });
});

describe('computeResults with replaced rings', () => {
  const race: RaceEvent = {
    type: 'race',
    race_id: 'R1',
    release_at: '2026-06-01T07:00:00Z',
    entries: [
      { ring: 'A', loft_id: 'L1' },
      { ring: 'X', loft_id: 'L1' },
    ],
    distances_m: { L1: 100_000 },
  };
  let seq = 0;
  const arrival = (ring: string, clock: string): ArrivalEvent => ({
    type: 'arrival',
    timer_id: 'T1',
    seq: ++seq,
    race_id: 'R1',
    ring,
    clock,
  });
  const arrivals = [arrival('B', '2026-06-01T08:40:00Z'), arrival('X', '2026-06-01T09:00:00Z')];

  it('reports the bird under its entry ring', () => {
    const results = computeResults({ race, arrivals, timerEvents: [], ringReplacements: [replaced('A', 'B')] });
    expect(results).toEqual([
      { ring: 'A', speed_m_per_min: 1000 },
      { ring: 'X', speed_m_per_min: 833.33 },
    ]);
  });

  it('leaves the bird out until the replacement is reported, then includes it', () => {
    const before = computeResults({ race, arrivals, timerEvents: [], ringReplacements: [] });
    expect(before.map((r) => r.ring)).toEqual(['X']);
    const after = computeResults({ race, arrivals, timerEvents: [], ringReplacements: [replaced('A', 'B')] });
    expect(after.map((r) => r.ring)).toEqual(['A', 'X']);
  });

  it('takes the earliest arrival across the old and the new ring', () => {
    const results = computeResults({
      race,
      arrivals: [arrival('B', '2026-06-01T09:00:00Z'), arrival('A', '2026-06-01T08:40:00Z')],
      timerEvents: [],
      ringReplacements: [replaced('A', 'B')],
    });
    expect(results).toEqual([{ ring: 'A', speed_m_per_min: 1000 }]);
  });
});
