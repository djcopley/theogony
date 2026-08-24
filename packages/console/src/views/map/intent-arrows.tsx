import type { AgentId, SimEvent, WorldState } from '@theogony/core';

/* The intent overlay — Spec §B3.2, "the single most important feature of this screen".
   One `Intent` per `action.declared` event at the selected tick: a travel intent (`args.to`
   names a location) reads as actor's-location -> destination; a targeted-tool intent
   (`args.target` names another agent) reads as actor's-location -> target's-location; anything
   else is self/local and gets a pending ring on the actor's own node instead of an arrow.
   `fromLoc`/`toLoc` are resolved against `prevWorld` (the world as of the END of the prior tick,
   i.e. before this tick's own resolution effects) so the arrow reads as "where the actor stood
   when it declared", not wherever `agent.moved` may have already carried it this same tick. */

export type IntentOutcome = 'pending' | 'ok' | 'failed';

export interface Intent {
  id: string;
  actor: AgentId;
  tool: string;
  args: Record<string, unknown>;
  fromLoc: string | null;
  /** Destination location id, or null for a self/local intent (no spatial reading). */
  toLoc: string | null;
  /** Raw target for display: the destination location id, or the targeted agent's id. */
  targetLabel: string | null;
  tick: number;
  seq: number;
  outcome: IntentOutcome;
  intervention: boolean;
}

const DESTINATION_ARG_KEYS = ['to', 'target', 'location', 'destination', 'at'] as const;

interface Destination {
  toLoc: string | null;
  targetLabel: string | null;
}

function resolveDestination(args: Record<string, unknown>, prevWorld: WorldState): Destination {
  for (const key of DESTINATION_ARG_KEYS) {
    const value = args[key];
    if (typeof value !== 'string') {
      continue;
    }
    if (prevWorld.locations[value]) {
      return { toLoc: value, targetLabel: value };
    }
    const agentLocation = prevWorld.agents[value]?.location;
    if (agentLocation) {
      return { toLoc: agentLocation, targetLabel: value };
    }
  }
  return { toLoc: null, targetLabel: null };
}

/** Every `action.declared` intent at `tick`, spatial or not — non-spatial intents still need to
 * appear in the side panel's "declared this tick" list even though they render no arrow. */
export function deriveIntents(
  events: SimEvent[],
  tick: number,
  world: WorldState,
  prevWorld: WorldState,
): Intent[] {
  const declared = events.filter((e) => e.tick === tick && e.type === 'action.declared' && e.actor);

  return declared.map((ev) => {
    const actor = ev.actor as AgentId;
    const payload = ev.payload as { tool?: unknown; args?: unknown };
    const tool = typeof payload.tool === 'string' ? payload.tool : 'unknown';
    const args = (payload.args as Record<string, unknown>) ?? {};
    const fromLoc = prevWorld.agents[actor]?.location ?? world.agents[actor]?.location ?? null;

    const { toLoc, targetLabel } = resolveDestination(args, prevWorld);

    const resolved = events.find(
      (e) =>
        e.tick === tick &&
        e.type === 'action.resolved' &&
        e.actor === actor &&
        (e.payload as { declaredSeq?: number }).declaredSeq === ev.seq,
    );
    const outcome: IntentOutcome = resolved
      ? (resolved.payload as { outcome?: string }).outcome === 'ok'
        ? 'ok'
        : 'failed'
      : 'pending';

    return {
      id: `ev_${ev.tick}_${ev.seq}`,
      actor,
      tool,
      args,
      fromLoc,
      toLoc,
      targetLabel,
      tick: ev.tick,
      seq: ev.seq,
      outcome,
      intervention: ev.intervention,
    };
  });
}

interface Point {
  x: number;
  y: number;
}

/** Quadratic bezier path `M a Q control b`, control point offset ~8 units perpendicular to the
 * chord, per design-notes §6. */
export function bezierPath(a: Point, b: Point): string {
  const control = bezierControl(a, b);
  return `M ${a.x} ${a.y} Q ${control.x} ${control.y} ${b.x} ${b.y}`;
}

function bezierControl(a: Point, b: Point): Point {
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  return { x: mx + nx * 8, y: my + ny * 8 };
}

/** The bezier's midpoint (t=0.5), via De Casteljau — where the `failed` chip floats. */
export function bezierMidpoint(a: Point, b: Point): Point {
  const c = bezierControl(a, b);
  return {
    x: 0.25 * a.x + 0.5 * c.x + 0.25 * b.x,
    y: 0.25 * a.y + 0.5 * c.y + 0.25 * b.y,
  };
}

function arrowColor(outcome: IntentOutcome): string {
  switch (outcome) {
    case 'ok':
      return 'var(--upheld)';
    case 'failed':
      return 'var(--conflict)';
    default:
      return 'var(--pending)';
  }
}

export interface IntentArrowsProps {
  intents: Intent[];
  positions: Record<string, Point>;
  show?: boolean;
  /** True when the selected tick is behind the live tick — past ticks show only final
   * (resolved) states, no dashed pending arrows/rings (design-notes §2.1). */
  pastTick?: boolean;
}

export function IntentArrows({
  intents,
  positions,
  show = true,
  pastTick = false,
}: IntentArrowsProps) {
  if (!show) {
    return null;
  }
  const visible = pastTick ? intents.filter((i) => i.outcome !== 'pending') : intents;
  const chips: { intent: Intent; at: Point }[] = [];

  const svg = (
    <svg
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
      pointerEvents="none"
      aria-hidden="true"
    >
      {visible.map((intent) => {
        const dashed = intent.outcome === 'pending';
        const color = arrowColor(intent.outcome);
        const fromPos = intent.fromLoc ? positions[intent.fromLoc] : undefined;
        const toPos = intent.toLoc ? positions[intent.toLoc] : undefined;
        // Self/local intent: a small pending ring on the actor's own node.
        const local =
          !intent.toLoc || !toPos || (fromPos && fromPos.x === toPos.x && fromPos.y === toPos.y);

        if (local) {
          if (!fromPos) {
            return null;
          }
          return (
            <circle
              key={intent.id}
              data-testid={`intent-ring-${intent.id}`}
              data-outcome={intent.outcome}
              cx={fromPos.x}
              cy={fromPos.y}
              r={7}
              fill="none"
              stroke={color}
              strokeWidth={1.6}
              vectorEffect="non-scaling-stroke"
              strokeDasharray={dashed ? '5 4' : undefined}
            />
          );
        }

        if (!fromPos || !toPos) {
          return null;
        }
        if (intent.outcome === 'failed') {
          chips.push({ intent, at: bezierMidpoint(fromPos, toPos) });
        }

        return (
          <g key={intent.id}>
            <path
              data-testid={`intent-arrow-${intent.id}`}
              data-outcome={intent.outcome}
              d={bezierPath(fromPos, toPos)}
              fill="none"
              stroke={color}
              strokeWidth={1.6}
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
              strokeDasharray={dashed ? '5 4' : undefined}
            />
            <circle cx={toPos.x} cy={toPos.y} r={0.7} fill={color} />
          </g>
        );
      })}
    </svg>
  );

  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }} aria-hidden="true">
      {svg}
      {chips.map(({ intent, at }) => (
        <span
          key={`${intent.id}-chip`}
          data-testid={`intent-failed-${intent.id}`}
          style={{
            position: 'absolute',
            left: `${at.x}%`,
            top: `${at.y}%`,
            transform: 'translate(-50%, -50%)',
            display: 'inline-flex',
            alignItems: 'center',
            padding: '1px 5px',
            borderRadius: 'var(--r-2)',
            border: 'var(--line-1) solid var(--conflict-line)',
            background: 'var(--conflict-fill)',
            font: 'var(--w-bold) var(--size-data-s) / 1.3 var(--font-sans)',
            letterSpacing: 'var(--track-label)',
            textTransform: 'uppercase',
            color: 'var(--conflict-hi)',
            whiteSpace: 'nowrap',
          }}
        >
          failed
        </span>
      ))}
    </div>
  );
}
