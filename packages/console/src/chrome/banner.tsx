import { api } from '../data/api';
import { useStore } from '../data/store';
import { AgentBadge, DEITY_GLYPHS, Glyph, SYSTEM_GLYPHS } from '../ds';
import type { Faction } from '../ds';

/* Banner row, per design-notes §2.9. Hidden entirely for `running`/`empty`/a plain
   operator-initiated pause — loading/stalled/budget-paused/equilibrium show a banner. Copy is
   verbatim from the design where the design defines it; the budget-pause case is a Task 15
   fix-round addition (the design fixture never modeled a token-ceiling pause). */

const STALLED_CAUSE_COPY: Record<string, string> = {
  auth: 'Provider authentication failed. This is not thinking — the tick cannot resolve until credentials are fixed.',
  quota:
    'Provider quota exhausted. This is not thinking — the tick cannot resolve until the call returns.',
  'model-error':
    'The model call errored. This is not thinking — the tick cannot resolve until the call returns.',
  'cost-ceiling':
    'The run hit its token ceiling. This is not thinking — the tick cannot resolve until the ceiling is raised.',
};

/** Copy for `runStatus === 'paused'` WITH a `stalledCause` — a budget hold, not an error, so it
 * gets the amber/pending tone rather than red (see `packages/engine/src/tick/machine.ts`'s
 * `pauseForBudget`/`resumeIfPossible`: this is the only cause a real `paused` status carries
 * today, but the map stays keyed by cause for forward compatibility). A plain operator-initiated
 * pause (`paused` with no `stalledCause`) still renders no banner — see the `runStatus ===
 * 'paused'` branch below. */
const PAUSED_CAUSE_COPY: Record<string, string> = {
  'cost-ceiling': 'Run paused: the token ceiling was reached. Raise the ceiling to resume.',
};

function bannerStyle(bg: string, fg: string, line: string) {
  return {
    display: 'flex',
    alignItems: 'center',
    gap: 'var(--s-4)',
    padding: '0 var(--pad-x)',
    minHeight: 40,
    background: bg,
    color: fg,
    borderBottom: `var(--line-1) solid ${line}`,
  } as const;
}

export function Banner() {
  const runId = useStore((s) => s.runId);
  const runStatus = useStore((s) => s.runStatus);
  const stalledCause = useStore((s) => s.stalledCause);
  const agents = useStore((s) => s.agents);
  const equilibrium = useStore((s) => s.equilibrium);
  const phase = useStore((s) => s.phase);
  const setSelection = useStore((s) => s.setSelection);
  const scenario = useStore((s) => s.scenario);
  const tokens = useStore((s) => s.tokens);

  const raiseCeilingAndResume = () => {
    if (!runId) {
      return;
    }
    const floor = Math.max(scenario?.tokenCeiling ?? 0, tokens.total, 1);
    const raised = Math.ceil(floor * 1.5);
    void api.patchRun(runId, raised).then(() => api.play(runId, 1400));
  };

  if (runStatus === 'empty' || runStatus === 'complete') {
    return null;
  }

  if (runStatus === 'stalled') {
    const errored = agents.find((a) => a.state === 'error');
    const causeCopy = stalledCause
      ? STALLED_CAUSE_COPY[stalledCause]
      : 'The tick cannot resolve until the call returns.';
    const detail = errored?.error ? `${errored.error}. ${causeCopy}` : causeCopy;
    const message = errored ? `${errored.agent}: ${detail}` : (causeCopy as string);
    return (
      <div
        style={bannerStyle('var(--conflict-fill)', 'var(--conflict-hi)', 'var(--conflict-line)')}
      >
        <Glyph name={SYSTEM_GLYPHS.violation} size={16} />
        <span
          style={{
            fontWeight: 'var(--w-bold)',
            textTransform: 'uppercase',
            fontSize: 'var(--size-data-s)',
          }}
        >
          stalled
        </span>
        <span style={{ fontSize: 'var(--size-data-m)' }}>{message}</span>
      </div>
    );
  }

  if (runStatus === 'paused' && stalledCause) {
    const message = PAUSED_CAUSE_COPY[stalledCause] ?? STALLED_CAUSE_COPY[stalledCause];
    return (
      <div style={bannerStyle('var(--pending-fill)', 'var(--pending-hi)', 'var(--pending-line)')}>
        <Glyph name={SYSTEM_GLYPHS.pending} size={16} />
        <span
          style={{
            fontWeight: 'var(--w-bold)',
            textTransform: 'uppercase',
            fontSize: 'var(--size-data-s)',
          }}
        >
          paused
        </span>
        <span style={{ fontSize: 'var(--size-data-m)' }}>{message}</span>
        {stalledCause === 'cost-ceiling' && (
          <>
            <div style={{ flex: 1 }} />
            <button
              type="button"
              onClick={raiseCeilingAndResume}
              className="pn-mono"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 4,
                minHeight: 28,
                padding: '0 var(--s-3)',
                border: 'var(--line-1) solid var(--pending-line)',
                borderRadius: 'var(--r-1)',
                background: 'transparent',
                color: 'var(--pending-hi)',
                cursor: 'pointer',
                fontSize: 'var(--size-data-s)',
              }}
            >
              raise ceiling and resume
            </button>
          </>
        )}
      </div>
    );
  }

  // The engine has no separate 'loading' RunRow status: "loading" is just `active` (or
  // `paused` mid-tick) with agents that haven't declared yet. The banner derives it from
  // `status().agents` rather than `runStatus` itself.
  const collecting = phase === 'assembling' || phase === 'thinking';
  const stillThinking = collecting
    ? agents.filter((a) => a.state === 'thinking' || a.state === 'idle')
    : [];
  const declared = agents.filter((a) => a.state === 'declared');

  if (stillThinking.length > 0) {
    const names = stillThinking.map((a) => a.agent);
    const declaredNames = declared.map((a) => a.agent);
    const sentence =
      names.length > 0
        ? `${listNames(names)} ${names.length === 1 ? 'is' : 'are'} still thinking.${
            declaredNames.length > 0
              ? ` ${listNames(declaredNames)} ${declaredNames.length === 1 ? 'has' : 'have'} declared.`
              : ''
          }`
        : '';
    return (
      <div style={bannerStyle('var(--pending-fill)', 'var(--pending-hi)', 'var(--pending-line)')}>
        <Glyph name={SYSTEM_GLYPHS.pending} size={16} />
        <span
          style={{
            fontWeight: 'var(--w-bold)',
            textTransform: 'uppercase',
            fontSize: 'var(--size-data-s)',
          }}
        >
          thinking
        </span>
        <span style={{ fontSize: 'var(--size-data-m)' }}>{sentence}</span>
        <div style={{ flex: 1 }} />
        <div style={{ display: 'flex', gap: 'var(--s-2)' }}>
          {stillThinking.map((a) => {
            const persona = (scenario?.agents ?? []).find((p) => p.name.toLowerCase() === a.agent);
            const glyph = DEITY_GLYPHS[a.agent]?.glyph;
            return (
              <AgentBadge
                key={a.agent}
                name={persona?.name ?? a.agent}
                size="row"
                faction={(persona?.faction ?? DEITY_GLYPHS[a.agent]?.faction ?? 'none') as Faction}
                {...(glyph ? { glyph } : {})}
                showPower={false}
              />
            );
          })}
        </div>
      </div>
    );
  }

  if (equilibrium) {
    return (
      <div style={bannerStyle('var(--pending-fill)', 'var(--pending-hi)', 'var(--pending-line)')}>
        <Glyph name={SYSTEM_GLYPHS.pending} size={16} />
        <span
          style={{
            fontWeight: 'var(--w-bold)',
            textTransform: 'uppercase',
            fontSize: 'var(--size-data-s)',
          }}
        >
          equilibrium
        </span>
        <span style={{ fontSize: 'var(--size-data-m)' }}>
          No belief, power or worship change for 40 ticks. Nothing is being contested. A{' '}
          <button
            type="button"
            onClick={() => setSelection({ view: 'levers' })}
            style={{
              background: 'none',
              border: 0,
              padding: 0,
              font: 'inherit',
              color: 'inherit',
              textDecoration: 'underline',
              cursor: 'pointer',
            }}
          >
            fate card
          </button>{' '}
          is the cheapest way to break it.
        </span>
      </div>
    );
  }

  return null;
}

function listNames(names: string[]): string {
  if (names.length <= 1) {
    return names.join('');
  }
  if (names.length === 2) {
    return `${names[0]} and ${names[1]}`;
  }
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}
