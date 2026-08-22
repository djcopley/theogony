import type { ForgedCondition, ForgedEffect } from './forged.js';
import type { AgentId, LocationId, ToolId } from './ids.js';

/** The read model handed to tools. Deliberately narrow. */
export interface AgentState {
  id: AgentId;
  name: string;
  domain: string;
  faction: string;
  location: LocationId;
  power: number;
  alive: boolean;
  modelTier: string;
  tools: ToolId[];
}

export interface LocationState {
  id: LocationId;
  name: string;
  /** travel cost */
  connections: Record<LocationId, number>;
  capacity: number | null;
  properties: Record<string, number | boolean | string>;
  /** mortal population, 0 for divine realms */
  population: number;
  /** worship share by god in this region */
  worship: Record<AgentId, number>;
}

export interface OathState {
  id: string;
  sworn_by: AgentId;
  sworn_to: AgentId | null;
  tick_sworn: number;
  condition: string;
  penalty: number;
  status: 'active' | 'upheld' | 'broken';
}

/**
 * Persistent forged-tool trigger (Task 13, Spec §A5.4): a `trigger` primitive registers one of
 * these via a `trigger.set` event; `runtime.checkTriggers` re-evaluates `condition` against the
 * projected `WorldState` every tick's `resolving` phase and, once true, fires `effect` (crediting
 * `owner`) and expires the trigger. `effect` is carried here (not re-derived from the originating
 * `ForgedToolSpec` at fire time) so `checkTriggers` needs only a `WorldState` — no event-log or
 * tool-map lookup — to decide and act.
 */
export interface TriggerState {
  id: string;
  owner: AgentId;
  toolId: ToolId;
  condition: ForgedCondition;
  effect: ForgedEffect;
  expiresTick: number | null;
}

export interface WorldState {
  tick: number;
  agents: Record<AgentId, AgentState>;
  locations: Record<LocationId, LocationState>;
  oaths: OathState[];
  /** persistent forged-tool triggers */
  activeTriggers: TriggerState[];
}
