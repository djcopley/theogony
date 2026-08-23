import { Glyph, SYSTEM_GLYPHS } from './glyph';

/* A human lever. Every intervention wears the same shape, so an operator never
   has to work out what kind of control they are looking at: glyph + verb, then
   cost and consequence, then commit. Cost and consequence are ALWAYS visible
   before the commit — arming is a separate, reversible step.

   Ported from design/_ds/_ds_bundle.js (components/controls/InterventionControl.jsx). */

export type LeverTone = 'neutral' | 'caution' | 'violating';
export type LeverState = 'idle' | 'armed' | 'committing' | 'committed' | 'blocked';

interface LeverToneStyle {
  fg: string;
  line: string;
  fill: string;
  accent: string;
}

const LEVER_TONE: Record<LeverTone, LeverToneStyle> = {
  neutral: {
    fg: 'var(--text-primary)',
    line: 'var(--border-strong)',
    fill: 'var(--surface-raised)',
    accent: 'var(--f-olympus-hi)',
  },
  caution: {
    fg: 'var(--pending-hi)',
    line: 'var(--pending-line)',
    fill: 'var(--pending-fill)',
    accent: 'var(--pending-hi)',
  },
  violating: {
    fg: 'var(--conflict-hi)',
    line: 'var(--conflict-line)',
    fill: 'var(--conflict-fill)',
    accent: 'var(--conflict-hi)',
  },
};

export interface InterventionCost {
  label: string;
  value: string | number;
  tone?: 'conflict' | 'pending';
}

export interface InterventionControlProps {
  label: string;
  glyph?: string;
  cost?: InterventionCost[];
  consequence?: string;
  tone?: LeverTone;
  state?: LeverState;
  disabled?: boolean;
  blockedReason?: string;
  onArm?: () => void;
  onCommit?: () => void;
  onCancel?: () => void;
  hint?: string | undefined;
  /** Additive (not part of the design bundle's original contract, same pattern as EventRow's
   * `interference` prop): an inline refusal-voice error line shown in the armed body when a
   * commit fails and the control drops back to `armed` rather than advancing to `committed`
   * (Task 20's "Errors -> back to armed with an inline error line" rule). */
  error?: string | undefined;
}

export function InterventionControl({
  label,
  glyph = SYSTEM_GLYPHS.oath,
  cost = [],
  consequence,
  tone = 'neutral',
  state = 'idle',
  disabled = false,
  blockedReason,
  onArm,
  onCommit,
  onCancel,
  hint,
  error,
}: InterventionControlProps) {
  const t = LEVER_TONE[tone] ?? LEVER_TONE.neutral;
  const armed = state === 'armed';
  const committed = state === 'committed';
  const committing = state === 'committing';
  const blocked = state === 'blocked' || disabled;

  return (
    <div
      style={{
        border: `var(--line-1) solid ${armed ? t.line : 'var(--border-line)'}`,
        borderRadius: 'var(--r-2)',
        background: armed ? t.fill : 'var(--surface-panel)',
        opacity: blocked ? 0.55 : 1,
        transition:
          'background var(--dur-state) var(--ease-state), border-color var(--dur-state) var(--ease-state)',
      }}
    >
      <button
        type="button"
        disabled={blocked || committed}
        onClick={armed ? onCancel : onArm}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--gap-inline)',
          width: '100%',
          minHeight: 'var(--row-h-lg)',
          padding: 'var(--s-2) var(--pad-x)',
          background: 'transparent',
          border: 0,
          borderRadius: 'var(--r-2)',
          color: committed ? 'var(--upheld-hi)' : t.fg,
          font: 'var(--w-bold) var(--font-size-row) / var(--line-height-row) var(--font-sans)',
          textAlign: 'left',
          cursor: blocked || committed ? 'not-allowed' : 'pointer',
        }}
      >
        <Glyph name={committed ? SYSTEM_GLYPHS.upheld : glyph} size={16} />
        <span style={{ flex: 1 }}>{label}</span>
        <span
          className="pn-mono"
          style={{
            fontSize: 'var(--size-data-s)',
            color: 'var(--text-muted)',
            letterSpacing: 'var(--track-label)',
            textTransform: 'uppercase',
          }}
        >
          {blocked
            ? 'blocked'
            : committed
              ? 'committed'
              : committing
                ? 'committing…'
                : armed
                  ? 'armed'
                  : 'arm'}
        </span>
      </button>
      {(armed || committing) && (
        <div
          style={{
            borderTop: `var(--line-1) solid ${t.line}`,
            padding: 'var(--s-3) var(--pad-x) var(--s-4)',
            display: 'flex',
            flexDirection: 'column',
            gap: 'var(--s-3)',
          }}
        >
          {cost.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <span className="pn-label">Cost</span>
              {cost.map((c) => (
                <div
                  key={c.label}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: 'var(--s-4)',
                    fontSize: 'var(--size-data-m)',
                    color: 'var(--text-body)',
                  }}
                >
                  <span>{c.label}</span>
                  <span
                    className="pn-mono"
                    style={{
                      color:
                        c.tone === 'conflict'
                          ? 'var(--conflict-hi)'
                          : c.tone === 'pending'
                            ? 'var(--pending-hi)'
                            : 'var(--text-primary)',
                    }}
                  >
                    {c.value}
                  </span>
                </div>
              ))}
            </div>
          )}
          {consequence && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <span className="pn-label">Consequence</span>
              <span
                style={{
                  fontSize: 'var(--size-data-m)',
                  color: 'var(--text-body)',
                  textWrap: 'pretty',
                }}
              >
                {consequence}
              </span>
            </div>
          )}
          {error && (
            <div
              className="pn-mono"
              style={{ fontSize: 'var(--size-data-s)', color: 'var(--conflict-hi)' }}
            >
              {error}
            </div>
          )}
          <div style={{ display: 'flex', gap: 'var(--s-3)' }}>
            <button
              type="button"
              onClick={onCommit}
              disabled={committing}
              style={{
                flex: 1,
                minHeight: 26,
                background: `color-mix(in oklab, ${t.accent} 22%, transparent)`,
                border: `var(--line-1) solid ${t.accent}`,
                borderRadius: 'var(--r-1)',
                color: t.accent,
                font: 'var(--w-bold) var(--size-data-m) / 1 var(--font-sans)',
                cursor: committing ? 'progress' : 'pointer',
              }}
            >
              {committing ? 'Committing…' : 'Commit'}
            </button>
            <button
              type="button"
              onClick={onCancel}
              style={{
                minHeight: 26,
                padding: '0 var(--s-5)',
                background: 'transparent',
                border: 'var(--line-1) solid var(--border-strong)',
                borderRadius: 'var(--r-1)',
                color: 'var(--text-body)',
                font: 'var(--w-regular) var(--size-data-m) / 1 var(--font-sans)',
                cursor: 'pointer',
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
      {(hint || blockedReason) && !armed && (
        <div
          style={{
            padding: '0 var(--pad-x) var(--s-3)',
            fontSize: 'var(--size-data-s)',
            color: blockedReason ? 'var(--conflict-hi)' : 'var(--text-muted)',
          }}
        >
          {blockedReason || hint}
        </div>
      )}
    </div>
  );
}
