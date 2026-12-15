import { auditTimers, computeResults, parseEvent, type AuditConfig, type ResultsConfig } from '@pigeon/domain';
import Fastify, { type FastifyServerOptions } from 'fastify';
import type { EventStore } from './store/event-store.js';

export interface AppDeps {
  store: EventStore;
  resultsConfig: ResultsConfig;
  auditConfig?: AuditConfig;
  logger?: FastifyServerOptions['logger'];
}

export function buildApp({ store, resultsConfig, auditConfig, logger = false }: AppDeps) {
  const app = Fastify({ logger });

  app.get('/health', async () => ({ status: 'ok' }));

  /** Ingest only: validate, deduplicate, store. No computation happens here. */
  app.post('/events', async (request, reply) => {
    const parsed = parseEvent(request.body);
    if (!parsed.ok) {
      return reply.code(400).send({ error: 'invalid_event', issues: parsed.issues });
    }
    const outcome = await store.append(parsed.event);
    switch (outcome) {
      case 'inserted':
        return reply.code(202).send({ status: 'accepted' });
      case 'duplicate':
        return reply.code(200).send({ status: 'duplicate' });
      case 'conflict':
        request.log.warn({ event: parsed.event }, 'event conflicts with an earlier event under the same key');
        return reply.code(409).send({
          error: 'conflict',
          message: 'an event with the same identity but different content was already accepted',
        });
    }
  });

  /** Results are recomputed from the event log on every request. */
  app.get<{ Params: { raceId: string } }>('/races/:raceId/results', async (request, reply) => {
    const input = await store.loadRaceInput(request.params.raceId);
    if (!input) return reply.code(404).send({ error: 'race_not_found' });
    return computeResults(input, resultsConfig);
  });

  /**
   * Clock audit, season-wide: which timers broke an invariant of an honest
   * clock. Does not affect results. Suspicious timers first.
   */
  const audit = async () =>
    auditTimers(
      await store.loadEventsOfTypes(['race', 'arrival', 'power_on', 'clock_check', 'ring_replaced']),
      auditConfig,
    );

  app.get('/audit/timers', async () => audit());

  app.get<{ Params: { timerId: string } }>('/audit/timers/:timerId', async (request, reply) => {
    const timer = (await audit()).find((t) => t.timer_id === request.params.timerId);
    if (!timer) return reply.code(404).send({ error: 'timer_not_found' });
    return timer;
  });

  return app;
}
