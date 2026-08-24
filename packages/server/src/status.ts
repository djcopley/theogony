import type { RunId } from '@theogony/core';
import type { RunEntry } from './runs.js';

export function statusPayload(entry: RunEntry): unknown {
  const status = entry.engine.status();
  const runId = entry.engine.runId as RunId;
  const branch = entry.engine.currentBranch();
  const total = entry.repo.totalTokens(runId);
  const perTick = entry.repo
    .listModelCalls(runId, branch, status.tick)
    .reduce((sum, m) => sum + m.inputTokens + m.outputTokens, 0);
  return { ...status, tokens: { perTick, total } };
}
