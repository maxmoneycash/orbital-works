import * as THREE from 'three';
import { glowSprite } from '../scene/materials';
import type { World } from '../scene/world';
import { isTouch } from './viewport';

const SAMPLES = 48;
/** Opacity of the line, and while it still follows the mouse. */
const FIXED = 0.95;
const FOLLOWING = 0.6;
/** Clicks closer together (px) than this mean the same point. */
const SAME_SPOT = 5;

export interface MeasureCallbacks {
  onToggle(active: boolean): void;
  /** What to do next, or once both points are set the result; the other one is empty. */
  onText(prompt: string, result: string): void;
}

/**
 * Two-click distance measurement on the terrain, loaded on first use. While active it takes over clicks on the
 * canvas (assets are not selected), drapes a line over the surface and labels it with the straight-line distance
 * and the height difference. Between the clicks the line follows the mouse.
 */
export class MeasureTool {
  active = false;
  private group = new THREE.Group();
  private line: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  private ends: THREE.Sprite[];
  private label: HTMLElement;
  private a = new THREE.Vector3();
  private b = new THREE.Vector3();
  private mid = new THREE.Vector3();
  /** Points set so far. */
  private points = 0;

  constructor(
    private world: World,
    private cb: MeasureCallbacks,
  ) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SAMPLES * 3), 3));
    this.line = new THREE.Line(
      geo,
      new THREE.LineBasicMaterial({ color: 0x4fd1ff, transparent: true, opacity: FIXED, depthTest: false }),
    );
    this.line.frustumCulled = false;
    this.line.renderOrder = 6;
    this.ends = [glowSprite(0x4fd1ff, 1, 0.95, 2), glowSprite(0x4fd1ff, 1, 0.95, 2)];
    for (const e of this.ends) {
      e.material.depthTest = false;
      e.renderOrder = 6;
    }
    this.group.add(this.line, ...this.ends);
    this.group.visible = false;
    world.scene.add(this.group);
    // Now, rather than in the middle of the first line.
    void world.warmUp();

    this.label = document.createElement('div');
    this.label.className = 'measure-label';
    world.labels.add(
      'measure',
      this.label,
      (out) => (this.group.visible && this.line.visible ? out.copy(this.mid) : null),
      () => 300,
    );
  }

  toggle(on = !this.active) {
    if (on === this.active) return;
    this.active = on;
    this.points = 0;
    this.group.visible = false;
    this.world.groundClick = on ? (p) => this.click(p) : null;
    this.world.groundHover = on ? (p) => this.follow(p) : null;
    this.prompt('first');
    this.cb.onToggle(on);
  }

  private prompt(which: 'first' | 'second') {
    const verb = isTouch() ? 'Tap' : 'Click';
    this.cb.onText(`${verb} the ${which} point`, '');
  }

  private click(p: THREE.Vector3): boolean {
    if (this.points === 1) {
      // The second half of a double click is not the other end.
      if (this.a.distanceTo(p) < this.world.rig.metresPerPixel * SAME_SPOT) return true;
      this.points = 2;
      this.stretch(p, FIXED);
      mark(this.ends[1], p);
      this.cb.onText('', `${formatLength(this.length)} on this map, ${this.climb}`);
      return true;
    }
    this.points = 1;
    this.a.copy(p);
    mark(this.ends[0], p);
    this.ends[1].visible = false;
    this.line.visible = false;
    this.group.visible = true;
    this.prompt('second');
    return true;
  }

  /** Shows the line as it would be with the second point here; over the sky there is none. */
  private follow(p: THREE.Vector3 | null) {
    if (this.points !== 1) return;
    if (p) this.stretch(p, FOLLOWING);
    else this.line.visible = false;
  }

  /** Drapes the line from the first point to `to`, and labels it. */
  private stretch(to: THREE.Vector3, opacity: number) {
    const { a, b, mid } = this;
    const { terrain, labels } = this.world;
    b.copy(to);
    const pos = this.line.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < SAMPLES; i++) {
      const t = i / (SAMPLES - 1);
      const x = THREE.MathUtils.lerp(a.x, b.x, t);
      const z = THREE.MathUtils.lerp(a.z, b.z, t);
      pos.setXYZ(i, x, terrain.heightAt(x, z) + 0.6, z);
    }
    pos.needsUpdate = true;
    this.line.material.opacity = opacity;
    this.line.visible = true;
    mid.lerpVectors(a, b, 0.5);
    mid.y = terrain.heightAt(mid.x, mid.z) + 2;

    const text = `${formatLength(this.length)}, ${this.climb}`;
    const before = this.label.textContent ?? '';
    if (text === before) return;
    this.label.textContent = text;
    // The digits are all equally wide, so only a longer or shorter text has to be measured again.
    if (text.length !== before.length) labels.remeasure('measure');
  }

  private get length() {
    return this.a.distanceTo(this.b);
  }

  private get climb() {
    const dh = this.b.y - this.a.y;
    return Math.abs(dh) < 0.5 ? 'level' : `${Math.abs(dh).toFixed(0)} m ${dh > 0 ? 'up' : 'down'}`;
  }

  /** Keeps the line out of a photo for as long as that is being taken. */
  hide(on: boolean) {
    this.group.visible = !on && this.points > 0;
  }

  /** Keeps the end markers a constant size on screen. */
  frame() {
    if (!this.active || !this.group.visible) return;
    const cam = this.world.rig.camera.position;
    for (const e of this.ends) e.scale.setScalar(Math.max(1.5, e.position.distanceTo(cam) * 0.025));
  }
}

function mark(end: THREE.Sprite, p: THREE.Vector3) {
  end.visible = true;
  end.position.copy(p).setY(p.y + 0.5);
}

const formatLength = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${m.toFixed(m < 100 ? 1 : 0)} m`);
