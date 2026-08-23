import type { AgentState } from '@theogony/core';
import { InterventionControl } from '../../ds';

/* Right rail (300px), per design-notes §2.3: portrait placeholder, at-a-glance key/values, and
   the two inspector-panel levers. Both levers render `blocked` with the stated reason until
   Task 20 wires the intervention client — the props/copy here are already final, only the
   handlers change. */

interface Props {
  agent: AgentState;
}

const BLOCKED_REASON = 'levers arrive with the intervention panel';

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
        <InterventionControl
          label={`Whisper to ${agent.name}`}
          glyph="caduceus"
          tone="caution"
          state="blocked"
          blockedReason={BLOCKED_REASON}
          consequence={`${agent.name} receives one message this tick from a sender of your choosing. The message is marked operator-injected in the inspector, and nowhere else.`}
        />
        <InterventionControl
          label={`Take possession of ${agent.name}`}
          glyph="eye-target"
          tone="violating"
          state="blocked"
          blockedReason={BLOCKED_REASON}
          consequence={`The console becomes ${agent.name}'s action composer for one tick. Every other agent still reads the action as ${agent.name}'s own. Irreversible.`}
        />
      </div>
    </div>
  );
}
