import { fileURLToPath } from 'node:url';
import type {
  ModelProvider,
  ModelRequest,
  ModelResponse,
  Scenario,
  SimEvent,
} from '@theogony/core';
import { createRng } from '@theogony/core';
import { describe, expect, it } from 'vitest';
import { loadScenario } from '../src/content/load.js';
import { narrateTick } from '../src/narrate/narrator.js';
import { createStubProvider } from '../src/providers/stub.js';

const TRIAD_PATH = fileURLToPath(new URL('../../../scenarios/triad.json', import.meta.url));

function ev(overrides: Partial<SimEvent>): SimEvent {
  return {
    runId: 'triad',
    branchId: 'triad-root',
    tick: 0,
    seq: 0,
    type: 'action.resolved',
    actor: 'zeus',
    target: null,
    location: null,
    visibility: { kind: 'public' },
    payload: { outcome: 'ok' },
    intervention: false,
    ...overrides,
  };
}

describe('narrateTick', () => {
  const scenario: Scenario = loadScenario(TRIAD_PATH);
  const stub = createStubProvider({ responses: {}, fallback: 'idle' }, createRng('narrator-noise'));

  it('is deterministic with the stub provider', async () => {
    const events = [
      ev({ seq: 1, type: 'tick.phase', actor: null, visibility: { kind: 'hidden' } }),
      ev({ seq: 2, type: 'agent.selected', actor: null, visibility: { kind: 'hidden' } }),
      ev({ seq: 3, type: 'action.declared', actor: 'zeus', visibility: { kind: 'hidden' } }),
      ev({ seq: 4, type: 'action.resolved', actor: 'zeus', payload: { outcome: 'ok' } }),
    ];

    const a = await narrateTick(events, stub, scenario);
    const b = await narrateTick(events, stub, scenario);
    expect(a).toEqual(b);
  });

  it('excludes housekeeping and hidden events from eventSeqs, and its prose is past-tense with no numbers or ids', async () => {
    const events = [
      ev({ seq: 1, type: 'tick.phase', actor: null, visibility: { kind: 'hidden' } }),
      ev({ seq: 2, type: 'agent.selected', actor: null, visibility: { kind: 'hidden' } }),
      ev({ seq: 3, type: 'action.declared', actor: 'zeus', visibility: { kind: 'hidden' } }),
      ev({ seq: 4, type: 'action.resolved', actor: 'zeus', payload: { outcome: 'ok' } }),
      ev({
        seq: 5,
        type: 'power.changed',
        actor: null,
        target: 'poseidon',
        visibility: { kind: 'public' },
      }),
    ];

    const narration = await narrateTick(events, stub, scenario);
    expect(narration.eventSeqs).toEqual([4, 5]);
    expect(narration.prose).not.toMatch(/\d/);
    expect(narration.prose).not.toContain('zeus');
    expect(narration.prose).toContain('Zeus');
    expect(narration.title.length).toBeGreaterThan(0);
  });

  it('produces a deterministic quiet-hour narration when every event is housekeeping/hidden', async () => {
    const events = [
      ev({ seq: 1, type: 'tick.phase', actor: null, visibility: { kind: 'hidden' } }),
    ];
    const narration = await narrateTick(events, stub, scenario);
    expect(narration.eventSeqs).toEqual([]);
    expect(narration.title).toBe('A Quiet Hour');
  });

  it('a rejecting provider does not fail the tick when the caller catches it', async () => {
    const rejecting: ModelProvider = {
      kind: 'subscription',
      complete(_req: ModelRequest): Promise<ModelResponse> {
        return Promise.reject(new Error('provider unavailable'));
      },
    };
    const events = [ev({ seq: 1, type: 'action.resolved', actor: 'zeus' })];

    let caught: unknown = null;
    await narrateTick(events, rejecting, scenario).catch((err: unknown) => {
      caught = err;
    });
    expect(caught).toBeInstanceOf(Error);
  });
});
