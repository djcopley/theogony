import type {
  AgentId,
  BranchId,
  ModelRequest,
  Persona,
  RunId,
  Scenario,
  SimEvent,
  Tool,
  ToolId,
  WorldState,
} from '@theogony/core';
import { projectBeliefs, projectWorld, visibleTo } from '@theogony/core';
import { z } from 'zod';
import { projectForgedTools } from '../forge/runtime.js';
import type { Repository } from '../persistence/index.js';
import {
  metaLine,
  renderAvailableActions,
  renderBeliefs,
  renderCurrentPower,
  renderEventLines,
  renderInbox,
  renderOaths,
  renderPersona,
  renderRolledUpHistory,
  renderSelfNarrative,
  renderToolDefs,
  renderTopology,
  renderTrust,
  renderWorldRules,
} from './render.js';

/** Three-layer prompt context for one agent's think step (Spec §A7). */
export interface AssembledContext {
  /** Stable prefix: persona + world rules + tool defs + topology. Byte-identical across ticks
   * for a given agent — nothing tick-varying belongs here (cacheable, per `ModelRequest.system`). */
  system: string;
  /** Beliefs, trust, active oaths, self-narrative, rolled-up history — changes tick to tick, but
   * not every tick (mostly stable between the agent's own turns). */
  derived: string;
  /** Events visible this tick, inbox, current power, available actions, ending with the
   * `[[meta agent=<id> tick=<n>]]` line (Task 4 contract) — the fastest-changing layer. */
  volatile: string;
}

export interface Assembler {
  /** Pure w.r.t. the (branch, tick) event log: same log in, same context out. */
  assemble(agent: AgentId, tick: number): AssembledContext;
  /**
   * Packages an already-assembled context into a `ModelRequest`. `ctx` MUST be the exact object
   * `assemble(agent, tick)` returned (for the same `agent`) — `AssembledContext`'s shape is
   * pinned to three strings (no room for a tick/grant marker), so this implementation tracks the
   * tool-grant snapshot for `ctx` via object identity rather than by (agent, tick). Passing a
   * `ctx` this `Assembler` never produced, or the right `ctx` for the wrong `agent`, throws
   * (rather than silently substituting stale or empty tool defs).
   */
  toRequest(ctx: AssembledContext, agent: AgentId): ModelRequest;
}

export interface CreateAssemblerDeps {
  scenario: Scenario;
  tools: Map<ToolId, Tool>;
  repo: Repository;
  runId: RunId;
  branch: () => BranchId;
  /** Until Task 11's trust projection exists, defaults to the scenario's static initial matrix. */
  trust?: (agent: AgentId, tick: number) => Record<AgentId, number>;
}

/** `volatile` is capped at this many chars (Spec §A7's 4-8k token target); when a tick's
 * assembled volatile would exceed it, the rolled-up history section is truncated oldest-first
 * until it fits (or is empty). */
const VOLATILE_CAP_CHARS = 32 * 1024;

/** `Persona` has no explicit id field; the agent id is its lowercased `name` (mirrors
 * `tick/machine.ts`'s `personaAgentId` — duplicated locally to avoid an assembler <-> machine
 * import cycle, since `machine.ts` in turn imports `reflectAgentTag` from this module). */
function personaAgentId(persona: Persona): AgentId {
  return persona.name.toLowerCase();
}

function sortByIdAsc<T extends { id: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function defaultTrust(
  scenario: Scenario,
): (agent: AgentId, tick: number) => Record<AgentId, number> {
  return (agent: AgentId): Record<AgentId, number> => scenario.trust[agent] ?? {};
}

function lastReflectionEvent(visible: readonly SimEvent[], agent: AgentId): SimEvent | undefined {
  const reflections = visible.filter((e) => e.type === 'agent.reflected' && e.actor === agent);
  return reflections[reflections.length - 1];
}

function latestSelfNarrative(visible: readonly SimEvent[], agent: AgentId): string | null {
  const last = lastReflectionEvent(visible, agent);
  return last ? (last.payload as { narrative: string }).narrative : null;
}

function inboxFor(visible: readonly SimEvent[], agent: AgentId): { from: string; body: string }[] {
  return visible
    .filter((e) => e.type === 'message.sent' && (e.payload as { to: string }).to === agent)
    .map((e) => {
      const p = e.payload as { from: string; body: string };
      return { from: p.from, body: p.body };
    });
}

function buildVolatile(
  history: readonly string[],
  thisTickEvents: readonly SimEvent[],
  agent: AgentId,
  inbox: { from: string; body: string }[],
  power: number,
  grantedTools: readonly Tool[],
  tick: number,
): string {
  const thisTickLines = renderEventLines(thisTickEvents, agent);
  const parts = [
    renderRolledUpHistory(history),
    ['## This Tick', ...(thisTickLines.length > 0 ? thisTickLines : ['(nothing new)'])].join('\n'),
    renderInbox(inbox),
    renderCurrentPower(power),
    renderAvailableActions(grantedTools),
    metaLine(agent, tick),
  ];
  return parts.join('\n\n');
}

/** Builds the three-layer context assembler (Spec §A7): `system` is a pure function of
 * (agent, scenario, tools) — never re-derived from the event log — while `derived`/`volatile`
 * fold the branch's event log up to and including `tick`. */
export function createAssembler(deps: CreateAssemblerDeps): Assembler {
  const { scenario, tools, repo, runId, branch } = deps;
  const trustFn = deps.trust ?? defaultTrust(scenario);

  const personaByAgent = new Map(scenario.agents.map((p) => [personaAgentId(p), p] as const));
  const sortedTools = sortByIdAsc([...tools.values()]);

  const systemCache = new Map<AgentId, string>();
  function computeSystem(agent: AgentId): string {
    const cached = systemCache.get(agent);
    if (cached !== undefined) return cached;
    const persona = personaByAgent.get(agent);
    const system = [
      persona ? renderPersona(persona) : `## Persona\n(unknown agent ${agent})`,
      renderWorldRules(),
      renderToolDefs(sortedTools),
      renderTopology(scenario.locations),
    ].join('\n\n');
    systemCache.set(agent, system);
    return system;
  }

  // Populated by assemble() for the exact ctx object it returns, read by toRequest() — keyed by
  // object identity (not by agent) so a stale or foreign ctx can never silently pick up another
  // call's grant snapshot (see the Assembler.toRequest doc above). Stores the resolved `Tool[]`
  // themselves (not just ids): a forged tool's materialized `Tool` is tick-dependent (its spec
  // comes from the log up to `tick`), and `toRequest` has no `tick` of its own to re-derive it
  // from — capturing the live objects here is what lets `toRequest` build the SAME toolDefs
  // `assemble()` saw, forged tools included, without re-querying the repo.
  const contextMeta = new WeakMap<
    AssembledContext,
    { agent: AgentId; grantedTools: Tool[]; modelTier: string }
  >();

  function assemble(agent: AgentId, tick: number): AssembledContext {
    const allEvents = repo.readBranch(runId, branch(), tick);
    const worldAt = (t: number): WorldState =>
      projectWorld(
        scenario,
        allEvents.filter((e) => e.tick <= t),
      );
    const world = worldAt(tick);
    const visible = visibleTo(agent, allEvents, worldAt);

    const beliefsByAgent = projectBeliefs(allEvents);
    const beliefs = beliefsByAgent[agent] ?? [];
    const trust = trustFn(agent, tick);
    const narrative = latestSelfNarrative(visible, agent);

    const derived = [
      renderBeliefs(beliefs),
      renderTrust(trust),
      renderOaths(world.oaths, agent),
      renderSelfNarrative(narrative),
    ].join('\n\n');

    const thisTickEvents = visible.filter((e) => e.tick === tick);
    const inbox = inboxFor(visible, agent);
    const agentState = world.agents[agent];
    const power = agentState?.power ?? 0;
    // Task 13: static ∪ forged tools projected from the log up to this tick — a forged tool
    // granted via `tool.forged` (folded into `agentState.tools`, same as any static grant) must
    // actually surface here, or a live model is never told the tool exists even though the
    // resolver would accept a call to it. Scoped to the VOLATILE layer only: `computeSystem`
    // above still renders only `sortedTools` (the static registry), so `system` stays
    // byte-identical across ticks for a given agent regardless of what gets forged — the
    // brief's cache-stability requirement for the stable prefix.
    const effectiveTools = sortByIdAsc([...projectForgedTools(allEvents, tools).values()]);
    const grantedTools = effectiveTools.filter((t) => agentState?.tools.includes(t.id));

    let history: string[] = [];
    for (let t = 0; t < tick; t++) {
      const tickEvents = visible.filter((e) => e.tick === t);
      history.push(...renderEventLines(tickEvents, agent));
    }

    let volatile = buildVolatile(history, thisTickEvents, agent, inbox, power, grantedTools, tick);
    while (volatile.length > VOLATILE_CAP_CHARS && history.length > 0) {
      history = history.slice(1); // truncate rolled-up history oldest-first
      volatile = buildVolatile(history, thisTickEvents, agent, inbox, power, grantedTools, tick);
    }

    // Critical 2 fix: the `adjust` lever's `modelTier` (folded into `agentState.modelTier` by
    // `foldWorld`'s new `agent.adjusted` case) takes effect from the NEXT think call, same as a
    // `revokeTool`/`grantTool` already did via `agentState.tools` above — falls back to the
    // persona's static tier when the agent is unknown to this tick's projected world (shouldn't
    // happen for a real agent id, but avoids ever handing the provider an empty model string).
    const modelTier = agentState?.modelTier ?? personaByAgent.get(agent)?.modelTier ?? 'default';

    const ctx: AssembledContext = { system: computeSystem(agent), derived, volatile };
    contextMeta.set(ctx, { agent, grantedTools, modelTier });
    return ctx;
  }

  function toRequest(ctx: AssembledContext, agent: AgentId): ModelRequest {
    const meta = contextMeta.get(ctx);
    if (!meta) {
      throw new Error(
        "Assembler.toRequest: ctx was not produced by this Assembler's assemble() (or is stale " +
          '— e.g. a plain object literal matching the AssembledContext shape). Call ' +
          'assemble(agent, tick) and pass its exact return value to toRequest.',
      );
    }
    if (meta.agent !== agent) {
      throw new Error(
        `Assembler.toRequest: ctx was assembled for agent '${meta.agent}', not '${agent}' — pass the same agent id used in the assemble() call that produced this ctx.`,
      );
    }

    const toolDefs = meta.grantedTools.map((t) => ({
      name: t.id,
      description: t.description,
      inputSchema: z.toJSONSchema(t.argsSchema) as Record<string, unknown>,
    }));
    return {
      system: ctx.system,
      messages: [{ role: 'user', content: `${ctx.derived}\n\n${ctx.volatile}` }],
      // Critical 2 fix: the folded-at-assemble-time tier (accounts for an `adjust` intervention),
      // not the persona's static one — see the doc comment where `meta.modelTier` is computed.
      model: meta.modelTier,
      maxTokens: 1024,
      toolDefs,
    };
  }

  return { assemble, toRequest };
}

/** The stub-provider script key / `model_calls.agent` tag / prompt-file tag used for an agent's
 * self-narrative rewrite call, so it never collides with their normal think-step call in the same
 * tick (Task 8 self-narrative cadence, stub key `<agent>#reflect@<tick>`). */
export function reflectAgentTag(agent: AgentId): AgentId {
  return `${agent}#reflect`;
}

/**
 * Builds the (cheap, text-only) self-narrative rewrite request issued every
 * `scenario.reflectEveryNTicks` ticks (Task 8): prior narrative + events witnessed since the
 * last reflection (or since the start, for the first one), asking for an updated first-person
 * narrative. Not part of the `Assembler` interface (that interface is normative and limited to
 * `assemble`/`toRequest`) — the tick machine calls this directly for the reflection sub-step.
 */
export function createReflectRequestBuilder(
  deps: CreateAssemblerDeps,
): (agent: AgentId, tick: number) => ModelRequest {
  const { scenario, repo, runId, branch } = deps;
  const personaByAgent = new Map(scenario.agents.map((p) => [personaAgentId(p), p] as const));

  return (agent: AgentId, tick: number): ModelRequest => {
    const allEvents = repo.readBranch(runId, branch(), tick);
    const worldAt = (t: number): WorldState =>
      projectWorld(
        scenario,
        allEvents.filter((e) => e.tick <= t),
      );
    const visible = visibleTo(agent, allEvents, worldAt);
    const persona = personaByAgent.get(agent);

    const lastReflection = lastReflectionEvent(visible, agent);
    const priorNarrative = lastReflection
      ? (lastReflection.payload as { narrative: string }).narrative
      : null;
    const sinceEvents = lastReflection
      ? visible.filter((e) => e.tick > lastReflection.tick)
      : visible;
    const recentLines = renderEventLines(sinceEvents, agent);

    const system = [
      persona ? renderPersona(persona) : `## Persona\n(unknown agent ${agent})`,
      '## Task',
      'Write a brief first-person self-narrative update reflecting on what has happened since ' +
        'your last reflection, in 2-4 sentences. Respond with the narrative text only.',
    ].join('\n\n');
    const body = [
      renderSelfNarrative(priorNarrative),
      [
        '## Events Since Last Reflection',
        ...(recentLines.length > 0 ? recentLines : ['(nothing new)']),
      ].join('\n'),
      metaLine(reflectAgentTag(agent), tick),
    ].join('\n\n');

    // Critical 2 fix: same folded-tier read as the main think request (`toRequest` above) —
    // the reflection call must not use a stale/revoked-adjustment tier either.
    const world = worldAt(tick);
    const modelTier = world.agents[agent]?.modelTier ?? persona?.modelTier ?? 'default';
    return {
      system,
      messages: [{ role: 'user', content: body }],
      model: modelTier,
      maxTokens: 256,
      // Text-only reflection: no tool-calling capability, and an empty toolDefs means the stub
      // provider's 'random' fallback never draws from rng for this call (determinism).
      toolDefs: [],
    };
  };
}
