/**
 * Deterministic PRNG: sfc32 seeded via a cyrb128 string hash. No dependencies.
 *
 * `fork(label)` derives a brand-new sfc32 stream from `cyrb128(seed, label)` —
 * it does not consume from (or depend on the current position of) the parent
 * stream, so the result is stable for a given (seed, label) pair regardless
 * of when `fork` is called or in what order relative to other forks.
 */
export interface RNG {
  /** Next float in [0, 1). */
  next(): number;
  /** Next integer in [0, maxExclusive). */
  int(maxExclusive: number): number;
  /** Random element of `items`. Throws on an empty array. */
  pick<T>(items: readonly T[]): T;
  /** Independent stream, stable for a given (seed, label). */
  fork(label: string): RNG;
}

/**
 * cyrb128: 128-bit string hash producing four 32-bit seed words for sfc32.
 * https://github.com/bryc/code/blob/master/jshash/PRNGs.md
 */
function cyrb128(str: string): [number, number, number, number] {
  let h1 = 1779033703;
  let h2 = 3144134277;
  let h3 = 1013904242;
  let h4 = 2773480762;
  for (let i = 0; i < str.length; i++) {
    const k = str.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4;
  h2 ^= h1;
  h3 ^= h1;
  h4 ^= h1;
  return [h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0];
}

/** sfc32: small, fast, 128-bit-state counter PRNG. */
function sfc32(a: number, b: number, c: number, d: number): () => number {
  let x = a >>> 0;
  let y = b >>> 0;
  let z = c >>> 0;
  let w = d >>> 0;
  return function sfc32Next(): number {
    let t = (x + y) | 0;
    x = y ^ (y >>> 9);
    y = (z + (z << 3)) | 0;
    z = (z << 21) | (z >>> 11);
    w = (w + 1) | 0;
    t = (t + w) | 0;
    z = (z + t) | 0;
    return (t >>> 0) / 4294967296;
  };
}

function makeRng(seed: string): RNG {
  const [a, b, c, d] = cyrb128(seed);
  const next = sfc32(a, b, c, d);

  return {
    next(): number {
      return next();
    },
    int(maxExclusive: number): number {
      return Math.floor(next() * maxExclusive);
    },
    pick<T>(items: readonly T[]): T {
      if (items.length === 0) {
        throw new Error('RNG.pick: cannot pick from an empty array');
      }
      const index = Math.floor(next() * items.length);
      // Clamp against floating point rounding landing exactly on items.length.
      const clamped = Math.min(index, items.length - 1);
      // Safe: clamped is in [0, items.length - 1] and items.length > 0 here.
      return items[clamped] as T;
    },
    fork(label: string): RNG {
      return makeRng(`${seed}::fork::${label}`);
    },
  };
}

export function createRng(seed: string): RNG {
  return makeRng(seed);
}
