import type {
  AgentId,
  ModelProvider,
  ModelRequest,
  Persona,
  Scenario,
  SimEvent,
} from '@theogony/core';

/** One tick's narration (Task 12, Spec §A1 + console §B3.4's serif feed). Never stored as an
 * event — see `persistence/db.ts`'s `narrations` table doc comment. */
export interface Narration {
  title: string;
  prose: string;
  eventSeqs: number[];
}

/** Housekeeping event types the narrator never mentions: they carry no story content. */
const SILENT_TYPES = new Set(['tick.phase', 'agent.selected']);

function personaByAgentId(scenario: Scenario): Map<AgentId, Persona> {
  return new Map(scenario.agents.map((p) => [p.name.toLowerCase(), p]));
}

/** Title-cases an agent id back into its persona's display name; falls back to the raw id
 * (capitalized) for an id with no matching persona (e.g. a mortal/system actor). */
function displayName(agentId: AgentId | null, personas: Map<AgentId, Persona>): string {
  if (agentId === null) {
    return 'The world';
  }
  const persona = personas.get(agentId);
  const name = persona?.name ?? agentId;
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** Past-tense verb phrase for one event, myth-voice register: no numbers, no ids, no UI words
 * (`design/_ds/readme.md`'s "Myth voice" rules). Deliberately coarse — a template, not prose
 * generation — since this is what the deterministic stub-provider path renders verbatim, and
 * what a real provider is asked to elaborate on. */
function verbPhrase(event: SimEvent, personas: Map<AgentId, Persona>): string {
  const who = displayName(event.actor, personas);
  const [namespace, verb] = event.type.split('.', 2);
  switch (event.type) {
    case 'action.declared':
      return `${who} resolved to act`;
    case 'action.resolved': {
      const outcome = (event.payload as { outcome?: string }).outcome;
      return outcome === 'ok' ? `${who} succeeded` : `${who} failed`;
    }
    case 'agent.moved':
    case 'agent.travelled':
      return `${who} journeyed onward`;
    case 'agent.reflected':
      return `${who} turned inward in thought`;
    case 'agent.adjusted':
      return `${who} was reshaped by unseen hands`;
    case 'power.changed':
      return `${who} felt their power shift`;
    case 'belief.set':
      return 'a belief took root among mortals';
    case 'oath.sworn':
      return `${who} swore an oath`;
    case 'oath.broken':
      return `${who} broke an oath`;
    case 'message.sent':
      return 'a message passed unseen between gods';
    case 'mortal.population':
      return 'the mortal multitude changed in number';
    case 'mortal.worship':
      return 'devotion shifted among the faithful';
    case 'mortal.petition':
      return 'mortals petitioned the heavens';
    case 'fate.struck':
      return 'fate itself intervened';
    case 'prophecy.spoken':
      return 'a prophecy was spoken';
    case 'truth.revealed':
      return 'a hidden truth came to light';
    case 'tool.forged':
      return `${who} forged something new`;
    case 'agent.died':
      return `${who} perished`;
    default:
      return verb ? `${who} ${verb.replace(/-/g, ' ')}` : `something stirred (${namespace})`;
  }
}

function templateNarrate(events: SimEvent[], scenario: Scenario): Narration {
  const personas = personaByAgentId(scenario);
  const phrases = events.map((e) => verbPhrase(e, personas));
  const prose = `${phrases.map((p) => `${p[0]?.toUpperCase()}${p.slice(1)}.`).join(' ')}`;

  const actors = [...new Set(events.map((e) => e.actor).filter((a): a is AgentId => a !== null))];
  const title =
    actors.length === 0
      ? 'A Quiet Hour'
      : actors.length === 1
        ? `The Deeds of ${displayName(actors[0] ?? null, personas)}`
        : `${displayName(actors[0] ?? null, personas)} and ${displayName(actors[1] ?? null, personas)}`;

  return { title, prose, eventSeqs: events.map((e) => e.seq) };
}

function buildNarrationRequest(events: SimEvent[], scenario: Scenario): ModelRequest {
  const personas = personaByAgentId(scenario);
  const lines = events.map((e) => `- ${verbPhrase(e, personas)}`).join('\n');
  return {
    system:
      'You are the narrator of a myth. Write in past tense, plain declarative sentences, ' +
      'mythic register. Never include numbers, ids, or UI words. Respond with exactly two ' +
      'lines: a short title, then a blank line, then one short paragraph of prose.',
    messages: [{ role: 'user', content: `Events of this hour:\n${lines}` }],
    model: 'narrator',
    maxTokens: 400,
    toolDefs: [],
  };
}

function parseNarrationResponse(text: string, eventSeqs: number[]): Narration {
  const trimmed = text.trim();
  const [firstLine, ...rest] = trimmed.split('\n');
  const title = (firstLine ?? '').trim() || 'An Unwritten Hour';
  const prose = rest.join('\n').trim() || trimmed;
  return { title, prose, eventSeqs };
}

/**
 * Narrates one tick's visible events (Task 12, Spec §A1): async, meant to be fired off the
 * critical path (see this module's doc comment / task brief — the caller awaits it separately
 * from tick completion and must swallow/log a rejection, never let it fail the tick).
 *
 * Housekeeping events (`tick.phase`, `agent.selected`) and ground-truth-only (`hidden`
 * visibility) events carry no story content and are excluded from both the prose and
 * `eventSeqs`. An empty result after filtering still returns a (deterministic) narration rather
 * than throwing, so a quiet tick still produces a feed entry.
 *
 * With a `stub` provider, prose is a deterministic template join of event verbs — no model call
 * is made, so this path never rejects and needs no live provider. With any other provider, this
 * calls `provider.complete` with a myth-voice prompt; a rejection propagates to the caller
 * (which is responsible for catching it — see the doc comment above).
 */
export async function narrateTick(
  events: SimEvent[],
  provider: ModelProvider,
  scenario: Scenario,
): Promise<Narration> {
  const visible = events.filter((e) => !SILENT_TYPES.has(e.type) && e.visibility.kind !== 'hidden');

  if (visible.length === 0) {
    return { title: 'A Quiet Hour', prose: 'Nothing stirred.', eventSeqs: [] };
  }

  if (provider.kind === 'stub') {
    return templateNarrate(visible, scenario);
  }

  const req = buildNarrationRequest(visible, scenario);
  const resp = await provider.complete(req);
  return parseNarrationResponse(
    resp.text,
    visible.map((e) => e.seq),
  );
}
