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

/** Persistent forged-tool trigger. */
export interface TriggerState {
  id: string;
  owner: AgentId;
  toolId: ToolId;
  condition: unknown;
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
