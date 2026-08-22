import { readFileSync } from 'node:fs';
import type { FateCard, Scenario, Tool, ToolId } from '@theogony/core';
import { FateCardSchema, ScenarioSchema } from '@theogony/core';
import { registry } from '@theogony/tools';
import { z } from 'zod';

/** Reads and Zod-validates a scenario JSON file (Spec §A5.3). Throws on schema violations. */
export function loadScenario(path: string): Scenario {
  const raw = readFileSync(path, 'utf-8');
  const json: unknown = JSON.parse(raw);
  return ScenarioSchema.parse(json);
}

/** Reads and Zod-validates a fate card deck JSON file (Task 10, `scenarios/fate-cards.json`).
 * Throws on schema violations. */
export function loadFateCards(path: string): FateCard[] {
  const raw = readFileSync(path, 'utf-8');
  const json: unknown = JSON.parse(raw);
  return z.array(FateCardSchema).parse(json);
}

/** The base tool registry (`tools/index.ts`), keyed by tool id. */
export function loadTools(): Map<ToolId, Tool> {
  return new Map(registry.map((tool) => [tool.id, tool] as const));
}
