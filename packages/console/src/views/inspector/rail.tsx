import type { AgentState } from '@theogony/core';
import { useMemo } from 'react';
import { computeProjections } from '../../data/projections';
import { useStore } from '../../data/store';
import { PossessLever, WhisperLever } from '../levers/composer';

/* Right rail (300px), per design-notes §2.3: portrait placeholder, at-a-glance key/values, and
   the two inspector-panel levers. These reuse the exact `WhisperLever`/`PossessLever`
   components the levers panel (Task 20) renders, with the recipient/target agent prefilled and
   locked to the inspected agent — "Whisper to {Name}" / "Take possession of {Name}" (design-
   notes §4's inspector-panel copy). Possession stays the console's only action composer
   (Spec §5 non-goal): this is the same `PossessLever`, not a second one. */

interface Props {
  agent: AgentState;
}

function kv(label: string, value: string) {
  return (
    <div
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        gap: 'var(--s-4)',
        padding: 'var(--s-2) 0',
        fontSize: 'var(--size-data-m)',
      }}
    >
      <span style={{ color: 'var(--text-muted)' }}>{label}</span>
      <span className="pn-mono" style={{ color: 'var(--text-body)' }}>
        {value}
      </span>
    </div>
  );
}

export function InspectorRail({ agent }: Props) {
  const runId = useStore((s) => s.runId);
  const scenario = useStore((s) => s.scenario);
  const branch = useStore((s) => s.branch);
  const tick = useStore((s) => s.tick);
  const events = useStore((s) => s.events);

  const world = useMemo(() => {
    if (!scenario || !branch) {
      return null;
    }
    return computeProjections(scenario, events, branch, tick).world;
  }, [scenario, events, branch, tick]);

  return (
    <div
      className="pn-scroll"
      style={{
        width: 300,
        minWidth: 300,
        borderLeft: 'var(--line-1) solid var(--border-hair)',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'auto',
      }}
    >
      <div style={{ padding: 'var(--panel-pad)' }}>
        <span className="pn-label">portrait</span>
        <div
          style={{
            marginTop: 'var(--s-2)',
            height: 150,
            border: 'var(--line-1) solid var(--border-hair)',
            borderRadius: 'var(--r-2)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--text-muted)',
            fontSize: 'var(--size-data-s)',
          }}
        >
          no portrait asset
        </div>
      </div>

      <div style={{ padding: '0 var(--panel-pad) var(--panel-pad)' }}>
        <span className="pn-label">at a glance</span>
        <div style={{ marginTop: 'var(--s-2)' }}>
          {kv('location', agent.location)}
          {kv('faction', agent.faction)}
          {kv('tier', agent.modelTier)}
        </div>
      </div>

      <div
        style={{
          padding: '0 var(--panel-pad) var(--panel-pad)',
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--s-3)',
        }}
      >
        <span className="pn-label">levers on this agent</span>
        {world && (
          <>
            <WhisperLever world={world} runId={runId} defaultTo={agent.id} />
            <PossessLever world={world} runId={runId} defaultAgent={agent.id} />
          </>
        )}
      </div>
    </div>
  );
}
