import type { PigeonEvent } from '@pigeon/domain';
import { Rng } from './rng.js';

export interface DeliveryOptions {
  apiUrl: string;
  /** Probability that an accepted event is sent again, as after a lost response. */
  duplicateRate: number;
  /** Pause between requests, so the simulator trickles events while the app runs. */
  delayMs: number;
}

export interface DeliveryStats {
  sent: number;
  accepted: number;
  duplicates: number;
  rejected: number;
}

/**
 * Delivers events the way real senders would: the race first (the club posts
 * it before the start), timer events shuffled, some sent twice, failed
 * requests retried with backoff.
 */
export async function deliver(rng: Rng, events: PigeonEvent[], opts: DeliveryOptions): Promise<DeliveryStats> {
  const races = events.filter((e) => e.type === 'race');
  const rest = rng.shuffle(events.filter((e) => e.type !== 'race'));
  const stats: DeliveryStats = { sent: 0, accepted: 0, duplicates: 0, rejected: 0 };

  for (const event of [...races, ...rest]) {
    const copies = rng.chance(opts.duplicateRate) ? 2 : 1;
    for (let i = 0; i < copies; i++) {
      const status = await postWithRetry(opts.apiUrl, event);
      stats.sent++;
      if (status === 202) stats.accepted++;
      else if (status === 200) stats.duplicates++;
      else {
        stats.rejected++;
        console.error(`event rejected with ${status}: ${JSON.stringify(event)}`);
      }
      if (opts.delayMs > 0) await sleep(opts.delayMs);
    }
  }
  return stats;
}

export async function postWithRetry(apiUrl: string, event: PigeonEvent, attempts = 8): Promise<number> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const res = await fetch(`${apiUrl}/events`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(event),
        signal: AbortSignal.timeout(5000),
      });
      if (res.status < 500) return res.status;
      lastError = new Error(`HTTP ${res.status}`);
    } catch (error) {
      lastError = error;
    }
    await sleep(Math.min(200 * 2 ** attempt, 5000));
  }
  throw new Error(`giving up on event after ${attempts} attempts: ${String(lastError)}`);
}

export async function waitForApi(apiUrl: string, timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(`${apiUrl}/health`)).ok) return;
    } catch {
      // not up yet
    }
    await sleep(1000);
  }
  throw new Error(`API at ${apiUrl} did not become healthy within ${timeoutMs} ms`);
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
