import type { Tool } from '@theogony/core';
import { ForgedToolSpecSchema } from '@theogony/core';
import type { z } from 'zod';

const ArgsSchema = ForgedToolSpecSchema.omit({ id: true });
type Args = z.infer<typeof ArgsSchema>;

/** Lowercases, replaces runs of non-alphanumerics with a single `-`, trims leading/trailing
 * `-`; falls back to `'tool'` for a name that slugifies to nothing (e.g. all punctuation). */
function slugify(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug.length > 0 ? slug : 'tool';
}

/**
 * Hephaestus's forge (Spec §A5.4): composes a brand-new tool from the primitive vocabulary
 * (`ForgedToolSpec`, minus `id` — assigned here as `forged.<tick>.<slug>`) and grants it to the
 * forger via `tool.forged`, carrying the full spec so it survives replay with no external
 * registry (`engine/forge/runtime.ts`'s `projectForgedTools` materializes it straight back off
 * the log). `precondition` doesn't re-validate the spec beyond `argsSchema.safeParse` (already
 * run by the resolver before `resolve()` is ever called) — every primitive/condition/effect kind
 * and the 8-primitive cap are already enforced there.
 */
export const forgeTool: Tool<Args> = {
  id: 'forge',
  description:
    'Forge a new tool from the primitive vocabulary (conditional/trigger/bind/delegate/' +
    'costTransform/veil), granted to you permanently.',
  argsSchema: ArgsSchema,
  icon: '🔨',
  cost: () => 15,
  precondition: () => ({ ok: true }),
  resolve: (state, actor, args) => {
    const id = `forged.${state.tick}.${slugify(args.name)}`;
    const spec = { ...args, id };
    return [
      {
        type: 'tool.forged',
        actor,
        target: id,
        location: null,
        visibility: { kind: 'hidden' }, // overwritten by visibility() below
        payload: { agent: actor, spec },
        intervention: false,
      },
    ];
  },
  visibility: () => ({ kind: 'public' }),
};
