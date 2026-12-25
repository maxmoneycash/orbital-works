/**
 * Exploring one of Roman's pictures.
 *
 * It opens on the picture exactly as released, then the picture opens into a
 * place. From there the camera always circles something: drag to go round it,
 * scroll to go closer or further, choose anything inside the ring of light and
 * Starship takes you there. Or take the controls and fly: through the rings,
 * against the clock and whoever flew it before.
 */
import * as THREE from 'three';
import { Gas } from './gas';
import { Crowd } from './crowd';
import { Sky, settle } from './stars';
import { Galaxies, Closeups } from './galaxies';
import { Glare } from './glare';
import { Ring } from './ring';
import { Ship, Ghost, LENGTH } from './ship';
import { Way, Lap, Rival, type Gate, type News } from './lap';
import { Rings } from './rings';
import { loadPlace, loadNear, letGo, bitmap, file, type PlaceData } from './load';
import type { PlaceDef } from './places';

export type Stage = 'loading' | 'picture' | 'arriving' | 'explore' | 'fly';
/** Something chosen: one of the finds, a star, a galaxy, or just a spot in space. */
export interface Thing { kind: 'find' | 'star' | 'galaxy' | 'spot' | 'home'; id: string; /** Which one, brightest or largest first. */ n: number; p: THREE.Vector3; /** Half heights behind the picture's plane. */ deep: number; /** Where in the picture: fractions, from the top left. */ u: number; v: number; color: [number, number, number]; disc?: number; /** From how far off it is best first seen. */ from?: number }
export interface Steer { x: number; y: number; boost: boolean; active: boolean }
export interface Label { id: string; x: number; y: number; on: boolean; near: number }
/** What the screen round the picture needs, every frame. Pixels of the page, from the top left. */
export interface Readout { ring: { x: number; y: number; r: number; alpha: number }; labels: Label[]; hover: { x: number; y: number } | null; /** Light-years across 200 pixels at the anchor. */ span: number; target: { id: string; x: number; y: number; on: boolean; turn: number; ly: number } | null; /** The clock, while a lap is on. */ lap: { t: number; n: number; of: number } | null; /** Where the other ship is on the page. */ rival: { x: number; y: number; on: boolean } | null; travelling: boolean; /** Where that is in Roman's picture, fractions from the top left. */ u: number; v: number; /** The colour of what is chosen, for lines round it. */ hue: string; /** How far the camera stands from it, half heights. */ d: number }
export interface View { at: [number, number, number]; d: number; az: number; el: number; on: string | null }

const EYE = 2.4, LENS = 44, NEAR = 0.02, FAR = 7.5, ARRIVE = 6.4, /** Room before the first ring, half heights. */ RUN_UP = 0.42, /** How much the ship helps toward a ring, 0 to 1. */ HELP = 0.34;
const clamp = THREE.MathUtils.clamp, lerp = THREE.MathUtils.lerp;
const ease = (t: number) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }, glide = (t: number) => { t = clamp(t, 0, 1); return t * t * t * (t * (6 * t - 15) + 10); };
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

const SHOW_F = /* glsl */ `precision highp float; in vec2 v; out vec4 o; uniform sampler2D t; uniform float uFade, uSeed, uOpen, uPunch;
  float grain(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }
  void main() { vec3 c = texture(t, v).rgb; c = sqrt(c / (1. + max(vec3(0.), c - mix(.72, .50, uOpen)) * .9));   // very bright gas rolls off instead of clipping, sooner from inside it
    // Inside there is gas in front of gas, which greys it all a little: a gentle curve gives the darks back.
    c = mix(c, c * c * (3. - 2. * c), uPunch * uOpen);
    o = vec4(c * uFade + (grain(gl_FragCoord.xy + uSeed) - .5) / 200., 1.); }`;

interface Trip { from: { a: THREE.Vector3; d: number; az: number; el: number; fov: number }; to: { a: THREE.Vector3; d: number; az: number; el: number }; hop: number; t: number; T: number; first: boolean; ship: THREE.Vector3 }

export class Voyage {
  readonly renderer: THREE.WebGLRenderer;
  readonly cam = new THREE.PerspectiveCamera(LENS, 1, 0.0015, 60);
  stage: Stage = 'loading';
  place: PlaceDef | null = null;
  /** What the ring is round. */
  chosen: Thing | null = null;
  found = new Set<string>();
  readout: Readout = { ring: { x: 0, y: 0, r: 0, alpha: 0 }, labels: [], hover: null, span: 0, target: null, lap: null, rival: null, travelling: false, u: 0.5, v: 0.5, hue: '#e0a368', d: EYE };
  steer: Steer = { x: 0, y: 0, boost: false, active: false };
  /** Shown or not: the ring of light, and the picture's edge with its ruled light-years. */
  show = { ring: true, frame: false };
  onStage: (s: Stage) => void = () => {};
  /** Something chosen has been reached (or nothing is chosen any more). */
  onArrive: (t: Thing | null) => void = () => {};
  onFind: (id: string) => void = () => {};
  /** Something about the lap: a ring, one missed, the end of it. */
  onLap: (n: News) => void = () => {};

  private gas: Gas; private sky: Sky | null = null; private crowd: Crowd | null = null; private galaxies: Galaxies | null = null; private closeups: Closeups | null = null; private fine: { want: string | null; on: string | null; k: number; ready: Map<string, { map: THREE.Texture; sky: Sky; gain: number } | null> } = { want: null, on: null, k: 0, ready: new Map() }; private glare: Glare | null = null; private data: PlaceData | null = null; private ship = new Ship(); private ring = new Ring();
  private scene = new THREE.Scene(); private back = new THREE.Scene(); private screen: THREE.Mesh<THREE.BufferGeometry, THREE.RawShaderMaterial>;
  private finds: Thing[] = []; private starAt = new Float32Array(0); private sun = new THREE.Vector3(); private env: THREE.Texture | null = null; private tint = new THREE.Color(0.2, 0.2, 0.25);
  // Circling
  private anchor = new THREE.Vector3(); private now = { az: 0, el: 0, d: EYE }; private want = { az: 0, el: 0, d: EYE }; private spin = { az: 0, el: 0 }; private holding = false; private idle = 0; private trip: Trip | null = null; /** How fast the arrival runs: quicker for someone who has seen it. */ private haste = 1; private pan = new THREE.Vector3(); private pointer: { x: number; y: number } | null = null; private hoverAt: Thing | null = null; private hoverWait = 0;
  // Laps
  /** The way round this place, if it has one; and the lap being flown. */
  way: Way | null = null; lap: Lap | null = null; private rings: Rings | null = null; private ghost: Ghost | null = null; private goal = -1; private goalWait = 0; private ringsK = 0; private ghostK = 0; /** Just been through a ring: the ship leaps. */ private kick = 0; private eyes = 1; /** Seconds since the lap ended; she flies herself then. */ private rest = 0; private beside = 0;
  // Flying
  /** Which way is up in flight. Exploring, the picture hangs upright as Roman took it; flying, it is the ground: over its clouds, down into its hollows. Turns the one into the other. */
  private lie = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
  private pos = new THREE.Vector3(); private yaw = 0; private pitch = 0; private rate = { yaw: 0, pitch: 0 }; private speed = 0; private push = 0; private bank = 0; private chase = 0; private eyeAt = new THREE.Vector3(); private lookAt = new THREE.Vector3(); private turn = 1;
  private t = 0; private clock = 0; private open = 0; private fade = 0; private ringK = 0; private frameK = 0; private hue = new THREE.Color(1, 0.75, 0.5); private last = new THREE.Vector3(); private move = new THREE.Vector3();
  private w = 1; private h = 1; private k: number; private slow = 0; private quick = 0; private brisk = 0; /** The screen's own time for a frame. */ private beat = 1 / 60; /** Times it has had to draw coarser: slower each time to try finer again. */ private wary = 0; private dpr = 1; /** Share of the full sharpness, on a machine that cannot keep up with it. */ private res = 1;

  constructor(canvas: HTMLCanvasElement, private lite: boolean, private calm = false) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', alpha: false });
    this.renderer.autoClear = false; this.renderer.toneMapping = THREE.ACESFilmicToneMapping; this.renderer.toneMappingExposure = 1.05;
    this.k = lite ? 0.42 : 0.62; this.gas = new Gas(lite ? 76 : 128); this.gas.mat.uniforms.uFine.value = lite ? 0.42 : 0.30;
    this.screen = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false, uniforms: { t: this.gas.light, uFade: { value: 0 }, uSeed: { value: 0 }, uOpen: { value: 0 }, uPunch: { value: 0 } }, vertexShader: 'in vec3 position; out vec2 v; void main(){ v=position.xy*.5+.5; gl_Position=vec4(position.xy,1.,1.); }', fragmentShader: SHOW_F }));
    this.screen.frustumCulled = false; this.back.add(this.screen); this.scene.add(this.ship.group, this.ship.lights);
  }

  size(w: number, h: number, dpr: number) { this.w = w; this.h = h; this.dpr = dpr; this.cam.aspect = w / h; this.fit(); }
  /** As sharp as the screen, up to as many pixels as a good laptop draws in a few milliseconds; fewer where that is still too many. */
  private fit() { const most = this.lite ? 1.7e6 : 3.3e6; this.renderer.setPixelRatio(Math.min(this.dpr, this.lite ? 2 : 1.75, Math.max(0.75, Math.sqrt(most / (this.w * this.h)))) * this.res); this.renderer.setSize(this.w, this.h, false); this.rescale(); }
  private rescale() { const r = this.renderer.getPixelRatio(); this.gas.size(this.w * r, this.h * r, this.k); this.sky?.size(this.w * r, this.h * r); this.crowd?.size(this.w * r, this.h * r); for (const n of this.fine.ready.values()) n?.sky.size(this.w * r, this.h * r); }

  // ── Arriving ──
  async enter(place: PlaceDef, view: View | null = null, onProgress: (k: number) => void = () => {}, /** Stay on the picture until told: race(), or goOn(). */ hold = false) {
    this.stage = 'loading'; this.onStage('loading'); this.place = place; this.chosen = null; this.found.clear();
    const [d] = await Promise.all([loadPlace(place.id, this.renderer, onProgress), this.ship.ready ? null : this.ship.load().catch((e) => console.warn('starship', e))]);
    if (this.place !== place) { for (const t of [d.gas, d.form, d.more, d.galaxies?.atlas]) t?.dispose(); return; }
    this.clear(); this.data = d; this.gas.use(d); this.glare = d.glare ? new Glare(d.glare, this.gas.mat.uniforms) : null; if (this.glare) this.scene.add(this.glare.mesh);
    const u = this.gas.mat.uniforms, A = d.aspect; u.uEye.value = EYE; this.sun.fromArray(place.look.sun); u.uSun.value.copy(this.sun); u.uFree.value = place.look.free ? 1 : 0; u.uRound.value = place.look.round ?? 1.34;
    this.finds = place.finds.map((f, i) => { const deep = f.z ?? d.finds[i] - (f.before ?? 0.15); return { kind: 'find' as const, id: f.id, n: i, p: this.spot(f.x, f.y, deep), deep, u: f.x, v: f.y, color: this.colorAt(f.x, f.y), from: f.from ?? clamp(3.9 * f.w * A * (EYE + deep) / EYE, 0.055, place.look.near ?? 1.05) }; });
    // Among galaxies every point already has a distance of its own, and in a glow that is stars none is hidden.
    if (!d.galaxies) settle(d.stars, d, d.soft ? 0 : place.look.dense ?? 1.6, this.finds.map((f, i) => ({ u: f.u!, v: f.v!, deep: f.deep, r: Math.min(0.5, f.from!), ball: place.finds[i].ball ? place.finds[i].w * A * 0.6 : 0 })));
    this.sky = new Sky(d, this.gas, this.lite ? 30000 : Infinity, place.look.grow); this.crowd = place.look.crowd ? new Crowd(d, this.gas, place.look.crowd, this.lite ? 18 : 28) : null;
    if (place.lap) { this.way = new Way(place.lap.way.map(([x, y, z]) => this.spot(x, y, z))); this.lap = new Lap(this.way); this.rings = new Rings(this.way, this.gas); this.ghost = new Ghost(this.ship); this.scene.add(this.ghost.group, this.ghost.tail); }
    const cuts = place.finds.map((f, i) => ({ f, t: this.finds[i] })).filter((x) => x.f.cut); this.galaxies = d.galaxies ? new Galaxies(d, this.gas.mat.uniforms, cuts.map(({ f }) => ({ u: f.x + f.cut!.oval[0] * f.w / 2, v: f.y - f.cut!.oval[1] * f.w / 2 * A, r: f.w * A * Math.min(f.cut!.oval[2], f.cut!.oval[3]) * 0.7 }))) : null;
    if (cuts.length) Promise.all(cuts.map(async ({ f, t }) => ({ at: t.p, half: f.w * A * (EYE + t.deep) / EYE, image: await bitmap(file(`${place.id}/${f.id}.webp`)), oval: f.cut!.oval, slope: f.cut!.slope, gain: f.cut!.gain ?? 1.1 }))).then((list) => { if (this.data === d) this.closeups = new Closeups(list); else for (const c of list) c.image.close(); }).catch((e) => console.warn('close-ups', e));
    const n = Math.min(d.stars.n, this.lite ? 30000 : Infinity); this.starAt = new Float32Array(n * 3); for (let i = 0; i < n; i++) { const z = d.stars.at[i * 3 + 2], s = (z + EYE) / EYE; this.starAt[i * 3] = (d.stars.at[i * 3] * 2 - 1) * A * s; this.starAt[i * 3 + 1] = (1 - d.stars.at[i * 3 + 1] * 2) * s; this.starAt[i * 3 + 2] = -z; }
    this.ring.setFrame(A, place.look.rule ?? 0.5); this.env?.dispose(); this.env = this.ship.surround(d, this.renderer); this.scene.environment = this.env; this.rescale();
    // Everything drawn once while the title is still up: the graphics chip gets its programs ready now, not in the first second of the flight.
    this.ship.group.visible = true; u.uOpen.value = 1; this.look(0); if (this.way) { this.rings!.update(1, 0, 0, 99, 1, this.hue); this.ghost!.update(1, (t, o) => this.way!.point(20 + t * 20, o), 1, this.cam.position, this.cam.position); this.ringsK = 0.02; } this.draw(); this.ringsK = 0; this.ghost?.update(0, (_, o) => o, 0, this.pos, this.pos); this.gas.forget(); u.uOpen.value = 0;
    if (view) this.restore(view); else this.begin(); this.held = hold;
  }
  private held = false;
  /** On with the way in. */
  goOn() { this.held = false; }
  /** Bring Roman's full-size picture of a find: its clouds to paint over the coarser ones, its smaller stars, both as the camera gets near. One at a time. */
  private finer(id: string | null) {
    if (this.fine.want === id) return; this.fine.want = id; const d = this.data, place = this.place, f = place?.finds.find((x) => x.id === id && x.near); if (!d || !place || !f) return;
    const had = this.fine.ready.get(f.id); if (had) return; this.fine.ready.set(f.id, null);
    loadNear(place.id, f.id).then(({ image, stars }) => {
      if (this.data !== d) { image.close(); return; } const t = new THREE.Texture(image as unknown as HTMLImageElement); t.flipY = false; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 4; t.needsUpdate = true; letGo(t); this.renderer.initTexture(t); const sky = new Sky({ ...d, stars }, this.gas), r = this.renderer.getPixelRatio(), from = this.finds.find((x) => x.id === f.id)?.from ?? 1; sky.size(this.w * r, this.h * r);
      // Bright enough that the middling ones can be seen from where the find is first seen from. (Those thinned out at the edge have no light left.)
      let mid = Math.floor(stars.n * 0.4); while (mid < stars.n - 1 && !stars.flux[mid]) mid++;
      this.fine.ready.set(f.id, { map: t, sky, gain: 0.12 * (f.lit ?? 1) / (stars.flux[mid] || 1) / Math.pow(EYE / from, 1.35) });
    }).catch((e) => { this.fine.ready.delete(f.id); console.warn('full-size picture', e); });
  }
  private sharpen(dt: number) {
    const u = this.gas.mat.uniforms, F = this.fine, t = F.want ? F.ready.get(F.want) : null, w = this.finds.find((x) => x.id === F.want), near = !!t && !!w && (this.stage === 'fly' ? this.pos.distanceTo(w.p) : this.now.d) < 1.9 * w.from!;
    if (F.on !== F.want || !near) { F.k = Math.max(0, F.k - dt * 2.4); if (F.k === 0 && t && F.want) { const f = this.place!.finds.find((x) => x.id === F.want)!; F.on = F.want; u.tNear.value = t.map; u.uNear.value.set(f.x, f.y, f.near! / 2, f.near! / 2 * this.data!.aspect); } } else F.k = Math.min(1, F.k + dt * 0.9);
    u.uNearK.value = ease(F.k) * this.open; const from = this.finds.find((x) => x.id === F.on)?.from ?? 1; u.uLoose.value = lerp(1, clamp(from * 1.1, 0.22, 1), ease(F.k));
  }
  private clear() { if (this.ghost) { this.scene.remove(this.ghost.group, this.ghost.tail); this.ghost.dispose(); this.ghost = null; } this.rings?.dispose(); this.rings = null; this.way = this.lap = null; this.rest = this.kick = this.ghostK = this.ringsK = 0; this.goal = -1; for (const t of this.fine.ready.values()) { t?.map.dispose(); t?.sky.dispose(); } this.fine = { want: null, on: null, k: 0, ready: new Map() }; this.gas.mat.uniforms.uNearK.value = 0; this.sky?.dispose(); this.sky = null; this.crowd?.dispose(); this.crowd = null; this.galaxies?.dispose(); this.galaxies = null; this.closeups?.dispose(); this.closeups = null; if (this.glare) { this.scene.remove(this.glare.mesh); this.glare.dispose(); this.glare = null; } if (this.data) { this.data.gas.dispose(); this.data.form.dispose(); this.data.more.dispose(); } this.data = null; }
  private spot(x: number, y: number, deep: number) { const s = (EYE + deep) / EYE; return new THREE.Vector3((x * 2 - 1) * this.data!.aspect * s, (1 - y * 2) * s, -deep); }
  private colorAt(x: number, y: number): [number, number, number] { const { tint } = this.data!, i = (Math.min(tint.h - 1, Math.floor(y * tint.h)) * tint.w + Math.min(tint.w - 1, Math.floor(x * tint.w))) * 3, c = [tint.rgb[i], tint.rgb[i + 1], tint.rgb[i + 2]], m = Math.max(...c, 0.02); return [c[0] / m, c[1] / m, c[2] / m]; }

  /** From the picture, as released. */
  begin() {
    this.t = 0; this.fade = 0; this.open = 0; this.anchor.set(0, 0, 0); this.now = { az: 0, el: 0, d: EYE }; this.want = { ...this.now }; this.spin = { az: 0, el: 0 }; this.chase = 0; this.trip = null; this.haste = 1; this.chosen = null; this.push = 0; this.rest = 0; this.last.set(0, 0, EYE);
    this.pos.set(0.34, -0.30, EYE + 0.35); this.yaw = -0.05; this.pitch = 0.05; this.ship.group.visible = false; this.set('picture');
  }
  private restore(v: View) {
    this.fade = 0; this.open = 1; this.trip = null; this.chase = 0; this.anchor.set(v.at[0], v.at[1], v.at[2]); this.gas.forget(); this.now = { az: v.az, el: v.el, d: clamp(v.d, NEAR, FAR) }; this.want = { ...this.now }; this.chosen = this.byId(v.on) ?? { kind: 'spot', id: 'spot', n: 0, p: this.anchor.clone(), deep: -this.anchor.z, u: 0.5, v: 0.5, color: [1, 0.8, 0.6] };
    if (this.chosen.kind !== 'spot') this.anchor.copy(this.chosen.p); this.pos.copy(this.berth()); this.ship.group.visible = true; this.finer(this.chosen.kind === 'find' ? this.chosen.id : null); this.set('explore'); this.arrived();
  }
  get view(): View { const r = (x: number) => +x.toFixed(4); return { at: [r(this.anchor.x), r(this.anchor.y), r(this.anchor.z)], d: r(this.want.d), az: r(wrap(this.want.az)), el: r(this.want.el), on: this.chosen && this.chosen.kind !== 'spot' && this.chosen.kind !== 'home' ? this.chosen.id : null }; }
  private set(s: Stage) { if (this.stage !== s) { this.stage = s; this.onStage(s); } }

  // ── Choosing ──
  byId(id: string | null): Thing | null {
    if (!id || !this.data) return null; const f = this.finds.find((x) => x.id === id); if (f) return f; const m = id.match(/^([sg])(\d+)$/); if (!m) return null; const i = +m[2] - 1;
    if (m[1] === 's' && i * 3 < this.starAt.length) { const c = this.data.stars.color; return { kind: 'star', id, n: i, p: new THREE.Vector3().fromArray(this.starAt, i * 3), deep: -this.starAt[i * 3 + 2], u: this.data.stars.at[i * 3], v: this.data.stars.at[i * 3 + 1], color: [c[i * 3] / 255, c[i * 3 + 1] / 255, c[i * 3 + 2] / 255] }; }
    const g = this.data.galaxies; if (m[1] === 'g' && g && i < g.n) { const o = i * 10; return { kind: 'galaxy', id, n: i, p: this.spot(g.rows[o], g.rows[o + 1], g.rows[o + 2]), deep: g.rows[o + 2], u: g.rows[o], v: g.rows[o + 1], color: this.colorAt(g.rows[o], g.rows[o + 1]), disc: g.rows[o + 9] ? Math.atan(Math.hypot(g.rows[o + 4], g.rows[o + 5])) : 0 }; }
    return null;
  }
  /** What is under a point of the page, if it is inside the ring. */
  pick(x: number, y: number, slop = 16): Thing | null {
    const { ring } = this.readout; if (!this.data || this.stage !== 'explore' || this.trip || Math.hypot(x - ring.x, y - ring.y) > ring.r * 1.04) return null;
    const m = new THREE.Matrix4().multiplyMatrices(this.cam.projectionMatrix, this.cam.matrixWorldInverse).elements, W = this.w / 2, H = this.h / 2; let best: string | null = null, score = slop;
    const test = (px: number, py: number, pz: number, id: () => string, ease: number) => { const w = m[3] * px + m[7] * py + m[11] * pz + m[15]; if (w < 0.004) return; const sx = ((m[0] * px + m[4] * py + m[8] * pz + m[12]) / w + 1) * W, sy = (1 - (m[1] * px + m[5] * py + m[9] * pz + m[13]) / w) * H, d = Math.hypot(sx - x, sy - y) - ease; if (d < score) { score = d; best = id(); } };
    for (const f of this.finds) test(f.p.x, f.p.y, f.p.z, () => f.id, 9);
    const g = this.data.galaxies; if (g) for (let i = 0; i < g.n; i++) { const o = i * 10, s = (EYE + g.rows[o + 2]) / EYE; test((g.rows[o] * 2 - 1) * this.data.aspect * s, (1 - g.rows[o + 1] * 2) * s, -g.rows[o + 2], () => `g${i + 1}`, 6); }
    // Brighter ones win when two are as near: the list is brightest first.
    const a = this.starAt; for (let i = 0; i < a.length / 3; i++) test(a[i * 3], a[i * 3 + 1], a[i * 3 + 2], () => `s${i + 1}`, i < 400 ? 4 : i < 4000 ? 1.5 : 0);
    return this.byId(best);
  }
  /** The side of a thing that Roman photographed: round, and above. */
  private side(p: THREE.Vector3) { const x = -p.x, y = -p.y, z = EYE - p.z; return { az: Math.atan2(x, z), el: Math.atan2(y, Math.hypot(x, z)) }; }
  /** Go there. */
  travel(t: Thing, d?: number) {
    if (!this.data) return; if (this.stage === 'fly') this.stop(); const a = this.anchor.clone(), hop = a.distanceTo(t.p), near = d ?? (t.kind === 'find' ? t.from! : t.kind === 'galaxy' ? clamp(this.want.d, 0.06, 0.3) : clamp(this.want.d, 0.12, 0.45));
    // Turn a little on the way, toward where it can be seen from: the side Earth is on.
    const f = this.side(t.p), was = clamp(wrap(this.want.az - this.side(this.anchor).az), -0.5, 0.5); this.trip = { from: { a, d: this.now.d, az: this.now.az, el: this.now.el, fov: this.cam.fov }, to: { a: t.p.clone(), d: near, az: this.now.az + wrap(f.az + was * 0.3 + (t.kind === 'home' ? 0.42 : t.n % 2 ? -0.24 : 0.22) - this.now.az), el: f.el + clamp(this.want.el - f.el, -0.2, 0.4) * 0.3 + 0.08 }, hop, t: 0, T: this.calm ? 0.01 : clamp(1.7 + 0.9 * Math.log2(1 + hop / Math.max(0.1, this.now.d)), 1.7, 4.2), first: false, ship: this.pos.clone() };
    this.finer(t.kind === 'find' ? t.id : null); this.chosen = t; this.spin = { az: 0, el: 0 }; this.ringK = Math.min(this.ringK, 0.35); if (this.calm) this.fade = 0; this.onArrive(null);
  }
  /** Everything at once, from a little to one side. */
  home() { const c = this.finds[0]; if (!c) return; const mid = this.finds.reduce((s, f) => s.add(f.p), new THREE.Vector3()).multiplyScalar(0.5 / this.finds.length); this.travel({ kind: 'home', id: 'home', n: 0, p: mid, deep: -mid.z, u: 0.5, v: 0.5, color: [1, 0.82, 0.62] }, this.cam.aspect < 1 ? 3.3 : 2.9); }
  /** What a point of Roman's picture is, as somewhere to go: a find or a galaxy if one is there, or else whatever is that way. */
  at(u: number, v: number): Thing {
    const f = this.finds.map((x) => ({ x, d: Math.hypot((x.u - u) * this.data!.aspect, x.v - v) })).sort((a, b) => a.d - b.d)[0]; if (f && f.d < 0.05) return f.x;
    const g = this.data!.galaxies; let best = -1, near = 0.025; if (g) for (let i = 0; i < g.n; i++) { const d = Math.hypot((g.rows[i * 10] - u) * this.data!.aspect, g.rows[i * 10 + 1] - v); if (d < near) { near = d; best = i; } } if (best >= 0) return this.byId(`g${best + 1}`)!;
    const { floor } = this.data!, i = Math.min(floor.h - 1, Math.floor(v * floor.h)) * floor.w + Math.min(floor.w - 1, Math.floor(u * floor.w)), deep = this.glare ? -0.1 : (floor.much[i] > 0.04 ? floor.back[i] : 0.1) - 0.12;
    return { kind: 'spot', id: 'spot', n: 0, p: this.spot(u, v, deep), deep, u, v, color: this.colorAt(u, v) };
  }
  get counts() { return { stars: this.starAt.length / 3, galaxies: this.data?.galaxies?.n ?? 0 }; }
  private arrived() {
    const c = this.chosen; if (!c) return; if (c.kind === 'find' && !this.found.has(c.id)) { this.found.add(c.id); this.onFind(c.id); } this.onArrive(c);
  }

  // ── Hands ──
  /** A tap while it is still on its way in: go on. */
  hurry() { if (this.stage === 'picture' || this.stage === 'arriving') this.haste = 4; }
  drag(dx: number, dy: number, dt: number) { if (this.stage !== 'explore' || this.trip) return; const k = 0.0068; this.want.az -= dx * k; this.want.el = clamp(this.want.el + dy * k, -1.45, 1.45); this.holding = true; this.idle = 0; const f = Math.min(1, 0.35); this.spin.az += (-dx * k / Math.max(0.004, dt) - this.spin.az) * f; this.spin.el += (dy * k / Math.max(0.004, dt) - this.spin.el) * f; }
  /** Let go: it carries on, slowing. Held still first, it does not. */
  release(still: boolean) { this.holding = false; if (still) this.spin = { az: 0, el: 0 }; this.spin.az = clamp(this.spin.az, -2.6, 2.6); this.spin.el = clamp(this.spin.el, -1.8, 1.8); }
  zoom(by: number) { if (this.stage !== 'explore' || this.trip) return; this.want.d = clamp(this.want.d * by, NEAR, FAR); this.idle = 0; }
  /** Two fingers, or the other mouse button: what is circled moves with them. Pixels. */
  nudge(dx: number, dy: number) { if (this.stage !== 'explore' || this.trip) return; const m = this.cam.matrixWorld, k = this.grain; this.idle = 0; this.shift(new THREE.Vector3().setFromMatrixColumn(m, 0).multiplyScalar(-dx * k).addScaledVector(new THREE.Vector3().setFromMatrixColumn(m, 1), dy * k)); }
  private shift(by: THREE.Vector3) {
    const A = this.data!.aspect * 1.25, a = this.anchor.add(by); a.set(clamp(a.x, -A, A), clamp(a.y, -1.3, 1.3), clamp(a.z, -3.2, 2));
    if (this.chosen && this.chosen.kind !== 'spot') { this.chosen = { kind: 'spot', id: 'spot', n: 0, p: a.clone(), deep: -a.z, u: 0.5, v: 0.5, color: this.chosen.color }; this.onArrive(this.chosen); }
  }
  /** Move what is circled: right, up, and into the picture. A second's worth at 1. */
  slide(x: number, y: number, z: number) { this.pan.set(x, y, z); if (x || y || z) this.idle = 0; }
  point(p: { x: number; y: number } | null) { this.pointer = p; }
  get waiting() { return this.idle; }

  // ── Flying ──
  /** Take the controls: on the way round, a little before the ring nearest to what was being looked at; or from right here where there is no way. */
  fly() {
    if (this.stage !== 'explore') return; this.trip = null; this.speed = 0.05; this.rate = { yaw: 0, pitch: 0 };
    if (this.way) this.line(this.way.gates.reduce((b, g, i, a) => (g.p.distanceTo(this.anchor) < a[b].p.distanceTo(this.anchor) ? i : b), 0));
    else { const f = new THREE.Vector3().subVectors(this.anchor, this.cam.position).normalize(); [this.yaw, this.pitch] = this.heading(f); this.pitch = clamp(this.pitch, -1.2, 1.2); this.pos.copy(this.anchor).addScaledVector(f, -Math.max(0.62, this.now.d * 0.55)); }
    this.eyeAt.copy(this.cam.position); this.lookAt.copy(this.anchor); this.chosen = null; this.onArrive(null); this.set('fly');
  }
  /** Straight in front of a ring, far enough off to get up to speed: whoever touches nothing goes through it. */
  private line(ring: number) {
    const w = this.way!, g = w.gates[ring]; this.lap!.reset(); this.rings!.forget(); this.goal = ring; this.rest = this.kick = this.push = 0; this.beside = g.k; this.pos.copy(g.p).addScaledVector(g.f, -RUN_UP); const low = this.face(this.pos) + 0.05 - this.pos.z; if (low > 0) this.pos.z += low;
    [this.yaw, this.pitch] = this.heading(g.p.clone().sub(this.pos)); this.pitch = clamp(this.pitch, -1.2, 1.2); this.rate = { yaw: 0, pitch: 0 }; this.speed = (this.place!.look.cruise ?? 0.12) * 0.8;
  }
  /** Again, from the ring the last lap began at; or, sent one to beat, from where that one began. */
  race(ring = this.lap?.rival?.at.length && !this.lap.done && !this.lap.on ? this.lap.rival.first : this.lap?.first ?? 0) {
    if (!this.way) return; this.held = false; const cut = this.stage !== 'explore'; this.trip = null; this.fade = 0; this.open = 1; this.line(ring); this.chosen = null; if (cut) { this.chase = 1; const f = this.dir(); this.eyeAt.copy(this.pos).addScaledVector(f, -LENGTH * 6).add(new THREE.Vector3(0, LENGTH * 2.4, 0).applyQuaternion(this.lie)); this.turnTo(this.lie, 1); this.lookAt.copy(this.pos); this.gas.forget(); this.last.copy(this.eyeAt); }
    else { this.eyeAt.copy(this.cam.position); this.lookAt.copy(this.anchor); } this.ship.group.visible = true; this.onArrive(null); this.set('fly');
  }
  /** Who flies beside you from now on. */
  set rival(r: Rival | null) { if (this.lap) this.lap.rival = r; this.ghostK = 0; }
  /** The lap that has just ended. */
  get resting() { return this.rest > 0; }
  /** Hand the controls back: to the nearest thing there is to see. */
  stop() {
    if (this.stage !== 'fly') return; this.rest = 0; this.lap?.reset(); this.rings?.forget(); const near = [...this.finds].sort((a, b) => a.p.distanceTo(this.pos) - b.p.distanceTo(this.pos))[0], c = this.cam.position, at = this.pos.clone().addScaledVector(this.dir(), 0.30), v = new THREE.Vector3().subVectors(c, at), d = clamp(v.length(), 0.12, 1.2);
    this.anchor.copy(at); this.now = { az: Math.atan2(v.x, v.z), el: Math.asin(clamp(v.y / v.length(), -1, 1)), d }; this.want = { ...this.now }; this.spin = { az: 0, el: 0 }; this.idle = 0; this.set('explore'); this.travel(near);
  }
  private dir(yaw = this.yaw, pitch = this.pitch, out = new THREE.Vector3()) { return out.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)).applyQuaternion(this.lie); }
  /** The heading that a direction in the place is: round, and up. */
  private heading(d: THREE.Vector3): [number, number] { const v = d.clone().applyQuaternion(this.lie.clone().invert()); return [Math.atan2(v.x, -v.z), Math.atan2(v.y, Math.hypot(v.x, v.z))]; }
  /** Turn the ship to a heading, by way of what lies between. */
  private turnTo(lie: THREE.Quaternion | null, k: number) { const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(this.pitch, -this.yaw, 0, 'YXZ')); if (lie) q.premultiply(lie); this.ship.group.quaternion.slerp(q, k); }

  // ── Every frame ──
  /** One frame. `show` false moves everything on without drawing (for tests). */
  frame(dt: number, show = true) {
    if (!this.data || !this.sky || !this.place) { this.renderer.clear(); return; }
    dt = Math.min(dt, 0.1); if (show) this.pace(dt); this.t += dt * (this.stage === 'picture' ? this.haste : 1); this.clock += dt; this.fade = Math.min(1, this.fade + dt / 0.9);
    if (this.stage === 'picture' && !this.held && this.t > (this.calm ? 1.6 : 2.8)) this.launch();
    if (this.stage === 'fly') this.pilot(dt); else this.circle(dt);
    this.look(dt);
    const u = this.gas.mat.uniforms, L = this.place.look, o = this.open; u.uOpen.value = o; u.uBillow.value = o * (L.billow ?? 1); u.uShade.value = o * (L.shade ?? 0.9); u.uHaze.value = o * (L.haze ?? 0.12); { const far = clamp((this.now.d - 0.2) / 0.8, 0, 1) * (1 - 0.6 * this.chase); u.uGain.value = lerp(1, lerp(L.glow ?? 1, 1, far), o); u.uBroad.value = lerp(4.6, 3, far); } u.uDense.value = L.dense === 0 ? 0 : 1 + o * ((L.dense ?? 1.6) - 1);
    // Flying, the ground is what there is to see: the eye gets used to how bright it is there, and the faint stars in between step back.
    { const a = this.chase, m = a > 0 ? this.shine() : 0.14; this.eyes += (clamp(Math.pow(0.15 / (m + 0.012), 0.55), 0.7, L.eyes ?? 2.6) - this.eyes) * (1 - Math.exp(-dt * 1.6)); u.uGain.value *= lerp(1, this.eyes, a); if (this.crowd) this.crowd.mat.uniforms.uGain.value = L.crowd!.gain * lerp(1, L.air ?? 0.2, a); }
    this.sharpen(dt); const s = this.screen.material.uniforms, f = ease(this.fade); s.uFade.value = f; s.uOpen.value = o; s.uPunch.value = L.punch ?? 0; s.uSeed.value = (this.clock * 977) % 64;
    const q = this.sky.mat.uniforms; q.uGain.value = (L.stars ?? 0.1) * f * (1 + 1.2 * o) * lerp(1, L.dense === 0 ? 1 : 0.45, this.chase); q.uSpikes.value = 1 - 0.5 * o; q.uCam.value.copy(this.cam.position); this.move.subVectors(this.cam.position, this.last).divideScalar(Math.max(dt, 1e-3)); if (this.move.lengthSq() > 25) this.move.setScalar(0); this.last.copy(this.cam.position); q.uMove.value.copy(this.move).multiplyScalar(this.calm ? 0 : 0.018 * clamp(this.push * 1.4, 0, 1)); this.crowd?.mat.uniforms.uMove.value.copy(q.uMove.value);
    { const n = this.fine.on ? this.fine.ready.get(this.fine.on) : null; if (n) { const z = n.sky.mat.uniforms; z.uGain.value = n.gain * f * ease(this.fine.k) * o; z.uCam.value.copy(this.cam.position); z.uMove.value.copy(q.uMove.value); } }
    this.glare?.update(dt, this.stage === 'fly' && this.way ? 0 : clamp((this.found.size - 1) / Math.max(1, this.finds.length - 1), 0, 1), f);      // the city is flown through at its full height
    this.marshal(dt); this.halo(dt, f); if (show) this.draw(); this.report();
  }
  /** The rings and the other ship, while there is flying. */
  private marshal(dt: number) {
    const L = this.lap, R = this.rings; if (!L || !R) return; const flying = this.stage === 'fly', r = L.rival, seen = flying && this.rest === 0; this.ringsK += ((seen ? 1 : 0) - this.ringsK) * (1 - Math.exp(-dt * (seen ? 2 : 5))); if (this.ringsK < 0.004 && !seen) this.ringsK = 0;
    if (this.ringsK > 0) R.update(dt, this.calm ? 0 : this.clock, this.goal, L.on ? 5 : 3, this.ringsK, this.hue);
    // Before the start it waits at the ring; then it leaves with you, from wherever you began.
    const with_you = seen && !!r?.at.length; this.ghostK += ((with_you ? 1 : 0) - this.ghostK) * (1 - Math.exp(-dt * 3)); if (r?.at.length && this.ghostK > 0.01) { const t0 = r.mark(L.on || L.done ? L.first : Math.max(0, this.goal)), t = L.on || L.done ? L.flown : 0; this.ghost!.update(dt, (d, o) => r.place(t0 + t + d, o), this.ghostK, this.pos, this.cam.position); } else this.ghost!.update(dt, (_, o) => o, 0, this.pos, this.pos);
  }
  /** Off the picture's plane and in: Starship passes, and the camera goes after it. */
  private launch() {
    const first = this.finds[0], L = this.place!.look, f = this.side(first.p); this.finer(first.id); this.chosen = first; this.t = 0; this.ship.group.visible = true; this.set('arriving');
    this.trip = { from: { a: this.anchor.clone(), d: EYE, az: 0, el: 0, fov: this.wide }, to: { a: first.p.clone(), d: first.from!, az: f.az + (L.from?.[0] ?? 0.24), el: f.el + (L.from?.[1] ?? 0.12) }, hop: 0, t: 0, T: this.calm ? 0.01 : ARRIVE, first: true, ship: this.pos.clone() }; if (this.calm) { this.fade = 0; this.open = 1; }
  }
  /** The angle that fits the whole picture's height, or fills a tall screen with its middle. */
  private get wide() { const fit = 2 * Math.atan(1 / EYE) * THREE.MathUtils.RAD2DEG; return this.cam.aspect < 1 ? fit * 1.02 : Math.min(fit, 2 * Math.atan((this.data?.aspect ?? 1.6) / this.cam.aspect / EYE) * THREE.MathUtils.RAD2DEG) * 0.98; }
  private get lens() { return this.cam.aspect < 1 ? 58 : LENS; }

  private circle(dt: number) {
    if (this.stage === 'picture') return; const T = this.trip;
    if (T) {
      T.t += dt * (T.first ? this.haste : 1); const k = clamp(T.t / T.T, 0, 1), e = T.first ? glide(Math.pow(k, 0.86)) : glide(k); this.anchor.lerpVectors(T.from.a, T.to.a, e);
      // Far apart: pull back on the way over and come in again.
      const rise = T.first ? 0 : clamp(T.hop / (T.from.d + T.to.d), 0, 1.1) * Math.sin(Math.PI * e); this.now.d = Math.exp(lerp(Math.log(T.from.d), Math.log(T.to.d), e)) * (1 + 0.55 * rise); this.now.az = lerp(T.from.az, T.to.az, T.first ? glide(clamp((k - 0.18) / 0.82, 0, 1)) : e); this.now.el = lerp(T.from.el, T.to.el, e); this.want = { ...this.now };
      if (T.first) this.open = Math.max(this.open, ease((k - 0.10) / 0.62));
      this.push += (Math.sin(Math.PI * Math.min(1, k * (T.first ? 1.25 : 1))) * (T.first ? 1 : clamp(T.hop * 2.2, 0.25, 1)) - this.push) * (1 - Math.exp(-dt * 6));
      if (k >= 1) { this.trip = null; this.idle = 0; if (T.first) { this.haste = 1; this.set('explore'); } this.arrived(); }
    } else {
      this.open = Math.min(1, this.open + dt); this.push *= Math.exp(-dt * 2.4);
      if (!this.holding) { this.want.az += this.spin.az * dt; this.want.el = clamp(this.want.el + this.spin.el * dt, -1.45, 1.45); const k = Math.exp(-dt * 2.7); this.spin.az *= k; this.spin.el *= k; this.idle += dt; }
      // Left alone, it drifts round, slowly.
      if (!this.holding && this.idle > 2.5 && !this.calm) { const r = wrap(this.want.az - this.side(this.anchor).az); if (r > 0.75 && r < 1.1) this.turn = -1; else if (r < -0.75 && r > -1.1) this.turn = 1; this.want.az += dt * 0.030 * ease((this.idle - 2.5) / 3) * this.turn; }
      if (this.pan.lengthSq() > 0) { const r = new THREE.Vector3().setFromMatrixColumn(this.cam.matrixWorld, 0), f = new THREE.Vector3().setFromMatrixColumn(this.cam.matrixWorld, 2).negate(), step = dt * this.now.d * 0.7; this.shift(r.multiplyScalar(this.pan.x * step).addScaledVector(f, this.pan.z * step).add(new THREE.Vector3(0, this.pan.y * step, 0))); }
      const k = 1 - Math.exp(-dt * 13); this.now.az += (this.want.az - this.now.az) * k; this.now.el += (this.want.el - this.now.el) * k; this.now.d *= Math.exp(Math.log(this.want.d / this.now.d) * (1 - Math.exp(-dt * 8)));
    }
    this.attend(dt);
  }
  /** Where Starship waits: circling what is chosen, a little below, small enough not to be in the way. */
  private berth(ahead = 0) { const r = Math.min(this.now.d, 1.0) * (this.cam.aspect < 1 ? 0.17 : 0.25), a = this.clock * 0.16 + 0.9 + ahead; return new THREE.Vector3(Math.cos(a) * r, -0.30 * r, Math.sin(a) * r).add(this.trip ? this.trip.to.a : this.anchor); }
  private attend(dt: number) {
    const T = this.trip, g = this.ship.group, to = this.berth(), was = this.pos.clone();
    if (T) { const e = T.first ? glide(clamp(T.t / T.T * 1.12, 0, 1)) : glide(clamp(T.t / T.T * 1.06, 0, 1)), mid = T.ship.clone().lerp(to, 0.5).add(new THREE.Vector3(0, 0.10, 0.16).multiplyScalar(clamp(T.hop, 0.2, 1.2))); this.pos.copy(T.ship).multiplyScalar((1 - e) * (1 - e)).addScaledVector(mid, 2 * e * (1 - e)).addScaledVector(to, e * e); }
    else this.pos.lerp(to, 1 - Math.exp(-dt * 3));
    const v = this.pos.clone().sub(was); if (v.length() / Math.max(dt, 1e-3) > 0.004) { const yaw = Math.atan2(v.x, -v.z), pitch = Math.atan2(v.y, Math.hypot(v.x, v.z)), k = 1 - Math.exp(-dt * 5), dy = wrap(yaw - this.yaw); this.yaw = wrap(this.yaw + dy * k); this.pitch += (pitch - this.pitch) * k; this.bank += (clamp(-dy * 2.2, -0.9, 0.9) - this.bank) * k; }
    g.position.copy(this.pos); this.turnTo(null, dt > 0 ? 1 - Math.exp(-dt * 9) : 1); g.scale.setScalar(clamp(this.now.d / 0.62, 0.10, 1)); this.light(dt);
  }
  /** How bright the picture is where the ship is heading. */
  private shine() {
    const { tint, aspect } = this.data!, p = this.pos.clone().addScaledVector(this.dir(), 0.16), s = (EYE - p.z) / EYE, x = Math.floor((p.x / (aspect * s) * 0.5 + 0.5) * tint.w), y = Math.floor((0.5 - p.y / s * 0.5) * tint.h); let m = 0, n = 0;
    for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) { const k = (clamp(y + j, 0, tint.h - 1) * tint.w + clamp(x + i, 0, tint.w - 1)) * 3; m += tint.rgb[k] * 0.3 + tint.rgb[k + 1] * 0.55 + tint.rgb[k + 2] * 0.15; n++; } return m / n;
  }
  private light(dt: number) {
    const { tint, aspect } = this.data!, s = (EYE - this.pos.z) / EYE, x = clamp(Math.floor((this.pos.x / (aspect * s) * 0.5 + 0.5) * tint.w), 0, tint.w - 1), y = clamp(Math.floor((0.5 - this.pos.y / s * 0.5) * tint.h), 0, tint.h - 1), j = (y * tint.w + x) * 3;
    this.tint.lerp(new THREE.Color(tint.rgb[j], tint.rgb[j + 1], tint.rgb[j + 2]), 1 - Math.exp(-dt * 2)); this.ship.update(dt, this.push, this.bank, this.sun, this.tint, this.cam.position, 1 + 1.6 * ease(this.rest / 2.6));
  }

  /** How far past the edge of what was photographed, half heights: the current that brings a ship back starts a little inside it. */
  private past(p: THREE.Vector3) { const s = (EYE - p.z) / EYE; return Math.max(Math.abs(p.x) - this.data!.aspect * s * 0.78, Math.abs(p.y) - s * 0.78, p.z - 1.3, -p.z - this.data!.hi * 1.2 - 0.05); }
  private pilot(dt: number) {
    const st = this.steer, was = this.pos.clone(); let { x, y, boost } = st; this.idle = st.active ? 0 : this.idle + dt; const far = this.past(this.pos), out = clamp(far * 3.2, 0, 1), g = this.gate;
    // The lap is over: she goes on round by herself while it sinks in.
    if (this.rest > 0) { this.rest += dt; [this.beside] = this.way!.beside(this.pos, this.beside, 8, 60); [x, y] = this.toward(this.way!.point(this.beside + 0.24 * this.way!.per)); boost = false; }
    // A hand on the stick, light enough not to be felt: whoever is about right for the ring goes through it. Before the start, all of it, until somebody takes over.
    else if (g && out === 0) { const to = g.p.clone().sub(this.pos), d = to.length(), off = to.angleTo(this.dir()), alone = !st.active && !this.lap!.on; if (off < 0.65 && d < 1.3) { const [a, b] = this.toward(g.p), k = (alone ? 1 : HELP * (1 - off / 0.65)) * clamp(d / 0.12, 0, 1); x += (a - x) * k; y += (b - y) * k; } }
    // Nothing was photographed past the edge: come round.
    if (far > 0) { const [a, b] = this.toward(new THREE.Vector3(this.pos.x * 0.3, this.pos.y * 0.3, -0.05)); x += (a - x) * out; y += (b - y) * out; }
    const k = 1 - Math.exp(-dt * 4.2); this.rate.yaw += (x * 0.95 - this.rate.yaw) * k; this.rate.pitch += (y * 0.80 - this.rate.pitch) * k; this.yaw = wrap(this.yaw + this.rate.yaw * dt); this.pitch = clamp(this.pitch + this.rate.pitch * dt, -1.35, 1.35); this.kick *= Math.exp(-dt * 1.5);
    this.bank += (-this.rate.yaw * 0.95 - this.bank) * (1 - Math.exp(-dt * 3)); this.push += ((boost ? 1 : 0) - this.push) * (1 - Math.exp(-dt * 2.6));
    const want = (this.place!.look.cruise ?? 0.12) * (1 + 2.1 * this.push * (1 - 0.8 * out)) * (1 + 0.28 * this.kick); this.speed += (want - this.speed) * (1 - Math.exp(-dt * (this.kick > 0.2 ? 4 : 1.8))); this.pos.addScaledVector(this.dir(), this.speed * dt); this.skim(dt);
    const s = this.ship.group; s.position.copy(this.pos); this.turnTo(this.lie, 1 - Math.exp(-dt * 14)); s.scale.setScalar(s.scale.x + (1 - s.scale.x) * (1 - Math.exp(-dt * 5))); this.light(dt); this.rally(dt, was);
    if ((this.t % 0.5) < dt) { const n = [...this.finds].sort((a, b) => a.p.distanceToSquared(this.pos) - b.p.distanceToSquared(this.pos))[0]; if (n && n.p.distanceTo(this.pos) < 0.7) this.finer(n.id); }
    for (const f of this.finds) if (!this.found.has(f.id) && f.p.distanceTo(this.pos) < 0.24) { this.found.add(f.id); this.onFind(f.id); }
  }
  /** The ring to go for: the next one of a lap, or before one is on the ring most nearly ahead. */
  private get gate(): Gate | null { return this.way && this.rest === 0 && this.goal >= 0 ? this.way.gates[this.goal] : null; }
  private rally(dt: number, was: THREE.Vector3) {
    const L = this.lap, w = this.way; if (!L || !w || this.rest > 0) return; const had = this.goal, n = L.step(dt, was, this.pos);
    if (n) {
      if (n.what === 'start' || n.what === 'ring' || n.what === 'done') this.kick = 1; if (n.what === 'done') { this.rest = 1e-4; this.beside = w.gates[L.first].k; this.goal = -1; }
      if (n.what === 'start') { this.rings!.pop(L.first, false); if (had !== L.first) this.rings!.forget(); } else if (n.what !== 'off') this.rings!.pop(had, n.what === 'missed'); if (n.what === 'off') this.rings!.forget(); this.onLap(n);
    }
    if (L.on) { this.goal = L.next; L.hard += this.push * dt; }
    else if (!L.done && (this.goalWait -= dt) <= 0) {
      this.goalWait = 0.25; const f = this.dir(), to = new THREE.Vector3(), cost = (g: Gate) => { to.subVectors(g.p, this.pos); const d = to.length(), a = to.dot(f) / (d || 1); return (to.dot(g.f) < -0.02 ? 3 : 0) + d * (1.7 - a) + 0.5 * (1 - f.dot(g.f)); }; let best = had, c = had >= 0 ? cost(w.gates[had]) * 0.82 : Infinity; w.gates.forEach((g, i) => { const q = cost(g); if (q < c) { c = q; best = i; } }); this.goal = best;
    }
  }
  /** How far toward Earth the clouds come at a point, and a little room: from there on they would be flown into. Nothing there, and it is far behind. */
  private face(p: THREE.Vector3): number {
    const { floor, aspect } = this.data!, s = (EYE - p.z) / EYE, u = (p.x / (aspect * s) * 0.5 + 0.5) * floor.w - 0.5, v = (0.5 - p.y / s * 0.5) * floor.h - 0.5; if (this.glare) return this.glare.heightAt(p.x / s, p.y / s) + 0.07; if (u < 0 || v < 0 || u > floor.w - 1.01 || v > floor.h - 1.01) return -Infinity;
    const x = Math.floor(u), y = Math.floor(v), a = u - x, b = v - y, at = (m: Float32Array) => (m[y * floor.w + x] * (1 - a) + m[y * floor.w + x + 1] * a) * (1 - b) + (m[(y + 1) * floor.w + x] * (1 - a) + m[(y + 1) * floor.w + x + 1] * a) * b; return at(floor.much) < 0.04 ? -Infinity : -at(floor.back) * s + 0.085;
  }
  /** Near the clouds, the ship is carried along them instead of through. */
  private skim(dt: number) {
    const deep = this.face(this.pos) - this.pos.z; if (deep <= 0) return;
    this.pos.z += deep * (1 - Math.exp(-dt * 3.2)); const down = -this.dir().z; if (down > 0) this.pitch += Math.min(0.5, deep * 3) * down * dt * 1.4;
  }
  private toward(p: THREE.Vector3): [number, number] { const [yaw, pitch] = this.heading(p.clone().sub(this.pos)); return [clamp(wrap(yaw - this.yaw) * 1.7, -1, 1), clamp((pitch - this.pitch) * 1.7, -1, 1)]; }

  /** Put the camera where it belongs: round the anchor, or behind the ship; and between the two while changing over. */
  private look(dt: number) {
    const flying = this.stage === 'fly', n = this.now, c = Math.cos(n.el); this.chase += ((flying ? 1 : 0) - this.chase) * (1 - Math.exp(-dt * (flying ? 2.1 : 3.4))); if (!flying && this.chase < 0.002) this.chase = 0;
    const seat = new THREE.Vector3(c * Math.sin(n.az), Math.sin(n.el), c * Math.cos(n.az)).multiplyScalar(n.d).add(this.anchor), eye = seat, at = this.anchor.clone(), tall = this.cam.aspect < 1;
    // On a tall screen the card is at the bottom: what is circled sits a little above the middle.
    let fov = this.stage === 'picture' ? this.wide : this.trip?.first ? lerp(this.wide, this.lens, glide(this.trip.t / this.trip.T)) : this.lens;
    const upright = new THREE.Vector3(0, 1, 0), turned = new THREE.Matrix4(), how = new THREE.Quaternion().setFromRotationMatrix(turned.lookAt(eye, at, upright)), stand = eye.clone();
    if (this.chase > 0) {
      const f = this.dir(), up = upright.clone().applyQuaternion(this.lie), back = LENGTH * (tall ? 2.7 : 2.2) * (1 - 0.10 * this.push), behind = this.pos.clone().addScaledVector(f, -back).addScaledVector(up, LENGTH * 1.0), ahead = this.pos.clone().addScaledVector(f, LENGTH * 5).addScaledVector(up, -LENGTH * 0.8);
      // The lap over, the camera comes round to where she can be seen, with the place behind her.
      if (this.rest > 0) { const k = ease(this.rest / 2.6), a = this.yaw + k * (2.25 + 0.05 * this.rest), e = this.pitch * (1 - k); behind.copy(this.dir(a, e)).multiplyScalar(-back * (1 + (tall ? 0.1 : 0.4) * k)).add(this.pos).addScaledVector(up, LENGTH * lerp(1.0, 1.35, k)); ahead.lerp(this.pos, k); }
      if (flying) { this.eyeAt.lerp(behind, 1 - Math.exp(-dt * (3 + 6 * this.chase + 6 * this.push))); this.lookAt.lerp(ahead, 1 - Math.exp(-dt * 5.5)); }
      // Over from one way of looking to the other: the place, and the turn, which for the ground coming up under the ship is a quarter round.
      const roll = this.bank * 0.22, side = new THREE.Vector3().crossVectors(f, up).normalize(); up.multiplyScalar(Math.cos(roll)).addScaledVector(side, -Math.sin(roll)); const then = new THREE.Quaternion().setFromRotationMatrix(turned.lookAt(this.eyeAt, this.lookAt, up)), k = flying ? Math.max(this.chase, 0) : this.chase;
      stand.copy(flying ? this.eyeAt : eye.lerp(this.eyeAt, k)); how.slerp(then, k); fov = lerp(fov, (tall ? 72 : 58) + 9 * this.push + 5 * this.kick * (this.calm ? 0 : 1), k);
    } else { this.eyeAt.copy(eye); this.lookAt.copy(at); }
    this.cam.position.copy(stand); this.cam.quaternion.copy(how); this.cam.fov = fov;
    const lift = tall && !flying && this.stage !== 'picture' ? 0.10 * (this.trip?.first ? glide(this.trip.t / this.trip.T) : 1) * (1 - this.chase) : (tall || this.h < 480) && this.rest > 0 ? 0.10 * ease(this.rest / 2.6) : 0; if (lift > 0.001) this.cam.setViewOffset(this.w, this.h, 0, this.h * lift, this.w, this.h); else this.cam.clearViewOffset();
    this.cam.updateProjectionMatrix(); this.cam.updateMatrixWorld();
  }
  private px(p: THREE.Vector3) { const v = p.clone().project(this.cam); return { x: (v.x + 1) * this.w / 2, y: (1 - v.y) * this.h / 2, on: v.z < 1 }; }
  /** Half heights of space in one pixel, at the anchor. */
  private get grain() { return 2 * this.now.d * Math.tan(this.cam.fov * THREE.MathUtils.DEG2RAD / 2) / this.h; }
  private halo(dt: number, fade: number) {
    const on = this.show.ring && this.stage === 'explore' && !!this.chosen && this.chosen.kind !== 'home', going = !!this.trip; this.ringK += ((on ? (going ? 0.30 : 1) : 0) - this.ringK) * (1 - Math.exp(-dt * (on ? 3.2 : 7))); this.frameK += ((this.show.frame && this.stage === 'explore' ? 1 : 0) - this.frameK) * (1 - Math.exp(-dt * 5));
    const small = Math.min(this.w * 0.92, this.h), r = clamp(small * (this.w < this.h ? 0.44 : 0.275) * Math.pow(0.62 / this.now.d, 0.22), small * 0.10, small * (this.w < this.h ? 0.47 : 0.30)) * (0.90 + 0.10 * this.ringK), at = this.px(this.anchor), dpr = this.renderer.getPixelRatio();
    const c = this.chosen?.color ?? [1, 0.8, 0.6], m = (c[0] + c[1] + c[2]) / 3, warm = (v: number) => clamp(m + (v - m) * 1.5, 0.08, 1); this.hue.lerp(new THREE.Color(warm(c[0]), warm(c[1]), warm(c[2])), 1 - Math.exp(-dt * 3));
    this.readout.ring = { x: at.x, y: at.y, r, alpha: this.ringK }; const q = this.hue, lift = (v: number) => Math.round(255 * Math.sqrt(0.30 + 0.70 * v)); this.readout.hue = `rgb(${lift(q.r)}, ${lift(q.g)}, ${lift(q.b)})`; this.readout.d = this.now.d;
    this.ring.set([this.w * dpr, this.h * dpr], new THREE.Vector2(at.x * dpr, (this.h - at.y) * dpr), r * dpr, this.ringK * fade, this.calm ? 0 : this.clock, dpr, this.hue, this.anchor, r * this.grain, this.frameK * fade);
  }
  private report() {
    const o = this.readout, ly = this.place!.ly, shown = this.stage === 'explore' || this.stage === 'fly'; o.travelling = !!this.trip; o.span = 200 * this.grain * ly;
    o.labels = shown ? this.finds.map((f) => { const p = this.px(f.p), near = f.p.distanceTo(this.cam.position); return { id: f.id, x: p.x, y: p.y, on: p.on && p.x > -40 && p.x < this.w + 40 && p.y > 40 && p.y < this.h - 20, near }; }) : [];
    const aim = (id: string, at: THREE.Vector3) => { const v = at.clone().applyMatrix4(this.cam.matrixWorldInverse), p = this.px(at); return { id, x: p.x, y: p.y, on: v.z < 0 && p.x > 30 && p.x < this.w - 30 && p.y > 60 && p.y < this.h - 40, turn: Math.atan2(v.y, v.x), ly: at.distanceTo(this.pos) * ly }; }, L = this.lap, g = this.gate; o.target = null;
    if (this.stage === 'fly' && this.rest === 0) { if (g) o.target = aim('ring', g.p); else if (!this.way) { const f = this.finds.filter((x) => !this.found.has(x.id)).sort((a, b) => a.p.distanceTo(this.pos) - b.p.distanceTo(this.pos))[0]; if (f) o.target = aim(f.id, f.p); } }
    o.lap = L && this.stage === 'fly' && (L.on || L.done) ? { t: L.time, n: L.n, of: this.way!.gates.length } : null; o.rival = this.ghostK > 0.4 && this.ghost!.group.visible ? (() => { const a = aim('rival', this.ghost!.group.position); return { x: a.x, y: a.y, on: a.on && this.ghost!.group.position.distanceTo(this.pos) > 0.13 }; })() : null;
    { const p = this.stage === 'fly' ? this.pos : this.anchor, s = Math.max(0.05, (EYE - p.z) / EYE); o.u = p.x / (this.data!.aspect * s) * 0.5 + 0.5; o.v = 0.5 - p.y / s * 0.5; }
    // What the pointer is over, looked for a few times a second: there are tens of thousands of stars.
    if (--this.hoverWait <= 0) { this.hoverWait = 5; this.hoverAt = this.pointer && !this.holding ? this.pick(this.pointer.x, this.pointer.y, 14) : null; if (this.hoverAt && this.hoverAt.id === this.chosen?.id) this.hoverAt = null; } const h = this.hoverAt ? this.px(this.hoverAt.p) : null; o.hover = h ? { x: h.x, y: h.y } : null;
  }
  private draw() { const r = this.renderer; this.gas.draw(r, this.cam); r.clear(); r.render(this.back, this.cam); this.galaxies?.draw(r, this.cam, ease(this.fade)); this.closeups?.draw(r, this.cam, ease(this.fade) * this.open); this.sky!.draw(r, this.cam); this.crowd?.draw(r, this.cam); if (this.fine.on && this.fine.k > 0) this.fine.ready.get(this.fine.on)?.sky.draw(r, this.cam); r.clearDepth(); if (this.ship.group.visible || this.glare) r.render(this.scene, this.cam); if (this.ringsK > 0) this.rings!.draw(r, this.cam); this.ring.draw(r, this.cam); }

  /** Keep it smooth: draw the gas finer or coarser as the machine allows. A fast screen keeps its pace first, down to a detail that still looks the same. */
  private pace(dt: number) {
    this.brisk = dt < 0.0105 ? Math.min(90, this.brisk + 1) : Math.max(0, this.brisk - 0.2); if (this.brisk >= 90) this.beat = 1 / 120;
    const lo = this.lite ? 0.26 : 0.34, hi = this.lite ? 0.55 : 0.85, fine = this.lite ? 0.42 : 0.55;
    if (dt > 0.024 || (dt > this.beat * 1.45 && this.k > fine)) { this.slow++; this.quick = 0; } else { this.slow = Math.max(0, this.slow - 1); if (dt < this.beat * 1.12) this.quick++; else this.quick = 0; }
    if (this.slow > 24) {
      this.slow = 0; this.wary = Math.min(6, this.wary + 1);
      if (this.k > lo) { this.k = Math.max(lo, this.k * 0.85); this.rescale(); } else if (dt > 0.024 && this.res > 0.55) { this.res *= 0.86; this.fit(); }
    } else if (this.quick > 240 * (1 + this.wary)) {
      this.quick = 0; if (this.res < 1) { this.res = Math.min(1, this.res * 1.12); this.fit(); } else if (this.k < hi) { this.k = Math.min(hi, this.k * 1.12); this.rescale(); }
    }
  }
  /** The view as it is now, drawn once more as a picture of its own, without the ring round what is chosen. All in one go, so that nothing of it shows on the screen. */
  photo(w: number, h: number): HTMLCanvasElement {
    const was = { w: this.w, h: this.h, k: this.k, ring: this.ringK, grid: this.frameK }, out = document.createElement('canvas'); out.width = w; out.height = h;
    this.w = w; this.h = h; this.k = this.lite ? 0.6 : 0.9; this.ringK = this.frameK = 0; this.cam.aspect = w / h; this.renderer.setPixelRatio(1); this.renderer.setSize(w, h, false); this.rescale(); this.gas.forget(); this.look(0); this.halo(0, 1);
    for (let i = this.lite ? 8 : 14; i > 0; i--) this.draw(); out.getContext('2d')!.drawImage(this.renderer.domElement, 0, 0);
    this.w = was.w; this.h = was.h; this.k = was.k; this.ringK = was.ring; this.frameK = was.grid; this.cam.aspect = this.w / this.h; this.fit(); this.gas.forget(); this.look(0); this.halo(0, 1); for (let i = 0; i < 3; i++) this.draw(); return out;
  }
  get detail() { return this.k * this.res; }
  /** How hard the engines push, 0 to 1. */
  get thrust() { return this.push; }
  dispose() { this.place = null; this.clear(); this.gas.dispose(); this.ship.dispose(); this.ring.dispose(); this.env?.dispose(); this.screen.geometry.dispose(); this.screen.material.dispose(); this.renderer.dispose(); this.renderer.forceContextLoss(); }
}
