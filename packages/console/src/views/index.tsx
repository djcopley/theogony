import { useStore } from '../data/store';
import type { ViewKey } from '../data/store';
import { AgentsView } from './agents/index';
import { DiffView } from './diff';
import { GraphView } from './graph';
import { LeversView } from './levers/index';
import { LogView } from './log';
import { MapView } from './map';
import { MythView } from './myth';

/* View switch — one entry per rail destination. The roster and the agent inspector are no longer
   separate destinations: they are the two levels of `agents` (see views/agents/index.tsx). */

const VIEW_LABELS: Record<ViewKey, string> = {
  map: 'world map',
  log: 'event log',
  agents: 'agents',
  graph: 'relationship graph',
  myth: 'myth feed',
  levers: 'levers',
  diff: 'branch diff',
};

function Placeholder({ view }: { view: ViewKey }) {
  return (
    <div
      className="pn-panel pn-scroll"
      style={{
        flex: 1,
        margin: 'var(--s-4)',
        padding: 'var(--panel-pad)',
        overflow: 'auto',
      }}
    >
      <span className="pn-label">{VIEW_LABELS[view]}</span>
    </div>
  );
}

export function ViewSwitch() {
  const view = useStore((s) => s.selection.view);
  switch (view) {
    case 'map':
      return <MapView />;
    case 'log':
      return <LogView />;
    case 'agents':
      return <AgentsView />;
    case 'diff':
      return <DiffView />;
    case 'graph':
      return <GraphView />;
    case 'myth':
      return <MythView />;
    case 'levers':
      return <LeversView />;
    default:
      return <Placeholder view={view} />;
  }
}
