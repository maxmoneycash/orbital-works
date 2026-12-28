/**
 * Starship, in front, all the way: one ship for the whole flight, drawn last, over whatever is out
 * there (out.ts, line.ts). She has a place on the screen and a heading in the world; the scenes say
 * what those are, and what light she is in.
 */
import * as THREE from 'three';
import { Ship } from '../voyage/ship';
import type { PlaceData } from '../voyage/load';

const { clamp } = THREE.MathUtils;
export class Lead {
  readonly ship = new Ship(); readonly scene = new THREE.Scene(); private env: THREE.WebGLRenderTarget | null = null; private envOf = ''; private hue = new THREE.Color(0.35, 0.4, 0.55); private to = new THREE.Vector3();
  readonly ready: Promise<void>;
  private loading = false;
  private retry = false;
  private reconnect = () => { this.retry = true; };
  constructor(private renderer: THREE.WebGLRenderer) {
    this.scene.add(this.ship.group, this.ship.lights);
    this.ship.group.visible = false;
    this.ready = this.load();
  }
  private async load() {
    this.retry = false;
    this.loading = true;
    // Keep just one reconnect while the shared ship is unavailable,
    // including a request still settling on the previous connection.
    globalThis.addEventListener?.('online', this.reconnect, { once: true });
    try {
      await this.ship.load();
      globalThis.removeEventListener?.('online', this.reconnect);
    } catch (e) { console.warn('starship', e); }
    finally { this.loading = false; }
  }
  get group() { return this.ship.group; }
  clearLight() {
    this.env?.dispose();
    this.scene.environment = this.env = null;
    this.envOf = '';
  }
  /** What her steel reflects, by name: it is made once for each. */
  in(what: string, tint: { w: number; h: number; rgb: Float32Array }) { if (this.envOf === what) return; this.envOf = what; const was = this.env; this.env = this.ship.surround({ tint } as PlaceData, this.renderer); this.scene.environment = this.env.texture; was?.dispose(); const j = Math.floor(tint.w * tint.h * 0.5) * 3; this.hue.setRGB(tint.rgb[j] + 0.15, tint.rgb[j + 1] + 0.15, tint.rgb[j + 2] + 0.2); }
  /** push: how hard her engines burn; bank: into the bend; sun: which way it is; eye: where she is looked at from. */
  update(dt: number, push: number, bank: number, sun: THREE.Vector3, eye: THREE.Vector3, lit = 1.4) { this.ship.update(dt, push, clamp(bank, -1.1, 1.1), this.to.copy(sun).multiplyScalar(40).add(this.group.position), this.hue, eye, lit); }
  draw(cam: THREE.PerspectiveCamera) {
    if (!this.ship.ready) {
      // Neither the gallery nor a planet is drawing behind another view.
      if (this.retry && !this.loading && !document.hidden && !this.renderer.getContext().isContextLost()) void this.load();
      return;
    }
    if (!this.group.visible) return;
    const r = this.renderer, was = { tone: r.toneMapping, exp: r.toneMappingExposure, space: r.outputColorSpace };
    r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.05; r.outputColorSpace = THREE.SRGBColorSpace; r.clearDepth(); r.render(this.scene, cam); r.toneMapping = was.tone; r.toneMappingExposure = was.exp; r.outputColorSpace = was.space;
  }
}
/** A little picture of the light round about: dark sky, and one side of it lit by what is there. */
export function glow(rgb: [number, number, number], k = 1): { w: number; h: number; rgb: Float32Array } { const w = 48, h = 24, o = new Float32Array(w * h * 3); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const f = Math.pow(Math.max(0, 1 - Math.hypot((x / w - 0.3) * 1.6, y / h - 0.62) * 1.7), 1.6) * k, i = (y * w + x) * 3; for (let c = 0; c < 3; c++) o[i + c] = 0.012 + rgb[c] * f; } return { w, h, rgb: o }; }
