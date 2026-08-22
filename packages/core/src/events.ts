import { z } from 'zod';
import type { AgentId, BranchId, LocationId, RunId } from './ids.js';
import { VisibilitySpecSchema } from './visibility.js';

/** Ordered phases within a single simulation tick. */
export const TICK_PHASES = [
  'assembling',
  'thinking',
  'declared',
  'resolving',
  'resolved',
  'mortals',
  'narrated',
] as const;

export type TickPhase = (typeof TICK_PHASES)[number];

/** Coarse phase grouping for display purposes. */
export function displayPhase(p: TickPhase): 'declaration' | 'resolution' | 'consequence' {
  switch (p) {
    case 'assembling':
    case 'thinking':
    case 'declared':
      return 'declaration';
    case 'resolving':
    case 'resolved':
      return 'resolution';
    case 'mortals':
    case 'narrated':
      return 'consequence';
  }
}

/** A single event within the sim's event log. `seq` orders events within a tick. */
export interface SimEvent {
  runId: RunId;
  branchId: BranchId;
  tick: number;
  seq: number;
  /**
   * Dot-namespaced event type, e.g. 'action.declared', 'agent.moved', 'belief.set',
   * 'power.changed', 'oath.sworn', 'oath.broken', 'message.sent', 'agent.reflected',
   * 'mortal.worship', 'divine.intervention', 'tick.phase', 'tool.forged', 'agent.died'.
   */
  type: string;
  /** null = system / mortals / fate. */
  actor: AgentId | null;
  /** agent, location, oath id... type-dependent. */
  target: string | null;
  location: LocationId | null;
  visibility: VisibilitySpec;
  payload: Record<string, unknown>;
  /** true iff caused by operator interference (Spec §A8). */
  intervention: boolean;
}

// Re-exported so consumers can reference the inferred type without importing visibility.ts.
type VisibilitySpec = z.infer<typeof VisibilitySpecSchema>;

export const EventSchema: z.ZodType<SimEvent> = z
  .object({
    runId: z.string(),
    branchId: z.string(),
    tick: z.number(),
    seq: z.number(),
    type: z.string(),
    actor: z.string().nullable(),
    target: z.string().nullable(),
    location: z.string().nullable(),
    visibility: VisibilitySpecSchema,
    payload: z.record(z.string(), z.unknown()),
    intervention: z.boolean(),
  })
  .strict();

export type Event = z.infer<typeof EventSchema>;

/** Fields a tool/resolve step produces; the engine assigns runId/branchId/tick/seq. */
export type NewEvent = Omit<SimEvent, 'runId' | 'branchId' | 'tick' | 'seq'>;

// ---------------------------------------------------------------------------
// Well-known payload schemas
// ---------------------------------------------------------------------------

/**
 * `truthful` is the emitter's ground-truth marker: false = known-false planted
 * belief, null = not checkable at emit time; projections diff against ground
 * truth regardless.
 */
export const BeliefSetPayloadSchema = z
  .object({
    subject: z.string(),
    claim: z.string(),
    confidence: z.number().min(0).max(1),
    source: z.string(),
    holder: z.string(),
    truthful: z.boolean().nullable(),
  })
  .strict();
export type BeliefSetPayload = z.infer<typeof BeliefSetPayloadSchema>;

export const PowerChangedPayloadSchema = z
  .object({
    agent: z.string(),
    delta: z.number(),
    reason: z.string(),
  })
  .strict();
export type PowerChangedPayload = z.infer<typeof PowerChangedPayloadSchema>;

export const ActionDeclaredPayloadSchema = z
  .object({
    tool: z.string(),
    args: z.record(z.string(), z.unknown()),
    priority: z.number(),
  })
  .strict();
export type ActionDeclaredPayload = z.infer<typeof ActionDeclaredPayloadSchema>;

export const ActionResolvedPayloadSchema = z
  .object({
    tool: z.string(),
    declaredSeq: z.number(),
    outcome: z.enum(['ok', 'failed']),
    reason: z.string().optional(),
  })
  .strict();
export type ActionResolvedPayload = z.infer<typeof ActionResolvedPayloadSchema>;

export const TickPhasePayloadSchema = z
  .object({
    phase: z.enum(TICK_PHASES),
  })
  .strict();
export type TickPhasePayload = z.infer<typeof TickPhasePayloadSchema>;

export const AgentReflectedPayloadSchema = z
  .object({
    narrative: z.string(),
  })
  .strict();
export type AgentReflectedPayload = z.infer<typeof AgentReflectedPayloadSchema>;

export const MessageSentPayloadSchema = z
  .object({
    from: z.string(),
    to: z.string(),
    body: z.string(),
    provenance: z.enum(['genuine', 'forged', 'injected']),
  })
  .strict();
export type MessageSentPayload = z.infer<typeof MessageSentPayloadSchema>;
