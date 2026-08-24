import type { CSSProperties } from 'react';
import { useMemo, useState } from 'react';
import { api } from '../data/api';
import type { DisplayPhase } from '../data/phase';
import { tickPhaseProgress } from '../data/phase';
import { computeProjections } from '../data/projections';
import { useStore } from '../data/store';
import { Glyph, SYSTEM_GLYPHS } from '../ds';

/* 44px top bar, per design-notes §1: wordmark cluster, transport, tick/phase, divergence alarm,
   spacer, cost cluster. Every cluster separated by a hairline vertical rule. */

const PHASES: {
  key: DisplayPhase;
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
  const playing = useStore((s) => s.playing);
  const stepping = useStore((s) => s.stepping);
  const reset = useStore((s) => s.reset);
  const scenario = useStore((s) => s.scenario);
  const events = useStore((s) => s.events);
  const tokens = useStore((s) => s.tokens);
  const setSelection = useStore((s) => s.setSelection);
  const returnToLive = useStore((s) => s.returnToLive);

  const [speedIdx, setSpeedIdx] = useState(0);
  const [resetArmed, setResetArmed] = useState(false);
  const speed = SPEEDS[speedIdx % SPEEDS.length] ?? SPEEDS[0];
  const reviewing = tick < liveTick;
  const stepLocked = !runId || reviewing || stepping || playing;

  const divergenceCount = useMemo(() => {
    if (!scenario || !branch) {
      return 0;
    }
    return computeProjections(scenario, events, branch, tick).divergence.total;
  }, [scenario, branch, events, tick]);

  const divergenceLit = divergenceCount >= DIVERGENCE_THRESHOLD;
  const phaseProgress = useMemo(
    () => tickPhaseProgress(events, branch, tick, liveTick, phase),
    [events, branch, tick, liveTick, phase],
  );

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
    if (!runId || stepLocked) {
      return;
    }
    void api.step(runId);
  };

  const newRun = () => {
    if (!runId) {
      return;
    }
    if (!resetArmed) {
      setResetArmed(true);
      return;
    }
    setResetArmed(false);
    void api.deleteRun(runId).then(() => reset());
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
        {runId && (
          <button
            type="button"
            onClick={newRun}
            onBlur={() => setResetArmed(false)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setResetArmed(false);
              }
            }}
            aria-label={
              resetArmed
                ? 'Confirm: delete this run and return to setup'
                : 'End this run and return to setup'
            }
            title={
              resetArmed
                ? 'Click again to delete this run and return to setup · Esc to keep it'
                : 'End this run and return to setup'
            }
            className={resetArmed ? 'pn-mono' : 'pn-ghost'}
            style={resetButtonStyle(resetArmed)}
          >
            <Glyph name={SYSTEM_GLYPHS.cancel} size={12} />
            {resetArmed && <span>reset run · confirm</span>}
          </button>
        )}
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
          disabled={stepLocked}
          title={
            reviewing
              ? REVIEWING_REFUSAL
              : stepping || playing
                ? 'A tick is resolving — wait for it to settle'
                : 'Step one tick'
          }
          style={transportButtonStyle(stepLocked)}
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
            const active = phaseProgress.active === p.key;
            const reached = phaseProgress.reached.has(p.key);
            return (
              <span
                key={p.key}
                title={p.title}
                data-phase-state={active ? 'active' : reached ? 'complete' : 'pending'}
                style={{
                  padding: '2px 8px',
                  borderRadius: 'var(--r-1)',
                  fontSize: 'var(--size-data-s)',
                  fontWeight: 'var(--w-bold)',
                  letterSpacing: '0.04em',
                  background: active
                    ? 'color-mix(in oklab, var(--f-olympus) 30%, transparent)'
                    : reached
                      ? 'var(--surface-selected)'
                      : 'transparent',
                  color: active
                    ? 'var(--text-primary)'
                    : reached
                      ? 'var(--text-body)'
                      : 'var(--text-inactive)',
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
        <span>{formatTokens(tokens.perTick)} tokens/tick</span>
        <span>{formatTokens(tokens.total)} tokens run</span>
      </div>
    </div>
  );
}

function formatTokens(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${trimZero(value / 1_000_000)}M`;
  if (abs >= 1_000) return `${trimZero(value / 1_000)}k`;
  return String(value);
}

function trimZero(value: number): string {
  return value.toFixed(1).replace(/\.0$/, '');
}

function resetButtonStyle(armed: boolean): CSSProperties {
  return {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    height: 20,
    padding: armed ? '0 var(--s-2)' : 0,
    width: armed ? undefined : 20,
    justifyContent: 'center',
    border: `var(--line-1) solid ${armed ? 'var(--conflict-line)' : 'transparent'}`,
    borderRadius: 'var(--r-1)',
    background: armed ? 'var(--conflict-fill)' : 'transparent',
    ...(armed ? { color: 'var(--conflict-hi)' } : {}),
    cursor: 'pointer',
    fontSize: 'var(--size-data-s)',
    whiteSpace: 'nowrap',
    transition:
      'color var(--dur-state) var(--ease-state), background var(--dur-state) var(--ease-state), border-color var(--dur-state) var(--ease-state)',
  };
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
