import type { z } from 'zod';
import type { NewEvent } from './events.js';
import type { AgentId, ToolId } from './ids.js';
import type { RNG } from './rng.js';
import type { WorldState } from './state.js';
import type { VisibilitySpec } from './visibility.js';

/** Spec §A5.2, verbatim shape. Zod-first: `argsSchema` is the one source of truth. */
export interface ToolResult {
  ok: boolean;
  reason?: string;
}

export interface Tool<Args = Record<string, unknown>> {
  id: ToolId;
  description: string;
  /** One source of truth; JSON Schema derived from this for prompts (via z.toJSONSchema). */
  argsSchema: z.ZodType<Args>;
  icon: string;
  /**
   * `actor` is included (unlike the original Task 1 sketch) because at least one base tool
   * (`travel`) needs the acting agent's current location to compute its cost.
   */
  cost(state: WorldState, actor: AgentId, args: Args): number;
  precondition(state: WorldState, actor: AgentId, args: Args): ToolResult;
  resolve(state: WorldState, actor: AgentId, args: Args, rng: RNG): NewEvent[];
  visibility(state: WorldState, actor: AgentId, args: Args, events: NewEvent[]): VisibilitySpec;
}
