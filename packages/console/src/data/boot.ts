import type { BranchId, RunId } from '@theogony/core';
import { api } from './api';
import { useStore } from './store';

/* Boot/adopt-run orchestration shared by app.tsx (adopt the latest run on load) and
   views/empty.tsx (adopt the run just created by "Begin run at t0"). Keeps simple per the
   brief: the console loads the full event log for the active branch on adopt/branch-switch
   rather than snapshot-accelerated partial reads (that can come later). */

export async function adoptRun(runId: RunId, branch?: BranchId): Promise<void> {
  const [status, branches, scenario] = await Promise.all([
    api.status(runId),
    api.branches(runId),
    api.scenario(runId),
  ]);
  const activeBranch = branch ?? branches[0]?.id ?? `${runId}-root`;
  const events = await api.events(runId, { branch: activeBranch });
  useStore.getState().adoptRun({ runId, branch: activeBranch, scenario, status, events, branches });
}

/** Fetches a branch's full event log and merges it into the store — used on branch switch when
 * the operator selects a branch whose events haven't been loaded yet. */
export async function loadBranchEvents(runId: RunId, branch: BranchId): Promise<void> {
  const events = await api.events(runId, { branch });
  useStore.getState().setBranchEvents(branch, events);
}
