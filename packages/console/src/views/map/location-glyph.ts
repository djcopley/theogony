import { SYSTEM_GLYPHS } from '../../ds';

/* Location id -> map glyph, per design-notes §5/§7 (`LOC_GLYPH`) — the 7 canonical design
   locations, so Task 21's olympus scenario renders unchanged. Any other location id (e.g. the
   triad scenario's own three) falls back to `SYSTEM_GLYPHS.temple`, matching the brief's
   fallback rule. */
export const LOC_GLYPH: Record<string, string> = {
  olympus: SYSTEM_GLYPHS.peak as string,
  parthenon: SYSTEM_GLYPHS.temple as string,
  delphi: SYSTEM_GLYPHS.gate as string,
  aegean: SYSTEM_GLYPHS.island as string,
  thebes: SYSTEM_GLYPHS.village as string,
  eleusis: 'wheat',
  tartarus: SYSTEM_GLYPHS.citadel as string,
};

export function locationGlyph(locationId: string): string {
  return LOC_GLYPH[locationId] ?? (SYSTEM_GLYPHS.temple as string);
}
