import type { SimEvent } from '@theogony/core';

/* Event-type -> verb-word mapping, shared by the log view (Task 16), the inspector's Intent &
   tools tab (Task 17) and the timeline/diff views (Task 19) — all render the same
   "actor {verb} {target}" shape and must read as the same telemetry voice. */
export const VERB_MAP: Record<string, string> = {
  'action.declared': 'declares',
  'action.resolved': 'resolves',
  'agent.moved': 'moves',
  'speech.public': 'speaks',
  'message.sent': 'sends word',
  'oath.sworn': 'swears',
  'oath.broken': 'breaks oath',
  'power.changed': 'power',
  'mortal.worship': 'worship shifts',
  'mortal.population': 'population shifts',
  'mortal.petition': 'petitions',
  'tool.forged': 'forges',
  'prophecy.spoken': 'prophecy',
  'truth.revealed': 'truth revealed',
  'agent.died': 'dies',
  'agent.adjusted': 'adjusted',
  'fate.struck': 'fate',
};

/** Pure engine housekeeping event types — excluded from density buckets (timeline), the diff
 * view's per-tick summaries, and (by default) the log view. Not simulation content: they never
 * belong in a count of "what happened this tick". */
export const HOUSEKEEPING_TYPES = new Set(['tick.phase', 'agent.selected']);

/** Same target-derivation table as the log view's `deriveTarget` (kept here, not re-exported
 * from log.tsx, since this is the shared/reusable half — see this file's header comment). */
function targetOf(ev: SimEvent): string | null {
  if (ev.target) {
    return ev.target;
  }
  const p = ev.payload as Record<string, unknown>;
  switch (ev.type) {
    case 'agent.moved':
    case 'message.sent':
      return typeof p.to === 'string' ? p.to : null;
    case 'power.changed':
      return typeof p.agent === 'string' ? p.agent : null;
    case 'mortal.worship':
    case 'mortal.population':
      return typeof p.location === 'string' ? p.location : null;
    case 'action.declared':
    case 'action.resolved':
      return typeof p.tool === 'string' ? p.tool : null;
    case 'tool.forged': {
      const spec = p.spec as { id?: string } | undefined;
      return spec?.id ?? null;
    }
    case 'fate.struck':
      return typeof p.name === 'string' ? p.name : null;
    default:
      return null;
  }
}

/** One-line "actor verb target" summary of a single event, in the console's lower-case telemetry
 * voice — used by the diff view (design-notes §2.7) to render each branch's per-tick content. */
export function summarizeEvent(ev: SimEvent): string {
  const actor = ev.actor ?? 'the fates';
  const verb = VERB_MAP[ev.type] ?? ev.type;
  const target = targetOf(ev);
  return target ? `${actor} ${verb} ${target}` : `${actor} ${verb}`;
}

/** Event types -> the operator-interference noun the design's diff explanatory sentence names
 * (design-notes §4: "The fork removed one operator whisper..."). Covers every
 * `packages/engine/src/interventions.ts` lever plus fate-card deltas (all of which fall back to
 * `fate`, matching the fixture copy). Only meaningful for `ev.intervention === true` events. */
const INTERVENTION_LEVER_NOUN: Record<string, string> = {
  'message.sent': 'whisper',
  'prophecy.spoken': 'prophecy',
  'truth.revealed': 'revelation',
  'action.declared': 'possession',
  'agent.adjusted': 'adjustment',
  'mortal.petition': 'petition',
};

/** The lever noun for one intervention event, falling back to `fate` (fate-card deltas emit a
 * mix of `power.changed`/`mortal.population`/`mortal.worship`, none of which have a single
 * dedicated noun of their own). */
export function leverNoun(ev: SimEvent): string {
  return INTERVENTION_LEVER_NOUN[ev.type] ?? 'fate';
}
