/**
 * Command's close shots: for a few seconds, when it matters, the camera leaves
 * the globe and flies in on real hardware over the real Earth.
 *
 * `EncounterDirector` decides what plays and when. This layer builds the
 * spacecraft ahead of time, poses them, and lays its camera over the
 * controller's: the controller keeps running underneath, so handing back is
 * only letting the weight fall to zero, and the player is where they were.
 *
 * The craft live in a scene of their own, in metres, in LOOKOUT-1's local
 * frame (+z along its orbit, +y away from the Earth), with their own lights.
 * It is drawn at the end of the globe's scene, into the same picture and
 * before the bloom, so the globe's own programs never see a new light. Its
 * camera is the globe's camera, moved into that frame. A metre there is far
 * more than a metre here: at true scale neither the craft nor the gap between
 * them would be a pixel, and from a true ten metres away the Earth's texture
 * would be a blur. The scale is set so the camera always stands about a
 * thousand kilometres off, whatever it is framing.
 */
import * as THREE from 'three';
import type { Sim, Scenario, Orbit } from '../game/sim';
import { orbitPos, launchOrbit, defaultEnv } from '../game/sim';
import { DRAW_SCALE, EARTH_RADIUS_KM } from '../constants';
import { latLonToSurface } from '../astro/coordinates';
import { earthShadowFactor } from '../astro/eclipse';
import { dotTexture } from './telemetry-layer';
import { makeSpaceEnvironment } from './spacecraft-render';
import { Beam, buildCraft, type Craft, type CraftId, type Plume } from './encounter-models';
import { EncounterDirector, DURATION, type Clock, type Cue } from './encounter-director';

const D2R = Math.PI / 180;
const EARTH_R = EARTH_RADIUS_KM / DRAW_SCALE;
/** Share of the free picture a shot's subject may fill. */
const FILL = 0.86;

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
/** 0 before `a`, 1 after `b`, soft at both ends. */
const ramp = (t: number, a: number, b: number) => { const k = clamp((t - a) / (b - a)); return k * k * (3 - 2 * k); };
/** Quick away, long soft arrival. */
const settle = (t: number, a: number, b: number) => 1 - Math.pow(1 - clamp((t - a) / (b - a)), 3);

/** Where the camera looks from, in the local frame, in metres. */
interface View {
  look: THREE.Vector3;
  /** What the camera keeps its distance from; the same as `look` unless it only turns to follow. */
  hold: THREE.Vector3 | null;
  az: number;
  dist: number;
}

interface Shot {
  /** The second that tells the story as a still, for reduced motion. */
  still: number;
  /** Half the width and height the subject needs, metres. */
  hw: number;
  hh: number;
  /** Where the horizon sits: -1 the foot of the free picture, 0 its middle, 1 the top. */
  horizon: number;
  /** Units the camera stands off, on a wide screen and on a tall one. */
  off: [number, number];
  craft: CraftId[];
  pose(t: number, v: View): void;
}

export interface FrameInfo {
  dt: number;
  unix: number;
  gmstDeg: number;
  offsetDeg: number;
  /** Towards the Sun, in the globe's frame. */
  sun: THREE.Vector3;
  camera: THREE.PerspectiveCamera;
  /** Share of the screen's height nothing covers. */
  free: number;
}

export class EncounterLayer {
  readonly director: EncounterDirector;
  private scene = new THREE.Scene();
  private cam = new THREE.PerspectiveCamera();
  private craft = new Map<CraftId, Craft>();
  private warmed = new Set<CraftId>();
  private jobs: (() => void | Promise<unknown>)[] = [];
  private busy = false;
  private rt: THREE.WebGLRenderTarget | null = null;

  private key = new THREE.DirectionalLight(0xfff3e0, 3.4);
  private fill = new THREE.DirectionalLight(0xbfd4f2, 0.6);
  private rim = new THREE.DirectionalLight(0x9fc4ff, 1.5);
  private sky = new THREE.HemisphereLight(0x8a9bb4, 0x3f74b0, 0.45);
  private aim = new THREE.Object3D();

  private glow: THREE.Texture | null = null;
  private puffs: THREE.Sprite[] = [];
  private puffN = 0;
  private flare: THREE.Sprite | null = null;
  private flash: THREE.Sprite | null = null;
  private beam: Beam | null = null;
  private reticle: THREE.Mesh | null = null;
  private cone: THREE.LineSegments | null = null;

  private shot: Shot | null = null;
  private side: 1 | -1 = 1;
  private sim: Sim | null = null;
  /** The orbit a shot asked for by name is flown over, when no mission is on. */
  private stand: Orbit | null = null;
  /** One is being asked for: keep what it has built. */
  private asked = false;
  private drawing = false;
  private lastTouch = -Infinity;
  private holding = false;
  private endedAt = -Infinity;

  // The local frame: LOOKOUT-1, and its axes, in the globe's frame.
  private at = new THREE.Vector3();
  private rig = new THREE.Quaternion();
  private rigInv = new THREE.Quaternion();
  private scale = 0.03;
  private sunL = new THREE.Vector3(0, 1, 0);
  private lit = 1;
  private siteL = new THREE.Vector3(0, -5, 0);

  private view: View = { look: new THREE.Vector3(), hold: null, az: 0, dist: 10 };
  private v1 = new THREE.Vector3();
  private v2 = new THREE.Vector3();
  private v3 = new THREE.Vector3();
  private v4 = new THREE.Vector3();
  private up0 = new THREE.Vector3();
  private look0 = new THREE.Vector3();
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();

  constructor(private renderer: THREE.WebGLRenderer, globe: THREE.Scene, clock: Clock, private lite: boolean) {
    const still = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.director = new EncounterDirector(clock, still);
    this.still = still;
    for (const l of [this.key, this.fill, this.rim]) l.target = this.aim;
    this.scene.add(this.key, this.fill, this.rim, this.sky, this.aim);
    if (!lite) {
      this.key.castShadow = true;
      this.key.shadow.mapSize.setScalar(1024);
      Object.assign(this.key.shadow.camera, { left: -11, right: 11, top: 11, bottom: -11, near: 1, far: 70 });
      this.key.shadow.bias = -0.0012;
      this.key.shadow.normalBias = 0.03;
    }
    globe.onAfterRender = this.draw;
    this.listen();
  }
  private still: boolean;

  /** A shot is on, or easing off. */
  get active() { return this.director.active; }
  /** Close enough in that the tracker's lines, sprites and labels would be in the way. */
  get near() { return this.drawing && this.active && this.director.weight > 0.12; }
  /** A touch has just ended a shot: it was for that, not for whatever is under it. */
  get swallowing() { return performance.now() - this.endedAt < 450; }

  /* --------------------------------------------------------------- hands -- */

  /** Any press, scroll or key gives the camera back at once. Nothing is prevented: the press still does what it does. */
  private listen() {
    if (typeof window === 'undefined' || !window.addEventListener) return;
    const touch = () => {
      this.lastTouch = performance.now();
      if (this.director.interrupt()) this.endedAt = performance.now();
    };
    const o = { capture: true, passive: true };
    window.addEventListener('pointerdown', () => { this.holding = true; touch(); }, o);
    const off = () => { this.holding = false; this.lastTouch = performance.now(); };
    window.addEventListener('pointerup', off, o);
    window.addEventListener('pointercancel', off, o);
    window.addEventListener('blur', off);
    window.addEventListener('wheel', touch, o);
    // A click with no press before it, from a screen reader or a switch.
    window.addEventListener('click', touch, o);
    window.addEventListener('keydown', (e) => { if (!['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) touch(); }, { capture: true });
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.stop(); });
  }

  private stop() {
    this.director.cut();
    this.drawing = false;
  }

  /* -------------------------------------------------------- getting ready -- */

  private needs(sc: Scenario): CraftId[] {
    return ['lookout', ...(sc.kind === 'rendezvous' ? (sc.targets ?? []).map((x) => craftOf(x.id)) : ['inspector' as const])];
  }

  private cueCraft(cue: Cue): CraftId[] {
    const out: CraftId[] = ['lookout'];
    if (cue.kind === 'arrival' || cue.kind === 'dazzle' || (cue.kind === 'burn' && cue.chased)) out.push('inspector');
    if (cue.target) out.push(craftOf(cue.target));
    if (cue.carrying) out.push('module');
    return out;
  }

  /**
   * Build and compile what a mission may show, a step a frame, long before it
   * shows it. Each craft is drawn once into a tiny off-screen picture, so its
   * programs are linked and its buffers and textures are on the GPU: the first
   * frame of a shot does nothing for the first time.
   */
  prepare(ids: CraftId[]) {
    const missing = ids.filter((id) => !this.craft.has(id));
    if (!missing.length || this.jobs.length || this.busy) return;
    if (!this.glow) this.jobs.push(() => this.makeEffects(), () => { this.scene.environment = makeSpaceEnvironment(this.renderer); });
    for (const id of missing) {
      this.jobs.push(
        () => { const c = buildCraft(id, this.glow!); c.root.visible = false; this.craft.set(id, c); this.scene.add(c.root); },
        () => this.offscreen(id, () => this.renderer.compileAsync(this.scene, this.cam)),
        () => { this.offscreen(id, () => { this.renderer.clear(); this.renderer.render(this.scene, this.cam); }); this.warmed.add(id); },
      );
    }
  }

  /** Run `f` with one craft and every effect showing, drawing into the tiny target. */
  private offscreen<T>(id: CraftId, f: () => T): T {
    this.rt ??= new THREE.WebGLRenderTarget(8, 8, { type: THREE.HalfFloatType });
    // Shadows are a program variant: settle it now, the way the Roman model does when it loads.
    if (!this.lite && !this.renderer.shadowMap.enabled) { this.renderer.shadowMap.enabled = true; this.renderer.shadowMap.type = THREE.PCFSoftShadowMap; }
    const was: [THREE.Object3D, boolean, boolean][] = [];
    for (const c of this.scene.children) c.traverse((o) => was.push([o, o.visible, o.frustumCulled]));
    const mine = this.craft.get(id)!.root;
    for (const [o] of was) { o.visible = true; o.frustumCulled = false; }
    for (const c of this.craft.values()) if (c.root !== mine) c.root.visible = false;
    this.cam.position.set(0, 4, 16);
    this.cam.lookAt(0, 0, 0);
    const prev = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(this.rt);
    try { return f(); } finally {
      this.renderer.setRenderTarget(prev);
      for (const [o, v, c] of was) { o.visible = v; o.frustumCulled = c; }
    }
  }

  private step() {
    if (this.busy || !this.jobs.length || this.active) return;
    const r = this.jobs.shift()!();
    if (r instanceof Promise) {
      this.busy = true;
      // A compile that never reports back (a hidden tab) must not hold the rest up.
      Promise.race([r, new Promise((ok) => setTimeout(ok, 8000))]).catch(() => { /* compiles on first use instead */ }).finally(() => { this.busy = false; });
    }
  }

  private makeEffects() {
    const map = this.glow = dotTexture();
    const sprite = (color: number, additive = true) => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, color, transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending }));
      s.visible = false;
      this.scene.add(s);
      return s;
    };
    for (let i = 0; i < 14; i++) this.puffs.push(sprite(0xdfe9f5));
    this.flare = sprite(0xffffff);
    (this.flare.material as THREE.SpriteMaterial).depthTest = false;
    this.flare.renderOrder = 9;
    this.flash = sprite(0xffffff);
    this.flash.renderOrder = 8;
    this.beam = new Beam([4, 2.2, 1.8], [2.6, 0.3, 0.16]);
    this.scene.add(this.beam.root);
    // Four corners of a viewfinder.
    const pts: number[] = [], L = 0.34, W = 0.045;
    const quad = (x0: number, y0: number, x1: number, y1: number) => pts.push(x0, y0, 0, x1, y0, 0, x1, y1, 0, x0, y0, 0, x1, y1, 0, x0, y1, 0);
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
      quad(Math.min(sx, sx - sx * L), sy - W / 2, Math.max(sx, sx - sx * L), sy + W / 2);
      quad(sx - W / 2, Math.min(sy, sy - sy * L), sx + W / 2, Math.max(sy, sy - sy * L));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    this.reticle = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide }));
    this.reticle.visible = false;
    this.reticle.renderOrder = 7;
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(24), 3));
    this.cone = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.3, depthWrite: false }));
    this.cone.frustumCulled = false;
    this.cone.visible = false;
    this.scene.add(this.reticle, this.cone);
  }

  /** The game is over: give the models back. The light and the effects are small, and kept. */
  private clear() {
    if (this.busy || (!this.craft.size && !this.jobs.length)) return;
    this.jobs = [];
    for (const c of this.craft.values()) c.dispose();
    this.craft.clear();
    this.warmed.clear();
    this.rt?.dispose();
    this.rt = null;
  }

  /* -------------------------------------------------------------- running -- */

  /** After the sim has run this frame. `scenario` is null when no game is on. */
  observe(sim: Sim | null, scenario: Scenario | null, allowed: boolean) {
    const now = performance.now();
    if (!allowed && this.active) this.stop();
    // A touch can end a shot between frames, and `frame` is not called for one that is over.
    if (!this.active) { this.drawing = false; this.stand = null; }
    if (scenario) this.prepare(this.needs(scenario));
    else if (!this.asked && !this.active) this.clear();
    if (this.jobs.length) this.step();
    // A mission ended under its shot.
    if (this.active && !this.stand && !sim) this.stop();
    const quiet = this.holding ? 0 : (now - this.lastTouch) / 1000;
    const cue = this.director.observe(sim, now / 1000, allowed && !(this.active && this.stand), quiet, (c) => this.cueCraft(c).every((id) => this.warmed.has(id)));
    if (cue) { this.sim = sim; this.stand = null; this.shot = null; }
  }

  /**
   * Play a shot by name, wherever the mission is (or with none on, over a
   * lit stretch of a stand-in orbit). `at` freezes it at that second, until
   * something is touched. For photographs.
   */
  async play(name: string, sim: Sim | null, unix: number, opts: { at?: number; standIn?: boolean } = {}) {
    const cue = NAMED[name];
    if (!cue) throw new Error(`No shot called ${name}. There are: ${Object.keys(NAMED).join(', ')}`);
    this.stop();
    const use = opts.standIn ? null : sim;
    this.asked = true;
    // The models, if this mission has not brought them in.
    while (!this.cueCraft(cue).every((id) => this.warmed.has(id))) {
      this.prepare(this.cueCraft(cue));
      await new Promise((r) => setTimeout(r, 30));
    }
    this.asked = false;
    this.sim = use;
    this.stand = use ? null : { ...launchOrbit(550, 82, unix, defaultEnv), u0Deg: 212 };
    this.shot = null;
    this.director.start(cue.kind === 'picture' ? { ...cue, site: undefined } : cue);
    this.director.freeze = opts.at ?? null;
  }

  /** The shots there are, for `play`. */
  static readonly names = () => Object.entries(NAMED).map(([n, c]) => `${n} (${DURATION[c.kind]} s)`);

  /** After the controller has placed the camera: move it to where the shot wants it. */
  frame(f: FrameInfo) {
    const d = this.director;
    if (!d.active) { this.drawing = false; this.stand = null; return; }
    d.update(Math.min(f.dt, 0.1), performance.now() / 1000);
    const orbit = this.stand ?? this.sim?.orbit;
    if (!d.cue || !orbit) { this.drawing = false; if (!orbit) this.stop(); return; }

    this.place(orbit, f);
    if (!this.shot) this.begin(d.cue, f);
    const shot = this.shot!, t = this.still && d.freeze == null ? shot.still : d.t;
    this.reset();
    if (d.cue.kind === 'picture') this.siteAt(d.cue, f);
    shot.pose(t, this.view);
    this.light();
    this.look(f, d.weight, d.cue.kind === 'picture');
    this.drawing = true;
  }

  /** Drawn from inside the globe's own render, into the picture it is making. */
  private draw = (r: THREE.WebGLRenderer) => {
    if (!this.drawing || !this.director.active) return;
    r.clearDepth();
    r.render(this.scene, this.cam);
  };

  /** LOOKOUT-1's place and axes in the globe's frame, from the same orbit its catalogue entry flies. */
  private place(o: Orbit, f: FrameInfo) {
    const a = orbitPos(o, f.unix), b = orbitPos(o, f.unix + 2);
    // Inertial to the globe's frame: x, z, -y.
    this.at.set(a.x, a.z, -a.y).divideScalar(DRAW_SCALE);
    const up = this.v1.copy(this.at).normalize();
    const fwd = this.v2.set(b.x - a.x, b.z - a.z, a.y - b.y);
    fwd.addScaledVector(up, -fwd.dot(up)).normalize();
    this.m.makeBasis(this.v3.crossVectors(up, fwd), up, fwd);
    this.rig.setFromRotationMatrix(this.m);
    this.rigInv.copy(this.rig).invert();
    this.sunL.copy(f.sun).normalize();
    this.lit = earthShadowFactor(this.at.x * DRAW_SCALE, this.at.y * DRAW_SCALE, this.at.z * DRAW_SCALE, this.sunL);
    this.sunL.applyQuaternion(this.rigInv);
  }

  /** Half the angle of view the shot has: across, and up and down the part of the screen nothing covers. */
  private halves(f: FrameInfo) {
    const tan = Math.tan((f.camera.fov * D2R) / 2);
    return { across: tan * f.camera.aspect, down: tan * f.free };
  }

  private fit(shot: Shot, f: FrameInfo) {
    const h = this.halves(f);
    return Math.max(shot.hw / h.across, shot.hh / h.down) / FILL;
  }

  private begin(cue: Cue, f: FrameInfo) {
    this.side = 1;
    const shot = this.shot = this.shots(cue);
    const dist = this.fit(shot, f);
    // Tall screens see a narrow slice: stand further off, so the Earth in it is wide enough to read.
    this.scale = lerp(shot.off[0], shot.off[1], clamp((1.5 - f.camera.aspect) / 0.9)) / dist;
    // Take the side with daylight on the Earth behind and on the hardware; alternate when neither is better.
    shot.pose(shot.still, this.view);
    const score = (s: number) => {
      const c = this.v1.set(Math.sin(this.view.az) * s, 0.5, Math.cos(this.view.az)).normalize();
      const ground = this.v2.set(-c.x * 0.45, 1, -c.z * 0.45).normalize();
      return clamp(ground.dot(this.sunL) * 2 + 0.2) + 0.7 * c.dot(this.sunL) + (this.director.count % 2 ? 0.08 : 0) * s;
    };
    this.side = score(1) >= score(-1) ? 1 : -1;
  }

  /** Everything off; each pose turns on what it uses. */
  private reset() {
    for (const c of this.craft.values()) {
      c.root.visible = false;
      c.root.rotation.set(0, 0, 0);
      c.root.position.set(0, 0, 0);
      c.main?.set(0, 0);
      for (const b of c.brakes) b.set(0, 0);
    }
    for (const p of this.puffs) p.visible = false;
    this.puffN = 0;
    this.view.hold = null;
    (this.flare!.material as THREE.SpriteMaterial).depthTest = false;
    this.flare!.visible = this.flash!.visible = this.reticle!.visible = this.cone!.visible = this.beam!.root.visible = false;
  }

  /** Put a craft on stage with its lights on. */
  private show(id: CraftId, x = 0, y = 0, z = 0): Craft {
    const c = this.craft.get(id)!;
    c.root.visible = true;
    c.root.position.set(x, y, z);
    // Arrays face the Sun as far as their drive turns, and rest in the dark.
    if (c.wings) c.wings.rotation.x = this.lit > 0.5 ? clamp(Math.atan2(this.sunL.z, this.sunL.y), -0.6, 0.6) : 0.25;
    if (id === 'lookout') c.marks!.all(0.45, 1.0, 2.0);
    else if (c.eye) c.marks!.all(1.9, 0.16, 0.1);
    else if (id === 'depot') c.marks!.all(1.6, 1.0, 0.3);
    else c.marks!.all(1.5, 1.05, 0.55);
    c.ring?.all(0.22, 0.13, 0.03);
    return c;
  }

  private eye(c: Craft, power: number) {
    const e = c.eye!;
    e.iris.color.setRGB(2.8 * power, 0.26 * power, 0.14 * power);
    const m = e.halo.material as THREE.SpriteMaterial;
    m.color.setRGB(1.6, 0.18, 0.1);
    m.opacity = clamp(power * 0.6);
    e.halo.scale.setScalar(1.5 + 0.7 * power);
  }

  /** A breath of cold gas: `age` seconds since it left `from` towards `dir`. */
  private puff(from: THREE.Vector3, dir: THREE.Vector3, age: number, life = 0.7, size = 0.9) {
    if (age < 0 || age > life || this.puffN >= this.puffs.length) return;
    const s = this.puffs[this.puffN++], k = age / life;
    s.visible = true;
    s.position.copy(from).addScaledVector(dir, 0.15 + 1.5 * size * (1 - (1 - k) * (1 - k)));
    s.scale.setScalar(size * (0.35 + 1.25 * k));
    (s.material as THREE.SpriteMaterial).opacity = 0.75 * (1 - k) * (1 - k);
  }

  private glint(s: THREE.Sprite, at: THREE.Vector3, size: number, r: number, g: number, b: number, a = 1) {
    s.visible = a > 0.01 && size > 0.01;
    s.position.copy(at);
    s.scale.setScalar(size);
    const m = s.material as THREE.SpriteMaterial;
    m.color.setRGB(r, g, b);
    m.opacity = clamp(a);
  }

  /** The site in the local frame, on the ground as it is drawn. */
  private siteAt(cue: Cue, f: FrameInfo) {
    if (!cue.site) {
      // Played by name: a spot on the sunward side, a little ahead.
      const a = this.v1.set(Math.sign(this.sunL.x || 1) * 0.09, 1, 0.1).applyQuaternion(this.rig).normalize().multiplyScalar(EARTH_R * 1.001);
      this.siteL.copy(a).sub(this.at).applyQuaternion(this.rigInv).divideScalar(this.scale);
      return;
    }
    const g = latLonToSurface(cue.site.lat, cue.site.lon, f.gmstDeg, f.offsetDeg);
    this.siteL.copy(g).multiplyScalar(1.001).sub(this.at).applyQuaternion(this.rigInv).divideScalar(this.scale);
  }

  /* ---------------------------------------------------------------- shots -- */

  private shots(cue: Cue): Shot {
    switch (cue.kind) {
      case 'arrival': return this.arrival();
      case 'dazzle': return this.dazzle();
      case 'burn': return this.burn(cue);
      case 'dock': return this.dock(cue);
      case 'evade': return this.evade(cue);
      case 'picture': return this.picture();
    }
  }

  /** It comes up from behind and below, braking hard, stops beside you, and its eye opens. */
  private arrival(): Shot {
    return {
      still: 5.3, hw: 5.9, hh: 4.5, horizon: 0.42, off: [0.34, 0.55], craft: ['lookout', 'inspector'],
      pose: (t, v) => {
        const you = this.show('lookout', 0, 0.04 * Math.sin(t * 0.8), 0);
        you.root.rotation.z = 0.02 * Math.sin(t * 0.7);
        const k = 1 - settle(t, 0.2, 4.5);
        const it = this.show('inspector', this.side * (-0.5 - 34 * k), -1.0 - 15 * k, -7.0 - 42 * k);
        it.root.rotation.set(-0.08 * (1 - k) - 0.1 * k, 0, 0.5 * k + 0.12);
        const braking = ramp(t, 0.5, 1.0) * (1 - ramp(t, 3.7, 4.4));
        it.brakes.forEach((b, i) => b.set(braking * (0.85 + 0.15 * Math.sin(t * 9 + i * 1.7)), t + i));
        // Last nudges to stand still, then it looks.
        for (let i = 0; i < 2; i++) this.puff(this.v1.copy(it.jets[i * 2]).add(it.root.position), this.v2.set(i ? -1 : 1, 0.3, 0), t - 4.35 - i * 0.22);
        const open = ramp(t, 4.4, 4.85);
        it.eye!.head.rotation.set(-0.12 * open, this.side * 0.22 * (1 - open), 0);
        this.eye(it, 0.4 + 1.0 * open);
        v.look.set(0, -0.35, -3.1);
        v.az = lerp(54, 43, ramp(t, 0, 6.8)) * D2R;
        v.dist = lerp(1.16, 0.98, ramp(t, 0.4, 6));
      },
    };
  }

  /** The eye charges, and the light comes straight down your telescope. */
  private dazzle(): Shot {
    const aperture = new THREE.Vector3(), eye = new THREE.Vector3();
    return {
      still: 3.0, hw: 5.9, hh: 4.4, horizon: 0.3, off: [0.34, 0.55], craft: ['lookout', 'inspector'],
      pose: (t, v) => {
        const hit = t - 2.05;
        const you = this.show('lookout');
        const shake = hit > 0 ? 0.07 * Math.exp(-hit * 1.6) : 0;
        you.root.rotation.set(0.62 + shake * Math.sin(hit * 31), shake * Math.sin(hit * 23), shake * Math.sin(hit * 27));
        aperture.set(0, -2.42, 0).applyEuler(you.root.rotation);
        const it = this.show('inspector', this.side * -0.4, -3.1, -8.8);
        this.v1.subVectors(aperture, it.root.position);
        it.root.rotation.set(-Math.atan2(this.v1.y, Math.hypot(this.v1.x, this.v1.z)) * 0.6, Math.atan2(this.v1.x, this.v1.z), 0.12);
        const charge = ramp(t, 1.1, 2.0), on = clamp(hit / 0.06) * (1 - ramp(t, 3.55, 3.8));
        this.eye(it, 0.7 + 0.9 * charge + 1.3 * on);
        eye.set(0, 0.02, 2.2).applyEuler(it.root.rotation).add(it.root.position);
        this.beam!.set(eye, aperture, on * (0.9 + 0.1 * Math.sin(t * 57)), t);
        // One burst that washes out the picture, once, then a hard star where it lands.
        const burst = hit > 0 ? Math.exp(-hit * 4.2) * clamp(hit / 0.07) : 0;
        if (this.still) this.glint(this.flare!, aperture, 3.2 * on, 1.7, 0.7, 0.5, on);
        else this.glint(this.flare!, aperture, 2.6 * on + 30 * burst, 1.7 + burst, 0.62 + burst, 0.45 + burst, Math.max(on * 0.95, burst));
        // The lights stutter and come back.
        if (hit > 0 && t < 4.3) { const g = hit < 1.5 ? 0.08 : 0.25 + 0.75 * ramp(t, 3.7, 4.3); you.marks!.all(0.45 * g, g, 2 * g); }
        for (let i = 0; i < 4; i++) this.puff(aperture, this.v2.set(Math.sin(i * 2.4), -0.5, Math.cos(i * 2.4)).normalize(), t - 3.6 - i * 0.09, 0.8, 0.6);
        v.look.set(0, -1.6, -3.7);
        v.az = lerp(66, 57, ramp(t, 0, 5.2)) * D2R;
        v.dist = lerp(1.08, 0.97, ramp(t, 0.3, 4));
      },
    };
  }

  /** The engine lights and you pull away; whatever was beside you shrinks. */
  private burn(cue: Cue): Shot {
    const dir = cue.up === false ? -1 : 1, load = !!cue.carrying;
    const ids: CraftId[] = ['lookout'];
    if (cue.chased) ids.push('inspector');
    if (load) ids.push('module');
    return {
      still: 3.1, hw: load ? 6.4 : cue.chased ? 5.6 : 5.2, hh: 3.7, horizon: -0.5, off: [0.34, 0.55], craft: ids,
      pose: (t, v) => {
        // Pushing from 1.35 s until the engine cuts at 4.4, then coasting.
        const b = clamp(t - 1.35, 0, 3.05), acc = 1.35, gone = 0.5 * acc * b * b + acc * b * Math.max(0, t - 4.4);
        const on = ramp(t, 1.25, 1.5) * (1 - ramp(t, 4.32, 4.46));
        const z = dir * gone;
        const you = this.show('lookout', 0, 0, z);
        you.root.rotation.y = dir > 0 ? 0 : Math.PI;
        const shiver = 0.012 * on;
        you.root.position.x += shiver * Math.sin(t * 83);
        you.root.position.y += shiver * Math.sin(t * 97);
        you.main!.set(on, t);
        if (load) this.show('module', 0, 0, z + dir * (you.front + this.craft.get('module')!.back)).root.rotation.y = you.root.rotation.y;
        // It turns to the burn first: a breath from the jets.
        for (let i = 0; i < 2; i++) this.puff(this.v1.copy(you.jets[i]).applyEuler(you.root.rotation).add(you.root.position), this.v2.set(i ? 1 : -1, 0.4, 0).normalize(), t - 0.75 - i * 0.12, 0.6, 0.7);
        if (cue.chased) {
          const it = this.show('inspector', this.side * -0.5, -1.0, dir * -7.4);
          it.root.rotation.y = dir > 0 ? 0 : Math.PI;
          it.root.rotation.z = 0.12;
          // It watches you go.
          it.eye!.head.rotation.y = 0.12 * Math.sin(t * 1.1);
          this.eye(it, 1.2);
        }
        // You lead the camera a little, so the pull is felt; it swings round ahead of you to keep what you leave in the picture.
        const lag = cue.chased ? Math.min(4.2, 0.36 * (7.4 + gone)) : 1.4 * ramp(t, 1.4, 3.4);
        v.look.set(0, cue.chased ? -0.4 : 0, z - dir * (lag - (load ? 1.6 : 0)));
        const az = lerp(56, cue.chased ? 27 : 45, ramp(t, cue.chased ? 1.2 : 0, 5.2));
        v.az = (dir > 0 ? az : 180 - az) * D2R;
        v.dist = lerp(1.0, 1.1, ramp(t, 1.3, 5));
      },
    };
  }

  /** Nose to port: the last metres, the touch, the latches, the ring going green. */
  private dock(cue: Cue): Shot {
    const id = craftOf(cue.target), runs = id === 'object-b', load = !!cue.carrying && id !== 'module';
    const TOUCH = 4.15;
    return {
      still: 5.6, hw: load ? 7.6 : 6.2, hh: id === 'core' ? 4.3 : 3.8, horizon: 0.25, off: [0.36, 0.55],
      craft: ['lookout', id, ...(load ? ['module' as const] : [])],
      pose: (t, v) => {
        const you = this.craft.get('lookout')!, it = this.craft.get(id)!, mod = load ? this.craft.get('module')! : null;
        const nose = you.front + (mod ? mod.back + mod.front : 0);
        const u = clamp((t - 0.1) / (TOUCH - 0.1)), left = 1 - u, after = Math.max(0, t - TOUCH);
        const gap = 7.4 * left * left + 0.9 * left;
        // The touch: both give, and settle together.
        const give = after > 0 ? 0.13 * Math.exp(-after * 4) * Math.sin(after * 15) : 0;
        const carried = after > 0 ? 0.16 * (1 - Math.exp(-after * 1.8)) : 0;
        // OBJECT B slides about to shake you off, until you have it.
        const slide = runs ? this.side * 0.95 * Math.sin(t * 1.7) * left : 0, slideLate = runs ? this.side * 0.95 * Math.sin((t - 0.35) * 1.7) * left : 0;
        this.show('lookout', slideLate, 0, -gap + carried - give * 0.5);
        you.root.rotation.z = 0.1 * left * left;
        if (mod) this.show('module', slideLate, 0, you.root.position.z + you.front + mod.back).root.rotation.z = you.root.rotation.z;
        this.show(id, slide, 0, nose + it.back + carried + give);
        it.root.rotation.y = runs ? 0.13 * Math.cos(t * 1.7) * left : 0;

        // Braking on the way in, softly, in pulses.
        const pulse = (a: number) => ramp(t, a, a + 0.06) * (1 - ramp(t, a + 0.2, a + 0.34));
        const brake = Math.max(pulse(1.5), pulse(2.3), pulse(2.95), pulse(3.45));
        for (const b of you.brakes) b.set(brake, t);
        if (runs) {
          it.main!.set(0.42 * ramp(t, 0.4, 0.8) * (1 - ramp(t, 2.6, 3.0)), t);
          for (let i = 0; i < 3; i++) {
            const s = i % 2 ? 1 : -1;
            this.puff(this.v1.copy(it.jets[s > 0 ? 0 : 1]).add(it.root.position), this.v2.set(s, 0.15, 0).normalize(), t - 1.0 - i * 0.95, 0.8, 1.1);
          }
          // Held, its eye goes out.
          this.eye(it, 1.2 * (1 - ramp(t, 4.7, 5.3)) * (t > 4.7 && Math.sin(t * 40) > 0.3 ? 0.4 : 1));
          const m = 1 - 0.92 * ramp(t, 4.8, 5.3);
          it.marks!.all(1.9 * m, 0.16 * m, 0.1 * m);
        }

        // Contact: a flash at the ring, gas shaken loose all round it, then the latches one by one.
        const seam = this.v3.set(0, 0, nose + carried);
        if (after > 0) {
          this.glint(this.flash!, seam, 1.4 + 2.6 * settle(after, 0, 0.4), 1.5, 1.35, 1.0, 0.9 * Math.exp(-after * 5));
          for (let i = 0; i < 8; i++) {
            const a = (i / 8) * Math.PI * 2 + 0.3;
            this.v2.set(Math.cos(a), Math.sin(a), 0);
            this.puff(this.v1.copy(this.v2).multiplyScalar(0.75).add(seam), this.v2, after - 0.02 * i, 0.85, 0.75);
          }
        }
        const rings = [it.ring, mod ? mod.ring : you.ring];
        for (const r of rings) if (r) for (let i = 0; i < r.mesh.count; i++) {
          const green = ramp(t, TOUCH + 0.3 + i * 0.08, TOUCH + 0.36 + i * 0.08), wait = 0.5 + 0.5 * Math.sin(t * 5);
          r.set(i, lerp(1.5 * wait, 0.25, green), lerp(0.75 * wait, 2.6, green), lerp(0.1, 0.45, green));
        }
        if (mod) mod.ring!.all(0.25, 2.2, 0.45);

        // Both in the picture all the way in: aimed at the middle of the pair, as far off as they are long.
        const tail = -gap - you.back, head = nose + it.back + it.front;
        v.look.set(0, 0, (tail + head) / 2);
        v.az = lerp(82, 60, ramp(t, 0, 6.6)) * D2R;
        v.dist = lerp(1, (head - tail) / (head + you.back), 0.8) * lerp(1.04, 0.92, ramp(t, 3, 5.8));
      },
    };
  }

  /** OBJECT B hears its ship, lights its engine and runs. */
  private evade(cue: Cue): Shot {
    const id = craftOf(cue.target ?? 'object-b'), hold = new THREE.Vector3(0, 0.2, 3.9);
    return {
      still: 2.7, hw: 5.0, hh: 3.7, horizon: -0.35, off: [0.34, 0.55], craft: ['lookout', id],
      pose: (t, v) => {
        this.show('lookout').root.rotation.z = 0.02 * Math.sin(t);
        const b = clamp(t - 1.5, 0, 3.3), gone = 1.15 * b * b;
        const it = this.show(id, this.side * -0.3 - this.side * 0.12 * gone, 0.5 + 0.1 * gone, 8.2 + gone);
        // It rolls to its burn, then goes.
        const turn = ramp(t, 0.5, 1.4);
        it.root.rotation.set(-0.12 * turn, this.side * -0.14 * turn, 0.7 * (1 - turn));
        for (let i = 0; i < 4; i++) this.puff(this.v1.copy(it.jets[i]).applyEuler(it.root.rotation).add(it.root.position), this.v2.set(i % 2 ? -1 : 1, i % 2 ? 0.5 : -0.5, 0).normalize(), t - 0.45 - (i >> 1) * 0.7, 0.7, 1);
        const on = ramp(t, 1.4, 1.6);
        it.main?.set(on, t);
        if (it.eye) this.eye(it, 1.2);
        // The camera stays with you and turns to watch it go.
        v.look.copy(it.root.position).multiplyScalar(lerp(0.48, 0.62, ramp(t, 1.7, 4.2)));
        v.hold = hold;
        v.az = lerp(139, 147, ramp(t, 0, 5.2)) * D2R;
        v.dist = lerp(1.0, 1.08, ramp(t, 1.4, 5));
      },
    };
  }

  /** Down past your satellite at what it is photographing. */
  private picture(): Shot {
    const a = new THREE.Vector3(), across = new THREE.Vector3();
    return {
      still: 2.5, hw: 5.0, hh: 3.9, horizon: 0, off: [0.27, 0.5], craft: ['lookout'],
      pose: (t, v) => {
        const you = this.show('lookout');
        // The telescope swings onto the site; the arrays lie across the picture, clear of the view down.
        const d = this.v2.copy(this.siteL).normalize();
        this.outward(d, across);
        this.m.makeBasis(this.v3.crossVectors(across, d), d.clone().negate(), this.v1.copy(across));
        you.root.quaternion.setFromRotationMatrix(this.m);
        you.root.rotateX(-0.45 * (1 - ramp(t, 0.2, 1.4)));
        a.set(0, -2.4, 0).applyQuaternion(you.root.quaternion);

        // The viewfinder closes on the site; the shutter; the light comes up to the glass.
        const lock = settle(t, 0.9, 1.85), shut = t - 2.05;
        const r = this.reticle!, size = lerp(1.9, 0.62, lock) * (this.v1.copy(this.siteL).length() / 7 + 0.3);
        r.visible = true;
        r.position.copy(this.siteL);
        r.scale.setScalar(size * (1 + (shut > 0 ? 0.12 * Math.exp(-shut * 7) : 0)));
        const seen = ramp(t, 0.8, 1.2) * (1 - ramp(t, 3.5, 4.2));
        (r.material as THREE.MeshBasicMaterial).opacity = 0.95 * seen;
        r.quaternion.copy(this.cam.quaternion);
        const line = this.cone!, p = line.geometry.getAttribute('position') as THREE.BufferAttribute;
        let i = 0;
        for (const x of [-1, 1]) for (const y of [-1, 1]) {
          this.v1.set(x, y, 0).multiplyScalar(r.scale.x).applyQuaternion(r.quaternion).add(this.siteL);
          p.setXYZ(i++, a.x, a.y, a.z);
          p.setXYZ(i++, this.v1.x, this.v1.y, this.v1.z);
        }
        p.needsUpdate = true;
        line.visible = true;
        (line.material as THREE.LineBasicMaterial).opacity = 0.34 * seen * lock;
        if (shut > 0) {
          (this.flare!.material as THREE.SpriteMaterial).depthTest = true;
          const away = this.still ? 0.5 : Math.exp(-shut * 4.5);
          this.glint(this.flash!, this.siteL, size * (1.4 + 2.4 * settle(shut, 0, 0.5)), 1.5, 1.5, 1.5, away);
          const rise = ramp(shut, 0.12, 0.85);
          if (rise < 1) this.glint(this.flare!, this.v1.copy(this.siteL).lerp(a, rise), 0.55, 1.6, 1.6, 1.6, 0.9);
          else this.glint(this.flare!, a, 0.6 + 2.0 * Math.exp(-(shut - 0.85) * 5), 1.5, 1.6, 1.8, Math.exp(-(shut - 0.85) * 3.5));
        }
        v.look.set(0, 0, 0);
        v.az = lerp(40, 33, ramp(t, 0, 4.6)) * D2R;
        v.dist = lerp(1.08, 0.98, ramp(t, 0.3, 4));
      },
    };
  }

  /* ----------------------------------------------------------- the camera -- */

  /**
   * The camera, for real: the pose's view worked out in the globe's frame and
   * mixed with the player's by `w`, then carried back into the local frame.
   */
  private look(f: FrameInfo, w: number, down: boolean) {
    const shot = this.shot!, v = this.view, s = this.side, cam = f.camera;
    const dist = v.dist * this.fit(shot, f);
    const c = this.v1, look = this.v2, up = this.v3;
    if (down) {
      // Behind and to one side of the line from the satellite to the site; aimed between the two.
      const d = this.v4.copy(this.siteL).normalize();
      const across = this.outward(d, look);
      c.copy(d).multiplyScalar(-Math.cos(v.az)).addScaledVector(across, Math.sin(v.az)).normalize().multiplyScalar(dist);
      // The site shows past the satellite on the side the camera has moved to: turn that side down.
      up.copy(across).negate();
      d.copy(this.siteL).sub(c).normalize();
      look.copy(c).multiplyScalar(-1 / dist).add(d).normalize().multiplyScalar(dist).add(c);
    } else {
      // Tilted down just enough to put the horizon where the shot wants it.
      const r = this.at.length(), half = Math.atan(this.halves(f).down);
      let el = 0.5;
      for (let i = 0; i < 5; i++) el = shot.horizon * half + Math.acos(clamp(EARTH_R / (r + this.scale * dist * Math.sin(el))));
      el = clamp(el, 0.12, 1.1);
      c.set(s * Math.sin(v.az) * Math.cos(el), Math.sin(el), Math.cos(v.az) * Math.cos(el)).multiplyScalar(dist);
      look.copy(v.look);
      c.add(v.hold ?? look);
      up.set(0, 1, 0);
    }
    this.lights(c, look);

    // Out to the globe's frame.
    const out = (p: THREE.Vector3) => p.multiplyScalar(this.scale).applyQuaternion(this.rig).add(this.at);
    out(c); out(look);
    up.applyQuaternion(this.rig);
    if (w < 1) {
      // Round the Earth rather than through it: turn the direction, and scale the height.
      const p0 = cam.position, r0 = p0.length(), r1 = c.length(), e = 1 - Math.pow(1 - w, 1.6);
      this.up0.set(0, 1, 0).applyQuaternion(cam.quaternion);
      // Where the player's camera looks, as deep as whatever is in the middle of its picture.
      this.look0.set(0, 0, -1).applyQuaternion(cam.quaternion).multiplyScalar(r0).add(p0);
      this.q.setFromUnitVectors(this.v4.copy(p0).divideScalar(r0), c.divideScalar(r1));
      this.q.slerp(IDENTITY, 1 - w);
      c.copy(this.v4).applyQuaternion(this.q).multiplyScalar(Math.exp(lerp(Math.log(r0), Math.log(r1), w)));
      look.lerpVectors(this.look0, look, e);
      up.lerpVectors(this.up0, up, e);
      if (up.lengthSq() < 0.01) up.copy(this.up0);
    }
    cam.position.copy(c);
    this.m.lookAt(c, look, up);
    cam.quaternion.setFromRotationMatrix(this.m);
    cam.updateMatrixWorld(true);

    // The same camera, in here.
    this.cam.position.copy(c).sub(this.at).applyQuaternion(this.rigInv).divideScalar(this.scale);
    this.cam.quaternion.copy(this.rigInv).multiply(cam.quaternion);
    const near = 0.4, far = 6000, e = this.cam.projectionMatrix.copy(cam.projectionMatrix).elements;
    e[10] = -(far + near) / (far - near);
    e[14] = (-2 * far * near) / (far - near);
    this.cam.projectionMatrixInverse.copy(this.cam.projectionMatrix).invert();
    this.cam.updateMatrixWorld(true);
    if (this.reticle!.visible) this.reticle!.quaternion.copy(this.cam.quaternion);

    // On the way in from the far side, the Earth is in front.
    if (w < 1) {
      const d = this.v4.subVectors(this.at, c), l = d.length();
      const along = -c.dot(d.divideScalar(l));
      const hidden = along > 0 && along < l && c.lengthSq() - along * along < EARTH_R * EARTH_R;
      if (hidden) for (const x of this.craft.values()) x.root.visible = false;
    }
  }

  /** Square to the line down to the site, on its outer side: a camera moved that way looks down more steeply, not off the edge of the Earth. */
  private outward(d: THREE.Vector3, out: THREE.Vector3) {
    out.set(this.side * 0.35, 1, 0.15);
    return out.addScaledVector(d, -out.dot(d)).normalize();
  }

  private light() {
    const day = this.lit;
    this.scene.environmentIntensity = lerp(0.3, 0.7, day);
    // White hulls sit just under the bloom, so panel lines and shadows still read on them.
    this.key.intensity = lerp(1.1, 2.1, day);
    this.key.color.set(day > 0.5 ? 0xfff3e0 : 0xb9cdf0);
    this.sky.intensity = lerp(0.22, 0.34, day);
    this.rim.intensity = lerp(1.9, 1.5, day);
  }

  /** The Sun where it is; by night, a cool light over the camera's shoulder. An edge from behind, always. */
  private lights(c: THREE.Vector3, look: THREE.Vector3) {
    this.aim.position.copy(look);
    const back = this.v4.subVectors(look, c).normalize();
    this.rim.position.copy(look).addScaledVector(back, 20);
    this.rim.position.y += 16;
    this.fill.position.copy(c);
    this.fill.position.y += 4;
    if (this.lit > 0.5) this.key.position.copy(look).addScaledVector(this.sunL, 34);
    else {
      this.key.position.copy(c).sub(look).normalize().multiplyScalar(26).add(look);
      this.key.position.x += this.side * 14;
      this.key.position.y += 16;
    }
  }
}

const IDENTITY = new THREE.Quaternion();

/** The craft that stands for a rendezvous target. */
function craftOf(id?: string): CraftId {
  return id === 'depot' || id === 'core' || id === 'object-b' ? id : 'module';
}

/** Shots by name, for `play`. */
const NAMED: Record<string, Cue> = {
  arrival: { kind: 'arrival' },
  dazzle: { kind: 'dazzle' },
  burn: { kind: 'burn', up: true },
  'burn-chased': { kind: 'burn', up: true, chased: true },
  'burn-lower': { kind: 'burn', up: false, chased: true },
  'burn-loaded': { kind: 'burn', up: true, carrying: true },
  'dock-depot': { kind: 'dock', target: 'depot' },
  'dock-module': { kind: 'dock', target: 'module' },
  'dock-core': { kind: 'dock', target: 'core', carrying: true },
  'dock-object-b': { kind: 'dock', target: 'object-b' },
  evade: { kind: 'evade', target: 'object-b' },
  picture: { kind: 'picture' },
};
