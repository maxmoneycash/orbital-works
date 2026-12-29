/**
 * A picture without an end: what Starship flies through.
 *
 * NASA's picture lies there as a landscape, and goes on in copies of itself on every side
 * (scripts/voyage/endless.py makes them flow into one another). Over it hangs another such
 * sheet, face down, over that the next one, and so on, up and down. Far off, every sheet
 * bends toward the level of the eye, so that the one below and the one above meet all the
 * way round: whichever way you look there is the picture, and whichever way you fly there
 * is more of it. Through a sheet you come out over the next.
 *
 * Two ways of saying where something is. "As taken": every point on the line it was
 * photographed along, the picture's rim turned up (ground.ts); that is for looking, where
 * the view from Earth has to be the picture exactly. "Laid out": the same landscape with
 * its rim flat and its lines side by side, which is what can be repeated; that is for
 * flying. laid() and taken() turn one into the other.
 *
 * Nothing is drawn here: sheets.ts does that, with BENT, which is bend() for the graphics chip.
 */
import * as THREE from 'three';
import { deepAt, type Relief } from './ground';
import { Way } from './lap';

/** How the copies lie (place.json), and the maps of what happens at their edges (free.webp). */
export interface FreeMap {
  /** From one copy to the next, half heights; how far each row is shifted; which ones are turned round: every one of odd i, of odd j, or of odd i + j. */
  px: number; py: number; ox: number; turn: [number, number];
  w: number; h: number;
  /** How high the ground stands, its rim laid flat. */ flat: Float32Array;
  /** How much a copy covers what was drawn before it, 0 to 255, four to a point: one of the second, third and fourth kind, and one of the first. */ over: Uint8Array;
  /** What red, green and blue are multiplied by: 2 to the power of this, 0 to 255 being -span to span, four to a point. */ gain: Uint8Array; span: number;
}
/** One copy in sight. */
export interface Copy { /** Its middle, on its sheet's level, from the eye. */ o: THREE.Vector3; /** -1: turned round. */ t: 1 | -1; /** Which of four kinds: no two of a kind touch, and they are drawn one kind after another. */ kind: number; /** The one that the rest are copies of. */ home: boolean; /** Close enough to need its sharp squares. */ near: boolean }
/** One sheet in sight. */
export interface Slot {
  k: number; /** 1: face up; -1: face down. */ s: 1 | -1;
  /** How far over the eye it is; under it, less than nothing. */ v: number;
  /** It thins out toward the eye's level: from here to here, radians on its own side of it. */ edge: [number, number];
  /** 1: it does not, there is nothing better behind it. */ firm: number;
  /** Which side of it its stars stand on: 1 its face, -1 its back; in between while somebody goes through. */ face: number;
  copies: Copy[];
}

/** From one sheet to the next, and how far off they have bent all the way round to the eye's level; half heights. */
export const APART = 2.5, ROUND = 2.7;
const EYE = 2.4, TAU = Math.PI * 2;
/** Past here a sheet has gone under itself: radians round the bend. */
const LAST = 2.15;
const clamp = THREE.MathUtils.clamp, smooth = THREE.MathUtils.smoothstep;

/** What bend() does, for a point of a copy: o where the copy is, m which way it lies and how wide, q where on it, high how far over its sheet's level. */
export const BENT = /* glsl */ `
  uniform mat4 viewMatrix, projectionMatrix; uniform float uSide, uLean, uRound;
  vec3 bent(vec3 o, vec2 m, vec2 q, float high, out float psi) {
    vec3 p = vec3(o.xy + m * q, o.z + uSide * high); float r = length(p.xy); psi = min(r / uRound, 2.3);
    return vec3(p.xy * (r > 1e-4 ? uRound * sin(psi) / r : 1.) * (1. - uLean * uSide * high / uRound), p.z * cos(psi));
  }`;
/** How much of a sheet there is at a point of it: less toward the eye's level, and none where somebody is going through. */
export const SEEN = /* glsl */ `
  uniform float uLevel, uFirm, uSeenRound; uniform vec2 uEdge, uHole; uniform vec3 uShip;
  float seen(vec3 at, float psi) {
    if (psi > 2.15) return 0.;
    float a = 1. - (1. - uFirm) * (1. - smoothstep(uEdge.x, uEdge.y, atan(uLevel * cos(psi), uSeenRound * sin(psi))));
    return a * smoothstep(uHole.x, uHole.y, length(at - uShip * clamp(dot(at, uShip) / max(dot(uShip, uShip), 1e-6), 0., 1.4)));
  }`;

/**
 * Lay a picture out. Things near Earth look larger than things far off, so how wide it is to lie is a choice: so wide that a way
 * through it (points of it, as taken) stays as long as it is; or, with none, as things are where most of the ground is.
 */
export function layOut(aspect: number, relief: Relief, map: FreeMap, way: THREE.Vector3[] | null): Endless {
  const fair = (b: number) => clamp(b, 0.6, 1.4); let wide = fair(1 + relief.deep.reduce((s, x) => s + x, 0) / relief.deep.length / EYE), E = new Endless(aspect, relief, map, wide); if (!way) return E;
  const as = new Way(way); for (let n = 0; n < 6; n++) { const now = E; wide = fair((wide * as.long) / as.moved((p) => now.laid(p, p)).long); E = new Endless(aspect, relief, map, wide); } return E;
}

export class Endless {
  /** How the sheets that face down lie: shifted, so that nothing stands right over its own copy. */
  private down: { x: number; y: number; t: 1 | -1 };
  /** Which side of each sheet its stars stand on, while that changes. */
  private faces = new Map<number, number>();
  /** How much higher something stands on the ground at a point of the picture (betacar.ts's towers). */
  rise: ((u: number, v: number) => number) | null = null;
  /** Half the picture's width and height, laid out. How wide it lies is chosen so that a way through it stays as long as it was. */
  readonly A: number; readonly map: FreeMap;
  constructor(readonly aspect: number, private readonly relief: Relief, map: FreeMap, readonly B = 1) { this.A = aspect * B; this.map = { ...map, px: map.px * B, py: map.py * B, ox: map.ox * B }; map = this.map; this.down = { x: map.px * 0.37, y: map.py * 0.29, t: 1 }; }

  // ── The ground ──
  /** The ground's height over its level, laid out: fractions of the picture from the top left. */
  flat(u: number, v: number): number {
    const { w, h, flat } = this.map, x = clamp(u * w - 0.5, 0, w - 1.001), y = clamp(v * h - 0.5, 0, h - 1.001), i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j, k = j * w + i;
    return (flat[k] * (1 - a) + flat[k + 1] * a) * (1 - b) + (flat[k + w] * (1 - a) + flat[k + w + 1] * a) * b;
  }
  /** The same of the maps for the edges: four numbers, 0 to 255. */
  edge(m: Uint8Array, u: number, v: number, out: Uint8Array, at: number) {
    const { w, h } = this.map, x = clamp(u * w - 0.5, 0, w - 1.001), y = clamp(v * h - 0.5, 0, h - 1.001), i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j, k = (j * w + i) * 4;
    for (let c = 0; c < 4; c++) out[at + c] = (m[k + c] * (1 - a) + m[k + 4 + c] * a) * (1 - b) + (m[k + w * 4 + c] * (1 - a) + m[k + w * 4 + 4 + c] * a) * b + 0.5;
  }

  // ── As taken, and laid out ──
  /** How large the picture is at a depth, against its own plane. (Behind Earth's back there is no such thing: it stops shrinking.) */
  private scale(z: number) { return Math.max(0.2, (EYE - z) / EYE); }
  private under(u: number, v: number) { return deepAt(this.relief, u, v); }
  laid(p: THREE.Vector3, out = new THREE.Vector3()): THREE.Vector3 { const s = this.scale(p.z) / this.B, x = p.x / s, y = p.y / s, u = 0.5 + x / (2 * this.A), v = 0.5 - y / (2 * this.B); return out.set(x, y, this.flat(u, v) + p.z + this.under(u, v)); }
  taken(p: THREE.Vector3, out = new THREE.Vector3()): THREE.Vector3 { const u = 0.5 + p.x / (2 * this.A), v = 0.5 - p.y / (2 * this.B), z = p.z - this.flat(u, v) - this.under(u, v), s = this.scale(z) / this.B; return out.set(p.x * s, p.y * s, z); }

  // ── Which sheet, which copy ──
  private lies(k: number) { const odd = !!(k % 2), D = this.down; return { s: (odd ? -1 : 1) as 1 | -1, x: odd ? D.x : 0, y: odd ? D.y : 0, t: odd ? D.t : 1, z: k * APART }; }
  private turned(i: number, j: number): 1 | -1 { const { turn } = this.map; return (turn[0] * i + turn[1] * j) % 2 ? -1 : 1; }
  /** The copy that a point of a sheet belongs to: where its middle is, whether it is turned, and where on it the point is. */
  copy(k: number, X: number, Y: number) {
    const L = this.lies(k), { px, py, ox } = this.map, x = L.s * (X - L.x), y = Y - L.y, j = Math.round(y / py), i = Math.round((x - j * ox) / px), cx = i * px + j * ox, cy = j * py, t = (this.turned(i, j) * L.t) as 1 | -1, qx = t * (x - cx), qy = t * (y - cy);
    return { i, j, t, x: L.s * cx + L.x, y: cy + L.y, s: L.s, u: 0.5 + qx / (2 * this.A), v: 0.5 - qy / (2 * this.B) };
  }
  /** Where a sheet is, straight over or under a point. */
  high(k: number, X: number, Y: number): number { const c = this.copy(k, X, Y); return k * APART + c.s * (this.flat(c.u, c.v) + (this.rise ? this.rise(c.u, c.v) : 0)); }
  /** The sheet a point is over; the next one is over it. */
  gap(p: THREE.Vector3): number { let k = Math.round(p.z / APART) + 1; while (this.high(k, p.x, p.y) > p.z) k--; return k; }
  /** A sheet's height round about a point: not every bump. */
  private about(k: number, p: THREE.Vector3) { const r = 0.24; return (this.high(k, p.x, p.y) * 2 + this.high(k, p.x + r, p.y) + this.high(k, p.x - r, p.y) + this.high(k, p.x, p.y + r) + this.high(k, p.x, p.y - r)) / 6; }

  // ── What is in sight ──
  /** A point, from the eye, as far off things are seen: level: how far over the eye the level of its sheet is; lean: as uLean. */
  bend(p: THREE.Vector3, level: number, lean: number): THREE.Vector3 { const r = Math.hypot(p.x, p.y), a = Math.min(r / ROUND, 2.3), k = (r > 1e-4 ? (ROUND * Math.sin(a)) / r : 1) * (1 - (lean * (p.z - level)) / ROUND); return p.set(p.x * k, p.y * k, p.z * Math.cos(a)); }
  /** Under the eye the ground's hills lean in; over it, out: toward whoever looks. */
  lean(v: number) { return clamp(-v / 0.6, -1, 1); }

  private box = new THREE.Frustum(); private m = new THREE.Matrix4(); private ball = new THREE.Sphere();
  private copyPool: Copy[] = [];
  private used = 0;
  /** The sheets in drawing order. Their copies are valid until the next see().
   * dt: seconds since the last time; close: how near a copy has to be to need its sharp squares. */
  see(eye: THREE.Vector3, cam: THREE.PerspectiveCamera, dt: number, close: number): Slot[] {
    this.used = 0;
    const g = this.gap(eye), below = Math.min(-0.02, this.about(g, eye) - eye.z), above = Math.max(0.02, this.about(g + 1, eye) - eye.z), down = -below <= above, x = Math.min(-below, above) / (above - below);
    // Where the two meet, a little to the side of the nearer one; and once somebody is close to it, the one behind it shows as well.
    const c = 0.085 * Math.sin(TAU * x), w = 0.05 + 0.11 * Math.sin(Math.PI * x), thin = 1 - smooth(Math.min(-below, above), 0.16, 0.5), near = down ? g : g + 1, out: Slot[] = [];
    this.box.setFromProjectionMatrix(this.m.extractRotation(cam.matrixWorldInverse).premultiply(cam.projectionMatrix));
    const add = (k: number, v: number, edge: [number, number], firm: number) => { const s = this.lies(k).s, to = s * v < 0 ? 1 : -1, was = this.faces.get(k) ?? to, face = was + clamp(to - was, -dt * 4, dt * 4); this.faces.set(k, face); out.push({ k, s, v, edge, firm, face, copies: this.copies(k, eye, v, close) }); };
    if (thin > 0) { const k = down ? g - 1 : g + 2; add(k, this.about(k, eye) - eye.z, [-9, -8], 1); }
    add(down ? g + 1 : g, down ? above : below, [-c - w, -c + w], 1 - thin); add(near, down ? below : above, [c - w, c + w], 0);
    for (const k of this.faces.keys()) if (k < g - 2 || k > g + 3) this.faces.delete(k); return out;
  }
  private copies(k: number, eye: THREE.Vector3, v: number, close: number): Copy[] {
    const L = this.lies(k), { px, py, ox } = this.map, far = ROUND * LAST, r = Math.hypot(this.A, this.B), x = L.s * (eye.x - L.x), y = eye.y - L.y, out: Copy[] = [], lean = this.lean(v), at = this.ball.center;
    for (let j = Math.floor((y - far - 1) / py); j <= Math.ceil((y + far + 1) / py); j++) for (let i = Math.floor((x - far - this.A - j * ox) / px); i <= Math.ceil((x + far + this.A - j * ox) / px); i++) {
      const cx = i * px + j * ox, cy = j * py, dx = Math.max(0, Math.abs(cx - x) - px / 2), dy = Math.max(0, Math.abs(cy - y) - py / 2), off = Math.hypot(dx, dy); if (off > far) continue;
      const X = L.s * cx + L.x - eye.x, Y = cy + L.y - eye.y, Z = L.z - eye.z;
      this.bend(at.set(X, Y, Z), Z, lean);
      this.ball.radius = r * 1.08 + 0.5;
      if (off > 0 && !this.box.intersectsSphere(this.ball)) continue;
      // Only visible copies need storage. Each sheet gets its own slice
      // of the frame's pool, even when the camera crosses a sheet.
      const copy = this.copyPool[this.used++] ??= { o: new THREE.Vector3(), t: 1, kind: 0, home: false, near: false };
      copy.o.set(X, Y, Z);
      copy.t = (this.turned(i, j) * L.t) as 1 | -1;
      copy.kind = (i & 1) + 2 * (j & 1);
      copy.home = !k && !i && !j;
      copy.near = Math.hypot(off, v) < close;
      out.push(copy);
    }
    return out.sort((a, b) => a.kind - b.kind);
  }

  // ── Coming home ──
  /** The whole of it moves, and turns, so that a copy on a sheet that faces up (k even) becomes the one the others are copies of. Nothing looks any different: what was at a point is at move(point) after that, and a direction only turns. */
  rehome(c: { x: number; y: number; t: 1 | -1 }, k: number): { move: (p: THREE.Vector3) => THREE.Vector3; turn: 1 | -1 } {
    const D = this.down, was = [...this.faces]; this.down = { x: c.t * (D.x - c.x), y: c.t * (D.y - c.y), t: (D.t * c.t) as 1 | -1 }; this.faces.clear(); for (const [n, f] of was) this.faces.set(n - k, f);
    return { move: (p) => p.set(c.t * (p.x - c.x), c.t * (p.y - c.y), p.z - k * APART), turn: c.t };
  }
  /** Far out: back to near the middle, by as many whole copies as it takes. However far somebody flies, the numbers stay small. */
  wrap(p: THREE.Vector3) {
    const { px, py, ox } = this.map, k = 2 * Math.round(p.z / (2 * APART)), j = 2 * Math.round(p.y / (2 * py)), i = 2 * Math.round((p.x - j * ox) / (2 * px));
    return k || i || j ? this.rehome({ x: i * px + j * ox, y: j * py, t: 1 }, k) : null;
  }
}
