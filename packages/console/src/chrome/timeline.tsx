import { displayPhase } from '@theogony/core';
import type { BranchId, TickPhase } from '@theogony/core';
import type { KeyboardEvent } from 'react';
import { useCallback, useMemo } from 'react';
import type { BranchInfo } from '../data/api';
import { api } from '../data/api';
import { useStore } from '../data/store';
import { HOUSEKEEPING_TYPES } from '../views/verbs';

/* Bottom scrubber, per design-notes §1 item 4: 86px fixed — a 30px top strip (label, branch
   pills, mono readout, `fork from here`) over a tick-density bar chart. Replaces the Task 15
   placeholder strip that used to live inline in app.tsx.

   Ticks > liveTick are never rendered: the design's fixture drew a fixed window (372-430) that
   included "future" ticks past its hardcoded `cur=418`, dimmed with `--n-3`. A live run has no
   such future — `liveTick` IS the edge of what's happened — so this implementation only ever
   draws bars for `[0, liveTick]`. */

const DENSITY_THRESHOLD_HIGH = 6;
const DENSITY_THRESHOLD_MID = 3;

/** `{runId} · main` for the root branch (no parent), `{name} @t{forkTick}` for a fork — the
 * exact branch-pill/column-header label shape design-notes §1.4 and §2.7 both specify. Exported
 * so the diff view (Task 19, src/views/diff.tsx) renders identical column headers. */
export function branchLabel(runId: string, info: BranchInfo): string {
  return info.parentBranchId === null ? `${runId} · main` : `${info.name} @t${info.forkTick}`;
}

/** The `displayPhase` of whichever tick is selected, derived from the most recent `tick.phase`
 * event at or before it (falls back to the live `phase` for the live tick, since a fresh run's
 * first tick may not have emitted its own `tick.phase` event yet by the time this reads it). */
function phaseAtTick(
  events: { branchId: BranchId; tick: number; seq: number; type: string; payload: unknown }[],
  branch: BranchId | null,
  tick: number,
  liveTick: number,
  livePhase: TickPhase | null,
): TickPhase | null {
  let latest: { tick: number; seq: number; phase: TickPhase } | null = null;
  for (const ev of events) {
    if (ev.branchId !== branch || ev.type !== 'tick.phase' || ev.tick > tick) {
      continue;
    }
    const phase = (ev.payload as { phase?: TickPhase }).phase;
    if (!phase) {
      continue;
    }
    if (!latest || ev.tick > latest.tick || (ev.tick === latest.tick && ev.seq > latest.seq)) {
      latest = { tick: ev.tick, seq: ev.seq, phase };
    }
  }
  if (latest) {
    return latest.phase;
  }
  return tick === liveTick ? livePhase : null;
}

function densityColor(count: number, selected: boolean): string {
  if (selected) {
    return 'var(--f-olympus-hi)';
  }
  if (count > DENSITY_THRESHOLD_HIGH) {
    return 'var(--conflict)';
  }
  if (count > DENSITY_THRESHOLD_MID) {
    return 'var(--n-6)';
  }
  return 'var(--n-5)';
}

export function Timeline() {
  const runId = useStore((s) => s.runId);
  const branch = useStore((s) => s.branch);
  const branches = useStore((s) => s.branches);
  const tick = useStore((s) => s.tick);
  const liveTick = useStore((s) => s.liveTick);
  const phase = useStore((s) => s.phase);
  const events = useStore((s) => s.events);
  const scrubTo = useStore((s) => s.scrubTo);
  const setBranches = useStore((s) => s.setBranches);
  const setBranch = useStore((s) => s.setBranch);
  const setBranchEvents = useStore((s) => s.setBranchEvents);
  const setSelection = useStore((s) => s.setSelection);

  const switchBranch = useCallback(
    async (id: BranchId) => {
      if (!runId || id === branch) {
        return;
      }
      await api.useBranch(runId, id);
      const branchEvents = await api.events(runId, { branch: id });
      setBranch(id);
      setBranchEvents(id, branchEvents);
    },
    [runId, branch, setBranch, setBranchEvents],
  );

  const forkFromHere = useCallback(async () => {
    if (!runId) {
      return;
    }
    const name = `fork-t${tick}`;
    await api.fork(runId, tick, name);
    const refreshed = await api.branches(runId);
    setBranches(refreshed);
    const created =
      refreshed.find((b) => b.name === name && b.forkTick === tick) ??
      refreshed[refreshed.length - 1];
    if (created) {
      await switchBranch(created.id);
    }
    setSelection({ view: 'diff' });
  }, [runId, tick, setBranches, switchBranch, setSelection]);

  const counts = useMemo(() => {
    const m = new Map<number, number>();
    for (const ev of events) {
      if (ev.branchId !== branch || HOUSEKEEPING_TYPES.has(ev.type)) {
        continue;
      }
      m.set(ev.tick, (m.get(ev.tick) ?? 0) + 1);
    }
    return m;
  }, [events, branch]);

  const maxCount = Math.max(1, ...counts.values());
  const ticks = useMemo(() => {
    const out: number[] = [];
    for (let t = 0; t <= liveTick; t++) {
      out.push(t);
    }
    return out;
  }, [liveTick]);

  const selectedPhase = phaseAtTick(events, branch, tick, liveTick, phase);
  const readoutPhase = selectedPhase ? displayPhase(selectedPhase) : 'no run';

  const onBarKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      scrubTo(Math.max(0, tick - 1));
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      scrubTo(Math.min(liveTick, tick + 1));
    }
  };

  return (
    <div
      style={{
        height: 86,
        display: 'flex',
        flexDirection: 'column',
        borderTop: 'var(--line-1) solid var(--border-line)',
        background: 'var(--surface-panel)',
        minHeight: 0,
      }}
    >
      {/* Top strip: 30px */}
      <div
        style={{
          height: 30,
          minHeight: 30,
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--s-3)',
          padding: '0 var(--pad-x)',
          borderBottom: 'var(--line-1) solid var(--border-hair)',
        }}
      >
        <span className="pn-label">timeline</span>

        <div style={{ display: 'flex', gap: 4 }}>
          {branches.map((b) => {
            const active = b.id === branch;
            return (
              <button
                key={b.id}
                type="button"
                className="pn-mono"
                onClick={() => void switchBranch(b.id)}
                style={{
                  border: 'var(--line-1) solid var(--border-hair)',
                  borderRadius: 'var(--r-1)',
                  padding: '2px 8px',
                  fontSize: 'var(--size-data-s)',
                  cursor: 'pointer',
                  background: active ? 'var(--surface-selected)' : 'transparent',
                  color: active ? 'var(--text-primary)' : 'var(--text-muted)',
                }}
              >
                {branchLabel(runId ?? '', b)}
              </button>
            );
          })}
        </div>

        <div style={{ flex: 1 }} />

        <span className="pn-mono" style={{ color: 'var(--text-muted)' }}>
          t{tick} · {readoutPhase}
        </span>

        <button
          type="button"
          onClick={() => void forkFromHere()}
          disabled={!runId}
          className="pn-mono"
          style={{
            border: 'var(--line-1) solid var(--border-hair)',
            borderRadius: 'var(--r-1)',
            padding: '2px 8px',
            fontSize: 'var(--size-data-s)',
            cursor: runId ? 'pointer' : 'not-allowed',
            background: 'transparent',
            color: 'var(--text-body)',
          }}
        >
          fork from here
        </button>
      </div>

      {/* Density bar chart: remaining 56px */}
      <div
        role="slider"
        tabIndex={0}
        aria-label="timeline scrub"
        aria-valuemin={0}
        aria-valuemax={liveTick}
        aria-valuenow={tick}
        onKeyDown={onBarKeyDown}
        style={{
          flex: 1,
          display: 'flex',
          alignItems: 'flex-end',
          gap: 1,
          padding: '4px var(--pad-x)',
          overflowX: 'auto',
        }}
      >
        {ticks.map((t) => {
          const count = counts.get(t) ?? 0;
          const selected = t === tick;
          const height = Math.max(2, Math.round((count / maxCount) * 36));
          return (
            <button
              key={t}
              type="button"
              data-tick={t}
              title={`t${t} · ${count} event${count === 1 ? '' : 's'}`}
              onClick={() => scrubTo(t)}
              style={{
                width: 3,
                minWidth: 3,
                height,
                border: 0,
                padding: 0,
                cursor: 'pointer',
                background: densityColor(count, selected),
              }}
            />
          );
        })}
      </div>
    </div>
  );
}
