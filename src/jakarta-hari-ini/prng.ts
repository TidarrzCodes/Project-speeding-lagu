/**
 * 100% deterministic seeded PRNG and continuous value/FBM noise utilities.
 * Identical inputs always yield identical outputs across parallel Remotion
 * worker threads and arbitrary frame seeks.
 */

const UINT32_MAX_PLUS_ONE = 4294967296;

/**
 * 32-bit integer avalanche hash (MurmurHash3 finalizer).
 * Returns an unsigned 32-bit integer in [0, 2^32 - 1].
 */
export function hashInt(n: number): number {
  let h = Math.imul(n | 0, 0x27d4eb2d);
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * Deterministic 32-bit string hash (FNV-1a followed by avalanche mixing).
 */
export function hashString(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return hashInt(h);
}

function resolveSeed(seed: number | string): number {
  return typeof seed === 'string' ? hashString(seed) : hashInt(seed);
}

/**
 * Pure Mulberry32 PRNG generator returning deterministic floats in [0, 1).
 */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / UINT32_MAX_PLUS_ONE;
  };
}

/**
 * Stateless deterministic float in [0, 1) for a (seed, index) pair.
 */
export function seededRandom(seed: number | string, index = 0): number {
  const base = resolveSeed(seed);
  const mixed = hashInt(base ^ Math.imul((index | 0) + 1, 0x9e3779b1));
  return mixed / UINT32_MAX_PLUS_ONE;
}

/**
 * Stateless deterministic float in [min, max) for a (seed, index) pair.
 */
export function seededRange(
  seed: number | string,
  min: number,
  max: number,
  index = 0,
): number {
  return min + (max - min) * seededRandom(seed, index);
}

/**
 * Stateless deterministic float in [-1, 1) for a (seed, index) pair.
 */
export function seededSigned(seed: number | string, index = 0): number {
  return seededRandom(seed, index) * 2 - 1;
}

function fadeQuintic(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lattice1D(ix: number, seedHash: number): number {
  const h = hashInt(Math.imul(ix | 0, 0x27d4eb2d) ^ seedHash);
  return (h / UINT32_MAX_PLUS_ONE) * 2 - 1;
}

function lattice3D(ix: number, iy: number, iz: number, seedHash: number): number {
  const h = hashInt(
    Math.imul(ix | 0, 374761393) ^
      Math.imul(iy | 0, 668265263) ^
      Math.imul(iz | 0, 2147483647) ^
      seedHash,
  );
  return (h / UINT32_MAX_PLUS_ONE) * 2 - 1;
}

/**
 * Smooth C2-continuous 1D value noise in [-1, 1].
 */
export function valueNoise1D(x: number, seed: number | string = 0): number {
  const seedHash = resolveSeed(seed);
  const x0 = Math.floor(x);
  const fx = x - x0;
  const u = fadeQuintic(fx);
  return lerp(lattice1D(x0, seedHash), lattice1D(x0 + 1, seedHash), u);
}

/**
 * Smooth C2-continuous 3D value noise in [-1, 1].
 */
export function valueNoise3D(
  x: number,
  y: number,
  z: number,
  seed: number | string = 0,
): number {
  const seedHash = resolveSeed(seed);
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const z0 = Math.floor(z);

  const u = fadeQuintic(x - x0);
  const v = fadeQuintic(y - y0);
  const w = fadeQuintic(z - z0);

  const c000 = lattice3D(x0, y0, z0, seedHash);
  const c100 = lattice3D(x0 + 1, y0, z0, seedHash);
  const c010 = lattice3D(x0, y0 + 1, z0, seedHash);
  const c110 = lattice3D(x0 + 1, y0 + 1, z0, seedHash);
  const c001 = lattice3D(x0, y0, z0 + 1, seedHash);
  const c101 = lattice3D(x0 + 1, y0, z0 + 1, seedHash);
  const c011 = lattice3D(x0, y0 + 1, z0 + 1, seedHash);
  const c111 = lattice3D(x0 + 1, y0 + 1, z0 + 1, seedHash);

  const x00 = lerp(c000, c100, u);
  const x10 = lerp(c010, c110, u);
  const x01 = lerp(c001, c101, u);
  const x11 = lerp(c011, c111, u);

  const y0v = lerp(x00, x10, v);
  const y1v = lerp(x01, x11, v);

  return lerp(y0v, y1v, w);
}

/**
 * Normalized 3D Fractal Brownian Motion in [-1, 1].
 * Suitable for procedural vehicle vertex crush deformation and atmospheric turbulence.
 */
export function fbm3D(
  x: number,
  y: number,
  z: number,
  octaves = 3,
  seed: number | string = 0,
  lacunarity = 2.0,
  gain = 0.5,
): number {
  const count = Math.max(1, Math.floor(octaves));
  const baseSeed = resolveSeed(seed);
  let sum = 0;
  let amplitude = 1;
  let frequency = 1;
  let normalizer = 0;

  for (let i = 0; i < count; i++) {
    sum +=
      amplitude *
      valueNoise3D(
        x * frequency,
        y * frequency,
        z * frequency,
        hashInt(baseSeed + Math.imul(i + 1, 0x45d9f3b)),
      );
    normalizer += amplitude;
    amplitude *= gain;
    frequency *= lacunarity;
  }

  return normalizer > 0 ? sum / normalizer : 0;
}
