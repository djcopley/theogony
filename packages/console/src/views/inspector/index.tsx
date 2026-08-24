import { displayPhase } from '@theogony/core';
import { useMemo } from 'react';
import { computeProjections } from '../../data/projections';
import { useStore } from '../../data/store';
import type { Faction } from '../../ds';
import { AgentBadge, DEITY_GLYPHS, powerLevel } from '../../ds';
import { InspectorRail } from './rail';
import { BeliefsTab } from './tabs-beliefs';
import { ContextTab } from './tabs-context';
import { InboxTab } from './tabs-inbox';
import { IntentTab } from './tabs-intent';
import { LedgerTab } from './tabs-ledger';
import { ReasoningTab } from './tabs-reasoning';
import { TrustTab } from './tabs-trust';

/* Agent inspector — design-notes §2.3: the console's deep-dive surface, and the only screen that
   renders an agent's exact assembled prompt (Spec §B3.4). Two-column grid: `1fr` main + `300px`
   right rail. Seven tabs, underline colored by the selected agent's faction. */

const TABS = [
  { key: 'context', label: 'Assembled context' },
  { key: 'reasoning', label: 'Reasoning' },
  { key: 'intent', label: 'Intent & tools' },
  { key: 'beliefs', label: 'Beliefs' },
  { key: 'inbox', label: 'Inbox' },
  { key: 'trust', label: 'Trust & oaths' },
  { key: 'ledger', label: 'Ledger' },
] as const;

type TabKey = (typeof TABS)[number]['key'];

export function InspectorView() {
  const scenario = useStore((s) => s.scenario);
  const events = useStore((s) => s.events);
  const branch = useStore((s) => s.branch);
  const tick = useStore((s) => s.tick);
  const phase = useStore((s) => s.phase);
  const runId = useStore((s) => s.runId);
  const selectedAgent = useStore((s) => s.selection.agent);
  const selectedTab = useStore((s) => s.selection.tab);
  const setSelection = useStore((s) => s.setSelection);

  const proj = useMemo(() => {
    if (!scenario || !branch) return null;
    return computeProjections(scenario, events, branch, tick);
  }, [scenario, events, branch, tick]);

  if (!selectedAgent || !proj || !runId || !branch) {
    return (
      <div
        className="pn-panel"
        style={{
          flex: 1,
          margin: 'var(--s-4)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--text-muted)',
        }}
      >
        select an agent — roster or map
      </div>
    );
  }

  const agent = proj.world.agents[selectedAgent];
  if (!agent) {
    return (
      <div
        className="pn-panel"
        style={{
          flex: 1,
          margin: 'var(--s-4)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--text-muted)',
        }}
      >
        select an agent — roster or map
      </div>
    );
  }

  const tab: TabKey = (TABS.find((t) => t.key === selectedTab)?.key ?? 'context') as TabKey;
  const glyph = DEITY_GLYPHS[selectedAgent]?.glyph;
  const faction = agent.faction as Faction;
  const branchEvents = events.filter((e) => e.branchId === branch);
  const beliefs = proj.beliefs[selectedAgent] ?? [];

  return (
    <div
      className="pn-panel"
      style={{
        flex: 1,
        margin: 'var(--s-4)',
        display: 'grid',
        gridTemplateColumns: '1fr 300px',
        minHeight: 0,
        overflow: 'hidden',
      }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, overflow: 'hidden' }}>
        {/* Header: 44px */}
        <div
          style={{
            minHeight: 44,
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--s-3)',
            padding: '0 var(--pad-x)',
            borderBottom: 'var(--line-1) solid var(--border-hair)',
          }}
        >
          <AgentBadge
            name={agent.name}
            domain={agent.domain}
            faction={faction}
            power={powerLevel(agent.power)}
            size="row"
            showDomain
            {...(glyph ? { glyph } : {})}
          />
          <span className="pn-mono" style={{ color: 'var(--text-muted)' }}>
            agent_{selectedAgent}
          </span>
          <div style={{ flex: 1 }} />
          <span className="pn-mono" style={{ color: 'var(--text-muted)' }}>
            {agent.modelTier}
          </span>
          <span className="pn-mono" style={{ color: 'var(--text-body)' }}>
            t{tick}
            {phase ? ` · ${displayPhase(phase)}` : ''}
          </span>
        </div>

        {/* Tab strip */}
        <div
          style={{
            display: 'flex',
            padding: '0 var(--pad-x)',
            borderBottom: 'var(--line-1) solid var(--border-hair)',
          }}
        >
          {TABS.map((t) => {
            const active = t.key === tab;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setSelection({ tab: t.key })}
                style={{
                  background: 'none',
                  border: 0,
                  borderBottom: `2px solid ${active ? `var(--f-${faction})` : 'transparent'}`,
                  padding: 'var(--s-3) var(--s-3)',
                  color: active ? 'var(--text-primary)' : 'var(--text-muted)',
                  fontWeight: active ? 'var(--w-bold)' : 'var(--w-regular)',
                  fontSize: 'var(--size-data-m)',
                  cursor: 'pointer',
                }}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        {/* Tab body */}
        <div
          className="pn-scroll"
          style={{ flex: 1, overflow: 'auto', background: 'var(--surface-canvas)' }}
        >
          {tab === 'context' && (
            <ContextTab
              runId={runId}
              branch={branch}
              agent={selectedAgent}
              tick={tick}
              beliefs={beliefs}
              world={proj.world}
            />
          )}
          {tab === 'reasoning' && (
            <ReasoningTab runId={runId} branch={branch} agent={selectedAgent} tick={tick} />
          )}
          {tab === 'intent' && (
            <IntentTab agent={selectedAgent} tick={tick} phase={phase} events={branchEvents} />
          )}
          {tab === 'beliefs' && <BeliefsTab beliefs={beliefs} world={proj.world} />}
          {tab === 'inbox' && (
            <InboxTab agent={selectedAgent} tick={tick} events={branchEvents} world={proj.world} />
          )}
          {tab === 'trust' && (
            <TrustTab agent={selectedAgent} trust={proj.trust} world={proj.world} />
          )}
          {tab === 'ledger' && (
            <LedgerTab agent={selectedAgent} tick={tick} events={branchEvents} />
          )}
        </div>
      </div>

      <InspectorRail agent={agent} />
    </div>
  );
}
