import type { BranchId, SimEvent, TickPhase } from '@theogony/core';
import { describe, expect, it } from 'vitest';
import { phaseAtTick, tickPhaseProgress } from '../src/data/phase';

const RUN_ID = 'run_41';
const BRANCH = 'run_41-root' as BranchId;

function phaseEvent(tick: number, seq: number, phase: TickPhase): SimEvent {
  return {
    runId: RUN_ID,
    branchId: BRANCH,
    tick,
    seq,
    type: 'tick.phase',
    actor: null,
    target: null,
    location: null,
    visibility: { kind: 'public' },
    payload: { phase },
    intervention: false,
  };
}

function completedTick(tick: number): SimEvent[] {
  return (
    ['assembling', 'thinking', 'declared', 'resolving', 'resolved', 'mortals', 'narrated'] as const
  ).map((phase, i) => phaseEvent(tick, i, phase));
}

describe('phaseAtTick', () => {
  it('reads the latest phase at or before the selected tick', () => {
    const events = [...completedTick(417), phaseEvent(418, 0, 'assembling')];
    expect(phaseAtTick(events, BRANCH, 418, 418, 'thinking')).toBe('assembling');
    expect(phaseAtTick(events, BRANCH, 417, 418, 'thinking')).toBe('narrated');
  });

  it('falls back to the live phase for the live tick when it has no phase events yet', () => {
    expect(phaseAtTick([], BRANCH, 418, 418, 'thinking')).toBe('thinking');
    expect(phaseAtTick([], BRANCH, 410, 418, 'thinking')).toBeNull();
  });

  it('ignores other branches', () => {
    const events = completedTick(418).map((e) => ({ ...e, branchId: 'other' as BranchId }));
    expect(phaseAtTick(events, BRANCH, 418, 418, null)).toBeNull();
  });
});

describe('tickPhaseProgress', () => {
  it('reports a completed tick as all three phases reached and none active', () => {
    const events = completedTick(417);
    const progress = tickPhaseProgress(events, BRANCH, 417, 418, 'thinking');
    expect([...progress.reached].sort()).toEqual(['consequence', 'declaration', 'resolution']);
    expect(progress.active).toBeNull();
  });

  it('treats any tick behind the live tick as complete even with no phase events loaded', () => {
    const progress = tickPhaseProgress([], BRANCH, 410, 418, 'thinking');
    expect([...progress.reached].sort()).toEqual(['consequence', 'declaration', 'resolution']);
    expect(progress.active).toBeNull();
  });

  it('accumulates reached phases as the live tick advances through them', () => {
    const events = [phaseEvent(418, 0, 'assembling'), phaseEvent(418, 1, 'thinking')];
    const declaring = tickPhaseProgress(events, BRANCH, 418, 418, 'thinking');
    expect([...declaring.reached]).toEqual(['declaration']);
    expect(declaring.active).toBe('declaration');

    const resolving = tickPhaseProgress(
      [...events, phaseEvent(418, 2, 'declared'), phaseEvent(418, 3, 'resolving')],
      BRANCH,
      418,
      418,
      'resolving',
    );
    expect([...resolving.reached].sort()).toEqual(['declaration', 'resolution']);
    expect(resolving.active).toBe('resolution');
  });

  it('keeps resolution reached once the live tick moves on to consequence', () => {
    const events = [
      phaseEvent(418, 0, 'assembling'),
      phaseEvent(418, 1, 'thinking'),
      phaseEvent(418, 2, 'declared'),
      phaseEvent(418, 3, 'resolving'),
      phaseEvent(418, 4, 'resolved'),
      phaseEvent(418, 5, 'mortals'),
    ];
    const progress = tickPhaseProgress(events, BRANCH, 418, 418, 'mortals');
    expect([...progress.reached].sort()).toEqual(['consequence', 'declaration', 'resolution']);
    expect(progress.active).toBe('consequence');
  });

  it('uses only the selected tick’s own phase events, not an earlier tick’s', () => {
    const events = [...completedTick(417), phaseEvent(418, 0, 'assembling')];
    const progress = tickPhaseProgress(events, BRANCH, 418, 418, 'assembling');
    expect([...progress.reached]).toEqual(['declaration']);
    expect(progress.active).toBe('declaration');
  });

  it('falls back to the live phase for a live tick with no phase events yet', () => {
    const progress = tickPhaseProgress([], BRANCH, 418, 418, 'resolving');
    expect([...progress.reached].sort()).toEqual(['declaration', 'resolution']);
    expect(progress.active).toBe('resolution');
  });

  it('reports nothing reached for a live tick with no phase events and no live phase', () => {
    const progress = tickPhaseProgress([], BRANCH, 418, 418, null);
    expect([...progress.reached]).toEqual([]);
    expect(progress.active).toBeNull();
  });
});
