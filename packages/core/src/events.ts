import { z } from 'zod';
import { ForgedConditionSchema, ForgedEffectSchema, ForgedToolSpecSchema } from './forged.js';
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

/**
 * Mortal sim (Task 10, Spec §B3.7): a location's full post-drift worship distribution — a
 * replacement of the location's `worship` map, not an incremental per-god delta (the speculative
 * shape `foldWorld` carried ahead of this task assumed incremental deltas; this is the real
 * contract, chosen because `stepMortals` always recomputes the whole region's shares together via
 * `normalize`, so shipping the full map is both simpler to fold and avoids float drift from
 * repeated partial updates).
 */
export const MortalWorshipPayloadSchema = z
  .object({
    location: z.string(),
    worship: z.record(z.string(), z.number()),
  })
  .strict();
export type MortalWorshipPayload = z.infer<typeof MortalWorshipPayloadSchema>;

/** Mortal sim (Task 10): a location's population change this tick (baseline growth, or a fate
 * card's populationPct delta) as an absolute integer `delta`, not a percentage. */
export const MortalPopulationPayloadSchema = z
  .object({
    location: z.string(),
    delta: z.number(),
  })
  .strict();
export type MortalPopulationPayload = z.infer<typeof MortalPopulationPayloadSchema>;

/** A fate card was applied (Task 10, Spec §B3.7). `card` is the `FateCard.id`; `intervention` on
 * the enclosing event distinguishes an operator-invoked strike (Task 12) from a
 * trigger-condition-invoked one. */
export const FateStruckPayloadSchema = z
  .object({
    card: z.string(),
    name: z.string(),
  })
  .strict();
export type FateStruckPayload = z.infer<typeof FateStruckPayloadSchema>;

/**
 * Task 13, Spec §A5.4: a Hephaestus-forged tool, granted to `agent` (the forger) and carrying its
 * full `ForgedToolSpec` (id already assigned — `forged.<tick>.<slug>`) so the tool survives replay
 * without any external registry — `foldWorld`'s `tool.forged` case and
 * `engine/forge/runtime.ts`'s `projectForgedTools` both read `spec` straight off this payload.
 */
export const ToolForgedPayloadSchema = z
  .object({
    agent: z.string(),
    spec: ForgedToolSpecSchema,
  })
  .strict();
export type ToolForgedPayload = z.infer<typeof ToolForgedPayloadSchema>;

/** Task 13: a `trigger` primitive's persistent registration. `effect` is carried here (not
 * re-derived from the originating spec at fire time) — see `TriggerState`'s doc comment
 * (core/state.ts) for why. */
export const TriggerSetPayloadSchema = z
  .object({
    id: z.string(),
    owner: z.string(),
    toolId: z.string(),
    condition: ForgedConditionSchema,
    effect: ForgedEffectSchema,
    expiresTick: z.number().nullable(),
  })
  .strict();
export type TriggerSetPayload = z.infer<typeof TriggerSetPayloadSchema>;

/** Task 13: marker event — the firing trigger's id is carried on `SimEvent.target`, not the
 * payload; `id` is duplicated into the payload only for convenience of readers that don't also
 * have `target`. */
export const TriggerFiredPayloadSchema = z.object({ id: z.string() }).strict();
export type TriggerFiredPayload = z.infer<typeof TriggerFiredPayloadSchema>;

/** Task 13: marker event only — the expiring trigger's id is carried on `SimEvent.target`. */
export const TriggerExpiredPayloadSchema = z.object({}).strict();
export type TriggerExpiredPayload = z.infer<typeof TriggerExpiredPayloadSchema>;

/**
 * Task 12 (Spec §A8), Critical 2 fix: the `adjust` intervention lever's event
 * (`engine/interventions.ts#adjustEvents`) — whichever of `revokeTool`/`grantTool`/`modelTier`
 * were given for `agent`. Zod-parsed defensively in `foldWorld`'s `agent.adjusted` case (like
 * `tool.forged` above) since this payload can come from an operator-constructed request body,
 * not just the engine's own event builder.
 */
export const AgentAdjustedPayloadSchema = z
  .object({
    agent: z.string(),
    revokeTool: z.string().optional(),
    grantTool: z.string().optional(),
    modelTier: z.string().optional(),
  })
  .strict();
export type AgentAdjustedPayload = z.infer<typeof AgentAdjustedPayloadSchema>;
