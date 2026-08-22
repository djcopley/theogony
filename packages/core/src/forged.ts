import { z } from 'zod';
import type { AgentId, LocationId, ToolId } from './ids.js';
import type { OathState } from './state.js';
import { VisibilitySpecSchema } from './visibility.js';

/**
 * Hephaestus's primitive vocabulary for composing new tools (Spec §A5.4). Every shape here is
 * data, not code: a `ForgedToolSpec` is fully interpretable by a pure runtime
 * (`packages/engine/src/forge/runtime.ts`) with no `eval`/dynamic dispatch, so it serializes into
 * the event log and replays deterministically like any other event payload.
 */

// ---------------------------------------------------------------------------
// Conditions — data-driven, no code.
// ---------------------------------------------------------------------------

export const ForgedConditionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('powerBelow'), agent: z.string(), value: z.number() }).strict(),
  z.object({ kind: z.literal('atLocation'), agent: z.string(), location: z.string() }).strict(),
  z
    .object({
      kind: z.literal('oathStatus'),
      oathId: z.string(),
      status: z.enum(['active', 'upheld', 'broken']),
    })
    .strict(),
  z.object({ kind: z.literal('always') }).strict(),
]);

export type ForgedCondition =
  | { kind: 'powerBelow'; agent: AgentId; value: number }
  | { kind: 'atLocation'; agent: AgentId; location: LocationId }
  | { kind: 'oathStatus'; oathId: string; status: OathState['status'] }
  | { kind: 'always' };

// ---------------------------------------------------------------------------
// Effects — recursive (composite), so the schema needs z.lazy.
// ---------------------------------------------------------------------------

export type ForgedEffect =
  | { kind: 'powerDelta'; target: AgentId; delta: number }
  | { kind: 'move'; target: AgentId; to: LocationId }
  | { kind: 'reveal'; about: AgentId }
  | { kind: 'composite'; effects: ForgedEffect[] };

export const ForgedEffectSchema: z.ZodType<ForgedEffect> = z.lazy(() =>
  z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('powerDelta'), target: z.string(), delta: z.number() }).strict(),
    z.object({ kind: z.literal('move'), target: z.string(), to: z.string() }).strict(),
    z.object({ kind: z.literal('reveal'), about: z.string() }).strict(),
    z.object({ kind: z.literal('composite'), effects: z.array(ForgedEffectSchema) }).strict(),
  ]),
);

// ---------------------------------------------------------------------------
// Primitives — the composable units a ForgedToolSpec is built from.
// ---------------------------------------------------------------------------

export type ForgedPrimitive =
  | { kind: 'conditional'; if: ForgedCondition; then: ForgedEffect }
  | { kind: 'trigger'; on: ForgedCondition; effect: ForgedEffect; expiresInTicks: number | null }
  | { kind: 'bind'; target: AgentId; effect: ForgedEffect }
  | { kind: 'delegate'; toolId: ToolId; argOverrides: Record<string, unknown> }
  | { kind: 'costTransform'; toolId: ToolId; multiplier: number }
  | { kind: 'veil'; visibility: z.infer<typeof VisibilitySpecSchema> };

export const ForgedPrimitiveSchema: z.ZodType<ForgedPrimitive> = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('conditional'),
      if: ForgedConditionSchema,
      // biome-ignore lint/suspicious/noThenProperty: normative field name (Spec A5.4's ForgedPrimitive shape), not a thenable.
      then: ForgedEffectSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('trigger'),
      on: ForgedConditionSchema,
      effect: ForgedEffectSchema,
      expiresInTicks: z.number().nullable(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('bind'),
      target: z.string(),
      effect: ForgedEffectSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('delegate'),
      toolId: z.string(),
      argOverrides: z.record(z.string(), z.unknown()),
    })
    .strict(),
  z
    .object({
      kind: z.literal('costTransform'),
      toolId: z.string(),
      multiplier: z.number(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('veil'),
      visibility: VisibilitySpecSchema,
    })
    .strict(),
]);

// ---------------------------------------------------------------------------
// ForgedToolSpec — the full composed tool, minus its runtime-assigned id at authoring time
// (tools/forge.ts assigns `id: 'forged.<tick>.<slug>'`).
// ---------------------------------------------------------------------------

export interface ForgedToolSpec {
  id: ToolId;
  name: string;
  description: string;
  myth: string;
  /** Bounded (Spec §A5.4): at most 8 primitives per spec. */
  primitives: ForgedPrimitive[];
  baseCost: number;
  /** Deterministic glyph generation input (console §B2.3). */
  glyphSeed: string;
}

export const ForgedToolSpecSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    description: z.string(),
    myth: z.string(),
    primitives: z.array(ForgedPrimitiveSchema).max(8),
    baseCost: z.number(),
    glyphSeed: z.string(),
  })
  .strict();
