/** Parses an ISO 8601 UTC timestamp (already validated by the event schema) to epoch milliseconds. */
export function parseIso(value: string): number {
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) throw new Error(`invalid timestamp: ${value}`);
  return ms;
}

/** Formats epoch milliseconds as ISO 8601 UTC; drops the fraction when it is zero. */
export function formatIso(ms: number): string {
  return new Date(ms).toISOString().replace(/\.000Z$/, 'Z');
}
