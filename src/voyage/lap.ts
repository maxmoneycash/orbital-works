/**
 * A lap inside a picture: a closed way past what there is to see, through
 * rings of light, against a clock. Whichever ring is flown through first is
 * the start line, and the lap ends when that ring comes round again, so every
 * lap is as long as every other wherever it was begun.
 *
 * Nothing is drawn or kept here: rings.ts draws the rings, the engine flies
 * the ships, the store keeps the best. A flight packs into about two hundred
 * letters, so a link can hold one for a friend to race.
 */
import * as THREE from 'three';

/** Half a ring's width, half heights. A ship is not a point: a little further out still counts. */
export const WIDE = 0.085;
const COUNTS = 1.35;
/** How far apart rings stand, and what missing one costs, seconds. */
const APART = 0.6;
export const MISSED = 2;
/** Points along a way. */
const N = 480;

export type Medal = 'gold' | 'silver' | 'bronze';
/** Silver is a fifth slower than gold; to finish at all is bronze. */
export const silver = (gold: number) => Math.round(gold * 1.2);
export const medalFor = (t: number, gold: number): Medal => (t <= gold ? 'gold' : t <= silver(gold) ? 'silver' : 'bronze');
/** 0:31.4 */
export function clock(t: number): string { const d = Math.max(0, Math.round(t * 10)); return `${Math.floor(d / 600)}:${String(Math.floor(d / 10) % 60).padStart(2, '0')}.${d % 10}`; }

/** A time to beat, set in whole seconds: 0:29 */
export const mark = (t: number) => clock(t).replace(/\.0$/, '');

export interface Gate { p: THREE.Vector3; /** Which way through. */ f: THREE.Vector3; /** Where along the way: a point of it. */ k: number }

export class Way {
  readonly at: THREE.Vector3[]; readonly to: THREE.Vector3[]; readonly gates: Gate[]; readonly long: number;
  /** Points of it; or, from() another way, all of it. */
  constructor(points: THREE.Vector3[], from: Way | null = null) {
    if (from) { this.at = points; this.long = points.reduce((s, p, i) => s + p.distanceTo(points[(i + 1) % N]), 0); this.to = points.map((_, i) => new THREE.Vector3().subVectors(points[(i + 2) % N], points[(i + N - 2) % N]).normalize()); this.gates = from.gates.map(({ k }) => ({ p: points[k], f: this.to[k], k })); return; }
    const c = new THREE.CatmullRomCurve3(points, true, 'centripetal'); c.arcLengthDivisions = 1600; this.long = c.getLength(); this.at = c.getSpacedPoints(N).slice(0, N);
    this.to = this.at.map((_, i) => new THREE.Vector3().subVectors(this.at[(i + 2) % N], this.at[(i + N - 2) % N]).normalize());
    const n = Math.max(6, Math.round(this.long / APART)); this.gates = Array.from({ length: n }, (_, i) => { const k = Math.round((i / n) * N); return { p: this.at[k], f: this.to[k], k }; });
  }
  /** The same way, with the same rings, where every point of it is somewhere else. */
  moved(to: (p: THREE.Vector3) => THREE.Vector3): Way { return new Way(this.at.map((p) => to(p.clone())), this); }
  /** Points of it in one half height. */
  get per() { return N / this.long; }
  /** The point p is beside, looked for so far back and ahead of k; and how far off it p is. */
  beside(p: THREE.Vector3, k = 0, back = N / 2, ahead = N / 2): [number, number] { let best = k, near = Infinity; for (let i = -Math.round(back); i <= ahead; i++) { const j = (((Math.round(k) + i) % N) + N) % N, d = p.distanceToSquared(this.at[j]); if (d < near) { near = d; best = j; } } return [best, Math.sqrt(near)]; }
  point(k: number, out = new THREE.Vector3()) { const m = ((k % N) + N) % N, i = Math.floor(m); return out.lerpVectors(this.at[i], this.at[(i + 1) % N], m - i); }
  along(k: number) { return this.to[Math.round(Way.on(0, k)) % N]; }
  /** Rings from one point of it on to another. */
  static on(from: number, to: number) { return (((to - from) % N) + N) % N; }
}

/** Another flight round the same way: where it was, all the way round, and when it came to each ring. */
export class Rival {
  private marks: number[];
  /** at: the same time apart, once round. No places: only a time to beat. */
  constructor(readonly name: string, readonly time: number, readonly first: number, readonly at: THREE.Vector3[], way: Way) {
    const n = way.gates.length; this.marks = new Array(n).fill(0); if (!at.length) return;
    let k = way.gates[first].k, next = 1, was = 0; const steps = at.length * 8, p = new THREE.Vector3();
    for (let i = 1; i <= steps && next < n; i++) { const t = (i / steps) * time, [j] = way.beside(this.place(t, p), k, 4, 40), on = Way.on(way.gates[first].k, j); while (next < n && on < N * 0.97 && on >= Way.on(way.gates[first].k, way.gates[(first + next) % n].k)) { this.marks[(first + next) % n] = was + (t - was) * 0.5; next++; } was = t; k = j; }
  }
  /** Where it was, so long after it began. It goes round again. */
  place(t: number, out = new THREE.Vector3()) {
    const n = this.at.length, m = ((((t / this.time) * n) % n) + n) % n, i = Math.floor(m), f = m - i, q = (j: number) => this.at[(i + j + n) % n], a = q(-1), b = q(0), c = q(1), d = q(2);
    const cr = (w: number, x: number, y: number, z: number) => x + 0.5 * f * (y - w + f * (2 * w - 5 * x + 4 * y - z + f * (3 * (x - y) + z - w))); return out.set(cr(a.x, b.x, c.x, d.x), cr(a.y, b.y, c.y, d.y), cr(a.z, b.z, c.z, d.z));
  }
  /** How long it took from one ring to another; all the way round, from a ring to itself. */
  between(from: number, to: number) { const d = this.marks[to] - this.marks[from]; return d > 1e-6 ? d : d + this.time; }
  /** When it was at a ring. */
  mark(ring: number) { return this.marks[ring]; }
}

export interface News { what: 'start' | 'ring' | 'missed' | 'off' | 'done'; /** Rings behind, of how many. */ n: number; of: number; t: number; /** Seconds behind the rival at this ring; under none is ahead. */ gap: number | null }

/** One time round, as it is flown. */
export class Lap {
  on = false; done = false; missed = 0; n = 0; first = 0; /** Of the time in the air, how much of it flat out. */ hard = 0;
  private t = 0; private k = 0; private away = 0; private since = 0; private trail: { t: number; p: THREE.Vector3 }[] = [];
  constructor(readonly way: Way, public rival: Rival | null = null, /** Where a place on this way is in the picture as it was taken: that is what a link holds. */ private readonly taken: (p: THREE.Vector3) => THREE.Vector3 = (p) => p) {}
  /** In the air so long, whatever the clock says. */
  get flown() { return this.t; }
  /** What the clock says: every ring missed is on it. */
  get time() { return this.t + MISSED * this.missed; }
  /** The ring to go for, once it is under way. */
  get next() { return (this.first + this.n + 1) % this.way.gates.length; }
  reset() { this.on = this.done = false; this.hard = this.t = this.n = this.missed = this.away = this.since = 0; this.trail = []; }

  /** The ship went from one place to another: what that meant, if anything. */
  step(dt: number, was: THREE.Vector3, now: THREE.Vector3): News | null {
    if (this.done) return null; const { gates } = this.way, of = gates.length;
    /** Through the ring's own level, the right way: how long ago, as a share of this step, and how far from its middle. */
    const through = (g: Gate): [number, number] | null => { const a = (was.x - g.p.x) * g.f.x + (was.y - g.p.y) * g.f.y + (was.z - g.p.z) * g.f.z, b = (now.x - g.p.x) * g.f.x + (now.y - g.p.y) * g.f.y + (now.z - g.p.z) * g.f.z; if (a >= 0 || b < 0) return null; const s = a / (a - b); return [1 - s, new THREE.Vector3().lerpVectors(was, now, s).distanceTo(g.p)]; };
    if (!this.on) {
      for (let i = 0; i < of; i++) { const hit = through(gates[i]); if (!hit || hit[1] > WIDE * COUNTS) continue; this.reset(); this.on = true; this.first = i; this.k = gates[i].k; this.t = hit[0] * dt; this.trail.push({ t: 0, p: new THREE.Vector3().lerpVectors(now, was, hit[0]) }, { t: this.t, p: now.clone() }); return { what: 'start', n: 0, of, t: 0, gap: null }; }
      return null;
    }
    this.t += dt; this.since += dt; this.trail.push({ t: this.t, p: now.clone() });
    const g = gates[this.next], hit = through(g), [k, off] = this.way.beside(now, this.k, 6, 50); this.k = k; this.away = off > 0.55 ? this.away + dt : 0;
    const got = !!hit && hit[1] <= WIDE * COUNTS, by = !got && ((!!hit && hit[1] < 0.5) || (Way.on(g.k, k) > 0.14 * this.way.per && Way.on(g.k, k) < N / 2));
    if (got || by) {
      if (by) this.missed++; this.n++; this.since = 0; const late = got ? hit[0] * dt : 0, r = this.rival, ring = (this.first + this.n) % of, t = this.time - late;
      if (this.n >= of) { this.t -= late; this.trail.push({ t: this.t, p: g.p.clone() }); this.trail.splice(-2, 1); this.done = true; this.on = false; }
      return { what: this.done ? 'done' : by ? 'missed' : 'ring', n: this.n, of, t, gap: !r ? null : this.done ? t - r.time : r.at.length ? t - r.between(this.first, ring) : null };
    }
    // Gone somewhere else: that is allowed, and there is nothing to say about it.
    if (this.away > 2.5 || this.since > 14) { const n = this.n; this.reset(); return { what: 'off', n, of, t: 0, gap: null }; }
    return null;
  }

  /** This flight, for the store or a link. */
  code(edition: number): string {
    const T = this.trail, end = T[T.length - 1].t, n = Math.min(240, Math.max(8, Math.round(end / 0.6))), at: THREE.Vector3[] = []; let j = 0;
    for (let i = 0; i < n; i++) { const t = (i / n) * end; while (j < T.length - 2 && T[j + 1].t < t) j++; const a = T[j], b = T[j + 1]; at.push(new THREE.Vector3().lerpVectors(a.p, b.p, b.t > a.t ? (t - a.t) / (b.t - a.t) : 0)); }
    for (const p of at) this.taken(p); return pack(at, this.first, this.time, edition);
  }
}

// ── A flight as letters: the edition of the way, where it began, its time, then each place as a step from the last ──
const FINE = 8192;
export function pack(at: THREE.Vector3[], first: number, time: number, edition: number): string {
  let most = 0; const q = (v: number, k: number) => Math.round(v * k); for (let i = 1; i < at.length; i++) most = Math.max(most, Math.abs(at[i].x - at[i - 1].x), Math.abs(at[i].y - at[i - 1].y), Math.abs(at[i].z - at[i - 1].z));
  const unit = Math.min(255, Math.max(1, Math.ceil((most * FINE) / 126))), ms = Math.round(time * 1000), out = [edition & 255, first, at.length, unit, ms >> 16, (ms >> 8) & 255, ms & 255], p = [0, 0, 0].map((_, c) => q(at[0].getComponent(c), FINE / 2)); for (const v of p) out.push((v >> 8) & 255, v & 255);
  // Each step is measured from where the letters have got to, so nothing adds up to being off.
  const is = p.map((v) => v * 2); for (let i = 1; i < at.length; i++) for (let c = 0; c < 3; c++) { const s = Math.max(-127, Math.min(127, Math.round((at[i].getComponent(c) * FINE - is[c]) / unit))); is[c] += s * unit; out.push(s & 255); }
  return btoa(String.fromCharCode(...out)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
/** The invitation holds the camera at the start. Check the whole recording
 * is there before offering Race, even while the picture is still loading. */
function recording(code: string, at?: THREE.Vector3[]) {
  if (!/^[\w-]{20,1200}$/.test(code)) return null;
  let b: number[];
  try { b = [...atob(code.replace(/-/g, '+').replace(/_/g, '/'))].map(c => c.charCodeAt(0)); }
  catch { return null; }
  const [ed, first, n, unit] = b, time = ((b[4] << 16) | (b[5] << 8) | b[6]) / 1000;
  if (n < 8 || n > 240 || b.length !== 13 + 3 * (n - 1) || !unit || time < 3 || time > 900) return null;
  // The invitation and the saved time must reject the same damaged paths
  // as the race itself. Only a ship in flight needs the actual vectors.
  const s16 = (i: number) => ((b[i] << 24) >> 16) | b[i + 1], s8 = (i: number) => (b[i] << 24) >> 24;
  const point = [s16(7) * 2, s16(9) * 2, s16(11) * 2];
  for (let i = 0, o = 13; i < n; i++) {
    if (i) for (let c = 0; c < 3; c++) point[c] += s8(o++) * unit;
    if (point[0] ** 2 + point[1] ** 2 + point[2] ** 2 >= (9 * FINE) ** 2) return null;
    at?.push(new THREE.Vector3(point[0] / FINE, point[1] / FINE, point[2] / FINE));
  }
  return { ed, first, time };
}
/** Invited flights keep their time across editions. A personal best belongs to one course. */
export function timeOf(code: string, edition?: number): number | null {
  const data = recording(code);
  return data && (edition === undefined || data.ed === (edition & 255)) ? data.time : null;
}
/** Read one back. Anything that is not a flight gives nothing; one round an older way keeps its time and no more. */
export function unpack(code: string, name: string, way: Way, edition: number): Rival | null {
  const at: THREE.Vector3[] = [], data = recording(code, at);
  if (!data) return null;
  const { ed, first, time } = data;
  if (ed !== (edition & 255) || first >= way.gates.length) return new Rival(name, time, 0, [], way);
  return new Rival(name, time, first, at, way);
}
