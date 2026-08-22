import type { NewEvent, Tool } from '@theogony/core';
import { z } from 'zod';

const ArgsSchema = z.object({ target: z.string() }).strict();
type Args = z.infer<typeof ArgsSchema>;

/** Strike a target for 5-10 power. If it drops their power to zero or below, they die. */
export const smiteTool: Tool<Args> = {
  id: 'smite',
  description: 'Smite a target, dealing 5-10 power damage. Location is irrelevant.',
  argsSchema: ArgsSchema,
  icon: '⚡',
  cost: () => 10,
  precondition: (state, _actor, args) => {
    const target = state.agents[args.target];
    if (!target) {
      return { ok: false, reason: `unknown target: ${args.target}` };
    }
    if (!target.alive) {
      return { ok: false, reason: `target already dead: ${args.target}` };
    }
    return { ok: true };
  },
  resolve: (state, actor, args, rng) => {
    const target = state.agents[args.target];
    const delta = -(5 + rng.int(6));
    const events: NewEvent[] = [
      {
        type: 'power.changed',
        actor,
        target: args.target,
        location: target?.location ?? null,
        visibility: { kind: 'hidden' as const }, // overwritten by visibility() below
        payload: { agent: args.target, delta, reason: 'smitten' },
        intervention: false,
      },
    ];
    const powerAfter = (target?.power ?? 0) + delta;
    if (powerAfter <= 0) {
      events.push({
        type: 'agent.died',
        actor,
        target: args.target,
        location: target?.location ?? null,
        visibility: { kind: 'hidden' as const },
        payload: {},
        intervention: false,
      });
    }
    return events;
  },
  visibility: () => ({ kind: 'public' }),
};
