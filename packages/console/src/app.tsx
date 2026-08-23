import { displayPhase } from '@theogony/core';
import { useEffect, useRef } from 'react';
import { Banner } from './chrome/banner';
import { Rail } from './chrome/rail';
import { TopBar } from './chrome/top-bar';
import { api } from './data/api';
import { adoptRun } from './data/boot';
import type { RunSocket } from './data/socket';
import { connectRunSocket } from './data/socket';
import { useStore } from './data/store';
import { EmptyView } from './views/empty';
import { ViewSwitch } from './views/index';

/* Root app shell (design-notes §1): 4-row grid `44px auto 1fr 86px` — top bar / banner /
   main region (rail + content) / bottom timeline placeholder (Task 19 builds the real
   scrubber). Boots by asking the server if a run already exists; if so it adopts the latest
   and opens the WS feed, otherwise it shows the empty-state run configurator. */

export function App() {
  const runId = useStore((s) => s.runId);
  const branch = useStore((s) => s.branch);
  const tick = useStore((s) => s.tick);
  const phase = useStore((s) => s.phase);
  const prefs = useStore((s) => s.prefs);
  const applyEvents = useStore((s) => s.applyEvents);
  const applyStatus = useStore((s) => s.applyStatus);

  const socketRef = useRef<RunSocket | null>(null);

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

  const displayPhaseLabel = phase ? displayPhase(phase) : 'no run';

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

      <div style={{ display: 'grid', gridTemplateColumns: '72px 1fr', minHeight: 0 }}>
        <Rail />
        {runId ? <ViewSwitch /> : <EmptyView />}
      </div>

      <div
        style={{
          borderTop: 'var(--line-1) solid var(--border-line)',
          background: 'var(--surface-panel)',
          display: 'flex',
          alignItems: 'center',
          padding: '0 var(--pad-x)',
          gap: 'var(--s-4)',
        }}
      >
        <span className="pn-label">timeline</span>
        <span className="pn-mono" style={{ color: 'var(--text-muted)' }}>
          t{tick} · {displayPhaseLabel}
        </span>
      </div>
    </div>
  );
}
