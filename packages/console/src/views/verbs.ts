/* Event-type -> verb-word mapping, shared by the log view (Task 16) and the inspector's
   Intent & tools tab (Task 17) — both render the same "actor {verb} {target}" shape and must
   read the log and the inspector as the same telemetry voice. */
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
  'tool.forged': 'forges',
  'prophecy.spoken': 'prophecy',
  'truth.revealed': 'truth revealed',
  'agent.died': 'dies',
  'fate.struck': 'fate',
};
