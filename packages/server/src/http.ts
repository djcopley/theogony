import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { NewEvent, RunId } from '@theogony/core';
import { PROJECTIONS, loadFateCards, loadScenario } from '@theogony/engine';
import type { Request, Response } from 'express';
import express from 'express';
import { z } from 'zod';
import {
  InterventionNotFoundError,
  InterventionSchemas,
  buildInterventionEvents,
} from './interventions.js';
import type { Lever } from './interventions.js';
import type { RunEntry, RunManager } from './runs.js';

export interface HttpOptions {
  runManager: RunManager;
  promptDir: string;
  scenariosDir: string;
  fateCardsPath: string;
  /** `packages/console/dist`, when present (Task 14+); static-served at `/`. */
  consoleDistDir?: string;
}

type AsyncHandler = (req: Request, res: Response) => Promise<void> | void;

/** Wraps an async route handler so a rejection reaches Express's error middleware instead of
 * being swallowed (Express 4 doesn't await handlers itself). */
function h(fn: AsyncHandler): (req: Request, res: Response, next: (err?: unknown) => void) => void {
  return (req, res, next) => {
    Promise.resolve(fn(req, res)).catch(next);
  };
}

class NotFoundError extends Error {}
class BadRequestError extends Error {}

function requireRun(runManager: RunManager, id: string): RunEntry {
  const entry = runManager.get(id);
  if (!entry) {
    throw new NotFoundError(`no run '${id}'`);
  }
  return entry;
}

function queryBranch(req: Request, entry: RunEntry): string {
  const raw = req.query.branch;
  return typeof raw === 'string' ? raw : entry.engine.currentBranch();
}

function queryTick(req: Request, fallback: number): number {
  const raw = req.query.tick;
  if (typeof raw !== 'string') {
    return fallback;
  }
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

const CreateRunBody = z.object({
  scenario: z.string().min(1),
  provider: z.enum(['stub', 'subscription']),
  tokenCeiling: z.number().nullable().optional(),
});

const PatchRunBody = z.object({ tokenCeiling: z.number().nullable() });
const PlayBody = z.object({ delayMs: z.number().min(0) });
const ForkBody = z.object({ atTick: z.number().int().min(0), name: z.string().min(1) });
const BranchBody = z.object({ branch: z.string().min(1) });

/** Builds the Express app (Task 12): request parsing/validation + calling engine/repo functions.
 * Deliberately thin — every non-trivial behavior (event shapes, interventions, projections,
 * narration) lives in `@theogony/engine`. */
export function createHttpApp(opts: HttpOptions): express.Express {
  const { runManager, promptDir, scenariosDir, fateCardsPath } = opts;
  const app = express();
  app.use(express.json());

  app.get('/api/runs', (_req, res) => {
    res.json(runManager.listRuns());
  });

  app.post(
    '/api/runs',
    h((req, res) => {
      const body = CreateRunBody.parse(req.body);
      const entry = runManager.createRun(
        body.scenario,
        body.provider,
        body.tokenCeiling ?? undefined,
      );
      res.status(201).json({ runId: entry.engine.runId, branch: entry.engine.currentBranch() });
    }),
  );

  app.patch(
    '/api/runs/:id',
    h((req, res) => {
      const entry = requireRun(runManager, req.params.id as string);
      const body = PatchRunBody.parse(req.body);
      runManager.setTokenCeiling(entry.engine.runId as RunId, body.tokenCeiling);
      res.json(statusPayload(entry));
    }),
  );

  app.get(
    '/api/runs/:id/status',
    h((req, res) => {
      const entry = requireRun(runManager, req.params.id as string);
      res.json(statusPayload(entry));
    }),
  );

  app.post(
    '/api/runs/:id/step',
    h(async (req, res) => {
      const entry = requireRun(runManager, req.params.id as string);
      await entry.engine.step().catch(() => undefined); // failure already persisted as 'stalled'
      res.json(statusPayload(entry));
    }),
  );

  app.post(
    '/api/runs/:id/play',
    h((req, res) => {
      const entry = requireRun(runManager, req.params.id as string);
      const body = PlayBody.parse(req.body);
      // Fire-and-forget: runContinuous loops until paused, so the request must not await it.
      entry.engine.runContinuous(body.delayMs).catch(() => undefined);
      res.status(202).json(statusPayload(entry));
    }),
  );

  app.post(
    '/api/runs/:id/pause',
    h((req, res) => {
      const entry = requireRun(runManager, req.params.id as string);
      entry.engine.pause();
      res.json(statusPayload(entry));
    }),
  );

  app.get(
    '/api/runs/:id/events',
    h((req, res) => {
      const entry = requireRun(runManager, req.params.id as string);
      const branch = queryBranch(req, entry);
      const currentTick = entry.engine.status().tick;
      const toTick = queryTick(req, currentTick);
      const fromTick = typeof req.query.fromTick === 'string' ? Number(req.query.fromTick) : 0;
      const events = entry.repo
        .readBranch(entry.engine.runId, branch, toTick)
        .filter((e) => e.tick >= fromTick);
      res.json(events);
    }),
  );

  app.get(
    '/api/runs/:id/projection/:name',
    h((req, res) => {
      const entry = requireRun(runManager, req.params.id as string);
      const def = PROJECTIONS.find((p) => p.name === req.params.name);
      if (!def) {
        throw new NotFoundError(`no projection '${req.params.name as string}'`);
      }
      const branch = queryBranch(req, entry);
      const tick = queryTick(req, entry.engine.status().tick);
      const value = def.project(
        entry.scenario,
        entry.repo.readBranch(entry.engine.runId, branch, tick),
      );
      res.json(value);
    }),
  );

  app.get(
    '/api/runs/:id/agents/:agent/context',
    h((req, res) => {
      const entry = requireRun(runManager, req.params.id as string);
      const branch = queryBranch(req, entry);
      const tick = queryTick(req, entry.engine.status().tick);
      const agent = req.params.agent as string;

      const dir = join(promptDir, entry.engine.runId, branch, String(tick));
      const promptPath = join(dir, `${agent}.prompt.txt`);
      const responsePath = join(dir, `${agent}.response.json`);
      if (!existsSync(promptPath) || !existsSync(responsePath)) {
        throw new NotFoundError(`no prompt/response for agent '${agent}' at tick ${tick}`);
      }
      const prompt = readFileSync(promptPath, 'utf-8');
      const response = JSON.parse(readFileSync(responsePath, 'utf-8')) as unknown;
      const modelCall =
        entry.repo
          .listModelCalls(entry.engine.runId, branch, tick)
          .find((m) => m.agent === agent) ?? null;
      res.json({ prompt, response, modelCall });
    }),
  );

  app.get(
    '/api/runs/:id/branches',
    h((req, res) => {
      const entry = requireRun(runManager, req.params.id as string);
      res.json(entry.repo.listBranches(entry.engine.runId));
    }),
  );

  app.post(
    '/api/runs/:id/fork',
    h((req, res) => {
      const entry = requireRun(runManager, req.params.id as string);
      const body = ForkBody.parse(req.body);
      const branchId = entry.engine.fork(body.atTick, body.name);
      res.status(201).json({ branchId });
    }),
  );

  app.post(
    '/api/runs/:id/branch',
    h((req, res) => {
      const entry = requireRun(runManager, req.params.id as string);
      const body = BranchBody.parse(req.body);
      const known = entry.repo.listBranches(entry.engine.runId).some((b) => b.id === body.branch);
      if (!known) {
        throw new NotFoundError(`no branch '${body.branch}'`);
      }
      entry.engine.useBranch(body.branch);
      res.json(statusPayload(entry));
    }),
  );

  app.get(
    '/api/runs/:id/scenario',
    h((req, res) => {
      const entry = requireRun(runManager, req.params.id as string);
      // The exact scenario config the run was booted with (Spec §A6.3's "fully resolved
      // scenario snapshot") — needed client-side so the console can fold `@theogony/core`
      // projections itself instead of re-deriving every view server-side.
      res.json(entry.scenario);
    }),
  );

  app.get(
    '/api/runs/:id/narration',
    h((req, res) => {
      const entry = requireRun(runManager, req.params.id as string);
      const branch = queryBranch(req, entry);
      const currentTick = entry.engine.status().tick;
      const toTick = queryTick(req, currentTick);
      const fromTick = typeof req.query.fromTick === 'string' ? Number(req.query.fromTick) : 0;
      const rows = entry.repo.listNarration(entry.engine.runId, branch, fromTick, toTick);
      res.json(
        rows.map((r) => ({ tick: r.tick, title: r.title, prose: r.prose, eventSeqs: r.eventSeqs })),
      );
    }),
  );

  app.get('/api/scenarios', (_req, res) => {
    if (!existsSync(scenariosDir)) {
      res.json([]);
      return;
    }
    const files = readdirSync(scenariosDir).filter(
      (f) => f.endsWith('.json') && f !== 'fate-cards.json',
    );
    const scenarios = files.map((f) => {
      const s = loadScenario(join(scenariosDir, f));
      const factionCount = new Set(s.agents.map((a) => a.faction)).size;
      const tiers = [...new Set(s.agents.map((a) => a.modelTier))];
      return {
        id: s.id,
        name: s.name,
        agentCount: s.agents.length,
        factionCount,
        tiers,
        // Not part of ScenarioSchema (Task 12); the console's alarm/empty-state copy uses the
        // same fixture-derived default the design specifies (§2.8/§4). Kept in sync by hand
        // with `DIVERGENCE_THRESHOLD` in packages/console/src/chrome/top-bar.tsx.
        divergenceThreshold: 2,
      };
    });
    res.json(scenarios);
  });

  app.get(
    '/api/fate-cards',
    h((_req, res) => {
      res.json(loadFateCards(fateCardsPath));
    }),
  );

  app.post(
    '/api/runs/:id/intervene/:lever',
    h((req, res) => {
      const entry = requireRun(runManager, req.params.id as string);
      const lever = req.params.lever as string;
      const schema = InterventionSchemas[lever as Lever];
      if (!schema) {
        throw new NotFoundError(`no intervention lever '${lever}'`);
      }
      const body = schema.parse(req.body);
      const { events, tick } = buildInterventionEvents(lever as Lever, body, entry, fateCardsPath);
      if ((body as { preview?: boolean }).preview) {
        res.json({ preview: true, events });
        return;
      }
      const appended = entry.engine.intervene(events as NewEvent[], tick);
      res.json({ preview: false, events: appended });
    }),
  );

  if (opts.consoleDistDir && existsSync(opts.consoleDistDir)) {
    app.use(express.static(opts.consoleDistDir));
  }

  app.use((err: unknown, _req: Request, res: Response, _next: (err?: unknown) => void) => {
    if (err instanceof NotFoundError || err instanceof InterventionNotFoundError) {
      res.status(404).json({ error: err.message });
      return;
    }
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: 'invalid request body', issues: err.issues });
      return;
    }
    if (err instanceof BadRequestError) {
      res.status(400).json({ error: err.message });
      return;
    }
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  });

  return app;
}

function statusPayload(entry: RunEntry): unknown {
  const status = entry.engine.status();
  const runId = entry.engine.runId as RunId;
  const branch = entry.engine.currentBranch();
  const total = entry.repo.totalTokens(runId);
  const perTick = entry.repo
    .listModelCalls(runId, branch, status.tick)
    .reduce((sum, m) => sum + m.inputTokens + m.outputTokens, 0);
  return { ...status, tokens: { perTick, total } };
}
