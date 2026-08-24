import { useMemo, useState } from 'react';
import { computeProjections } from '../../data/projections';
import { refForEventId } from '../../data/records';
import { useStore } from '../../data/store';
import { deriveIntents } from './intent-arrows';
import { locationPositions } from './plate';
import { Plate } from './plate';
import { SidePanel } from './side-panel';

/* World map view, per design-notes §2.1: two-column grid, `1fr` plate + `320px` side panel.
   The map plate carries the intent overlay — Spec §B3.2, "the single most important feature of
   this screen" — so most of the real work lives in intent-arrows.tsx/plate.tsx; this file is
   just the data-fetch + layout shell, following the same store-reading pattern as roster/log. */

export function MapView() {
  const scenario = useStore((s) => s.scenario);
  const events = useStore((s) => s.events);
  const branch = useStore((s) => s.branch);
  const tick = useStore((s) => s.tick);
  const liveTick = useStore((s) => s.liveTick);
  const selection = useStore((s) => s.selection);
  const setSelection = useStore((s) => s.setSelection);
  const openAgent = useStore((s) => s.openAgent);
  const openEventInLog = useStore((s) => s.openEventInLog);
  const motion = useStore((s) => s.prefs.motion);

  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [showIntentOverlay, setShowIntentOverlay] = useState(true);
  const [showMortalDensity, setShowMortalDensity] = useState(true);

  const branchEvents = useMemo(() => events.filter((e) => e.branchId === branch), [events, branch]);

  const data = useMemo(() => {
    if (!scenario || !branch) {
      return null;
    }
    const proj = computeProjections(scenario, events, branch, tick);
    const prevProj = computeProjections(scenario, events, branch, Math.max(0, tick - 1));
    const positions = locationPositions(scenario.locations);
    const intents = deriveIntents(branchEvents, tick, proj.world, prevProj.world);
    return { proj, prevProj, positions, intents };
  }, [scenario, branch, events, branchEvents, tick]);

  if (!scenario || !branch || !data) {
    return (
      <div
        className="pn-panel"
        style={{ flex: 1, margin: 'var(--s-4)', padding: 'var(--panel-pad)' }}
      >
        <span className="pn-label">world map</span>
      </div>
    );
  }

  const { proj, prevProj, positions, intents } = data;

  return (
    <div
      style={{
        flex: 1,
        margin: 'var(--s-4)',
        display: 'grid',
        gridTemplateColumns: '1fr 320px',
        gap: 'var(--s-4)',
        minHeight: 0,
      }}
    >
      <Plate
        scenario={scenario}
        world={proj.world}
        events={branchEvents}
        intents={intents}
        positions={positions}
        expanded={expanded}
        selectedPlace={selection.place}
        onSelectPlace={(id) => {
          setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));
          setSelection({ place: id });
        }}
        onClearSelection={() => setSelection({ place: null })}
        onSelectAgent={openAgent}
        showIntentOverlay={showIntentOverlay}
        showMortalDensity={showMortalDensity}
        onToggleIntentOverlay={() => setShowIntentOverlay((v) => !v)}
        onToggleMortalDensity={() => setShowMortalDensity((v) => !v)}
        pastTick={tick < liveTick}
        tick={tick}
        liveTick={liveTick}
        motion={motion}
      />
      <SidePanel
        scenario={scenario}
        world={proj.world}
        prevWorld={prevProj.world}
        worship={proj.worship}
        prevWorship={prevProj.worship}
        intents={intents}
        selectedPlace={selection.place}
        tick={tick}
        onSelectAgent={openAgent}
        onSelectIntent={(eventId) => openEventInLog(refForEventId(eventId))}
      />
    </div>
  );
}
