import type { Tool } from '@theogony/core';
import { z } from 'zod';

const ArgsSchema = z.object({ message: z.string() }).strict();
type Args = z.infer<typeof ArgsSchema>;

/**
 * Public speech at the speaker's current location. Heard by co-located agents only, unless the
 * location has `properties.publicSpeech === true`, in which case it carries everywhere.
 */
export const speakTool: Tool<Args> = {
  id: 'speak',
  description:
    'Speak aloud; heard by others at your location (or everywhere, if this location amplifies speech).',
  argsSchema: ArgsSchema,
  icon: '💬',
  cost: () => 0,
  precondition: () => ({ ok: true }),
  resolve: (state, actor, args) => {
    const location = state.agents[actor]?.location ?? null;
    return [
      {
        type: 'speech.public',
        actor,
        target: null,
        location,
        visibility: { kind: 'hidden' }, // overwritten by visibility() below
        payload: { body: args.message },
        intervention: false,
      },
    ];
  },
  visibility: (state, actor) => {
    const location = state.agents[actor]?.location;
    const loc = location ? state.locations[location] : undefined;
    if (loc?.properties.publicSpeech === true) {
      return { kind: 'public' };
    }
    return { kind: 'location', location: location ?? '' };
  },
};
