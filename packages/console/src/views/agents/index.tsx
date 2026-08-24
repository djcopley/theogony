import { useMemo } from 'react';
import { computeProjections } from '../../data/projections';
import { useStore } from '../../data/store';
import { AgentDetail } from './detail';
import { InspectorRail } from './rail';
import { AgentSwitcher } from './switcher';
import { AgentTable } from './table';

/* Agents view — one rail entry, two levels.

   The roster and the agent inspector used to be separate rail destinations, which meant picking a
   god off the table was a jump to a different screen and getting back was a second jump. They are
   the same workflow, so they are now one view: `selection.level === 'list'` is the table,
   `'detail'` is one agent, and the detail keeps the whole pantheon in a left switcher column so
   moving between gods never leaves the level. Esc walks back up (see App's key handler). */

export function AgentsView() {
  const scenario = useStore((s) => s.scenario);
  const events = useStore((s) => s.events);
  const branch = useStore((s) => s.branch);
  const tick = useStore((s) => s.tick);
  const phase = useStore((s) => s.phase);
  const runId = useStore((s) => s.runId);
  const level = useStore((s) => s.selection.level);
  const selectedAgent = useStore((s) => s.selection.agent);

  const proj = useMemo(() => {
    if (!scenario || !branch) {
      return null;
    }
    return computeProjections(scenario, events, branch, tick);
  }, [scenario, events, branch, tick]);

  const agent = selectedAgent && proj ? proj.world.agents[selectedAgent] : undefined;

  if (level !== 'detail' || !agent || !proj || !runId || !branch) {
    return <AgentTable />;
  }

  return (
    <div
      className="pn-panel"
      style={{
        flex: 1,
        margin: 'var(--s-4)',
        overflow: 'hidden',
        display: 'grid',
        gridTemplateColumns: 'minmax(190px, 232px) minmax(0, 1fr) minmax(240px, 300px)',
        minHeight: 0,
      }}
    >
      <AgentSwitcher world={proj.world} divergence={proj.divergence.perAgent} />
      <AgentDetail
        agent={agent}
        world={proj.world}
        proj={proj}
        runId={runId}
        branch={branch}
        tick={tick}
        phase={phase}
      />
      <InspectorRail agent={agent} />
    </div>
  );
}
