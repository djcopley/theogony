import type { SimEvent } from '@theogony/core';

/**
 * Deterministic serialization for golden fixtures (Spec §10): JSON Lines, one event per
 * line, with object keys sorted recursively at every level (including nested `payload`/
 * `visibility` objects) so the output is byte-for-byte stable regardless of property
 * insertion order. Shared by golden-replay.test.ts and scripts/regen-golden.ts — the
 * fixture and the test MUST serialize with the exact same function.
 */
export function serializeEvents(events: readonly SimEvent[]): string {
  return events.map((e) => `${JSON.stringify(sortKeysDeep(e))}\n`).join('');
}

/**
 * Like `serializeEvents`, but blanks out `branchId` first. For comparing the same
 * (run, tick range) across two sibling branches, where only branch identity legitimately
 * differs (fork equivalence tests).
 */
export function serializeEventsIgnoringBranch(events: readonly SimEvent[]): string {
  return serializeEvents(events.map((e) => ({ ...e, branchId: '' })));
}

function sortKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortKeysDeep);
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    const sorted: Record<string, unknown> = {};
    for (const [key, val] of entries) {
      sorted[key] = sortKeysDeep(val);
    }
    return sorted;
  }
  return value;
}

/** Events with `tick` in `[lo, hi]` inclusive, preserving order. */
export function ticksInRange(events: readonly SimEvent[], lo: number, hi: number): SimEvent[] {
  return events.filter((e) => e.tick >= lo && e.tick <= hi);
}
