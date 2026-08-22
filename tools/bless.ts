import type { Tool } from '@theogony/core';
import { z } from 'zod';

const ArgsSchema = z.object({ location: z.string() }).strict();
type Args = z.infer<typeof ArgsSchema>;

/** Bless a location; the mortal sim (Task 11) reads `worship.blessed` to shift worship shares. */
export const blessTool: Tool<Args> = {
  id: 'bless',
  description: 'Bless a location, favoring your worship there.',
  argsSchema: ArgsSchema,
  icon: '✨',
  cost: () => 5,
  precondition: (state, _actor, args) => {
    if (!state.locations[args.location]) {
      return { ok: false, reason: `unknown location: ${args.location}` };
    }
    return { ok: true };
  },
  resolve: (_state, actor, args) => [
    {
      type: 'worship.blessed',
      actor,
      target: null,
      location: args.location,
      visibility: { kind: 'hidden' }, // overwritten by visibility() below
      payload: { location: args.location },
      intervention: false,
    },
  ],
  visibility: (_state, _actor, args) => ({ kind: 'location', location: args.location }),
};
