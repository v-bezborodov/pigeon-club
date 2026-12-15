import { computeResults, parseEvent, type ResultsConfig } from '@pigeon/domain';
import Fastify, { type FastifyServerOptions } from 'fastify';
import type { EventStore } from './store/event-store.js';

export interface AppDeps {
  store: EventStore;
  resultsConfig: ResultsConfig;
  logger?: FastifyServerOptions['logger'];
}

export function buildApp({ store, resultsConfig, logger = false }: AppDeps) {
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

  return app;
}
