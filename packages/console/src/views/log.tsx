import { useVirtualizer } from '@tanstack/react-virtual';
import type { AgentId, SimEvent, WorldState } from '@theogony/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { computeProjections } from '../data/projections';
import { eventOutcome, eventRef } from '../data/records';
import type { LogFilter } from '../data/store';
import { useStore } from '../data/store';
import type { AgentBadgeProps, Faction } from '../ds';
import { DEITY_GLYPHS, EventRow } from '../ds';
import { HOUSEKEEPING_TYPES, VERB_MAP } from './verbs';

/* Event log — the run's spine, and the surface every event link in the console lands on.

   The log is the canonical home of an event: opening one from the map, the myth feed or the
   interference panel switches here, selects that row and opens the record drawer beside it, so
   there is exactly one place an event is read. Filters are the design's five `show` buttons plus
   the housekeeping escape hatch (engine bookkeeping is excluded by default and can be shown).
   Virtualized with @tanstack/react-virtual so a 5k+ event branch only mounts a small window. */

// Fixed row-height estimate rather than reading `--row-h` (a density-dependent CSS var): the
// virtualizer needs a JS number up front, and re-measuring per row would require
// `measureElement`, which touches real layout the jsdom test environment can't provide. 34px
// matches the comfortable density default; a mismatch against compact density only costs a
// slightly loose scroll range, never a broken one.
const ROW_HEIGHT = 34;

/** The drawer's width — the rows give it back as right margin rather than sliding under it, so a
 * selected row stays fully readable next to the record it opened. */
const DRAWER_WIDTH = 460;

const FILTERS: { key: LogFilter; label: string }[] = [
  { key: 'all', label: 'all' },
  { key: 'failed', label: 'failed' },
  { key: 'oaths', label: 'oaths' },
  { key: 'messages', label: 'messages' },
  { key: 'interference', label: 'interference' },
];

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

function deriveTarget(ev: SimEvent, world: WorldState | null): string | null {
  const raw = ev.target ?? rawTarget(ev);
  if (!raw) {
    return null;
  }
  return world?.agents[raw]?.name ?? world?.locations[raw]?.name ?? raw;
}

function rawTarget(ev: SimEvent): string | null {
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

/** The dim trailing clause on a row — the one detail that makes the row worth opening. */
function rowDetail(ev: SimEvent): string | null {
  const p = ev.payload as Record<string, unknown>;
  if (ev.type === 'action.declared' && p.args && Object.keys(p.args).length > 0) {
    return JSON.stringify(p.args);
  }
  if (ev.type === 'action.resolved' && typeof p.reason === 'string') {
    return p.reason;
  }
  if (ev.type === 'message.sent' && typeof p.provenance === 'string') {
    return p.provenance === 'genuine' ? null : p.provenance;
  }
  return null;
}

/** Does this event touch an oath the world knows about? */
function touchesOath(ev: SimEvent, world: WorldState | null): boolean {
  if (ev.type.startsWith('oath.')) {
    return true;
  }
  if (!world) {
    return false;
  }
  const p = ev.payload as Record<string, unknown>;
  return [ev.target, p.oath, p.oathId].some(
    (id) => typeof id === 'string' && world.oaths.some((o) => o.id === id),
  );
}

function matchesFilter(
  ev: SimEvent,
  filter: LogFilter,
  world: WorldState | null,
  events: SimEvent[],
): boolean {
  switch (filter) {
    case 'failed': {
      const outcome = eventOutcome(ev, events);
      return outcome === 'conflict' || outcome === 'violation';
    }
    case 'oaths':
      return touchesOath(ev, world);
    case 'messages':
      return ev.type === 'message.sent';
    case 'interference':
      return ev.intervention;
    default:
      return true;
  }
}

export function LogView() {
  const scenario = useStore((s) => s.scenario);
  const events = useStore((s) => s.events);
  const branch = useStore((s) => s.branch);
  const tick = useStore((s) => s.tick);
  const liveTick = useStore((s) => s.liveTick);
  const filter = useStore((s) => s.logFilter);
  const setLogFilter = useStore((s) => s.setLogFilter);
  const logSelection = useStore((s) => s.logSelection);
  const openEventInLog = useStore((s) => s.openEventInLog);
  const drawerOpen = useStore((s) => s.detail.length > 0);

  const [housekeeping, setHousekeeping] = useState(false);
  const [following, setFollowing] = useState(true);

  const scrollRef = useRef<HTMLDivElement>(null);

  const world = useMemo(() => {
    if (!scenario || !branch) {
      return null;
    }
    return computeProjections(scenario, events, branch, tick).world;
  }, [scenario, events, branch, tick]);

  const branchEvents = useMemo(
    () =>
      events
        .filter((ev) => ev.branchId === branch && ev.tick <= tick)
        .sort((a, b) => a.tick - b.tick || a.seq - b.seq),
    [events, branch, tick],
  );

  const shown = useMemo(
    () =>
      branchEvents.filter(
        (ev) =>
          !(ev.visibility.kind === 'hidden' && !housekeeping && HOUSEKEEPING_TYPES.has(ev.type)),
      ),
    [branchEvents, housekeeping],
  );

  const filtered = useMemo(
    () => shown.filter((ev) => matchesFilter(ev, filter, world, branchEvents)),
    [shown, filter, world, branchEvents],
  );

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
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--s-3)',
          height: 34,
          minHeight: 34,
          padding: '0 var(--panel-pad)',
          borderBottom: 'var(--line-1) solid var(--border-hair)',
          background: 'var(--surface-panel)',
          overflow: 'hidden',
        }}
      >
        <span className="pn-label" style={{ flex: '0 0 auto' }}>
          event log
        </span>
        <span
          className="pn-mono"
          style={{
            flex: '0 0 auto',
            fontSize: 'var(--size-data-s)',
            color: 'var(--text-muted)',
          }}
        >
          {filtered.length} of {shown.length} events
        </span>

        <div style={{ flex: 1, minWidth: 'var(--s-3)' }} />

        {!following && (
          <button
            type="button"
            onClick={() => setFollowing(true)}
            className="pn-mono"
            style={{
              flex: '0 0 auto',
              height: 20,
              padding: '0 var(--s-3)',
              background: 'transparent',
              border: 'var(--line-1) solid var(--border-strong)',
              borderRadius: 'var(--r-1)',
              color: 'var(--text-muted)',
              fontSize: 'var(--size-data-s)',
              cursor: 'pointer',
            }}
          >
            resume following
          </button>
        )}
        <button
          type="button"
          onClick={() => setHousekeeping((v) => !v)}
          title="Engine bookkeeping events — phase markers and agent selection"
          className="pn-mono"
          style={{
            flex: '0 0 auto',
            height: 20,
            padding: '0 var(--s-3)',
            background: housekeeping ? 'var(--surface-selected)' : 'transparent',
            border: 'var(--line-1) solid var(--border-strong)',
            borderRadius: 'var(--r-1)',
            color: housekeeping ? 'var(--text-primary)' : 'var(--text-muted)',
            fontSize: 'var(--size-data-s)',
            cursor: 'pointer',
          }}
        >
          housekeeping
        </button>

        <span className="pn-label" style={{ flex: '0 0 auto' }}>
          show
        </span>
        <div style={{ flex: '0 0 auto', display: 'flex', alignItems: 'center', gap: 3 }}>
          {FILTERS.map((f) => {
            const active = filter === f.key;
            return (
              <button
                key={f.key}
                type="button"
                onClick={() => setLogFilter(f.key)}
                style={{
                  height: 20,
                  padding: '0 var(--s-3)',
                  background: active ? 'var(--surface-selected)' : 'transparent',
                  border: 'var(--line-1) solid var(--border-strong)',
                  borderRadius: 'var(--r-1)',
                  color: active ? 'var(--text-primary)' : 'var(--text-muted)',
                  font: 'var(--w-bold) var(--size-data-s) / 1 var(--font-sans)',
                  letterSpacing: 'var(--track-label)',
                  textTransform: 'uppercase',
                  whiteSpace: 'nowrap',
                  cursor: 'pointer',
                }}
              >
                {f.label}
              </button>
            );
          })}
        </div>
      </div>

      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="pn-scroll"
        style={{
          flex: 1,
          minHeight: 0,
          minWidth: 520,
          overflowY: 'auto',
          position: 'relative',
          marginRight: drawerOpen ? DRAWER_WIDTH : 0,
        }}
      >
        {filtered.length === 0 ? (
          <div
            style={{
              padding: 'var(--panel-pad)',
              fontSize: 'var(--size-data-m)',
              color: 'var(--text-muted)',
            }}
          >
            No event matches this filter in this run.
          </div>
        ) : (
          <div style={{ height: virtualizer.getTotalSize(), width: '100%', position: 'relative' }}>
            {virtualizer.getVirtualItems().map((item) => {
              const ev = filtered[item.index];
              if (!ev) {
                return null;
              }
              const ref = eventRef(ev);
              const detail = rowDetail(ev);
              return (
                <div
                  key={ref}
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
                    target={deriveTarget(ev, world)}
                    outcome={eventOutcome(ev, branchEvents)}
                    eventId={ref.slice('event:'.length)}
                    {...(detail ? { detail } : {})}
                    interference={ev.intervention}
                    selected={logSelection === ref}
                    onSelect={() => openEventInLog(ref)}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
