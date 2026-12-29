/**
 * Exploring one of Roman's pictures.
 *
 * It opens on the picture exactly as released, then the picture opens into a
 * place. From there the camera always circles something: drag to go round it,
 * scroll to go closer or further, choose anything inside the ring of light and
 * Starship takes you there. Or take the controls and fly: through the rings,
 * against the clock and whoever flew it before, or just on, any way at all: in
 * flight the picture has no end (endless.ts).
 */
import * as THREE from 'three';
import { Ground, deepAt, type Square } from './ground';
import { Standing, Rush } from './cuts';
import { Glare } from './glare';
import { Ring } from './ring';
import { Ship, Ghost, LENGTH } from './ship';
import { Way, Lap, Rival, WIDE, type Gate, type News } from './lap';
import { Rings } from './rings';
import { loadPlace, type PlaceData } from './load';
import { Lights } from './lights';
import { APART, ROUND, layOut, type Endless } from './endless';
import { Sheets } from './sheets';
import { placeById, type PlaceDef } from './places';

export type Stage = 'loading' | 'picture' | 'arriving' | 'explore' | 'fly' | 'leaving';
/** Something chosen: one of the finds, a star, a galaxy, one of the stars that people found changing, or just a spot in space. */
export interface Thing { kind: 'find' | 'star' | 'galaxy' | 'beat' | 'spot' | 'home'; id: string; /** Which one, brightest or largest first. */ n: number; p: THREE.Vector3; /** The same laid out for flying (endless.ts). */ q?: THREE.Vector3; /** Half heights behind the picture's plane. */ deep: number; /** Where in the picture: fractions, from the top left. */ u: number; v: number; color: [number, number, number]; disc?: number; /** From how far off it is best first seen. */ from?: number; /** A flat close-up: seen from nearly straight in front. */ flat?: boolean }
/** What a hand wants (hands.ts). x: to turn, -1 to 1. y: how steeply to climb or dive, -1 to 1; none is level. to: a mouse, and what is under it is where to go: pixels of the page. hold: how much of that counts yet, 0 to 1. */
export interface Steer { x: number; y: number; boost: boolean; active: boolean; to?: { x: number; y: number } | null; hold?: number }
export interface Label { id: string; x: number; y: number; on: boolean; near: number }
/** What the screen round the picture needs, every frame. Pixels of the page, from the top left. */
export interface Readout { ring: { x: number; y: number; r: number; alpha: number }; labels: Label[]; hover: { x: number; y: number } | null; /** Light-years across 200 pixels at the anchor. */ span: number; target: { id: string; x: number; y: number; on: boolean; turn: number; ly: number } | null; /** The clock, while a lap is on. */ lap: { t: number; n: number; of: number } | null; /** Where the other ship is on the page. */ rival: { x: number; y: number; on: boolean } | null; travelling: boolean; /** Where that is in Roman's picture, fractions from the top left. */ u: number; v: number; /** The colour of what is chosen, for lines round it. */ hue: string; /** How far the camera stands from it, half heights. */ d: number; /** How far along its measurements the star that is chosen is, 0 to 1; or -1. */ along: number }
export interface View { at: [number, number, number]; d: number; az: number; el: number; on: string | null }

const EYE = 2.4, LENS = 44, NEAR = 0.02, FAR = 7.5, ARRIVE = 6.4, /** Room between whoever looks or flies and the ground. */ ROOM = 0.06, /** How near a star of a crowd is looked at. */ BESIDE = 0.12, /** Room before the first ring, half heights. */ RUN_UP = 0.42, /** As fast as she turns, radians a second; as steeply as she flies, radians. */ TURN = 1.15, STEEP = 1.35, /** From how steeply on she means to go through the clouds, not along them. */ THROUGH = 0.62;
/** How steeply she flies for how far a hand is pushed; and how far that is for so steeply. */
const slope = (y: number) => Math.sign(y) * STEEP * Math.pow(Math.min(1, Math.abs(y)), 1.6), pushed = (a: number) => Math.sign(a) * Math.pow(Math.min(1, Math.abs(a) / STEEP), 1 / 1.6);
const clamp = THREE.MathUtils.clamp, lerp = THREE.MathUtils.lerp;
const ease = (t: number) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }, glide = (t: number) => { t = clamp(t, 0, 1); return t * t * t * (t * (6 * t - 15) + 10); };
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

interface Trip { from: { a: THREE.Vector3; d: number; az: number; el: number; fov: number }; to: { a: THREE.Vector3; d: number; az: number; el: number }; hop: number; t: number; T: number; first: boolean; ship: THREE.Vector3 }

export class Voyage {
  readonly renderer: THREE.WebGLRenderer;
  readonly cam = new THREE.PerspectiveCamera(LENS, 1, 0.0015, 60);
  stage: Stage = 'loading';
  place: PlaceDef | null = null;
  /** What the ring is round. */
  chosen: Thing | null = null;
  found = new Set<string>();
  readout: Readout = { ring: { x: 0, y: 0, r: 0, alpha: 0 }, labels: [], hover: null, span: 0, target: null, lap: null, rival: null, travelling: false, u: 0.5, v: 0.5, hue: '#e0a368', d: EYE, along: -1 };
  steer: Steer = { x: 0, y: 0, boost: false, active: false };
  /** Shown or not: the ring of light, and the picture's edge with its ruled light-years. */
  show = { ring: true, frame: false };
  onStage: (s: Stage) => void = () => {};
  /** Something chosen has been reached (or nothing is chosen any more). */
  onArrive: (t: Thing | null) => void = () => {};
  onFind: (id: string) => void = () => {};
  /** Something about the lap: a ring, one missed, the end of it. */
  onLap: (n: News) => void = () => {};

  /** Shared by everything that is drawn of a place: Roman's distance from it, how far it has opened up, and how much of it is lit. */
  private u: Record<string, THREE.IUniform> = { uEye: { value: EYE }, uOpen: { value: 0 }, uFade: { value: 0 } };
  /** The picture as a landscape, and what stands in front of it. */
  private ground: Ground | null = null; private standing: Standing | null = null; private lights: Lights | null = null; private rush: Rush; private glare: Glare | null = null; private data: PlaceData | null = null; private ship = new Ship(); private ring = new Ring();
  private scene = new THREE.Scene();
  private finds: Thing[] = []; private starAt = new Float32Array(0); private sun = new THREE.Vector3(); private env: THREE.WebGLRenderTarget | null = null; private tint = new THREE.Color(0.2, 0.2, 0.25);
  // Circling
  private anchor = new THREE.Vector3(); private now = { az: 0, el: 0, d: EYE }; private want = { az: 0, el: 0, d: EYE }; private spin = { az: 0, el: 0 }; private holding = false; private idle = 0; private trip: Trip | null = null; /** How fast the arrival runs: quicker for someone who has seen it. */ private haste = 1; private pan = new THREE.Vector3(); private pointer: { x: number; y: number } | null = null; private hoverAt: Thing | null = null; private hoverWait = 0;
  /** Where the camera sits behind the ship and what it looks at, in ship's lengths: high enough that the picture fills the screen. */
  pose = { back: 4.3, up: 3.6, ahead: 3.9, down: 2.6 };
  // Without an end (endless.ts)
  private endless: Endless | null = null; private sheets: Sheets | null = null;
  /** How far the picture has been laid out for flying, 0 to 1; in flight every place here is one in that, not in the picture as it was taken. */
  private free = 0; private get laid() { return glide(this.free); }
  /** The copy Starship is over, whose rings and finds are the ones there are; and whether she is on the side of it where they are. */
  private host: { x: number; y: number; t: 1 | -1; k: number } = { x: 0, y: 0, t: 1, k: 0 }; private hosted = true; /** How much of what is on that copy alone is lit: it goes out before another one is hers. */ private hostK = 1;
  /** The sheet the ship is over, and the one the camera is: it follows her through. */
  private over = 0; private eyeOver = 0; /** How far open the way through a sheet is. */ private hole = 0; /** On the way back from a flight. */ private coming = false; /** How long the engines have been flat out with no lap on: she goes faster and faster. */ private run = 0; private held_ = 1; private parted = 0; /** 1: the camera is under the ship, not over her. */ private under = 0;
  // Laps
  /** The way round this place, if it has one, as it lies in the picture; the same laid out; and the lap being flown. */
  way: Way | null = null; private round: Way | null = null; lap: Lap | null = null; private rings: Rings | null = null; private ghost: Ghost | null = null; private goal = -1; private goalWait = 0; private ringsK = 0; private ghostK = 0; /** Just been through a ring: the ship leaps. */ private kick = 0; /** Seconds since the lap ended; she flies herself then. */ private rest = 0; private beside = 0;
  // Flying
  /** Which way is up in flight. Exploring, the picture hangs upright as Roman took it; flying, it is the ground: over its clouds, down into its hollows. Turns the one into the other. */
  private lie = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
  private pos = new THREE.Vector3(); private yaw = 0; private pitch = 0; private rate = { yaw: 0, pitch: 0 }; private speed = 0; private push = 0; private bank = 0; private chase = 0; private eyeAt = new THREE.Vector3(); private lookAt = new THREE.Vector3(); private turn = 1;
  private t = 0; private clock = 0; private open = 0; private fade = 0; private ringK = 0; private frameK = 0; private hue = new THREE.Color(1, 0.75, 0.5); private last = new THREE.Vector3(); private move = new THREE.Vector3();
  private w = 1; private h = 1; private slow = 0; private quick = 0; private brisk = 0; /** The screen's own time for a frame. */ private beat = 1 / 60; /** Times it has had to draw coarser: slower each time to try finer again. */ private wary = 0; private dpr = 1; /** Share of the full sharpness, on a machine that cannot keep up with it. */ private res = 1;

  constructor(canvas: HTMLCanvasElement, private lite: boolean, private calm = false) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', alpha: false });
    this.renderer.autoClear = false; this.renderer.toneMapping = THREE.ACESFilmicToneMapping; this.renderer.toneMappingExposure = 1.05;
    this.rush = new Rush(lite ? 420 : 900); this.scene.add(this.ship.group, this.ship.lights);
  }

  size(w: number, h: number, dpr: number) { this.w = w; this.h = h; this.dpr = dpr; this.cam.aspect = w / h; this.fit(); }
  /** As sharp as the screen, up to as many pixels as a good laptop draws in a few milliseconds; fewer where that is still too many. */
  private fit() { const most = this.lite ? 2.2e6 : 4.2e6; this.renderer.setPixelRatio(Math.min(this.dpr, 2, Math.max(0.75, Math.sqrt(most / (this.w * this.h)))) * this.res); this.renderer.setSize(this.w, this.h, false); }

  // ── Arriving ──
  // Parsing a downloaded model cannot be stopped. Release the maps waiting
  // alongside it as soon as the visit ends, even if the parser is stuck.
  private async loadShip(signal: AbortSignal | undefined, progress: (k: number) => void) {
    if (this.ship.ready || signal?.aborted) return;
    let cancel!: () => void;
    const cancelled = new Promise<void>(done => { cancel = done; });
    signal?.addEventListener('abort', cancel);
    try { await Promise.race([this.ship.load(signal, progress), cancelled]); }
    catch (e) { if (!signal?.aborted) console.warn('starship', e); }
    finally { signal?.removeEventListener('abort', cancel); }
  }

  async enter(
    place: PlaceDef, view: View | null = null, onProgress: (k: number) => void = () => {},
    /** Stay on the picture until told: race(), or goOn(). */ hold = false,
    /** The gallery has already drawn the picture. Go on from there. */ seen = false,
    signal?: AbortSignal,
    /** Finds from this same visit survive a replacement canvas. */ visited: readonly string[] = [],
  ) {
    this.stage = 'loading'; this.onStage('loading'); this.place = place; this.chosen = null; this.found.clear();
    for (const id of visited) this.found.add(id);
    // Map preparation and the model loader advance independently. Leave
    // the last tenth for scene construction and the initial shader draws.
    let maps = 0, model = this.ship.ready ? 1 : 0;
    const progress = () => onProgress(0.8 * maps + 0.1 * model);
    const [d] = await Promise.all([
      loadPlace(place.id, this.renderer, k => { maps = k; progress(); }, place.people?.stars, signal),
      this.loadShip(signal, k => { model = k; progress(); }),
    ]);
    if (signal?.aborted || this.place !== place) { d.picture.dispose(); d.cuts?.sheet.dispose(); return; }
    this.clear(); this.data = d; if (d.glare) { this.glare = new Glare(d.glare, this.u); this.scene.add(this.glare.mesh); } else { this.ground = new Ground(d, this.u, this.lite); if (d.cuts) this.standing = new Standing(d, d.cuts, this.u); }
    if (d.free) { const lap = place.lap ?? placeById(place.id)?.lap; this.endless = layOut(d.aspect, d.relief, d.free, lap ? lap.way.map(([x, y, z]) => this.spot(x, y, z)) : null); if (this.glare) this.endless.rise = (u, v) => this.glare!.heightAt(u * 2 - 1, 1 - v * 2); if (this.ground) { this.sheets = new Sheets(d, this.endless, this.ground, this.u, this.lite); this.ground.added = (q) => this.sheets?.lay(q); } }
    const A = d.aspect; this.sun.fromArray(place.look.sun);
    this.finds = place.finds.map((f, i) => { const deep = f.z ?? (place.people ? deepAt(d.relief, f.x, f.y) : d.finds[i] - (f.before ?? 0.02)); return { kind: 'find' as const, id: f.id, n: i, p: this.spot(f.x, f.y, deep), deep, u: f.x, v: f.y, color: this.colorAt(f.x, f.y), from: f.from ?? clamp(3.9 * f.w * A * (EYE + deep) / EYE, place.people ? 0.006 : 0.055, place.look.near ?? 1.05), flat: !!place.people && !!f.near }; }); for (const f of this.finds) (f as Thing).q = this.endless ? this.endless.laid(f.p) : f.p;
    if (place.people) this.lights = new Lights(d, this.u, place, (u, v) => this.colorAt(u, v), EYE, this.lite, this.endless);
    if (place.lap) { const E = this.endless; this.way = new Way(place.lap.way.map(([x, y, z]) => this.spot(x, y, z))); this.round = E ? this.way.moved((p) => E.laid(p, p)) : this.way; this.lap = new Lap(this.round, null, E ? (p) => E.taken(p, p) : undefined); this.rings = new Rings(this.round); this.ghost = new Ghost(this.ship); this.scene.add(this.ghost.group, this.ghost.tail); }
    onProgress(0.95);
    this.ring.setFrame(A, place.look.rule ?? 0.5); this.env?.dispose(); this.env = this.ship.surround(d, this.renderer); this.scene.environment = this.env.texture;
    // Everything drawn once while the title is still up: the graphics chip gets its programs ready now, not in the first second of the flight.
    const u = this.u; this.ship.group.visible = true; u.uOpen.value = 1; u.uFade.value = 1; this.look(0); if (this.way) { this.rings!.update(1, 0, 0, 99, 1, this.hue); this.ghost!.update(1, (t, o) => this.round!.point(20 + t * 20, o), 1, this.cam.position, this.cam.position); this.ringsK = 0.02; } this.draw(); this.ringsK = 0; if (this.endless) { this.free = 1; this.survey(0); this.draw(); this.free = 0; this.survey(0); } this.ghost?.update(0, (_, o) => o, 0, this.pos, this.pos); u.uOpen.value = 0; u.uFade.value = 0;
    if (view) this.restore(view); else this.begin();
    this.held = hold;
    if (seen) { this.fade = 1; if (!view) this.t = 1.7; }
    onProgress(1);
  }
  private held = false;
  /** On with the way in. */
  goOn() { this.held = false; }
  /** Roman's full-size picture of a find, for when the camera is near it. */
  private finer(id: string | null) { const f = this.place?.finds.find((x) => x.id === id && x.near); if (f && (f.by || this.data!.close.includes(f.id))) this.ground?.bring(f.id, f.x, f.y, f.near!, !!f.by); }
  private clear() { this.sheets?.dispose(); this.sheets = null; this.endless = null; this.round = null; this.free = this.hole = this.run = 0; this.host = { x: 0, y: 0, t: 1, k: 0 }; this.ground?.dispose(); this.ground = null; this.standing?.dispose(); this.standing = null; this.lights?.dispose(); this.lights = null; if (this.ghost) { this.scene.remove(this.ghost.group, this.ghost.tail); this.ghost.dispose(); this.ghost = null; } this.rings?.dispose(); this.rings = null; this.way = this.lap = null; this.rest = this.kick = this.ghostK = this.ringsK = 0; this.dim = 1; this.goal = -1; if (this.glare) { this.scene.remove(this.glare.mesh); this.glare.dispose(); this.glare = null; } this.data?.picture.dispose(); this.data = null; }
  private spot(x: number, y: number, deep: number) { const s = (EYE + deep) / EYE; return new THREE.Vector3((x * 2 - 1) * this.data!.aspect * s, (1 - y * 2) * s, -deep); }
  private colorAt(x: number, y: number): [number, number, number] { const { tint } = this.data!, i = (Math.min(tint.h - 1, Math.floor(y * tint.h)) * tint.w + Math.min(tint.w - 1, Math.floor(x * tint.w))) * 3, c = [tint.rgb[i], tint.rgb[i + 1], tint.rgb[i + 2]], m = Math.max(...c, 0.02); return [c[0] / m, c[1] / m, c[2] / m]; }

  /** From the picture, as released. */
  begin() {
    this.t = 0; this.fade = 0; this.open = 0; this.anchor.set(0, 0, 0); this.now = { az: 0, el: 0, d: EYE }; this.want = { ...this.now }; this.spin = { az: 0, el: 0 }; this.chase = 0; this.trip = null; this.haste = 1; this.chosen = null; this.push = 0; this.rest = 0; this.last.set(0, 0, EYE);
    this.pos.set(0.34, -0.30, EYE + 0.35); this.yaw = -0.05; this.pitch = 0.05; this.ship.group.visible = false; this.set('picture');
  }
  private restore(v: View) {
    this.fade = 0; this.open = 1; this.trip = null; this.chase = 0; this.anchor.set(v.at[0], v.at[1], v.at[2]); this.now = { az: v.az, el: v.el, d: clamp(v.d, this.close, FAR) }; this.want = { ...this.now }; this.chosen = this.byId(v.on) ?? { kind: 'spot', id: 'spot', n: 0, p: this.anchor.clone(), deep: -this.anchor.z, u: 0.5, v: 0.5, color: [1, 0.8, 0.6] };
    if (this.chosen.kind !== 'spot') this.anchor.copy(this.chosen.p); this.pos.copy(this.berth()); this.ship.group.visible = true; this.finer(this.chosen.kind === 'find' ? this.chosen.id : null); this.set('explore'); this.arrived();
  }
  private snapshot(at: THREE.Vector3, camera: Pick<View, 'd' | 'az' | 'el'>): View {
    const r = (x: number) => +x.toFixed(4);
    const on = this.chosen && this.chosen.kind !== 'spot' && this.chosen.kind !== 'home' ? this.chosen.id : null;
    return { at: [r(at.x), r(at.y), r(at.z)], d: r(camera.d), az: r(wrap(camera.az)), el: r(camera.el), on };
  }
  get view() { return this.snapshot(this.anchor, this.want); }
  /** A replacement canvas has no trip to finish. Pair the chosen find with
   * its own distance and angle even if the old camera was still en route. */
  get recoveryView() { return this.trip ? this.snapshot(this.trip.to.a, this.trip.to) : this.view; }
  private set(s: Stage) { if (this.stage !== s) { this.stage = s; this.onStage(s); } }

  // ── Laid out for flying, and as it was taken ──
  /** Something of the picture, laid out, where Starship's own copy has it; and the other way round. */
  private there(p: THREE.Vector3, out = new THREE.Vector3()) { const h = this.host; return out.set(h.t * p.x + h.x, h.t * p.y + h.y, p.z + h.k * APART); }
  private own(p: THREE.Vector3, out = new THREE.Vector3()) { const h = this.host; return out.set(h.t * (p.x - h.x), h.t * (p.y - h.y), p.z - h.k * APART); }
  private facing(d: THREE.Vector3, out = new THREE.Vector3()) { const { t } = this.host; return out.set(t * d.x, t * d.y, d.z); }
  /** Where something laid out is seen, from here: far off it has bent round. */
  private seen(p: THREE.Vector3, out = new THREE.Vector3()) { const E = this.endless, e = this.cam.position, level = this.host.k * APART - e.z; out.copy(p); return E ? E.bend(out.sub(e), level, E.lean(level)).add(e) : out; }
  /** From where Starship is laid out to where that is in the picture as it was taken. */
  private apart(p: THREE.Vector3) { return this.endless ? this.endless.taken(p).sub(p) : new THREE.Vector3(); }
  /** All that flies, moved. */
  private carry(m: { move: (p: THREE.Vector3) => THREE.Vector3; turn: 1 | -1 }, k: number) { for (const p of [this.pos, this.eyeAt, this.lookAt, this.last, this.cam.position]) m.move(p); const h = m.move(new THREE.Vector3(this.host.x, this.host.y, 0)); this.host = { x: h.x, y: h.y, t: (this.host.t * m.turn) as 1 | -1, k: this.host.k - k }; if (m.turn < 0) this.yaw = wrap(this.yaw + Math.PI); this.over -= k; this.eyeOver -= k; }
  /** The end of a flight: the copy Starship is over becomes the picture itself, and she is somewhere in it, as it was taken. On the wrong side of a sheet that takes a cut. */
  private land() {
    const E = this.endless; if (!E) return; const right = this.over % 2 === 0, k = right ? this.over : this.over + 1, c = E.copy(k, this.pos.x, this.pos.y); this.carry(E.rehome(c, k), k); this.host = { x: 0, y: 0, t: 1, k: 0 }; this.hosted = true; this.hostK = 1; this.over = this.eyeOver = 0; this.hole = this.run = 0;
    if (!right) { this.fade = this.free = this.chase = 0; const up = 0.4 - this.pos.z; this.pos.z += up; this.cam.position.z += up; } const d = this.apart(this.pos); for (const p of [this.pos, this.eyeAt, this.lookAt, this.last, this.cam.position]) p.add(d);
  }

  // ── Choosing ──
  byId(id: string | null): Thing | null {
    if (!id || !this.data) return null; const f = this.finds.find((x) => x.id === id); if (f) return f; const m = id.match(/^([sgb])(\d+)$/); if (!m) return null; const i = +m[2] - 1;
    if (i < 0) return null;
    if (m[1] === 'b') { const s = this.lights?.star(i); if (!s) return null; const deep = deepAt(this.data.relief, s.u, s.v); return { kind: 'beat', id, n: i, p: this.spot(s.u, s.v, deep), deep, u: s.u, v: s.v, color: this.colorAt(s.u, s.v), from: BESIDE }; }
    const c = this.data.cuts; if (c && i < c.n) { const o = i * 10, r = c.rows, star = r[o + 9] === 0; if (star === (m[1] === 's')) return { kind: star ? 'star' : 'galaxy', id, n: i, p: this.spot(r[o], r[o + 1], r[o + 2]), deep: r[o + 2], u: r[o], v: r[o + 1], color: this.colorAt(r[o], r[o + 1]) }; }
    return null;
  }
  /** What is under a point of the page, if it is inside the ring. */
  pick(x: number, y: number, slop = 16): Thing | null {
    const { ring } = this.readout; if (!this.data || this.stage !== 'explore' || this.trip || Math.hypot(x - ring.x, y - ring.y) > ring.r * 1.04) return null;
    const m = new THREE.Matrix4().multiplyMatrices(this.cam.projectionMatrix, this.cam.matrixWorldInverse).elements, W = this.w / 2, H = this.h / 2; let best: string | null = null, score = slop;
    const test = (px: number, py: number, pz: number, id: () => string, ease: number) => { const w = m[3] * px + m[7] * py + m[11] * pz + m[15]; if (w < 0.004) return; const sx = ((m[0] * px + m[4] * py + m[8] * pz + m[12]) / w + 1) * W, sy = (1 - (m[1] * px + m[5] * py + m[9] * pz + m[13]) / w) * H, d = Math.hypot(sx - x, sy - y) - ease; if (d < score) { score = d; best = id(); } };
    for (const f of this.finds) test(f.p.x, f.p.y, f.p.z, () => f.id, 9);
    const L = this.lights; if (L?.n) for (let i = 0, a = L.spots; i < L.n; i++) test(a[i * 3], a[i * 3 + 1], a[i * 3 + 2], () => `b${i + 1}`, 2);
    const c = L?.n ? null : this.data.cuts; if (c) for (let i = 0; i < c.n; i++) { const o = i * 10, r = c.rows, s = (EYE + r[o + 2]) / EYE; test((r[o] * 2 - 1) * this.data.aspect * s, (1 - r[o + 1] * 2) * s, -r[o + 2], () => `${r[o + 9] === 0 ? 's' : 'g'}${i + 1}`, i < 60 ? 5 : 1.5); }
    return this.byId(best);
  }
  /** The side of a thing that Roman photographed: round, and above. */
  private side(p: THREE.Vector3) { const x = -p.x, y = -p.y, z = EYE - p.z; return { az: Math.atan2(x, z), el: Math.atan2(y, Math.hypot(x, z)) }; }
  /** Go there. */
  travel(t: Thing, d?: number) {
    if (!this.data) return; if (this.stage === 'fly') this.stop(); const a = this.anchor.clone(), hop = a.distanceTo(t.p), near = d ?? (t.kind === 'find' ? t.from! : t.kind === 'beat' ? clamp(this.want.d, 0.05, BESIDE) : t.kind === 'galaxy' ? clamp(this.want.d, 0.06, 0.3) : clamp(this.want.d, 0.12, 0.45));
    // Turn a little on the way, toward where it can be seen from: the side Earth is on.
    const f = this.side(t.p), was = clamp(wrap(this.want.az - this.side(this.anchor).az), -0.5, 0.5); this.trip = { from: { a, d: this.now.d, az: this.now.az, el: this.now.el, fov: this.cam.fov }, to: { a: t.p.clone(), d: near, az: this.now.az + wrap(f.az + (was * 0.3 + (t.kind === 'home' ? 0.42 : t.n % 2 ? -0.24 : 0.22)) * (t.flat ? 0.3 : 1) - this.now.az), el: f.el + (clamp(this.want.el - f.el, -0.2, 0.4) * 0.3 + 0.08) * (t.flat ? 0.4 : 1) }, hop, t: 0, T: this.calm ? 0.01 : clamp(1.7 + 0.9 * Math.log2(1 + hop / Math.max(0.1, this.now.d)), 1.7, 4.2), first: false, ship: this.pos.clone() };
    this.finer(t.kind === 'find' ? t.id : null); this.chosen = t; this.spin = { az: 0, el: 0 }; this.ringK = Math.min(this.ringK, 0.35); if (this.calm) this.fade = 0; this.onArrive(null);
  }
  /** Everything at once, from a little to one side. */
  home() { const c = this.finds[0]; if (!c) return; const mid = this.finds.reduce((s, f) => s.add(f.p), new THREE.Vector3()).multiplyScalar(0.5 / this.finds.length); this.travel({ kind: 'home', id: 'home', n: 0, p: mid, deep: -mid.z, u: 0.5, v: 0.5, color: [1, 0.82, 0.62] }, this.cam.aspect < 1 ? 3.3 : 2.9); }
  /** The star of a crowd that has been chosen. */
  star(id: string) { return id[0] === 'b' ? this.lights?.star(+id.slice(1) - 1) ?? null : null; }
  /** What a point of Roman's picture is, as somewhere to go: a find or a galaxy if one is there, or else whatever is that way. */
  at(u: number, v: number): Thing {
    const f = this.finds.map((x) => ({ x, d: Math.hypot((x.u - u) * this.data!.aspect, x.v - v) })).sort((a, b) => a.d - b.d)[0]; if (f && f.d < 0.05) return f.x;
    const deep = this.glare ? -0.1 : deepAt(this.data!.relief, u, v) - 0.02;
    return { kind: 'spot', id: 'spot', n: 0, p: this.spot(u, v, deep), deep, u, v, color: this.colorAt(u, v) };
  }
  
  private arrived() {
    const c = this.chosen; if (!c) return; this.lights?.begin(c.id); if (c.kind === 'find' && !this.found.has(c.id)) { this.found.add(c.id); this.onFind(c.id); } this.onArrive(c);
  }

  // ── Hands ──
  /** A tap while it is still on its way in: go on. */
  hurry() { if (this.stage === 'picture' || this.stage === 'arriving') this.haste = 4; }
  drag(dx: number, dy: number, dt: number) { if (this.stage !== 'explore' || this.trip) return; const k = 0.0068; this.want.az -= dx * k; this.want.el = clamp(this.want.el + dy * k, -1.45, 1.45); this.holding = true; this.idle = 0; const f = Math.min(1, 0.35); this.spin.az += (-dx * k / Math.max(0.004, dt) - this.spin.az) * f; this.spin.el += (dy * k / Math.max(0.004, dt) - this.spin.el) * f; }
  /** Let go: it carries on, slowing. Held still first, it does not. */
  release(still: boolean) { this.holding = false; if (still) this.spin = { az: 0, el: 0 }; this.spin.az = clamp(this.spin.az, -2.6, 2.6); this.spin.el = clamp(this.spin.el, -1.8, 1.8); }
  zoom(by: number) { if (this.stage !== 'explore' || this.trip) return; this.want.d = clamp(this.want.d * by, this.close, FAR); this.idle = 0; }
  /** As close as it goes. */
  private get close() { return this.place?.people ? 0.004 : NEAR; }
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
    else { const f = new THREE.Vector3().subVectors(this.anchor, this.cam.position).normalize(); [this.yaw, this.pitch] = this.heading(f); this.pitch = clamp(this.pitch, -1.2, 1.2); this.pos.copy(this.anchor).addScaledVector(f, -Math.max(0.62, this.now.d * 0.55)); this.endless?.laid(this.pos, this.pos); }
    this.aloft(); this.chosen = null; this.onArrive(null); this.set('fly');
  }
  /** The camera goes on from where it is; and so does everything else, while the picture is laid out under the ship. */
  private aloft() { const d = this.apart(this.pos); this.eyeAt.copy(this.cam.position).sub(d); this.lookAt.copy(this.anchor).sub(d); this.last.sub(d); this.over = this.eyeOver = 0; this.hole = this.run = 0; this.held_ = 1; }
  /** Straight in front of a ring, far enough off to get up to speed: whoever touches nothing goes through it. */
  private line(ring: number) {
    const w = this.round!, g = w.gates[ring]; this.host = { x: 0, y: 0, t: 1, k: 0 }; this.hosted = true; this.hostK = 1; this.lap!.reset(); this.rings!.forget(); this.goal = ring; this.rest = this.kick = this.push = 0; this.beside = g.k; this.pos.copy(g.p).addScaledVector(g.f, -RUN_UP); const low = this.ground_(this.pos) + 0.05 - this.pos.z; if (low > 0) this.pos.z += low;
    [this.yaw, this.pitch] = this.heading(g.p.clone().sub(this.pos)); this.pitch = clamp(this.pitch, -1.2, 1.2); this.rate = { yaw: 0, pitch: 0 }; this.speed = (this.place!.look.cruise ?? 0.12) * 0.8;
  }
  /** Again, from the ring the last lap began at; or, sent one to beat, from where that one began. */
  race(ring = this.lap?.rival?.at.length && !this.lap.done && !this.lap.on ? this.lap.rival.first : this.lap?.first ?? 0) {
    if (!this.way) return;
    this.control = 'manual';
    this.held = false; const cut = this.stage !== 'explore'; this.trip = null; this.fade = 0; this.open = 1; this.line(ring); this.chosen = null; if (cut) { this.chase = 1; this.free = 1; this.over = this.eyeOver = 0; this.hole = this.run = 0; const f = this.dir(); this.eyeAt.copy(this.pos).addScaledVector(f, -LENGTH * 6).add(new THREE.Vector3(0, LENGTH * 2.4, 0).applyQuaternion(this.lie)); this.turnTo(this.lie, 1); this.lookAt.copy(this.pos); this.last.copy(this.eyeAt); }
    else this.aloft(); this.ship.group.visible = true; this.onArrive(null); this.set('fly');
  }
  // ── By herself ──
  /** Nobody is at the stick: she goes round past what there is to see, on and on; or, once it is time, down through the picture and out of its back. */
  get auto() { return this.control === 'auto'; }
  /** Steering briefly during the tour must not enter a timed lap. Crossing a
   * gate in manual flight still starts the clock, as does choosing Race. */
  private control: 'auto' | 'temporary' | 'manual' = 'manual';
  private alone = 0; /** Seconds until she leaves; none, and she stays. */ private until = Infinity; private diving = 0; private lost = true; private opening = 0;
  /** She has gone through the picture. */
  onThrough: () => void = () => {};
  /** She flies by herself from here on. From the picture as it was released: it opens under her as she goes into it. secs: for so long, and then out of the back of it. */
  sail(secs = Infinity) {
    if (!this.data || this.stage === 'loading' || this.stage === 'leaving') return; this.until = secs; this.diving = this.sure = this.insist = 0; if (this.auto && this.stage === 'fly') return; const from = this.stage; this.control = 'auto'; this.alone = 0; this.lost = true; this.steer = { x: 0, y: 0, boost: false, active: false };
    if (from === 'explore') this.fly();
    else if (from !== 'fly') { this.held = false; this.trip = null; this.haste = 1; this.fade = 1; this.opening = this.open; this.anchor.set(0, 0, 0); this.lap?.reset(); if (this.way) this.line(0); else { this.pos.set(0, -0.4, 0); this.pos.z = this.endless ? this.ground_(this.pos) + 0.2 : 0.3; this.yaw = this.pitch = 0; this.speed = 0.1; this.rate = { yaw: 0, pitch: 0 }; } this.aloft(); this.chosen = null; this.ship.group.visible = true; this.ship.group.scale.setScalar(1); this.onArrive(null); this.set('fly'); }
    this.lap?.reset(); this.rest = 0; this.goal = -1;
  }
  /** Take the controls where the ship is now, without snapping to a gate. */
  take(temporary = false) {
    if (!this.auto) return;
    this.control = temporary ? 'temporary' : 'manual';
    this.diving = this.sure = this.insist = 0;
    this.until = Infinity;
    this.goal = -1;
    this.goalWait = 0;
    this.lap?.reset();
    this.rings?.forget();
    this.steer = { x: 0, y: 0, boost: false, active: true };
  }
  private solo(dt: number): { x: number; y: number; boost: boolean; slow: number } {
    this.alone += dt; const w = this.round; if (this.alone > this.until && !this.diving) this.diving = 1e-4;
    // Out through the back of it: a long look down, and in.
    if (this.diving) { this.diving += dt; return { x: 0, y: -Math.min(1, this.diving / 0.9), boost: this.diving > 0.5, slow: 0 }; }
    if (!w) { const f = [...this.finds].map((f) => ({ f, d: this.there(f.q!).sub(this.pos) })).filter((q) => q.d.length() > 0.45 && q.d.angleTo(this.dir()) < 1.5).sort((a, b) => a.d.length() - b.d.length())[0], to = f ? this.there(f.f.q!) : this.pos.clone().addScaledVector(this.dir(this.yaw + 0.5, 0), 1); to.z = Math.max(to.z + 0.12, this.ground_(to, this.over) + 0.1); const [x, y] = this.toward(to); return { x: x * 0.6, y, boost: false, slow: 0 }; }
    // Round the way that goes past everything, a good look ahead: she hurries where it is straight.
    const own = this.own(this.pos, this.v2), [k] = this.lost ? w.beside(own) : w.beside(own, this.along, 8, 40); this.lost = false; this.along = k; const f = this.dir(undefined, undefined, this.v1).clone(), [x, y] = this.toward(this.there(w.point(k + (0.18 + 0.46 * this.speed) * w.per))); let bend = 0; for (const n of [0.2, 0.4, 0.6]) bend = Math.max(bend, f.angleTo(this.facing(w.along(k + n * w.per), this.v3)));
    return { x: clamp(x, -0.8, 0.8), y, boost: this.alone > 2.2 && bend < 0.6, slow: 0.3 * THREE.MathUtils.smoothstep(bend, 0.5, 1.3) };
  }
  /** Who flies beside you from now on. */
  set rival(r: Rival | null) { const E = this.endless; if (this.lap) this.lap.rival = r && E && r.at.length ? new Rival(r.name, r.time, r.first, r.at.map((p) => E.laid(p)), this.round!) : r; this.ghostK = 0; }
  /** The lap that has just ended. */
  get resting() { return this.rest > 0; }
  // ── Leaving ──
  private folding: { t: number; T: number; a: THREE.Vector3; d: number; az: number; el: number; fov: number; open: number; done: () => void } | null = null;
  /** Everything flat again, and back to where the picture was taken from: it fills the screen as it was released, and the line outside takes over. */
  fold(): Promise<void> {
    this.ground?.stopRequests();
    if (!this.data || this.stage === 'loading' || this.stage === 'picture') { this.held = true; return Promise.resolve(); }
    if (this.stage === 'fly') { this.land(); const c = this.cam.position, at = this.pos.clone().addScaledVector(this.dir(), 0.30), v = new THREE.Vector3().subVectors(c, at), d = clamp(v.length(), 0.12, 1.2); this.rest = 0; this.lap?.reset(); this.rings?.forget(); this.anchor.copy(at); this.now = { az: Math.atan2(v.x, v.z), el: Math.asin(clamp(v.y / v.length(), -1, 1)), d }; }
    this.trip = null; this.chosen = null; this.spin = { az: 0, el: 0 }; this.onArrive(null); this.set('leaving');
    return new Promise((done) => { this.folding = { t: 0, T: this.calm ? 0.01 : 1.25, a: this.anchor.clone(), d: this.now.d, az: wrap(this.now.az), el: this.now.el, fov: this.cam.fov, open: this.open, done }; });
  }
  /** If the canvas goes away, navigation no longer needs to wait for a final frame. */
  cancelFold() {
    this.folding?.done();
    this.folding = null;
  }
  private unfold(dt: number) {
    const F = this.folding!; F.t += dt; const k = clamp(F.t / F.T, 0, 1), e = glide(k); this.anchor.copy(F.a).multiplyScalar(1 - e); this.now = { az: F.az * (1 - e), el: F.el * (1 - e), d: Math.exp(lerp(Math.log(F.d), Math.log(EYE), e)) }; this.want = { ...this.now }; this.open = F.open * (1 - ease((k - 0.15) / 0.85)); this.chase *= 1 - e; this.dim = lerp(this.dim, 1, e);
    if (k > 0.4) this.ship.group.visible = false; if (k >= 1) { this.folding = null; this.held = true; this.chase = 0; this.set('picture'); F.done(); }
  }
  /** Hand the controls back: to the nearest thing there is to see. */
  stop() {
    if (this.stage !== 'fly') return;
    this.control = 'manual';
    this.land(); this.rest = 0; this.lap?.reset(); this.rings?.forget(); const near = [...this.finds].sort((a, b) => a.p.distanceTo(this.pos) - b.p.distanceTo(this.pos))[0], c = this.cam.position, at = this.pos.clone().addScaledVector(this.dir(), 0.30), v = new THREE.Vector3().subVectors(c, at), d = clamp(v.length(), 0.12, 1.2);
    this.anchor.copy(at); this.now = { az: Math.atan2(v.x, v.z), el: Math.asin(clamp(v.y / v.length(), -1, 1)), d }; this.want = { ...this.now }; this.spin = { az: 0, el: 0 }; this.idle = 0; this.set('explore'); this.travel(near); this.coming = this.free > 0;
  }
  private dir(yaw = this.yaw, pitch = this.pitch, out = new THREE.Vector3()) { return out.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)).applyQuaternion(this.lie); }
  /** The heading that a direction in the place is: round, and up. */
  private heading(d: THREE.Vector3): [number, number] { const v = d.clone().applyQuaternion(this.lie.clone().invert()); return [Math.atan2(v.x, -v.z), Math.atan2(v.y, Math.hypot(v.x, v.z))]; }
  /** Turn the ship to a heading, by way of what lies between. */
  private turnTo(lie: THREE.Quaternion | null, k: number) { const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(this.pitch, -this.yaw, 0, 'YXZ')); if (lie) q.premultiply(lie); this.ship.group.quaternion.slerp(q, k); }

  // ── Every frame ──
  /** One frame. `show` false moves everything on without drawing (for tests). */
  frame(dt: number, show = true) {
    if (!this.data || !this.place) { this.renderer.clear(); return; }
    // A slow display still gets the full visible passage. Keep each turn,
    // climb and camera correction small, and update terrain and draw once.
    // Leave hand steering and timed laps on their original 100 ms budget.
    const scripted = this.auto || this.stage === 'picture' || this.trip || this.folding;
    dt = clamp(dt, 0, scripted ? 0.5 : 0.1);
    if (show) this.pace(dt);
    const steps = scripted ? Math.max(1, Math.ceil(dt / 0.05)) : 1;
    for (let i = 0; i < steps; i++) this.advance(dt / steps);
    this.survey(dt);
    const f = ease(this.fade); this.u.uOpen.value = this.open; this.dim += (this.back - this.dim) * (1 - Math.exp(-dt * 1.6)); this.u.uFade.value = f * this.dim; if (this.lights) this.lights.fade.value = f * ease((this.open - 0.4) / 0.6) * (this.stage === 'fly' ? ease(this.hostK) : 1); if (show) this.ground?.update(dt, this.renderer, this.cam, this.h * this.renderer.getPixelRatio() / (2 * Math.tan(this.cam.fov * THREE.MathUtils.DEG2RAD / 2)), this.stage === 'fly' ? this.pos.clone().addScaledVector(this.dir(), 0.25 + this.speed * 1.6) : null, this.sheets && this.free > 0 ? this.copyOf : null);
    this.move.subVectors(this.cam.position, this.last).divideScalar(Math.max(dt, 1e-3)); if (this.move.lengthSq() > 25) this.move.setScalar(0); this.last.copy(this.cam.position); this.move.multiplyScalar(this.calm ? 0 : 0.035);
    this.glare?.update(dt, this.stage === 'fly' && this.way ? 0 : clamp((this.found.size - 1) / Math.max(1, this.finds.length - 1), 0, 1), f);      // the city is flown through at its full height
    this.lights?.update(dt, this.calm); this.marshal(dt); this.halo(dt, f); if (show) this.draw(); this.report();
  }
  private advance(dt: number) {
    this.t += dt * (this.stage === 'picture' ? this.haste : 1); this.clock += dt; this.fade = Math.min(1, this.fade + dt / 0.9);
    if (this.stage === 'picture' && !this.held && this.t > (this.calm ? 1.6 : 2.8)) this.launch();
    // Back from flying, everything round about stays until the camera is nearly where it is going, and looks at the picture again.
    const T = this.coming ? this.trip : null; if (this.stage === 'fly' || !T) this.coming = false;
    this.free = this.stage === 'fly' ? Math.min(1, this.free + dt / 1.8) : T ? Math.min(this.free, 1 - ease((T.t / T.T - 0.60) / 0.4)) : Math.max(0, this.free - dt / (this.stage === 'leaving' ? 0.6 : 1.1)); if (!this.endless || (this.calm && this.free < 1)) this.free = this.stage === 'fly' && this.endless ? 1 : 0;
    if (this.stage === 'fly') { if (this.open < 1) { this.opening = Math.min(1, this.opening + dt / 1.9); this.open = Math.max(this.open, ease(this.opening)); } this.pilot(dt); } else { this.control = 'manual'; this.circle(dt); }
    this.look(dt);
  }
  /** Which sheets and copies are in sight, once there are any. */
  private survey(dt: number) {
    if (!this.endless || this.free <= 0) { this.glare?.see(this.cam.position, 0, []); return; } const flying = this.stage === 'fly', d = this.apart(flying ? this.pos : this.endless!.laid(this.pos)), c = this.cam.position; this.eye.copy(c); this.sight.from.copy(c); (flying ? this.sight.from : this.eye)[flying ? 'add' : 'sub'](d);
    this.sight.free = this.laid;
    this.sight.hole = this.hole;
    this.sight.ship.subVectors(this.pos, c);
    // Sheets.near works relative to the eye. Predict where that eye will
    // be. The ship is lower and farther forward, often skimming tiles the
    // camera never gets close enough to resolve.
    this.soon.setScalar(0);
    if (flying) this.soon.addScaledVector(this.dir(), 0.25 + this.speed * 1.6);
    if (this.sheets) this.sheets.look(this.eye, this.cam, dt);
    else this.glare?.see(this.sight.from, this.laid, this.endless.see(this.eye, this.cam, dt, 0), this.endless.B);
  }
  private eye = new THREE.Vector3(); private soon = new THREE.Vector3(); private sight = { free: 0, from: new THREE.Vector3(), ship: new THREE.Vector3(), hole: 0 }; private copyOf = (q: Square) => this.sheets!.near(q, this.soon);
  /** How much of its light the picture keeps, so that what changes in it can be seen: all of it, unless a star that somebody found is looked at. */
  private dim = 1; private get back() { const L = this.lights, c = this.chosen; if (!L || this.open < 0.6) return 1; if (this.stage === 'fly') return L.n > 1000 ? 0.34 : 1; if (!c) return this.dim; return c.kind === 'beat' || L.crowds.has(c.id) || (c.kind === 'home' && L.n > 1000) ? 0.30 : L.along(c.id) >= 0 ? 0.52 : 1; }
  /** The rings and the other ship, while there is flying. */
  private marshal(dt: number) {
    const L = this.lap, R = this.rings; if (!L || !R) return; const flying = this.stage === 'fly', r = L.rival, seen = flying && this.rest === 0 && this.hosted && this.control === 'manual'; this.ringsK += ((seen ? 1 : 0) - this.ringsK) * (1 - Math.exp(-dt * (seen ? 2 : 5))); if (this.ringsK < 0.004 && !seen) this.ringsK = 0;
    if (this.ringsK > 0) { R.update(dt, this.calm ? 0 : this.clock, this.goal, L.on ? 5 : 3, this.ringsK, this.hue); if (this.endless && flying) R.put((g, p, f) => { this.there(g.p, p); f.copy(p).addScaledVector(this.facing(g.f, this.v1), 0.02); this.seen(p, p); this.seen(f, f).sub(p).normalize(); }); }
    // Before the start it waits at the ring; then it leaves with you, from wherever you began.
    const with_you = seen && !!r?.at.length; this.ghostK += ((with_you ? 1 : 0) - this.ghostK) * (1 - Math.exp(-dt * 3)); if (r?.at.length && this.ghostK > 0.01) { const t0 = r.mark(L.on || L.done ? L.first : Math.max(0, this.goal)), t = L.on || L.done ? L.flown : 0; this.ghost!.update(dt, (d, o) => this.seen(this.there(r.place(t0 + t + d, o), o), o), this.ghostK, this.pos, this.cam.position); } else this.ghost!.update(dt, (_, o) => o, 0, this.pos, this.pos);
  }
  private v1 = new THREE.Vector3(); private v2 = new THREE.Vector3();
  /** Off the picture's plane and in: Starship passes, and the camera goes after it. */
  private launch() {
    const first = this.finds[0], L = this.place!.look, f = this.side(first.p); this.finer(first.id); this.chosen = first; this.t = 0; this.ship.group.visible = true; this.set('arriving');
    this.trip = { from: { a: this.anchor.clone(), d: EYE, az: 0, el: 0, fov: this.wide }, to: { a: first.p.clone(), d: first.from!, az: f.az + (L.from?.[0] ?? 0.24) * (first.flat ? 0.3 : 1), el: f.el + (L.from?.[1] ?? 0.12) * (first.flat ? 0.4 : 1) }, hop: 0, t: 0, T: this.calm ? 0.01 : ARRIVE, first: true, ship: this.pos.clone() }; if (this.calm) { this.fade = 0; this.open = 1; }
  }
  /** The angle that fits the whole picture's height, or fills a tall screen with its middle. */
  private get wide() { const fit = 2 * Math.atan(1 / EYE) * THREE.MathUtils.RAD2DEG; return this.cam.aspect < 1 ? fit * 1.02 : Math.min(fit, 2 * Math.atan((this.data?.aspect ?? 1.6) / this.cam.aspect / EYE) * THREE.MathUtils.RAD2DEG) * 0.98; }
  private get lens() { return this.cam.aspect < 1 ? 58 : LENS; }

  private circle(dt: number) {
    if (this.stage === 'picture') return; if (this.folding) { this.unfold(dt); return; } const T = this.trip;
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
      if (!this.holding && this.idle > 2.5 && !this.calm) { const r = wrap(this.want.az - this.side(this.anchor).az); if (r > 0.6) this.turn = -1; else if (r < -0.6) this.turn = 1; this.want.az += dt * 0.030 * ease((this.idle - 2.5) / 3) * this.turn; }
      if (this.pan.lengthSq() > 0) { const r = new THREE.Vector3().setFromMatrixColumn(this.cam.matrixWorld, 0), f = new THREE.Vector3().setFromMatrixColumn(this.cam.matrixWorld, 2).negate(), step = dt * this.now.d * 0.7; this.shift(r.multiplyScalar(this.pan.x * step).addScaledVector(f, this.pan.z * step).add(new THREE.Vector3(0, this.pan.y * step, 0))); }
      // The picture has one side, the one that faces Earth: the view stays on it.
      const s = this.side(this.anchor), a = wrap(this.want.az - s.az), b = this.want.el - s.el, A = clamp(a, -0.8, 0.8), B = clamp(b, -0.7, 0.7); if (A !== a) { this.want.az += A - a; this.spin.az = 0; } if (B !== b) { this.want.el += B - b; this.spin.el = 0; }
      const k = 1 - Math.exp(-dt * 13); this.now.az += (this.want.az - this.now.az) * k; this.now.el += (this.want.el - this.now.el) * k; this.now.d *= Math.exp(Math.log(this.want.d / this.now.d) * (1 - Math.exp(-dt * 8)));
    }
    this.attend(dt);
  }
  /** Where Starship waits: circling in front of what is chosen, small enough not to be in the way. */
  private berth(ahead = 0) {
    // Beside something small that somebody found: outside the ring, up and to the right, where it hides nothing.
    const room = this.room, by = !!this.place!.people && this.now.d < 0.3, r = Math.min(this.now.d, 1.0) * (by ? 0.275 : this.cam.aspect < 1 ? 0.17 : 0.25), a = by ? 0.72 + 0.26 * Math.sin(this.clock * 0.16) + ahead : this.clock * 0.16 + 3.4 + ahead, p = new THREE.Vector3(Math.cos(a) * r, by ? Math.sin(a) * r : (Math.sin(a) * 0.62 - 0.16) * r, (0.42 - 0.20 * Math.sin(a)) * r).add(this.trip ? this.trip.to.a : this.anchor); p.z = Math.max(p.z, this.face(p) - ROOM + room); return p; }
  /** Close to something that somebody found, the ground may come closer than it does anywhere else: some of it is tiny. */
  private get room() { return this.place?.people ? lerp(Math.min(ROOM, this.now.d * 0.5), ROOM, this.chase) : ROOM; }
  private attend(dt: number) {
    const T = this.trip, g = this.ship.group, to = this.berth(), was = this.pos.clone();
    if (T) { const e = T.first ? glide(clamp(T.t / T.T * 1.12, 0, 1)) : glide(clamp(T.t / T.T * 1.06, 0, 1)), mid = T.ship.clone().lerp(to, 0.5).add(new THREE.Vector3(0, 0.10, 0.16).multiplyScalar(clamp(T.hop, 0.2, 1.2))); this.pos.copy(T.ship).multiplyScalar((1 - e) * (1 - e)).addScaledVector(mid, 2 * e * (1 - e)).addScaledVector(to, e * e); }
    else this.pos.lerp(to, 1 - Math.exp(-dt * 3));
    const v = this.pos.clone().sub(was); if (v.length() / Math.max(dt, 1e-3) > 0.004) { const yaw = Math.atan2(v.x, -v.z), pitch = Math.atan2(v.y, Math.hypot(v.x, v.z)), k = 1 - Math.exp(-dt * 5), dy = wrap(yaw - this.yaw); this.yaw = wrap(this.yaw + dy * k); this.pitch += (pitch - this.pitch) * k; this.bank += (clamp(-dy * 2.2, -0.9, 0.9) - this.bank) * k; }
    g.position.copy(this.pos); this.turnTo(null, dt > 0 ? 1 - Math.exp(-dt * 9) : 1); g.scale.setScalar(clamp(this.now.d / 0.62, this.place!.people ? 0.015 : 0.10, 1)); this.light(dt);
  }
  private light(dt: number) {
    const { tint } = this.data!, [u, v] = this.spotOn(this.pos), x = clamp(Math.floor(u * tint.w), 0, tint.w - 1), y = clamp(Math.floor(v * tint.h), 0, tint.h - 1), j = (y * tint.w + x) * 3;
    this.tint.lerp(new THREE.Color(tint.rgb[j], tint.rgb[j + 1], tint.rgb[j + 2]), 1 - Math.exp(-dt * 2)); this.ship.update(dt, this.push, this.bank, this.sun, this.tint, this.cam.position, 1 + 1.6 * ease(this.rest / 2.6));
  }

  /** Where in the picture something is: fractions from the top left. */
  private spotOn(p: THREE.Vector3): [number, number] { if (this.stage === 'fly' && this.endless) { const c = this.endless.copy(this.over % 2 ? this.over + 1 : this.over, p.x, p.y); return [c.u, c.v]; } const s = Math.max(0.05, (EYE - p.z) / EYE); return [p.x / (this.data!.aspect * s) * 0.5 + 0.5, 0.5 - p.y / s * 0.5]; }
  private pilot(dt: number) {
    const was = this.pos.clone(), E = this.endless, L = this.lap, { x, y, boost, slow } = this.helm(dt);
    // Turning goes on for as long as the hand is out; climbing and diving go to an angle, and back to level when it lets go.
    const most = E ? 1.5 : 1.35, to = clamp(this.safe(slope(y)), -most, most); this.rate.yaw += (x * TURN * (1 + 0.7 * slow) - this.rate.yaw) * (1 - Math.exp(-dt * 6)); this.rate.pitch += (clamp((to - this.pitch) * 3.4, -1.25, 1.25) - this.rate.pitch) * (1 - Math.exp(-dt * 7)); this.yaw = wrap(this.yaw + this.rate.yaw * dt); this.pitch = clamp(this.pitch + this.rate.pitch * dt, -most, most); this.kick *= Math.exp(-dt * 1.5);
    this.bank += (-this.rate.yaw * 0.95 - this.bank) * (1 - Math.exp(-dt * 3)); this.push += ((boost ? 1 : 0) - this.push) * (1 - Math.exp(-dt * 2.6));
    // With no clock running there is no end to it: whoever keeps the engines on goes faster and faster.
    this.run = boost && !L?.on && this.rest === 0 ? Math.min(1, this.run + dt / 7) : Math.max(0, this.run - dt * 0.9);
    const want = (this.place!.look.cruise ?? 0.12) * (1 + 2.1 * this.push) * (1 + 0.28 * this.kick) * (1 + 1.5 * ease(this.run)) * (1 - slow) * (1 - 0.30 * this.push * THREE.MathUtils.smoothstep(Math.abs(this.rate.yaw) / TURN, 0.5, 1)); this.speed += (want - this.speed) * (1 - Math.exp(-dt * (this.kick > 0.2 ? 4 : 1.8))); this.pos.addScaledVector(this.dir(), this.speed * dt); this.skim(dt);
    const s = this.ship.group; s.position.copy(this.pos); this.turnTo(this.lie, 1 - Math.exp(-dt * 14)); s.scale.setScalar(s.scale.x + (1 - s.scale.x) * (1 - Math.exp(-dt * 5))); this.light(dt); this.rally(dt, was); this.settle(dt);
    const own = this.own(this.pos, this.v2);
    if (this.hosted && (this.t % 0.5) < dt) { const n = [...this.finds].sort((a, b) => a.q!.distanceToSquared(own) - b.q!.distanceToSquared(own))[0]; if (n && n.q!.distanceTo(own) < 0.8) this.finer(n.id); }
    const by = this.place!.people ? 0.17 : 0.36; if (this.hosted && !this.auto) for (const f of this.finds) if (!this.found.has(f.id) && f.q!.distanceTo(own) < by) { this.found.add(f.id); this.onFind(f.id); }
  }
  /** What she is to do now: how hard to turn, how steeply to climb, the engines, and how much slower than they would take her. */
  private helm(dt: number): { x: number; y: number; boost: boolean; slow: number } {
    const st = this.steer, L = this.lap; this.idle = st.active ? 0 : this.idle + dt;
    // The lap is over: she goes on round by herself while it sinks in.
    if (this.rest > 0) { this.rest += dt; [this.beside] = this.round!.beside(this.own(this.pos), this.beside, 8, 60); const [x, y] = this.toward(this.there(this.round!.point(this.beside + 0.24 * this.round!.per))); return { x, y, boost: false, slow: 0 }; }
    if (this.auto) return this.solo(dt);
    let { x, y } = st, slow = 0; if (st.to) { const k = st.hold ?? 1, [a, b] = this.pointed(st.to, dt); x = a * k; y = b * k; } else this.insist = 0;
    // Whoever means the ring gets it: she takes the last of the turn, the height and the speed on herself. Before the start, all of it, until somebody takes over.
    const g = this.hosted ? this.gate : null; let k = 0; if (g) {
      const at = this.there(g.p), to = at.clone().sub(this.pos), d = to.length(), off = to.angleTo(this.dir()), alone = !st.active && !L!.on; if (d < 1.6) k = (alone ? (off < 0.9 ? 1 : 0) : this.meant(st, at, off)) * THREE.MathUtils.smoothstep(1.6 - d, 0, 0.3);
      // Once it is through, the hand is still where that ring was: she carries on for as long as it takes to look for the next one.
      this.sure = k = Math.max(k, L!.on ? this.sure - dt * 1.3 : 0); if (k > 0) { const way = this.thread(g, at, d); x += (way.x - x) * k; y += (way.y - y) * k; slow = way.slow * k; }
    } else this.sure = 0;
    return { x, y, boost: st.boost, slow };
  }
  /** Whether a hand means that ring: it points at it, or pushes the way it lies on the screen. All of it, 1; with the hands off, some; and pushing some other way, not at all. */
  private meant(st: Steer, at: THREE.Vector3, off: number): number {
    const turned = this.v1.copy(at).sub(this.pos).applyQuaternion(this.v4.copy(this.cam.quaternion).invert()), dx = turned.x, dy = turned.y, wide = Math.min(this.w, this.h); let x = st.x, y = st.y, n = Math.hypot(x, y);
    if (st.to) {
      const s = this.px(this.pos), q = this.px(this.seen(at, this.v2)); if (q.on && off < 1.4) { const e = this.v3.copy(this.v2).addScaledVector(this.v1.setFromMatrixColumn(this.cam.matrixWorld, 1), WIDE), r = Math.abs(this.px(e).y - q.y); if (Math.hypot(st.to.x - q.x, st.to.y - q.y) < 1.5 * r + 0.045 * wide) return st.hold ?? 1; }
      x = (st.to.x - s.x) / wide; y = (s.y - st.to.y) / wide; n = Math.hypot(x, y) / 0.3 * (st.hold ?? 1);
    }
    const agree = (x * dx + y * dy) / (Math.hypot(x, y) * Math.hypot(dx, dy) || 1); return lerp(0.6 * clamp(1.2 - off / 0.9, 0, 1), 0.95 * THREE.MathUtils.smoothstep(agree, 0.25, 0.85) * clamp(2.4 - off, 0, 1), THREE.MathUtils.smoothstep(n, 0.08, 0.4));
  }
  /** How sure it is, just now, that the ring is meant. */
  private sure = 0; /** The point of the way round that she is beside. */ private along = 0;
  /** Through a ring along the way round, so that she comes out of it already turning for the one after; from further off, up to it from straight in front. And how much to slow down for the bend. */
  private thread(g: Gate, at: THREE.Vector3, d: number): { x: number; y: number; slow: number } {
    const w = this.round!, own = this.own(this.pos, this.v2), back = Math.min(120, (d + 0.25) * w.per), [k, away] = w.beside(own, g.k, back, 0.12 * w.per); this.along = k; const near = 1 - THREE.MathUtils.smoothstep(away, 0.10, 0.34), f = this.dir(undefined, undefined, this.v1).clone();
    const straight = at.clone().addScaledVector(this.facing(g.f, this.v3), -0.38 * d), to = straight.lerp(this.there(w.point(k + (0.10 + 0.30 * this.speed) * w.per)), near), [x, y] = this.toward(to); let bend = to.sub(this.pos).angleTo(f); for (const n of [0.14, 0.28, 0.42]) bend = Math.max(bend, near * f.angleTo(this.facing(w.along(k + n * w.per), this.v3)) * (1.25 - n)); return { x, y, slow: 0.62 * THREE.MathUtils.smoothstep(bend, 0.55, 1.5) };
  }
  /** How long somebody has kept pointing at the very edge: through the clouds, then. */
  private insist = 0; private v3 = new THREE.Vector3(); private v4 = new THREE.Quaternion();
  /** A point of the page as somewhere to fly: over what is there, close over it when that is near, and from afar as high as she is now. */
  private pointed(p: { x: number; y: number }, dt: number): [number, number] {
    const E = this.endless, c = this.cam.position, d = this.v1.set((p.x / this.w) * 2 - 1, 1 - (p.y / this.h) * 2, 0.5).unproject(this.cam).sub(c).normalize(), flat = Math.max(1e-4, Math.hypot(d.x, d.y)), X = d.x / flat, Y = d.y / flat, tan = d.z / flat;
    if (!E) { const [yaw, pitch] = this.heading(d.clone()); return [clamp(wrap(yaw - this.yaw) * 1.9, -1, 1), pushed(pitch)]; }
    // Which sheet is there, and how far off, bent as it is seen (endless.ts).
    const up = tan > 0.001; let far = 1, z = 0; for (let i = 0; i < 3; i++) { z = E.high(this.over + (up ? 1 : 0), c.x + X * far, c.y + Y * far); const v = z - c.z; far = lerp(far, ROUND * Math.atan(Math.max(0.02, up ? v : -v) / (ROUND * Math.max(0.002, Math.abs(tan)))), 0.8); }
    const f = this.v2.set(Math.sin(this.yaw), Math.cos(this.yaw), 0), x = c.x + X * far - this.pos.x, y = c.y + Y * far - this.pos.y, ahead = x * f.x + y * f.y, side = x * f.y - y * f.x, high = lerp(z + (up ? -0.22 : 0.20), this.pos.z, THREE.MathUtils.smoothstep(far, up ? 1.2 : 0.7, up ? 4 : 2.2));
    // Held at the very top or bottom of the screen, she goes up or down through it.
    const edge = p.y > this.h * 0.91 ? -1 : p.y < this.h * 0.055 ? 1 : 0; this.insist = edge && Math.sign(this.insist || edge) === edge ? clamp(this.insist + edge * dt * 2.2, -1, 1) : 0;
    return [clamp(Math.atan2(side, Math.max(ahead, 0.14)) * 1.9, -1, 1), Math.abs(this.insist) >= 1 ? pushed(1.12 * edge) : pushed(clamp(Math.atan2(high - this.pos.z, Math.max(0.25, Math.hypot(x, y))), -THROUGH, THROUGH))];
  }
  /** As steeply as that, but not into the clouds; whoever means to go through them does. */
  private safe(to: number): number {
    const E = this.endless; if (!E || Math.abs(to) > THROUGH) return to; const p = this.pos, far = 0.20 + 0.5 * this.speed, x = p.x + Math.sin(this.yaw) * far, y = p.y + Math.cos(this.yaw) * far, room = ROOM + 0.02;
    const low = Math.max(E.high(this.over, x, y), E.high(this.over, p.x, p.y)) + room - p.z, top = Math.min(E.high(this.over + 1, x, y), E.high(this.over + 1, p.x, p.y)) - room - p.z; return low > top ? 0 : clamp(to, Math.min(0.9, Math.atan2(low, far)), Math.max(-0.9, Math.atan2(top, far)));
  }
  /** Which copy she is over: its rings are the ones that are lit. Not in the middle of a lap; and first the others go out. */
  private settle(dt: number) {
    const E = this.endless; if (!E) return; const busy = !!this.lap?.on || this.rest > 0 || (this.auto && !this.lost && !this.diving && this.hosted);
    if (this.diving && this.pos.z < E.high(this.over + (this.over % 2 ? 1 : 0), this.pos.x, this.pos.y) + 0.03) { this.diving = 0; this.until = Infinity; this.lost = true; this.onThrough(); }
    if (!busy) {
      if (Math.max(Math.abs(this.pos.x), Math.abs(this.pos.y), Math.abs(this.pos.z)) > 14) { const k = 2 * Math.round(this.pos.z / (2 * APART)), m = E.wrap(this.pos); if (m) this.carry(m, k); }
      const k = this.over % 2 ? null : this.over, c = k == null ? null : E.copy(k, this.pos.x, this.pos.y), h = this.host, same = !!c && k === h.k && Math.hypot(c.x - h.x, c.y - h.y) < 0.01; this.hosted = same; this.hostK = clamp(this.hostK + (same ? dt : -dt) * 2.5, 0, 1);
      if (c && k != null && !same && this.ringsK < 0.05 && this.hostK < 0.05) { this.host = { x: c.x, y: c.y, t: c.t, k }; this.hosted = true; this.rings?.forget(); this.goal = -1; this.goalWait = 0; }
    }
    // The way through a sheet opens ahead of the ship, and closes behind the camera.
    const up = this.dir(undefined, undefined, this.v1).z, to = up < 0 ? this.pos.z - E.high(this.over, this.pos.x, this.pos.y) : E.high(this.over + 1, this.pos.x, this.pos.y) - this.pos.z, open = this.eyeOver !== this.over || this.held_ < 0.7 || (Math.abs(up) > 0.45 && to < 0.42 * Math.abs(up)); this.hole += ((open ? 1 : 0) - this.hole) * (1 - Math.exp(-dt * (open ? 7 : 3.5)));
  }
  /** The ring to go for: the next one of a lap, or before one is on the ring most nearly ahead. */
  private get gate(): Gate | null { return this.round && this.rest === 0 && this.goal >= 0 ? this.round.gates[this.goal] : null; }
  private rally(dt: number, was: THREE.Vector3) {
    const L = this.lap, w = this.round; if (!L || !w || this.rest > 0 || !this.hosted || this.control !== 'manual') return; const own = this.own(this.pos), had = this.goal, n = L.step(dt, this.own(was), own);
    if (n) {
      if (n.what === 'start' || n.what === 'ring' || n.what === 'done') this.kick = 1; if (n.what === 'done') { this.rest = 1e-4; this.beside = w.gates[L.first].k; this.goal = -1; }
      if (n.what === 'start') { this.rings!.pop(L.first, false); if (had !== L.first) this.rings!.forget(); } else if (n.what !== 'off') this.rings!.pop(had, n.what === 'missed'); if (n.what === 'off') this.rings!.forget(); this.onLap(n);
    }
    if (L.on) { this.goal = L.next; L.hard += this.push * dt; }
    else if (!L.done && (this.goalWait -= dt) <= 0) {
      this.goalWait = 0.25; const f = this.facing(this.dir()), to = new THREE.Vector3(), cost = (g: Gate) => { to.subVectors(g.p, own); const d = to.length(), a = to.dot(f) / (d || 1); return (to.dot(g.f) < -0.02 ? 3 : 0) + d * (1.7 - a) + 0.5 * (1 - f.dot(g.f)); }; let best = had, c = had >= 0 ? cost(w.gates[had]) * 0.82 : Infinity; w.gates.forEach((g, i) => { const q = cost(g); if (q < c) { c = q; best = i; } }); this.goal = best;
    }
  }
  /** How far toward Earth the ground comes at a point, and a little room: from there on it would be flown into. */
  private face(p: THREE.Vector3): number { const s = (EYE - p.z) / EYE; return this.glare ? this.glare.heightAt(p.x / s, p.y / s) + 0.07 : ROOM - deepAt(this.data!.relief, p.x / (this.data!.aspect * s) * 0.5 + 0.5, 0.5 - p.y / s * 0.5); }
  /** The same laid out: how high the sheet is that somebody is over, and a little room; and the one overhead, less a little. */
  private ground_(p: THREE.Vector3, k = 0): number { const E = this.endless; return E ? E.high(k, p.x, p.y) + ROOM : this.face(p); }
  /** Near the clouds, the ship is carried along them instead of through; but whoever steers well down, or up, at a sheet goes through it. */
  private skim(dt: number) {
    const E = this.endless; if (E) {
      const p = this.pos, up = this.dir(undefined, undefined, this.v1).z, dive = THREE.MathUtils.smoothstep(-up, 0.40, 0.62), climb = THREE.MathUtils.smoothstep(up, 0.40, 0.62), low = this.ground_(p, this.over) - p.z, top = p.z - (this.ground_(p, this.over + 1) - 2 * ROOM), fast = Math.max(0, this.speed - 0.4), k = 1 - Math.exp(-dt * (3.2 + 14 * fast)), nose = dt * (1.4 + 9 * fast);
      if (low > 0) { p.z += low * k * (1 - dive); if (up < 0) this.pitch += Math.min(0.5, low * 3) * -up * nose * (1 - dive); if (low > ROOM && dive > 0.4) this.over--; }
      else if (top > 0) { p.z -= top * k * (1 - climb); if (up > 0) this.pitch -= Math.min(0.5, top * 3) * up * nose * (1 - climb); if (top > ROOM && climb > 0.4) this.over++; }
      return;
    }
    const deep = this.face(this.pos) - this.pos.z; if (deep <= 0) return;
    this.pos.z += deep * (1 - Math.exp(-dt * 3.2)); const down = -this.dir().z; if (down > 0) this.pitch += Math.min(0.5, deep * 3) * down * dt * 1.4;
  }
  /** The stick for somewhere: how hard to turn, and how steeply to climb. */
  private toward(p: THREE.Vector3): [number, number] { const [yaw, pitch] = this.heading(p.clone().sub(this.pos)); return [clamp(wrap(yaw - this.yaw) * 1.9, -1, 1), pushed(pitch)]; }

  /** Put the camera where it belongs: round the anchor, or behind the ship; and between the two while changing over. */
  private look(dt: number) {
    const flying = this.stage === 'fly', n = this.now, c = Math.cos(n.el); this.chase += ((flying ? 1 : 0) - this.chase) * (1 - Math.exp(-dt * (flying ? 2.1 : 3.4))); if (!flying && this.chase < 0.002) this.chase = 0;
    const seat = new THREE.Vector3(c * Math.sin(n.az), Math.sin(n.el), c * Math.cos(n.az)).multiplyScalar(n.d).add(this.anchor), eye = seat, at = this.anchor.clone(), tall = this.cam.aspect < 1;
    // On a tall screen the card is at the bottom: what is circled sits a little above the middle.
    let fov = this.stage === 'picture' ? this.wide : this.folding ? lerp(this.folding.fov, this.wide, glide(this.folding.t / this.folding.T)) : this.trip?.first ? lerp(this.wide, this.lens, glide(this.trip.t / this.trip.T)) : this.lens;
    const upright = new THREE.Vector3(0, 1, 0), turned = new THREE.Matrix4(), how = new THREE.Quaternion().setFromRotationMatrix(turned.lookAt(eye, at, upright)), stand = eye.clone();
    if (this.chase > 0) {
      // Steeply up or down it stays behind her back, not over her.
      const f = this.dir(), up = upright.clone().applyQuaternion(this.lie), steep = this.endless ? THREE.MathUtils.smoothstep(Math.abs(f.dot(up)), 0.45, 0.85) : 0; if (steep > 0) up.lerp(up.clone().addScaledVector(f, -f.dot(up)).normalize(), steep).normalize();
      // And close along under a sheet, under her: it looks up at it then, as it looks down at the one below.
      if (flying && this.endless) { const p = this.pos, room = this.endless.high(this.over + 1, p.x, p.y) - p.z, to = (1 - THREE.MathUtils.smoothstep(room, 0.22, 0.60)) * (1 - THREE.MathUtils.smoothstep(f.z, 0.30, 0.55)); this.under += (to - this.under) * (1 - Math.exp(-dt * 2.6)); } else this.under *= Math.exp(-dt * 5);
      const P = this.pose, turned_ = 1 - 2 * ease(this.under), back = LENGTH * P.back * (tall ? 1.15 : 1) * (1 - 0.10 * this.push), behind = this.pos.clone().addScaledVector(f, -back).addScaledVector(up, LENGTH * P.up * turned_), ahead = this.pos.clone().addScaledVector(f, LENGTH * P.ahead).addScaledVector(up, -LENGTH * P.down * turned_);
      // It glances toward the ring that is next, so that there is always one to be seen.
      const g = flying && this.hosted ? (this.auto ? this.sight_() : this.gate?.p ?? null) : null; if (g) { const to = this.there(g).sub(behind), a = ahead.clone().sub(behind), far = a.length(), D = to.length(); to.normalize(); a.normalize().lerp(to, 0.34 * clamp((D - 0.25) / 0.3, 0, 1) * clamp((1.9 - D) / 0.7, 0, 1) * clamp(to.dot(f) * 2.5, 0, 1)); ahead.copy(behind).addScaledVector(a.normalize(), far); }
      // The lap over, the camera comes round to where she can be seen, with the place behind her.
      if (this.rest > 0) { const k = ease(this.rest / 2.6), a = this.yaw + k * (2.25 + 0.05 * this.rest), e = this.pitch * (1 - k); behind.copy(this.dir(a, e)).multiplyScalar(-back * lerp(1, tall ? 0.72 : 0.80, k)).add(this.pos).addScaledVector(up, LENGTH * lerp(P.up, 1.5, k)); ahead.lerp(this.pos, k); }
      if (flying) { const calm = this.auto ? ease(this.alone / 3.2) : 1; this.eyeAt.lerp(behind, 1 - Math.exp(-dt * lerp(1.5, 3 + 6 * this.chase + 6 * this.push, calm))); this.lookAt.lerp(ahead, 1 - Math.exp(-dt * 5.5)); }
      // Over from one way of looking to the other: the place, and the turn, which for the ground coming up under the ship is a quarter round.
      const roll = this.bank * 0.22, side = new THREE.Vector3().crossVectors(f, up).normalize(); up.multiplyScalar(Math.cos(roll)).addScaledVector(side, -Math.sin(roll)); const then = new THREE.Quaternion().setFromRotationMatrix(turned.lookAt(this.eyeAt, this.lookAt, up)), k = flying ? Math.max(this.chase, 0) : this.chase;
      stand.copy(flying ? this.eyeAt : eye.lerp(this.eyeAt, k)); how.slerp(then, k); fov = lerp(fov, (tall ? 72 : 64) + 9 * this.push + 5 * this.kick * (this.calm ? 0 : 1), k);
    } else { this.eyeAt.copy(eye); this.lookAt.copy(at); }
    if (flying && this.endless) {
      // Between the same two sheets as she is; when she goes through one, after her, and then clear of it again. If she stays close under it, it does not wait to be led through.
      if (this.eyeOver !== this.over) { this.held_ = 0; const at = this.endless.gap(stand); if (Math.abs(at - this.over) < Math.abs(this.eyeOver - this.over)) this.eyeOver = at; if ((this.parted += dt) > 0.7) this.eyeOver = this.over; } else { this.parted = 0; this.held_ = Math.min(1, this.held_ + dt * 1.6); }
      const low = this.ground_(stand, this.eyeOver) - stand.z, top = stand.z - (this.ground_(stand, this.eyeOver + 1) - 2 * ROOM), k = ease(this.held_); if (low > 0) stand.z += low * k; else if (top > 0) stand.z -= top * k;
    } else { const low = this.face(stand) - ROOM + this.room - stand.z; if (low > 0) stand.z += low; }
    // However she is thrown about, she stays in the picture.
    if (flying && this.chase > 0.6) { const v = this.pos.clone().sub(stand).applyQuaternion(how.clone().invert()), high = (fov * THREE.MathUtils.DEG2RAD) / 2, wide = Math.atan(Math.tan(high) * this.cam.aspect), over = (a: number, most: number) => a - clamp(a, -most, most), x = over(Math.atan2(v.x, -v.z), wide * 0.72), y = over(Math.atan2(v.y, Math.hypot(v.x, v.z)), high * 0.72); if (x || y) how.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(y, -x, 0, 'YXZ'))); }
    this.cam.position.copy(stand); this.cam.quaternion.copy(how); this.cam.fov = fov;
    const lift = tall && !flying && this.stage !== 'picture' ? (this.place!.people && this.h < 740 ? 0.155 : 0.10) * (this.trip?.first ? glide(this.trip.t / this.trip.T) : this.folding ? 1 - glide(this.folding.t / this.folding.T) : 1) * (1 - this.chase) : (tall || this.h < 480) && this.rest > 0 ? 0.10 * ease(this.rest / 2.6) : 0; if (lift > 0.001) this.cam.setViewOffset(this.w, this.h, 0, this.h * lift, this.w, this.h); else this.cam.clearViewOffset();
    this.cam.updateProjectionMatrix(); this.cam.updateMatrixWorld();
  }
  /** What she looks at in passing, by herself: the nearest of the things there are to see that is still ahead. */
  private sight_(): THREE.Vector3 | null { let best: THREE.Vector3 | null = null, d = 1.6; const own = this.own(this.pos, this.v2), f = this.facing(this.dir(undefined, undefined, this.v1), this.v3); for (const t of this.finds) { const to = this.v1.copy(t.q!).sub(own), l = to.length(); if (l < d && to.dot(f) > 0.25 * l) { d = l; best = t.q!; } } return best; }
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
    const o = this.readout, ly = this.place!.ly, shown = this.stage === 'explore' || this.stage === 'fly'; o.travelling = !!this.trip; o.span = 200 * this.grain * ly; o.along = this.lights?.along(this.chosen?.id) ?? -1;
    const flying = this.stage === 'fly', where = (f: Thing) => (flying && this.endless ? this.seen(this.there(f.q!)) : f.p); o.labels = shown ? this.finds.map((f) => { const at = where(f), p = this.px(at), near = at.distanceTo(this.cam.position); return { id: f.id, x: p.x, y: p.y, on: p.on && p.x > -40 && p.x < this.w + 40 && p.y > 40 && p.y < this.h - 20, near }; }) : [];
    const aim = (id: string, at: THREE.Vector3) => { const v = at.clone().applyMatrix4(this.cam.matrixWorldInverse), p = this.px(at); return { id, x: p.x, y: p.y, on: v.z < 0 && p.x > 30 && p.x < this.w - 30 && p.y > 60 && p.y < this.h - 40, turn: Math.atan2(v.y, v.x), ly: at.distanceTo(this.pos) * ly }; }, L = this.lap, g = this.gate; o.target = null;
    if (this.stage === 'fly' && this.rest === 0 && !this.auto) { if (g && this.hosted) o.target = aim('ring', this.endless ? this.seen(this.there(g.p)) : g.p); else if (!this.way) { const f = this.finds.filter((x) => !this.found.has(x.id)).sort((a, b) => where(a).distanceTo(this.pos) - where(b).distanceTo(this.pos))[0]; if (f) o.target = aim(f.id, where(f)); } }
    o.lap = L && this.stage === 'fly' && (L.on || L.done) ? { t: L.time, n: L.n, of: this.way!.gates.length } : null; o.rival = this.ghostK > 0.4 && this.ghost!.group.visible ? (() => { const a = aim('rival', this.ghost!.group.position); return { x: a.x, y: a.y, on: a.on && this.ghost!.group.position.distanceTo(this.pos) > 0.13 }; })() : null;
    [o.u, o.v] = this.spotOn(this.stage === 'fly' ? this.pos : this.anchor);
    // What the pointer is over, looked for a few times a second: there are tens of thousands of stars.
    if (--this.hoverWait <= 0) { this.hoverWait = 5; this.hoverAt = this.pointer && !this.holding ? this.pick(this.pointer.x, this.pointer.y, 14) : null; if (this.hoverAt && this.hoverAt.id === this.chosen?.id) this.hoverAt = null; } const h = this.hoverAt ? this.px(this.hoverAt.p) : null; o.hover = h ? { x: h.x, y: h.y } : null;
  }
  private draw() {
    const r = this.renderer; if (this.glare) { const k = this.laid * this.u.uFade.value; r.setClearColor(this.fog.setRGB(0.030 * k, 0.034 * k, 0.075 * k, THREE.SRGBColorSpace)); } r.clear(); if (this.sheets && this.free > 0) this.sheets.draw(r, this.cam, this.sight, this.h * r.getPixelRatio()); else { this.ground?.draw(r, this.cam); this.standing?.draw(r, this.cam, this.h * r.getPixelRatio()); } this.lights?.draw(r, this.cam, r.getPixelRatio(), this.calm ? 0 : this.clock, this.chosen?.kind === 'beat' ? this.chosen.n : -1, this.free > 0 && this.endless ? this.onCopy() : null); if (this.ship.group.visible || this.glare) r.render(this.scene, this.cam);
    this.rush.draw(r, this.cam, this.move, this.chase * clamp(this.push * 1.3 - 0.2, 0, 1) * 0.34 + this.chase * this.kick * 0.18, this.hue); if (this.ringsK > 0) this.rings!.draw(r, this.cam); this.ring.draw(r, this.cam);
  }

  private fog = new THREE.Color();
  /** Where the copy is that Starship is over, for what lies on it alone. */
  private onCopy() { const h = this.host, z = h.k * APART - this.eye.z; return { k: this.laid, from: this.sight.from, copy: this.spare.set(h.x - this.eye.x, h.y - this.eye.y, z, h.t), lean: this.endless!.lean(z) }; }
  private spare = new THREE.Vector4();

  /** Keep it smooth: fewer pixels on a machine that cannot keep up, all of them again when it can. */
  private pace(dt: number) {
    this.brisk = dt < 0.0105 ? Math.min(90, this.brisk + 1) : Math.max(0, this.brisk - 0.2); if (this.brisk >= 90) this.beat = 1 / 120;
    if (dt > 0.024) { this.slow++; this.quick = 0; } else { this.slow = Math.max(0, this.slow - 1); if (dt < this.beat * 1.12) this.quick++; else this.quick = 0; }
    if (this.slow > 24) { this.slow = 0; this.wary = Math.min(6, this.wary + 1); if (this.res > 0.55) { this.res *= 0.86; this.fit(); } }
    else if (this.quick > 240 * (1 + this.wary)) { this.quick = 0; if (this.res < 1) { this.res = Math.min(1, this.res * 1.12); this.fit(); } }
  }
  /** The view as it is now, drawn once more as a picture of its own, without the ring round what is chosen. All in one go, so that nothing of it shows on the screen. */
  photo(w: number, h: number): HTMLCanvasElement {
    const was = { w: this.w, h: this.h, ring: this.ringK, grid: this.frameK };
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    try {
      this.w = w;
      this.h = h;
      this.ringK = this.frameK = 0;
      this.cam.aspect = w / h;
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(w, h, false);
      this.look(0);
      this.halo(0, 1);
      this.draw();
      const context = out.getContext('2d');
      if (!context) throw new Error('No canvas available for the picture');
      context.drawImage(this.renderer.domElement, 0, 0);
      return out;
    } catch (error) {
      out.width = out.height = 0;
      throw error;
    } finally {
      // Even if the phone cannot allocate an export canvas, the camera and
      // renderer still belong to the flight on screen.
      this.w = was.w;
      this.h = was.h;
      this.ringK = was.ring;
      this.frameK = was.grid;
      this.cam.aspect = this.w / this.h;
      if (!this.renderer.getContext().isContextLost()) {
        this.fit();
        this.look(0);
        this.halo(0, 1);
        this.draw();
      }
    }
  }
  /** The picture's width against its height. */
  get aspect() { return this.data?.aspect ?? 1.6; }
  /** How hard the engines push, 0 to 1. */
  get thrust() { return this.push; }
  dispose() {
    this.cancelFold();
    this.place = null;
    this.clear();
    this.ship.dispose();
    this.ring.dispose();
    this.rush.dispose();
    this.env?.dispose();
    this.renderer.dispose();
    if (!this.renderer.getContext().isContextLost()) this.renderer.forceContextLoss();
  }
}
