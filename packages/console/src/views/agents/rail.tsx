import type { AgentState } from '@theogony/core';
import { useMemo } from 'react';
import { computeProjections } from '../../data/projections';
import { useStore } from '../../data/store';
import { PossessLever, WhisperLever } from '../levers/composer';
import { AgentPortrait } from './portrait';

/* Right rail (240–300px column of the agents view's detail level), per design-notes §2.3: portrait placeholder, at-a-glance key/values, and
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
        minWidth: 0,
        borderLeft: 'var(--line-1) solid var(--border-line)',
        background: 'var(--surface-panel)',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'auto',
      }}
    >
      <div
        style={{
          height: 34,
          flex: '0 0 auto',
          display: 'flex',
          alignItems: 'center',
          padding: '0 var(--panel-pad)',
          borderBottom: 'var(--line-1) solid var(--border-hair)',
        }}
      >
        <span className="pn-label">portrait</span>
      </div>
      <div
        style={{
          margin: 'var(--panel-pad)',
          flex: '1 0 auto',
          /* Portrait plates are photographs of standing figures and busts: a 2:3 plate holds
             one without cropping the head or the feet off, and tracks the rail's width. */
          aspectRatio: '2 / 3',
          minHeight: 240,
          display: 'flex',
        }}
      >
        <AgentPortrait agentId={agent.id} name={agent.name} />
      </div>

      <div style={{ padding: '0 var(--panel-pad) var(--panel-pad)', flex: '0 0 auto' }}>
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
          flex: '0 0 auto',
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
