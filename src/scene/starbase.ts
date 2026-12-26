/**
 * The launch pad on the globe: a small light on the coast of Texas, where
 * Starship stands. Touching it goes there.
 */
import * as THREE from 'three';
import { latLonToSurface } from '../astro/coordinates';
import { EARTH_RADIUS_KM, DRAW_SCALE } from '../constants';

export const STARBASE = { lat: 25.9968, lon: -97.1566 };

export class StarbaseMark {
  private readonly el = document.createElement('button');
  private readonly at = new THREE.Vector3();
  private shown = false;

  constructor(host: HTMLElement, go: () => void) {
    this.el.type = 'button';
    this.el.className = 'starbase-mark';
    this.el.setAttribute('aria-label', 'Launch pad');
    this.el.innerHTML = '<i></i>';
    this.el.addEventListener('click', go);
    host.prepend(this.el);
  }

  update(on: boolean, gmstDeg: number, offsetDeg: number, camera: THREE.PerspectiveCamera, w: number, h: number) {
    if (on) {
      const p = this.at.copy(latLonToSurface(STARBASE.lat, STARBASE.lon, gmstDeg, offsetDeg)), r = EARTH_RADIUS_KM / DRAW_SCALE;
      // On the side that can be seen, and not right at the rim.
      const c = camera.position, facing = (p.x * (c.x - p.x) + p.y * (c.y - p.y) + p.z * (c.z - p.z)) / (r * c.distanceTo(p));
      if (facing < 0.12) on = false;
      else { p.project(camera); this.el.style.transform = `translate(${(((p.x + 1) / 2) * w).toFixed(1)}px, ${(((1 - p.y) / 2) * h).toFixed(1)}px)`; this.el.style.opacity = String(Math.min(1, (facing - 0.12) * 5)); }
    }
    if (on !== this.shown) { this.shown = on; this.el.style.display = on ? 'block' : 'none'; }
  }
}
