import type {
  AgentId,
  Belief,
  BranchId,
  DivergenceProjection,
  RunId,
  Scenario,
  SimEvent,
  TrustFoldState,
  TrustMatrix,
  WorldState,
  WorshipProjection,
} from '@theogony/core';
import {
  foldTrust,
  foldWorld,
  initTrustFold,
  projectBeliefs,
  projectDivergence,
  projectTrust,
  projectWorld,
  projectWorship,
  worshipFromWorld,
} from '@theogony/core';
import type { Repository } from '../persistence/index.js';

/**
 * A backfillable projection (Spec §A4.2: "New projections must be backfillable over existing
 * runs"). `project` is the normative pure fold every projection must support — from-scratch,
 * scenario + full event list in, projected value out.
 *
 * `init`/`fold`/`toResult` are an OPTIONAL resumable-fold seam `projectAt` uses to accelerate
 * reads from a snapshot instead of always folding from scratch: `init(scenario)` is the fold's
 * starting state, `fold(state, event)` advances it by one event, `toResult(state)` (identity if
 * omitted) extracts the public `T` from the internal state. The internal state's real type is
 * erased to `unknown` here since `PROJECTIONS` is a heterogeneous array of different
 * projections' defs — every concrete def below narrows it back internally.
 *
 * A projection that omits `init`/`fold` (`beliefs`, `divergence` — see their doc comments for
 * why) is simply never snapshot-accelerated: `projectAt` always falls back to `project` for it,
 * which is correct, just not accelerated.
 */
export interface ProjectionDef<T> {
  name: string;
  project(scenario: Scenario, events: SimEvent[]): T;
  init?(scenario: Scenario): unknown;
  fold?(state: unknown, event: SimEvent): unknown;
  toResult?(state: unknown): T;
}

export const worldProjection: ProjectionDef<WorldState> = {
  name: 'world',
  project: projectWorld,
  init: (scenario) => projectWorld(scenario, []),
  fold: (state, ev) => foldWorld(state as WorldState, ev),
  toResult: (state) => state as WorldState,
};

export const beliefsProjection: ProjectionDef<Record<AgentId, Belief[]>> = {
  name: 'beliefs',
  // `projectBeliefs` doesn't need `scenario` (Spec: belief-seeding only needs relative
  // presence — see its own doc comment), but every `ProjectionDef.project` has the same
  // (scenario, events) shape so the registry can treat all five projections uniformly.
  project: (_scenario, events) => projectBeliefs(events),
};

export const trustProjection: ProjectionDef<TrustMatrix> = {
  name: 'trust',
  project: projectTrust,
  init: (scenario) => initTrustFold(scenario),
  fold: (state, ev) => foldTrust(state as TrustFoldState, ev),
  toResult: (state) => (state as TrustFoldState).matrix,
};

export const worshipProjection: ProjectionDef<WorshipProjection> = {
  name: 'worship',
  project: projectWorship,
  // Worship is entirely derived from `WorldState.locations[*].worship` (see `worshipFromWorld`),
  // so it rides `world`'s own resumable fold rather than maintaining a separate one.
  init: (scenario) => projectWorld(scenario, []),
  fold: (state, ev) => foldWorld(state as WorldState, ev),
  toResult: (state) => worshipFromWorld(state as WorldState),
};

export const divergenceProjection: ProjectionDef<DivergenceProjection> = {
  name: 'divergence',
  // No `init`/`fold`: see `projectDivergence`'s doc comment (core/projections/divergence.ts) for
  // why divergence can't be soundly resumed from a partial-window snapshot.
  project: projectDivergence,
};

export const PROJECTIONS: ProjectionDef<unknown>[] = [
  worldProjection,
  beliefsProjection,
  trustProjection,
  worshipProjection,
  divergenceProjection,
];

/**
 * Folds `def`'s resumable state from scratch through every event in `events` (sorted by
 * `(tick, seq)`), stopping short of `toResult` — i.e. the raw internal state, in exactly the
 * shape `def.fold` expects to resume from. This is what the tick machine's snapshot writer
 * (`writeSnapshotsIfDue`, `tick/machine.ts`) persists via `repo.saveSnapshot`: it MUST be this
 * raw fold state, not `def.project`'s public result — `projectAt`'s resumed fold calls
 * `def.fold(snapshot.data, event)` directly on whatever was saved, so saving the wrong shape
 * (e.g. trust's public `TrustMatrix` instead of its `TrustFoldState`) would silently corrupt the
 * very next resumed read. Throws if `def` has no resumable fold (`init`/`fold` both required).
 */
export function foldState<T>(
  def: ProjectionDef<T>,
  scenario: Scenario,
  events: SimEvent[],
): unknown {
  if (!def.init || !def.fold) {
    throw new Error(`projection '${def.name}' has no resumable fold (no init/fold)`);
  }
  const sorted = [...events].sort((a, b) => a.tick - b.tick || a.seq - b.seq);
  let state = def.init(scenario);
  for (const ev of sorted) {
    state = def.fold(state, ev);
  }
  return state;
}

/**
 * Reads projection `def` at `tick` on `branch` (Spec §A4.2). When `def` carries a resumable fold
 * (`init`/`fold`), uses the latest snapshot at or before `tick` for `def.name` (if one exists)
 * and folds forward only the events after the snapshot's tick — otherwise (or when `def` has no
 * resumable fold) falls back to a from-scratch `def.project` over the full branch log up to
 * `tick`. Both paths MUST agree exactly (see `projections.test.ts`'s property test) — that
 * equivalence, not raw speed, is what makes snapshot acceleration safe to use at all.
 */
export function projectAt<T>(
  repo: Repository,
  scenario: Scenario,
  runId: RunId,
  branch: BranchId,
  tick: number,
  def: ProjectionDef<T>,
): T {
  if (def.init && def.fold) {
    const snapshot = repo.getSnapshot(runId, branch, def.name, tick);
    const startTick = snapshot ? snapshot.tick : -1;
    let state: unknown = snapshot ? snapshot.data : def.init(scenario);

    const tail = repo.readBranch(runId, branch, tick).filter((ev) => ev.tick > startTick);
    for (const ev of tail) {
      state = def.fold(state, ev);
    }
    return def.toResult ? def.toResult(state) : (state as T);
  }

  return def.project(scenario, repo.readBranch(runId, branch, tick));
}
