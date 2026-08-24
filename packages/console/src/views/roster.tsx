import type { AgentId, SimEvent } from '@theogony/core';
import { useMemo, useState } from 'react';
import { computeProjections } from '../data/projections';
import { useStore } from '../data/store';
import type { Faction } from '../ds';
import { AgentBadge, DEITY_GLYPHS, Glyph, SYSTEM_GLYPHS, StatDelta, powerLevel } from '../ds';

/* Roster view, per design-notes §2.2 exactly: 34px header (count + sort toggles), 28px column
   header row, scrollable 8-column rows, fixed death-alert footer. Everything derives from the
   world/worship/divergence projections at the console's *selected* tick, folded tick-over-tick
   for the StatDelta deltas — see data/projections.ts's memo. */

type SortKey = 'worship' | 'power' | 'divergence' | 'oaths';

const SORT_KEYS: SortKey[] = ['worship', 'power', 'divergence', 'oaths'];

/** A death within this many ticks of the selected tick still gets the roster footer alert. */
const DEATH_ALERT_WINDOW = 20;

const GRID = '1.5fr 1.1fr 1fr 76px 96px auto auto 0.9fr';

interface Row {
  id: AgentId;
  name: string;
  domain: string;
  faction: string;
  glyph: string | undefined;
  power: number;
  powerDelta: number;
  worship: number;
  worshipDelta: number;
  divergence: number;
  oaths: number;
  modelTier: string;
  dead: boolean;
  deathTick: number | null;
  location: string;
}

/** The tick of the `agent.died` event for `agentId` on `branch`, or null if it never died (or
 * the death isn't in the folded event window). `target` carries the dead agent per
 * `foldWorld`'s `agent.died` case (falling back to `actor` — see that fold for why). */
function findDeathTick(events: SimEvent[], branch: string, agentId: AgentId): number | null {
  let latest: SimEvent | null = null;
  for (const ev of events) {
    if (ev.branchId !== branch || ev.type !== 'agent.died') {
      continue;
    }
    const target = ev.target ?? ev.actor;
    if (target !== agentId) {
      continue;
    }
    if (!latest || ev.tick > latest.tick || (ev.tick === latest.tick && ev.seq > latest.seq)) {
      latest = ev;
    }
  }
  return latest ? latest.tick : null;
}

function joinNames(names: string[]): { list: string; verb: string } {
  if (names.length === 1) {
    return { list: names[0] as string, verb: 'moved' };
  }
  if (names.length === 2) {
    return { list: `${names[0]} and ${names[1]}`, verb: 'both moved' };
  }
  return {
    list: `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`,
    verb: 'all moved',
  };
}

export function RosterView() {
  const scenario = useStore((s) => s.scenario);
  const events = useStore((s) => s.events);
  const branch = useStore((s) => s.branch);
  const tick = useStore((s) => s.tick);
  const selectedAgent = useStore((s) => s.selection.agent);
  const setSelection = useStore((s) => s.setSelection);
  const [sort, setSort] = useState<SortKey>('power');

  const data = useMemo(() => {
    if (!scenario || !branch) {
      return null;
    }
    const proj = computeProjections(scenario, events, branch, tick);
    const prevProj = computeProjections(scenario, events, branch, Math.max(0, tick - 1));

    const rows: Row[] = Object.keys(proj.world.agents)
      .sort()
      .map((id) => {
        const agent = proj.world.agents[id];
        if (!agent) {
          throw new Error(`roster: agent ${id} vanished from its own projection`);
        }
        const prevAgent = prevProj.world.agents[id];
        const worship = (proj.worship.total[id] ?? 0) * 100;
        const prevWorship = (prevProj.worship.total[id] ?? 0) * 100;
        const dead = !agent.alive;
        const location = dead ? '' : (proj.world.locations[agent.location]?.name ?? agent.location);
        return {
          id,
          name: agent.name,
          domain: agent.domain,
          faction: agent.faction,
          glyph: DEITY_GLYPHS[id]?.glyph,
          power: agent.power,
          powerDelta: agent.power - (prevAgent?.power ?? agent.power),
          worship,
          worshipDelta: worship - prevWorship,
          divergence: proj.divergence.perAgent[id] ?? 0,
          oaths: proj.world.oaths.filter((o) => o.sworn_by === id && o.status === 'active').length,
          modelTier: agent.modelTier,
          dead,
          deathTick: dead ? findDeathTick(events, branch, id) : null,
          location,
        };
      });

    const sorted = [...rows].sort((a, b) => b[sort] - a[sort]);
    const liveCount = rows.filter((r) => !r.dead).length;
    const deadCount = rows.length - liveCount;

    // Death alert (§2.2 footer): the most recent death within DEATH_ALERT_WINDOW ticks of the
    // selected tick — real, not fixture-baked. Contenders are agents whose `agent.moved` events
    // carried them INTO the dead god's top-worship region since the death.
    let alert: { name: string; domain: string; deathTick: number; sentence: string } | null = null;
    const recentlyDead = rows
      .filter((r) => r.dead && r.deathTick != null && r.deathTick > tick - DEATH_ALERT_WINDOW)
      .sort((a, b) => (b.deathTick as number) - (a.deathTick as number));
    const dead = recentlyDead[0];
    if (dead?.deathTick != null) {
      // The "vacancy" is the region the dead god held AS OF DEATH, not as of the (possibly much
      // later) selected tick — worship keeps drifting after a death, so folding at `tick` could
      // point at a region the dead god never actually held much worship in.
      const byRegion = computeProjections(scenario, events, branch, dead.deathTick).worship
        .byRegion;
      let topRegion: string | null = null;
      let topShare = -1;
      for (const loc of Object.keys(byRegion).sort()) {
        const share = byRegion[loc]?.[dead.id] ?? 0;
        if (share > topShare) {
          topShare = share;
          topRegion = loc;
        }
      }
      const contenderIds: AgentId[] = [];
      let lastMoveTick = dead.deathTick;
      for (const ev of events) {
        if (
          ev.branchId !== branch ||
          ev.type !== 'agent.moved' ||
          ev.tick <= dead.deathTick ||
          ev.tick > tick ||
          !ev.actor ||
          ev.actor === dead.id
        ) {
          continue;
        }
        const payload = ev.payload as { to?: string };
        if (payload.to !== topRegion) {
          continue;
        }
        if (!contenderIds.includes(ev.actor)) {
          contenderIds.push(ev.actor);
        }
        lastMoveTick = Math.max(lastMoveTick, ev.tick);
      }
      const contenderNames = contenderIds.map((id) => proj.world.agents[id]?.name ?? id);
      const base = `${dead.name} died at t${dead.deathTick}. ${dead.domain} is unclaimed`;
      const sentence =
        contenderNames.length === 0
          ? `${base}.`
          : `${base}: ${joinNames(contenderNames).list} ${joinNames(contenderNames).verb} toward the vacancy at t${lastMoveTick}.`;
      alert = { name: dead.name, domain: dead.domain, deathTick: dead.deathTick, sentence };
    }

    return { rows: sorted, liveCount, deadCount, alert };
  }, [scenario, events, branch, tick, sort]);

  if (!data) {
    return (
      <div
        className="pn-panel"
        style={{ flex: 1, margin: 'var(--s-4)', padding: 'var(--panel-pad)' }}
      >
        <span className="pn-label">roster</span>
      </div>
    );
  }

  const { rows, liveCount, deadCount, alert } = data;

  return (
    <div
      className="pn-panel"
      style={{
        flex: 1,
        margin: 'var(--s-4)',
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
        overflow: 'hidden',
      }}
    >
      {/* Header: 34px */}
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
        <span className="pn-label">roster</span>
        <span
          className="pn-mono"
          style={{ color: 'var(--text-muted)', fontSize: 'var(--size-data-s)' }}
        >
          {liveCount} live · {deadCount} dead
        </span>
        <div style={{ flex: 1 }} />
        <span className="pn-label">sort</span>
        {SORT_KEYS.map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => setSort(key)}
            style={{
              background: 'none',
              border: 0,
              padding: 0,
              cursor: 'pointer',
              fontSize: 'var(--size-data-s)',
              fontWeight: sort === key ? 'var(--w-bold)' : 'var(--w-regular)',
              color: sort === key ? 'var(--text-primary)' : 'var(--text-muted)',
            }}
          >
            {key}
          </button>
        ))}
      </div>

      {/* Column headers: 28px */}
      <div
        className="pn-label"
        style={{
          display: 'grid',
          gridTemplateColumns: GRID,
          columnGap: 'var(--gap-inline)',
          alignItems: 'center',
          height: 28,
          minHeight: 28,
          padding: '0 var(--pad-x)',
          borderBottom: 'var(--line-1) solid var(--border-hair)',
        }}
      >
        <span>agent</span>
        <span>domain</span>
        <span>location</span>
        <span>power</span>
        <span>worship</span>
        <span>divergence</span>
        <span>oaths</span>
        <span>model tier</span>
      </div>

      {/* Rows */}
      <div className="pn-scroll" style={{ flex: 1, overflow: 'auto' }}>
        {rows.map((row) => (
          <div
            key={row.id}
            onClick={() => setSelection({ view: 'inspector', agent: row.id })}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                setSelection({ view: 'inspector', agent: row.id });
              }
            }}
            // biome-ignore lint/a11y/useSemanticElements: an 8-column grid row (agent/domain/
            // location/power/worship/divergence/oaths/tier) isn't expressible as a <button>'s
            // content model; role="button" + a key handler keeps it keyboard-operable instead.
            role="button"
            tabIndex={0}
            style={{
              display: 'grid',
              gridTemplateColumns: GRID,
              columnGap: 'var(--gap-inline)',
              alignItems: 'center',
              minHeight: 'var(--row-h)',
              padding: '0 var(--pad-x)',
              cursor: 'pointer',
              background: selectedAgent === row.id ? 'var(--surface-selected)' : 'transparent',
              borderBottom: 'var(--line-1) solid var(--border-hair)',
            }}
          >
            <AgentBadge
              name={row.name}
              domain={row.domain}
              faction={row.faction as Faction}
              power={powerLevel(row.power)}
              size="row"
              inactive={row.dead}
              {...(row.glyph ? { glyph: row.glyph } : {})}
            />
            <span style={{ color: 'var(--text-muted)', fontSize: 'var(--font-size-row)' }}>
              {row.domain}
            </span>
            {row.dead ? (
              <span className="pn-mono" style={{ color: 'var(--conflict-hi)' }}>
                vacated t{row.deathTick}
              </span>
            ) : (
              <span style={{ color: 'var(--text-body)', fontSize: 'var(--font-size-row)' }}>
                {row.location}
              </span>
            )}
            <StatDelta size="s" value={row.power} delta={row.powerDelta} hueRef={row.faction} />
            <StatDelta
              size="s"
              value={row.worship}
              delta={row.worshipDelta}
              unit="%"
              precision={1}
            />
            <span
              className="pn-mono"
              style={{
                justifySelf: 'start',
                minWidth: 22,
                textAlign: 'center',
                padding: '1px 6px',
                borderRadius: 'var(--r-pill)',
                background: row.divergence > 0 ? 'var(--conflict-fill)' : 'transparent',
                color: row.divergence > 0 ? 'var(--conflict-hi)' : 'var(--text-inactive)',
              }}
            >
              {row.divergence}
            </span>
            <span className="pn-mono" style={{ color: 'var(--text-body)' }}>
              {row.oaths > 0 ? row.oaths : '—'}
            </span>
            <span className="pn-mono" style={{ color: 'var(--text-muted)' }}>
              {row.modelTier}
            </span>
          </div>
        ))}
      </div>

      {/* Death alert footer */}
      {alert && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--s-3)',
            minHeight: 40,
            padding: '0 var(--pad-x)',
            background: 'var(--conflict-fill)',
            color: 'var(--conflict-hi)',
            borderTop: 'var(--line-1) solid var(--conflict-line)',
          }}
        >
          <Glyph name={SYSTEM_GLYPHS.violation} size={16} />
          <span style={{ fontSize: 'var(--size-data-m)' }}>{alert.sentence}</span>
        </div>
      )}
    </div>
  );
}
