/**
 * Deep-space ephemerides baked from JPL Horizons by
 * scripts/roman/fetch_ephem.py: geocentric positions in the ICRF equatorial
 * frame, in km, sampled at a fixed step per body.
 *
 * Roman's path comes in two parts: the way out in half-hour steps to 19 Oct
 * 2026, then six-hour steps (`later`) through its arrival at L2 on 11 Dec 2026
 * and its orbit there, to the end of 2027. Outside that `positionAt` returns
 * null rather than inventing a track.
 */
import * as THREE from 'three';

export type BodyName = 'roman' | 'jwst' | 'euclid' | 'moon' | 'sun';

interface Series { horizons: string; t0: number; step: number; n: number; xyz: number[]; /** What follows it, in longer steps. */ later?: Series; /** Where JPL's files leave a hole and the path is a curve drawn from either side of it, Unix ms. */ holes?: [number, number][] }
export interface DeepSpace {
  source: string;
  frame: string;
  fetched: string;
  bodies: Record<BodyName, Series>;
}

let pending: Promise<DeepSpace> | null = null;

/** Load once, on first use. */
export function loadDeepSpace(): Promise<DeepSpace> {
  pending ??= fetch('/data/deep-space.json?v=20261225b', { signal: globalThis.AbortSignal?.timeout?.(12_000) }).then(async (r) => {
    if (!r.ok) throw new Error(`deep-space.json: ${r.status}`);
    const data: DeepSpace = await r.json();
    // Never cache an incomplete response. The next frame needs each track.
    for (const id of ['roman', 'jwst', 'euclid', 'moon', 'sun'] as const) {
      let series: Series | undefined = data?.bodies?.[id];
      if (!series) throw new Error(`Missing ${id} trajectory`);
      for (; series; series = series.later) {
        if (!(series.step > 0 && series.n >= 2 && series.xyz?.length === series.n * 3 && Number.isFinite(series.t0))) {
          throw new Error(`Incomplete ${id} trajectory`);
        }
      }
    }
    return data;
  });
  // A failed load may be tried again.
  pending.catch(() => { pending = null; });
  return pending;
}

export function span(ds: DeepSpace, body: BodyName): [number, number] {
  const s = ds.bodies[body], e = s.later ?? s;
  return [s.t0, e.t0 + (e.n - 1) * e.step * 1000];
}

/** The first hole in JPL's files for a body that begins after `t`, Unix ms. */
export function nextHole(ds: DeepSpace, body: BodyName, t: number): [number, number] | null {
  for (let s: Series | undefined = ds.bodies[body]; s; s = s.later) { const h = s.holes?.find(([a]) => a > t); if (h) return h; }
  return null;
}
/** Whether a body's place at `t` is drawn across a hole in JPL's files. */
export function bridged(ds: DeepSpace, body: BodyName, t: number): boolean {
  for (let s: Series | undefined = ds.bodies[body]; s; s = s.later) if (s.holes?.some(([a, b]) => t > a && t < b)) return true;
  return false;
}

/** The same with Roman's path only as far as its first part goes: what the mission in the game flies on from. */
export function wayOut(ds: DeepSpace): DeepSpace { return { ...ds, bodies: { ...ds.bodies, roman: { ...ds.bodies.roman, later: undefined } } }; }
/** When Roman settled into its orbit round L2: NASA's burn of 11 December 2026. */
export const AT_L2 = Date.UTC(2026, 11, 11, 14);

/**
 * Position at `t` (Unix ms), km, by Catmull-Rom through the samples; null
 * outside the published span.
 */
export function positionAt(ds: DeepSpace, body: BodyName, t: number, out = new THREE.Vector3()): THREE.Vector3 | null {
  let s = ds.bodies[body];
  if (s.later && t >= s.later.t0) s = s.later;
  const x = (t - s.t0) / (s.step * 1000);
  if (!(x >= 0 && x <= s.n - 1)) return null;
  const i = Math.min(s.n - 2, Math.floor(x)), u = x - i;
  const at = (k: number, c: number) => s.xyz[Math.max(0, Math.min(s.n - 1, k)) * 3 + c];
  const cr = (c: number) => {
    const p0 = at(i - 1, c), p1 = at(i, c), p2 = at(i + 1, c), p3 = at(i + 2, c);
    return 0.5 * (2 * p1 + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u + (-p0 + 3 * p1 - 3 * p2 + p3) * u * u * u);
  };
  return out.set(cr(0), cr(1), cr(2));
}

/** Every sample of a body between two times, km, for drawing its track. */
export function track(ds: DeepSpace, body: BodyName, from = -Infinity, to = Infinity): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  for (let s: Series | undefined = ds.bodies[body]; s; s = s.later) for (let k = 0; k < s.n; k++) {
    const t = s.t0 + k * s.step * 1000;
    if (t >= from && t <= to) pts.push(new THREE.Vector3(s.xyz[k * 3], s.xyz[k * 3 + 1], s.xyz[k * 3 + 2]));
  }
  return pts;
}

/**
 * The Sun–Earth L2 point: on the line from the Sun through Earth, beyond
 * Earth by the Hill-sphere distance, r·(μ/3)^⅓ with μ the Earth–Moon share of
 * the Sun's mass, about 1.5 million km.
 */
const MU = 3.0404e-6; // (M_earth + M_moon) / (M_sun + M_earth + M_moon)
export function l2At(ds: DeepSpace, t: number, out = new THREE.Vector3()): THREE.Vector3 | null {
  const sun = positionAt(ds, 'sun', t, out);
  if (!sun) return null;
  const r = sun.length();
  return sun.multiplyScalar(-(Math.cbrt(MU / 3) * r) / r);
}

export const C_KM_S = 299_792.458;
