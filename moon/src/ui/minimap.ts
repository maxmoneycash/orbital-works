import * as THREE from 'three';
import { phaseColor } from '../data';
import type { MoonAsset, TerrainFeature } from '../data/types';
import { makeSlicer } from '../scene/async';
import type { Terrain } from '../scene/terrain';
import { $, el } from './dom';

/** Half-width (m) of the square of ground on the map, and its size in CSS pixels. */
const EXTENT = 2600;
const SIZE = 180;
const METRES_PER_PX = (2 * EXTENT) / SIZE;
/** Pointer distance (CSS px) within which a dot counts as hovered. */
const HIT_RADIUS = 9;
/** Movement (CSS px) that turns a press into a drag. */
const DRAG_SLOP = 4;
/** Rays that miss the ground, or meet it very far away, end here (m) so the view shape stays on the map. */
const MAX_REACH = 2 * EXTENT;
/** Corners of the view, in the order that outlines it. */
const CORNERS: [number, number][] = [
  [-1, -1],
  [-1, 1],
  [1, 1],
  [1, -1],
];

export interface MinimapCallbacks {
  onPickPoint(x: number, z: number): void;
  onPickAsset(id: string): void;
  onHoverAsset(id: string | null): void;
  /** Dragging the map: metres to move the view. */
  onPull(dx: number, dz: number): void;
}

export interface DotInfo {
  visible: boolean;
  /** Does not match the current search. */
  dimmed: boolean;
  /** Not yet arrived (drawn hollow). */
  future: boolean;
}

export interface MinimapView {
  camera: THREE.PerspectiveCamera;
  target: THREE.Vector3;
  selectedId: string | null;
  hoveredId: string | null;
  dot(id: string): DotInfo;
}

const toPx = (metres: number) => (metres / EXTENT) * 0.5 * SIZE + SIZE / 2;
const toMetres = (px: number) => (px - SIZE / 2) * METRES_PER_PX;

interface MapPoint {
  px: number;
  py: number;
}

/** A pointer held down at a point of the map. */
interface Press extends MapPoint {
  /** Once it has moved enough to drag the view. */
  hold: Hold | null;
}

/** The dragged view: where its middle is being taken (m), and how far (m) from the pointer it was taken hold of. */
interface Hold {
  x: number;
  z: number;
  fromX: number;
  fromZ: number;
}

/** North-up map of the base: shaded relief, asset dots and the patch of ground the camera sees. */
export class Minimap {
  readonly root: HTMLElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private relief = document.createElement('canvas');
  private coord: HTMLElement;
  private tip: HTMLElement;
  private dpr = Math.min(2, window.devicePixelRatio || 1);
  private hoverId: string | null = null;
  /** What was drawn last, and the outline of the ground in view on it. */
  private view: MinimapView | null = null;
  private outline = new Path2D();
  private press: Press | null = null;
  private colors = new Map<string, string>();
  private corner = new THREE.Vector3();

  constructor(
    private terrain: Terrain,
    private features: TerrainFeature[],
    private assets: MoonAsset[],
    private sunDir: THREE.Vector3,
    private cb: MinimapCallbacks,
  ) {
    this.root = el(
      'div',
      'minimap panel float',
      `<canvas role="img" aria-label="Map of the base, north up. Click a dot to select that asset, or the ground to fly there. Drag to move the view."></canvas>
       <span class="minimap-north" aria-hidden="true">N</span>
       <div class="minimap-tip"></div>
       <div class="minimap-foot"><span>Looking at</span><span data-coord></span></div>`,
    );
    this.canvas = $<HTMLCanvasElement>('canvas', this.root);
    this.canvas.width = this.canvas.height = SIZE * this.dpr;
    this.ctx = this.canvas.getContext('2d')!;
    this.tip = $('.minimap-tip', this.root);
    this.coord = $('[data-coord]', this.root);
    for (const a of assets) this.colors.set(a.id, phaseColor(Math.min(...a.phases)));
    this.bind();
    void this.bakeRelief();
  }

  private bind() {
    const { canvas } = this;
    const local = (e: MouseEvent): MapPoint => {
      const r = canvas.getBoundingClientRect();
      return { px: ((e.clientX - r.left) / r.width) * SIZE, py: ((e.clientY - r.top) / r.height) * SIZE };
    };
    canvas.addEventListener('pointerdown', (e) => {
      if (!e.isPrimary || e.button !== 0) return;
      canvas.setPointerCapture(e.pointerId);
      this.press = { ...local(e), hold: null };
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!e.isPrimary) return;
      const at = local(e);
      if (this.press) this.drag(this.press, at);
      else this.setHover(this.dotAt(at));
    });
    canvas.addEventListener('pointerup', (e) => {
      if (!e.isPrimary) return;
      const { press } = this;
      this.release();
      if (press && !press.hold) this.pick(local(e));
    });
    canvas.addEventListener('pointercancel', (e) => e.isPrimary && this.release());
    canvas.addEventListener('pointerleave', () => this.setHover(null));
  }

  private pick(at: MapPoint) {
    const id = this.dotAt(at);
    if (id) this.cb.onPickAsset(id);
    else this.cb.onPickPoint(toMetres(at.px), toMetres(at.py));
  }

  /**
   * Moves the view along with the pointer. Its middle stops at the edge of the map, and comes along again once the
   * pointer is back where that happened.
   */
  private drag(press: Press, at: MapPoint) {
    if (!press.hold && Math.hypot(at.px - press.px, at.py - press.py) <= DRAG_SLOP) return;
    const hold = (press.hold ??= this.takeHold(press));
    const x = toMetres(at.px) + hold.fromX;
    const z = toMetres(at.py) + hold.fromZ;
    const share = Math.min(1, EXTENT / Math.hypot(x, z));
    this.cb.onPull(x * share - hold.x, z * share - hold.z);
    hold.x = x * share;
    hold.z = z * share;
  }

  /** Inside the outline the view is dragged by that very spot. Taken hold of anywhere else, it comes to the pointer. */
  private takeHold({ px, py }: Press): Hold {
    this.setHover(null);
    this.root.classList.add('dragging');
    requestAnimationFrame(() => this.follow());
    const x = this.view?.target.x ?? 0;
    const z = this.view?.target.z ?? 0;
    const isInside = this.ctx.isPointInPath(this.outline, px * this.dpr, py * this.dpr);
    return { x, z, fromX: isInside ? x - toMetres(px) : 0, fromZ: isInside ? z - toMetres(py) : 0 };
  }

  private release() {
    this.press = null;
    this.root.classList.remove('dragging');
  }

  /** Redraws on every frame while the map is dragged, so the outline stays under the pointer. */
  private follow() {
    if (!this.press?.hold) return;
    if (this.view) this.draw(this.view);
    requestAnimationFrame(() => this.follow());
  }

  private setHover(id: string | null) {
    if (id === this.hoverId) return;
    this.hoverId = id;
    this.canvas.classList.toggle('on-dot', id !== null);
    this.tip.classList.toggle('show', !!id);
    const asset = this.assets.find((a) => a.id === id);
    if (asset) {
      this.tip.textContent = asset.shortName;
      const half = this.tip.offsetWidth / 2;
      this.tip.style.left = `${Math.min(SIZE - half, Math.max(half, toPx(asset.position.x)))}px`;
      this.tip.style.top = `${toPx(asset.position.z)}px`;
    }
    this.cb.onHoverAsset(id);
  }

  private dotAt({ px, py }: MapPoint): string | null {
    let best: string | null = null;
    let bestD = HIT_RADIUS;
    for (const a of this.assets) {
      if (!this.view?.dot(a.id).visible) continue;
      const d = Math.hypot(toPx(a.position.x) - px, toPx(a.position.z) - py);
      if (d < bestD) {
        bestD = d;
        best = a.id;
      }
    }
    return best;
  }

  /** Hill-shades the terrain in small time slices, so opening the app never waits for the map. */
  private async bakeRelief() {
    const tick = makeSlicer(5);
    this.relief.width = this.relief.height = SIZE;
    const ctx = this.relief.getContext('2d')!;
    const image = ctx.createImageData(SIZE, SIZE);
    const step = METRES_PER_PX;
    const height = (i: number, j: number) => this.terrain.heightAt(toMetres(i + 0.5), toMetres(j + 0.5), step);
    // Lit from the real Sun azimuth, but from high enough that crater floors stay readable.
    const flat = Math.hypot(this.sunDir.x, this.sunDir.z);
    const sun = new THREE.Vector3(this.sunDir.x / flat, 0.9, this.sunDir.z / flat).normalize();
    const normal = new THREE.Vector3();
    let above = Array.from({ length: SIZE + 1 }, (_, i) => height(i, 0));
    for (let j = 0; j < SIZE; j++) {
      const below = Array.from({ length: SIZE + 1 }, (_, i) => height(i, j + 1));
      for (let i = 0; i < SIZE; i++) {
        normal.set((above[i] - above[i + 1]) / step, 1, (above[i] - below[i]) / step).normalize();
        const light = 38 + 178 * Math.max(0, normal.dot(sun)) ** 1.6;
        const k = (j * SIZE + i) * 4;
        image.data[k] = light;
        image.data[k + 1] = light;
        image.data[k + 2] = light + 5;
        image.data[k + 3] = 255;
      }
      above = below;
      await tick();
    }
    ctx.putImageData(image, 0, 0);
  }

  draw(view: MinimapView) {
    this.view = view;
    const { ctx } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, SIZE, SIZE);
    ctx.drawImage(this.relief, 0, 0, SIZE, SIZE);
    this.drawFeatures();
    this.drawView(view);
    for (const a of this.assets) this.drawDot(a, view);
    ctx.globalAlpha = 1;
    this.coord.textContent = `${Math.round(view.target.x)}, ${Math.round(view.target.z)} m`;
  }

  private drawFeatures() {
    const { ctx } = this;
    ctx.strokeStyle = 'rgba(190, 220, 255, 0.3)';
    ctx.lineWidth = 1;
    for (const f of this.features) {
      ctx.beginPath();
      if (f.type === 'ridge') {
        ctx.moveTo(toPx(f.x), toPx(f.z));
        ctx.lineTo(toPx(f.x2), toPx(f.z2));
      } else {
        ctx.arc(toPx(f.x), toPx(f.z), f.radius / METRES_PER_PX, 0, Math.PI * 2);
      }
      ctx.stroke();
    }
  }

  /** Outlines the ground inside the view: each corner of the screen, traced to the pivot's height. */
  private drawView({ camera, target }: MinimapView) {
    const { ctx, corner } = this;
    const eye = camera.position;
    const outline = (this.outline = new Path2D());
    for (const [x, y] of CORNERS) {
      corner.set(x, y, 0.5).unproject(camera).sub(eye).normalize();
      const flat = Math.hypot(corner.x, corner.z) || 1e-6;
      const toGround = corner.y < -1e-4 ? ((target.y - eye.y) / corner.y) * flat : Infinity;
      const reach = Math.min(MAX_REACH, Math.max(0, toGround));
      outline.lineTo(toPx(eye.x + (corner.x / flat) * reach), toPx(eye.z + (corner.z / flat) * reach));
    }
    outline.closePath();
    ctx.fillStyle = 'rgba(79, 209, 255, 0.14)';
    ctx.fill(outline);
    ctx.strokeStyle = 'rgba(220, 244, 255, 0.8)';
    ctx.lineWidth = 1;
    ctx.stroke(outline);
    this.drawEye(eye, target);
  }

  /** The camera itself: an arrowhead pointing where it looks. */
  private drawEye(eye: THREE.Vector3, target: THREE.Vector3) {
    const { ctx } = this;
    ctx.save();
    // A camera off the map is shown at the edge it lies beyond.
    ctx.translate(clampToMap(toPx(eye.x)), clampToMap(toPx(eye.z)));
    ctx.rotate(Math.atan2(target.z - eye.z, target.x - eye.x));
    ctx.beginPath();
    ctx.moveTo(6, 0);
    ctx.lineTo(-4, 4);
    ctx.lineTo(-2, 0);
    ctx.lineTo(-4, -4);
    ctx.closePath();
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = 'rgba(5, 8, 14, 0.8)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fill();
    ctx.restore();
  }

  private drawDot(a: MoonAsset, view: MinimapView) {
    const dot = view.dot(a.id);
    if (!dot.visible) return;
    const { ctx } = this;
    const x = toPx(a.position.x);
    const y = toPx(a.position.z);
    const selected = a.id === view.selectedId;
    const hovered = a.id === view.hoveredId;
    const r = selected || hovered ? 4 : 3;
    const color = this.colors.get(a.id)!;
    ctx.globalAlpha = dot.dimmed ? 0.3 : 1;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = dot.future ? 'rgba(5, 8, 14, 0.8)' : color;
    ctx.strokeStyle = dot.future ? color : 'rgba(5, 8, 14, 0.9)';
    ctx.lineWidth = dot.future ? 1.4 : 1;
    ctx.fill();
    ctx.stroke();
    if (!selected && !hovered) return;
    ctx.beginPath();
    ctx.arc(x, y, r + 2.8, 0, Math.PI * 2);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }
}

const clampToMap = (px: number) => Math.min(SIZE - 6, Math.max(6, px));
