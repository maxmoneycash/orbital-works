import { createNoise2D, type NoiseFunction2D } from 'simplex-noise';

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic hash of an integer cell → [0, 1). */
export function hash3(i: number, j: number, k: number): number {
  let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(k, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export function makeNoise(seed: number): NoiseFunction2D {
  return createNoise2D(mulberry32(seed));
}

export function fbm(noise: NoiseFunction2D, x: number, y: number, octaves: number, lacunarity = 2, gain = 0.5) {
  let amp = 1;
  let freq = 1;
  let sum = 0;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * noise(x * freq + o * 17.3, y * freq - o * 9.1);
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  return sum / norm;
}

/** Squared noise value over which a ridge crest is rounded. */
export const RIDGE_ROUNDING = 0.05;

/** Ridges along the zero lines of the noise. Their crests are rounded: a sharp fold reads as a drawn line at low Sun. */
export function ridged(noise: NoiseFunction2D, x: number, y: number, octaves: number) {
  let amp = 1;
  let freq = 1;
  let sum = 0;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    const v = noise(x * freq + 31.7 * o, y * freq + 11.3 * o);
    const n = 1 - Math.sqrt(v * v + RIDGE_ROUNDING);
    sum += amp * n * n;
    norm += amp;
    amp *= 0.5;
    freq *= 2.1;
  }
  return sum / norm;
}

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
const wrap = (i: number, period: number) => ((i % period) + period) % period;

/** Unit gradients in 1024 directions. Model textures sample the noise millions of times while loading. */
const DIRECTIONS = 1024;
const GRAD_X = Float32Array.from({ length: DIRECTIONS }, (_, i) => Math.cos((i / DIRECTIONS) * Math.PI * 2));
const GRAD_Y = Float32Array.from({ length: DIRECTIONS }, (_, i) => Math.sin((i / DIRECTIONS) * Math.PI * 2));

/**
 * Gradient noise that repeats exactly every `period` lattice cells in both axes, so a texture
 * built from it tiles without the directional smearing a torus projection introduces.
 */
export function periodicNoise(x: number, y: number, period: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const x0 = wrap(xi, period);
  const y0 = wrap(yi, period);
  const x1 = x0 + 1 >= period ? x0 + 1 - period : x0 + 1;
  const y1 = y0 + 1 >= period ? y0 + 1 - period : y0 + 1;
  const a = (hash3(x0, y0, seed) * DIRECTIONS) | 0;
  const b = (hash3(x1, y0, seed) * DIRECTIONS) | 0;
  const c = (hash3(x0, y1, seed) * DIRECTIONS) | 0;
  const d = (hash3(x1, y1, seed) * DIRECTIONS) | 0;
  const u = fade(xf);
  const top = (GRAD_X[a] * xf + GRAD_Y[a] * yf) * (1 - u) + (GRAD_X[b] * (xf - 1) + GRAD_Y[b] * yf) * u;
  const bottom = (GRAD_X[c] * xf + GRAD_Y[c] * (yf - 1)) * (1 - u) + (GRAD_X[d] * (xf - 1) + GRAD_Y[d] * (yf - 1)) * u;
  return (top + (bottom - top) * fade(yf)) * 1.41;
}

/** Fractal sum of `periodicNoise`; x and y are in lattice cells of the base octave. */
export function periodicFbm(x: number, y: number, period: number, octaves: number, seed: number): number {
  let amp = 1;
  let freq = 1;
  let sum = 0;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * periodicNoise(x * freq, y * freq, period * freq, seed + o * 31);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

export const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
