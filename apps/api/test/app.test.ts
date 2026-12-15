import { DEFAULT_RESULTS_CONFIG } from '@pigeon/domain';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { MemoryEventStore } from '../src/store/memory-store.js';

const race = {
  type: 'race',
  race_id: 'R1',
  release_at: '2026-06-01T07:00:00Z',
  entries: [{ ring: 'UA-26-0001', loft_id: 'loft-1' }],
  distances_m: { 'loft-1': 100_000 },
};
const arrival = {
  type: 'arrival',
  timer_id: 'T1',
  seq: 1,
  race_id: 'R1',
  ring: 'UA-26-0001',
  clock: '2026-06-01T08:40:00Z',
};

let app: ReturnType<typeof buildApp>;
beforeEach(() => {
  app = buildApp({ store: new MemoryEventStore(), resultsConfig: DEFAULT_RESULTS_CONFIG });
});

const post = (payload: unknown) => app.inject({ method: 'POST', url: '/events', payload: payload as object });

describe('POST /events', () => {
  it('accepts a new event with 202', async () => {
    expect((await post(race)).statusCode).toBe(202);
  });

  it('answers a retry of the same event with 200 and stores it once', async () => {
    await post(arrival);
    const retry = await post({ ...arrival });
    expect(retry.statusCode).toBe(200);
    expect(retry.json()).toEqual({ status: 'duplicate' });
  });

  it('treats a retry with reordered keys as the same event', async () => {
    await post(arrival);
    const reordered = Object.fromEntries(Object.entries(arrival).reverse());
    expect((await post(reordered)).statusCode).toBe(200);
  });

  it('rejects a different event under the same (timer_id, seq) with 409', async () => {
    await post(arrival);
    expect((await post({ ...arrival, ring: 'UA-26-9999' })).statusCode).toBe(409);
  });

  it('rejects an invalid event with 400 and says why', async () => {
    const res = await post({ ...arrival, clock: 'yesterday' });
    expect(res.statusCode).toBe(400);
    expect(res.json().issues[0].path).toBe('clock');
  });

  it('rejects malformed JSON with 400', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/events',
      headers: { 'content-type': 'application/json' },
      payload: '{not json',
    });
    expect(res.statusCode).toBe(400);
  });
});

describe('GET /audit/timers', () => {
  it('flags a timer whose clock was wrong before any power cut', async () => {
    await post(arrival);
    await post({ type: 'clock_check', timer_id: 'T9', seq: 1, clock: '2026-06-01T06:40:00Z', true_time: '2026-06-01T07:00:00Z' });
    const res = await app.inject({ method: 'GET', url: '/audit/timers' });
    expect(res.json().map((t: { timer_id: string; status: string }) => [t.timer_id, t.status])).toEqual([
      ['T9', 'suspicious'],
      ['T1', 'ok'],
    ]);
  });

  it('returns one timer, or 404 for an unknown one', async () => {
    await post(arrival);
    expect((await app.inject({ method: 'GET', url: '/audit/timers/T1' })).json()).toMatchObject({
      timer_id: 'T1',
      status: 'ok',
    });
    expect((await app.inject({ method: 'GET', url: '/audit/timers/nope' })).statusCode).toBe(404);
  });
});

describe('GET /races/:raceId/results', () => {
  it('returns 404 for an unknown race', async () => {
    expect((await app.inject({ method: 'GET', url: '/races/nope/results' })).statusCode).toBe(404);
  });

  it('returns results even when arrivals came before the race event', async () => {
    await post(arrival);
    await post(race);
    const res = await app.inject({ method: 'GET', url: '/races/R1/results' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([{ ring: 'UA-26-0001', speed_m_per_min: 1000 }]);
  });

  it('returns an empty list for a known race with no arrivals yet', async () => {
    await post(race);
    expect((await app.inject({ method: 'GET', url: '/races/R1/results' })).json()).toEqual([]);
  });
});
