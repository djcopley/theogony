import type {
  AgentId,
  BranchId,
  ModelProvider,
  ModelRequest,
  RNG,
  RunId,
  Scenario,
  SimEvent,
  TickPhase,
  Tool,
  ToolId,
} from '@theogony/core';
import { z } from 'zod';
import type { Logger } from './log.js';
import type { Repository, RunRow } from './persistence/index.js';
import { resolveTick } from './resolve/resolver.js';
import type { AgentTickStatus, Assembler, Resolver } from './tick/machine.js';
import { TickMachine } from './tick/machine.js';

export type { Assembler, AgentTickStatus, Resolver } from './tick/machine.js';

export interface EngineDeps {
  repo: Repository;
  provider: ModelProvider;
  rng: RNG;
  logger: Logger;
  scenario: Scenario;
  tools: Map<ToolId, Tool>;
  /** Optional until Task 8; defaults to a trivial assembler. */
  assembler?: Assembler;
  /** Wall-clock ONLY for latency measurement, never simulation logic. */
  now?: () => number;
  /** Where prompt/response bodies for model calls are written (Task 3 schema). */
  promptDir: string;
  /** Defaults to the real deterministic `resolveTick`; overridable for tests. */
  resolver?: Resolver;
}

export interface Engine {
  readonly runId: RunId;
  currentBranch(): BranchId;
  useBranch(b: BranchId): void;
  status(): {
    tick: number;
    phase: TickPhase;
    runStatus: RunRow['status'];
    agents: AgentTickStatus[];
  };
  /** Runs exactly one tick to 'narrated' (narration itself is async, Task 12). */
  step(): Promise<void>;
  runContinuous(delayMs: number, until?: () => boolean): Promise<void>;
  pause(): void;
  fork(atTick: number, name: string): BranchId;
  /** Fires after each phase's events append. Returns an unsubscribe function. */
  onEvents(cb: (events: SimEvent[]) => void): () => void;
}

const ROOT_BRANCH_NAME = 'root';

/** Trivial assembler (until Task 8): a minimal request whose last line is the meta marker. */
function defaultAssembler(tools: Map<ToolId, Tool>): Assembler {
  const toolDefs = [...tools.values()].map((tool) => ({
    name: tool.id,
    description: tool.description,
    inputSchema: z.toJSONSchema(tool.argsSchema) as Record<string, unknown>,
  }));
  return (agentId: AgentId, tick: number): ModelRequest => ({
    system: '',
    messages: [{ role: 'user', content: `[[meta agent=${agentId} tick=${tick}]]` }],
    model: 'stub',
    maxTokens: 1024,
    toolDefs,
  });
}

/**
 * Creates or resumes an Engine (Spec §A3.1). If the run doesn't exist yet in `deps.repo`, this
 * creates the run and its root branch (fresh start at tick 0). Otherwise it resumes: the next
 * `step()` picks up mid-tick from the persisted phase, honouring already-appended events.
 */
export function createEngine(deps: EngineDeps): Engine {
  const { repo, scenario } = deps;
  const now = deps.now ?? ((): number => Date.now());
  const assembler = deps.assembler ?? defaultAssembler(deps.tools);
  const runId: RunId = scenario.id;
  const rootBranchId: BranchId = `${runId}-root`;

  let branch = rootBranchId;
  let paused = false;
  const listeners = new Set<(events: SimEvent[]) => void>();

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

  const machine = new TickMachine({
    repo,
    provider: deps.provider,
    rng: deps.rng,
    logger: deps.logger,
    scenario,
    tools: deps.tools,
    assembler,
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
      return {
        tick: persisted?.tick ?? 0,
        phase: persisted?.phase ?? 'assembling',
        runStatus: repo.getRun(runId)?.status ?? 'active',
        agents: machine.statuses(),
      };
    },

    step(): Promise<void> {
      return machine.step(branch);
    },

    async runContinuous(delayMs: number, until?: () => boolean): Promise<void> {
      paused = false;
      while (!paused && !(until?.() ?? false)) {
        await machine.step(branch);
        if (paused || (until?.() ?? false)) {
          break;
        }
        await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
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
  };
}
