import * as THREE from 'three';
import type { CameraView } from '../data/types';
import { UPRIGHT, viewPose, type CameraDriver } from '../scene/camera';
import type { World } from '../scene/world';
import { prefersReducedMotion } from '../ui/viewport';

/** Where the view from space takes over: this far above the ground (m), looking straight down. */
const TOP = 42_000;
const DOWN = THREE.MathUtils.degToRad(88.8);
const SECONDS = { down: 3.2, up: 1.7 };

const { clamp, lerp, smoothstep } = THREE.MathUtils;

/**
 * The way between space and the base. Orbital Works shows this page as the ground under the Moon's south pole (its
 * src/ui/MoonBase.svelte): coming down, the view arrives here at speed and slows into the overview; going up it leaves
 * from wherever it is. One steady zoom, tipping over until it looks straight down, as the globe outside does.
 */
export class Approach {
  /** 0 on the ground, 1 at the top. */
  private k = 1;
  private readonly target = new THREE.Vector3();
  private readonly offset = new THREE.Vector3();
  private readonly from = new THREE.Spherical();
  private fov = 50;
  private move: { from: number; to: number; t: number; seconds: number; done: () => void } | null = null;
  private hovering = 0;
  private readonly calm = prefersReducedMotion();

  private readonly driver: CameraDriver = {
    update: (dt, camera) => this.place(dt, camera),
    pivot: (out) => out.copy(this.target),
  };

  constructor(
    private readonly world: Pick<World, 'rig' | 'size' | 'terrain' | 'wake'>,
    private readonly view: CameraView,
  ) {}

  /** Takes the camera to the top, over the middle of the overview. */
  hold() {
    const { rig, size } = this.world;
    const pose = viewPose(this.view, size.width / size.height < UPRIGHT ? 0.5 : 2);
    rig.jumpToView(this.view);
    this.target.set(pose.target.x, this.world.terrain.heightAt(pose.target.x, pose.target.z), pose.target.z);
    this.from.set(pose.distance, THREE.MathUtils.degToRad(90 - pose.elevationDeg), THREE.MathUtils.degToRad(pose.azimuthDeg));
    this.fov = rig.camera.fov;
    this.k = 1;
    rig.setDriver(this.driver);
  }

  /** Down to the overview. */
  async down() {
    if (this.k === 0) return;
    await this.run(0, SECONDS.down);
    this.world.rig.setDriver(null);
  }

  /** Up from here. */
  async up() {
    const { rig } = this.world;
    if (this.k === 0) {
      this.target.copy(rig.controls.target);
      this.from.setFromVector3(this.offset.copy(rig.camera.position).sub(this.target));
      this.fov = rig.camera.fov;
      rig.setDriver(this.driver);
    }
    await this.run(1, SECONDS.up);
  }

  private run(to: number, seconds: number): Promise<void> {
    this.move?.done();
    this.world.wake();
    return new Promise((done) => {
      this.move = { from: this.k, to, t: 0, seconds: this.calm ? 0.01 : seconds, done };
    });
  }

  private place(dt: number, camera: THREE.PerspectiveCamera) {
    const m = this.move;
    if (m) {
      m.t = Math.min(1, m.t + Math.min(dt, 0.05) / m.seconds);
      // Off slowly and away; or in at full speed, to a soft stop.
      const e = m.to === 1 ? Math.pow(m.t, 2.1) : 1 - Math.pow(1 - m.t, 2.7);
      this.k = lerp(m.from, m.to, e);
      if (m.t >= 1) {
        this.k = m.to;
        this.move = null;
        m.done();
      }
    }
    this.hovering = this.k === 1 ? this.hovering + dt : 0;
    const { k, from, target, offset } = this;
    const over = smoothstep(k, 0, 0.6);
    const radius = from.radius * Math.pow(TOP / from.radius, k) * (1 + (0.4 * this.hovering) / (6 + this.hovering));
    const phi = clamp(lerp(from.phi, Math.PI / 2 - DOWN, over), 0.02, Math.PI - 0.02);
    offset.setFromSphericalCoords(radius, phi, from.theta);
    camera.position.copy(target).add(offset);
    const floor = this.world.terrain.heightAt(camera.position.x, camera.position.z, 2) + 2;
    camera.position.y = Math.max(camera.position.y, floor);
    camera.lookAt(target);
    camera.fov = lerp(this.fov, 45, over);
    camera.far = Math.max(30_000, radius * 1.8);
    this.world.wake();
  }
}
