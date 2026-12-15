import type { RaceResult } from '@pigeon/domain';
import { DAY, generateClub, generateRace } from './generator.js';
import { Rng } from './rng.js';
import { deliver, waitForApi } from './sender.js';

/**
 * Black-box check of a running API: send seeded races with known answers
 * through the public protocol, then compare GET /races/{id}/results.
 * Exits non-zero on any mismatch.
 */
const apiUrl = process.env.API_URL ?? 'http://localhost:3000';
const seed = Number(process.env.VERIFY_SEED ?? 2026);
const races = Number(process.env.VERIFY_RACES ?? 5);

await waitForApi(apiUrl);
const runId = Date.now();
const rng = new Rng(seed);
const club = generateClub(rng, { timerPrefix: `timer-${runId}` });
let seqBase = runId * 1000;
let failures = 0;

for (let n = 1; n <= races; n++) {
  const raceId = `verify-${runId}-${n}`;
  const releaseAtMs = Date.parse('2026-06-01T07:00:00Z') + (n - 1) * 7 * DAY;
  const scenario = generateRace(rng, club, { raceId, releaseAtMs, seqBase });
  seqBase += scenario.events.length + 1;
  await deliver(rng, scenario.events, { apiUrl, duplicateRate: 0.3, delayMs: 0 });

  const res = await fetch(`${apiUrl}/races/${raceId}/results`);
  const actual = (await res.json()) as RaceResult[];
  const ok = res.ok && JSON.stringify(actual) === JSON.stringify(scenario.expected);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${raceId}: ${scenario.expected.length} birds expected, ${actual.length} returned`);
  if (!ok) {
    failures++;
    console.log('  expected:', JSON.stringify(scenario.expected));
    console.log('  actual:  ', JSON.stringify(actual));
  }
}

console.log(failures === 0 ? `verify: all ${races} races match` : `verify: ${failures}/${races} races differ`);
process.exit(failures === 0 ? 0 : 1);
