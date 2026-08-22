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
  /** Packages an already-assembled context into a `ModelRequest`. Must be called for `agent`
   * after `assemble(agent, tick)` for the tool defs (the agent's currently granted tools) to
   * reflect that tick — `toRequest` itself takes no `tick` per the normative interface, so it
   * reads the grant snapshot `assemble` cached for `agent`. */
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

  // Populated by assemble(), read by toRequest() for the same agent (see the interface doc above).
  const lastGrantedToolIds = new Map<AgentId, ToolId[]>();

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
    const grantedTools = sortedTools.filter((t) => agentState?.tools.includes(t.id));
    lastGrantedToolIds.set(
      agent,
      grantedTools.map((t) => t.id),
    );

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

    return { system: computeSystem(agent), derived, volatile };
  }

  function toRequest(ctx: AssembledContext, agent: AgentId): ModelRequest {
    const persona = personaByAgent.get(agent);
    const grantedIds = lastGrantedToolIds.get(agent) ?? [];
    const toolDefs = grantedIds
      .map((id) => tools.get(id))
      .filter((t): t is Tool => t !== undefined)
      .map((t) => ({
        name: t.id,
        description: t.description,
        inputSchema: z.toJSONSchema(t.argsSchema) as Record<string, unknown>,
      }));
    return {
      system: ctx.system,
      messages: [{ role: 'user', content: `${ctx.derived}\n\n${ctx.volatile}` }],
      model: persona?.modelTier ?? 'default',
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

    return {
      system,
      messages: [{ role: 'user', content: body }],
      model: persona?.modelTier ?? 'default',
      maxTokens: 256,
      // Text-only reflection: no tool-calling capability, and an empty toolDefs means the stub
      // provider's 'random' fallback never draws from rng for this call (determinism).
      toolDefs: [],
    };
  };
}
