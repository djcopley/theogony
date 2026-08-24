import type {
  ForgedToolSpec,
  NewEvent,
  RNG,
  SimEvent,
  Tool,
  ToolId,
  WorldState,
} from '@theogony/core';
import { ForgedToolSpecSchema } from '@theogony/core';
import { z } from 'zod';
import { MAX_EMITTED_EVENTS, bindEffect, evaluateCondition, interpretEffect } from './compose.js';

/** A materialized forged tool takes no per-invocation args — every parameter that matters is
 * baked into the spec's primitives at forge time. */
const ArgsSchema = z.object({}).strict();
type Args = z.infer<typeof ArgsSchema>;

/**
 * Materializes a `ForgedToolSpec` into a real `Tool` (Spec §A5.4). `staticTools` is the base
 * registry (never other forged tools — `delegate` only reaches statically-defined behaviour, so
 * forged tools can't delegate-chain into each other) used to resolve `delegate` primitives.
 *
 * - `cost`: `baseCost` multiplied by every `costTransform` primitive's `multiplier` in this spec.
 *   (`costTransform.toolId` is retained on the primitive for console display/future passive-aura
 *   use, but a forged tool's own id doesn't exist yet when its primitives are authored — args are
 *   `ForgedToolSpec` minus `id` — so self-referential targeting is impossible; every
 *   `costTransform` in the spec is treated as applicable to this tool's own cost.)
 * - `resolve`: interprets primitives in order, bounded to the spec's own (already
 *   schema-capped-at-8) primitive list and `MAX_EMITTED_EVENTS` total emitted events:
 *   - `conditional`: if `if` holds now, apply `then` immediately.
 *   - `bind`: apply `effect` immediately, its target/about overridden to `target`.
 *   - `trigger`: register a persistent `trigger.set` (see `TriggerState`, core/state.ts);
 *     `runtime.checkTriggers` evaluates and fires it on later ticks.
 *   - `delegate`: invoke the named static tool's own `resolve` with `argOverrides` (skipped if
 *     the tool is unknown or `argOverrides` fails its schema — a forged tool never throws).
 *   - `costTransform`/`veil`: no resolve-time events (they affect `cost`/`visibility` instead).
 * - `visibility`: the last `veil` primitive's visibility, or `public` if none — applied uniformly
 *   to every event this resolve() call emits (the resolver applies one visibility per tool call).
 */
export function materializeForgedTool(
  spec: ForgedToolSpec,
  staticTools: Map<ToolId, Tool>,
): Tool<Args> {
  return {
    id: spec.id,
    description: spec.description,
    argsSchema: ArgsSchema,
    icon: '🔨',
    cost: () => {
      const multiplier = spec.primitives.reduce(
        (acc, p) => (p.kind === 'costTransform' ? acc * p.multiplier : acc),
        1,
      );
      return spec.baseCost * multiplier;
    },
    precondition: () => ({ ok: true }),
    resolve: (state, actor, _args, rng) => {
      const events: NewEvent[] = [];
      for (const primitive of spec.primitives) {
        if (events.length >= MAX_EMITTED_EVENTS) {
          break;
        }
        const budget = MAX_EMITTED_EVENTS - events.length;
        switch (primitive.kind) {
          case 'conditional': {
            if (evaluateCondition(state, primitive.if)) {
              events.push(...interpretEffect(state, actor, actor, primitive.then, budget));
            }
            break;
          }
          case 'bind': {
            events.push(
              ...interpretEffect(
                state,
                actor,
                actor,
                bindEffect(primitive.effect, primitive.target),
                budget,
              ),
            );
            break;
          }
          case 'trigger': {
            const id = `trigger.${spec.id}.${actor}.${state.tick}.${events.length}`;
            events.push({
              type: 'trigger.set',
              actor,
              target: id,
              location: null,
              visibility: { kind: 'hidden' },
              payload: {
                id,
                owner: actor,
                toolId: spec.id,
                condition: primitive.on,
                effect: primitive.effect,
                expiresTick:
                  primitive.expiresInTicks === null ? null : state.tick + primitive.expiresInTicks,
              },
              intervention: false,
            });
            break;
          }
          case 'delegate': {
            const delegateTool = staticTools.get(primitive.toolId);
            if (!delegateTool) {
              break;
            }
            const parsed = delegateTool.argsSchema.safeParse(primitive.argOverrides);
            if (!parsed.success) {
              break;
            }
            const delegated = delegateTool.resolve(state, actor, parsed.data, rng);
            events.push(...delegated.slice(0, budget));
            break;
          }
          case 'costTransform':
          case 'veil':
            break;
        }
      }
      return events.slice(0, MAX_EMITTED_EVENTS);
    },
    visibility: () => {
      const veils = spec.primitives.filter(
        (p): p is Extract<(typeof spec.primitives)[number], { kind: 'veil' }> => p.kind === 'veil',
      );
      const last = veils[veils.length - 1];
      return last ? last.visibility : { kind: 'public' };
    },
  };
}

/**
 * Checks every active trigger against `state` (called during the `resolving` phase, after
 * actions — Spec §A5.4). A trigger whose `condition` now holds fires: `trigger.fired` + its
 * effect's events + `trigger.expired` (triggers are one-shot — firing consumes them, regardless
 * of `expiresInTicks`). A trigger that hasn't fired but has passed its `expiresTick` simply
 * expires (no fire). Pure: never mutates `state`; the caller folds the returned events before
 * calling again. Sorted by trigger id for deterministic emission order.
 *
 * `MAX_EMITTED_EVENTS` bounds *effect* events only, shared across every trigger firing in this
 * one call (so N triggers firing in the same tick can't each independently emit 16 — the budget
 * is global to the call, not per-trigger). `trigger.fired`/`trigger.expired` are bookkeeping
 * markers, not effects — Spec §A5.4's 16-emitted-event cap is about the *composed effect's*
 * event volume (the same rule `materializeForgedTool.resolve` enforces), not about how many
 * triggers happen to be active. Exempting markers keeps that rule meaningful regardless of how
 * many triggers fire in one tick: a marker is one fixed-shape event per trigger, never nested,
 * never attacker-composable the way `composite` effects are — the actual unbounded-growth risk
 * `MAX_EMITTED_EVENTS` guards against.
 */
export function checkTriggers(state: WorldState, _rng: RNG): NewEvent[] {
  const events: NewEvent[] = [];
  const sorted = [...state.activeTriggers].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  let effectEventsEmitted = 0;

  for (const trigger of sorted) {
    if (evaluateCondition(state, trigger.condition)) {
      events.push({
        type: 'trigger.fired',
        actor: trigger.owner,
        target: trigger.id,
        location: null,
        visibility: { kind: 'hidden' },
        payload: { id: trigger.id },
        intervention: false,
      });
      const effectEvents = interpretEffect(
        state,
        trigger.owner,
        trigger.owner,
        trigger.effect,
        MAX_EMITTED_EVENTS - effectEventsEmitted,
      );
      events.push(...effectEvents);
      effectEventsEmitted += effectEvents.length;
      events.push({
        type: 'trigger.expired',
        actor: null,
        target: trigger.id,
        location: null,
        visibility: { kind: 'hidden' },
        payload: {},
        intervention: false,
      });
      continue;
    }

    if (trigger.expiresTick !== null && state.tick >= trigger.expiresTick) {
      events.push({
        type: 'trigger.expired',
        actor: null,
        target: trigger.id,
        location: null,
        visibility: { kind: 'hidden' },
        payload: {},
        intervention: false,
      });
    }
  }

  return events;
}

/**
 * The engine's tool lookup (Spec §A5.4): static registry union forged tools projected from the
 * log. Scans `events` for `tool.forged` (ordered `tick asc, seq asc` so a later forge of the same
 * id — shouldn't happen, ids are unique per forge, but kept deterministic regardless — wins) and
 * materializes each spec against `staticTools` for delegation.
 */
export function projectForgedTools(
  events: readonly SimEvent[],
  staticTools: Map<ToolId, Tool>,
): Map<ToolId, Tool> {
  const merged = new Map(staticTools);
  const forged = [...events]
    .filter((e) => e.type === 'tool.forged')
    .sort((a, b) => a.tick - b.tick || a.seq - b.seq);
  for (const ev of forged) {
    const payload = ev.payload as { agent?: unknown; spec?: unknown };
    // Important 7: matches `foldWorld`'s `tool.forged` case (core/projections/world.ts) —
    // `foldWorld` already safeParse-skips a malformed `tool.forged` payload rather than crashing
    // the fold, but this projection (a separate read path over the same event type, since a
    // forged tool's runtime behaviour isn't representable in `WorldState`) still hard-`.parse()`d
    // it, so a log with one malformed `tool.forged` event crashed `assemble()`/tool resolution
    // even though the world fold tolerated it fine. Skip, don't throw.
    const parsed = ForgedToolSpecSchema.safeParse(payload.spec);
    if (!parsed.success) {
      continue;
    }
    const spec = parsed.data;
    merged.set(spec.id, materializeForgedTool(spec, staticTools));
  }
  return merged;
}
