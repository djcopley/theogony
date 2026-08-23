/* Mortal density blobs — pure decoration, per design-notes §2.1/§6: one radial-gradient blob
   per populated location, radius `60 + (pop/41200)*90` px, opacity/intensity scaled 10-26% by
   the location's share of total population. `pointer-events: none` throughout — this layer
   never intercepts a click, per the design's overlay stacking rule. */

export interface DensityPlace {
  id: string;
  x: number;
  y: number;
  population: number;
}

/** `radius(pop)` per design-notes §6's `mortalBlobs()` formula. */
export function densityBlobRadius(population: number): number {
  return 60 + (population / 41200) * 90;
}

/** Intensity (as a percentage of `--n-7` in the `color-mix`) scaled 10-26% by `share` (0-1). */
export function densityBlobIntensity(share: number): number {
  const clamped = Math.max(0, Math.min(1, share));
  return 10 + clamped * 16;
}

export interface MortalDensityProps {
  places: DensityPlace[];
  show?: boolean;
}

export function MortalDensity({ places, show = true }: MortalDensityProps) {
  if (!show) {
    return null;
  }
  const totalPop = places.reduce((sum, p) => sum + p.population, 0) || 1;

  return (
    <div
      data-testid="mortal-density-layer"
      style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}
    >
      {places
        .filter((p) => p.population > 0)
        .map((p) => {
          const radius = densityBlobRadius(p.population);
          const intensity = densityBlobIntensity(p.population / totalPop);
          return (
            <div
              key={p.id}
              data-testid={`density-blob-${p.id}`}
              style={{
                position: 'absolute',
                left: `${p.x}%`,
                top: `${p.y}%`,
                width: radius * 2,
                height: radius * 2,
                transform: 'translate(-50%, -50%)',
                borderRadius: '50%',
                pointerEvents: 'none',
                background: `radial-gradient(circle, color-mix(in oklab, var(--n-7) ${intensity}%, transparent) 0%, transparent 70%)`,
              }}
            />
          );
        })}
    </div>
  );
}
