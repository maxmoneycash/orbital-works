import './land.css';
import * as THREE from 'three';
import type { MoonAsset } from '../data/types';
import type { CameraDriver } from '../scene/camera';
import type { Touchdown } from '../scene/landing';
import type { World } from '../scene/world';
import { loadSetting, saveSetting } from '../storage';
import { el } from '../ui/dom';
import { prefersReducedMotion } from '../ui/viewport';
import { AHEAD, descent, Lander, lerp, smooth, STEP, type End } from './flight';
import { Hands } from './hands';
import { Rings, Wreck } from './scenery';

export type LandWorld = Pick<World, 'assets' | 'renderer' | 'rig' | 'scene' | 'snapshot' | 'terrain' | 'wake'>;

export interface LandOptions {
  mount: HTMLElement;
  /** `landed`: she stands on her pad, and that is where the visitor wants to be. `look`: to look round the base from there. */
  onChange(active: boolean, landed: boolean, look?: boolean): void;
}

const SAY: Record<End, string> = {
  landed: 'Landed',
  fast: 'Too fast',
  tipped: 'Tipped over',
  missed: 'Missed the pad',
  dry: 'Out of fuel',
  away: 'Drifted away',
};
/** From her base to the middle of her weight, and to the middle of what is seen. */
const MIDDLE = 21;
const UP = new THREE.Vector3(0, 1, 0);

const svg = (d: string) =>
  `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const CLOSE = svg('<path d="M4 4l8 8M12 4l-8 8"/>');
const AGAIN = svg('<path d="M12.900 8.900A5 5 0 1 1 12.200 5.200M12.600 2.600v3h-3"/>');
const NEXT = svg('<path d="M3 8h10M9 4l4 4-4 4"/>');
const SEND = svg('<path d="M8 9.800V2.200M5.200 4.800L8 2l2.800 2.800M3.200 8.200v5.600h9.600V8.200"/>');
const CAMERA = svg('<path d="M2.200 5h2.500l1.100-1.700h4.400L11.300 5h2.500v7.700H2.200z"/><circle cx="8" cy="8.600" r="2.300"/>');

const markup = `
  <div class="land-hands"></div>
  <div class="land-read"><b></b><span></span><div class="land-tank"><i></i></div></div>
  <p class="land-name"></p><p class="land-tell" role="status"></p>
  <div class="land-cross" hidden></div><div class="land-stick" hidden><i></i></div>
  <button class="land-burn" type="button" aria-label="Burn"></button>
  <div class="land-end" role="status" hidden>
    <div><h2></h2><p></p></div>
    <div class="land-act">
      <button class="land-bit" type="button" data-land="send" aria-label="Send it to someone">${SEND}</button>
      <button class="land-bit" type="button" data-land="picture" aria-label="Save a picture">${CAMERA}</button>
      <button class="land-glass" type="button" data-land="look">Explore</button>
      <button class="land-go" type="button" data-land="next"></button>
    </div>
  </div>
  <div class="land-dark"></div>
  <button class="land-bit land-x" type="button" data-land="leave" aria-label="Back to the map">${CLOSE}</button>
  <p class="land-kept" role="status" hidden></p>`;

/** What is kept in this browser: how many, and the best of them. The app at / reads it for the career. */
interface Kept {
  landed: number;
  off: number;
  fast: number;
}

function landings(): Kept {
  const { landed, off, fast } = loadSetting<Kept>('land', { landed: 0, off: Infinity, fast: Infinity });
  return {
    landed: Number.isSafeInteger(landed) && landed > 0 ? landed : 0,
    off: Number.isFinite(off) && off >= 0 ? off : Infinity,
    fast: Number.isFinite(fast) && fast >= 0 ? fast : Infinity,
  };
}

/**
 * Flies Starship down to her own pad at the base, by hand. The flight is flight.ts; the ship, her exhaust and the
 * dust are the base's own (scene/landing.ts). Call `update` once per frame before the camera rig's own update.
 */
export class LandMode {
  private readonly root: HTMLElement;
  private readonly hands: Hands;
  private readonly rings = new Rings(5);
  private readonly wreck: Wreck;
  private readonly group = new THREE.Group();
  private readonly pad = new THREE.Vector3();
  private readonly toLocal = new THREE.Quaternion();
  private stage: 'off' | 'wait' | 'fly' | 'end' = 'off';
  private craft: { touchdown: Touchdown; root: THREE.Group } | null = null;
  private g: Lander | null = null;
  private n = 1;
  private acc = 0;
  /** Seconds in this stage, and since each ring was flown through. */
  private since = 0;
  private time = 0;
  private passed: number[] = [];
  private lit = false;
  private burst = false;
  private gone = false;
  private events?: AbortController;
  private timers: number[] = [];
  private kept = landings();
  private readonly calm = prefersReducedMotion();
  // Reused every frame.
  private readonly middle = new THREE.Vector3();
  private readonly at = new THREE.Vector3();
  private readonly axis = new THREE.Vector3();
  private readonly turn = new THREE.Quaternion();
  private readonly tmp = new THREE.Vector3();
  private readonly eye = { p: new THREE.Vector3(), t: new THREE.Vector3(), fov: 50, cut: true };

  private readonly driver: CameraDriver = {
    update: (dt, camera) => this.look(dt, camera),
    pivot: (out) => out.copy(this.middle),
  };

  constructor(
    private readonly world: LandWorld,
    private readonly asset: MoonAsset,
    private readonly options: LandOptions,
  ) {
    const { x, z } = asset.position;
    this.pad.set(x, world.terrain.heightAt(x, z), z);
    this.toLocal.setFromAxisAngle(UP, -THREE.MathUtils.degToRad(asset.rotationDeg));
    this.wreck = new Wreck(world.assets.environment);
    this.group.position.copy(this.pad);
    this.group.add(this.rings.object, this.wreck.object);
    this.group.visible = false;
    world.scene.add(this.group);

    this.root = el('div', 'land', markup);
    this.root.hidden = true;
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-label', 'Land Starship');
    options.mount.append(this.root);
    if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__land = this;
    this.hands = new Hands(this.$('.land-hands'), this.$('.land-burn'), this.$('.land-cross'), this.canFly);
    this.$('.land-burn').hidden = !this.hands.touch;
    this.root.addEventListener('click', (e) => {
      const act = (e.target as HTMLElement).closest<HTMLElement>('[data-land]')?.dataset.land;
      if (act === 'leave') this.exit();
      else if (act === 'look') this.exit(true);
      else if (act === 'next') this.next();
      else if (act === 'send') void this.send();
      else if (act === 'picture') void this.picture();
    });
  }

  private $<T extends HTMLElement = HTMLElement>(selector: string): T {
    return this.root.querySelector<T>(selector)!;
  }

  get active() {
    return this.stage !== 'off';
  }

  /** Takes her up again, from the first descent. False if she does not stand at the base. */
  enter(): boolean {
    if (this.active) return true;
    this.craft = this.world.assets.pilot(this.asset.id, true);
    if (!this.craft) return false;
    this.stage = 'wait';
    this.options.onChange(true, false);
    this.root.hidden = false;
    document.body.classList.add('driving');
    this.events = new AbortController();
    const { signal } = this.events;
    window.addEventListener('keydown', this.onKey, { capture: true, signal });
    window.addEventListener('keyup', this.onKey, { capture: true, signal });
    window.addEventListener('blur', this.pause, { signal });
    window.addEventListener('pagehide', this.pause, { signal });
    window.addEventListener('resize', () => this.hands.releasePointers(), { signal });
    document.addEventListener('visibilitychange', () => document.hidden && this.pause(), { signal });
    this.n = 1;
    this.begin();
    return true;
  }

  /** Back to the map, at the ship. */
  exit(look = false) {
    if (!this.active) return;
    const landed = this.g?.end === 'landed';
    this.stage = 'off';
    this.clearTimers();
    this.events?.abort();
    this.release();
    this.group.visible = false;
    this.wreck.clear();
    this.world.assets.pilot(this.asset.id, false);
    this.craft = this.g = null;
    this.root.hidden = true;
    document.body.classList.remove('driving');
    this.world.rig.setDriver(null);
    this.options.onChange(false, landed, look);
  }

  // ---------------------------------------------------------------------------
  // One descent after another

  private after(ms: number, then: () => void) {
    this.timers.push(window.setTimeout(then, ms));
  }

  private clearTimers() {
    for (const t of this.timers) window.clearTimeout(t);
    this.timers.length = 0;
  }

  private begin() {
    // A keyboard retry can beat the previous result's delayed reveal.
    this.clearTimers();
    this.stage = 'wait';
    this.root.dataset.stage = 'wait';
    this.$('.land-dark').classList.add('on');
    this.$('.land-end').hidden = true;
    this.$('.land-kept').hidden = true;
    this.say('.land-tell', '');
    if (document.hidden) this.pause();
    this.after(this.g ? 320 : 60, () => {
      const d = descent(this.n);
      const { terrain } = this.world;
      this.g = new Lander(d, (x, z) => terrain.heightAt(this.pad.x + x, this.pad.z + z) - this.pad.y);
      this.acc = this.since = 0;
      this.passed = [];
      this.lit = this.burst = this.gone = false;
      this.eye.cut = true;
      this.wreck.clear();
      this.rings.hide();
      this.craft!.touchdown.settle();
      this.group.visible = true;
      this.world.rig.setDriver(this.driver);
      this.stage = 'fly';
      this.root.dataset.stage = 'fly';
      this.$('.land-read').hidden = false;
      if (!this.hands.paused) this.say('.land-name', d.twist || (this.n === 1 ? '' : `Descent ${this.n}`));
      this.after(2100, () => this.say('.land-name', ''));
      this.after(120, () => this.$('.land-dark').classList.remove('on'));
    });
  }

  private next() {
    if (this.stage !== 'end' || (this.since < 0.7 && this.$('.land-end').hidden)) return;
    if (this.g?.end === 'landed') this.n += 1;
    this.begin();
  }

  private finish(g: Lander) {
    const how = g.end!;
    this.stage = 'end';
    this.root.dataset.stage = 'end';
    this.release();
    this.since = 0;
    this.say('.land-name', '');
    this.say('.land-tell', '');
    this.$('.land-read').hidden = true;
    if (this.hands.touch) navigator.vibrate?.(how === 'landed' ? 40 : 160);
    if (how === 'landed') {
      const other = landings();
      this.kept = {
        landed: Math.max(this.kept.landed, other.landed) + 1,
        off: Math.min(this.kept.off, other.off, g.off),
        fast: Math.min(this.kept.fast, other.fast, g.fast),
      };
      saveSetting('land', this.kept);
    }
    this.after(how === 'landed' ? 2300 : how === 'tipped' ? 4200 : 2200, () => {
      const end = this.$('.land-end');
      this.$('.land-end h2').textContent = SAY[how];
      this.$('.land-end p').textContent = this.result(g);
      this.$('[data-land="send"]').hidden = how !== 'landed';
      this.$('[data-land="next"]').innerHTML = how === 'landed' ? `Next${NEXT}` : `${AGAIN}Again`;
      end.hidden = false;
      this.$('[data-land="next"]').focus({ preventScroll: true });
    });
  }

  private result(g: Lander) {
    const speed = `${g.fast.toFixed(1)} m/s`;
    return g.end === 'landed' ? `${g.off < 0.5 ? 'Dead centre' : `${g.off.toFixed(1)} m off`}, ${speed}` : speed;
  }

  // ---------------------------------------------------------------------------
  // Every frame

  update(dt: number) {
    const { g, craft } = this;
    if (!g || !craft || this.stage === 'off' || this.stage === 'wait' || document.hidden) return;
    const hand = this.stage === 'fly' ? this.hands.read(dt) : null;
    if (this.hands.paused) {
      // An interruption during the opening fade still needs its first pose.
      if (!this.eye.cut) return;
      dt = 0;
    }
    this.time += dt;
    this.since += dt;
    if (hand) {
      this.acc += Math.min(dt, 0.1);
      while (this.acc >= STEP && !g.end) {
        g.step(hand);
        this.acc -= STEP;
      }
      this.lit ||= hand.burn;
      this.$('.land-burn').classList.toggle('on', hand.burn);
      this.paint(g);
      if (g.end) this.finish(g);
    }
    this.place(g, craft.touchdown, dt);
    for (const [i, r] of g.rings.entries()) if (r.got !== null) this.passed[i] = (this.passed[i] ?? 0) + dt;
    if (g.d.rings && !g.end) this.rings.show(g.rings, this.passed, this.world.rig.camera.position);
    else this.rings.hide();
    this.wreck.update(dt, this.floor);
  }

  private readonly floor = (x: number, z: number) => this.world.terrain.heightAt(this.pad.x + x, this.pad.z + z, 0.5) - this.pad.y;

  /** Puts the ship where the flight has her, and has her come to grief when it has. */
  private place(g: Lander, touchdown: Touchdown, dt: number) {
    const { axis, at, turn } = this;
    const over = g.end !== null;
    axis.set(Math.sin(g.lx), Math.cos(Math.hypot(g.lx, g.lz)), Math.sin(g.lz)).normalize();
    let y = g.y;
    if (g.end === 'landed') {
      // The legs give, and she stands up straight.
      const t = this.since;
      y = g.y - 0.09 * t * 9 * Math.exp(1 - t * 5) * Math.min(1, g.fast / 3);
      axis.lerp(UP, 1 - Math.exp(-t * 2.4)).normalize();
    } else if (g.end === 'tipped' && !this.burst) {
      // One sixth of the weight: she takes her time.
      const a = Math.min(1.5, 0.16 * Math.cosh(this.since * 0.95) - 0.02);
      const way = this.tmp.set(g.vx, 0, g.vz).normalize();
      axis.set(way.x * Math.sin(a), Math.cos(a), way.z * Math.sin(a)).normalize();
      if (a >= 1.38) this.blow(g, axis);
    } else if (over && g.end !== 'away' && !this.burst) this.blow(g, axis);
    // She leans about the middle of her weight, or about her feet once they are on the ground.
    const lift = over ? 0 : MIDDLE * smooth(0, 14, g.y);
    at.set(g.x, y, g.z).addScaledVector(UP, lift).addScaledVector(axis, -lift);
    this.middle.copy(this.pad).add(at).addScaledVector(axis, MIDDLE);
    const ground = this.floor(at.x, at.z);
    turn.setFromUnitVectors(UP, axis);
    // From the map's frame to the ship's, which is turned on its pad.
    turn.premultiply(this.toLocal).multiply(this.turnBack.copy(this.toLocal).invert());
    const power = over ? 0 : THREE.MathUtils.clamp(g.push / 4.6, 0, 1);
    touchdown.body.visible = !this.gone;
    touchdown.fly(at.applyQuaternion(this.toLocal), turn, power, this.time, dt, ground, this.burst && this.since < this.blownAt + 0.25 ? 2.4 : 0);
  }
  private readonly turnBack = new THREE.Quaternion();
  private blownAt = 0;

  private blow(g: Lander, axis: THREE.Vector3) {
    this.burst = this.gone = true;
    this.blownAt = this.since;
    this.wreck.burst(this.tmp.set(g.x, Math.max(g.y, 0) + 3, g.z).addScaledVector(axis, MIDDLE - 3), axis, new THREE.Vector3(g.vx, 0, g.vz));
  }

  /** From behind her, looking along the way in: the pad below, the base beyond it, and the Earth over the hills. */
  private look(dt: number, camera: THREE.PerspectiveCamera) {
    const { g, eye, middle, tmp } = this;
    if (!g || document.hidden || (this.hands.paused && !eye.cut)) return;
    const tall = innerHeight > innerWidth;
    const h = Math.max(0, g.y);
    const done = g.end === 'landed';
    // A tall screen sees less to the sides, and the Earth is to be on it.
    const turn = (tall ? 0.03 : -0.13) - (done && !tall ? 0.24 * smooth(0, 16, this.since) : 0);
    const fx = AHEAD[0] * Math.cos(turn) - AHEAD[1] * Math.sin(turn);
    const fz = AHEAD[0] * Math.sin(turn) + AHEAD[1] * Math.cos(turn);
    const E = lerp(0.075, 0.5, smooth(16, 460, h));
    const R = lerp(tall ? 150 : 112, tall ? 236 : 186, smooth(8, 380, h)) * (done ? lerp(1, 0.86, smooth(0, 9, this.since)) : 1);
    const p = new THREE.Vector3(middle.x - fx * R * Math.cos(E), middle.y + R * Math.sin(E), middle.z - fz * R * Math.cos(E));
    p.y = Math.max(p.y, this.world.terrain.heightAt(p.x, p.z, 1) + 7);
    // Between her and where she is going.
    const m = lerp(tall ? 0.04 : 0.07, 0.42, smooth(40, 400, h));
    const toShip = tmp.copy(middle).sub(p).normalize();
    const t = toShip.lerp(new THREE.Vector3(this.pad.x, this.pad.y + 12, this.pad.z).sub(p).normalize(), m).multiplyScalar(R).add(p);
    const fov = tall ? 60 : 47;
    if (g.end && !done && !eye.cut) {
      // Lost: the camera stays where it was and lets the pieces come.
      p.copy(eye.p);
      t.copy(eye.t);
    }
    const k = eye.cut ? 1 : 1 - Math.exp(-dt * (g.end ? 1.6 : 9));
    if (dt > 0 || eye.cut) {
      eye.p.lerp(p, k);
      eye.t.lerp(t, k);
      eye.fov = lerp(eye.fov, fov, eye.cut ? 1 : 1 - Math.exp(-dt * 4));
      eye.cut = false;
    }
    camera.position.copy(eye.p);
    const shake = this.calm || g.end ? 0 : 0.05 * (g.push / 4.6);
    camera.position.x += shake * Math.sin(this.time * 47);
    camera.position.y += shake * Math.sin(this.time * 53 + 1);
    camera.up.copy(UP);
    camera.lookAt(eye.t);
    if (camera.fov !== eye.fov) {
      camera.fov = eye.fov;
      camera.updateProjectionMatrix();
    }
  }

  private put(selector: string, text: string) {
    const e = this.$(selector);
    if (e.textContent !== text) e.textContent = text;
  }

  private say(selector: string, text: string, now = false) {
    const e = this.$(selector);
    if (text) this.put(selector, text);
    const hidden = text ? 'false' : 'true';
    if (e.ariaHidden !== hidden) e.ariaHidden = hidden;
    e.classList.toggle('on', text !== '');
    e.classList.toggle('now', now);
  }

  private paint(g: Lander) {
    this.put('.land-read b', Math.max(0, Math.round(g.y)).toLocaleString('en-US'));
    this.put('.land-read span', `${Math.max(0, g.down).toFixed(g.y < 60 ? 1 : 0)} m/s`);
    this.$('.land-read span').classList.toggle('late', g.down > g.like(g.y) * 1.28 + 1.2);
    this.$('.land-tank i').style.transform = `scaleX(${(g.fuel / g.d.fuel).toFixed(3)})`;
    const { stick } = this.hands;
    const knob = this.$('.land-stick');
    knob.hidden = !stick;
    if (stick) {
      const reach = (d: number) => THREE.MathUtils.clamp(d * 0.5, -30, 30);
      knob.style.translate = `${stick.x}px ${stick.y}px`;
      (knob.firstElementChild as HTMLElement).style.transform = `translate(${reach(stick.dx)}px, ${reach(stick.dy)}px)`;
    }
    // Only until it has been done once.
    const teach = this.n === 1 && this.kept.landed === 0;
    if (this.hands.paused) return;
    if (teach && !this.lit && this.since > 0.8) this.say('.land-tell', 'Hold to burn', true);
    else if (teach && this.since > 0.8 && this.since < 9 && this.lit) this.say('.land-tell', this.$('.land-burn').hidden ? 'Mouse to steer' : 'Drag to steer');
    else this.say('.land-tell', '');
  }

  // ---------------------------------------------------------------------------

  private readonly canFly = () => !document.hidden && (this.stage === 'wait' || this.stage === 'fly');

  private release(paused = false) {
    this.hands.letGo(paused);
    this.$('.land-stick').hidden = true;
    this.$('.land-burn').classList.remove('on');
  }

  private readonly pause = () => {
    if (this.stage !== 'wait' && this.stage !== 'fly') return;
    this.release(true);
    this.say('.land-name', '');
    this.say('.land-tell', 'Hold to resume', true);
  };

  private readonly onKey = (e: KeyboardEvent) => {
    // Focus and modifiers may have changed since the press.
    if (e.type === 'keyup') {
      this.hands.key(e);
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const button = e.target instanceof HTMLButtonElement;
    // Nothing of the map listens while she is flown.
    e.stopImmediatePropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      this.exit();
      return;
    }
    if (this.stage === 'end') {
      if ((e.code === 'Space' || e.key === 'Enter') && (!button || e.repeat)) {
        e.preventDefault();
        if (!e.repeat) this.next();
      }
      return;
    }
    if (button && e.code === 'Space' && e.target !== this.$('.land-burn')) return;
    if (this.canFly() && this.hands.key(e)) e.preventDefault();
  };

  private notice(text: string) {
    const e = this.$('.land-kept');
    e.textContent = text;
    e.hidden = false;
    this.after(1900, () => (e.hidden = true));
  }

  private async send() {
    const { g } = this;
    if (!g) return;
    const url = `${location.origin}/moon?land`;
    const text = `I landed Starship at the Moon base, ${g.off < 0.5 ? 'dead centre' : `${g.off.toFixed(1)} m off the middle`} at ${g.fast.toFixed(1)} m/s. Your turn.`;
    try {
      if (this.hands.touch && navigator.share) await navigator.share({ title: 'Land on the Moon', text, url });
      else {
        await navigator.clipboard.writeText(`${text} ${url}`);
        this.notice('Copied');
      }
    } catch {
      /* they changed their mind */
    }
  }

  private async picture() {
    const { g } = this;
    if (!g?.end) return;
    try {
      const shot = await createImageBitmap(await this.world.snapshot(2_400_000));
      const c = document.createElement('canvas');
      const q = c.getContext('2d')!;
      const w = (c.width = shot.width);
      const h = (c.height = shot.height);
      const m = w * (h > w ? 0.055 : 0.032);
      q.drawImage(shot, 0, 0);
      const shade = q.createLinearGradient(0, h, 0, h * 0.55);
      shade.addColorStop(0, 'rgba(0,0,0,.66)');
      shade.addColorStop(1, 'rgba(0,0,0,0)');
      q.fillStyle = shade;
      q.fillRect(0, 0, w, h);
      q.fillStyle = '#fff';
      q.font = `400 ${m * 3}px 'Instrument Serif', Georgia, serif`;
      q.fillText(SAY[g.end], m, h - m * 2.4);
      q.font = `500 ${m * 0.62}px 'Geist', system-ui, sans-serif`;
      q.fillText(this.result(g), m, h - m * 1.35);
      q.fillStyle = 'rgba(255,255,255,.62)';
      q.font = `400 ${m * 0.42}px 'Geist', system-ui, sans-serif`;
      q.fillText('orbital-works.vercel.app/moon', m, h - m * 0.62);
      q.textAlign = 'right';
      q.fillText('Moon Base Explorer: PonyXCNB, MIT', w - m, h - m * 0.62);
      const blob = await new Promise<Blob | null>((done) => c.toBlob(done, 'image/jpeg', 0.92));
      if (!blob) return;
      const file = new File([blob], 'moon-landing-orbital-works.jpg', { type: 'image/jpeg' });
      if (this.hands.touch && navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file] });
      else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(file);
        a.download = file.name;
        a.click();
        window.setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        this.notice('Saved');
      }
    } catch {
      /* they changed their mind */
    }
  }

  /** For automation. */
  get flight() {
    return this.g;
  }
}
