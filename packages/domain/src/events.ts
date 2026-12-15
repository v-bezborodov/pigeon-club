import { z } from 'zod';

/**
 * Event protocol (see REQUIREMENTS.md → "Протокол").
 *
 * Identifiers are accepted as strings or numbers and normalised to strings:
 * the protocol does not pin their JSON type, and rejecting a valid event
 * because an id came as a number would silently lose data.
 */
const id = z.union([z.string().min(1), z.number()]).transform(String);

/** ISO 8601 in UTC with a `Z` suffix, e.g. 2026-06-01T07:12:30Z (fractions allowed). */
const isoUtc = z
  .string()
  .datetime({ message: 'expected ISO 8601 UTC timestamp, e.g. 2026-06-01T07:12:30Z' });

const seq = z.number().int().nonnegative();

const raceShape = z.object({
  type: z.literal('race'),
  race_id: id,
  release_at: isoUtc,
  entries: z.array(z.object({ ring: id, loft_id: id })).min(1),
  distances_m: z.record(z.string(), z.number().positive()),
});

const arrivalShape = z.object({
  type: z.literal('arrival'),
  timer_id: id,
  seq,
  race_id: id,
  ring: id,
  clock: isoUtc,
});

const powerOnShape = z.object({
  type: z.literal('power_on'),
  timer_id: id,
  seq,
  clock: isoUtc,
});

const clockCheckShape = z.object({
  type: z.literal('clock_check'),
  timer_id: id,
  seq,
  clock: isoUtc,
  true_time: isoUtc,
});

const ringReplacedShape = z.object({
  type: z.literal('ring_replaced'),
  old_ring: id,
  new_ring: id,
});

export const eventSchema = z
  .discriminatedUnion('type', [
    raceShape,
    arrivalShape,
    powerOnShape,
    clockCheckShape,
    ringReplacedShape,
  ])
  .superRefine((event, ctx) => {
    if (event.type === 'race') {
      const seen = new Set<string>();
      event.entries.forEach((entry, i) => {
        if (seen.has(entry.ring)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['entries', i, 'ring'],
            message: `duplicate ring ${entry.ring} in entries`,
          });
        }
        seen.add(entry.ring);
        if (!Object.hasOwn(event.distances_m, entry.loft_id)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['entries', i, 'loft_id'],
            message: `no distance in distances_m for loft ${entry.loft_id}`,
          });
        }
      });
    }
    if (event.type === 'ring_replaced' && event.old_ring === event.new_ring) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['new_ring'],
        message: 'new_ring must differ from old_ring',
      });
    }
  });

export type PigeonEvent = z.infer<typeof eventSchema>;
export type RaceEvent = Extract<PigeonEvent, { type: 'race' }>;
export type ArrivalEvent = Extract<PigeonEvent, { type: 'arrival' }>;
export type PowerOnEvent = Extract<PigeonEvent, { type: 'power_on' }>;
export type ClockCheckEvent = Extract<PigeonEvent, { type: 'clock_check' }>;
export type RingReplacedEvent = Extract<PigeonEvent, { type: 'ring_replaced' }>;
export type TimerEvent = ArrivalEvent | PowerOnEvent | ClockCheckEvent;

export interface ValidationIssue {
  path: string;
  message: string;
}

export type ParseResult =
  | { ok: true; event: PigeonEvent }
  | { ok: false; issues: ValidationIssue[] };

export function parseEvent(input: unknown): ParseResult {
  const result = eventSchema.safeParse(input);
  if (result.success) return { ok: true, event: result.data };
  return {
    ok: false,
    issues: result.error.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    })),
  };
}

export function isTimerEvent(event: PigeonEvent): event is TimerEvent {
  return event.type === 'arrival' || event.type === 'power_on' || event.type === 'clock_check';
}

export function raceDedupKey(raceId: string): string {
  return `race:${raceId}`;
}

/**
 * Idempotency key: the same key arriving twice is a retry of one event.
 * - timer events: (timer_id, seq) is unique per the protocol
 * - race: race_id
 * - ring_replaced: the (old_ring, new_ring) pair
 */
export function dedupKey(event: PigeonEvent): string {
  switch (event.type) {
    case 'race':
      return raceDedupKey(event.race_id);
    case 'ring_replaced':
      return `ring:${event.old_ring}>${event.new_ring}`;
    default:
      return `timer:${event.timer_id}:${event.seq}`;
  }
}

/** JSON with object keys sorted, so that equal payloads compare equal regardless of key order. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .sort()
        .map((key) => [key, sortKeys((value as Record<string, unknown>)[key])]),
    );
  }
  return value;
}
