import { auditTimers } from '@pigeon/domain';
import { describe, expect, it } from 'vitest';
import { DAY, generateClub, generateRace, type RaceScenario } from '../src/generator.js';
import { Rng } from '../src/rng.js';

function season(seed: number, cheatRate: number, races = 6): RaceScenario[] {
  const rng = new Rng(seed);
  const club = generateClub(rng);
  let seqBase = 1;
  return Array.from({ length: races }, (_, i) => {
    const scenario = generateRace(rng, club, {
      raceId: `R${seed}-${i + 1}`,
      releaseAtMs: Date.parse('2026-04-04T07:00:00Z') + i * 7 * DAY,
      seqBase,
      cheatRate,
    });
    seqBase += scenario.events.length + 1;
    return scenario;
  });
}

const suspicious = (races: RaceScenario[]) =>
  auditTimers(new Rng(5).shuffle(races.flatMap((r) => r.events)))
    .filter((t) => t.status === 'suspicious')
    .map((t) => t.timer_id)
    .sort();

describe('clock audit against ground truth', () => {
  // Every timer whose clock was set back, and no honest one, whatever the
  // power cuts, routine checks, ring changes and delivery order.
  it.each(Array.from({ length: 50 }, (_, i) => i + 1))('flags exactly the cheaters, seed %i', (seed) => {
    const races = season(seed, 0.1);
    const cheaters = [...new Set(races.flatMap((r) => r.cheaters))].sort();
    expect(suspicious(races)).toEqual(cheaters);
  });

  it('actually generates cheaters to catch', () => {
    const total = Array.from({ length: 50 }, (_, i) => season(i + 1, 0.1))
      .flat()
      .flatMap((r) => r.cheaters).length;
    expect(total).toBeGreaterThan(20);
  });

  it('accuses no one in honest seasons', () => {
    for (let seed = 1; seed <= 50; seed++) expect(suspicious(season(seed, 0))).toEqual([]);
  });
});
