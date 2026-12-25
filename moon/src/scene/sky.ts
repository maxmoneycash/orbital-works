import * as THREE from 'three';
import { nextTask } from './async';
import { Earth, type EarthSource } from './earth';
import { equatorialToWorld, MilkyWay, StarField } from './stars';
import { SunDisc } from './sunDisc';

export type { EarthSource } from './earth';

export function dirFromAzEl(azDeg: number, elDeg: number): THREE.Vector3 {
  const az = THREE.MathUtils.degToRad(azDeg);
  const el = THREE.MathUtils.degToRad(elDeg);
  return new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
}

/**
 * Stars, Milky Way, Sun and Earth. The group lives in the main scene and is re-centred on the
 * camera every frame, so it behaves like an infinitely distant backdrop. Every part is drawn at the
 * far plane after the opaque scene, so terrain and hardware reject its pixels before they shade.
 */
export class Sky {
  readonly group = new THREE.Group();
  private stars: StarField;
  private milkyWay: MilkyWay;
  private earth: Earth;
  private sun: SunDisc;
  private baking = false;

  constructor(sunDir: THREE.Vector3, earthDir: THREE.Vector3, pixelRatio: number) {
    this.group.name = 'sky';
    const equatorial = equatorialToWorld(sunDir);
    this.stars = new StarField(equatorial, pixelRatio);
    this.milkyWay = new MilkyWay(equatorial);
    this.earth = new Earth(earthDir, sunDir, equatorial);
    this.sun = new SunDisc(sunDir);

    // After everything opaque; then stars, Earth over them, and the Sun, all before the scene's own glows.
    this.milkyWay.mesh.renderOrder = 100;
    this.stars.points.renderOrder = -30;
    this.earth.mesh.renderOrder = -20;
    this.sun.group.children.forEach((part) => (part.renderOrder ||= -10));
    this.group.add(this.milkyWay.mesh, this.stars.points, this.earth.mesh, this.sun.group);

    // The stars are drawn every frame, so their hook is where the renderer is first seen.
    this.stars.points.onBeforeRender = (renderer) => void this.bake(renderer);
  }

  /** Where the Earth day map came from. */
  get earthSource(): EarthSource {
    return this.earth.source;
  }

  /** Renders the Milky Way, weather and city lights into cubemaps, once, in tasks between frames. */
  private async bake(renderer: THREE.WebGLRenderer) {
    if (this.baking) return;
    this.baking = true;
    await nextTask();
    await this.milkyWay.bake(renderer);
    await this.earth.bake(renderer);
  }

  setPixelRatio(pr: number) {
    this.stars.setPixelRatio(pr);
  }

  /** Keeps the backdrop centred on the camera, turns the Earth and fades the Sun's glare. */
  update(camera: THREE.Camera, dt: number) {
    this.group.position.copy(camera.position);
    this.earth.update(dt);
    this.sun.update(dt);
  }
}
