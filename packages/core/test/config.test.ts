import { describe, expect, it } from 'vitest';
import { PersonaSchema, ScenarioSchema } from '../src/config.js';

const persona = {
  name: 'Zeus',
  domain: 'sky',
  faction: 'olympians',
  prompt: 'You are Zeus, king of the gods.',
  tools: ['smite'],
  modelTier: 'flagship',
  icon: '⚡',
  startingPower: 100,
  startingTrust: { hera: 50 },
  startingLocation: 'olympus',
};

const minimalScenario = {
  id: 'scenario-1',
  name: 'Test Scenario',
  seed: 'abc123',
  agents: [persona],
  locations: {
    olympus: {
      name: 'Olympus',
      connections: {},
      capacity: null,
      properties: {},
      population: 0,
    },
  },
  trust: { zeus: { hera: 50 } },
  propheciesInFlight: [],
  tokenCeiling: null,
  agentsPerTick: 8,
};

describe('PersonaSchema', () => {
  it('parses a minimal valid persona', () => {
    expect(() => PersonaSchema.parse(persona)).not.toThrow();
  });

  it('rejects unknown extra keys (.strict())', () => {
    expect(() => PersonaSchema.parse({ ...persona, unknownField: 'nope' })).toThrow();
  });
});

describe('ScenarioSchema', () => {
  it('parses a minimal valid scenario', () => {
    const parsed = ScenarioSchema.parse(minimalScenario);
    expect(parsed.id).toBe('scenario-1');
    expect(parsed.maxConcurrentAgents).toBe(8);
    expect(parsed.tokenCeiling).toBeNull();
  });

  it('defaults maxConcurrentAgents to 8 when omitted', () => {
    const parsed = ScenarioSchema.parse(minimalScenario);
    expect(parsed.maxConcurrentAgents).toBe(8);
  });
});
