/**
 * The Roman mission on the globe: what is happening, shown on Roman itself.
 *
 * It adds no scene of its own. Each frame it turns the running flight into
 * the same state the story sets (`DeepView`): how far each part has unfolded,
 * where the dish points, how the light falls in. And it steers the tracker's
 * own camera, on the tracker's own Roman lock, to the best place to watch
 * from. The first touch takes the camera from it, exactly where it is, and
 * it only asks for it back when something new happens. All it draws itself is
 * the engine's plume and the storm's flecks.
 */
import { dotTexture } from './telemetry-layer';
import * as THREE from 'three';
import type { DeepSpaceLayer, DeepView } from './deep-space';
import { TRACKER_VIEW } from './deep-space';
import { MODEL_SCALE, REST, UPRIGHT_SUN, type OrbitLabel, type OrbitState } from './roman-orbit';
import { latch } from './roman-story';
import { Plume } from './encounter-models';
import { LENGTH } from '../roman/model';
import type { RomanSim, PartId } from '../game/roman';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const MID = LENGTH / 2;
const OBLIQUITY = (23.4393 * Math.PI) / 180;
const POLE = V(0, Math.cos(OBLIQUITY), Math.sin(OBLIQUITY));
const NONE: ReadonlySet<string> = new Set();
const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (x: number) => { const k = clamp(x); return k * k * k * (k * (k * 6 - 15) + 10); };
/** Flying from one place to watch from to the next, seconds; out to the whole journey, or in from it, a little longer. */
const FLIGHT = 1.7, VOYAGE = 2.6;
/** The camera's slow drift round a shot, radians a second. */
const DRIFT = 0.012;
const SNOW = 260;

/** The places to watch from. */
export type RomanShot = 'free' | 'array' | 'antenna' | 'visor' | 'turn' | 'burn' | 'cruise' | 'arrive' | 'storm' | 'dish' | 'settle' | 'aim' | 'light' | 'home' | 'l2' | 'lost';
export const ROMAN_SHOTS: RomanShot[] = ['free', 'array', 'antenna', 'visor', 'turn', 'burn', 'cruise', 'arrive', 'storm', 'dish', 'settle', 'aim', 'light', 'home', 'l2', 'lost'];
interface Pose { target: THREE.Vector3; dist: number; dir: THREE.Vector3 }
/** Close shots, in Roman's own upright frame and metres: where to look, from how far, from which side. */
const CLOSE: Partial<Record<RomanShot, { at: THREE.Vector3; dist: number; dir: THREE.Vector3 }>> = {
  array: { at: V(0, 5.6, 0), dist: 16, dir: V(0.5, 0.26, 0.86) },
  antenna: { at: V(0, 3.4, 1.4), dist: 12, dir: V(0.86, 0.3, 0.55) },
  visor: { at: V(0, 8.8, 0), dist: 13, dir: V(0.82, 0.3, 0.5) },
  turn: { at: V(0, MID, 0), dist: 20, dir: V(0.9, 0.16, 0.44) },
  burn: { at: V(0, 4.6, 0), dist: 18, dir: V(0.92, -0.12, 0.42) },
  arrive: { at: V(0, 6.2, 0), dist: 18, dir: V(0.75, 0.29, 0.6) },
  storm: { at: V(0, 6.2, 0), dist: 21, dir: V(0.5, 0.2, 0.84) },
  settle: { at: V(0, 4.4, 0), dist: 20, dir: V(0.88, 0.1, 0.52) },
  aim: { at: V(0, MID, 0), dist: 21, dir: V(0.94, 0.12, 0.3) },
};

export interface MissionFrame {
  dt: number;
  /** The app's clock, Unix seconds. */
  t: number;
  camera: THREE.PerspectiveCamera;
  /** Where the camera now looks. */
  target: THREE.Vector3;
  /** The globe is up and nothing else has the screen. */
  allowed: boolean;
  /** The tracker's Roman lock is on. */
  locked: boolean;
  /** Seconds the clock is jumping across, 0 when it is not. */
  crossing: number;
  /** Counts up to bring Roman back in shot. */
  focus: number;
  /** Share of the screen's height nothing covers. */
  free: number;
}

export class RomanMissionLayer {
  /** The camera is in close: the tracker's lines and labels stand aside. */
  near = false;
  /** Development: hold this shot. */
  pinned: RomanShot | null = null;
  shot: RomanShot | null = null;

  private held = false;
  private fly = 1;
  private dur = FLIGHT;
  private from: Pose = { target: V(0, 0, 0), dist: 12, dir: V(0, 0, 1) };
  private drift = 0;
  private focus = -1;
  private plume: Plume | null = null;
  private snow: THREE.Points | null = null;
  private clock = 0;
  // Eased on the wall clock, so nothing snaps when the flight moves on.
  private cut = 0;
  private light = 0;
  private pitch = 0;
  private dish = 1;
  private beam = 0;
  private thrust = 0;
  private readonly reduced = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  private q = new THREE.Quaternion();

  constructor(private deep: DeepSpaceLayer, dom: HTMLElement) {
    const touch = () => { this.held = false; };
    for (const e of ['pointerdown', 'wheel', 'touchstart']) dom.addEventListener(e, touch, { passive: true });
  }

  /** What to watch now; null keeps the camera where it is. */
  private want(sim: RomanSim | null, crossing: number): RomanShot | null {
    if (this.pinned) return this.pinned;
    if (!sim) return 'free';
    if (sim.outcome) return sim.outcome === 'won' ? 'l2' : sim.outcome === 'lost-l2' ? 'lost' : 'storm';
    if (sim.deploy?.moving) return sim.deploy.id;
    if (sim.burn) return sim.burn.turn > 0 ? 'turn' : 'burn';
    if (sim.insertion?.on) return 'settle';
    if (sim.safe) return sim.safe.job?.id === 'antenna' || sim.safe.dish ? 'dish' : 'storm';
    if (sim.shooting) return sim.expose < 1 ? 'light' : 'home';
    if (sim.field) return 'aim';
    // A jump of half a day or more is a voyage: see the whole of it.
    if (crossing > 43200) return 'cruise';
    if (this.shot === 'cruise' && !crossing) return 'arrive';
    return this.shot ?? 'free';
  }

  /** The base attitude: shield to the Sun, telescope upright, whatever Roman itself is doing. */
  private local(at: THREE.Vector3, dist: number, dir: THREE.Vector3, roman: THREE.Vector3, fit: number): Pose {
    this.q.copy(this.deep.orbit.holder.quaternion);
    return {
      target: V(at.x, at.y - MID, at.z).applyQuaternion(this.q).multiplyScalar(MODEL_SCALE).add(roman),
      dist: dist * fit * MODEL_SCALE, dir: dir.clone().normalize().applyQuaternion(this.q),
    };
  }

  private pose(shot: RomanShot, f: MissionFrame): Pose {
    const R = this.deep.romanDrawAt(f.t * 1000) ?? this.deep.roman!.draw;
    const out = R.clone().normalize(), aspect = f.camera.aspect || 1.6;
    // A sheet over the lower half leaves less of the screen to fit it in; a narrow one, less width.
    const fit = clamp(1 / f.free, 1, 1.9) * (aspect < 0.75 && f.free > 0.8 ? 1.25 : 1);
    if (shot === 'cruise' || shot === 'lost') {
      const across = V(0, 0, 0).crossVectors(POLE, out).normalize();
      const dist = Math.max(16, R.length() * 1.6) * Math.max(1, 1.35 / aspect) * Math.min(fit, 1.4);
      return { target: R.clone().multiplyScalar(shot === 'lost' ? 0.72 : 0.5), dist, dir: across.multiplyScalar(0.5).addScaledVector(POLE, 0.86).normalize() };
    }
    if (shot === 'free') {
      // From just beyond it, looking home: Roman in front, the Earth filling the sky behind.
      const sun = this.deep.sunDirAt(R), side = V(0, 0, 0).crossVectors(out, POLE).normalize();
      const dir = out.multiplyScalar(0.8).addScaledVector(sun, 0.45).addScaledVector(side, 0.35).normalize();
      return { target: R.clone(), dist: 20 * fit * MODEL_SCALE, dir };
    }
    if (shot === 'light') {
      const fp = this.deep.orbit.centres.get('focal-plane') ?? V(-1.38, 3.39, -0.83);
      // In through the side after the light, down to the detectors.
      const k = smooth(clamp((this.light - 0.55) / 0.45));
      const a = this.local(V(0, 6.2, 0), 14, V(0.95, 0.2, -0.24), R, fit), b = this.local(fp, 2.6, V(0.4, 0.9, -0.14), R, Math.min(fit, 1.4));
      return { target: a.target.lerp(b.target, k), dist: Math.exp(Math.log(a.dist) + (Math.log(b.dist) - Math.log(a.dist)) * k), dir: a.dir.lerp(b.dir, k).normalize() };
    }
    if (shot === 'home' || shot === 'dish' || shot === 'l2') {
      // Behind and beside the dish, along its line to Earth.
      const inv = this.q.copy(this.deep.orbit.holder.quaternion).invert();
      const e = out.negate().applyQuaternion(inv), side = V(0, 0, 0).crossVectors(e, V(0, 1, 0)).normalize();
      const dir = e.multiplyScalar(-0.55).addScaledVector(side, 0.78).add(V(0, 0.28, 0));
      return this.local(V(0, shot === 'l2' ? 5.4 : 3.6, 1.2), shot === 'l2' ? 32 : 23, dir, R, fit);
    }
    const c = CLOSE[shot]!;
    return this.local(c.at, c.dist, c.dir, R, fit);
  }

  /**
   * Call every frame while the mission is on. Returns where the camera should
   * be, or null when it is the player's; `take` says to put the Roman lock on.
   */
  steer(sim: RomanSim | null, f: MissionFrame): (Pose & { take: boolean }) | null {
    if (!this.deep.roman) return null;
    // Hidden behind something: whatever is on when it is back gets a fresh flight in.
    if (!f.allowed) { this.near = false; this.shot = this.shot === 'cruise' ? 'arrive' : this.shot; this.focus = -1; this.held = false; return null; }
    const want = this.want(sim, f.crossing);
    const again = f.focus !== this.focus;
    let take = false;
    if (want && (want !== this.shot || again)) {
      const voyage = want === 'cruise' || this.shot === 'cruise' || (!f.locked && this.shot !== null);
      this.shot = want;
      this.focus = f.focus;
      const d = V(0, 0, 0).subVectors(f.camera.position, f.target);
      this.from = { target: f.target.clone(), dist: Math.max(1e-3, d.length()), dir: d.normalize() };
      this.fly = this.reduced ? 1 : 0;
      this.dur = voyage || this.from.dist > 6 ? VOYAGE : FLIGHT;
      this.drift = 0;
      this.held = true;
      take = true;
    } else if (this.held && !f.locked) this.held = false;
    if (!this.held || !this.shot) return null;

    const to = this.pose(this.shot, f);
    if (!this.reduced) this.drift += f.dt * DRIFT;
    to.dir.applyAxisAngle(V(0, 1, 0), this.drift);
    if (this.fly < 1) {
      this.fly = Math.min(1, this.fly + f.dt / this.dur);
      const u = smooth(this.fly), a = this.from;
      // In log distance, and where that changes a lot the look point moves in step with it (as the story's dives do).
      const dist = Math.exp(Math.log(a.dist) + (Math.log(to.dist) - Math.log(a.dist)) * u);
      const big = Math.abs(a.dist - to.dist) > 0.5 * Math.max(a.dist, to.dist);
      to.target.lerpVectors(a.target, to.target, big ? clamp((a.dist - dist) / (a.dist - to.dist)) : u);
      to.dir.lerpVectors(a.dir, to.dir, u);
      if (to.dir.lengthSq() < 1e-4) to.dir.set(0, 1, 0.01);
      to.dir.normalize();
      to.dist = dist;
    }
    return { ...to, take };
  }

  /** What deep space and Roman show this frame. */
  view(sim: RomanSim | null, f: MissionFrame): DeepView {
    const dt = Math.min(f.dt, 0.1);
    this.clock += dt;
    const at = this.deep.romanDrawAt(f.t * 1000);
    const range = at ? f.camera.position.distanceTo(at) : Infinity;
    this.near = f.allowed && range < 2.2;
    const ease = (v: number, to: number, rate: number) => (this.reduced ? to : v + (to - v) * (1 - Math.exp(-rate * dt)));

    const p = sim?.parts ?? { array: 0, antenna: 0, visor: 0 };
    const safe = sim?.safe ?? null, won = sim?.outcome === 'won';
    const taking = !!sim?.shooting && sim.expose < 1 && !won;
    // The light falls in over the first half of the exposure, then the frames build where it lands.
    this.cut = ease(this.cut, taking ? 1 : 0, 3);
    this.light = taking ? ease(this.light, Math.min(1, sim!.expose / 0.45), 6) : ease(this.light, 0, 5);
    const lost = !!safe && !safe.trackers;
    this.dish = ease(this.dish, safe && !safe.dish && !(safe.job?.id === 'antenna' && safe.job.left / safe.job.total < 0.6) ? 0 : 1, 1.6);
    this.pitch = ease(this.pitch, this.tilt(sim, lost), sim?.field ? 3 : 1.5);
    this.thrust = ease(this.thrust, sim?.insertion?.on || (sim?.burn && sim.burn.turn <= 0) ? 1 : 0, 7);
    const link = !!this.deep.roman?.contact && p.antenna >= 1 && !(safe && !safe.dish);
    // Loud when something is coming down it, a thread otherwise.
    this.beam = ease(this.beam, !link ? 0 : won || (sim?.shooting && sim.expose >= 1) || (safe?.dish ?? false) ? 1 : 0.35, 3);

    const model: OrbitState = {
      work: 1,
      ...REST,
      deploy: { liss: latch(p.array), sass: latch(p.array * 0.92), hga: latch(p.antenna), dac: latch(p.visor) },
      cut: smooth(this.cut), light: this.light, photons: taking ? smooth((this.light - 0.9) * 10) : 0,
      frames: taking ? 240 * clamp((sim!.expose - 0.45) / 0.45) : 0, readout: taking ? clamp((sim!.expose - 0.9) / 0.1) : 0,
      field: { kind: 'deep', seed: 11 },
      sun: this.shot === 'array' && p.array > 0.9 ? 0.8 : this.shot === 'turn' || (this.shot === 'burn' && p.visor < 1) || (this.shot === 'aim' && this.pitch < -0.3) ? 1 : 0,
      beam: this.near ? this.beam : 0,
      pitch: this.pitch, dish: this.dish, labels: this.labels(sim),
    };
    this.effects(safe ? sim!.radiation / 100 : 0);
    const far = range > 6;
    return {
      ...TRACKER_VIEW, tracks: far ? 1 : clamp((range - 0.8) / 5), beam: link ? Math.max(this.beam, far ? 1 : 0) : 0,
      labels: far ? TRACKER_VIEW.labels : NONE, model, modelTags: true,
    };
  }

  /** How far its aperture is tilted from the Sun's safe side, radians. */
  private tilt(sim: RomanSim | null, lost: boolean): number {
    if (!sim || sim.outcome) return 0;
    if (lost) return this.reduced ? 0.12 : 0.2 * Math.sin(this.clock * 0.9) + 0.08 * Math.sin(this.clock * 2.3);
    if (sim.burn) return sim.burn.split ? 0.35 : -0.85;
    if (sim.insertion?.on) return 0.3;
    // A field: where it really is from the Sun, reached as the turn goes on.
    if (sim.field) return ((sim.sunAngle(sim.field) * Math.PI) / 180 - UPRIGHT_SUN) * smooth(sim.slew);
    return 0;
  }

  /** The part that is moving, by name. */
  private labels(sim: RomanSim | null): OrbitLabel[] {
    const id: PartId | null = sim?.deploy?.moving ? sim.deploy.id : null;
    if (id) {
      const c = this.deep.orbit.centres;
      const [text, at] = id === 'array' ? ['Solar array sun shield', c.get('SOLAR_ARRAY_SUN_SHIELD')] : id === 'antenna' ? ['High-gain antenna', c.get('dish')] : ['Aperture cover', c.get('TEL.DeployableApertureCover')];
      return at ? [{ id: 'mission', text: text as string, at: at as THREE.Vector3, strong: true }] : [];
    }
    if (sim?.safe?.job?.id === 'antenna' || sim?.safe?.dish) { const d = this.deep.orbit.centres.get('dish'); if (d) return [{ id: 'mission', text: sim.safe.dish ? 'Dish, on Earth' : 'Dish, turning to Earth', at: d, strong: true }]; }
    return [];
  }

  /** The engine's plume at its base, and the storm's flecks round it. */
  private effects(storm: number) {
    const body = this.deep.orbit.body;
    if (this.thrust > 0.01 && !this.plume) {
      this.plume = new Plume(0.24, 5.2, [1, 0.96, 0.9], [0.42, 0.6, 1]);
      this.plume.root.position.set(0, -0.15, 0);
      this.plume.root.rotation.x = -Math.PI / 2;
      body.add(this.plume.root);
    }
    this.plume?.set(this.thrust, this.clock);
    if (storm > 0.02 && !this.snow) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SNOW * 3), 3));
      this.snow = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, map: dotTexture(), size: 3.4 * Math.min(devicePixelRatio || 1, 2), sizeAttenuation: false, transparent: true, opacity: 0.7, depthWrite: false, blending: THREE.AdditiveBlending }));
      this.snow.frustumCulled = false;
      body.add(this.snow);
      this.scatter(1);
    }
    if (this.snow) {
      this.snow.visible = storm > 0.02;
      if (this.snow.visible) { this.snow.geometry.setDrawRange(0, Math.ceil(SNOW * storm)); this.scatter(this.reduced ? 0.01 : 0.16); }
    }
  }
  /** Each fleck is one particle, gone as soon as it is seen. */
  private scatter(share: number) {
    const a = this.snow!.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < SNOW; i++) if (Math.random() < share) a.setXYZ(i, (Math.random() - 0.5) * 22, MID + (Math.random() - 0.5) * 20, (Math.random() - 0.5) * 22);
    a.needsUpdate = true;
  }

  /** The story has Roman: no plume and no flecks in it. The next `view` brings back what is still going on. */
  hush() {
    this.thrust = 0;
    if (this.plume) this.plume.root.visible = false;
    if (this.snow) this.snow.visible = false;
  }

  /** The mission is over: nothing of it stays on Roman. */
  stop() {
    this.near = this.held = false;
    this.shot = this.pinned = null;
    this.focus = -1;
    this.cut = this.light = this.pitch = this.beam = 0;
    this.dish = 1;
    this.hush();
  }
}
