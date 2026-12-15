import { computeResults, selectRaceInput, type PigeonEvent } from '@pigeon/domain';
import { describe, expect, it } from 'vitest';
import { DAY, generateClub, generateRace, type RaceScenario } from '../src/generator.js';
import { Rng } from '../src/rng.js';

/** A season of races for one club; timer clock errors carry from race to race. */
function season(seed: number, races = 6): RaceScenario[] {
  const rng = new Rng(seed);
  const club = generateClub(rng);
  let seqBase = 1;
  return Array.from({ length: races }, (_, i) => {
    const scenario = generateRace(rng, club, {
      raceId: `R${seed}-${i + 1}`,
      releaseAtMs: Date.parse('2026-04-04T07:00:00Z') + i * 7 * DAY,
      seqBase,
    });
    seqBase += scenario.events.length + 1;
    return scenario;
  });
}

describe('generator', () => {
  it('is deterministic for a seed', () => {
    expect(season(7)).toEqual(season(7));
  });

  it('produces power cuts and clocks that disagree with the truth', () => {
    const events = Array.from({ length: 10 }, (_, i) => season(i + 1)).flat().flatMap((s) => s.events);
    expect(events.some((e) => e.type === 'power_on')).toBe(true);
    expect(events.some((e) => e.type === 'arrival' && e.clock.startsWith('2000-'))).toBe(true);
  });

  it('produces arrivals under rings that are not in entries, reported or not', () => {
    const races = Array.from({ length: 10 }, (_, i) => season(i + 1)).flat();
    const unentered = races.flatMap((r) => {
      const race = r.events.find((e) => e.type === 'race')!;
      const entryRings = new Set(race.type === 'race' ? race.entries.map((e) => e.ring) : []);
      return r.events.filter((e) => e.type === 'arrival' && !entryRings.has(e.ring));
    });
    const replacements = races.flatMap((r) => r.events.filter((e) => e.type === 'ring_replaced'));
    expect(replacements.length).toBeGreaterThan(0);
    expect(unentered.length).toBeGreaterThan(replacements.length); // includes unentered and unreported birds
  });
});

// The domain must agree with what the simulator knows really happened, for
// every race of a season, with the whole season's events shuffled together.
describe('domain matches ground truth', () => {
  it.each(Array.from({ length: 50 }, (_, i) => i + 1))('seed %i', (seed) => {
    const races = season(seed);
    const log: PigeonEvent[] = new Rng(seed * 31).shuffle(races.flatMap((r) => r.events));
    for (const race of races) {
      expect(computeResults(selectRaceInput(log, race.raceId)!), race.raceId).toEqual(race.expected);
    }
  });
});
