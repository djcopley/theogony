import { useEffect, useRef } from 'react';
import { Banner } from './chrome/banner';
import { Rail } from './chrome/rail';
import { Timeline } from './chrome/timeline';
import { TopBar } from './chrome/top-bar';
import { api } from './data/api';
import { adoptRun } from './data/boot';
import type { RunSocket } from './data/socket';
import { connectRunSocket } from './data/socket';
import { useStore } from './data/store';
import { RecordDrawer } from './views/detail/drawer';
import { EmptyView } from './views/empty';
import { ViewSwitch } from './views/index';

/* Root app shell (design-notes §1): 4-row grid `44px auto 1fr 86px` — top bar / banner /
   main region (rail + content) / bottom timeline scrubber (Task 19). Boots by asking the
   server if a run already exists; if so it adopts the latest and opens the WS feed, otherwise
   it shows the empty-state run configurator. */

export function App() {
  const runId = useStore((s) => s.runId);
  const branch = useStore((s) => s.branch);
  const prefs = useStore((s) => s.prefs);
  const applyEvents = useStore((s) => s.applyEvents);
  const applyStatus = useStore((s) => s.applyStatus);

  const socketRef = useRef<RunSocket | null>(null);

  // Esc unwinds one layer of depth at a time: the record drawer's stack first, then the agents
  // view's detail level. Bound once at the window so it works from any surface, and read through
  // `getState` so the handler never needs re-binding on a selection change.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') {
        return;
      }
      const state = useStore.getState();
      if (state.detail.length > 0) {
        state.popRecord();
        return;
      }
      if (state.selection.view === 'agents' && state.selection.level === 'detail') {
        state.backToAgentList();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  // Boot: adopt the latest existing run, if any.
  useEffect(() => {
    let cancelled = false;
    void api.listRuns().then(async (runs) => {
      if (cancelled || runs.length === 0) {
        return;
      }
      const latest = runs[runs.length - 1];
      if (latest) {
        await adoptRun(latest.runId);
      }
    });
    return () => {
      cancelled = true;
    };
    // Boot effect: intentionally runs once.
  }, []);

  // Once a run is adopted, open (or re-open, on branch switch) the WS feed.
  useEffect(() => {
    socketRef.current?.close();
    socketRef.current = null;
    if (!runId) {
      return;
    }
    const socket = connectRunSocket(runId, branch ?? undefined);
    socket.onMessage((msg) => {
      if (msg.kind === 'events') {
        applyEvents(msg.events);
      } else {
        applyStatus(msg.status);
      }
    });
    socketRef.current = socket;
    return () => {
      socket.close();
    };
  }, [runId, branch, applyEvents, applyStatus]);

  return (
    <div
      data-theme={prefs.theme}
      data-density={prefs.density}
      data-motion={prefs.motion}
      style={{
        display: 'grid',
        gridTemplateRows: '44px auto 1fr 86px',
        gridTemplateColumns: 'minmax(0, 1fr)',
        height: '100vh',
        overflow: 'hidden',
        background: 'var(--surface-canvas)',
        color: 'var(--text-primary)',
      }}
    >
      <TopBar />
      <Banner />

      <div style={{ gridRow: 3, display: 'grid', gridTemplateColumns: '72px 1fr', minHeight: 0 }}>
        <Rail />
        {runId ? <ViewSwitch /> : <EmptyView />}
      </div>

      <div style={{ gridRow: 4 }}>
        <Timeline />
      </div>

      <RecordDrawer />
    </div>
  );
}
