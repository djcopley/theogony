import type { RunId, SimEvent, WorldState } from '@theogony/core';
import { useMemo, useState } from 'react';
import type { LeverId } from '../../data/interventions';
import { computeProjections } from '../../data/projections';
import { useStore } from '../../data/store';
import {
  AdjustLever,
  FateLever,
  OracleLever,
  PetitionLever,
  PossessLever,
  RevealLever,
  WhisperLever,
} from './composer';
import { InterferenceLog } from './interference-log';
import { LEVER_GROUPS } from './lever-defs';

/* Levers / intervention panel, design-notes §2.6 (Spec §B3.7). Two-column grid: `1fr` composer
   + 3 lever groups on the left, `320px` divine-interference log on the right. */

const HELPER_COPY =
  'Delivered as an oracle reading. Recipients are previewed on the lever below before commit.';

function LeverBody({
  id,
  world,
  runId,
  events,
  composerText,
}: {
  id: LeverId;
  world: WorldState;
  runId: RunId | null;
  events: SimEvent[];
  composerText: string;
}) {
  switch (id) {
    case 'oracle':
      return <OracleLever world={world} runId={runId} text={composerText} />;
    case 'whisper':
      return <WhisperLever world={world} runId={runId} />;
    case 'petition':
      return <PetitionLever world={world} runId={runId} />;
    case 'reveal':
      return <RevealLever world={world} runId={runId} events={events} />;
    case 'fate':
      return <FateLever world={world} runId={runId} />;
    case 'possess':
      return <PossessLever world={world} runId={runId} />;
    case 'adjust':
      return <AdjustLever world={world} runId={runId} />;
    default:
      return null;
  }
}

export function LeversView() {
  const runId = useStore((s) => s.runId);
  const scenario = useStore((s) => s.scenario);
  const branch = useStore((s) => s.branch);
  const tick = useStore((s) => s.tick);
  const events = useStore((s) => s.events);

  const [composerText, setComposerText] = useState('');

  const world = useMemo(() => {
    if (!scenario || !branch) {
      return null;
    }
    return computeProjections(scenario, events, branch, tick).world;
  }, [scenario, events, branch, tick]);

  const branchEvents = useMemo(
    () => events.filter((e) => e.branchId === branch && e.tick <= tick),
    [events, branch, tick],
  );

  if (!world) {
    return (
      <div
        className="pn-panel"
        style={{ flex: 1, margin: 'var(--s-4)', padding: 'var(--panel-pad)' }}
      >
        <span className="pn-label">levers</span>
      </div>
    );
  }

  return (
    <div
      style={{
        flex: 1,
        margin: 'var(--s-4)',
        display: 'grid',
        gridTemplateColumns: '1fr 320px',
        minHeight: 0,
        overflow: 'hidden',
      }}
    >
      <div className="pn-panel pn-scroll" style={{ overflow: 'auto', padding: 'var(--panel-pad)' }}>
        <span className="pn-label">prophecy composer</span>
        <textarea
          aria-label="prophecy composer"
          rows={3}
          value={composerText}
          onChange={(e) => setComposerText(e.target.value)}
          style={{
            marginTop: 'var(--s-2)',
            width: '100%',
            background: 'var(--surface-inset)',
            color: 'var(--text-primary)',
            border: 'var(--line-1) solid var(--border-hair)',
            borderRadius: 'var(--r-2)',
            padding: 'var(--s-3)',
            font: 'var(--w-regular) var(--size-data-l)/22px var(--font-serif)',
            resize: 'vertical',
          }}
        />
        <p
          style={{
            marginTop: 'var(--s-2)',
            fontSize: 'var(--size-data-s)',
            color: 'var(--text-muted)',
          }}
        >
          {HELPER_COPY}
        </p>

        {LEVER_GROUPS.map((group) => (
          <div key={group.id} style={{ marginTop: 'var(--gap-section)' }}>
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 2,
                paddingBottom: 'var(--s-2)',
                borderBottom: 'var(--line-1) solid var(--border-hair)',
              }}
            >
              <span className="pn-label">{group.title}</span>
              <span style={{ fontSize: 'var(--size-data-s)', color: 'var(--text-muted)' }}>
                {group.note}
              </span>
            </div>
            <div
              style={{
                marginTop: 'var(--s-3)',
                display: 'flex',
                flexDirection: 'column',
                gap: 'var(--s-3)',
              }}
            >
              {group.levers.map((id) => (
                <LeverBody
                  key={id}
                  id={id}
                  world={world}
                  runId={runId}
                  events={branchEvents}
                  composerText={composerText}
                />
              ))}
            </div>
          </div>
        ))}
      </div>

      <InterferenceLog events={events} />
    </div>
  );
}
