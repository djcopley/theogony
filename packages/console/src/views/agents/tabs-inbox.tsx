import type { AgentId, MessageSentPayload, SimEvent, WorldState } from '@theogony/core';

/* Inbox tab — `inbox · provenance marked`: every `message.sent` event addressed to this agent,
   up to the selected tick. Provenance is read straight from the raw event payload — deliberate,
   per the brief: provenance is operator-only knowledge, invisible to agents themselves, but the
   console is a ground-truth consumer and MUST be able to see it here. */

interface Props {
  agent: AgentId;
  tick: number;
  events: SimEvent[]; // already filtered to this branch
  world: WorldState;
}

const PROVENANCE_LABEL: Record<MessageSentPayload['provenance'], string> = {
  genuine: 'authentic',
  injected: 'operator-injected',
  forged: 'operator-falsified',
};

const PROVENANCE_STYLE: Record<MessageSentPayload['provenance'], { fg: string; bg: string }> = {
  genuine: { fg: 'var(--text-muted)', bg: 'transparent' },
  injected: { fg: 'var(--pending-hi)', bg: 'var(--pending-fill)' },
  forged: { fg: 'var(--conflict-hi)', bg: 'var(--conflict-fill)' },
};

export function InboxTab({ agent, tick, events, world }: Props) {
  const messages = events
    .filter((e) => e.type === 'message.sent' && e.tick <= tick)
    .filter((e) => (e.payload as { to?: unknown }).to === agent)
    .sort((a, b) => a.tick - b.tick || a.seq - b.seq);

  return (
    <div style={{ padding: 'var(--panel-pad)' }}>
      <span className="pn-label">inbox · provenance marked</span>
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--s-3)',
          marginTop: 'var(--s-3)',
        }}
      >
        {messages.length === 0 && <span style={{ color: 'var(--text-muted)' }}>—</span>}
        {messages.map((ev) => {
          const payload = ev.payload as MessageSentPayload & { via?: unknown };
          const id = `ev_${ev.tick}_${ev.seq}`;
          const senderName = world.agents[payload.from]?.name ?? payload.from;
          const via = typeof payload.via === 'string' ? payload.via : null;
          const style = PROVENANCE_STYLE[payload.provenance];
          return (
            <div
              key={id}
              style={{
                border: 'var(--line-1) solid var(--border-hair)',
                borderRadius: 'var(--r-2)',
                padding: 'var(--s-3)',
                display: 'flex',
                flexDirection: 'column',
                gap: 4,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--s-3)' }}>
                <span className="pn-mono" style={{ color: 'var(--text-muted)' }}>
                  {id}
                </span>
                <span style={{ flex: 1 }}>
                  from {senderName}
                  {via && `, carried by ${via}`}
                </span>
                <span className="pn-mono" style={{ color: 'var(--text-muted)' }}>
                  t{ev.tick}
                </span>
              </div>
              <div style={{ color: 'var(--text-body)' }}>{payload.body}</div>
              <span
                className="pn-mono"
                style={{
                  alignSelf: 'flex-start',
                  fontSize: 'var(--size-data-s)',
                  color: style.fg,
                  background: style.bg,
                  border: `var(--line-1) solid ${style.fg}`,
                  borderRadius: 'var(--r-pill)',
                  padding: '1px 8px',
                }}
              >
                {PROVENANCE_LABEL[payload.provenance]}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
