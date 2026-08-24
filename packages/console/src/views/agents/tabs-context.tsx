import type { AgentId, Belief, RunId, WorldState } from '@theogony/core';
import { useEffect, useState } from 'react';
import { api } from '../../data/api';
import { isDivergent } from './beliefs-util';

/* Assembled context tab — Spec §B3.4, non-negotiable: the verbatim prompt string the agent
   actually reasoned over, byte-untouched. Everything else on this tab (token estimate,
   divergence flags) is metadata rendered AROUND that string, never a rewrite of it — the prompt
   text itself is a single text node so `textContent` stays byte-equal to what the server sent. */

interface Props {
  runId: RunId;
  branch: string;
  agent: AgentId;
  tick: number;
  beliefs: Belief[];
  world: WorldState;
}

type Loaded = { prompt: string } | 'none' | 'loading';

/** `~N tokens`, chars/4 — the brief's own stated estimate, not a real tokenizer. */
function tokenEstimate(prompt: string): string {
  return `~${Math.round(prompt.length / 4).toLocaleString()} tokens`;
}

export function ContextTab({ runId, branch, agent, tick, beliefs, world }: Props) {
  const [state, setState] = useState<Loaded>('loading');

  useEffect(() => {
    let cancelled = false;
    setState('loading');
    api
      .agentContext(runId, agent, { branch, tick })
      .then((ctx) => {
        if (!cancelled) setState({ prompt: ctx.prompt });
      })
      .catch(() => {
        if (!cancelled) setState('none');
      });
    return () => {
      cancelled = true;
    };
  }, [runId, branch, agent, tick]);

  if (state === 'loading') {
    return null;
  }

  if (state === 'none') {
    return (
      <div style={{ padding: 'var(--panel-pad)' }}>
        <span className="pn-label">exact assembled context</span>
        <div style={{ marginTop: 'var(--s-3)', color: 'var(--text-muted)' }}>
          no model call this tick
        </div>
      </div>
    );
  }

  const divergent = beliefs.filter((b) => isDivergent(b, world));
  const lines = state.prompt.split('\n');

  return (
    <div
      style={{
        padding: 'var(--panel-pad)',
        display: 'flex',
        flexDirection: 'column',
        gap: 'var(--s-3)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 'var(--s-3)' }}>
        <span className="pn-label">exact assembled context</span>
        <span
          className="pn-mono"
          style={{ color: 'var(--text-muted)', fontSize: 'var(--size-data-s)' }}
        >
          {tokenEstimate(state.prompt)}
        </span>
      </div>
      <div
        className="pn-mono pn-scroll"
        data-testid="assembled-context"
        style={{
          background: 'var(--surface-inset)',
          border: 'var(--line-1) solid var(--border-hair)',
          borderRadius: 'var(--r-2)',
          padding: 'var(--panel-pad)',
          whiteSpace: 'pre-wrap',
          userSelect: 'text',
          fontSize: 'var(--size-data-m)',
          overflow: 'auto',
        }}
      >
        {state.prompt}
      </div>
      {divergent.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          {lines.map((line, i) => {
            const flagged = divergent.filter((b) => line.includes(b.subject));
            if (flagged.length === 0) return null;
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: prompt lines have no stable identity
              <div key={i} style={{ display: 'flex', alignItems: 'baseline', gap: 'var(--s-2)' }}>
                <span
                  className="pn-mono"
                  style={{ color: 'var(--text-muted)', fontSize: 'var(--size-data-s)' }}
                >
                  line {i + 1}
                </span>
                {flagged.map((b) => (
                  <span
                    key={`${b.subject}-${b.claim}`}
                    className="pn-mono"
                    style={{
                      fontSize: 'var(--size-data-s)',
                      color: 'var(--conflict-hi)',
                      background: 'var(--conflict-fill)',
                      border: 'var(--line-1) solid var(--conflict-line)',
                      borderRadius: 'var(--r-pill)',
                      padding: '1px 8px',
                    }}
                  >
                    divergence · ground truth {b.subject} disagrees with "{claimShort(b.claim)}"
                  </span>
                ))}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function claimShort(claim: string): string {
  return claim.length > 48 ? `${claim.slice(0, 48)}…` : claim;
}
