import type { Tool } from '@theogony/core';
import { z } from 'zod';

const ArgsSchema = z.object({ to: z.string(), body: z.string() }).strict();
type Args = z.infer<typeof ArgsSchema>;

/**
 * Private message to one agent. `provenance: 'genuine'` here; other tools may later emit
 * `message.sent` with `provenance: 'forged'` (structural deception hook, later tasks).
 */
export const sendMessageTool: Tool<Args> = {
  id: 'send-message',
  description: 'Send a private message to another agent.',
  argsSchema: ArgsSchema,
  icon: '✉️',
  cost: () => 1,
  precondition: () => ({ ok: true }),
  resolve: (_state, actor, args) => [
    {
      type: 'message.sent',
      actor,
      target: args.to,
      location: null,
      visibility: { kind: 'hidden' }, // overwritten by visibility() below
      payload: { from: actor, to: args.to, body: args.body, provenance: 'genuine' },
      intervention: false,
    },
  ],
  visibility: (_state, _actor, args) => ({ kind: 'private', agents: [args.to] }),
};
