/**
 * Tier -> model id resolution shared by the subscription and apikey providers.
 *
 * `ModelRequest#model` carries a `Persona.modelTier` string ('default'/'standard'/'best', plus
 * the narrator's synthetic 'narrator' tier), never a real Claude model id — the scenario files
 * are written in tiers so a run can be re-pointed at different models without editing them.
 * A tier with no entry in the caller's `modelMap` falls back to `DEFAULT_MODEL` unless it is
 * already a literal model id, so an unmapped tier can never reach the API verbatim and come
 * back as `model_not_found`.
 */
export const DEFAULT_MODEL = 'claude-sonnet-5';

export const DEFAULT_MODEL_MAP: Record<string, string> = {
  default: DEFAULT_MODEL,
  cheap: 'claude-haiku-4-5-20251001',
  standard: DEFAULT_MODEL,
  best: 'claude-opus-5',
  narrator: DEFAULT_MODEL,
};

export function resolveModel(modelMap: Record<string, string>, tier: string): string {
  const mapped = modelMap[tier];
  if (mapped) {
    return mapped;
  }
  return tier.startsWith('claude-') ? tier : DEFAULT_MODEL;
}
