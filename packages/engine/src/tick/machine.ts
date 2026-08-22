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
import { checkTriggers, projectForgedTools } from '../forge/runtime.js';
import type { Logger } from '../log.js';
import { stepMortals } from '../mortals/sim.js';
import type { Repository, StalledCause } from '../persistence/index.js';
import {
  foldState,
  trustProjection,
  worldProjection,
  worshipProjection,
} from '../projections/registry.js';
import { classifyError } from '../providers/retry.js';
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
  /** Every thinking-phase call (`runDeclareStep`/`runReflectionStep`) goes through this
   * provider as-is; `createEngine` (Task 9) wraps the real provider in `withRetry` before
   * constructing the machine, so a rejection reaching this deps.provider has already
   * exhausted its retry budget — the machine only needs to classify and persist it. */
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

/** Snapshot cadence (Task 11, Spec §A4.2): `world`/`trust`/`worship` snapshots are written every
 * `SNAPSHOT_CADENCE_TICKS` ticks, at the `narrated` phase of the last tick in each window
 * (mirrors `reflectEveryNTicks`'s "the Nth, 2Nth, ... completed tick" cadence: `(tick + 1) %
 * SNAPSHOT_CADENCE_TICKS === 0`, so windows close at ticks 19, 39, 59, ...). Snapshots are
 * written to the `snapshots` TABLE only (via `repo.saveSnapshot`) — never as events, so the
 * event log's shape is never affected by this cadence. */
const SNAPSHOT_CADENCE_TICKS = 20;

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
    this.resumeIfPossible();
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
      // Budget pause (Task 9, Spec §A2.4): a 'thinking' phase call that pushed
      // repo.totalTokens(runId) to/over the run's tokenCeiling marks the run 'paused' with
      // cause 'cost-ceiling' (see isBudgetExceeded/pauseForBudget). Stop advancing the phase
      // sequence right there — the persisted phase (already set by ensurePhaseTransition above)
      // stays exactly where it is, so a later step() call resumes mid-tick once the ceiling is
      // raised (via resumeIfPossible, below).
      if (repo.getRun(runId)?.status === 'paused') {
        return;
      }
    }
  }

  /**
   * Optimistic resume check (Task 9, Spec §A2.3/§A2.4), run once at the top of every `step()`:
   *  - 'stalled' (exhausted-retry auth/quota/model-error): reset to 'active' unconditionally.
   *    The caller only calls step() again after believing the underlying cause is fixed (e.g.
   *    having swapped in a working provider); if the very next attempt fails again, the
   *    thinking-phase catch handler below re-marks the run 'stalled' with the fresh cause
   *    before step() rejects, so status() never lies about an attempt that just failed.
   *  - 'paused' with cause 'cost-ceiling': reset to 'active' only once the ceiling has actually
   *    been raised (or cleared) above the run's current total token spend; otherwise leave it
   *    paused so a step() call made without raising the ceiling stays a resumable no-op instead
   *    of letting more agents' declare calls start.
   */
  private resumeIfPossible(): void {
    const { repo, runId } = this.deps;
    const run = repo.getRun(runId);
    if (!run) {
      return;
    }
    if (run.status === 'stalled') {
      repo.setRunStatus(runId, 'active');
      return;
    }
    if (run.status === 'paused' && run.stalledCause === 'cost-ceiling') {
      const ceiling = run.tokenCeiling;
      if (ceiling === null || repo.totalTokens(runId) < ceiling) {
        repo.setRunStatus(runId, 'active');
      }
    }
  }

  /** Task 9, Spec §A2.4: true once the run's token ceiling (read from the run row, not the
   * scenario, so a later API can PATCH it — Task 21) has been reached or passed. `null`
   * ceiling means unlimited. */
  private isBudgetExceeded(): boolean {
    const { repo, runId } = this.deps;
    const run = repo.getRun(runId);
    const ceiling = run?.tokenCeiling ?? null;
    return ceiling !== null && repo.totalTokens(runId) >= ceiling;
  }

  private pauseForBudget(): void {
    const { repo, runId } = this.deps;
    const run = repo.getRun(runId);
    if (run && (run.status !== 'paused' || run.stalledCause !== 'cost-ceiling')) {
      repo.setRunStatus(runId, 'paused', 'cost-ceiling');
    }
  }

  /** Task 9, Spec §A2.3: maps a classified provider failure to the stall cause `status()`
   * exposes. 'transient' lands here too — by the time a rejection reaches a thinking-phase
   * catch handler, `withRetry` has already exhausted its retry budget for it, so there is
   * nothing more automation can do; it is surfaced as a generic model-error stall rather than
   * a distinct (and, to an operator, meaningless) 'transient' stall cause. */
  private stallCauseFor(err: unknown): StalledCause {
    const kind = classifyError(err);
    return kind === 'auth' || kind === 'quota' ? kind : 'model-error';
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
        return this.runMortals(branch, tick, allocSeq);
      case 'narrated':
        // Tick complete; the next step() call derives tick + 1 from this persisted phase.
        this.writeSnapshotsIfDue(branch, tick);
        return;
    }
  }

  /**
   * Writes `world`/`trust`/`worship` snapshots (`repo.saveSnapshot`, snapshots TABLE only — no
   * event is ever appended for this) once every `SNAPSHOT_CADENCE_TICKS` ticks. Resume-safe: the
   * `snapshots` table's primary key is `(run_id, branch_id, name, tick)`, so a second INSERT for
   * a tick already snapshotted would throw — guarded here by checking whether a 'world' snapshot
   * already exists at exactly this tick before writing any of the three.
   */
  private writeSnapshotsIfDue(branch: BranchId, tick: number): void {
    if ((tick + 1) % SNAPSHOT_CADENCE_TICKS !== 0) {
      return;
    }
    const { repo, runId, scenario } = this.deps;
    const existing = repo.getSnapshot(runId, branch, 'world', tick);
    if (existing && existing.tick === tick) {
      return;
    }

    // Saves each projection's raw resumable fold STATE (not its public `project()` result) —
    // `foldState`'s doc comment (`projections/registry.js`) explains why that distinction
    // matters: `projectAt` resumes by calling `def.fold` directly on whatever was saved here.
    const events = repo.readBranch(runId, branch, tick);
    repo.saveSnapshot(runId, branch, tick, 'world', foldState(worldProjection, scenario, events));
    repo.saveSnapshot(runId, branch, tick, 'trust', foldState(trustProjection, scenario, events));
    repo.saveSnapshot(
      runId,
      branch,
      tick,
      'worship',
      foldState(worshipProjection, scenario, events),
    );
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
          // Budget gate (Task 9, Spec §A2.4): a prior call in this same batch may already have
          // pushed the run over its token ceiling. This check runs immediately before starting
          // THIS agent's call, so a queued-but-not-yet-started call never fires once the run is
          // paused — the agent is left 'idle' (undeclared), which is exactly the state a resumed
          // step() looks for via `toRun` above.
          if (this.isBudgetExceeded()) {
            this.pauseForBudget();
            this.agentStatuses.set(agentId, { agent: agentId, state: 'idle' });
            return;
          }
          this.agentStatuses.set(agentId, { agent: agentId, state: 'thinking' });

          const req = assembler(agentId, tick);
          const start = now();
          let resp: ModelResponse | undefined;
          let callError: string | null = null;
          let callErrCause: unknown = null;
          try {
            resp = await provider.complete(req);
          } catch (err) {
            callError = err instanceof Error ? err.message : String(err);
            callErrCause = err;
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
            // Task 9, Spec §A2.3: withRetry has already exhausted its retry budget by the time
            // this rejection reaches here, so the run stalls — resumable once the caller swaps
            // in a working provider and calls step() again (resumeIfPossible, above).
            repo.setRunStatus(runId, 'stalled', this.stallCauseFor(callErrCause));
            throw new Error(callError);
          }

          // Task 9, Spec §A2.4: re-check right after recording — THIS call's own token usage
          // may be what tipped the run over the ceiling, and later-queued calls must see it.
          if (this.isBudgetExceeded()) {
            this.pauseForBudget();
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
          // Budget gate (Task 9, Spec §A2.4): same reasoning as the declare step's gate above —
          // a reflect call still costs tokens, so it must not start once the run is paused.
          if (this.isBudgetExceeded()) {
            this.pauseForBudget();
            return;
          }

          const tag = reflectAgentTag(agentId);
          const req = reflect(agentId, tick);
          const start = now();
          let resp: ModelResponse | undefined;
          let callError: string | null = null;
          let callErrCause: unknown = null;
          try {
            resp = await provider.complete(req);
          } catch (err) {
            callError = err instanceof Error ? err.message : String(err);
            callErrCause = err;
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
            repo.setRunStatus(runId, 'stalled', this.stallCauseFor(callErrCause));
            throw new Error(callError);
          }

          if (this.isBudgetExceeded()) {
            this.pauseForBudget();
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

    if (pending.length > 0) {
      // World state projected up to (and including) this tick's non-resolution events (agent
      // selection/declarations don't affect the fold, so this is equivalent to "before resolving
      // this tick's actions"). Resolution uses a stream forked off the tick number, not the
      // top-level rng, so resolution outcomes stay stable regardless of how much randomness the
      // think phase consumed first (determinism, Spec §A5.1).
      const state = projectWorld(scenario, repo.readBranch(runId, branch, tick));
      // Task 13: static registry union forged tools projected straight from the log — a forged
      // tool's behaviour isn't representable in `WorldState`, so it can't come from `state`
      // (only its grant, folded into `agent.tools`, can). `resolveTick` itself stays generic over
      // `tools`, unaware any of them were forged.
      const effectiveTools = projectForgedTools(repo.readBranch(runId, branch, tick), tools);
      const newEvents = resolver(state, pending, effectiveTools, rng.fork(`resolve:${tick}`));
      if (newEvents.length > 0) {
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

    // Task 13, Spec §A5.4: triggers are checked every tick, after actions resolve, regardless of
    // whether this tick had any declared actions — a `trigger.set` from an earlier tick can fire
    // on a tick where its owner does nothing at all. Resume-safe via the same idempotency pattern
    // `runMortals` uses: a `trigger.fired`/`trigger.expired` already present in this tick's
    // events (read at the top of this call, before any appends below) means this step already
    // ran to completion, so it is not re-run — re-running would double-fire/double-expire.
    const triggersAlreadyChecked = tickEvents.some(
      (e) => e.type === 'trigger.fired' || e.type === 'trigger.expired',
    );
    if (triggersAlreadyChecked) {
      return;
    }
    const stateAfterActions = projectWorld(scenario, repo.readBranch(runId, branch, tick));
    const triggerEvents = checkTriggers(stateAfterActions, rng.fork(`triggers:${tick}`));
    if (triggerEvents.length > 0) {
      const events: SimEvent[] = triggerEvents.map((ne) => ({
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

  // --- mortals (Task 10) ------------------------------------------------------

  /**
   * Runs the deterministic mortal population/worship sim (`stepMortals`, `../mortals/sim.js`)
   * once per tick, after resolution. Resume-safe: if any of this tick's own events already show
   * the sim ran (a `mortal.population`/`mortal.worship` event, or a `power.changed` with
   * `reason: 'worship'`), it is not re-run — re-running a already-applied tick would double the
   * population growth and worship income for that tick. A tick that legitimately produces no
   * mortal events (e.g. no location has `population > 0`, as in every non-`triad` fixture used
   * elsewhere in this test suite) has no such marker either way, so re-entering this phase on
   * resume is a harmless no-op recompute in that case — `stepMortals` is pure, so it returns `[]`
   * again.
   *
   * Uses `rng.fork('mortals:${tick}')` — the same per-tick-forked-stream pattern `runResolving`
   * uses for `resolve:${tick}` — so mortal-sim randomness (none consumed today; see `stepMortals`'s
   * doc comment) would stay stable regardless of how much randomness the think/resolve phases
   * consumed first.
   */
  private async runMortals(branch: BranchId, tick: number, allocSeq: () => number): Promise<void> {
    const { repo, runId, scenario, rng } = this.deps;
    const tickEvents = repo.readTick(runId, branch, tick);
    const alreadyRan = tickEvents.some(
      (e) =>
        e.type === 'mortal.population' ||
        e.type === 'mortal.worship' ||
        (e.type === 'power.changed' && (e.payload as { reason?: string }).reason === 'worship'),
    );
    if (alreadyRan) {
      return;
    }

    const state = projectWorld(scenario, repo.readBranch(runId, branch, tick));
    const newEvents = stepMortals(state, tickEvents, rng.fork(`mortals:${tick}`));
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
