import type { FateCard, NewEvent, SimEvent } from '@theogony/core';
import { projectWorld } from '@theogony/core';
import {
  adjustEvents,
  fateEvents,
  loadFateCards,
  oracleEvent,
  petitionEvent,
  possessEvent,
  revealEvent,
  whisperEvent,
} from '@theogony/engine';
import { z } from 'zod';
import type { RunEntry } from './runs.js';

/**
 * HTTP-facing wiring for every `POST /api/runs/:id/intervene/<lever>` route (Task 12, Spec §A8):
 * Zod body validation + looking up whatever context a lever's engine-side builder needs (the
 * source event for `reveal`, the current `WorldState` for `fate`) — the event *shapes themselves*
 * are built entirely by `@theogony/engine`'s `interventions.ts` (imported above), so this module
 * stays a thin router, not a second copy of that logic.
 */

const AgentIdSchema = z.string().min(1);

export const InterventionSchemas = {
  oracle: z.object({
    text: z.string().min(1),
    audience: z.union([z.literal('all'), z.array(AgentIdSchema)]),
    preview: z.boolean().optional(),
  }),
  whisper: z.object({
    to: AgentIdSchema,
    appearFrom: AgentIdSchema,
    body: z.string().min(1),
    preview: z.boolean().optional(),
  }),
  reveal: z.object({
    eventRef: z.object({ tick: z.number().int().min(0), seq: z.number().int().min(0) }),
    preview: z.boolean().optional(),
  }),
  fate: z.object({
    card: z.string().min(1),
    preview: z.boolean().optional(),
  }),
  possess: z.object({
    agent: AgentIdSchema,
    tool: z.string().min(1),
    args: z.record(z.string(), z.unknown()),
    priority: z.number().optional(),
    preview: z.boolean().optional(),
  }),
  adjust: z.object({
    agent: AgentIdSchema,
    powerDelta: z.number().optional(),
    revokeTool: z.string().optional(),
    grantTool: z.string().optional(),
    modelTier: z.string().optional(),
    preview: z.boolean().optional(),
  }),
  petition: z.object({
    god: AgentIdSchema,
    text: z.string().min(1),
    location: z.string().min(1),
    preview: z.boolean().optional(),
  }),
} as const;

export type Lever = keyof typeof InterventionSchemas;

export class InterventionNotFoundError extends Error {}

/** Builds the lever's `NewEvent[]` and the tick they should be appended at (current tick for
 * every lever except `possess`, which Spec §A8 pins to the NEXT tick). Throws
 * `InterventionNotFoundError` for a `reveal` whose `eventRef` doesn't resolve, or a `fate` whose
 * `card` id isn't in `fateCardsPath`'s deck — both surfaced as 404 by the route handler. */
export function buildInterventionEvents(
  lever: Lever,
  body: z.infer<(typeof InterventionSchemas)[Lever]>,
  entry: RunEntry,
  fateCardsPath: string,
): { events: NewEvent[]; tick?: number } {
  const { repo, engine, scenario } = entry;
  const runId = engine.runId;
  const branch = engine.currentBranch();
  const currentTick = engine.status().tick;

  switch (lever) {
    case 'oracle': {
      const b = body as z.infer<typeof InterventionSchemas.oracle>;
      return { events: [oracleEvent(b.text, b.audience)] };
    }
    case 'whisper': {
      const b = body as z.infer<typeof InterventionSchemas.whisper>;
      return { events: [whisperEvent(b.to, b.appearFrom, b.body)] };
    }
    case 'reveal': {
      const b = body as z.infer<typeof InterventionSchemas.reveal>;
      const source = findEvent(repo.readTick(runId, branch, b.eventRef.tick), b.eventRef.seq);
      if (!source) {
        throw new InterventionNotFoundError(
          `no event at tick=${b.eventRef.tick} seq=${b.eventRef.seq}`,
        );
      }
      return { events: [revealEvent(source)] };
    }
    case 'fate': {
      const b = body as z.infer<typeof InterventionSchemas.fate>;
      const cards = loadFateCards(fateCardsPath);
      const card = cards.find((c: FateCard) => c.id === b.card);
      if (!card) {
        throw new InterventionNotFoundError(`no fate card '${b.card}'`);
      }
      const state = projectWorld(scenario, repo.readBranch(runId, branch, currentTick));
      return { events: fateEvents(card, state) };
    }
    case 'possess': {
      const b = body as z.infer<typeof InterventionSchemas.possess>;
      return {
        events: [possessEvent(b.agent, b.tool, b.args, b.priority ?? 0)],
        tick: currentTick + 1,
      };
    }
    case 'adjust': {
      const b = body as z.infer<typeof InterventionSchemas.adjust>;
      return {
        events: adjustEvents({
          agent: b.agent,
          ...(b.powerDelta !== undefined ? { powerDelta: b.powerDelta } : {}),
          ...(b.revokeTool !== undefined ? { revokeTool: b.revokeTool } : {}),
          ...(b.grantTool !== undefined ? { grantTool: b.grantTool } : {}),
          ...(b.modelTier !== undefined ? { modelTier: b.modelTier } : {}),
        }),
      };
    }
    case 'petition': {
      const b = body as z.infer<typeof InterventionSchemas.petition>;
      return { events: [petitionEvent(b.god, b.text, b.location)] };
    }
  }
}

function findEvent(events: SimEvent[], seq: number): SimEvent | undefined {
  return events.find((e) => e.seq === seq);
}
