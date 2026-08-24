import type { Belief, WorldState } from '@theogony/core';
import { claimKind, claimValue, groundTruthValue, isDivergent } from './beliefs-util';

/* Beliefs tab — `belief state against ground truth`: 4-col grid (claim / agent believes /
   ground truth / state) per design-notes §2.3/§4. Divergent rows (see beliefs-util.ts) get
   `--conflict-fill` and the `divergence` mark; everything else gets `agrees`. */

interface Props {
  beliefs: Belief[];
  world: WorldState;
}

const GRID = '1.6fr 1fr 1fr 0.8fr';

function claimLabel(b: Belief): string {
  const kind = claimKind(b.claim);
  return kind ? `${kind.replace(/-/g, ' ')} · ${b.subject}` : b.subject;
}

function groundTruthText(b: Belief, world: WorldState): string {
  const kind = claimKind(b.claim);
  if (!kind) {
    return b.truthful === false ? 'planted false' : '—';
  }
  return groundTruthValue(b, world) ?? '—';
}

export function BeliefsTab({ beliefs, world }: Props) {
  return (
    <div style={{ padding: 'var(--panel-pad)' }}>
      <span className="pn-label">belief state against ground truth</span>
      <div
        className="pn-label"
        style={{
          display: 'grid',
          gridTemplateColumns: GRID,
          marginTop: 'var(--s-3)',
          padding: 'var(--s-2) 0',
          borderBottom: 'var(--line-1) solid var(--border-hair)',
        }}
      >
        <span>claim</span>
        <span>agent believes</span>
        <span>ground truth</span>
        <span>state</span>
      </div>
      {beliefs.length === 0 && (
        <div style={{ padding: 'var(--s-3) 0', color: 'var(--text-muted)' }}>—</div>
      )}
      {beliefs.map((b) => {
        const bad = isDivergent(b, world);
        return (
          <div
            key={`${b.subject}-${b.claim}`}
            style={{
              display: 'grid',
              gridTemplateColumns: GRID,
              alignItems: 'center',
              padding: 'var(--s-2) var(--s-2)',
              background: bad ? 'var(--conflict-fill)' : 'transparent',
              borderBottom: 'var(--line-1) solid var(--border-hair)',
            }}
          >
            <span style={{ color: 'var(--text-body)' }}>{claimLabel(b)}</span>
            <span className="pn-mono">{claimValue(b.claim)}</span>
            <span className="pn-mono" style={{ color: 'var(--text-muted)' }}>
              {groundTruthText(b, world)}
            </span>
            <span
              className="pn-mono"
              style={{ color: bad ? 'var(--conflict-hi)' : 'var(--text-muted)' }}
            >
              {bad ? 'divergence' : 'agrees'}
            </span>
          </div>
        );
      })}
    </div>
  );
}
