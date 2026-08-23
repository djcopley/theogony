import type { RunId } from '@theogony/core';
import type { InterveneResult } from './api';
import { api } from './api';

/* Typed client for the 7 `POST /api/runs/:id/intervene/:lever` endpoints (Task 12,
   `packages/server/src/interventions.ts`'s `InterventionSchemas`) — one interface per lever's
   exact body shape (`preview` omitted here; `preview`/`commit` below stamp it), so a lever
   component never hand-assembles a body that could drift from what the server actually
   validates. */

export interface OracleBody {
  text: string;
  audience: 'all' | string[];
}

export interface WhisperBody {
  to: string;
  appearFrom: string;
  body: string;
}

export interface RevealBody {
  eventRef: { tick: number; seq: number };
}

export interface FateBody {
  card: string;
}

export interface PossessBody {
  agent: string;
  tool: string;
  args: Record<string, unknown>;
  priority?: number;
}

export interface AdjustBody {
  agent: string;
  powerDelta?: number;
  revokeTool?: string;
  grantTool?: string;
  modelTier?: string;
}

export interface PetitionBody {
  god: string;
  text: string;
  location: string;
}

export interface LeverBodies {
  oracle: OracleBody;
  whisper: WhisperBody;
  reveal: RevealBody;
  fate: FateBody;
  possess: PossessBody;
  adjust: AdjustBody;
  petition: PetitionBody;
}

export type LeverId = keyof LeverBodies;

function call<L extends LeverId>(
  runId: RunId,
  lever: L,
  body: LeverBodies[L],
  preview: boolean,
): Promise<InterveneResult> {
  return api.intervene(runId, lever, { ...body, preview } as Record<string, unknown>);
}

/** `preview: true` round-trip — builds the events the lever WOULD produce without appending
 * them (Spec §A8). Used by `InterventionControl`'s armed state to show recipients/regions
 * before the operator commits. */
export const interventions = {
  preview<L extends LeverId>(
    runId: RunId,
    lever: L,
    body: LeverBodies[L],
  ): Promise<InterveneResult> {
    return call(runId, lever, body, true);
  },
  commit<L extends LeverId>(
    runId: RunId,
    lever: L,
    body: LeverBodies[L],
  ): Promise<InterveneResult> {
    return call(runId, lever, body, false);
  },
};

export type Interventions = typeof interventions;
