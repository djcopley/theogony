import type {
  AgentId,
  BranchId,
  ModelProvider,
  NewEvent,
  RNG,
  RunId,
  Scenario,
  SimEvent,
  TickPhase,
  Tool,
  ToolId,
} from '@theogony/core';
import type { CreateAssemblerDeps } from './assemble/assembler.js';
import { createAssembler, createReflectRequestBuilder } from './assemble/assembler.js';
import type { Logger } from './log.js';
import type { Repository, RunRow, StalledCause } from './persistence/index.js';
import { projectAt, trustProjection } from './projections/registry.js';
import type { RetryPolicy } from './providers/retry.js';
import { DEFAULT_RETRY_POLICY, withRetry } from './providers/retry.js';
import { resolveTick } from './resolve/resolver.js';
import type { AgentTickStatus, AssemblerFn, Resolver } from './tick/machine.js';
import { TickMachine } from './tick/machine.js';

export type { AssemblerFn, AgentTickStatus, Resolver } from './tick/machine.js';

export interface EngineDeps {
  repo: Repository;
  provider: ModelProvider;
  rng: RNG;
  logger: Logger;
  scenario: Scenario;
  tools: Map<ToolId, Tool>;
  /** Defaults to the real three-layer `createAssembler` (Task 8); overridable for tests. */
  assembler?: AssemblerFn;
  /** Wall-clock ONLY for latency measurement, never simulation logic. */
  now?: () => number;
  /** Where prompt/response bodies for model calls are written (Task 3 schema). */
  promptDir: string;
  /** Defaults to the real deterministic `resolveTick`; overridable for tests. */
  resolver?: Resolver;
  /** Task 9: retry policy the thinking phase's provider is wrapped with (`withRetry`).
   * Defaults to `DEFAULT_RETRY_POLICY` ({attempts: 4, baseMs: 500, maxMs: 8000}). */
  retryPolicy?: RetryPolicy;
  /** Task 9: injectable sleep for `withRetry`'s backoff, so tests can run instantly. Defaults
   * to a real `setTimeout`-based sleep. */
  retrySleep?: (ms: number) => Promise<void>;
}

export interface Engine {
  readonly runId: RunId;
  currentBranch(): BranchId;
  useBranch(b: BranchId): void;
  status(): {
    tick: number;
    phase: TickPhase;
    runStatus: RunRow['status'];
    stalledCause?: StalledCause;
    agents: AgentTickStatus[];
    stepping: boolean;
    playing: boolean;
  };
  /** Runs exactly one tick to 'narrated' (narration itself is async, Task 12). */
  step(): Promise<void>;
  /** Resolves once any in-flight step finishes; never starts one. */
  settle(): Promise<void>;
  /** Fires when `status().stepping` or `status().playing` flips. Returns an unsubscribe function. */
  onStatusChange(cb: () => void): () => void;
  runContinuous(delayMs: number, until?: () => boolean): Promise<void>;
  pause(): void;
  fork(atTick: number, name: string): BranchId;
  /** Fires after each phase's events append. Returns an unsubscribe function. */
  onEvents(cb: (events: SimEvent[]) => void): () => void;
  /**
   * Task 12 (Spec §A8): appends operator-intervention events (built by
   * `interventions.ts`'s pure event builders) on the current branch, at `tick` (defaults to the
   * branch's current persisted tick — 0 if the run hasn't started). Routes through the same
   * `repo.appendEvents` + `onEvents` notification path as tick events, so WS subscribers see
   * interventions exactly like any other event batch. Returns the appended `SimEvent`s (with
   * `runId`/`branchId`/`tick`/`seq` stamped).
   *
   * Throws `InterventionInFlightError` if a `step()`/`runContinuous()` call is currently
   * mid-tick — see that error's doc comment for why.
   */
  intervene(events: NewEvent[], tick?: number): SimEvent[];
}

/**
 * Important 5: `TickMachine.step` captures its `seqCounter` once at the top of a tick from
 * `repo.readTick(...).length`, then allocates every phase's event seqs off that in-memory counter
 * without re-reading the table. `Engine.intervene`, by contrast, computes its seq from a fresh
 * `repo.readTick` count at call time. A concurrent `intervene()` call arriving while a `step()` is
 * mid-tick can therefore compute a seq that a phase already in flight is about to also use — both
 * writers see the same "next" seq and collide on the `(run_id, branch_id, tick, seq)` primary key.
 *
 * Rather than interleaving the two writers safely, `intervene()` simply refuses to run while a
 * step is in flight: the caller (the HTTP layer) surfaces this as a 409 the operator can retry
 * once the tick settles — simpler, and always correct, since an intervention lever is a deliberate
 * act, not something that needs to win a race against the tick machine.
 */
export class InterventionInFlightError extends Error {
  constructor() {
    super('a tick is currently resolving; intervene() cannot run concurrently with step()');
  }
}

const ROOT_BRANCH_NAME = 'root';

/**
 * Creates or resumes an Engine (Spec §A3.1). If the run doesn't exist yet in `deps.repo`, this
 * creates the run and its root branch (fresh start at tick 0). Otherwise it resumes: the next
 * `step()` picks up mid-tick from the persisted phase, honouring already-appended events.
 */
export function createEngine(deps: EngineDeps): Engine {
  const { repo, scenario } = deps;
  const now = deps.now ?? ((): number => Date.now());
  const runId: RunId = scenario.id;
  const rootBranchId: BranchId = `${runId}-root`;

  let branch = rootBranchId;
  let paused = false;
  // Important 5: set for the duration of any in-progress machine.step() call — guards
  // intervene() against the seq-collision race described on InterventionInFlightError above.
  let inFlight: Promise<void> | null = null;
  let playing = false;
  const listeners = new Set<(events: SimEvent[]) => void>();
  const statusListeners = new Set<() => void>();
  const notifyStatus = (): void => {
    for (const cb of statusListeners) {
      cb();
    }
  };

  const runStep = (): Promise<void> => {
    if (inFlight) {
      return inFlight;
    }
    const p = machine.step(branch).finally(() => {
      inFlight = null;
      notifyStatus();
    });
    inFlight = p;
    notifyStatus();
    return p;
  };

  // The three-layer assembler (Task 8): `deps.assembler` (a plain function) remains the seam
  // tests can override; the reflect-request builder always uses the real internals since it
  // isn't part of the normative `Assembler` interface's injectable surface.
  const assemblerDeps: CreateAssemblerDeps = {
    scenario,
    tools: deps.tools,
    repo,
    runId,
    branch: (): BranchId => branch,
    // Task 11: snapshot-backed trust projection, replacing the assembler's own default (the
    // scenario's static initial matrix). `projectAt` transparently resumes from the latest
    // `trust` snapshot at/before `tick` when one exists (see `writeSnapshotsIfDue`,
    // `tick/machine.ts`), falling back to a from-scratch fold otherwise — either way the reader
    // never has to know or care which path ran.
    trust: (agent: AgentId, tick: number): Record<AgentId, number> =>
      projectAt(repo, scenario, runId, branch, tick, trustProjection).trust[agent] ?? {},
  };
  const assembler: AssemblerFn =
    deps.assembler ??
    ((): AssemblerFn => {
      const coreAssembler = createAssembler(assemblerDeps);
      return (agentId: AgentId, tick: number) =>
        coreAssembler.toRequest(coreAssembler.assemble(agentId, tick), agentId);
    })();
  const reflect = createReflectRequestBuilder(assemblerDeps);

  if (repo.getRun(runId) === null) {
    repo.createRun({
      id: runId,
      createdAtTick: 0,
      scenarioId: scenario.id,
      seed: scenario.seed,
      configJson: JSON.stringify(scenario),
      tokenCeiling: scenario.tokenCeiling,
    });
    repo.createBranch({
      id: rootBranchId,
      runId,
      parentBranchId: null,
      forkTick: 0,
      name: ROOT_BRANCH_NAME,
    });
  }

  const notify = (events: SimEvent[]): void => {
    for (const cb of listeners) {
      cb(events);
    }
  };

  // Task 9, Spec §A2.3: every thinking-phase call goes through this retry wrapper, not the raw
  // provider — transient failures (timeout/network/5xx/overloaded/plain-429) get automatic
  // exponential backoff; auth/quota/other failures pass straight through so the machine can mark
  // the run 'stalled' with the right cause.
  const retryingProvider = withRetry(
    deps.provider,
    deps.retryPolicy ?? DEFAULT_RETRY_POLICY,
    deps.logger,
    deps.retrySleep,
  );

  const machine = new TickMachine({
    repo,
    provider: retryingProvider,
    rng: deps.rng,
    logger: deps.logger,
    scenario,
    tools: deps.tools,
    assembler,
    reflect,
    now,
    promptDir: deps.promptDir,
    resolver: deps.resolver ?? resolveTick,
    runId,
    onEvents: notify,
  });

  return {
    runId,

    currentBranch(): BranchId {
      return branch;
    },

    useBranch(b: BranchId): void {
      branch = b;
    },

    status() {
      const persisted = repo.getPhase(runId, branch);
      const run = repo.getRun(runId);
      return {
        tick: persisted?.tick ?? 0,
        phase: persisted?.phase ?? 'assembling',
        runStatus: run?.status ?? 'active',
        ...(run?.stalledCause ? { stalledCause: run.stalledCause } : {}),
        agents: machine.statuses(),
        stepping: inFlight !== null,
        playing,
      };
    },

    step(): Promise<void> {
      return runStep();
    },

    settle(): Promise<void> {
      return (inFlight ?? Promise.resolve()).catch(() => undefined);
    },

    async runContinuous(delayMs: number, until?: () => boolean): Promise<void> {
      paused = false;
      // Important 6: also exit once the run's own status stops being 'active' — a run paused by
      // the tick machine itself (e.g. hitting its cost ceiling, `pauseForBudget` in
      // tick/machine.ts) leaves `paused` (this closure's local flag) false, so without this check
      // the loop would busy-spin no-op `step()` calls forever instead of actually stopping.
      const runStillActive = (): boolean => (repo.getRun(runId)?.status ?? 'active') === 'active';
      playing = true;
      notifyStatus();
      try {
        while (!paused && runStillActive() && !(until?.() ?? false)) {
          await runStep();
          if (paused || !runStillActive() || (until?.() ?? false)) {
            break;
          }
          await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
        }
      } finally {
        playing = false;
        notifyStatus();
      }
    },

    pause(): void {
      paused = true;
    },

    fork(atTick: number, name: string): BranchId {
      return repo.createFork(runId, branch, atTick, name).id;
    },

    onEvents(cb: (events: SimEvent[]) => void): () => void {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },

    onStatusChange(cb: () => void): () => void {
      statusListeners.add(cb);
      return () => {
        statusListeners.delete(cb);
      };
    },

    intervene(events: NewEvent[], tick?: number): SimEvent[] {
      if (inFlight !== null) {
        throw new InterventionInFlightError();
      }
      const targetTick = tick ?? repo.getPhase(runId, branch)?.tick ?? 0;
      const existingCount = repo.readTick(runId, branch, targetTick).length;
      const stamped: SimEvent[] = events.map((e, i) => ({
        ...e,
        runId,
        branchId: branch,
        tick: targetTick,
        seq: existingCount + i,
      }));
      repo.appendEvents(stamped);
      notify(stamped);
      return stamped;
    },
  };
}
