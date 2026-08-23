import type { AgentId, SimEvent, TickPhase } from '@theogony/core';
import { displayPhase } from '@theogony/core';
import { VERB_MAP } from '../verbs';

/* Intent & tools tab: what this agent declared at the selected tick, whether it resolved, and
   every tool call it made this tick. Reuses the log view's event-type -> verb-word map
   (src/views/verbs.ts) so a declared intent reads the same "declares -> {tool}" shape the log
   uses for the same event. */

interface Props {
  agent: AgentId;
  tick: number;
  phase: TickPhase | null;
  events: SimEvent[]; // already filtered to this branch
}

interface ToolCall {
  id: string;
  tool: string;
  args: string;
  result: string;
  tone: 'upheld' | 'conflict' | 'pending';
}

function declaredTarget(ev: SimEvent): string | null {
  if (ev.target) return ev.target;
  const p = ev.payload as { tool?: unknown };
  return typeof p.tool === 'string' ? p.tool : null;
}

export function IntentTab({ agent, tick, phase, events }: Props) {
  const declared = events
    .filter((e) => e.tick === tick && e.actor === agent && e.type === 'action.declared')
    .sort((a, b) => a.seq - b.seq);

  const resolvedFor = (declaredEv: SimEvent) =>
    events.find(
      (e) =>
        e.tick === tick &&
        e.actor === agent &&
        e.type === 'action.resolved' &&
        (e.payload as { declaredSeq?: number }).declaredSeq === declaredEv.seq,
    );

  const primary = declared[0];
  const primaryResolved = primary ? resolvedFor(primary) : undefined;

  let outcomeText: string;
  if (!primary) {
    outcomeText = '—';
  } else if (primaryResolved) {
    const outcome = (primaryResolved.payload as { outcome?: string }).outcome;
    outcomeText = outcome === 'ok' ? 'upheld' : 'failed';
  } else if (phase && displayPhase(phase) === 'declaration') {
    outcomeText = 'unresolved — declaration phase';
  } else {
    outcomeText = 'unresolved — declaration phase';
  }

  const toolCalls: ToolCall[] = declared.map((d) => {
    const resolved = resolvedFor(d);
    const payload = d.payload as { tool?: unknown; args?: unknown };
    const tool = typeof payload.tool === 'string' ? payload.tool : 'unknown';
    const args = JSON.stringify(payload.args ?? {});
    let result: string;
    let tone: ToolCall['tone'];
    if (!resolved) {
      result = 'pending';
      tone = 'pending';
    } else {
      const rp = resolved.payload as { outcome?: string; reason?: string };
      const ok = rp.outcome === 'ok';
      result = ok ? 'ok' : 'failed';
      if (rp.reason) result += ` · ${rp.reason}`;
      tone = ok ? 'upheld' : 'conflict';
    }
    return { id: `ev_${d.tick}_${d.seq}`, tool, args, result, tone };
  });

  return (
    <div
      style={{
        padding: 'var(--panel-pad)',
        display: 'flex',
        flexDirection: 'column',
        gap: 'var(--s-5)',
      }}
    >
      <div>
        <span className="pn-label">declared intent</span>
        {primary ? (
          <div
            style={{
              display: 'flex',
              alignItems: 'baseline',
              gap: 'var(--s-3)',
              marginTop: 'var(--s-2)',
            }}
          >
            <h3 style={{ margin: 0, font: 'var(--w-bold) var(--size-h3) / 1.2 var(--font-sans)' }}>
              {VERB_MAP[primary.type] ?? primary.type} → {declaredTarget(primary) ?? '—'}
            </h3>
            <span
              className="pn-mono"
              style={{ color: 'var(--text-muted)', fontSize: 'var(--size-data-s)' }}
            >
              ev_{primary.tick}_{primary.seq}
            </span>
          </div>
        ) : (
          <div style={{ marginTop: 'var(--s-2)', color: 'var(--text-muted)' }}>
            no declaration this tick
          </div>
        )}
      </div>

      <div>
        <span className="pn-label">resolved outcome</span>
        <div
          className="pn-mono"
          style={{
            marginTop: 'var(--s-2)',
            color:
              outcomeText === 'upheld'
                ? 'var(--upheld-hi)'
                : outcomeText === 'failed'
                  ? 'var(--conflict-hi)'
                  : outcomeText === '—'
                    ? 'var(--text-inactive)'
                    : 'var(--pending-hi)',
          }}
        >
          {outcomeText}
        </div>
      </div>

      <div>
        <span className="pn-label">tool calls</span>
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 'var(--s-3)',
            marginTop: 'var(--s-2)',
          }}
        >
          {toolCalls.length === 0 && <span style={{ color: 'var(--text-muted)' }}>—</span>}
          {toolCalls.map((tc) => (
            <div
              key={tc.id}
              style={{
                border: 'var(--line-1) solid var(--border-hair)',
                borderRadius: 'var(--r-2)',
                padding: 'var(--s-3)',
                display: 'flex',
                flexDirection: 'column',
                gap: 4,
              }}
            >
              <span className="pn-mono" style={{ fontWeight: 'var(--w-bold)' }}>
                {tc.tool}
              </span>
              <span
                className="pn-mono"
                style={{ color: 'var(--text-muted)', fontSize: 'var(--size-data-s)' }}
              >
                {tc.args}
              </span>
              <span
                className="pn-mono"
                style={{
                  color:
                    tc.tone === 'upheld'
                      ? 'var(--upheld-hi)'
                      : tc.tone === 'conflict'
                        ? 'var(--conflict-hi)'
                        : 'var(--pending-hi)',
                }}
              >
                {tc.result}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
