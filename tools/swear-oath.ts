import type { Tool } from '@theogony/core';
import { z } from 'zod';

const ArgsSchema = z
  .object({
    to: z.string().nullable(),
    condition: z.string(),
    penalty: z.number(),
  })
  .strict();
type Args = z.infer<typeof ArgsSchema>;

/** Swear a binding oath, publicly. Ids are stable: `oath_<tick>_<actor>`. */
export const swearOathTool: Tool<Args> = {
  id: 'swear-oath',
  description: 'Swear an oath, publicly and bindingly.',
  argsSchema: ArgsSchema,
  icon: '🤝',
  cost: () => 2,
  precondition: () => ({ ok: true }),
  resolve: (state, actor, args) => {
    const id = `oath_${state.tick}_${actor}`;
    return [
      {
        type: 'oath.sworn',
        actor,
        target: id,
        location: null,
        visibility: { kind: 'hidden' }, // overwritten by visibility() below
        payload: { id, sworn_to: args.to, condition: args.condition, penalty: args.penalty },
        intervention: false,
      },
    ];
  },
  visibility: () => ({ kind: 'public' }),
};
