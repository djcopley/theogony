import type { BranchId, SimEvent } from '@theogony/core';
import { useEffect, useMemo, useState } from 'react';
import { branchLabel } from '../chrome/timeline';
import type { BranchInfo } from '../data/api';
import { api } from '../data/api';
import { useStore } from '../data/store';
import { HOUSEKEEPING_TYPES, leverNoun, summarizeEvent } from './verbs';

/* Branch diff view, per design-notes §2.7 (Spec §B3.8 — "the analytical payoff"). Compares the
   current branch against its parent (or, when the current branch is the root, its first fork)
   tick by tick from the fork point on. */

const GRID = '72px 1fr 1fr auto';

interface Pair {
  a: BranchInfo;
  b: BranchInfo;
  forkTick: number;
}

/** current + parent; when current is the root branch, current + its first fork (if any).
 * Exported for tests. */
export function pickPair(branches: BranchInfo[], current: BranchId | null): Pair | null {
  if (!current) {
    return null;
  }
  const cur = branches.find((b) => b.id === current);
  if (!cur) {
    return null;
  }
  if (cur.parentBranchId !== null) {
    const parent = branches.find((b) => b.id === cur.parentBranchId);
    return parent ? { a: parent, b: cur, forkTick: cur.forkTick } : null;
  }
  const child = branches.find((b) => b.parentBranchId === current);
  return child ? { a: cur, b: child, forkTick: child.forkTick } : null;
}

export interface DiffRow {
  tick: number;
  summaryA: string;
  summaryB: string;
  diverged: boolean;
  eventsA: SimEvent[];
  eventsB: SimEvent[];
}

function meaningfulAt(events: SimEvent[], branch: BranchId, tick: number): SimEvent[] {
  return events
    .filter((e) => e.branchId === branch && e.tick === tick && !HOUSEKEEPING_TYPES.has(e.type))
    .sort((a, b) => a.seq - b.seq);
}

function serialize(ev: SimEvent): string {
  return `${ev.type}|${ev.actor}|${ev.target}|${ev.intervention}|${JSON.stringify(ev.payload)}`;
}

function sameEvents(a: SimEvent[], b: SimEvent[]): boolean {
  const sa = a.map(serialize).sort();
  const sb = b.map(serialize).sort();
  if (sa.length !== sb.length) {
    return false;
  }
  return sa.every((v, i) => v === sb[i]);
}

/** Rows for ticks strictly after `forkTick` (design-notes §4's fixture sentence, "N of M ticks
 * differ after the fork point", counts M = maxTick - forkTick — i.e. the fork tick itself,
 * shared history, is not one of the compared rows). Exported for tests. */
export function buildDiffRows(
  eventsA: SimEvent[],
  branchA: BranchId,
  eventsB: SimEvent[],
  branchB: BranchId,
  forkTick: number,
): DiffRow[] {
  const maxTick = Math.max(forkTick, ...eventsA.map((e) => e.tick), ...eventsB.map((e) => e.tick));
  const rows: DiffRow[] = [];
  for (let t = forkTick + 1; t <= maxTick; t++) {
    const eventsAtA = meaningfulAt(eventsA, branchA, t);
    const eventsAtB = meaningfulAt(eventsB, branchB, t);
    rows.push({
      tick: t,
      summaryA: eventsAtA.map(summarizeEvent).join(' · ') || '—',
      summaryB: eventsAtB.map(summarizeEvent).join(' · ') || '—',
      diverged: !sameEvents(eventsAtA, eventsAtB),
      eventsA: eventsAtA,
      eventsB: eventsAtB,
    });
  }
  return rows;
}

/** design-notes §4's summary sentence, e.g. "6 of 7 ticks differ after the fork point. The fork
 * removed one operator whisper; everything downstream is that whisper's consequence." The
 * explanatory clause only appears when the FIRST divergent row's differing events include an
 * intervention event present on only one side. Exported for tests. */
export function summarySentence(rows: DiffRow[]): string {
  const diverged = rows.filter((r) => r.diverged);
  const base = `${diverged.length} of ${rows.length} ticks differ after the fork point.`;
  const first = diverged[0];
  if (!first) {
    return base;
  }
  const serializedA = new Set(first.eventsA.map(serialize));
  const serializedB = new Set(first.eventsB.map(serialize));
  const onlyInA = first.eventsA.find((e) => e.intervention && !serializedB.has(serialize(e)));
  const onlyInB = first.eventsB.find((e) => e.intervention && !serializedA.has(serialize(e)));
  const unique = onlyInA ?? onlyInB;
  if (!unique) {
    return base;
  }
  const verb = onlyInA ? 'removed' : 'added';
  const noun = leverNoun(unique);
  return `${base} The fork ${verb} one operator ${noun}; everything downstream is that ${noun}'s consequence.`;
}

export function DiffView() {
  const runId = useStore((s) => s.runId);
  const branch = useStore((s) => s.branch);
  const branches = useStore((s) => s.branches);

  const pair = useMemo(() => pickPair(branches, branch), [branches, branch]);

  const [loaded, setLoaded] = useState<{
    a: SimEvent[];
    b: SimEvent[];
    pairKey: string;
  } | null>(null);

  const pairKey = pair ? `${pair.a.id}:${pair.b.id}` : null;

  useEffect(() => {
    if (!runId || !pair) {
      setLoaded(null);
      return;
    }
    let cancelled = false;
    Promise.all([
      api.events(runId, { branch: pair.a.id }),
      api.events(runId, { branch: pair.b.id }),
    ]).then(([a, b]) => {
      if (!cancelled) {
        setLoaded({ a, b, pairKey: `${pair.a.id}:${pair.b.id}` });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [runId, pair]);

  if (!pair) {
    return (
      <div
        className="pn-panel"
        style={{ flex: 1, margin: 'var(--s-4)', padding: 'var(--panel-pad)' }}
      >
        <span className="pn-label">branch diff</span>
        <p className="pn-mono" style={{ color: 'var(--text-muted)' }}>
          fork a branch to compare timelines
        </p>
      </div>
    );
  }

  const labelA = branchLabel(runId ?? '', pair.a);
  const labelB = branchLabel(runId ?? '', pair.b);

  const rows =
    loaded && loaded.pairKey === pairKey
      ? buildDiffRows(loaded.a, pair.a.id, loaded.b, pair.b.id, pair.forkTick)
      : [];
  const summary = loaded && loaded.pairKey === pairKey ? summarySentence(rows) : 'loading…';

  return (
    <div
      className="pn-panel"
      style={{
        flex: 1,
        margin: 'var(--s-4)',
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
        overflow: 'hidden',
      }}
    >
      {/* Header: 34px */}
      <div
        style={{
          height: 34,
          minHeight: 34,
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--s-3)',
          padding: '0 var(--pad-x)',
          borderBottom: 'var(--line-1) solid var(--border-hair)',
        }}
      >
        <span className="pn-label">branch diff</span>
        <span className="pn-mono" style={{ color: 'var(--text-muted)' }}>
          {summary}
        </span>
      </div>

      {/* Column headers: 28px */}
      <div
        className="pn-label"
        style={{
          display: 'grid',
          gridTemplateColumns: GRID,
          columnGap: 'var(--gap-inline)',
          alignItems: 'center',
          height: 28,
          minHeight: 28,
          padding: '0 var(--pad-x)',
          borderBottom: 'var(--line-1) solid var(--border-hair)',
        }}
      >
        <span>tick</span>
        <span>{labelA}</span>
        <span>{labelB}</span>
        <span>state</span>
      </div>

      <div className="pn-scroll" style={{ flex: 1, overflow: 'auto' }}>
        {rows.map((row) => (
          <div
            key={row.tick}
            style={{
              display: 'grid',
              gridTemplateColumns: GRID,
              columnGap: 'var(--gap-inline)',
              alignItems: 'center',
              minHeight: 'var(--row-h)',
              padding: '0 var(--pad-x)',
              background: row.diverged ? 'var(--conflict-fill)' : 'transparent',
              borderBottom: 'var(--line-1) solid var(--border-hair)',
            }}
          >
            <span className="pn-mono">t{row.tick}</span>
            <span
              style={{
                color: row.diverged ? 'var(--text-primary)' : 'var(--text-muted)',
                fontSize: 'var(--size-data-s)',
              }}
            >
              {row.summaryA}
            </span>
            <span
              style={{
                color: row.diverged ? 'var(--text-primary)' : 'var(--text-muted)',
                fontSize: 'var(--size-data-s)',
              }}
            >
              {row.summaryB}
            </span>
            <span
              className="pn-mono"
              style={{ color: row.diverged ? 'var(--conflict-hi)' : 'var(--text-muted)' }}
            >
              {row.diverged ? 'diverged' : ''}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
