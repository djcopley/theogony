import { useEffect, useState } from 'react';
import { api } from '../data/api';
import type { ScenarioSummary } from '../data/api';
import { adoptRun } from '../data/boot';
import type { LeverState } from '../ds';
import { InterventionControl } from '../ds';

/* Empty / no-run state, per design-notes §2.8. The summary card reads real scenario data from
   GET /api/scenarios (a picker appears once there's more than one). "Begin run at t0" is the
   real InterventionControl arm/commit lifecycle: POST /api/runs, then step, then the store
   adopts the run (data/boot.ts). */

const PROVIDERS: { id: 'stub' | 'subscription'; label: string; hint: string }[] = [
  { id: 'subscription', label: 'claude', hint: 'Real model calls via your Claude subscription' },
  {
    id: 'stub',
    label: 'stub',
    hint: 'Zero-cost deterministic stand-in: gods pick random legal tools',
  },
];

function cardRow(label: string, value: string) {
  return (
    <div
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        gap: 'var(--s-4)',
        padding: 'var(--s-2) 0',
        fontSize: 'var(--size-data-m)',
      }}
    >
      <span className="pn-label" style={{ textTransform: 'lowercase', letterSpacing: 0 }}>
        {label}
      </span>
      <span className="pn-mono" style={{ color: 'var(--text-body)' }}>
        {value}
      </span>
    </div>
  );
}

export function EmptyView() {
  const [scenarios, setScenarios] = useState<ScenarioSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [leverState, setLeverState] = useState<LeverState>('idle');
  const [provider, setProvider] = useState<'stub' | 'subscription'>('subscription');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void api.scenarios().then((list) => {
      if (cancelled) {
        return;
      }
      setScenarios(list);
      setSelectedId((prev) => prev ?? list[0]?.id ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const scenario = scenarios.find((s) => s.id === selectedId) ?? null;

  const begin = async () => {
    if (!scenario) {
      return;
    }
    setLeverState('committing');
    setError(null);
    try {
      const { runId } = await api.createRun(scenario.id, provider);
      await api.step(runId);
      await adoptRun(runId);
      setLeverState('committed');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setLeverState('idle');
    }
  };

  return (
    <div
      style={{
        flex: 1,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        overflow: 'auto',
        padding: 'var(--s-8) var(--s-4)',
      }}
    >
      <div
        style={{
          maxWidth: 620,
          width: '100%',
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--s-4)',
        }}
      >
        <span className="pn-label">no simulation running</span>
        <h1 style={{ font: 'var(--w-bold) var(--size-h1) / 1.2 var(--font-sans)', margin: 0 }}>
          Configure a run
        </h1>
        <p style={{ color: 'var(--text-body)', fontSize: 'var(--size-data-l)', margin: 0 }}>
          Nine gods, seven places, one operator. Ticks resolve in three phases and every event is
          recorded, so any tick can be forked later.
        </p>

        {scenarios.length > 1 && (
          <div style={{ display: 'flex', gap: 'var(--s-2)' }}>
            {scenarios.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSelectedId(s.id)}
                style={{
                  padding: 'var(--s-2) var(--s-3)',
                  borderRadius: 'var(--r-1)',
                  border: `var(--line-1) solid ${s.id === selectedId ? 'var(--f-olympus)' : 'var(--border-hair)'}`,
                  background: s.id === selectedId ? 'var(--surface-selected)' : 'transparent',
                  color: 'var(--text-primary)',
                  cursor: 'pointer',
                  fontSize: 'var(--size-data-s)',
                }}
              >
                {s.name}
              </button>
            ))}
          </div>
        )}

        {scenario && (
          <div className="pn-panel" style={{ padding: 'var(--panel-pad)' }}>
            {cardRow('pantheon', `${scenario.agentCount} gods · ${scenario.factionCount} factions`)}
            <hr className="pn-hair" />
            {cardRow('default tier', scenario.tiers.join(' · '))}
            <hr className="pn-hair" />
            {cardRow('phases per tick', 'declaration · resolution · consequence')}
            <hr className="pn-hair" />
            {cardRow('divergence alarm', `threshold ${scenario.divergenceThreshold} false beliefs`)}
          </div>
        )}

        <div style={{ display: 'flex', gap: 'var(--s-2)', alignItems: 'center' }}>
          <span className="pn-label">provider</span>
          {PROVIDERS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setProvider(p.id)}
              title={p.hint}
              style={{
                padding: 'var(--s-2) var(--s-3)',
                borderRadius: 'var(--r-1)',
                border: `var(--line-1) solid ${p.id === provider ? 'var(--f-olympus)' : 'var(--border-hair)'}`,
                background: p.id === provider ? 'var(--surface-selected)' : 'transparent',
                color: 'var(--text-primary)',
                cursor: 'pointer',
                fontSize: 'var(--size-data-s)',
              }}
            >
              {p.label}
            </button>
          ))}
        </div>

        <InterventionControl
          label="Begin run at t0"
          glyph="play-button"
          tone="neutral"
          state={leverState}
          disabled={!scenario}
          consequence="Nine agents receive their first assembled context and declare. Nothing is reversible except by forking."
          onArm={() => setLeverState('armed')}
          onCancel={() => setLeverState('idle')}
          onCommit={() => void begin()}
          {...(error ? { hint: error } : {})}
        />

        <a
          href="https://game-icons.net"
          target="_blank"
          rel="noreferrer"
          style={{
            alignSelf: 'center',
            marginTop: 'var(--s-6)',
            fontSize: 'var(--size-data-s)',
            color: 'var(--text-muted)',
          }}
        >
          icons: game-icons.net · CC BY 3.0
        </a>
      </div>
    </div>
  );
}
