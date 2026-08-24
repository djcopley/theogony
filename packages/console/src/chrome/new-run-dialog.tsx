import { useEffect, useState } from 'react';
import { api } from '../data/api';
import { useStore } from '../data/store';
import { Glyph, InterventionControl, SYSTEM_GLYPHS } from '../ds';
import type { LeverState } from '../ds';

/* Discard-run dialog, per the design's `resetOpen` overlay: a scrim, a titled card naming what
   is being thrown away, the itemised loss table, and the same `InterventionControl` every other
   irreversible action wears — armed first, committed second, in the `violating` tone. */

interface Props {
  onClose: () => void;
}

function formatTokens(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) {
    return `${trimZero(value / 1_000_000)}M tokens`;
  }
  if (abs >= 1_000) {
    return `${trimZero(value / 1_000)}k tokens`;
  }
  return `${value} tokens`;
}

function trimZero(value: number): string {
  return value.toFixed(1).replace(/\.0$/, '');
}

export function NewRunDialog({ onClose }: Props) {
  const runId = useStore((s) => s.runId);
  const branch = useStore((s) => s.branch);
  const liveTick = useStore((s) => s.liveTick);
  const events = useStore((s) => s.events);
  const branches = useStore((s) => s.branches);
  const tokens = useStore((s) => s.tokens);
  const reset = useStore((s) => s.reset);

  const [lever, setLever] = useState<LeverState>('idle');
  const [error, setError] = useState<string | undefined>(undefined);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const branchEvents = events.filter((e) => e.branchId === branch);
  const interventions = branchEvents.filter((e) => e.intervention).length;
  const forks = branches.filter((b) => b.parentBranchId !== null);

  const loss: { label: string; value: string }[] = [
    { label: 'ticks elapsed', value: `t${liveTick}` },
    { label: 'events recorded', value: events.length.toLocaleString() },
    { label: 'operator interventions', value: String(interventions) },
    {
      label: 'forks',
      value:
        forks.length === 0 ? 'none' : forks.map((f) => `${f.name} @t${f.forkTick}`).join(' · '),
    },
    { label: 'spend', value: formatTokens(tokens.total) },
  ];

  const commit = () => {
    if (!runId) {
      return;
    }
    setLever('committing');
    void api
      .deleteRun(runId)
      .then(() => {
        reset();
        onClose();
      })
      .catch(() => {
        setLever('armed');
        setError('The run could not be discarded. The server still holds it — try again.');
      });
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 40,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'color-mix(in oklab, #000 62%, transparent)',
      }}
    >
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: the scrim is a pointer-only dismiss; Escape is bound on the dialog itself. */}
      <div
        data-testid="new-run-scrim"
        onClick={onClose}
        style={{ position: 'absolute', inset: 0 }}
      />
      <dialog
        open
        aria-modal="true"
        aria-label="new simulation"
        style={{
          margin: 0,
          padding: 0,
          color: 'var(--text-body)',
          position: 'relative',
          width: 520,
          maxWidth: 'calc(100% - 48px)',
          background: 'var(--surface-panel)',
          border: 'var(--line-1) solid var(--border-line)',
          borderRadius: 'var(--r-3)',
          boxShadow: 'var(--shadow-overlay)',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 'var(--s-4)',
            height: 34,
            padding: '0 var(--s-6)',
            borderBottom: 'var(--line-1) solid var(--border-hair)',
          }}
        >
          <span className="pn-label">new simulation</span>
          <button
            type="button"
            onClick={onClose}
            title="Keep the current run"
            aria-label="Keep the current run"
            className="pn-ghost"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 22,
              height: 22,
              background: 'transparent',
              border: 0,
              borderRadius: 'var(--r-1)',
              cursor: 'pointer',
            }}
          >
            <Glyph name={SYSTEM_GLYPHS.cancel} size={12} />
          </button>
        </div>

        <div
          style={{
            padding: 'var(--s-6)',
            display: 'flex',
            flexDirection: 'column',
            gap: 'var(--s-5)',
          }}
        >
          <span
            style={{
              font: 'var(--w-bold) var(--size-h3) / var(--lh-h3) var(--font-sans)',
              color: 'var(--text-primary)',
            }}
          >
            Discard {runId ?? 'this run'} and configure a new one
          </span>
          <span
            style={{
              fontSize: 'var(--size-data-m)',
              lineHeight: 'var(--lh-data-m)',
              color: 'var(--text-muted)',
              textWrap: 'pretty',
            }}
          >
            The run is discarded whole: world state, beliefs, oaths, the myth feed and every fork.
            Nothing is carried into the next run.
          </span>
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              border: 'var(--line-1) solid var(--border-hair)',
              borderRadius: 'var(--r-2)',
            }}
          >
            {loss.map((r) => (
              <div
                key={r.label}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 'var(--s-5)',
                  padding: 'var(--s-3) var(--s-5)',
                  borderBottom: 'var(--line-1) solid var(--border-hair)',
                }}
              >
                <span style={{ fontSize: 'var(--size-data-m)', color: 'var(--text-muted)' }}>
                  {r.label}
                </span>
                <span
                  className="pn-mono"
                  style={{ fontSize: 'var(--size-data-m)', color: 'var(--text-primary)' }}
                >
                  {r.value}
                </span>
              </div>
            ))}
          </div>
          <InterventionControl
            label={`Discard ${runId ?? 'this run'} and start over`}
            glyph={SYSTEM_GLYPHS.violation ?? 'split-cross'}
            tone="violating"
            state={lever}
            cost={[{ label: 'this run', value: 'unrecoverable', tone: 'conflict' }]}
            consequence="The simulation stops at the current tick and the console returns to run configuration. Irreversible: discarded runs cannot be replayed or forked."
            onArm={() => setLever('armed')}
            onCancel={() => {
              setLever('idle');
              setError(undefined);
            }}
            onCommit={commit}
            error={error}
          />
        </div>
      </dialog>
    </div>
  );
}
