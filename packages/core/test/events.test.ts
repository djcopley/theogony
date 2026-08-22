import { describe, expect, it } from 'vitest';
import { BeliefSetPayloadSchema, EventSchema, displayPhase } from '../src/events.js';

const validEvent = {
  runId: 'run-1',
  branchId: 'branch-1',
  tick: 3,
  seq: 0,
  type: 'action.declared',
  actor: 'zeus',
  target: null,
  location: 'olympus',
  visibility: { kind: 'public' },
  payload: {},
  intervention: false,
};

describe('EventSchema', () => {
  it('accepts a valid event', () => {
    const result = EventSchema.parse(validEvent);
    expect(result).toMatchObject(validEvent);
  });

  it('rejects an event missing visibility', () => {
    const { visibility, ...withoutVisibility } = validEvent;
    expect(() => EventSchema.parse(withoutVisibility)).toThrow();
  });

  it('accepts a null actor for system events', () => {
    const result = EventSchema.parse({ ...validEvent, actor: null });
    expect(result.actor).toBeNull();
  });
});

describe('BeliefSetPayloadSchema', () => {
  it('round-trips a valid belief.set payload', () => {
    const payload = {
      subject: 'zeus',
      claim: 'zeus is weak',
      confidence: 0.5,
      source: 'rumor',
      holder: 'hera',
      truthful: false,
    };
    const parsed = BeliefSetPayloadSchema.parse(payload);
    expect(parsed).toEqual(payload);
  });

  it('accepts truthful: null', () => {
    const payload = {
      subject: 'zeus',
      claim: 'zeus is weak',
      confidence: 0.5,
      source: 'rumor',
      holder: 'hera',
      truthful: null,
    };
    expect(BeliefSetPayloadSchema.parse(payload).truthful).toBeNull();
  });

  it('rejects confidence outside 0..1', () => {
    const payload = {
      subject: 'zeus',
      claim: 'zeus is weak',
      confidence: 1.5,
      source: 'rumor',
      holder: 'hera',
      truthful: null,
    };
    expect(() => BeliefSetPayloadSchema.parse(payload)).toThrow();
  });
});

describe('displayPhase', () => {
  it('maps assembling|thinking|declared to declaration', () => {
    expect(displayPhase('assembling')).toBe('declaration');
    expect(displayPhase('thinking')).toBe('declaration');
    expect(displayPhase('declared')).toBe('declaration');
  });

  it('maps resolving|resolved to resolution', () => {
    expect(displayPhase('resolving')).toBe('resolution');
    expect(displayPhase('resolved')).toBe('resolution');
  });

  it('maps mortals|narrated to consequence', () => {
    expect(displayPhase('mortals')).toBe('consequence');
    expect(displayPhase('narrated')).toBe('consequence');
  });
});
