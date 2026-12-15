import { DAY, generateClub, generateRace } from './generator.js';
import { Rng } from './rng.js';
import { deliver, sleep, waitForApi } from './sender.js';

/**
 * Continuous mode: one simulated race after another while the app runs.
 * Data persists across restarts, so race ids, timer ids, ring numbers and seqs come from the
 * start time to never collide with a previous run.
 */
const apiUrl = process.env.API_URL ?? 'http://localhost:3000';
/** Where a person on the host reaches the API; inside compose it differs from API_URL. */
const publicUrl = process.env.PUBLIC_API_URL ?? apiUrl;
const seed = Number(process.env.SIM_SEED ?? 42);
const raceIntervalMs = Number(process.env.SIM_RACE_INTERVAL_MS ?? 30_000);
const delayMs = Number(process.env.SIM_EVENT_DELAY_MS ?? 100);
const duplicateRate = Number(process.env.SIM_DUPLICATE_RATE ?? 0.2);
const cheatRate = Number(process.env.SIM_CHEAT_RATE ?? 0.05);

const runId = Date.now();
const rng = new Rng(seed ^ runId);
const club = generateClub(rng, { timerPrefix: `timer-${runId}`, ringPrefix: `UA-${runId.toString(36)}` });
let seqBase = runId * 1000;

await waitForApi(apiUrl);
console.log(`simulator: run ${runId}, ${club.lofts.length} lofts, posting to ${apiUrl}`);

for (let n = 1; ; n++) {
  const raceId = `sim-${runId}-${n}`;
  const releaseAtMs = runId + (n - 1) * 7 * DAY; // one race a week, in order
  const scenario = generateRace(rng, club, { raceId, releaseAtMs, seqBase, cheatRate });
  seqBase += scenario.events.length + 1;

  const stats = await deliver(rng, scenario.events, { apiUrl, duplicateRate, delayMs });
  console.log(
    `race ${raceId}: sent ${stats.sent} (accepted ${stats.accepted}, duplicates ${stats.duplicates}, rejected ${stats.rejected}); ` +
      `results at ${publicUrl}/races/${raceId}/results`,
  );
  if (scenario.cheaters.length > 0) {
    console.log(`  clock set back by hand on ${scenario.cheaters.join(', ')}; see ${publicUrl}/audit/timers`);
  }
  await sleep(raceIntervalMs);
}
