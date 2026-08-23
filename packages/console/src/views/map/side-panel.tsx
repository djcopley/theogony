import type { AgentId, Scenario, WorldState } from '@theogony/core';
import type { WorshipProjection } from '@theogony/core';
import type { AgentBadgeProps, Faction, Outcome } from '../../ds';
import { AgentBadge, DEITY_GLYPHS, Glyph, OutcomeChip, StatDelta } from '../../ds';
import type { Intent } from './intent-arrows';
import { locationGlyph } from './location-glyph';

/* Right panel, per design-notes §2.1: world mode (no place selected) vs place mode. Both modes
   share the "declared this tick" intent-row shape: mono t{tick} + inline actor badge +
   OutcomeChip + bold verb -> target. Interference intents get the same amber "operator" tag the
   log view (Task 16) uses. */

function outcomeChipFor(outcome: Intent['outcome']): Outcome {
  return outcome === 'ok' ? 'upheld' : outcome === 'failed' ? 'conflict' : 'pending';
}

function actorBadge(actor: AgentId, world: WorldState): AgentBadgeProps {
  const agent = world.agents[actor];
  const glyph = DEITY_GLYPHS[actor]?.glyph;
  return {
    name: agent?.name ?? actor,
    faction: (agent?.faction ?? 'none') as Faction,
    size: 'inline',
    showPower: false,
    ...(glyph ? { glyph } : {}),
  };
}

function targetLabel(intent: Intent, world: WorldState): string {
  if (!intent.targetLabel) {
    return '—';
  }
  return (
    world.agents[intent.targetLabel]?.name ??
    world.locations[intent.targetLabel]?.name ??
    intent.targetLabel
  );
}

function IntentRow({
  intent,
  world,
  showDetail,
}: {
  intent: Intent;
  world: WorldState;
  showDetail: boolean;
}) {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 2,
        padding: 'var(--s-2) 0',
        borderBottom: 'var(--line-1) solid var(--border-hair)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--gap-inline)' }}>
        <span
          className="pn-mono"
          style={{ fontSize: 'var(--size-data-s)', color: 'var(--text-muted)' }}
        >
          t{intent.tick}
        </span>
        <AgentBadge {...actorBadge(intent.actor, world)} />
        <OutcomeChip outcome={outcomeChipFor(intent.outcome)} />
        {intent.intervention && (
          <span
            className="pn-mono"
            style={{
              fontSize: 'var(--size-data-s)',
              fontWeight: 'var(--w-bold)',
              letterSpacing: 'var(--track-label)',
              textTransform: 'uppercase',
              color: 'var(--pending-hi)',
            }}
          >
            operator
          </span>
        )}
      </div>
      <div style={{ fontSize: 'var(--font-size-row)', color: 'var(--text-body)' }}>
        <span style={{ fontWeight: 'var(--w-bold)', color: 'var(--text-primary)' }}>
          {intent.tool}
        </span>{' '}
        → {targetLabel(intent, world)}
      </div>
      {showDetail && (
        <span
          className="pn-mono"
          style={{ fontSize: 'var(--size-data-s)', color: 'var(--text-inactive)' }}
        >
          {intent.id} · {JSON.stringify(intent.args)}
        </span>
      )}
    </div>
  );
}

function topWorshipGod(shares: Record<AgentId, number> | undefined): [AgentId | null, number] {
  if (!shares) {
    return [null, 0];
  }
  let best: AgentId | null = null;
  let bestShare = -1;
  for (const god of Object.keys(shares).sort()) {
    const share = shares[god] ?? 0;
    if (share > bestShare) {
      bestShare = share;
      best = god;
    }
  }
  return [best, Math.max(0, bestShare)];
}

export interface SidePanelProps {
  scenario: Scenario;
  world: WorldState;
  prevWorld: WorldState;
  worship: WorshipProjection;
  prevWorship: WorshipProjection;
  intents: Intent[];
  selectedPlace: string | null;
  tick: number;
  onSelectAgent: (agentId: AgentId) => void;
}

export function SidePanel({
  scenario,
  world,
  prevWorld,
  worship,
  prevWorship,
  intents,
  selectedPlace,
  onSelectAgent,
}: SidePanelProps) {
  const place = selectedPlace ? scenario.locations[selectedPlace] : null;

  return (
    <div
      data-testid="side-panel"
      className="pn-panel pn-scroll"
      style={{
        width: 320,
        flex: '0 0 320px',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'auto',
      }}
    >
      <div
        style={{
          height: 34,
          minHeight: 34,
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--s-3)',
          padding: '0 var(--pad-x)',
          borderBottom: 'var(--line-1) solid var(--border-hair)',
        }}
      >
        <span className="pn-label">{place ? place.name : 'world'}</span>
        <span
          className="pn-mono"
          style={{ color: 'var(--text-muted)', fontSize: 'var(--size-data-s)' }}
        >
          {selectedPlace ?? 'world'}
        </span>
      </div>

      <div
        style={{
          padding: 'var(--panel-pad)',
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--s-5)',
        }}
      >
        {place && selectedPlace ? (
          <PlaceBody
            locationId={selectedPlace}
            world={world}
            prevWorld={prevWorld}
            worship={worship}
            prevWorship={prevWorship}
            intents={intents.filter((i) => i.fromLoc === selectedPlace)}
            onSelectAgent={onSelectAgent}
          />
        ) : (
          <WorldBody
            scenario={scenario}
            world={world}
            prevWorld={prevWorld}
            worship={worship}
            prevWorship={prevWorship}
            intents={intents}
          />
        )}
      </div>
    </div>
  );
}

function StatPair({
  populationValue,
  populationDelta,
  worshipValue,
  worshipDelta,
}: {
  populationValue: number;
  populationDelta: number;
  worshipValue: number;
  worshipDelta: number;
}) {
  return (
    <div style={{ display: 'flex', gap: 'var(--s-6)' }}>
      <StatDeltaField label="population" value={populationValue} delta={populationDelta} />
      <StatDeltaField
        label="worship"
        value={worshipValue}
        delta={worshipDelta}
        unit="%"
        precision={1}
      />
    </div>
  );
}

function StatDeltaField(props: {
  label: string;
  value: number;
  delta: number;
  unit?: string;
  precision?: number;
}) {
  return <StatDelta size="s" {...props} />;
}

function WorldBody({
  scenario,
  world,
  prevWorld,
  worship,
  prevWorship,
  intents,
}: {
  scenario: Scenario;
  world: WorldState;
  prevWorld: WorldState;
  worship: WorshipProjection;
  prevWorship: WorshipProjection;
  intents: Intent[];
}) {
  const locationIds = Object.keys(scenario.locations).sort();
  const population = locationIds.reduce(
    (sum, id) => sum + (world.locations[id]?.population ?? 0),
    0,
  );
  const prevPopulation = locationIds.reduce(
    (sum, id) => sum + (prevWorld.locations[id]?.population ?? 0),
    0,
  );
  const [, topShare] = topWorshipGod(worship.total);
  const [, prevTopShare] = topWorshipGod(prevWorship.total);

  return (
    <>
      <div>
        <span className="pn-label">mortals · all regions</span>
        <div style={{ marginTop: 'var(--s-2)' }}>
          <StatPair
            populationValue={population}
            populationDelta={population - prevPopulation}
            worshipValue={topShare * 100}
            worshipDelta={(topShare - prevTopShare) * 100}
          />
        </div>
      </div>

      <div>
        <span className="pn-label">places</span>
        <div
          style={{
            marginTop: 'var(--s-2)',
            display: 'flex',
            flexDirection: 'column',
            gap: 'var(--s-3)',
          }}
        >
          {locationIds.map((id) => {
            const loc = scenario.locations[id];
            const state = world.locations[id];
            if (!loc) return null;
            const occupants = Object.keys(world.agents)
              .sort()
              .filter((aid) => world.agents[aid]?.alive && world.agents[aid]?.location === id)
              .map((aid) => actorBadge(aid, world));
            const [topGod, share] = topWorshipGod(state?.worship);
            const kind =
              !state || state.population <= 0
                ? 'divine seat'
                : `${state.population} mortals · ${Math.round(share * 100)}% worship`;
            const dominantFaction = (topGod ? world.agents[topGod]?.faction : 'none') ?? 'none';
            return (
              <div key={id} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--s-2)' }}>
                  <span
                    style={{
                      display: 'inline-flex',
                      width: 18,
                      height: 18,
                      alignItems: 'center',
                      justifyContent: 'center',
                      borderRadius: 'var(--r-1)',
                      color: `var(--f-${dominantFaction === 'none' ? 'none' : dominantFaction}-hi, var(--text-muted))`,
                    }}
                    aria-hidden="true"
                  >
                    <Glyph name={locationGlyph(id)} size={12} />
                  </span>
                  <span style={{ fontWeight: 'var(--w-bold)', color: 'var(--text-primary)' }}>
                    {loc.name}
                  </span>
                  <span style={{ color: 'var(--text-muted)', fontSize: 'var(--size-data-s)' }}>
                    · {kind}
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                  {occupants.length === 0 ? (
                    <span style={{ color: 'var(--text-inactive)', fontSize: 'var(--size-data-s)' }}>
                      no god present
                    </span>
                  ) : (
                    occupants.map((o) => <AgentBadge key={o.name} {...o} />)
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div>
        <span className="pn-label">declared this tick · all places</span>
        <div style={{ marginTop: 'var(--s-2)' }}>
          {intents.length === 0 ? (
            <span style={{ color: 'var(--text-muted)' }}>—</span>
          ) : (
            intents.map((i) => <IntentRow key={i.id} intent={i} world={world} showDetail={false} />)
          )}
        </div>
      </div>
    </>
  );
}

function PlaceBody({
  locationId,
  world,
  prevWorld,
  worship,
  prevWorship,
  intents,
  onSelectAgent,
}: {
  locationId: string;
  world: WorldState;
  prevWorld: WorldState;
  worship: WorshipProjection;
  prevWorship: WorshipProjection;
  intents: Intent[];
  onSelectAgent: (agentId: AgentId) => void;
}) {
  const state = world.locations[locationId];
  const prevState = prevWorld.locations[locationId];
  const [, share] = topWorshipGod(worship.byRegion[locationId]);
  const [, prevShare] = topWorshipGod(prevWorship.byRegion[locationId]);

  const present = Object.keys(world.agents)
    .sort()
    .filter((aid) => world.agents[aid]?.alive && world.agents[aid]?.location === locationId);

  return (
    <>
      <div>
        <span className="pn-label">mortals</span>
        <div style={{ marginTop: 'var(--s-2)' }}>
          <StatPair
            populationValue={state?.population ?? 0}
            populationDelta={(state?.population ?? 0) - (prevState?.population ?? 0)}
            worshipValue={share * 100}
            worshipDelta={(share - prevShare) * 100}
          />
        </div>
      </div>

      <div>
        <span className="pn-label">present</span>
        <div style={{ marginTop: 'var(--s-2)', display: 'flex', flexDirection: 'column', gap: 2 }}>
          {present.length === 0 ? (
            <span style={{ color: 'var(--text-inactive)' }}>no god present</span>
          ) : (
            present.map((aid) => {
              const agent = world.agents[aid];
              const glyph = DEITY_GLYPHS[aid]?.glyph;
              return (
                <AgentBadge
                  key={aid}
                  name={agent?.name ?? aid}
                  faction={(agent?.faction ?? 'none') as Faction}
                  power={agent?.power ?? 0}
                  size="row"
                  showDomain
                  {...(agent?.domain ? { domain: agent.domain } : {})}
                  {...(glyph ? { glyph } : {})}
                  onClick={() => onSelectAgent(aid)}
                />
              );
            })
          )}
        </div>
      </div>

      <div>
        <span className="pn-label">declared this tick</span>
        <div style={{ marginTop: 'var(--s-2)' }}>
          {intents.length === 0 ? (
            <span style={{ color: 'var(--text-muted)' }}>—</span>
          ) : (
            intents.map((i) => <IntentRow key={i.id} intent={i} world={world} showDetail />)
          )}
        </div>
      </div>
    </>
  );
}
