import type { AgentId, PowerChangedPayload, SimEvent } from '@theogony/core';

/* Ledger tab — `resource ledger · this tick`: aggregates this tick's `power.changed` events for
   this agent, grouped by `reason` (worship received / tool costs / everything else), plus a net
   line. */

interface Props {
  agent: AgentId;
  tick: number;
  events: SimEvent[]; // already filtered to this branch
}

const REASON_LABEL: Record<string, string> = {
  worship: 'worship received',
  'tool-cost': 'tool costs',
};

export function LedgerTab({ agent, tick, events }: Props) {
  const rows: { label: string; total: number }[] = [];
  const byReason = new Map<string, number>();

  for (const ev of events) {
    if (ev.type !== 'power.changed' || ev.tick !== tick) continue;
    const payload = ev.payload as PowerChangedPayload;
    if (payload.agent !== agent) continue;
    byReason.set(payload.reason, (byReason.get(payload.reason) ?? 0) + payload.delta);
  }

  let net = 0;
  for (const [reason, total] of [...byReason.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    rows.push({ label: REASON_LABEL[reason] ?? reason, total });
    net += total;
  }

  return (
    <div style={{ padding: 'var(--panel-pad)' }}>
      <span className="pn-label">resource ledger · this tick</span>
      <div style={{ maxWidth: 520, marginTop: 'var(--s-3)' }}>
        {rows.length === 0 && <div style={{ color: 'var(--text-muted)' }}>—</div>}
        {rows.map((r) => (
          <div
            key={r.label}
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              padding: 'var(--s-2) 0',
              borderBottom: 'var(--line-1) solid var(--border-hair)',
              fontSize: 'var(--size-data-m)',
            }}
          >
            <span style={{ color: 'var(--text-body)' }}>{r.label}</span>
            <span
              className="pn-mono"
              style={{ color: r.total >= 0 ? 'var(--upheld-hi)' : 'var(--conflict-hi)' }}
            >
              {r.total >= 0 ? '+' : '−'}
              {Math.abs(r.total)}
            </span>
          </div>
        ))}
        {rows.length > 0 && (
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              padding: 'var(--s-2) 0',
              fontWeight: 'var(--w-bold)',
              fontSize: 'var(--size-data-m)',
            }}
          >
            <span>net</span>
            <span className="pn-mono">
              {net >= 0 ? '+' : '−'}
              {Math.abs(net)}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
