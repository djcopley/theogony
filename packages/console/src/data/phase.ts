import type { BranchId, SimEvent, TickPhase } from '@theogony/core';
import { TICK_PHASES, displayPhase } from '@theogony/core';

export type DisplayPhase = ReturnType<typeof displayPhase>;

const ALL_DISPLAY_PHASES: DisplayPhase[] = ['declaration', 'resolution', 'consequence'];

/** The `TickPhase` of whichever tick is selected, derived from the most recent `tick.phase`
 * event at or before it (falls back to the live `phase` for the live tick, since a fresh run's
 * first tick may not have emitted its own `tick.phase` event yet by the time this reads it). */
export function phaseAtTick(
  events: SimEvent[],
  branch: BranchId | null,
  tick: number,
  liveTick: number,
  livePhase: TickPhase | null,
): TickPhase | null {
  let latest: { tick: number; seq: number; phase: TickPhase } | null = null;
  for (const ev of events) {
    if (ev.branchId !== branch || ev.type !== 'tick.phase' || ev.tick > tick) {
      continue;
    }
    const phase = (ev.payload as { phase?: TickPhase }).phase;
    if (!phase) {
      continue;
    }
    if (!latest || ev.tick > latest.tick || (ev.tick === latest.tick && ev.seq > latest.seq)) {
      latest = { tick: ev.tick, seq: ev.seq, phase };
    }
  }
  if (latest) {
    return latest.phase;
  }
  return tick === liveTick ? livePhase : null;
}

export interface TickPhaseProgress {
  reached: Set<DisplayPhase>;
  active: DisplayPhase | null;
}

function complete(): TickPhaseProgress {
  return { reached: new Set(ALL_DISPLAY_PHASES), active: null };
}

function upTo(furthest: TickPhase): Set<DisplayPhase> {
  const reached = new Set<DisplayPhase>();
  for (const phase of TICK_PHASES.slice(0, TICK_PHASES.indexOf(furthest) + 1)) {
    reached.add(displayPhase(phase));
  }
  return reached;
}

export function tickPhaseProgress(
  events: SimEvent[],
  branch: BranchId | null,
  tick: number,
  liveTick: number,
  livePhase: TickPhase | null,
): TickPhaseProgress {
  if (tick < liveTick) {
    return complete();
  }

  let furthestIdx = -1;
  for (const ev of events) {
    if (ev.branchId !== branch || ev.type !== 'tick.phase' || ev.tick !== tick) {
      continue;
    }
    const phase = (ev.payload as { phase?: TickPhase }).phase;
    if (!phase) {
      continue;
    }
    furthestIdx = Math.max(furthestIdx, TICK_PHASES.indexOf(phase));
  }

  if (furthestIdx < 0) {
    if (tick === liveTick && livePhase) {
      furthestIdx = TICK_PHASES.indexOf(livePhase);
    } else {
      return { reached: new Set(), active: null };
    }
  }

  const furthest = TICK_PHASES[furthestIdx] as TickPhase;
  return { reached: upTo(furthest), active: displayPhase(furthest) };
}
