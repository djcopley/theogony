import type { AgentId, RunId } from '@theogony/core';
import { useEffect, useState } from 'react';
import { api } from '../../data/api';

/* Reasoning tab: the model response text from the same context endpoint the Assembled context
   tab reads. `AgentContext.response` is `unknown` server-side (it's whatever the provider's
   `ModelResponse` JSON happened to serialize to) — narrowed defensively to `{ text?: string }`
   here rather than trusted blindly. */

interface Props {
  runId: RunId;
  branch: string;
  agent: AgentId;
  tick: number;
}

type Loaded = { text: string | null } | 'none' | 'loading';

function extractText(response: unknown): string | null {
  if (response && typeof response === 'object' && 'text' in response) {
    const text = (response as { text?: unknown }).text;
    return typeof text === 'string' && text.length > 0 ? text : null;
  }
  return null;
}

export function ReasoningTab({ runId, branch, agent, tick }: Props) {
  const [state, setState] = useState<Loaded>('loading');

  useEffect(() => {
    let cancelled = false;
    setState('loading');
    api
      .agentContext(runId, agent, { branch, tick })
      .then((ctx) => {
        if (!cancelled) setState({ text: extractText(ctx.response) });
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

  const text = state === 'none' ? null : state.text;

  return (
    <div
      style={{
        padding: 'var(--panel-pad)',
        display: 'flex',
        flexDirection: 'column',
        gap: 'var(--s-3)',
      }}
    >
      <span className="pn-label">reasoning trace</span>
      {text ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s-4)', maxWidth: 760 }}>
          {text.split('\n\n').map((para, i) => (
            <p
              // biome-ignore lint/suspicious/noArrayIndexKey: reasoning paragraphs have no stable identity
              key={i}
              style={{
                margin: 0,
                fontSize: 'var(--size-data-l)',
                lineHeight: '22px',
                color: 'var(--text-body)',
              }}
            >
              {para}
            </p>
          ))}
        </div>
      ) : (
        <div style={{ color: 'var(--text-muted)', fontStyle: 'italic' }}>disabled at this tier</div>
      )}
    </div>
  );
}
