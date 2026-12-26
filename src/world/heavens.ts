/**
 * Where the planets are, today: what Starship flies past on her way out (out.ts).
 *
 * JPL's approximate elements for 1800 to 2050 (ssd.jpl.nasa.gov/planets/approx_pos.html), good to a few
 * hundredths of a degree, which is a great deal better than anybody can see from a window. Kilometres,
 * from the middle of the Earth, in the directions the globe is drawn in: x and -z on the equator, y north.
 */
import * as THREE from 'three';

export const AU = 149_597_870.7, LIGHT = 299_792.458, LIGHT_YEAR = 9.4607304725808e12;
const RAD = Math.PI / 180, TILT = 23.43928 * RAD;
export type BodyId = 'earth' | 'moon' | 'roman' | 'mars' | 'jupiter' | 'saturn' | 'uranus' | 'neptune';
type Planet = 'earth' | 'mars' | 'jupiter' | 'saturn' | 'uranus' | 'neptune';
/** a (au), e, I, L, longitude of perihelion, of the node (degrees); and what each changes by in a century. (Earth: the middle of the Earth and the Moon.) */
const ELEMENTS: Record<Planet, [number, number, number, number, number, number][]> = {
  earth: [[1.00000261, 0.01671123, -0.00001531, 100.46457166, 102.93768193, 0], [0.00000562, -0.00004392, -0.01294668, 35999.37244981, 0.32327364, 0]],
  mars: [[1.52371034, 0.09339410, 1.84969142, -4.55343205, -23.94362959, 49.55953891], [0.00001847, 0.00007882, -0.00813131, 19140.30268499, 0.44441088, -0.29257343]],
  jupiter: [[5.20288700, 0.04838624, 1.30439695, 34.39644051, 14.72847983, 100.47390909], [-0.00011607, -0.00013253, -0.00183714, 3034.74612775, 0.21252668, 0.20469106]],
  saturn: [[9.53667594, 0.05386179, 2.48599187, 49.95424423, 92.59887831, 113.66242448], [-0.00125060, -0.00050991, 0.00193609, 1222.49362201, -0.41897216, -0.28867794]],
  uranus: [[19.18916464, 0.04725744, 0.77263783, 313.23810451, 170.95427630, 74.01692503], [-0.00196176, -0.00004397, -0.00242939, 428.48202785, 0.40805281, 0.04240589]],
  neptune: [[30.06992276, 0.00859048, 1.77004347, -55.12002969, 44.96476227, 131.78422574], [0.00026291, 0.00005105, 0.00035372, 218.45945325, -0.32241464, -0.00508664]],
};
/** Equatorial directions as the globe has them. */
const drawn = (x: number, y: number, z: number, out: THREE.Vector3) => out.set(x, z, -y);
/** A direction in the sky, degrees. */
export function toward(ra: number, dec: number, out = new THREE.Vector3()) { const c = Math.cos(dec * RAD); return drawn(c * Math.cos(ra * RAD), c * Math.sin(ra * RAD), Math.sin(dec * RAD), out); }
/** Up, for whoever flies among the planets: straight off the plane they go round in. */
export const NORTH = drawn(0, -Math.sin(TILT), Math.cos(TILT), new THREE.Vector3());

/** How the picture of the whole sky hangs: the middle of the galaxy and its pole, where they are over the Earth (J2000). */
export function skyTurn() { const mid = new THREE.Vector3(-0.0548756, -0.4838350, 0.8734371), pole = new THREE.Vector3(-0.8676661, 0.4559838, 0.1980764); return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(mid, pole, new THREE.Vector3().crossVectors(mid, pole))); }

/** From the Sun, km. */
export function round(p: Planet, ms: number, out = new THREE.Vector3()): THREE.Vector3 {
  const T = (ms / 86_400_000 + 2_440_587.5 - 2_451_545) / 36_525, [q, d] = ELEMENTS[p], [a, e, I, L, w, N] = q.map((v, i) => v + d[i] * T), M = ((((L - w + 180) % 360) + 360) % 360) - 180, m = M * RAD; let E = m + e * Math.sin(m); for (let i = 0; i < 8; i++) E -= (E - e * Math.sin(E) - m) / (1 - e * Math.cos(E));
  const x = a * (Math.cos(E) - e), y = a * Math.sqrt(1 - e * e) * Math.sin(E), o = (w - N) * RAD, n = N * RAD, i = I * RAD, co = Math.cos(o), so = Math.sin(o), cn = Math.cos(n), sn = Math.sin(n), ci = Math.cos(i), si = Math.sin(i);
  const X = (co * cn - so * sn * ci) * x + (-so * cn - co * sn * ci) * y, Y = (co * sn + so * cn * ci) * x + (-so * sn + co * cn * ci) * y, Z = so * si * x + co * si * y;
  return drawn(X * AU, (Math.cos(TILT) * Y - Math.sin(TILT) * Z) * AU, (Math.sin(TILT) * Y + Math.cos(TILT) * Z) * AU, out);
}
/** From the Earth, km; the Sun is there as well. */
export const seen = (p: Planet | 'sun', ms: number) => (p === 'sun' ? new THREE.Vector3() : round(p, ms)).sub(round('earth', ms));
/** Which way each one's north is (IAU), and its radius, km. */
export const BALLS: Record<Exclude<BodyId, 'roman'>, { r: number; ra: number; dec: number }> = {
  earth: { r: 6371, ra: 0, dec: 90 }, moon: { r: 1737.4, ra: 269.99, dec: 66.54 }, mars: { r: 3389.5, ra: 317.681, dec: 52.887 }, jupiter: { r: 69911, ra: 268.057, dec: 64.495 }, saturn: { r: 58232, ra: 40.589, dec: 83.537 }, uranus: { r: 25362, ra: 257.311, dec: -15.175 }, neptune: { r: 24622, ra: 299.36, dec: 43.46 },
};

// ── How well anybody can know where she is ──
/** Illustrative cross-track uncertainty, km. A fixed angular error projects
 * across the line of sight (JPL DSN 810-005, module 210, §4). Both the angle
 * and the 1 m floor are model assumptions, not mission performance figures. */
export const ANGLE_NRAD = 5;
export const unsure = (km: number, angleNrad = ANGLE_NRAD) => Math.max(0.001, km * angleNrad * 1e-9);
