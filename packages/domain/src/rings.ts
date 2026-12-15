import type { RingReplacedEvent } from './events.js';

/**
 * Ring identity.
 *
 * A bird that loses its ring gets a new one and the owner sends
 * ring_replaced { old_ring, new_ring } — late, or never. entries list the ring
 * the bird was entered with, but the timer reads whatever ring the bird wears,
 * so an arrival may carry a ring that is not in entries at all.
 *
 * ring_replaced has no timestamp, so we cannot tell when a ring was worn.
 * Every ring linked by replacements (A→B, B→C, in any order) is therefore
 * treated as one bird: a union-find over all replacements ever received.
 *
 * Matching an arrival ring to an entry ring:
 *   1. the ring is itself in entries                → that entry
 *   2. exactly one entry ring is linked to it      → that entry
 *   3. none, or several (contradictory links)      → unmatched; we do not guess
 */
export interface RingResolver {
  entryRingFor(arrivalRing: string): string | null;
}

export function buildRingResolver(
  entryRings: Iterable<string>,
  replacements: RingReplacedEvent[],
): RingResolver {
  const parent = new Map<string, string>();
  const find = (ring: string): string => {
    let root = ring;
    while (parent.has(root) && parent.get(root) !== root) root = parent.get(root)!;
    // Path compression keeps chains short.
    let node = ring;
    while (node !== root) {
      const next = parent.get(node)!;
      parent.set(node, root);
      node = next;
    }
    return root;
  };
  for (const r of replacements) {
    const a = find(r.old_ring);
    const b = find(r.new_ring);
    if (a !== b) parent.set(a, b);
  }

  const entries = new Set(entryRings);
  const entriesByRoot = new Map<string, string[]>();
  for (const ring of entries) {
    const root = find(ring);
    entriesByRoot.set(root, [...(entriesByRoot.get(root) ?? []), ring]);
  }

  return {
    entryRingFor(arrivalRing) {
      if (entries.has(arrivalRing)) return arrivalRing;
      const linked = entriesByRoot.get(find(arrivalRing)) ?? [];
      return linked.length === 1 ? linked[0]! : null;
    },
  };
}
