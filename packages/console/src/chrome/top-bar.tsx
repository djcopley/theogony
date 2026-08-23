import { displayPhase } from '@theogony/core';
import type { CSSProperties } from 'react';
import { useMemo, useState } from 'react';
import { api } from '../data/api';
import { computeProjections } from '../data/projections';
import { useStore } from '../data/store';
import { Glyph, SYSTEM_GLYPHS } from '../ds';

/* 44px top bar, per design-notes §1: wordmark cluster, transport, tick/phase, divergence alarm,
   spacer, cost cluster. Every cluster separated by a hairline vertical rule. */

const PHASES: {
  key: 'declaration' | 'resolution' | 'consequence';
  label: string;
  title: string;
}[] = [
  {
    key: 'declaration',
    label: 'DECLARATION',
    title: 'agents declare one action each',
  },
  {
    key: 'resolution',
    label: 'RESOLUTION',
    title: 'declarations are adjudicated against each other and the world',
  },
  {
    key: 'consequence',
    label: 'CONSEQUENCE',
    title: 'world state, power, worship and beliefs update',
  },
];

const SPEEDS: { label: '1x' | '2x' | '4x'; delayMs: number }[] = [
  { label: '1x', delayMs: 1400 },
  { label: '2x', delayMs: 700 },
  { label: '4x', delayMs: 350 },
];

// Design fixture default (design-notes §2.8/§4); kept in sync by hand with the
// `divergenceThreshold` literal in packages/server/src/http.ts's `/api/scenarios` handler.
const DIVERGENCE_THRESHOLD = 2;

function Rule() {
  return <div style={{ width: 1, alignSelf: 'stretch', background: 'var(--border-hair)' }} />;
}

/** Refusal-voice copy for the read-only-while-reviewing state (design's replay-read-only
 * pattern, adapted): one present-tense sentence explaining why, then how to undo it. */
const REVIEWING_REFUSAL =
  'Replay is read-only while the simulation is running. Return to live to step.';

export function TopBar() {
  const runId = useStore((s) => s.runId);
  const branch = useStore((s) => s.branch);
  const tick = useStore((s) => s.tick);
  const liveTick = useStore((s) => s.liveTick);
  const phase = useStore((s) => s.phase);
  const runStatus = useStore((s) => s.runStatus);
  const scenario = useStore((s) => s.scenario);
  const events = useStore((s) => s.events);
  const tokens = useStore((s) => s.tokens);
  const setSelection = useStore((s) => s.setSelection);
  const returnToLive = useStore((s) => s.returnToLive);

  const [speedIdx, setSpeedIdx] = useState(0);
  const speed = SPEEDS[speedIdx % SPEEDS.length] ?? SPEEDS[0];
  const playing = runStatus === 'active';
  const reviewing = tick < liveTick;

  const divergenceCount = useMemo(() => {
    if (!scenario || !branch) {
      return 0;
    }
    return computeProjections(scenario, events, branch, tick).divergence.total;
  }, [scenario, branch, events, tick]);

  const divergenceLit = divergenceCount >= DIVERGENCE_THRESHOLD;
  const activeDisplayPhase = phase ? displayPhase(phase) : null;

  const togglePlay = () => {
    if (!runId) {
      return;
    }
    if (playing) {
      void api.pause(runId);
    } else {
      void api.play(runId, speed?.delayMs ?? 1400);
    }
  };

  const step = () => {
    if (!runId) {
      return;
    }
    void api.step(runId);
  };

  const cycleSpeed = () => setSpeedIdx((i) => (i + 1) % SPEEDS.length);

  return (
    <div
      style={{
        height: 44,
        display: 'flex',
        alignItems: 'center',
        gap: 'var(--s-4)',
        padding: '0 var(--pad-x)',
        borderBottom: 'var(--line-1) solid var(--border-line)',
        background: 'var(--surface-panel)',
        color: 'var(--text-primary)',
      }}
    >
      {/* Wordmark cluster */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--s-3)' }}>
        <span
          style={{
            font: 'var(--w-bold) var(--size-data-s) / 1 var(--font-sans)',
            letterSpacing: '0.18em',
          }}
        >
          PANTHEON
        </span>
        <span className="pn-mono" style={{ color: 'var(--text-muted)' }}>
          {runId ?? '—'}
        </span>
      </div>

      <Rule />

      {/* Transport cluster */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--s-2)' }}>
        <button
          type="button"
          disabled
          title="Review earlier ticks with the timeline"
          style={transportButtonStyle(true)}
        >
          <Glyph name={SYSTEM_GLYPHS.rewind} size={16} title="Step back one tick" />
        </button>
        <button
          type="button"
          onClick={togglePlay}
          disabled={!runId || reviewing}
          title={reviewing ? REVIEWING_REFUSAL : 'Play / hold the run'}
          style={transportButtonStyle(!runId || reviewing)}
        >
          <Glyph name={playing ? SYSTEM_GLYPHS.pause : SYSTEM_GLYPHS.play} size={16} />
          <span>{playing ? 'hold' : 'run'}</span>
        </button>
        <button
          type="button"
          onClick={step}
          disabled={!runId || reviewing}
          title={reviewing ? REVIEWING_REFUSAL : 'Step one tick'}
          style={transportButtonStyle(!runId || reviewing)}
        >
          <Glyph name={SYSTEM_GLYPHS.step} size={16} />
        </button>
        <button
          type="button"
          onClick={cycleSpeed}
          title="Tick speed"
          className="pn-mono"
          style={transportButtonStyle(false)}
        >
          {speed?.label ?? '1x'}
        </button>
        {reviewing && (
          <button
            type="button"
            onClick={returnToLive}
            className="pn-mono"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 4,
              minHeight: 28,
              padding: '0 var(--s-3)',
              border: 'var(--line-1) solid var(--conflict-line)',
              borderRadius: 'var(--r-1)',
              background: 'var(--conflict-fill)',
              color: 'var(--conflict-hi)',
              cursor: 'pointer',
              fontSize: 'var(--size-data-s)',
            }}
          >
            reviewing t{tick} — return to live
          </button>
        )}
      </div>

      <Rule />

      {/* Tick/phase cluster */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--s-3)' }}>
        <span className="pn-mono" style={{ fontSize: 'var(--size-data-l)' }}>
          t{tick}
        </span>
        <div style={{ display: 'flex', gap: 2 }}>
          {PHASES.map((p) => {
            const lit = activeDisplayPhase === p.key;
            return (
              <span
                key={p.key}
                title={p.title}
                style={{
                  padding: '2px 8px',
                  borderRadius: 'var(--r-1)',
                  fontSize: 'var(--size-data-s)',
                  fontWeight: 'var(--w-bold)',
                  letterSpacing: '0.04em',
                  background: lit
                    ? 'color-mix(in oklab, var(--f-olympus) 30%, transparent)'
                    : 'transparent',
                  color: lit ? 'var(--text-primary)' : 'var(--text-inactive)',
                }}
              >
                {p.label}
              </span>
            );
          })}
        </div>
      </div>

      <Rule />

      {/* Divergence alarm */}
      <button
        type="button"
        title="Pantheon false-belief count against threshold"
        onClick={() => setSelection({ view: 'roster' })}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--s-2)',
          minHeight: 28,
          padding: '0 var(--s-3)',
          border: 0,
          borderRadius: 'var(--r-1)',
          cursor: 'pointer',
          background: divergenceLit ? 'var(--conflict-fill)' : 'transparent',
          color: divergenceLit ? 'var(--conflict-hi)' : 'var(--text-muted)',
        }}
      >
        <Glyph name={SYSTEM_GLYPHS.violation} size={16} />
        <span style={{ fontSize: 'var(--size-data-s)', textTransform: 'uppercase' }}>
          divergence
        </span>
        <span className="pn-mono">
          {divergenceCount}/{DIVERGENCE_THRESHOLD}
        </span>
      </button>

      <div style={{ flex: 1 }} />

      {/* Cost cluster */}
      <div
        className="pn-mono"
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'flex-end',
          fontSize: 'var(--size-data-s)',
          color: 'var(--text-muted)',
          lineHeight: 1.3,
        }}
      >
        <span>{tokens.perTick} tok/tick</span>
        <span>{tokens.total} tok run</span>
      </div>
    </div>
  );
}

function transportButtonStyle(disabled: boolean): CSSProperties {
  return {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    minWidth: 44,
    minHeight: 28,
    padding: '0 var(--s-3)',
    border: 'var(--line-1) solid var(--border-hair)',
    borderRadius: 'var(--r-1)',
    background: 'transparent',
    color: disabled ? 'var(--text-inactive)' : 'var(--text-body)',
    cursor: disabled ? 'not-allowed' : 'pointer',
    opacity: disabled ? 0.5 : 1,
    fontSize: 'var(--size-data-s)',
  };
}
