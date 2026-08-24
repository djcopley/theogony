import type { SimEvent } from '@theogony/core';
import { eventRef } from '../../data/records';
import { useStore } from '../../data/store';

/* Right rail (320px) of the levers view, design-notes §2.6: `divine interference` header, its
   verbatim body copy, then a log of committed interventions — amber-bordered cards, mono
   tick+id, label — newest first. Reads straight off the event stream (`ev.intervention`),
   never off local per-lever state, so a commit from ANY lever (including the agent detail rail's
   whisper/possess) shows up here the moment its event arrives over the WS. Each card opens its
   event in the log — an intervention is an event like any other, and reads in the same place. */

const BODY_COPY =
  'Every lever you commit is written to the event stream as interference, not as an agent action. This is the list of things in the run that were yours.';

export function interferenceEvents(events: SimEvent[]): SimEvent[] {
  return events.filter((e) => e.intervention).sort((a, b) => b.tick - a.tick || b.seq - a.seq);
}

/** Design's `INTERVENTION_LEVER_NOUN`-style label per event — kept local (rather than reusing
 * `leverNoun` from `../verbs`, which returns a bare noun for the diff view's sentence) because
 * this card wants a short verb-phrase, not a noun. */
function cardLabel(ev: SimEvent): string {
  switch (ev.type) {
    case 'prophecy.spoken':
      return 'oracle reading sent';
    case 'message.sent':
      return `whisper to ${ev.target ?? 'an agent'}`;
    case 'truth.revealed':
      return 'truth revealed to the public log';
    case 'mortal.petition':
      return `petition to ${ev.target ?? 'a god'}`;
    case 'action.declared':
      return `possession of ${ev.actor ?? 'an agent'}`;
    case 'agent.adjusted':
      return `${ev.target ?? 'an agent'} adjusted`;
    case 'power.changed':
      return `${ev.target ?? 'an agent'}'s power adjusted`;
    default:
      return ev.type;
  }
}

export function InterferenceLog({ events }: { events: SimEvent[] }) {
  const log = interferenceEvents(events);
  const openEventInLog = useStore((s) => s.openEventInLog);
  return (
    <div
      className="pn-scroll"
      style={{
        width: 320,
        minWidth: 320,
        borderLeft: 'var(--line-1) solid var(--border-hair)',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'auto',
      }}
    >
      <div style={{ padding: 'var(--panel-pad)' }}>
        <span className="pn-label">divine interference</span>
        <p
          style={{
            marginTop: 'var(--s-2)',
            fontSize: 'var(--size-data-m)',
            color: 'var(--text-body)',
            textWrap: 'pretty',
          }}
        >
          {BODY_COPY}
        </p>
      </div>
      <div
        style={{
          padding: '0 var(--panel-pad) var(--panel-pad)',
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--s-3)',
        }}
      >
        {log.map((ev) => (
          <button
            key={`ev_${ev.tick}_${ev.seq}`}
            type="button"
            onClick={() => openEventInLog(eventRef(ev))}
            title={`Open ev_${ev.tick}_${ev.seq} in the event log`}
            style={{
              border: 'var(--line-1) solid var(--pending-line)',
              background: 'var(--pending-fill)',
              borderRadius: 'var(--r-2)',
              padding: 'var(--s-3)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'flex-start',
              gap: 2,
              textAlign: 'left',
              cursor: 'pointer',
            }}
          >
            <span
              className="pn-mono"
              style={{ fontSize: 'var(--size-data-s)', color: 'var(--pending-hi)' }}
            >
              ev_{ev.tick}_{ev.seq} · t{ev.tick}
            </span>
            <span style={{ fontSize: 'var(--size-data-m)', color: 'var(--text-primary)' }}>
              {cardLabel(ev)}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
