import type { BranchId } from '@theogony/core';
import { displayPhase } from '@theogony/core';
import type { KeyboardEvent } from 'react';
import { useCallback, useMemo } from 'react';
import type { BranchInfo } from '../data/api';
import { api } from '../data/api';
import { phaseAtTick } from '../data/phase';
import { useStore } from '../data/store';
import { HOUSEKEEPING_TYPES } from '../views/verbs';

/* Bottom scrubber, per design-notes §1 item 4: 86px fixed — a 30px top strip (label, branch
   pills, mono readout, `fork from here`) over a tick-density bar chart. Replaces the Task 15
   placeholder strip that used to live inline in app.tsx.

   The track draws `[0, liveTick]` and nothing beyond it — a live run has no future ticks to
   pad with. Within that, it reads as of the SELECTED tick, the way the design's `future` is
   `t > cur` where `cur` is the scrub position: every tick after the playhead is muted to `--n-3`,
   so scrubbing back to t6 of a t12 run recedes t7-t12. They keep their density height — the
   shape of the run does not change under the playhead — and stay scrubbable, so the playhead
   can be moved forward again. */

/* The design's fixture scaled its bars against a hand-authored 0-9 events-per-tick range. A
   real run's ticks all carry roughly the same load (nine agents declaring, resolving and
   settling), so absolute thresholds would paint every bar `--conflict` at full height and say
   nothing. These bands are relative to the run's own busiest/quietest tick instead, and a run
   whose ticks are all within `FLAT_SPAN` of each other is drawn flat and neutral rather than
   inventing a hot spot. */
const DENSITY_BAND_HIGH = 0.66;
const DENSITY_BAND_MID = 0.33;
const FLAT_SPAN = 0.2;
const BAR_MIN = 10;
const BAR_MAX = 36;
/** A tick that carried nothing — un-run, or run and silent — is a stub, not a short bar. */
const BAR_EMPTY = 6;
/* A young run has only a handful of ticks; letting each one grow to a fifth of the console
   turns the density chart into a row of slabs. Bars stay near the design's natural width and
   the track fills left-to-right as the run lengthens. */
const BAR_WIDTH_MAX = 24;

/** `{runId} · main` for the root branch (no parent), `{name} @t{forkTick}` for a fork — the
 * exact branch-pill/column-header label shape design-notes §1.4 and §2.7 both specify. Exported
 * so the diff view (Task 19, src/views/diff.tsx) renders identical column headers. */
export function branchLabel(runId: string, info: BranchInfo): string {
  return info.parentBranchId === null ? `${runId} · main` : `${info.name} @t${info.forkTick}`;
}

export interface DensityScale {
  /** 0-1 position of `count` between the run's quietest and busiest tick; 0 when flat. */
  ratio(count: number): number;
  flat: boolean;
}

/** Builds the relative scale the bars are drawn against, measured across the ticks that carried
 * events — an empty tick (a t0 that only opened the run) is a stub at ratio 0, not the floor
 * every other tick is escalated against. `flat` when the busiest and quietest carrying ticks are
 * within `FLAT_SPAN` of each other: nothing stands out, so nothing is highlighted and the bars
 * sit at a uniform mid height. */
export function densityScale(counts: number[]): DensityScale {
  const carrying = counts.filter((c) => c > 0);
  const max = Math.max(0, ...carrying);
  const min = Math.min(...carrying, max);
  const span = max - min;
  const flat = max === 0 || span / max < FLAT_SPAN;
  return {
    flat,
    ratio: (count: number) => {
      if (count === 0) {
        return 0;
      }
      return flat ? 0.5 : (count - min) / span;
    },
  };
}

/** The design's bar, from `BAR_MIN` at the quietest carrying tick to `BAR_MAX` at the busiest. */
function barHeight(count: number, ratio: number): number {
  if (count === 0) {
    return BAR_EMPTY;
  }
  return BAR_MIN + ratio * (BAR_MAX - BAR_MIN);
}

function densityColor(
  ratio: number,
  flat: boolean,
  selected: boolean,
  afterPlayhead: boolean,
): string {
  if (selected) {
    return 'var(--f-olympus-hi)';
  }
  if (afterPlayhead) {
    return 'var(--n-3)';
  }
  if (flat) {
    return 'var(--n-5)';
  }
  if (ratio > DENSITY_BAND_HIGH) {
    return 'var(--conflict)';
  }
  if (ratio > DENSITY_BAND_MID) {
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

  const ticks = useMemo(() => {
    const out: number[] = [];
    for (let t = 0; t <= liveTick; t++) {
      out.push(t);
    }
    return out;
  }, [liveTick]);

  const scale = useMemo(() => densityScale(ticks.map((t) => counts.get(t) ?? 0)), [ticks, counts]);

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
          gap: 'var(--s-5)',
          padding: '0 var(--pad-x)',
          borderBottom: 'var(--line-1) solid var(--border-hair)',
        }}
      >
        <span className="pn-label">timeline</span>

        {branches.map((b) => {
          const active = b.id === branch;
          return (
            <button
              key={b.id}
              type="button"
              className="pn-mono"
              onClick={() => void switchBranch(b.id)}
              style={{
                height: 20,
                padding: '0 var(--s-3)',
                border: `var(--line-1) solid ${active ? 'var(--f-olympus)' : 'var(--border-strong)'}`,
                borderRadius: 'var(--r-1)',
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

        <div style={{ flex: 1 }} />

        <span
          className="pn-mono"
          style={{ fontSize: 'var(--size-data-s)', color: 'var(--text-muted)' }}
        >
          t{tick} · {readoutPhase}
        </span>

        <button
          type="button"
          onClick={() => void forkFromHere()}
          disabled={!runId}
          title={runId ? 'Fork the run at the selected tick' : 'Nothing to fork — no run is loaded'}
          className="pn-outline"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 'var(--s-2)',
            height: 20,
            padding: '0 var(--s-3)',
            border: 'var(--line-1) solid var(--border-strong)',
            borderRadius: 'var(--r-1)',
            font: 'var(--w-bold) var(--size-data-s) / 1 var(--font-sans)',
            letterSpacing: 'var(--track-label)',
            textTransform: 'uppercase',
            cursor: runId ? 'pointer' : 'not-allowed',
            color: runId ? 'var(--text-body)' : 'var(--text-inactive)',
          }}
        >
          fork from here
        </button>
      </div>

      {/* Density track: remaining 56px — bars over a mono t-axis, per the design's `trackLayer` */}
      <div
        role="slider"
        tabIndex={0}
        aria-label="timeline scrub"
        aria-valuemin={0}
        aria-valuemax={liveTick}
        aria-valuenow={tick}
        onKeyDown={onBarKeyDown}
        style={{ flex: 1, position: 'relative', minHeight: 0 }}
      >
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'flex-end',
            gap: 2,
            padding: '0 12px 20px',
          }}
        >
          {ticks.map((t) => {
            const afterPlayhead = t > tick;
            const count = counts.get(t) ?? 0;
            const selected = t === tick;
            const ratio = scale.ratio(count);
            return (
              <button
                key={t}
                type="button"
                data-tick={t}
                title={`t${t} · ${count} event${count === 1 ? '' : 's'}`}
                onClick={() => scrubTo(t)}
                style={{
                  position: 'relative',
                  flex: '1 1 0',
                  minWidth: 2,
                  maxWidth: BAR_WIDTH_MAX,
                  height: barHeight(count, ratio),
                  border: 0,
                  padding: 0,
                  cursor: 'pointer',
                  background: densityColor(ratio, scale.flat, selected, afterPlayhead),
                  transition: 'background var(--dur-state) var(--ease-state)',
                }}
              />
            );
          })}
        </div>
        <div
          style={{
            position: 'absolute',
            left: 12,
            right: 12,
            bottom: 4,
            height: 14,
            display: 'flex',
            alignItems: 'flex-end',
            justifyContent: 'space-between',
            font: 'var(--w-regular) 11px / 14px var(--font-mono)',
            color: 'var(--text-muted)',
          }}
        >
          <span>t0</span>
          <span>t{tick} · selected</span>
          <span>t{liveTick}</span>
        </div>
      </div>
    </div>
  );
}
