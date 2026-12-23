/**
 * The Roman story: one continuous camera move, scrubbed by scroll, from
 * Earth out along Roman's real path to the observatory itself, then around
 * and into it. Nothing here keeps time of its own: every camera position
 * and every state of the model is a function of how far the page has been
 * scrolled, so scrolling back plays it all in reverse.
 *
 * Positions are real (JPL Horizons, at the app's clock). Close in, shots are
 * framed in the observatory's own frame — its sun side, its long axis — so
 * each frame is composed the same way whatever the Sun and Earth are doing.
 *
 * `t` is measured in screens of scroll; CHAPTERS gives the ranges the page's
 * words use too.
 */
import * as THREE from 'three';
import type { DeepSpaceLayer, DeepView } from './deep-space';
import { MODEL_SCALE, REST, EXPLODE, type OrbitState, type OrbitLabel } from './roman-orbit';
import { SUBSYSTEM } from '../roman/catalog';
import { DEPLOYMENTS } from '../roman/chapters';
import { SUN_DIR } from '../roman/l2-light';

export const CHAPTERS = {
  // I. The observatory
  hero: [0, 1.2],
  out: [1.2, 3.3],
  arrive: [3.3, 4.3],
  unfold: [4.3, 6.4],
  sun: [6.4, 7.4],
  apart: [7.4, 9.0],
  // II. How it works
  light: [9.0, 11.8],
  image: [11.8, 13.6],
  corona: [13.6, 15.2],
  home: [15.2, 16.8],
  // III. What it will see (drawn on the science stage, over the scene)
  first: [16.8, 18.0],
  fov: [18.0, 19.8],
  bulge: [19.8, 21.2],
  lens: [21.2, 23.2],
  web: [23.2, 25.2],
  deep: [25.2, 26.6],
  end: [26.6, 27.8],
} as const;
export type ChapterId = keyof typeof CHAPTERS;
/** The story's length in screens; scrolling past it hands over to the tracker. */
export const STORY_LENGTH = 27.8;

/** The three acts, for the story's navigation. */
export const ACTS = [
  { id: 'observatory', label: 'The observatory', short: 'Observatory', from: 0, to: 9.0 },
  { id: 'works', label: 'How it works', short: 'How it works', from: 9.0, to: 16.8 },
  { id: 'sees', label: 'What it will see', short: 'What it sees', from: 16.8, to: STORY_LENGTH },
] as const;

/** Where the science stage (2D and 3D drawn over the scene) covers it: 0 clear, 1 opaque. */
export function stageCover(t: number): number {
  return span(t, 16.75, 17.05, 26.45, 26.8);
}

/**
 * With reduced motion the camera does not fly: it holds one shot per chapter
 * and cuts between them. The moment of each chapter that frames it whole.
 */
export const HOLD: Record<ChapterId, number> = {
  hero: 0, out: 3.0, arrive: 3.95, unfold: 5.2, sun: 6.9, apart: 8.4, light: 10.5,
  image: 12.9, corona: 14.4, home: 16.1, first: 17.4, fov: 19.0, bulge: 20.5, lens: 22.4,
  web: 24.3, deep: 26.0, end: 27.4,
};

const OBLIQUITY = (23.4393 * Math.PI) / 180;
/** The ecliptic pole in the globe's frame. */
const POLE = new THREE.Vector3(0, Math.cos(OBLIQUITY), Math.sin(OBLIQUITY));

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (x: number) => { const k = clamp01(x); return k * k * k * (k * (k * 6 - 15) + 10); };
/** 0 before `a`, 1 after `b`, eased between. */
const r = (t: number, a: number, b: number) => smooth((t - a) / (b - a));
/** Rises over [a, b], falls over [c, d]. */
const span = (t: number, a: number, b: number, c: number, d: number) => r(t, a, b) * (1 - r(t, c, d));
/**
 * A deployment, 0 … 1: motor-driven, so it starts and runs smoothly, then
 * the latch catches and the hardware settles with a small damped bounce
 * (a few percent of the travel) over the last fifth.
 */
export const latch = (x: number) => {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  if (x < 0.8) return smooth(x / 0.8);
  const k = (x - 0.8) / 0.2;
  return 1 + 0.035 * Math.sin(k * Math.PI * 3) * Math.exp(-k * 3.2) * (1 - k);
};

interface Pose { target: THREE.Vector3; dist: number; dir: THREE.Vector3 }

/** Shots close in, in the model's own metres: target, distance, and the direction the camera sits in. */
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

export class RomanStory {
  /** Drag offsets on top of the scripted shot, radians; they ease home when let go. */
  yaw = 0;
  pitch = 0;
  dragging = false;
  private body = new THREE.Object3D();
  private q = new THREE.Quaternion();
  private dirLocal = new THREE.Vector3();
  /** The screen's shape: the wide shots out in space pull back further on a tall screen. */
  private aspect = 1.6;

  constructor(private deep: DeepSpaceLayer) {}

  /* ------------------------------------------------------------- camera -- */

  private world(target: THREE.Vector3, dist: number, dir: THREE.Vector3): Pose {
    return { target: target.clone(), dist, dir: dir.clone().normalize() };
  }

  /**
   * A shot in the observatory's frame: `target` and `dir` in its metres,
   * `dist` in metres. On a portrait screen the whole-observatory shots pull
   * back a little, so it fits the top of the screen above the words.
   */
  private local(target: THREE.Vector3, dist: number, dir: THREE.Vector3): Pose {
    const o = this.deep.orbit;
    o.body.getWorldQuaternion(this.q);
    const fit = this.aspect < 0.75 && dist > 10 ? 1.12 : 1;
    return {
      target: o.toWorld(target),
      dist: dist * fit * MODEL_SCALE,
      dir: this.dirLocal.copy(dir).normalize().applyQuaternion(this.q).clone(),
    };
  }

  /**
   * The focal plane and the dish, measured off the loaded model: the shots
   * and names that close in on them follow the model if it changes.
   */
  private get fp() { return this.deep.orbit.centres.get('focal-plane') ?? V(-1.38, 3.39, -0.83); }
  private get dish() { return this.deep.orbit.centres.get('dish') ?? V(0, 0.89, 3.74); }

  /** The keyframed shots, evaluated for this frame. */
  private keys(): [number, Pose][] {
    const FP = this.fp;
    const R = this.deep.roman!.draw;
    const rHat = R.clone().normalize();
    const across = new THREE.Vector3().crossVectors(POLE, rHat).normalize();
    const hero = across.clone().multiplyScalar(0.86).addScaledVector(POLE, 0.34).addScaledVector(rHat, -0.28);
    const wide = across.clone().multiplyScalar(0.5).addScaledVector(POLE, 0.86);
    const e = this.deep.orbit.earthLocal;
    // Behind and beside the dish, looking along the downlink toward Earth.
    const side = new THREE.Vector3().crossVectors(e, V(0, 1, 0)).normalize();
    const home = e.clone().multiplyScalar(-0.55).addScaledVector(side, 0.78).add(V(0, 0.28, 0));
    const C = V(0, 6.4, 0);
    const CGI = this.deep.orbit.centres.get('CORONAGRAPH_INSTRUMENT') ?? V(-1.0, 3.3, 0.4);
    // Out: the camera keeps Roman's head in shot as the path draws itself,
    // pulling back to hold Earth and the head together.
    const head = (t: number) => this.deep.trackHead(Math.max(0.015, r(t, 1.3, 3.0)));
    const tall = Math.max(1, 1.35 / this.aspect);
    const follow = (t: number, lean: number) => {
      const h = head(t);
      return this.world(h.clone().multiplyScalar(0.5), Math.max(40, h.length() * 1.55) * tall, hero.clone().lerp(wide, lean));
    };
    return [
      // Wide screens open closer on Earth, set right of the title; a phone keeps all of it across its width.
      [0, this.aspect < 1 ? this.world(V(0, 0, 0), 13, hero) : this.world(new THREE.Vector3().crossVectors(V(0, 1, 0), hero).normalize().multiplyScalar(-1.25), 9, hero)],
      [1.2, this.world(V(0, 0, 0), 30, hero)],
      [1.9, follow(1.9, 0.35)],
      [2.5, follow(2.5, 0.7)],
      [3.0, this.world(rHat.clone().multiplyScalar(R.length() * 0.48), R.length() * 1.75 * tall, wide)],
      [3.95, this.local(C, 25, V(0.75, 0.29, 0.6))],
      [4.3, this.local(V(0, 6.2, 0), 23, V(0.86, 0.24, 0.45))],
      [6.2, this.local(V(0, 6.2, 0), 22, V(0.42, 0.26, 0.87))],
      [6.9, this.local(V(0, 6.2, 0), 27, V(0.16, 0.3, 0.94))],
      // Apart.
      [7.8, this.local(V(0, 5.6, 0), 37, V(0.86, 0.25, 0.45))],
      [8.7, this.local(V(0, 5.6, 0), 35, V(0.66, 0.3, 0.69))],
      // Into the light path.
      [9.4, this.local(V(0, 8.2, 0), 18, V(0.97, 0.14, -0.2))],
      [10.5, this.local(V(0, 6.2, 0), 13, V(0.95, 0.2, -0.24))],
      [11.5, this.local(FP, 4.4, V(0.8, 0.52, -0.3))],
      [12.3, this.local(FP, 2.0, V(0.34, 0.93, -0.12))],
      [13.4, this.local(FP, 1.7, V(0.2, 0.97, -0.1))],
      // The coronagraph, beside the camera on the instrument carrier.
      [14.1, this.local(CGI, 5.2, V(-0.82, 0.42, -0.38))],
      [14.9, this.local(CGI, 3.6, V(-0.9, 0.3, -0.3))],
      // Home.
      [15.9, this.local(V(0, 3.4, 1.4), 24, home)],
      [16.8, this.local(V(0, 3.2, 1.6), 21, home.clone().addScaledVector(side, 0.25))],
      // Under the science stage the camera rests.
      [26.4, this.local(C, 30, V(0.75, 0.29, 0.6))],
      [27.0, this.local(C, 30, V(0.75, 0.29, 0.6))],
      [27.8, this.local(C, 34, V(0.7, 0.3, 0.64))],
    ];
  }

  pose(t: number): Pose {
    // Development: window.__pose = { target: [x, y, z], dist, dir: [x, y, z] } in the model's metres frames any shot.
    const dbg = import.meta.env.DEV ? (globalThis as { __pose?: { target: number[]; dist: number; dir: number[] } }).__pose : undefined;
    if (dbg) return this.local(V(dbg.target[0], dbg.target[1], dbg.target[2]), dbg.dist, V(dbg.dir[0], dbg.dir[1], dbg.dir[2]));
    const k = this.keys();
    let i = 0;
    while (i < k.length - 2 && t > k[i + 1][0]) i++;
    const [t0, a] = k[i], [t1, b] = k[i + 1];
    const u = smooth((t - t0) / (t1 - t0));
    // Distance moves in log space, so the long dive to Roman slows as it
    // arrives. Where the distance changes a lot, the look point moves in step
    // with it rather than with time: pulling back, it stays on Earth until
    // the camera is out; diving in, it is on Roman well before the camera is.
    const la = Math.log(a.dist), lb = Math.log(b.dist);
    const dist = Math.exp(la + (lb - la) * u);
    const big = Math.abs(a.dist - b.dist) > 0.5 * Math.max(a.dist, b.dist);
    const w = big ? clamp01((a.dist - dist) / (a.dist - b.dist)) : u;
    const target = a.target.clone().lerp(b.target, w);
    const dir = a.dir.clone().lerp(b.dir, u).normalize();
    return { target, dist, dir };
  }

  /** Put the camera where the story has it at `t`, plus any drag. */
  apply(camera: THREE.PerspectiveCamera, t: number, dt: number) {
    if (!this.deep.roman) return null;
    this.aspect = camera.aspect || 1.6;
    const p = this.pose(t);
    if (!this.dragging) {
      const k = 1 - Math.exp(-1.6 * dt);
      this.yaw -= this.yaw * k;
      this.pitch -= this.pitch * k;
    }
    const up = V(0, 1, 0);
    const dir = p.dir.clone().applyAxisAngle(up, this.yaw);
    const right = new THREE.Vector3().crossVectors(up, dir).normalize();
    dir.applyAxisAngle(right, -this.pitch);
    if (Math.abs(dir.y) > 0.97) dir.y = Math.sign(dir.y) * 0.97;
    dir.normalize();
    camera.position.copy(p.target).addScaledVector(dir, p.dist);
    camera.up.set(0, 1, 0);
    camera.lookAt(p.target);
    const near = THREE.MathUtils.clamp(p.dist * 0.02, 0.0005, 0.01);
    if (Math.abs(camera.near - near) > near * 0.05) { camera.near = near; camera.updateProjectionMatrix(); }
    camera.updateMatrixWorld();
    return { target: p.target, dist: p.dist, dir };
  }

  /* -------------------------------------------------------------- state -- */

  /** What deep space and the observatory show at `t`. */
  view(t: number): DeepView {
    const fold = r(t, 4.3, 4.65);
    const dep = (a: number, b: number) => (1 - fold) + fold * latch((t - a) / (b - a));
    const model: OrbitState = {
      ...REST,
      // Cut open down the long axis, the near half gone, for the light path, the camera and the coronagraph.
      cut: span(t, 9.05, 9.75, 14.95, 15.45),
      explode: span(t, 7.5, 8.1, 8.6, 9.1),
      deploy: { liss: dep(4.8, 5.3), sass: dep(4.8, 5.35), hga: dep(5.45, 5.85), dac: dep(5.9, 6.3) },
      light: r(t, 9.6, 11.5),
      photons: span(t, 11.4, 11.7, 13.2, 13.55),
      frames: 240 * r(t, 12.1, 12.95),
      readout: r(t, 12.95, 13.35) * (1 - r(t, 13.5, 13.6)),
      field: { kind: 'bulge', seed: 7 },
      sun: span(t, 6.45, 6.8, 7.3, 7.55),
      beam: span(t, 15.5, 15.9, 16.6, 16.95),
      labels: this.labels(t),
    };
    // Development: window.__state overrides any of the model's state.
    if (import.meta.env.DEV) Object.assign(model, (globalThis as { __state?: Partial<OrbitState> }).__state ?? {});
    const out = span(t, 0.7, 1.3, 3.35, 3.8);
    return {
      trackTo: Math.max(0.015, r(t, 1.3, 3.0)),
      tracks: out,
      beam: span(t, 15.6, 16.0, 16.6, 16.95),
      labels: new Set(out > 0.5 ? ['roman', 'moon', 'l2', 'jwst', 'euclid'] : t < 1 ? ['roman'] : []),
      model,
      modelTags: t > 3.4,
    };
  }

  private labels(t: number): OrbitLabel[] {
    const o = this.deep.orbit;
    const L: OrbitLabel[] = [];
    const add = (id: string, text: string, at: THREE.Vector3 | undefined, alpha: number, strong = false) => {
      if (at && alpha > 0.02) L.push({ id, text, at, alpha, strong });
    };
    const c = (id: string) => o.centres.get(id);
    const DISH = this.dish;
    // Arriving: the three things that make it Roman at a glance.
    const arrive = span(t, 3.75, 3.95, 4.15, 4.3);
    add('ap', 'Aperture, under its visor', V(0, 12.3, 0), arrive);
    add('sass', 'Solar array sun shield', c('SOLAR_ARRAY_SUN_SHIELD'), arrive);
    add('hga', 'High-gain antenna', DISH, arrive);
    // Unfolding: the mechanism moving, with when it moved.
    const steps: [number, number, string, THREE.Vector3 | undefined][] = [
      [4.45, 4.75, 'launch', c('TEL.OuterBarrelAssembly')],
      [4.8, 5.35, 'liss', c('SOLAR_ARRAY_SUN_SHIELD')],
      [5.45, 5.85, 'hga', DISH],
      [5.9, 6.3, 'dac', c('TEL.DeployableApertureCover')],
    ];
    for (const [a, b, key, at] of steps) {
      const d = DEPLOYMENTS.find((x) => x.key === key)!;
      add(`dep-${key}`, d.when, at, span(t, a - 0.05, a + 0.08, b + 0.06, b + 0.2), true);
    }
    // Sunlight.
    add('sun', 'Sunlight · the array makes 4 kW', V(-1.4, 7.4, 2.74).addScaledVector(SUN_DIR, 5.5), span(t, 6.6, 6.8, 7.25, 7.4));
    // The light, stop by stop, each named as the light reaches it.
    const lp = o.light;
    if (lp) {
      const lit = r(t, 9.6, 11.5) * lp.length;
      const alpha = span(t, 9.55, 9.65, 11.6, 11.75);
      const reached = lp.stops.filter((s) => s.s <= lit + 0.05);
      const cur = reached[reached.length - 1];
      if (cur) {
        const i = lp.stops.indexOf(cur);
        add('stop', cur.label, lp.stopPoints[i], alpha, true);
        const prev = lp.stops[i - 1];
        if (prev) add('stop-prev', prev.label, lp.stopPoints[i - 1], alpha * 0.45);
      }
    }
    // The picture.
    add('fp', '18 detectors · 300 million pixels', c('focal-plane'), span(t, 12.05, 12.25, 13.4, 13.55), true);
    // The coronagraph.
    add('cgi', 'Coronagraph Instrument', c('CORONAGRAPH_INSTRUMENT'), span(t, 13.85, 14.05, 15.0, 15.15), true);
    add('cgi-wfi', 'Wide Field Instrument', c('WIDE_FIELD_INSTRUMENT'), span(t, 13.85, 14.05, 14.5, 14.65));
    // Home.
    add('dish', '1.7 m dish, on Earth', DISH, span(t, 15.85, 16.05, 16.65, 16.8));
    // Apart: every subsystem, named, out where it has gone.
    const apart = span(t, 7.95, 8.15, 8.6, 8.75);
    for (const id of ['TEL.DeployableApertureCover', 'TEL.SecondaryMirrorAssembly', 'TEL.PrimaryMirrorAssembly', 'TEL.OuterBarrelAssembly',
      'SOLAR_ARRAY_SUN_SHIELD', 'TEL.AftOpticsModule', 'WIDE_FIELD_INSTRUMENT', 'CORONAGRAPH_INSTRUMENT', 'COMMUNICATIONS', 'OSS.PrimaryStructure']) {
      const at = c(id);
      if (!at) continue;
      const off = EXPLODE[id];
      add(`sub-${id}`, SUBSYSTEM[id]?.label ?? id, off ? at.clone().add(V(...off)) : at, apart);
    }
    return L;
  }

  /** Which stop of the light path the light has reached at `t` (0 the aperture). */
  stopIndex(t: number): number {
    const lp = this.deep.orbit.light;
    if (!lp) return 0;
    const lit = r(t, 9.6, 11.5) * lp.length;
    let i = 0;
    lp.stops.forEach((s, k) => { if (s.s <= lit + 0.05) i = k; });
    return i;
  }

  /** The chapter `t` falls in. */
  static chapter(t: number): ChapterId {
    for (const [id, [a, b]] of Object.entries(CHAPTERS)) if (t >= a && t < b) return id as ChapterId;
    return 'end';
  }

  /** The orbit angles and target that reproduce a pose, for handing the camera back. */
  static anglesOf(dir: THREE.Vector3) {
    return { x: Math.atan2(dir.x, dir.z), y: Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1)) };
  }
}
