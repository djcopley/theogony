import { z } from 'zod';

/** Spec §A5.3 — declarative agent definition loaded from scenario config. */
export const PersonaSchema = z
  .object({
    name: z.string(),
    domain: z.string(),
    faction: z.string(),
    prompt: z.string(),
    tools: z.array(z.string()),
    modelTier: z.string(),
    icon: z.string(),
    startingPower: z.number(),
    startingTrust: z.record(z.string(), z.number()),
    startingLocation: z.string(),
  })
  .strict();

export type Persona = z.infer<typeof PersonaSchema>;

export const LocationConfigSchema = z
  .object({
    name: z.string(),
    connections: z.record(z.string(), z.number()),
    capacity: z.number().nullable(),
    properties: z.record(z.string(), z.union([z.number(), z.boolean(), z.string()])),
    population: z.number(),
    /** Console map layout (Task 18): position as a percentage of the plate, 0-100. Additive and
     * optional — engine/simulation logic never reads these; a location without them falls back
     * to a computed layout (see console `src/views/map/plate.tsx`). */
    x: z.number().min(0).max(100).optional(),
    y: z.number().min(0).max(100).optional(),
  })
  .strict();

export type LocationConfig = z.infer<typeof LocationConfigSchema>;

export const FateCardSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    description: z.string(),
    affectedLocations: z.array(z.string()),
    deltas: z
      .object({
        populationPct: z.number().optional(),
        worshipPct: z.number().optional(),
        powerDelta: z.record(z.string(), z.number()).optional(),
      })
      .strict(),
  })
  .strict();

export type FateCard = z.infer<typeof FateCardSchema>;

export const ScenarioSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    seed: z.string(),
    agents: z.array(PersonaSchema),
    locations: z.record(z.string(), LocationConfigSchema),
    trust: z.record(z.string(), z.record(z.string(), z.number())),
    propheciesInFlight: z.array(z.string()),
    /** default 8 */
    maxConcurrentAgents: z.number().default(8),
    tokenCeiling: z.number().nullable(),
    /** attention budget, Spec §A3.1 */
    agentsPerTick: z.number(),
    /** self-narrative rewrite cadence, in ticks (Task 8); default 5 */
    reflectEveryNTicks: z.number().default(5),
  })
  .strict();

export type Scenario = z.infer<typeof ScenarioSchema>;
