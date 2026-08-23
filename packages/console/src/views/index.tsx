import { useStore } from '../data/store';
import type { ViewKey } from '../data/store';
import { DiffView } from './diff';
import { InspectorView } from './inspector';
import { LeversView } from './levers/index';
import { LogView } from './log';
import { MapView } from './map';
import { MythView } from './myth';
import { RosterView } from './roster';

/* View switch. Roster, log, inspector, map, and diff (Tasks 16-19) render their real views;
   the rest (graph/myth/levers) stay Task-15 placeholders until Tasks 20-21 land. */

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
    case 'myth':
      return <MythView />;
    case 'levers':
      return <LeversView />;
    default:
      return <Placeholder view={view} />;
  }
}
