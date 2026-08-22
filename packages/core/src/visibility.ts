import { z } from 'zod';

/**
 * Who may observe an event.
 * - 'public': visible to everyone.
 * - 'private': visible only to the listed agents.
 * - 'location': visible to occupants of `location` at resolve time.
 * - 'hidden': ground truth only; no agent observes it.
 */
export const VisibilitySpecSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('public') }).strict(),
  z.object({ kind: z.literal('private'), agents: z.array(z.string()) }).strict(),
  z.object({ kind: z.literal('location'), location: z.string() }).strict(),
  z.object({ kind: z.literal('hidden') }).strict(),
]);

export type VisibilitySpec = z.infer<typeof VisibilitySpecSchema>;
