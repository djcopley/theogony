import type { AgentId, ForgedCondition, ForgedEffect, NewEvent, WorldState } from '@theogony/core';

/** Spec §A5.4: at most 16 events emitted from a single forged-tool `resolve()` (or trigger fire),
 * however deeply its `composite` effects nest. */
export const MAX_EMITTED_EVENTS = 16;

/** Pure, data-driven condition evaluation (Spec §A5.4: "no code") against a projected
 * `WorldState`. An unknown/missing referent (agent, oath) evaluates to `false` rather than
 * throwing — a forged tool referencing a since-vanished agent or oath simply never fires. */
export function evaluateCondition(state: WorldState, cond: ForgedCondition): boolean {
  switch (cond.kind) {
    case 'always':
      return true;
    case 'powerBelow': {
      const power = state.agents[cond.agent]?.power;
      return power !== undefined && power < cond.value;
    }
    case 'atLocation':
      return state.agents[cond.agent]?.location === cond.location;
    case 'oathStatus': {
      const oath = state.oaths.find((o) => o.id === cond.oathId);
      return oath !== undefined && oath.status === cond.status;
    }
  }
}

/**
 * Rewrites an effect's own target (`target`/`about`) to `target`, recursively through
 * `composite` — the `bind` primitive's semantics: apply this effect to a fixed agent regardless
 * of whatever target it was authored with.
 */
export function bindEffect(effect: ForgedEffect, target: AgentId): ForgedEffect {
  switch (effect.kind) {
    case 'powerDelta':
      return { ...effect, target };
    case 'move':
      return { ...effect, target };
    case 'reveal':
      return { ...effect, about: target };
    case 'composite':
      return { kind: 'composite', effects: effect.effects.map((e) => bindEffect(e, target)) };
  }
}

/**
 * Interprets one `ForgedEffect` into `NewEvent`s (Spec §A5.4's effect->event mapping:
 * powerDelta->power.changed, move->agent.moved, reveal->belief.set truthful:true to `owner`,
 * composite->recurse). Events are attributed to `emitter` (the tool's resolve() actor, or a
 * firing trigger's owner); `reveal`'s belief is credited to `owner` specifically (the trigger's
 * owner, or the invoking actor for an immediate effect — always the tool's forger/user, never a
 * `bind` target). `budget` bounds the total events this call may emit (including nested
 * `composite` effects), enforcing `MAX_EMITTED_EVENTS` regardless of nesting depth.
 */
export function interpretEffect(
  state: WorldState,
  emitter: AgentId,
  owner: AgentId,
  effect: ForgedEffect,
  budget: number,
): NewEvent[] {
  if (budget <= 0) {
    return [];
  }
  switch (effect.kind) {
    case 'powerDelta': {
      const target = state.agents[effect.target];
      return [
        {
          type: 'power.changed',
          actor: emitter,
          target: effect.target,
          location: target?.location ?? null,
          visibility: { kind: 'hidden' },
          payload: { agent: effect.target, delta: effect.delta, reason: 'forged' },
          intervention: false,
        },
      ];
    }
    case 'move': {
      const agentState = state.agents[effect.target];
      return [
        {
          type: 'agent.moved',
          actor: emitter,
          target: null,
          location: effect.to,
          visibility: { kind: 'hidden' },
          payload: { from: agentState?.location ?? '', to: effect.to },
          intervention: false,
        },
      ];
    }
    case 'reveal': {
      const about = state.agents[effect.about];
      return [
        {
          type: 'belief.set',
          actor: emitter,
          target: effect.about,
          location: null,
          visibility: { kind: 'private', agents: [owner] },
          payload: {
            subject: effect.about,
            claim: `location-of:${effect.about}=${about?.location ?? ''}`,
            confidence: 1,
            source: 'forged',
            holder: owner,
            truthful: true,
          },
          intervention: false,
        },
      ];
    }
    case 'composite': {
      const out: NewEvent[] = [];
      for (const inner of effect.effects) {
        if (out.length >= budget) {
          break;
        }
        out.push(...interpretEffect(state, emitter, owner, inner, budget - out.length));
      }
      return out;
    }
  }
}
