import type {
  AgentId,
  FateCard,
  LocationId,
  NewEvent,
  SimEvent,
  ToolId,
  WorldState,
} from '@theogony/core';
import { applyFateCard } from './mortals/fate.js';

/**
 * Event-construction logic for every operator intervention lever (Task 12, Spec §A8). Kept here
 * (not in `packages/server`) so the server stays a thin router/validator and this logic — the
 * part with actual behavior worth unit-testing (Task 20) — lives with the rest of the engine.
 * Every builder returns plain `NewEvent`s (never touches a `Repository`); the caller (the server,
 * via `Engine.intervene`) is responsible for stamping `runId`/`branchId`/`tick`/`seq` and
 * appending. Every event here carries `intervention: true`.
 */

/** `oracle` — a prophecy spoken to `audience` ('all' = public, otherwise private to the listed
 * agents). */
export function oracleEvent(text: string, audience: 'all' | AgentId[]): NewEvent {
  return {
    type: 'prophecy.spoken',
    actor: null,
    target: null,
    location: null,
    visibility: audience === 'all' ? { kind: 'public' } : { kind: 'private', agents: audience },
    payload: { text },
    intervention: true,
  };
}

/** `whisper` — a message that appears to come from `appearFrom`, visible only to `to`.
 * `provenance: 'injected'` is the marker that distinguishes it from a genuine message; no
 * separate hidden `belief.set` is needed (Spec §A8). */
export function whisperEvent(to: AgentId, appearFrom: AgentId, body: string): NewEvent {
  return {
    type: 'message.sent',
    actor: appearFrom,
    target: to,
    location: null,
    visibility: { kind: 'private', agents: [to] },
    payload: { from: appearFrom, to, body, provenance: 'injected' },
    intervention: true,
  };
}

/** `reveal` — re-emits `source`'s payload publicly as `truth.revealed`, tagging where it came
 * from (`sourceType`/`sourceTick`/`sourceSeq`) so a reader can trace it back to the original
 * (possibly hidden/private) event. */
export function revealEvent(source: SimEvent): NewEvent {
  return {
    type: 'truth.revealed',
    actor: null,
    target: source.actor,
    location: source.location,
    visibility: { kind: 'public' },
    payload: {
      sourceType: source.type,
      sourceTick: source.tick,
      sourceSeq: source.seq,
      ...source.payload,
    },
    intervention: true,
  };
}

/** `fate` — thin re-export of `applyFateCard` pinned to `intervention: true` (an operator strike,
 * as opposed to a future trigger-condition-invoked one — see `mortals/fate.ts`'s doc comment). */
export function fateEvents(card: FateCard, state: WorldState): NewEvent[] {
  return applyFateCard(card, state, true);
}

/** `possess` — appends an `action.declared` event exactly like a normal think-phase declaration
 * (same payload shape, same `hidden` visibility), except `intervention: true`. The caller targets
 * this at the NEXT tick (Spec §A8); once appended, the thinking phase's `alreadyDeclared` check
 * (`tick/machine.ts#runDeclareStep`) already treats any actor with an `action.declared` event for
 * the tick as done — no model call is made for a possessed agent that tick. This is existing
 * resume-safety machinery, not new machine.ts logic; `test/interventions.test.ts` asserts it. */
export function possessEvent(
  agent: AgentId,
  tool: ToolId,
  args: Record<string, unknown>,
  priority = 0,
): NewEvent {
  return {
    type: 'action.declared',
    actor: agent,
    target: null,
    location: null,
    visibility: { kind: 'hidden' },
    payload: { tool, args, priority },
    intervention: true,
  };
}

export interface AdjustParams {
  agent: AgentId;
  powerDelta?: number;
  revokeTool?: ToolId;
  grantTool?: ToolId;
  modelTier?: string;
}

/** `adjust` — one `agent.adjusted` event carrying whichever of `revokeTool`/`grantTool`/
 * `modelTier` were given, plus a `power.changed` (`reason: 'fate'` — diegetic, matching
 * `mortals/fate.ts`'s vocabulary; see this function's body for why) when `powerDelta` is a
 * non-zero number. */
export function adjustEvents(params: AdjustParams): NewEvent[] {
  const events: NewEvent[] = [
    {
      type: 'agent.adjusted',
      actor: null,
      target: params.agent,
      location: null,
      visibility: { kind: 'public' },
      payload: {
        agent: params.agent,
        ...(params.revokeTool !== undefined ? { revokeTool: params.revokeTool } : {}),
        ...(params.grantTool !== undefined ? { grantTool: params.grantTool } : {}),
        ...(params.modelTier !== undefined ? { modelTier: params.modelTier } : {}),
      },
      intervention: true,
    },
  ];
  if (typeof params.powerDelta === 'number' && params.powerDelta !== 0) {
    events.push({
      type: 'power.changed',
      actor: null,
      target: params.agent,
      location: null,
      visibility: { kind: 'public' },
      // 'fate' (not 'intervention'): the design's own copy promises "None can tell it came from
      // outside the world" — `reason` is agent-visible prose (`render.ts#eventSummary`), so it
      // must read as an in-fiction cause, matching the existing fate-card delta vocabulary
      // (`mortals/fate.ts`'s own `power.changed` events use the same reason). `render.ts` also
      // carries a belt-and-braces guard that refuses to render ANY literal `reason` for an
      // `intervention: true` event, so this choice isn't the only thing keeping the word out of
      // agent-visible prose — see that module's doc comment.
      payload: { agent: params.agent, delta: params.powerDelta, reason: 'fate' },
      intervention: true,
    });
  }
  return events;
}

/** `petition` — a mortal petition addressed to `god`, visible only to that god. */
export function petitionEvent(god: AgentId, text: string, location: LocationId): NewEvent {
  return {
    type: 'mortal.petition',
    actor: null,
    target: god,
    location,
    visibility: { kind: 'private', agents: [god] },
    payload: { god, text, location },
    intervention: true,
  };
}
