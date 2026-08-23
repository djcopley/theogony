import type { Belief } from '@theogony/core';
import type { WorldState } from '@theogony/core';

/* Shared belief-vs-ground-truth logic for the inspector's Assembled context tab (divergence flag
   chips) and Beliefs tab (the 4-col grid). Mirrors `@theogony/core`'s private
   `contradictsTruth`/`claimKind` helpers (packages/core/src/projections/beliefs.ts) — those
   aren't exported, and the console is meant to fold with the real projections rather than
   re-implement them, but a per-belief (not per-agent-count) divergence check has no exported
   entry point, so this is a deliberate, narrow duplication of that one function's logic. */

const CHECKABLE_KINDS = new Set(['location-of', 'alive', 'oath-status']);

/** The claim's structured kind (text before the first `:`), or null for free text. */
export function claimKind(claim: string): string | null {
  const colon = claim.indexOf(':');
  return colon === -1 ? null : claim.slice(0, colon);
}

/** The id the claim is about (between the kind and the `=`), or null if unparsable. */
function claimIdPart(claim: string, kind: string): string | null {
  const eq = claim.indexOf('=');
  if (eq === -1) return null;
  return claim.slice(kind.length + 1, eq);
}

/** The value asserted after `=`, or the whole claim for free text (no `=`/no kind). */
export function claimValue(claim: string): string {
  const eq = claim.indexOf('=');
  return eq === -1 ? claim : claim.slice(eq + 1);
}

/** The ground-truth value for a checkable claim, or null if not resolvable / not checkable. */
export function groundTruthValue(belief: Belief, truth: WorldState): string | null {
  const kind = claimKind(belief.claim);
  if (!kind || !CHECKABLE_KINDS.has(kind)) return null;
  const idPart = claimIdPart(belief.claim, kind);
  if (idPart === null) return null;
  switch (kind) {
    case 'location-of':
      return truth.agents[idPart]?.location ?? null;
    case 'alive': {
      const alive = truth.agents[idPart]?.alive;
      return alive === undefined ? null : String(alive);
    }
    case 'oath-status': {
      const oath = truth.oaths.find((o) => o.id === idPart);
      return oath?.status ?? null;
    }
    default:
      return null;
  }
}

/** True iff `belief` disagrees with `truth` — an explicitly planted falsehood, or a checkable
 * claim whose asserted value no longer matches ground truth (a stale claim). */
export function isDivergent(belief: Belief, truth: WorldState): boolean {
  if (belief.truthful === false) return true;
  const groundTruth = groundTruthValue(belief, truth);
  if (groundTruth === null) return false;
  return groundTruth !== claimValue(belief.claim);
}
