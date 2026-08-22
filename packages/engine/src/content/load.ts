import { readFileSync } from 'node:fs';
import type { Scenario, Tool, ToolId } from '@theogony/core';
import { ScenarioSchema } from '@theogony/core';
import { registry } from '@theogony/tools';

/** Reads and Zod-validates a scenario JSON file (Spec §A5.3). Throws on schema violations. */
export function loadScenario(path: string): Scenario {
  const raw = readFileSync(path, 'utf-8');
  const json: unknown = JSON.parse(raw);
  return ScenarioSchema.parse(json);
}

/** The base tool registry (`tools/index.ts`), keyed by tool id. */
export function loadTools(): Map<ToolId, Tool> {
  return new Map(registry.map((tool) => [tool.id, tool] as const));
}
