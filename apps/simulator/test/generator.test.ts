import { computeResults, selectRaceInput } from '@pigeon/domain';
import { describe, expect, it } from 'vitest';
import { generateClub, generateRace } from '../src/generator.js';
import { Rng } from '../src/rng.js';

describe('generator ground truth', () => {
  it('is deterministic for a seed', () => {
    const make = () => {
      const rng = new Rng(7);
      return generateRace(rng, generateClub(rng), { raceId: 'R', releaseAtMs: 0, seqBase: 1 });
    };
    expect(make()).toEqual(make());
  });

  // The domain must agree with what the simulator knows really happened,
  // whatever order the events are fed in.
  it.each(Array.from({ length: 50 }, (_, i) => i + 1))('domain matches ground truth for seed %i', (seed) => {
    const rng = new Rng(seed);
    const scenario = generateRace(rng, generateClub(rng), {
      raceId: `R${seed}`,
      releaseAtMs: Date.parse('2026-06-01T07:00:00Z'),
      seqBase: 1,
    });
    const input = selectRaceInput(rng.shuffle(scenario.events), scenario.raceId);
    expect(computeResults(input!)).toEqual(scenario.expected);
  });
});
