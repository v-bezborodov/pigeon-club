import type { RaceResult, TimerAudit } from '@pigeon/domain';
import { DAY, generateClub, generateRace } from './generator.js';
import { Rng } from './rng.js';
import { deliver, waitForApi } from './sender.js';

/**
 * Black-box check of a running API through the public protocol only.
 *   1. results: honest seeded races with known answers vs GET /races/{id}/results
 *   2. clock audit: a season with clock tampering, on its own timers, vs
 *      GET /audit/timers — exactly the tampered timers must be suspicious
 * Exits non-zero on any mismatch.
 */
const apiUrl = process.env.API_URL ?? 'http://localhost:3000';
const seed = Number(process.env.VERIFY_SEED ?? 2026);
const races = Number(process.env.VERIFY_RACES ?? 5);

await waitForApi(apiUrl);
const runId = Date.now();
const rng = new Rng(seed);
const club = generateClub(rng, { timerPrefix: `timer-${runId}`, ringPrefix: `UA-${runId.toString(36)}` });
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

// Clock audit. Results of these races are not compared: the protocol trusts
// a tampered clock, which is exactly why the audit exists.
const cheatClub = generateClub(rng, { timerPrefix: `cheat-${runId}`, ringPrefix: `UC-${runId.toString(36)}` });
const cheaters = new Set<string>();
for (let n = 1; n <= races; n++) {
  const releaseAtMs = Date.parse('2026-06-01T07:00:00Z') + (n - 1) * 7 * DAY;
  const scenario = generateRace(rng, cheatClub, {
    raceId: `verify-cheat-${runId}-${n}`,
    releaseAtMs,
    seqBase,
    cheatRate: 0.2,
  });
  seqBase += scenario.events.length + 1;
  scenario.cheaters.forEach((t) => cheaters.add(t));
  await deliver(rng, scenario.events, { apiUrl, duplicateRate: 0.3, delayMs: 0 });
}
const audit = (await (await fetch(`${apiUrl}/audit/timers`)).json()) as TimerAudit[];
const flagged = audit
  .filter((t) => t.timer_id.startsWith(`cheat-${runId}`) && t.status === 'suspicious')
  .map((t) => t.timer_id)
  .sort();
const expectedFlagged = [...cheaters].sort();
const auditOk = JSON.stringify(flagged) === JSON.stringify(expectedFlagged);
console.log(
  `${auditOk ? 'PASS' : 'FAIL'} clock audit: tampered ${JSON.stringify(expectedFlagged)}, flagged ${JSON.stringify(flagged)}`,
);
if (!auditOk) failures++;

process.exit(failures === 0 ? 0 : 1);
