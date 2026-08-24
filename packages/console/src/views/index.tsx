import { useStore } from '../data/store';
import type { ViewKey } from '../data/store';
import { DiffView } from './diff';
import { GraphView } from './graph';
import { InspectorView } from './inspector';
import { LeversView } from './levers/index';
import { LogView } from './log';
import { MapView } from './map';
import { MythView } from './myth';
import { RosterView } from './roster';

/* View switch. Every view now renders its real implementation (Task 21 lands the last one,
   the relationship graph). */

const VIEW_LABELS: Record<ViewKey, string> = {
  map: 'world map',
  roster: 'roster',
  log: 'event log',
  inspector: 'agent inspector',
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
    case 'roster':
      return <RosterView />;
    case 'log':
      return <LogView />;
    case 'inspector':
      return <InspectorView />;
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
