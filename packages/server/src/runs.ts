import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RunId, Scenario } from '@theogony/core';
import { createRng } from '@theogony/core';
import type { Engine, Repository } from '@theogony/engine';
import {
  createEngine,
  createLogger,
  createProvider,
  loadScenario,
  loadTools,
  narrateTick,
  openRepository,
} from '@theogony/engine';
import { assertSafeId } from './safe-id.js';

export type SupportedProviderKind = 'stub' | 'subscription';

/** One live run: the booted `Engine`, its `Repository`, and the `Scenario` it was booted with —
 * `http.ts`/`ws.ts` need the repo directly for reads (events/projections/narration/model calls)
 * that don't go through `Engine`'s narrower surface. */
export interface RunEntry {
  engine: Engine;
  repo: Repository;
  scenario: Scenario;
  providerKind: SupportedProviderKind;
}

/** Sidecar JSON persisted next to `runs/<runId>.db` recording the provider kind a run was
 * created with — not part of the engine's own schema (Task 12 stays additive-only there), purely
 * so `RunManager` can re-boot an existing run's Engine on demand with the same provider kind. */
interface RunMeta {
  providerKind: SupportedProviderKind;
}

export interface RunManagerOptions {
  /** Directory holding one `<runId>.db` (+ `<runId>.meta.json`) per run. Created if missing. */
  runsDir: string;
  /** Directory model-call prompt/response bodies are written under (Task 3/8 schema). */
  promptDir: string;
  /** Directory scenario JSON files live in (e.g. repo-root `scenarios/`). */
  scenariosDir: string;
}

/**
 * Boots and caches one `Engine` (+ its `Repository`) per run, opening `runs/<runId>.db` on
 * demand. Keeps `packages/server`'s HTTP/WS layers thin: they ask this for an `Engine`/
 * `Repository` by run id and never touch scenario loading, provider construction, or db paths
 * themselves.
 */
export class RunManager {
  private readonly entries = new Map<RunId, RunEntry>();

  constructor(private readonly opts: RunManagerOptions) {
    mkdirSync(opts.runsDir, { recursive: true });
  }

  private dbPath(runId: RunId): string {
    assertSafeId(runId, 'run id');
    return join(this.opts.runsDir, `${runId}.db`);
  }

  private metaPath(runId: RunId): string {
    assertSafeId(runId, 'run id');
    return join(this.opts.runsDir, `${runId}.meta.json`);
  }

  private buildEngine(
    scenario: Scenario,
    providerKind: SupportedProviderKind,
    repo: Repository,
  ): Engine {
    const tools = loadTools();
    const rng = createRng(scenario.seed);
    const provider = createProvider(
      providerKind === 'stub'
        ? { kind: 'stub', stubScript: { responses: {}, fallback: 'random' } }
        : { kind: providerKind },
      rng,
    );
    const logger = createLogger();
    const engine = createEngine({
      repo,
      provider,
      rng,
      logger,
      scenario,
      tools,
      promptDir: this.opts.promptDir,
    });

    // Narrator (Task 12, Spec §A1): fired off the critical path on every 'narrated' phase-entry
    // event, never awaited here — a rejection (or a slow/unavailable provider) must never affect
    // the tick that already completed. Failures are logged and the narration simply never lands
    // (a later re-run of this tick would backfill it via saveNarration's idempotent upsert; nothing
    // here retries automatically).
    engine.onEvents((events) => {
      const narratedPhase = events.find(
        (e) => e.type === 'tick.phase' && (e.payload as { phase: string }).phase === 'narrated',
      );
      if (!narratedPhase) {
        return;
      }
      const { branchId, tick } = narratedPhase;
      const tickEvents = repo.readTick(scenario.id, branchId, tick);
      narrateTick(tickEvents, provider, scenario)
        .then((narration) => {
          repo.saveNarration({ runId: scenario.id, branchId, tick, ...narration });
        })
        .catch((err: unknown) => {
          logger.warn('narration failed', {
            runId: scenario.id,
            branchId,
            tick,
            error: err instanceof Error ? err.message : String(err),
          });
        });
    });

    return engine;
  }

  /** Creates a fresh run (`POST /api/runs`): loads `scenarios/<name>.json`, opens
   * `runs/<runId>.db`, boots and caches its `Engine`. Throws if a scenario file with that name
   * doesn't exist (`loadScenario` propagates the read/parse failure). */
  createRun(
    scenarioName: string,
    providerKind: SupportedProviderKind,
    tokenCeiling?: number,
  ): RunEntry {
    assertSafeId(scenarioName, 'scenario name');
    const scenarioPath = join(this.opts.scenariosDir, `${scenarioName}.json`);
    const scenario = loadScenario(scenarioPath);
    const effective: Scenario =
      tokenCeiling === undefined ? scenario : { ...scenario, tokenCeiling };

    const repo = openRepository(this.dbPath(effective.id));
    const engine = this.buildEngine(effective, providerKind, repo);
    const entry: RunEntry = { engine, repo, scenario: effective, providerKind };
    this.entries.set(effective.id, entry);

    writeFileSync(this.metaPath(effective.id), JSON.stringify({ providerKind } satisfies RunMeta));
    return entry;
  }

  /** Returns the cached (or on-demand-booted) `RunEntry` for `runId`, or `null` if no
   * `runs/<runId>.db` exists. Booting resumes the run in-place — `createEngine` treats an
   * existing run row as "resume", not "create". */
  get(runId: RunId): RunEntry | null {
    const cached = this.entries.get(runId);
    if (cached) {
      return cached;
    }
    const dbPath = this.dbPath(runId);
    if (!existsSync(dbPath)) {
      return null;
    }
    const repo = openRepository(dbPath);
    const run = repo.getRun(runId);
    if (!run) {
      repo.close();
      return null;
    }
    const scenario = JSON.parse(run.configJson) as Scenario;
    const meta = this.readMeta(runId);
    const engine = this.buildEngine(scenario, meta.providerKind, repo);
    const entry: RunEntry = { engine, repo, scenario, providerKind: meta.providerKind };
    this.entries.set(runId, entry);
    return entry;
  }

  /** `PATCH /api/runs/:id`: raises (or clears) a run's token ceiling — the resume affordance on
   * the console's cost-ceiling banner. Persists to the run row (`repo.setTokenCeiling`, which
   * `tick/machine.ts`'s `resumeIfPossible`/`isBudgetExceeded` already read fresh on every check —
   * see its doc comment) and keeps the cached `RunEntry.scenario` snapshot in sync so later reads
   * of `GET /api/runs/:id/scenario` reflect the change too. Returns `false` if no such run. */
  setTokenCeiling(runId: RunId, tokenCeiling: number | null): boolean {
    const entry = this.get(runId);
    if (!entry) {
      return false;
    }
    entry.repo.setTokenCeiling(runId, tokenCeiling);
    entry.scenario = { ...entry.scenario, tokenCeiling };
    return true;
  }

  async deleteRun(runId: RunId): Promise<boolean> {
    const entry = this.get(runId);
    if (!entry) {
      return false;
    }
    entry.engine.pause();
    await entry.engine.settle();
    entry.repo.close();
    this.entries.delete(runId);
    const dbPath = this.dbPath(runId);
    for (const suffix of ['', '-wal', '-shm']) {
      rmSync(`${dbPath}${suffix}`, { force: true });
    }
    rmSync(this.metaPath(runId), { force: true });
    rmSync(join(this.opts.promptDir, runId), { recursive: true, force: true });
    return true;
  }

  private readMeta(runId: RunId): RunMeta {
    try {
      const raw = readFileSync(this.metaPath(runId), 'utf-8');
      return JSON.parse(raw) as RunMeta;
    } catch {
      // No sidecar (e.g. a db created outside this manager) — default to 'stub' rather than
      // risking a subscription-mode boot nobody asked for.
      return { providerKind: 'stub' };
    }
  }

  /** `GET /api/runs`: every `runs/*.db` file's run id + status, without booting an `Engine` for
   * ones not already cached (opens the db read/write briefly just to read the `runs` row, then
   * closes it — better-sqlite3/WAL tolerates a second short-lived connection to the same file). */
  listRuns(): { runId: RunId; scenarioId: string; status: string }[] {
    if (!existsSync(this.opts.runsDir)) {
      return [];
    }
    const dbFiles = readdirSync(this.opts.runsDir).filter((f) => f.endsWith('.db'));
    const out: { runId: RunId; scenarioId: string; status: string }[] = [];
    for (const file of dbFiles) {
      const runId = file.slice(0, -'.db'.length);
      const cached = this.entries.get(runId);
      if (cached) {
        const run = cached.repo.getRun(runId);
        if (run) {
          out.push({ runId, scenarioId: run.scenarioId, status: run.status });
        }
        continue;
      }
      const repo = openRepository(join(this.opts.runsDir, file));
      const run = repo.getRun(runId);
      repo.close();
      if (run) {
        out.push({ runId, scenarioId: run.scenarioId, status: run.status });
      }
    }
    return out;
  }
}
