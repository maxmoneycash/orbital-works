/**
 * The sky the Roman mission is flown in: Roman's real path, the Sun, and
 * which of its real ground stations can hear it.
 *
 * JPL's published prediction ends on 19 October 2026, before Roman is at L2.
 * The mission needs the rest, so the path is carried on from its last sample
 * under the gravity of the Earth, the Moon and the Sun, all from the same
 * tables. Over the last ten published days that lands within a few hundred
 * kilometres of the table. It is a simulation, and is labelled as one wherever
 * it is shown; the tracker itself never uses it.
 */
import * as THREE from 'three';
import { positionAt, l2At, span, type DeepSpace } from '../roman/ephem';
import { STATIONS, MIN_ELEVATION, elevation } from '../roman/sim';
import type { RomanSky, Vec } from './roman';

/** Gravity of each body, km³/s². */
const GM = { sun: 1.32712440018e11, earth: 398600.4418, moon: 4902.8 };
/** How far past the published path it is carried, days: once around L2, and a little more. */
const DAYS = 150;

function pull(ds: DeepSpace, p: THREE.Vector3, ms: number, out: THREE.Vector3) {
  out.copy(p).multiplyScalar(-GM.earth / p.length() ** 3);
  for (const [body, g] of [['sun', GM.sun], ['moon', GM.moon]] as const) {
    const b = positionAt(ds, body, ms);
    if (!b) continue;
    const far = g / b.length() ** 3, d = b.clone().sub(p);
    // The Earth falls toward them too, and this frame falls with it.
    out.addScaledVector(d, g / d.length() ** 3).addScaledVector(b, -far);
  }
  return out;
}

/** The same tables with Roman's path carried on. `kick` changes its velocity (km/s) at a moment, for a flight that misses. */
export function extendRoman(ds: DeepSpace, kick?: { at: number; kmS: number }): DeepSpace {
  const s = ds.bodies.roman, [, end] = span(ds, 'roman');
  const h = s.step, xyz = s.xyz.slice();
  const last = positionAt(ds, 'roman', end)!, before = positionAt(ds, 'roman', end - h * 2000)!;
  // Centred on the sample before the last, so the velocity is as good as the table.
  const p = positionAt(ds, 'roman', end - h * 1000)!, v = last.clone().sub(before).divideScalar(2 * h);
  let ms = end - h * 1000, kicked = !kick;
  const V = () => new THREE.Vector3();
  const k1 = V(), k2 = V(), k3 = V(), k4 = V(), q = V(), v2 = V(), v3 = V(), v4 = V();
  const n = Math.round((DAYS * 86400) / h);
  for (let i = 0; i <= n; i++) {
    if (!kicked && ms >= kick!.at) { v.addScaledVector(p.clone().normalize(), kick!.kmS); kicked = true; }
    pull(ds, p, ms, k1);
    v2.copy(v).addScaledVector(k1, h / 2);
    pull(ds, q.copy(p).addScaledVector(v, h / 2), ms + h * 500, k2);
    v3.copy(v).addScaledVector(k2, h / 2);
    pull(ds, q.copy(p).addScaledVector(v2, h / 2), ms + h * 500, k3);
    v4.copy(v).addScaledVector(k3, h);
    pull(ds, q.copy(p).addScaledVector(v3, h), ms + h * 1000, k4);
    p.addScaledVector(v, h / 6).addScaledVector(v2, h / 3).addScaledVector(v3, h / 3).addScaledVector(v4, h / 6);
    v.addScaledVector(k1, h / 6).addScaledVector(k2, h / 3).addScaledVector(k3, h / 3).addScaledVector(k4, h / 6);
    ms += h * 1000;
    // The first step lands on the last published sample, which is kept as published.
    if (i > 0) xyz.push(p.x, p.y, p.z);
  }
  return { ...ds, bodies: { ...ds.bodies, roman: { ...s, n: xyz.length / 3, xyz } } };
}

/** When Roman swings closest to L2 in December: the moment to settle there, Unix seconds. */
export function arrivalAt(ds: DeepSpace): number {
  let best = Infinity, at = 0;
  for (let ms = Date.UTC(2026, 10, 28); ms < Date.UTC(2026, 11, 14); ms += 3_600_000) {
    const p = positionAt(ds, 'roman', ms), l2 = l2At(ds, ms);
    const d = p && l2 ? p.distanceTo(l2) : Infinity;
    if (d < best) { best = d; at = ms; }
  }
  return at / 1000;
}

/** What the mission asks of the sky. `ds` must hold the carried-on path. */
export function romanSky(ds: DeepSpace, published: DeepSpace): RomanSky {
  const p = new THREE.Vector3(), s = new THREE.Vector3(), l2 = new THREE.Vector3();
  const [r0, r1] = span(ds, 'roman');
  const roman = (t: number) => positionAt(ds, 'roman', Math.min(r1, Math.max(r0, t * 1000)), p)!;
  return {
    published: span(published, 'roman')[1] / 1000,
    arrival: arrivalAt(ds),
    distKm: (t) => roman(t).length(),
    l2Km: (t) => { const at = roman(t); return l2At(ds, t * 1000, l2) ? at.distanceTo(l2) : 0; },
    sun: (t): Vec => { positionAt(ds, 'sun', t * 1000, s)!.sub(roman(t)).normalize(); return { x: s.x, y: s.y, z: s.z }; },
    station: (t) => {
      const at = roman(t);
      let best: string | null = null, top = MIN_ELEVATION;
      for (const st of STATIONS) { const e = elevation(st, at, t * 1000); if (e > top) { top = e; best = st.short; } }
      return best;
    },
  };
}
