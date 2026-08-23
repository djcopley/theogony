import { useStore } from '../data/store';
import type { ViewKey } from '../data/store';

/* View switch (Task 15 placeholder). Renders one `.pn-panel` per view key with just the view's
   `pn-label` heading — the real views (map/roster/log/inspector/graph/myth/levers/diff) land
   in Tasks 16–21. This proves the rail/selection wiring end to end. */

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

export function ViewSwitch() {
  const view = useStore((s) => s.selection.view);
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
