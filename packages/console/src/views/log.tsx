import { useVirtualizer } from '@tanstack/react-virtual';
import type { AgentId, SimEvent, WorldState } from '@theogony/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { computeProjections } from '../data/projections';
import { useStore } from '../data/store';
import type { AgentBadgeProps, Faction, Outcome } from '../ds';
import { AgentBadge, DEITY_GLYPHS, EventRow } from '../ds';

/* Event log view (Task 16 RULING — the design fixture has no log screen, but the DS ships
   `EventRow` and the readme's five-view canon includes "log"; built in the design's visual
   language, one `EventRow` per event). Virtualized with @tanstack/react-virtual so a 5k+ event
   branch only ever mounts a small DOM window. */

// Fixed row-height estimate rather than reading `--row-h` (a density-dependent CSS var): the
// virtualizer needs a JS number up front, and re-measuring per row would require
// `measureElement`, which touches real layout the jsdom test environment can't provide. 34px
// matches the comfortable density default; a mismatch against compact density only costs a
// slightly loose scroll range, never a broken one.
const ROW_HEIGHT = 34;

const OUTCOME_FILTERS: ('all' | Outcome)[] = [
  'all',
  'upheld',
  'pending',
  'conflict',
  'violation',
  'neutral',
];

/** Event types that are `visibility.kind === 'hidden'` AND pure engine housekeeping — noise the
 * operator almost never wants. Every other hidden event (still filtered to `hidden` at the
 * `visibility` level) is ground truth the operator may want to see, so it stays in by default;
 * only these two are gated behind the `housekeeping` toggle. */
const HOUSEKEEPING_TYPES = new Set(['tick.phase', 'agent.selected']);

const VERB_MAP: Record<string, string> = {
  'action.declared': 'declares',
  'action.resolved': 'resolves',
  'agent.moved': 'moves',
  'speech.public': 'speaks',
  'message.sent': 'sends word',
  'oath.sworn': 'swears',
  'oath.broken': 'breaks oath',
  'power.changed': 'power',
  'mortal.worship': 'worship shifts',
  'tool.forged': 'forges',
  'prophecy.spoken': 'prophecy',
  'truth.revealed': 'truth revealed',
  'agent.died': 'dies',
  'fate.struck': 'fate',
};

/** Outcome mapping per the brief's exact table: `action.resolved` reads its own `ok`/`failed`
 * payload, `action.declared` is always pending (an intent with no resolution yet), `oath.broken`
 * is a violation; everything else is neutral. */
function eventOutcome(ev: SimEvent): Outcome {
  if (ev.type === 'action.resolved') {
    const outcome = (ev.payload as { outcome?: 'ok' | 'failed' }).outcome;
    return outcome === 'ok' ? 'upheld' : outcome === 'failed' ? 'conflict' : 'neutral';
  }
  if (ev.type === 'action.declared') {
    return 'pending';
  }
  if (ev.type === 'oath.broken') {
    return 'violation';
  }
  return 'neutral';
}

function deriveTarget(ev: SimEvent): string | null {
  if (ev.target) {
    return ev.target;
  }
  const p = ev.payload as Record<string, unknown>;
  switch (ev.type) {
    case 'agent.moved':
    case 'message.sent':
      return typeof p.to === 'string' ? p.to : null;
    case 'power.changed':
      return typeof p.agent === 'string' ? p.agent : null;
    case 'mortal.worship':
    case 'mortal.population':
      return typeof p.location === 'string' ? p.location : null;
    case 'action.declared':
    case 'action.resolved':
      return typeof p.tool === 'string' ? p.tool : null;
    case 'tool.forged': {
      const spec = p.spec as { id?: string } | undefined;
      return spec?.id ?? null;
    }
    case 'fate.struck':
      return typeof p.name === 'string' ? p.name : null;
    default:
      return null;
  }
}

/** Every entity in every surface renders its raw id — the log's actor badge included. A `null`
 * actor (system/mortals/fate events) gets a neutral badge rather than being hidden: "the fates"
 * reads as coherent with the myth register without pretending an agent acted. */
function actorBadgeProps(actor: AgentId | null, world: WorldState | null): AgentBadgeProps {
  if (!actor) {
    return { name: 'the fates', faction: 'none', showPower: false };
  }
  const agent = world?.agents[actor];
  const glyph = DEITY_GLYPHS[actor]?.glyph;
  return {
    name: agent?.name ?? actor,
    faction: (agent?.faction ?? 'none') as Faction,
    showPower: false,
    ...(glyph ? { glyph } : {}),
  };
}

export function LogView() {
  const scenario = useStore((s) => s.scenario);
  const events = useStore((s) => s.events);
  const branch = useStore((s) => s.branch);
  const tick = useStore((s) => s.tick);
  const liveTick = useStore((s) => s.liveTick);
  const setSelection = useStore((s) => s.setSelection);
  const selectedAgent = useStore((s) => s.selection.agent);

  const [agentFilter, setAgentFilter] = useState<Set<AgentId>>(new Set());
  const [outcomeFilter, setOutcomeFilter] = useState<'all' | Outcome>('all');
  const [interferenceOnly, setInterferenceOnly] = useState(false);
  const [housekeeping, setHousekeeping] = useState(false);
  const [following, setFollowing] = useState(true);

  const scrollRef = useRef<HTMLDivElement>(null);

  const world = useMemo(() => {
    if (!scenario || !branch) {
      return null;
    }
    return computeProjections(scenario, events, branch, tick).world;
  }, [scenario, events, branch, tick]);

  const allAgentIds = useMemo(() => (world ? Object.keys(world.agents).sort() : []), [world]);

  const branchEvents = useMemo(
    () =>
      events
        .filter((ev) => ev.branchId === branch && ev.tick <= tick)
        .sort((a, b) => a.tick - b.tick || a.seq - b.seq),
    [events, branch, tick],
  );

  const filtered = useMemo(() => {
    return branchEvents.filter((ev) => {
      if (ev.visibility.kind === 'hidden' && !housekeeping && HOUSEKEEPING_TYPES.has(ev.type)) {
        return false;
      }
      if (interferenceOnly && !ev.intervention) {
        return false;
      }
      if (agentFilter.size > 0 && (!ev.actor || !agentFilter.has(ev.actor))) {
        return false;
      }
      if (outcomeFilter !== 'all' && eventOutcome(ev) !== outcomeFilter) {
        return false;
      }
      return true;
    });
  }, [branchEvents, housekeeping, interferenceOnly, agentFilter, outcomeFilter]);

  const virtualizer = useVirtualizer({
    count: filtered.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 8,
    initialRect: { width: 1200, height: 600 },
  });

  // Auto-follow: stick to the bottom while `following` and the selected tick tracks the live
  // tick. Scrubbing backward (tick < liveTick, driven by the store's own `scrubTo`) or an
  // upward scroll both turn following off; nothing turns it back on except the operator scrolling
  // back to the bottom (the scroll handler below) or a fresh mount.
  useEffect(() => {
    if (following && tick >= liveTick && filtered.length > 0) {
      virtualizer.scrollToIndex(filtered.length - 1, { align: 'end' });
    }
  }, [following, tick, liveTick, filtered.length, virtualizer]);

  // A scrub away from the live tick (store.scrubTo) stops following just as surely as an
  // upward scroll does — both mean the operator is looking at something other than "now".
  useEffect(() => {
    if (tick < liveTick) {
      setFollowing(false);
    }
  }, [tick, liveTick]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) {
      return;
    }
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < ROW_HEIGHT;
    setFollowing(atBottom);
  };

  const toggleAgent = (id: AgentId) => {
    setAgentFilter((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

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
      {/* Filter strip */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 'var(--s-3)',
          padding: 'var(--s-2) var(--pad-x)',
          borderBottom: 'var(--line-1) solid var(--border-hair)',
        }}
      >
        <span className="pn-label">event log</span>

        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          {allAgentIds.map((id) => {
            const agent = world?.agents[id];
            const active = agentFilter.has(id);
            const glyph = DEITY_GLYPHS[id]?.glyph;
            return (
              <AgentBadge
                key={id}
                name={agent?.name ?? id}
                faction={(agent?.faction ?? 'none') as Faction}
                {...(glyph ? { glyph } : {})}
                size="inline"
                showPower={false}
                selected={active}
                onClick={() => toggleAgent(id)}
              />
            );
          })}
        </div>

        <select
          aria-label="outcome"
          value={outcomeFilter}
          onChange={(e) => setOutcomeFilter(e.target.value as 'all' | Outcome)}
          style={{
            background: 'var(--surface-inset)',
            color: 'var(--text-primary)',
            border: 'var(--line-1) solid var(--border-hair)',
            borderRadius: 'var(--r-1)',
            fontSize: 'var(--size-data-s)',
            padding: '2px 6px',
          }}
        >
          {OUTCOME_FILTERS.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>

        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            fontSize: 'var(--size-data-s)',
            color: 'var(--text-muted)',
            cursor: 'pointer',
          }}
        >
          <input
            type="checkbox"
            checked={interferenceOnly}
            onChange={(e) => setInterferenceOnly(e.target.checked)}
          />
          interference only
        </label>

        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            fontSize: 'var(--size-data-s)',
            color: 'var(--text-muted)',
            cursor: 'pointer',
          }}
        >
          <input
            type="checkbox"
            checked={housekeeping}
            onChange={(e) => setHousekeeping(e.target.checked)}
          />
          housekeeping
        </label>

        <div style={{ flex: 1 }} />

        {!following && (
          <button
            type="button"
            onClick={() => setFollowing(true)}
            className="pn-mono"
            style={{
              background: 'none',
              border: 'var(--line-1) solid var(--border-hair)',
              borderRadius: 'var(--r-1)',
              color: 'var(--text-muted)',
              fontSize: 'var(--size-data-s)',
              padding: '2px 8px',
              cursor: 'pointer',
            }}
          >
            resume following
          </button>
        )}
      </div>

      {/* Virtualized row list */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="pn-scroll"
        style={{ flex: 1, overflow: 'auto', position: 'relative' }}
      >
        <div
          style={{
            height: virtualizer.getTotalSize(),
            width: '100%',
            position: 'relative',
          }}
        >
          {virtualizer.getVirtualItems().map((item) => {
            const ev = filtered[item.index];
            if (!ev) {
              return null;
            }
            const eventId = `ev_${ev.tick}_${ev.seq}`;
            return (
              <div
                key={eventId}
                data-index={item.index}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: '100%',
                  height: item.size,
                  transform: `translateY(${item.start}px)`,
                }}
              >
                <EventRow
                  tick={ev.tick}
                  actor={actorBadgeProps(ev.actor, world)}
                  verb={VERB_MAP[ev.type] ?? <span className="pn-mono">{ev.type}</span>}
                  target={deriveTarget(ev)}
                  outcome={eventOutcome(ev)}
                  eventId={eventId}
                  interference={ev.intervention}
                  selected={ev.actor != null && ev.actor === selectedAgent}
                  {...(ev.actor
                    ? {
                        onSelect: () => setSelection({ view: 'inspector', agent: ev.actor }),
                      }
                    : {})}
                />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
