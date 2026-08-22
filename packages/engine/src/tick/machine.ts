import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  AgentId,
  BranchId,
  ModelProvider,
  ModelRequest,
  ModelResponse,
  NewEvent,
  Persona,
  RNG,
  RunId,
  Scenario,
  SimEvent,
  TickPhase,
  Tool,
  ToolId,
  WorldState,
} from '@theogony/core';
import { TICK_PHASES, projectWorld } from '@theogony/core';
import pLimit from 'p-limit';
import { reflectAgentTag } from '../assemble/assembler.js';
import type { Logger } from '../log.js';
import type { Repository } from '../persistence/index.js';
import type { AttentionAgent } from './select.js';
import { selectAttention } from './select.js';

/** `Persona` has no explicit id field; the agent id is its lowercased `name`. */
export function personaAgentId(persona: Persona): AgentId {
  return persona.name.toLowerCase();
}

export interface AgentTickStatus {
  agent: AgentId;
  state: 'idle' | 'thinking' | 'declared' | 'error';
  error?: string;
}

/** One declared action, read back from a tick's `action.declared` events. */
export interface DeclaredAction {
  agent: AgentId;
  tool: ToolId;
  args: Record<string, unknown>;
  priority: number;
  declaredSeq: number;
}

/**
 * Injectable resolution seam: turns declared actions into `NewEvent`s, given the world state
 * projected up to (but not including) this tick's resolution and the tick-stable resolution
 * RNG stream. Task 5 wired in `noopResolver`; Task 6 wires in the real `resolveTick`
 * (`../resolve/resolver.js`), whose signature this type mirrors exactly.
 */
export type Resolver = (
  state: WorldState,
  declared: DeclaredAction[],
  tools: Map<ToolId, Tool>,
  rng: RNG,
) => NewEvent[];

/** No-op resolver (Task 5): every declared action fails with reason 'no-resolver'. */
export const noopResolver: Resolver = (_state, declared) =>
  declared.map(
    (d): NewEvent => ({
      type: 'action.resolved',
      actor: d.agent,
      target: null,
      location: null,
      visibility: { kind: 'hidden' },
      payload: {
        tool: d.tool,
        declaredSeq: d.declaredSeq,
        outcome: 'failed',
        reason: 'no-resolver',
      },
      intervention: false,
    }),
  );

/** Builds a `ModelRequest` for one agent's think step. `createEngine`'s default wraps the real
 * three-layer `Assembler` (`../assemble/assembler.js`) into this shape; kept distinct from that
 * normative interface so it stays a plain, injectable function for tests. */
export type AssemblerFn = (agentId: AgentId, tick: number) => ModelRequest;

export interface MachineDeps {
  repo: Repository;
  provider: ModelProvider;
  rng: RNG;
  logger: Logger;
  scenario: Scenario;
  tools: Map<ToolId, Tool>;
  assembler: AssemblerFn;
  /** Builds the self-narrative rewrite request (Task 8 reflection cadence); always provided
   * by `createEngine`, not part of the injectable `assembler` seam. */
  reflect: (agentId: AgentId, tick: number) => ModelRequest;
  now: () => number;
  promptDir: string;
  resolver: Resolver;
  runId: RunId;
  onEvents: (events: SimEvent[]) => void;
}

function readAgentsPayload(event: SimEvent): AgentId[] {
  return (event.payload as { agents: AgentId[] }).agents;
}

/**
 * Owns the per-tick phase sequencing (Spec §A3.1): assembling -> thinking -> declared ->
 * resolving -> resolved -> mortals -> narrated. `step()` resumes mid-tick from whatever phase
 * is persisted, honouring already-appended events so a crash never re-runs completed work.
 */
export class TickMachine {
  private agentStatuses = new Map<AgentId, AgentTickStatus>();

  constructor(private readonly deps: MachineDeps) {}

  statuses(): AgentTickStatus[] {
    return [...this.agentStatuses.values()];
  }

  async step(branch: BranchId): Promise<void> {
    const { repo, runId } = this.deps;
    const persisted = repo.getPhase(runId, branch);

    let tick: number;
    let phases: readonly TickPhase[];
    if (persisted === null) {
      tick = 0;
      phases = TICK_PHASES;
    } else if (persisted.phase === 'narrated') {
      tick = persisted.tick + 1;
      phases = TICK_PHASES;
    } else {
      tick = persisted.tick;
      phases = TICK_PHASES.slice(TICK_PHASES.indexOf(persisted.phase));
    }

    this.seedStatusFromPersisted(branch, tick);

    let seqCounter = repo.readTick(runId, branch, tick).length;
    const allocSeq = (): number => seqCounter++;

    for (const phase of phases) {
      this.ensurePhaseTransition(branch, tick, phase, allocSeq);
      await this.runPhaseBody(branch, tick, phase, allocSeq);
    }
  }

  private seedStatusFromPersisted(branch: BranchId, tick: number): void {
    const { repo, runId } = this.deps;
    const tickEvents = repo.readTick(runId, branch, tick);
    const selectedEvent = tickEvents.find((e) => e.type === 'agent.selected');
    if (!selectedEvent) {
      this.agentStatuses = new Map();
      return;
    }
    const selected = readAgentsPayload(selectedEvent);
    const declaredAgents = new Set(
      tickEvents.filter((e) => e.type === 'action.declared').map((e) => e.actor as AgentId),
    );
    this.agentStatuses = new Map(
      selected.map((id) => [
        id,
        { agent: id, state: declaredAgents.has(id) ? ('declared' as const) : ('idle' as const) },
      ]),
    );
  }

  private ensurePhaseTransition(
    branch: BranchId,
    tick: number,
    phase: TickPhase,
    allocSeq: () => number,
  ): void {
    const { repo, runId } = this.deps;
    const alreadyEntered = repo
      .readTick(runId, branch, tick)
      .some((e) => e.type === 'tick.phase' && (e.payload as { phase: string }).phase === phase);
    repo.setPhase(runId, branch, tick, phase);
    if (alreadyEntered) {
      return;
    }
    const event: SimEvent = {
      runId,
      branchId: branch,
      tick,
      seq: allocSeq(),
      type: 'tick.phase',
      actor: null,
      target: null,
      location: null,
      visibility: { kind: 'hidden' },
      payload: { phase },
      intervention: false,
    };
    repo.appendEvents([event]);
    this.deps.onEvents([event]);
  }

  private async runPhaseBody(
    branch: BranchId,
    tick: number,
    phase: TickPhase,
    allocSeq: () => number,
  ): Promise<void> {
    switch (phase) {
      case 'assembling':
        return this.runAssembling(branch, tick, allocSeq);
      case 'thinking':
        return this.runThinking(branch, tick, allocSeq);
      case 'declared':
        // Marks collection complete; nothing further to append.
        return;
      case 'resolving':
        return this.runResolving(branch, tick, allocSeq);
      case 'resolved':
        // Resolution events were appended during 'resolving'.
        return;
      case 'mortals':
        // No-op until Task 11.
        return;
      case 'narrated':
        // Tick complete; the next step() call derives tick + 1 from this persisted phase.
        return;
    }
  }

  // --- assembling ---------------------------------------------------------

  private async runAssembling(
    branch: BranchId,
    tick: number,
    allocSeq: () => number,
  ): Promise<void> {
    const { repo, runId } = this.deps;
    const existing = repo.readTick(runId, branch, tick).find((e) => e.type === 'agent.selected');
    if (!existing) {
      const selected = this.computeSelection(branch, tick);
      const event: SimEvent = {
        runId,
        branchId: branch,
        tick,
        seq: allocSeq(),
        type: 'agent.selected',
        actor: null,
        target: null,
        location: null,
        visibility: { kind: 'hidden' },
        payload: { agents: selected },
        intervention: false,
      };
      repo.appendEvents([event]);
      this.deps.onEvents([event]);
    }
    this.seedStatusFromPersisted(branch, tick);
  }

  private computeSelection(branch: BranchId, tick: number): AgentId[] {
    const { repo, runId, scenario } = this.deps;
    const agentIds = scenario.agents.map(personaAgentId);

    const lastActed = new Map<AgentId, number>();
    if (tick > 0) {
      const prior = repo
        .readBranch(runId, branch, tick - 1)
        .filter((e) => e.type === 'agent.selected');
      for (const e of prior) {
        for (const id of readAgentsPayload(e)) {
          lastActed.set(id, e.tick);
        }
      }
    }

    const attentionAgents: AttentionAgent[] = agentIds.map((id) => ({
      id,
      alive: true,
      ticksSinceLastActed: lastActed.has(id)
        ? tick - (lastActed.get(id) as number)
        : Number.POSITIVE_INFINITY,
    }));

    return selectAttention(attentionAgents, scenario.agentsPerTick, tick);
  }

  // --- thinking ------------------------------------------------------------

  private async runThinking(branch: BranchId, tick: number, allocSeq: () => number): Promise<void> {
    await this.runDeclareStep(branch, tick, allocSeq);
    // Reflection runs after declaration regardless of whether this call had any declaring to do
    // (e.g. a resume where every agent already declared) — its own idempotency check (below)
    // makes it safe to invoke unconditionally here.
    await this.runReflectionStep(branch, tick, allocSeq);
  }

  private async runDeclareStep(
    branch: BranchId,
    tick: number,
    allocSeq: () => number,
  ): Promise<void> {
    const { repo, runId, scenario, provider, assembler, now, promptDir } = this.deps;

    const tickEvents = repo.readTick(runId, branch, tick);
    const selectedEvent = tickEvents.find((e) => e.type === 'agent.selected');
    const selected = selectedEvent ? readAgentsPayload(selectedEvent) : [];
    const alreadyDeclared = new Set(
      tickEvents.filter((e) => e.type === 'action.declared').map((e) => e.actor as AgentId),
    );

    const toRun = selected.filter((id) => !alreadyDeclared.has(id));
    if (toRun.length === 0) {
      return;
    }

    // min(maxConcurrentAgents, selected) per the brief; toRun.length <= selected.length, so on a
    // resume (some already declared) this only ever tightens — never widens — that bound.
    const concurrency = Math.max(1, Math.min(scenario.maxConcurrentAgents, toRun.length));
    const limit = pLimit(concurrency);

    // Promise.allSettled (not Promise.all): if one agent's call rejects, every other in-flight
    // task must still be drained to completion before step() rethrows. Otherwise a caller that
    // treats the rejection as fatal (closes/reopens the repo) could have a late-resolving
    // sibling call repo.appendEvents/recordModelCall against an already-closed handle after
    // step() has settled.
    const results = await Promise.allSettled(
      toRun.map((agentId) =>
        limit(async () => {
          this.agentStatuses.set(agentId, { agent: agentId, state: 'thinking' });

          const req = assembler(agentId, tick);
          const start = now();
          let resp: ModelResponse | undefined;
          let callError: string | null = null;
          try {
            resp = await provider.complete(req);
          } catch (err) {
            callError = err instanceof Error ? err.message : String(err);
          }
          const latencyMs = Math.max(0, Math.round(now() - start));

          const { promptPath, responsePath } = writeCallBodies(
            promptDir,
            runId,
            branch,
            tick,
            agentId,
            req,
            resp ?? null,
            callError,
          );
          repo.recordModelCall({
            runId,
            branchId: branch,
            tick,
            agent: agentId,
            model: req.model,
            inputTokens: resp?.usage.inputTokens ?? 0,
            outputTokens: resp?.usage.outputTokens ?? 0,
            latencyMs,
            promptPath,
            responsePath,
            status: callError ? 'error' : 'ok',
            error: callError,
          });

          if (callError !== null) {
            this.agentStatuses.set(agentId, { agent: agentId, state: 'error', error: callError });
            throw new Error(callError);
          }

          const toolCalls = resp?.toolCalls ?? [];
          const first = toolCalls[0];
          if (!first) {
            this.agentStatuses.set(agentId, { agent: agentId, state: 'idle' });
            return;
          }

          const priority =
            typeof first.args.priority === 'number' ? (first.args.priority as number) : 0;
          const event: SimEvent = {
            runId,
            branchId: branch,
            tick,
            seq: allocSeq(),
            type: 'action.declared',
            actor: agentId,
            target: null,
            location: null,
            visibility: { kind: 'hidden' },
            payload: { tool: first.name, args: first.args, priority },
            intervention: false,
          };
          repo.appendEvents([event]);
          this.deps.onEvents([event]);
          this.agentStatuses.set(agentId, { agent: agentId, state: 'declared' });
        }),
      ),
    );

    const firstFailure = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (firstFailure) {
      throw firstFailure.reason;
    }
  }

  // --- self-narrative reflection (Task 8) -----------------------------------

  /**
   * Every `scenario.reflectEveryNTicks` ticks (default 5; the Nth, 2Nth, ... completed tick —
   * `(tick + 1) % n === 0`), issues one extra cheap model call per agent selected this tick to
   * rewrite their self-narrative. Idempotent on resume: a `model_calls` row already tagged
   * `<agent>#reflect` for this tick with `status: 'ok'` means the call already completed
   * (whether or not it produced an `agent.reflected` event — an empty response is a legitimate
   * completed outcome, not a failure), so it is not repeated. An `'error'` row does NOT count as
   * completed — mirrors the declare step's resume semantics (a failed attempt is retried, not
   * permanently given up on).
   */
  private async runReflectionStep(
    branch: BranchId,
    tick: number,
    allocSeq: () => number,
  ): Promise<void> {
    const { repo, runId, scenario, provider, reflect, now, promptDir } = this.deps;
    const n = scenario.reflectEveryNTicks;
    if (n <= 0 || (tick + 1) % n !== 0) {
      return;
    }

    const tickEvents = repo.readTick(runId, branch, tick);
    const selectedEvent = tickEvents.find((e) => e.type === 'agent.selected');
    const selected = selectedEvent ? readAgentsPayload(selectedEvent) : [];
    if (selected.length === 0) {
      return;
    }

    const completed = new Set(
      repo
        .listModelCalls(runId, branch, tick)
        .filter((r) => r.status === 'ok')
        .map((r) => r.agent),
    );
    const toReflect = selected.filter((id) => !completed.has(reflectAgentTag(id)));
    if (toReflect.length === 0) {
      return;
    }

    const concurrency = Math.max(1, Math.min(scenario.maxConcurrentAgents, toReflect.length));
    const limit = pLimit(concurrency);

    const results = await Promise.allSettled(
      toReflect.map((agentId) =>
        limit(async () => {
          const tag = reflectAgentTag(agentId);
          const req = reflect(agentId, tick);
          const start = now();
          let resp: ModelResponse | undefined;
          let callError: string | null = null;
          try {
            resp = await provider.complete(req);
          } catch (err) {
            callError = err instanceof Error ? err.message : String(err);
          }
          const latencyMs = Math.max(0, Math.round(now() - start));

          const { promptPath, responsePath } = writeCallBodies(
            promptDir,
            runId,
            branch,
            tick,
            tag,
            req,
            resp ?? null,
            callError,
          );
          repo.recordModelCall({
            runId,
            branchId: branch,
            tick,
            agent: tag,
            model: req.model,
            inputTokens: resp?.usage.inputTokens ?? 0,
            outputTokens: resp?.usage.outputTokens ?? 0,
            latencyMs,
            promptPath,
            responsePath,
            status: callError ? 'error' : 'ok',
            error: callError,
          });

          if (callError !== null) {
            throw new Error(callError);
          }

          // Fallback (no scripted reflection, or the model had nothing new to say): keep the
          // prior narrative by emitting NO event, rather than re-emitting it verbatim (documented
          // choice, Task 8 brief) — `assemble()`'s self-narrative render already falls back to
          // the latest prior `agent.reflected` event when none exists for this tick.
          const narrative = (resp?.text ?? '').trim();
          if (narrative.length === 0) {
            return;
          }

          const event: SimEvent = {
            runId,
            branchId: branch,
            tick,
            seq: allocSeq(),
            type: 'agent.reflected',
            actor: agentId,
            target: null,
            location: null,
            visibility: { kind: 'private', agents: [agentId] },
            payload: { narrative },
            intervention: false,
          };
          repo.appendEvents([event]);
          this.deps.onEvents([event]);
        }),
      ),
    );

    const firstFailure = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (firstFailure) {
      throw firstFailure.reason;
    }
  }

  // --- resolving -------------------------------------------------------------

  private async runResolving(
    branch: BranchId,
    tick: number,
    allocSeq: () => number,
  ): Promise<void> {
    const { repo, runId, resolver, scenario, tools, rng } = this.deps;
    const tickEvents = repo.readTick(runId, branch, tick);

    const declared: DeclaredAction[] = tickEvents
      .filter((e) => e.type === 'action.declared')
      .map((e) => {
        const payload = e.payload as {
          tool: string;
          args: Record<string, unknown>;
          priority: number;
        };
        return {
          agent: e.actor as AgentId,
          tool: payload.tool,
          args: payload.args,
          priority: payload.priority,
          declaredSeq: e.seq,
        };
      });

    const resolvedSeqs = new Set(
      tickEvents
        .filter((e) => e.type === 'action.resolved')
        .map((e) => (e.payload as { declaredSeq: number }).declaredSeq),
    );
    const pending = declared.filter((d) => !resolvedSeqs.has(d.declaredSeq));
    if (pending.length === 0) {
      return;
    }

    // World state projected up to (and including) this tick's non-resolution events (agent
    // selection/declarations don't affect the fold, so this is equivalent to "before resolving
    // this tick's actions"). Resolution uses a stream forked off the tick number, not the
    // top-level rng, so resolution outcomes stay stable regardless of how much randomness the
    // think phase consumed first (determinism, Spec §A5.1).
    const state = projectWorld(scenario, repo.readBranch(runId, branch, tick));
    const newEvents = resolver(state, pending, tools, rng.fork(`resolve:${tick}`));
    if (newEvents.length === 0) {
      return;
    }
    const events: SimEvent[] = newEvents.map((ne) => ({
      ...ne,
      runId,
      branchId: branch,
      tick,
      seq: allocSeq(),
    }));
    repo.appendEvents(events);
    this.deps.onEvents(events);
  }
}

/** Renders a `ModelRequest` as plain, human-readable text (Spec §A7's console debugging
 * artifact — a raw text file, not a JSON dump of the request object). */
function formatPromptText(req: ModelRequest): string {
  const userMessages = req.messages
    .filter((m) => m.role === 'user')
    .map((m) => m.content)
    .join('\n\n');
  return `=== SYSTEM ===\n${req.system}\n\n=== USER ===\n${userMessages}\n`;
}

/**
 * Writes one model call's prompt/response bodies to `promptDir/<runId>/<branch>/<tick>/
 * <agentTag>.prompt.txt` / `.response.json`, retrievable per (agent, tick) (Spec §A7, console
 * §B3.4). `agentTag` is the plain agent id for a normal think-step call, or
 * `reflectAgentTag(agentId)` (`<agent>#reflect`) for a self-narrative rewrite call, so the two
 * never collide within the same tick.
 */
function writeCallBodies(
  promptDir: string,
  runId: RunId,
  branch: BranchId,
  tick: number,
  agentTag: AgentId,
  req: ModelRequest,
  resp: ModelResponse | null,
  error: string | null,
): { promptPath: string; responsePath: string } {
  const dir = join(promptDir, runId, branch, String(tick));
  mkdirSync(dir, { recursive: true });
  const promptPath = join(dir, `${agentTag}.prompt.txt`);
  const responsePath = join(dir, `${agentTag}.response.json`);
  writeFileSync(promptPath, formatPromptText(req));
  writeFileSync(responsePath, JSON.stringify(resp ?? { error }, null, 2));
  return { promptPath, responsePath };
}
