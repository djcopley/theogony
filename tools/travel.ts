import type { Tool } from '@theogony/core';
import { z } from 'zod';

const ArgsSchema = z.object({ to: z.string() }).strict();
type Args = z.infer<typeof ArgsSchema>;

/** Move to a connected location, at a cost scaled by the origin's `travelCostMultiplier`. */
export const travelTool: Tool<Args> = {
  id: 'travel',
  description: 'Travel to a connected location.',
  argsSchema: ArgsSchema,
  icon: '🧭',
  cost: (state, actor, args) => {
    const origin = state.agents[actor]?.location;
    const originState = origin ? state.locations[origin] : undefined;
    const connectionCost = originState?.connections[args.to] ?? 0;
    const multiplier = originState?.properties.travelCostMultiplier;
    return connectionCost * (typeof multiplier === 'number' ? multiplier : 1);
  },
  precondition: (state, actor, args) => {
    const origin = state.agents[actor]?.location;
    const originState = origin ? state.locations[origin] : undefined;
    if (!originState) {
      return { ok: false, reason: `unknown current location: ${String(origin)}` };
    }
    if (originState.properties.isolated === true) {
      return { ok: false, reason: `cannot leave isolated location: ${originState.id}` };
    }
    if (!(args.to in originState.connections)) {
      return { ok: false, reason: `no connection from ${originState.id} to ${args.to}` };
    }
    const destination = state.locations[args.to];
    if (!destination) {
      return { ok: false, reason: `unknown destination: ${args.to}` };
    }
    if (destination.capacity !== null) {
      const occupants = Object.values(state.agents).filter(
        (a) => a.alive && a.location === destination.id,
      ).length;
      if (occupants >= destination.capacity) {
        return { ok: false, reason: `destination at capacity: ${destination.id}` };
      }
    }
    return { ok: true };
  },
  resolve: (state, actor, args) => {
    const from = state.agents[actor]?.location ?? '';
    return [
      {
        type: 'agent.moved',
        actor,
        target: null,
        location: args.to,
        visibility: { kind: 'hidden' }, // overwritten by visibility() below
        payload: { from, to: args.to },
        intervention: false,
      },
    ];
  },
  visibility: () => ({ kind: 'public' }),
};
