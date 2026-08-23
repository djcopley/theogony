import type { LeverId } from '../../data/interventions';
import type { LeverTone } from '../../ds';

/* Declarative per-lever metadata (design-notes §2.6/§4/§7, Spec §B3.7): glyph, group, tone, and
   label/consequence copy builders. Kept pure (no store/api access) so every string here is unit-
   testable in isolation — the components in this directory own the arm/preview/commit state
   machine and just call these with the operator's current form values. Every consequence string
   is one present-tense sentence describing what the world does next (design's voice rule); every
   label string mirrors the design's "Verb noun to/on target" pattern, adapted to real args, with
   a generic fallback while the form is still empty. */

export type AdjustMode = 'power' | 'revokeTool' | 'grantTool' | 'modelTier';

export type LeverGroupId = 'speech' | 'truth' | 'agent';

export interface LeverGroup {
  id: LeverGroupId;
  title: string;
  note: string;
  levers: LeverId[];
}

export const LEVER_GROUPS: LeverGroup[] = [
  {
    id: 'speech',
    title: 'speech',
    note: 'the world hears something it would not otherwise have heard',
    levers: ['oracle', 'whisper', 'petition'],
  },
  {
    id: 'truth',
    title: 'truth',
    note: 'what is private becomes public',
    levers: ['reveal'],
  },
  {
    id: 'agent',
    title: 'the agent itself',
    note: "the levers that are visibly not the world's doing",
    levers: ['fate', 'possess', 'adjust'],
  },
];

export interface LeverMeta {
  glyph: string;
  tone: LeverTone;
}

export const LEVER_META: Record<LeverId, LeverMeta> = {
  oracle: { glyph: 'third-eye', tone: 'caution' },
  whisper: { glyph: 'caduceus', tone: 'caution' },
  petition: { glyph: 'wheat', tone: 'caution' },
  reveal: { glyph: 'scroll-unfurled', tone: 'violating' },
  fate: { glyph: 'wheat', tone: 'violating' },
  possess: { glyph: 'eye-target', tone: 'violating' },
  adjust: { glyph: 'minus', tone: 'neutral' },
};

/** Glyph for the adjust lever's *current* mode — `minus` for a revoke/negative-power reading,
 * `plus` for a grant/raise reading, matching design-notes §7's split nerf(minus)/raise(plus)
 * glyphs even though the two are folded into one control (Task 20 ruling). */
export function adjustGlyph(mode: AdjustMode, powerDelta: number | null): string {
  if (mode === 'revokeTool') {
    return 'minus';
  }
  if (mode === 'grantTool' || mode === 'modelTier') {
    return 'plus';
  }
  return powerDelta != null && powerDelta < 0 ? 'minus' : 'plus';
}

export function oracleLabel(audienceNames: 'all' | string[]): string {
  if (audienceNames === 'all') {
    return 'Send prophecy to all agents';
  }
  if (audienceNames.length === 0) {
    return 'Send prophecy';
  }
  return `Send prophecy to ${audienceNames.join(', ')}`;
}

export function oracleConsequence(recipientCount: number): string {
  const n = recipientCount;
  return `${n} agent${n === 1 ? '' : 's'} receive the prophecy as an oracle reading this tick. None can tell it came from outside the world.`;
}

/** "Whisper to {name}" once a recipient is chosen (design-notes §4's inspector-panel copy);
 * "... as {sender}" appended once a sender is also chosen (the main levers panel's fuller
 * "Whisper to Poseidon as Zeus" pattern) — the inspector rail locks the recipient but leaves the
 * sender open, so its label reads the short form until the operator picks one. */
export function whisperLabel(toName: string | null, appearFromName: string | null): string {
  if (!toName) {
    return 'Whisper to an agent';
  }
  return appearFromName ? `Whisper to ${toName} as ${appearFromName}` : `Whisper to ${toName}`;
}

/** Design-notes §4 carries two consequence strings for this one lever, depending on how much
 * the operator has chosen: the inspector-panel copy (recipient known, sender not yet) and the
 * main panel's fuller "divergence" copy once both recipient and sender are set. */
export function whisperConsequence(toName: string | null, appearFromName: string | null): string {
  const name = toName ?? 'The recipient';
  if (!appearFromName) {
    return `${name} receives one message this tick from a sender of your choosing. The message is marked operator-injected in the inspector, and nowhere else.`;
  }
  return `${name} reads a message attributed to a god who never sent it. Its divergence count rises the moment they act on it.`;
}

export function petitionLabel(godName: string | null): string {
  return godName ? `Write a mortal petition to ${godName}` : 'Write a mortal petition';
}

export function petitionConsequence(): string {
  return "One prayer enters the world from below. Whether it is answered is the agent's decision, not yours.";
}

export function revealLabel(eventId: string | null): string {
  return eventId ? `Reveal ${eventId} to the public log` : 'Reveal an event to the public log';
}

export function revealConsequence(actorName: string | null): string {
  const who = actorName ? `${actorName}'s` : 'The';
  return `Every agent learns ${who} hidden message is now public. Any divergence built on it resolves the moment they read the log.`;
}

export function fateLabel(cardName: string | null): string {
  return cardName ? `Strike ${cardName}` : 'Strike with a fate card';
}

export function fateConsequence(cardName: string | null, locationNames: string[]): string {
  const name = cardName ?? 'The card';
  const where = locationNames.length > 0 ? locationNames.join(', ') : 'the affected regions';
  return `${name} lands on ${where} this tick. Population and worship there answer immediately. Irreversible.`;
}

export function possessLabel(agentName: string | null): string {
  return agentName ? `Take possession of ${agentName}` : 'Take possession of an agent';
}

/** Design-notes §4 carries two variants of this sentence: the main levers-panel item ("Take
 * possession of Hermes") omits the trailing "Irreversible."; the inspector-panel lever ("Take
 * possession of {name}") keeps it. `irreversible` defaults false (the main-panel reading) so
 * callers must opt in explicitly for the inspector rail. */
export function possessConsequence(
  agentName: string | null,
  opts: { irreversible?: boolean } = {},
): string {
  const name = agentName ?? 'The agent';
  const base = `The console becomes ${name}'s action composer for one tick. Every other agent still reads the action as ${name}'s own.`;
  return opts.irreversible ? `${base} Irreversible.` : base;
}

export interface AdjustLabelArgs {
  mode: AdjustMode;
  agentName: string | null;
  powerDelta: number | null;
  revokeTool: string | null;
  grantTool: string | null;
  modelTier: string | null;
}

export function adjustLabel(a: AdjustLabelArgs): string {
  const agent = a.agentName ?? 'an agent';
  switch (a.mode) {
    case 'revokeTool':
      return a.revokeTool ? `Revoke ${a.revokeTool} from ${agent}` : `Revoke a tool from ${agent}`;
    case 'grantTool':
      return a.grantTool ? `Grant ${a.grantTool} to ${agent}` : `Grant a tool to ${agent}`;
    case 'modelTier':
      return a.modelTier ? `Raise ${agent} to ${a.modelTier}` : `Raise ${agent}'s model tier`;
    default:
      return a.powerDelta != null
        ? `Adjust ${agent}'s power by ${a.powerDelta}`
        : `Adjust ${agent}'s power`;
  }
}

export function adjustConsequence(a: AdjustLabelArgs): string {
  const agent = a.agentName ?? 'The agent';
  switch (a.mode) {
    case 'revokeTool':
      return `${agent} can no longer use ${a.revokeTool ?? 'the tool'}. Existing consequences of its use stay in the world.`;
    case 'grantTool':
      return `${agent} gains access to ${a.grantTool ?? 'the tool'} from the next tick.`;
    case 'modelTier':
      return `${agent} reasons with a ${a.modelTier ?? 'different'} budget from the next tick. Past decisions are not re-run.`;
    default:
      return `${agent}'s power shifts by ${a.powerDelta ?? 0} this tick.`;
  }
}
