import type { AgentId, NewEvent, RNG, SimEvent, Tool, ToolId, WorldState } from '@theogony/core';
import { foldWorld } from '@theogony/core';

/** One declared action, as read back from a tick's `action.declared` events. */
export interface DeclaredAction {
  agent: AgentId;
  tool: ToolId;
  args: Record<string, unknown>;
  priority: number;
  declaredSeq: number;
}

/**
 * Deterministic tick resolver (Spec §A5.1). Imports no specific tool and no specific god —
 * entirely generic over `tools`.
 *
 * Actions are ordered `(priority asc, agent asc)` and resolved one at a time. State is
 * re-projected between actions (via `foldWorld`, fed synthetic `SimEvent`s so we can reuse the
 * same pure fold the persisted projection uses) so later actions in the tick observe the
 * effects of earlier ones.
 */
export function resolveTick(
  state: WorldState,
  declared: DeclaredAction[],
  tools: Map<ToolId, Tool>,
  rng: RNG,
): NewEvent[] {
  const ordered = [...declared].sort((a, b) => {
    if (a.priority !== b.priority) {
      return a.priority - b.priority;
    }
    return a.agent < b.agent ? -1 : a.agent > b.agent ? 1 : 0;
  });

  let working = state;
  const out: NewEvent[] = [];

  for (const action of ordered) {
    const events = resolveOne(working, action, tools, rng);
    out.push(...events);
    for (const ev of events) {
      working = foldWorld(working, toEventStub(working, ev));
    }
  }

  return out;
}

/**
 * Resolver-internal events aren't persisted (with a real runId/branchId/seq) until the
 * TickMachine appends them; `foldWorld` only reads `type`/`actor`/`target`/`location`/`payload`,
 * so these placeholders are safe.
 */
function toEventStub(state: WorldState, ev: NewEvent): SimEvent {
  return { ...ev, runId: '', branchId: '', tick: state.tick, seq: 0 };
}

function resolveOne(
  state: WorldState,
  action: DeclaredAction,
  tools: Map<ToolId, Tool>,
  rng: RNG,
): NewEvent[] {
  const fail = (reason: string): NewEvent[] => [resolvedEvent(action, 'failed', reason)];

  const tool = tools.get(action.tool);
  if (!tool) {
    return fail(`unknown tool: ${action.tool}`);
  }

  const parsed = tool.argsSchema.safeParse(action.args);
  if (!parsed.success) {
    return fail(parsed.error.message);
  }

  const pre = tool.precondition(state, action.agent, parsed.data);
  if (!pre.ok) {
    return fail(pre.reason ?? 'precondition failed');
  }

  const cost = tool.cost(state, action.agent, parsed.data);
  const power = state.agents[action.agent]?.power ?? 0;
  if (power < cost) {
    return fail(`insufficient power: need ${cost}, have ${power}`);
  }

  const costEvent: NewEvent = {
    type: 'power.changed',
    actor: action.agent,
    target: action.agent,
    location: state.agents[action.agent]?.location ?? null,
    // Deliberately hidden: agents still see their own current power via the world projection
    // in their context each tick, so nothing is concealed from them. `hidden` here only keeps
    // this bookkeeping deduction out of narrative observation feeds (e.g. what other agents
    // could witness) — it is not a determinism or information-hiding concern for the actor.
    visibility: { kind: 'hidden' },
    payload: { agent: action.agent, delta: -cost, reason: 'tool-cost' },
    intervention: false,
  };

  const working = foldWorld(state, toEventStub(state, costEvent));

  const toolEvents = tool.resolve(working, action.agent, parsed.data, rng);
  const visibility = tool.visibility(working, action.agent, parsed.data, toolEvents);
  const taggedEvents = toolEvents.map((e) => ({ ...e, visibility }));

  return [costEvent, ...taggedEvents, resolvedEvent(action, 'ok')];
}

function resolvedEvent(
  action: DeclaredAction,
  outcome: 'ok' | 'failed',
  reason?: string,
): NewEvent {
  return {
    type: 'action.resolved',
    actor: action.agent,
    target: null,
    location: null,
    visibility: { kind: 'hidden' },
    payload:
      reason === undefined
        ? { tool: action.tool, declaredSeq: action.declaredSeq, outcome }
        : { tool: action.tool, declaredSeq: action.declaredSeq, outcome, reason },
    intervention: false,
  };
}
