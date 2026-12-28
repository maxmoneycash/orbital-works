/**
 * The way out: from low over the Earth past the Moon and every planet that lies further on, to where
 * the Sun is a star among the others and NASA's pictures begin (line.ts). One flight without a cut.
 * The planets are where they are today (heavens.ts), as large as they are, and as far apart; she
 * swings round each of them onto the way to the next. Only her speed is made up: on every leg she
 * goes faster in proportion to what is left behind and slows in proportion to what is ahead, which
 * is what makes four billion kilometres pass in a minute and a half.
 *
 * Kilometres from the middle of the Earth, in the globe's own directions. Drawn by the tracker's
 * renderer in place of the globe, every planet by itself (ball.ts), and Starship last (lead.ts).
 */
import * as THREE from 'three';
import { computeMoonEcliptic } from '../astro/moon-core';
import { AU, BALLS, LIGHT, NORTH, seen, toward, unsure, type BodyId } from './heavens';
import { Ball, type Look } from './ball';
import { glow, type Lead } from './lead';
import { DUST_F, DUST_V, SKY_F, SKY_V } from './line';
import { afterVisible } from './visible-time';

const { clamp, lerp, smoothstep } = THREE.MathUtils;
const LENS = 46, MAPS = '/textures/';
const LOOKS: Partial<Record<BodyId, Look & { shine: [number, number, number] }>> = {
  earth: { kind: 'earth', flat: 0.0034, map: `${MAPS}earth/color.webp`, high: `${MAPS}earth/displacement.webp`, night: `${MAPS}earth/night.webp`, cloud: `${MAPS}earth/clouds.webp`, bump: 1.2, air: [0.22, 0.50, 1.0], reach: 0.012, shine: [0.35, 0.55, 0.9] },
  moon: { kind: 'moon', map: `${MAPS}moon/color.webp`, high: `${MAPS}moon/displacement.webp`, bump: 7, shine: [0.55, 0.54, 0.52] },
  mars: { kind: 'mars', flat: 0.0059, map: `${MAPS}mars/color.webp`, high: `${MAPS}mars/displacement.webp`, bump: 5, air: [0.86, 0.62, 0.44], reach: 0.010, calm: 0.30, shine: [0.8, 0.42, 0.24] },
  jupiter: { kind: 'gas', flat: 0.0649, map: `${MAPS}jupiter/color.webp`, air: [0.72, 0.74, 0.80], reach: 0.004, shine: [0.8, 0.66, 0.5] },
  saturn: { kind: 'gas', flat: 0.0980, map: `${MAPS}saturn/color.webp`, air: [0.86, 0.80, 0.62], reach: 0.004, rings: 'saturn', calm: 0.12, shine: [0.8, 0.7, 0.48] },
  uranus: { kind: 'ice', flat: 0.0229, map: `${MAPS}uranus/color.webp`, air: [0.62, 0.86, 0.90], reach: 0.010, rings: 'uranus', shine: [0.5, 0.78, 0.82] },
  neptune: { kind: 'ice', flat: 0.0171, map: `${MAPS}neptune/color.webp`, air: [0.34, 0.56, 0.98], reach: 0.010, calm: 0.18, shine: [0.25, 0.42, 0.85] },
};
/** How she takes each: how near, in its radii; on which side it is, when the way does not bend (left and over her); how unhurried; how far from the middle of the view its edge is kept, radians; and the seconds the way there takes. */
const TAKES: { id: BodyId; near: number; side: [number, number]; calm: number; glance: number; secs: number }[] = [
  { id: 'earth', near: 1.35, side: [0, 0], calm: 0.30, glance: 9, secs: 0 }, { id: 'moon', near: 1.85, side: [0.9, 0.35], calm: 0.42, glance: 0.06, secs: 15 }, { id: 'mars', near: 1.9, side: [-0.9, 0.3], calm: 0.42, glance: 0.04, secs: 12 },
  { id: 'jupiter', near: 1.9, side: [0.9, 0.2], calm: 0.36, glance: 0.02, secs: 11 }, { id: 'saturn', near: 3.0, side: [-0.7, 0.7], calm: 0.36, glance: 0.10, secs: 11 }, { id: 'uranus', near: 2.2, side: [0.9, -0.3], calm: 0.44, glance: 0.05, secs: 9 }, { id: 'neptune', near: 1.8, side: [-0.9, 0.3], calm: 0.42, glance: 0.04, secs: 9 },
];
/** Where the first of the pictures is, in the sky, and as far as it is flown toward here. */
const ON = { ra: 138.3, dec: -69.72, km: 60 * AU, secs: 7 };

const SUN_V = /* glsl */ `uniform vec4 uAt; varying vec2 vP; void main() { vP = position.xy; gl_Position = vec4(uAt.xy + position.xy * uAt.zw, 0., 1.); }`;
/** size: of its disc, in this square's halves. */
const SUN_F = /* glsl */ `varying vec2 vP; uniform float uDisc, uK, uFar; void main() {
  float r = length(vP), e = smoothstep(1., .55, r), disc = smoothstep(uDisc * 1.12, uDisc * .9, r), halo = .020 / (r * r + .0035) * .16 + .34 * exp(-r * 6.5) + .10 * exp(-r * 2.4), a = atan(vP.y, vP.x);
  float ray = pow(abs(cos(a * 3. + .4)), 700.) * .13 * exp(-r * 6.) + exp(-abs(vP.y) * 90.) * .10 * exp(-abs(vP.x) * 2.6); vec3 c = mix(vec3(1., .93, .82), vec3(.95, .97, 1.), uFar); gl_FragColor = vec4(c * (disc * 3. + (halo + ray) * e) * uK, 0.); }`;

export interface Reading { /** From the Earth, km; her speed, km/s; what a signal takes, s; how well she can be placed, km. */ km: number; speed: number; light: number; unsure: number; /** What she is at, and how close to it: 0 to 1. */ at: BodyId | null; near: number }
export interface OutEvents { /** Along the strip: 1 is the Earth, 2 the Moon, 4 where the pictures begin. */ onMove(k: number): void; /** What she is passing, or nothing. */ onPass(id: BodyId | null): void }
interface Stop { id: BodyId | 'on'; c: THREE.Vector3; r: number; /** Where the way meets the round she makes of it, and where it leaves that; the axis she turns about, and how far. */ on: THREE.Vector3; off: THREE.Vector3; axis: THREE.Vector3; turn: number; /** How large the thing is, as far as speed goes. */ a: number; calm: number; glance: number; near: number; /** Seconds that takes; and how much faster she goes in the middle of it, where it is night. */ secs: number; dash: number }
interface Leg { u: THREE.Vector3; long: number; from: number; span: number; secs: number; way: Float32Array }
const N = 256;

export class Out {
  readonly cam = new THREE.PerspectiveCamera(LENS, 1, 0.02, 400); on = false; readonly ready: Promise<void>;
  readonly now: Reading = { km: 0, speed: 0, light: 0, unsure: 0, at: null, near: 0 };
  private stops: Stop[] = []; private legs: Leg[] = []; private balls = new Map<string, Ball>(); private scene = new THREE.Scene(); private one = new THREE.Scene();
  private sky: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>; private sun: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>; private veil: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>; private dust: THREE.LineSegments<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private sunAt = new THREE.Vector3(); /** Where she is: which leg, and how long into it. */ private leg = 0; private t = 0; private time = 0; private pos = new THREE.Vector3(); private dir = new THREE.Vector3(0, 0, -1); private view = new THREE.Quaternion(); private up = NORTH.clone(); private head = new THREE.Quaternion(); private nose = new THREE.Quaternion(); private bank = 0; private push = 0; private drift = new THREE.Vector3(); private w = 1; private h = 1; private began = false; private passing: BodyId | null | undefined = undefined; private done: (() => void) | null = null; private ended = false;
  /** A hand on her: to the side and up, -1 to 1; and how far that has carried her. She comes back by herself. */
  steer = { x: 0, y: 0, boost: false }; private off = { x: 0, y: 0 }; private look = { x: 0, y: 0, tx: 0, ty: 0 }; private haste = 1;

  constructor(private readonly renderer: THREE.WebGLRenderer, stars: Promise<THREE.Texture>, private readonly lead: Lead, /** How the sky hangs (app.ts). */ private readonly turned: THREE.Quaternion, private readonly lite: boolean, private readonly calm: boolean, private readonly events: OutEvents) {
    const blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); blank.needsUpdate = true;
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), new THREE.ShaderMaterial({ vertexShader: SKY_V, fragmentShader: SKY_F, side: THREE.BackSide, depthTest: false, depthWrite: false, uniforms: { tSky: { value: blank }, uGain: { value: 1 } } })); this.sky.frustumCulled = false; this.sky.renderOrder = -10;
    const add = { transparent: true, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor } as const, sun = () => { const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ vertexShader: SUN_V, fragmentShader: SUN_F, ...add, uniforms: { uAt: { value: new THREE.Vector4() }, uDisc: { value: 0.02 }, uK: { value: 1 }, uFar: { value: 0 } } })); m.frustumCulled = false; return m; };
    this.sun = sun(); this.sun.renderOrder = -5; this.veil = sun();
    const n = lite ? 1440 : 2160, at = new Float32Array(n * 6), end = new Float32Array(n * 2); let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647; for (let i = 0; i < n; i++) { const p = [rnd(), rnd(), rnd()]; at.set([...p, ...p], i * 6); end[i * 2 + 1] = 1; } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(at, 3)); g.setAttribute('end', new THREE.BufferAttribute(end, 1));
    this.dust = new THREE.LineSegments(g, new THREE.ShaderMaterial({ vertexShader: DUST_V, fragmentShader: DUST_F, ...add, uniforms: { uEye: { value: new THREE.Vector3() }, uMove: { value: new THREE.Vector3() }, uK: { value: 0 }, uBox: { value: 9 } } })); this.dust.frustumCulled = false;
    this.scene.add(this.sky, this.sun); this.one.add(this.veil, this.dust);
    for (const [id, look] of Object.entries(LOOKS)) { const b = BALLS[id as keyof typeof BALLS]; this.balls.set(id, new Ball(look, toward(b.ra, b.dec), lite)); }
    // Start loading the launch view during ascent, before the pad hands over.
    const loaded = Promise.all([
      stars.then(t => { this.sky.material.uniforms.tSky.value = t; }),
      lead.ready,
      this.balls.get('earth')!.load(renderer),
    ]).then(() => {});
    // The maps pause with the tab. Give them the same visible-time budget
    // even if the visitor switches away in the middle of ascent.
    this.ready = new Promise<void>((resolve, reject) => {
      const cancel = afterVisible(document, 4000, resolve);
      loaded.then(resolve, reject).finally(cancel);
    });
  }

  // ── The way, as it lies today ──
  /** Every corner of it, rounded: found by going to and fro, since where she leaves one place depends on where the next is passed. */
  chart(ms = Date.now()) {
    const { lambda, beta, distKm } = computeMoonEcliptic(moonEpoch(ms)), e = 23.4393 * Math.PI / 180, X = Math.cos(beta) * Math.cos(lambda), Y = Math.cos(beta) * Math.sin(lambda), Z = Math.sin(beta), moon = new THREE.Vector3(X, Y * Math.sin(e) + Z * Math.cos(e), -(Y * Math.cos(e) - Z * Math.sin(e))).multiplyScalar(distKm);
    this.sunAt = seen('sun', ms); const S = this.stops = TAKES.map((q): Stop => { const r = BALLS[q.id as 'moon'].r, c = q.id === 'earth' ? new THREE.Vector3() : q.id === 'moon' ? moon : seen(q.id as 'mars', ms); return { id: q.id, c, r, on: c.clone(), off: c.clone(), axis: NORTH.clone(), turn: 0, a: 2.2 * r, calm: q.calm, glance: q.glance, near: q.near, secs: 0, dash: 0 }; });
    const last = S[S.length - 1], end = last.c.clone().addScaledVector(toward(ON.ra, ON.dec), ON.km); S.push({ id: 'on', c: end, r: 1e5, on: end.clone(), off: end.clone(), axis: NORTH.clone(), turn: 0, a: 6 * AU, calm: 1.2, glance: 0, near: 1, secs: 0, dash: 0 });
    // She goes round each of them as a string goes round a pulley: in along a line that just touches a circle about it, round that, and off along the next.
    const way = (i: number) => S[i + 1].on.clone().sub(S[i].off).normalize(); for (let n = 0; n < 9; n++) { S[0].off.copy(way(0)).multiplyScalar(S[0].near * S[0].r); for (let i = 1; i < S.length - 1; i++) {
      const s = S[i], a = way(i - 1), b = way(i), bend = a.angleTo(b), k = smoothstep(bend, 0.04, 0.3), right = a.clone().cross(NORTH).normalize(), up = right.clone().cross(a).normalize(), [x, y] = TAKES[i].side, axis = a.clone().cross(b); if (axis.lengthSq() > 0) axis.normalize(); if (k < 1) axis.multiplyScalar(k).addScaledVector(up, x * (1 - k)).addScaledVector(right, -y * (1 - k)); axis.addScaledVector(a, -axis.dot(a)).normalize();
      s.axis.copy(axis); s.turn = bend; const R = s.near * s.r; s.on.copy(s.c).addScaledVector(axis.clone().cross(a), -R); s.off.copy(s.c).addScaledVector(axis.clone().cross(b), -R); s.dash = 1.5 * smoothstep(bend, 1, 2.2); s.secs = (bend * R) / (s.calm * s.a) / (1 + s.dash / 2);
    } }
    this.legs = S.slice(0, -1).map((s, i): Leg => {
      const o = S[i + 1], long = s.off.distanceTo(o.on), from = Math.log(s.a / (long + o.a)), span = Math.log((long + s.a) / o.a) - from, secs = i + 1 < TAKES.length ? TAKES[i + 1].secs : ON.secs, up = (u: number) => glide(u / 0.34) * glide((1 - u) / 0.52); let B = 0; for (let k = 0; k < N; k++) B += up((k + 0.5) / N) / N;
      // How fast, in e-foldings a second: unhurried at either end, and as fast between as it takes.
      const slow = (u: number) => lerp(s.calm, o.calm, glide(u)), top = (span / secs - (s.calm + o.calm) / 2) / B, sum = new Float32Array(N + 1); for (let k = 0; k < N; k++) sum[k + 1] = sum[k] + ((slow((k + 0.5) / N) + Math.max(0, top) * up((k + 0.5) / N)) * secs) / N; const fix = span / sum[N]; for (let k = 0; k <= N; k++) sum[k] *= fix;
      return { u: way(i), long, from, span, secs, way: sum };
    });
  }
  /** How far along a leg she is, km, so many seconds into it. */
  private along(i: number, t: number) { const L = this.legs[i], q = clamp(t / L.secs, 0, 1) * N, k = Math.min(N - 1, Math.floor(q)), e = Math.exp(L.from + lerp(L.way[k], L.way[k + 1], q - k)); return clamp(((L.long + this.stops[i + 1].a) * e - this.stops[i].a) / (1 + e), 0, L.long); }
  /** Where she is so many seconds after setting out on a leg, and which way she is going there: first along it, and then round what is at the end of it. */
  private place(i: number, t: number, out: THREE.Vector3, dir: THREE.Vector3) {
    const L = this.legs[i], b = this.stops[i + 1]; if (t <= L.secs || !b.secs) { dir.copy(L.u); out.copy(this.stops[i].off).addScaledVector(L.u, this.along(i, t)); return; }
    const q = clamp((t - L.secs) / b.secs, 0, 1); dir.copy(L.u).applyAxisAngle(b.axis, (b.turn * (q + b.dash * (q / 2 - Math.sin(2 * Math.PI * q) / (4 * Math.PI)))) / (1 + b.dash / 2)); out.crossVectors(b.axis, dir).multiplyScalar(-b.near * b.r).add(b.c); dir.normalize();
  }
  private lasts(i: number) { return this.legs[i].secs + this.stops[i + 1].secs; }
  /** Seconds from the Earth to the pictures, if nobody hurries her. */
  get long() { return this.legs.reduce((s, _, i) => s + this.lasts(i), 0); }

  // ── Coming and going ──
  size(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.cam.aspect = w / h;
    // A phone sees much less of each sphere of dust than a wide screen.
    const count = Math.min(1, 0.65 / this.cam.aspect);
    this.dust.geometry.setDrawRange(0, 2 * Math.round(count * this.dust.geometry.attributes.position.count / 2));
  }
  private reconnected = false;
  private reconnect = () => { this.reconnected = true; };
  /** From here on: the Earth, or whichever she is to set out from. */
  enter(from = 'earth') {
    this.chart(); this.way = null; this.hurry = 0; this.haste = 1; this.homeView = false;
    this.size(innerWidth, innerHeight); this.on = true; this.ended = false;
    this.leg = Math.max(0, this.stops.findIndex((s) => s.id === from));
    this.t = 0; this.began = false; this.passing = undefined;
    this.steer = { x: 0, y: 0, boost: false }; this.off = { x: 0, y: 0 }; this.time = 0;
    // Back can arrive before the first draw. The return path needs a real
    // departure position and view even then, as do the flight instruments.
    this.fly(0); this.pose(0, false); this.report();
    globalThis.addEventListener?.('online', this.reconnect);
    void this.fetch();
  }
  /** On, past all of them. Done once the last is behind her and the pictures are ahead; false if somebody goes elsewhere first. */
  sail(): Promise<boolean> { return new Promise((done) => { this.done = () => { const all = this.ended; this.done = null; done(all); }; if (this.ended) this.done(); }); }
  halt() { this.done?.(); this.hurry = 0; }
  /** Somebody would rather be there already: past whatever is left of it in a few seconds. */
  rush(): Promise<boolean> { const left = this.legs.reduce((s, _, i) => s + (i > this.leg ? this.lasts(i) : 0), this.lasts(this.leg) - this.t); this.homeView = false; this.hurry = Math.max(1, left / 3.4); return this.sail(); }
  private homeView = false;
  get atHome() { return this.homeView; }
  private hurry = 0; private way: { t: number; from: THREE.Vector3; view: THREE.Quaternion; fov: number; to: { p: THREE.Vector3; q: THREE.Quaternion; fov: number }; done: () => void } | null = null;
  /** Where space sees the Earth from, far out: km from it, how the view lies, and how wide it is (app.ts). */
  homeward: () => { p: THREE.Vector3; q: THREE.Quaternion; fov: number } = () => ({ p: new THREE.Vector3(0, 0, 3e6), q: new THREE.Quaternion(), fov: LENS });
  /** Round, and back to where the Earth is a dot in the middle: there the globe's own scene takes over. */
  home(): Promise<void> {
    if (this.homeView) return Promise.resolve();
    this.way?.done();
    return new Promise((done) => {
      this.way = { t: 0, from: this.pos.clone(), view: this.view.clone(), fov: this.cam.fov, to: this.homeward(), done: () => { this.way = null; done(); } };
      if (this.calm) this.way.t = 1;
    });
  }
  leave() {
    globalThis.removeEventListener?.('online', this.reconnect);
    this.reconnected = false;
    this.on = false; this.halt(); this.way?.done(); this.releaseMaps();
  }
  releaseMaps() {
    this.shone = false;
    for (const b of this.balls.values()) b.drop();
  }
  restoreMaps() { if (this.on) void this.fetch(); }
  /** During a flyby the body alongside us has its own title. Between them,
   * give the instruments the next destination and its range from the ship. */
  get next() {
    const stop = this.stops[this.leg + 1];
    return stop && stop.id !== 'on' ? { id: stop.id, km: stop.c.distanceTo(this.pos) } : null;
  }
  /** The maps of what is next, in good time; and what is behind her gives its own back. */
  private async fetch() {
    if (this.renderer.getContext().isContextLost()) return;
    const i = this.leg, reconnect = this.reconnected;
    this.reconnected = false;
    for (const [id, ball] of this.balls) {
      if (this.stops.findIndex(s => s.id === id) < i) ball.drop();
    }
    for (const stop of this.stops.slice(i, i + 3)) {
      if (!this.on || i !== this.leg || this.renderer.getContext().isContextLost()) break;
      await this.balls.get(stop.id)?.load(this.renderer, reconnect);
    }
  }

  // ── Every frame ──
  frame(dt: number) {
    if (this.w !== innerWidth || this.h !== innerHeight) this.size(innerWidth, innerHeight);
    dt = clamp(dt, 0, 0.5);
    if (this.homeView && !this.way) { this.draw(dt); return; }
    if (this.way) { this.time += dt; this.turnBack(dt); this.draw(dt); this.report(); return; }
    // On slow devices advance steering and the bank through each bend in
    // small steps. Only the final pose needs textures or a rendered frame.
    const first = this.leg, steps = Math.max(1, Math.ceil(dt / 0.05)), step = dt / steps;
    for (let i = 0; i < steps; i++) {
      this.time += step;
      this.haste += ((this.hurry || (this.steer.boost ? 2.4 : 1)) - this.haste) * (1 - Math.exp(-step * 3));
      if (!this.ended) {
        this.t += step * this.haste;
        while (this.t >= this.lasts(this.leg)) {
          if (this.leg === this.legs.length - 1) {
            this.t = this.lasts(this.leg);
            this.ended = true;
            this.done?.();
            break;
          }
          this.t -= this.lasts(this.leg);
          this.leg++;
        }
      }
      this.fly(step);
      this.pose(step, i + 1 === steps);
    }
    // Coalesce reconnects until this scene is visible again. Never
    // restart maps for planets we have already passed.
    if (first !== this.leg || (this.reconnected && !document.hidden)) void this.fetch();
    this.draw(dt);
    this.report();
  }
  private turnBack(dt: number) {
    const H = this.way!; H.t = Math.min(1, H.t + dt / 1.7); const e = glide(H.t), a = Math.log(H.from.length()), b = Math.log(H.to.p.length()), d = V1.copy(H.from).normalize().lerp(V2.copy(H.to.p).normalize(), e).normalize(); this.pos.copy(d).multiplyScalar(Math.exp(lerp(a, b, e))); this.view.copy(H.view).slerp(H.to.q, glide(H.t * 1.5)); this.cam.fov = lerp(H.fov, H.to.fov, e); this.cam.quaternion.copy(this.view); this.cam.updateProjectionMatrix(); this.cam.updateMatrixWorld(); this.cam.matrixWorldInverse.copy(this.cam.matrixWorld).invert(); this.now.near = 0; this.now.at = null; this.lead.group.visible = false;
    this.drift.addScaledVector(d, -9 * dt); const U = this.dust.material.uniforms; U.uEye.value.copy(this.drift); U.uMove.value.copy(d).multiplyScalar(-0.5 * Math.sin(Math.PI * H.t)); U.uK.value = 0.4 * Math.sin(Math.PI * H.t); if (H.t >= 1) { this.homeView = true; H.done(); }
  }
  private fly(dt: number) {
    const all = this.lasts(this.leg), t0 = Math.max(0, this.t - 0.05), t1 = Math.min(all, this.t + 0.05); this.place(this.leg, t0, V1, this.dir); this.place(this.leg, t1, V2, this.dir); this.now.speed = (V1.distanceTo(V2) / Math.max(0.02, t1 - t0)) * this.haste; this.place(this.leg, this.t, this.pos, this.dir);
    // A hand carries her to the side, as far as there is room; let go, she comes back.
    const s = this.steer, k = 1 - Math.exp(-dt * (s.x || s.y ? 1.7 : 0.9)); this.off.x += (s.x - this.off.x) * k; this.off.y += (s.y - this.off.y) * k; const near = this.nearest(), right = V1.copy(this.dir).cross(this.up).normalize(), up = V2.copy(right).cross(this.dir), room = Math.min(near.d - near.s.r * 1.25, near.d * 0.55); this.pos.addScaledVector(right, this.off.x * room * 0.8).addScaledVector(up, this.off.y * room * 0.8);
  }
  /** The place she is nearest to, for its size. */
  private nearest() { let best = this.stops[0], d = Infinity, k = Infinity; for (const s of this.stops) { if (s.id === 'on') continue; const e = s.c.distanceTo(this.pos), q = e / s.r; if (q < k) { k = q; best = s; d = e; } } return { s: best, d, k }; }
  private pose(dt: number, final: boolean) {
    const tall = this.cam.aspect < 1, near = this.nearest(), to = V1.copy(near.s.c).sub(this.pos).normalize(), cos = to.dot(this.dir), close = 1 - smoothstep(Math.log(near.k), Math.log(3.2), Math.log(26));
    // The view turns after what she passes, just as far as it takes to keep a good part of it on the screen; once it is well behind her, it lets go.
    const ang = Math.acos(clamp(cos, -1, 1)), size = Math.asin(Math.min(1, 1 / near.k)), g = clamp(ang - size - near.s.glance * (tall ? 0.45 : 1), 0, 1.25) * close * (1 - smoothstep(ang, 1.75, 2.75));
    this.now.near = close; this.now.at = close > 0.02 ? (near.s.id as BodyId) : null;
    // Up is off the plane the planets go round in; close to one, a little toward its own north.
    if (Math.abs(this.dir.dot(NORTH)) < 0.97) this.up.lerp(NORTH, 1 - Math.exp(-dt * 1.2)).normalize();
    // From the side that what she passes is not on.
    if (close > 0.05) this.side += (Math.sign(V3.crossVectors(this.dir, to).dot(this.up)) - this.side) * (1 - Math.exp(-dt * 1.6));
    // She is seen from behind, a little from one side and from above; setting out, the view goes once round her, back to the Earth she leaves.
    const L = this.look; L.x += (L.tx - L.x) * (1 - Math.exp(-dt * 3)); L.y += (L.ty - L.y) * (1 - Math.exp(-dt * 3)); const t = this.leg === 0 ? this.t : 99, /* (Out of the launch she is close, seen from her side and below: from there it goes on.) */ from = 1 - glide(t / 2.6), back = this.calm ? 0 : 2.72 * glide((t - 0.9) / 3.0) * (1 - glide((t - 5.4) / 3.4)), sway = this.calm ? 0 : 1, yaw = back + 0.20 * this.side + 0.07 * sway * Math.sin(this.time * 0.13) - L.x * 0.4 - this.off.x * 0.10 + 0.37 * from, pitch = -0.31 * from - 0.11 * (1 - back / 2.72) + 0.03 * sway * Math.sin(this.time * 0.17) + L.y * 0.3 - 0.05 * (back / 2.72);
    const f = V2.copy(this.dir); if (g > 0.001) f.applyAxisAngle(V3.crossVectors(this.dir, to).normalize(), g); const m = M.lookAt(ZERO, f, this.up), q = Q.setFromRotationMatrix(m).multiply(Q2.setFromEuler(E.set(pitch, yaw, 0, 'YXZ'))); if (!this.began) this.view.copy(q); else this.view.slerp(q, 1 - Math.exp(-dt * (3.4 + 3 * close)));
    // Her engines burn hardest where there is most to do.
    const L0 = this.legs[this.leg], u = this.t / L0.secs, burn = this.ended ? 1 : clamp(glide(u / 0.2) * (1 - 0.75 * glide((u - 0.55) / 0.4)), 0, 1) * 0.86 + 0.14; this.push += ((this.calm ? 0.3 : Math.max(burn, this.leg === 0 && u < 0.3 ? 0.8 : 0, this.steer.boost ? 1 : 0)) - this.push) * (1 - Math.exp(-dt * 2)); this.cam.fov = (tall ? 58 : LENS) + (this.calm ? 0 : 9 * this.push * clamp(this.now.speed / LIGHT, 0, 1)); this.cam.quaternion.copy(this.view); this.cam.updateProjectionMatrix(); this.cam.updateMatrixWorld(); this.cam.matrixWorldInverse.copy(this.cam.matrixWorld).invert();
    // Starship: where she sits on the screen, and which way she points.
    const S = this.lead.group, was = this.head.clone(); this.head.setFromRotationMatrix(M.lookAt(ZERO, this.dir, this.up)); if (!this.began) this.nose.copy(this.head); else this.nose.slerp(Q.copy(this.head).multiply(Q2.setFromEuler(E.set(this.off.y * 0.16 + this.steer.y * 0.12, -this.off.x * 0.10 - this.steer.x * 0.22, 0, 'YXZ'))), 1 - Math.exp(-dt * 4)); S.quaternion.copy(this.nose); const turn = E.setFromQuaternion(was.invert().multiply(this.head), 'YXZ').y / Math.max(dt, 1e-3); this.bank += (clamp(turn * 1.1 - this.steer.x * 0.75, -0.95, 0.95) - this.bank) * (1 - Math.exp(-dt * 2.4));
    // The title and all three instruments stack below the ship on phones.
    const d = 1.5, half = Math.tan((this.cam.fov * Math.PI) / 360) * d, bob = this.calm ? 0 : 1;
    const x = ((tall ? 0.04 : 0.10) - 0.18 * from + this.off.x * 0.34) * half * this.cam.aspect + 0.02 * bob * Math.sin(this.time * 0.5);
    const height = tall ? -0.11 - 0.03 * from : -0.30 - 0.20 * from;
    const y = (height + this.off.y * 0.24 + 0.10 * (back / 2.72)) * half + 0.014 * bob * Math.sin(this.time * 0.7);
    S.position.set(x, y, -d - 0.12 * this.push).applyQuaternion(this.view);
    S.scale.setScalar(tall ? 5.6 * (1 + 1.65 * from) : 8.6 * (1 + 1.3 * from));
    if (from > 0) S.quaternion.multiply(Q.setFromAxisAngle(FORE, 2.5 * from)); S.visible = true; this.began = true;
    const sun = V1.copy(this.sunAt).sub(this.pos).normalize(); if (final && (near.k < 60 || !this.shone)) { const l = LOOKS[near.s.id as BodyId]; if (l) { this.shone = true; this.lead.in(`out-${near.s.id}`, glow(l.shine, 0.9)); } } this.lead.update(dt, this.push, this.bank, sun, ZERO, 1.2);
    // Give acceleration some visible range all the way to the outer planets.
    const speed = clamp(Math.log1p(this.now.speed / 3000) / 13, 0, 1);
    const v = this.calm ? 0 : 0.4 + (2 + 8 * speed) * this.push;
    this.drift.addScaledVector(this.dir, v * dt);
    for (const c of ['x', 'y', 'z'] as const) this.drift[c] %= 900;
    const U = this.dust.material.uniforms;
    U.uEye.value.copy(this.drift);
    U.uMove.value.copy(this.dir).multiplyScalar(v * 0.055);
    U.uK.value = (0.08 + 0.48 * speed) * (1 - 0.85 * close);
  }
  private shone = false; private side = 1;
  private draw(dt: number) {
    const r = this.renderer, cam = this.cam, was = { tone: r.toneMapping, exp: r.toneMappingExposure }, high = this.h * r.getPixelRatio(); r.toneMapping = THREE.NoToneMapping; r.setRenderTarget(null);
    // The sky brightens as the Sun's glare is left behind.
    const sunward = V1.copy(this.sunAt).sub(this.pos), far = sunward.length(); sunward.normalize(); this.sky.quaternion.copy(this.turned); this.sky.material.uniforms.uGain.value = lerp(1.7, 3.2, smoothstep(far / AU, 1.2, 26));
    // The Sun: as large as it is, in a glare as strong as its light; behind a planet, not there.
    let open = 1; for (const [id, b] of this.balls) { const s = this.stops.find((q) => q.id === id)!; void b; const e = V2.copy(s.c).sub(this.pos), d = e.length(), a = Math.asin(Math.min(1, s.r / d)), o = e.divideScalar(d).angleTo(sunward); open *= smoothstep(o, a * 0.985, a * 1.02 + 0.004); }
    const p = V2.copy(sunward).multiplyScalar(10).applyMatrix4(cam.matrixWorldInverse), front = p.z < 0, half = Math.tan((cam.fov * Math.PI) / 360), sx = p.x / -p.z / half / cam.aspect, sy = p.y / -p.z / half, size = 1.0 * Math.pow(AU / far, 0.34), disc = 696_000 / far / half / size; for (const [m, k] of [[this.sun, 1], [this.veil, 0.30]] as const) { m.visible = front; const u = m.material.uniforms; u.uAt.value.set(sx, sy, (size * (k < 1 ? 1.7 : 1)) / cam.aspect, size * (k < 1 ? 1.7 : 1)); u.uDisc.value = k < 1 ? 0 : Math.max(disc, 0.004); u.uK.value = (k < 1 ? 0.30 * open : 1) * clamp(Math.pow(AU / far, 0.25) * 1.05, 0.28, 1.2); u.uFar.value = clamp(far / AU / 20, 0, 1); }
    r.clear(); r.render(this.scene, cam);
    const all = this.stops.filter((s) => this.balls.has(s.id as string)).map((s) => ({ s, d: s.c.distanceTo(this.pos) })).sort((a, b) => b.d - a.d);
    for (const { s, d } of all) { const b = this.balls.get(s.id as string)!; if (d / s.r > 9e3) { b.mesh.visible = false; continue; } if (b.see(cam, V1.copy(s.c).sub(this.pos).divideScalar(s.r), V2.copy(this.sunAt).sub(s.c).normalize(), high, dt, this.time)) { r.autoClear = false; r.render(b.mesh, cam); } }
    r.render(this.one, cam); r.toneMapping = was.tone; r.toneMappingExposure = was.exp; this.lead.draw(cam);
  }
  private report() {
    const n = this.now; n.km = this.pos.length(); n.light = n.km / LIGHT; n.unsure = unsure(n.km); const id = n.near > 0.12 ? n.at : null; if (id !== this.passing) { this.passing = id; this.events.onPass(id); }
    const [e, m] = this.stops, k = this.leg === 0 ? 1 + smoothstep(Math.log(n.km / e.r), Math.log(2), Math.log(m.c.length() / e.r)) : 2 + (2 * (this.leg - 1 + this.t / this.lasts(this.leg))) / (this.legs.length - 1); this.events.onMove(Math.min(4, k));
  }
  /** Looked round with the mouse: -1 to 1 each way. */
  lean(x: number, y: number) { this.look.tx = clamp(x, -1, 1); this.look.ty = clamp(-y, -1, 1); }
}
const glide = (t: number) => { t = clamp(t, 0, 1); return t * t * t * (t * (6 * t - 15) + 10); }, FORE = new THREE.Vector3(0, 0, 1);
const V1 = new THREE.Vector3(), V2 = new THREE.Vector3(), V3 = new THREE.Vector3(), ZERO = new THREE.Vector3(), Q = new THREE.Quaternion(), Q2 = new THREE.Quaternion(), M = new THREE.Matrix4(), E = new THREE.Euler();
/** Unix ms as the tracker's clock has it: a year in two figures, and the day of it. */
function moonEpoch(ms: number) { const d = new Date(ms), y = d.getUTCFullYear(); return (y % 100) * 1000 + (ms - Date.UTC(y, 0, 1)) / 86_400_000 + 1; }
