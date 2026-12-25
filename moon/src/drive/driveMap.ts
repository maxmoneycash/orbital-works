import type * as THREE from 'three';
import { makeSlicer } from '../scene/async';
import type { Terrain } from '../scene/terrain';
import { el } from '../ui/dom';
import type { Survey, SurveySite } from './survey';

/** The square of ground on the map (m): north-west corner and side. It holds every site and never moves. */
const FRAME = { x: -1400, z: -1050, side: 2900 };
/** Pixels of the shaded relief: twice the size of the panel, so it is sharp on dense screens. */
const RELIEF = 336;
/** Seconds between two redraws. */
const REDRAW = 0.2;
/** How near to a dot (CSS px) the pointer has to be. */
const REACH = { mouse: 11, touch: 26 };
/** Movement (CSS px) that makes a press something else than a tap. */
const TAP_SLOP = 10;

const INK = 'rgba(5, 8, 14, 0.9)';
const COLOR = { logged: '#4fd1ff', open: '#f2f5fa', target: '#ffb347', trail: '#ffb347' };

/** Where the rover is, and its compass heading (rad). */
export interface MapRover {
  x: number;
  z: number;
  heading: number;
}

/**
 * The traverse on a map, north up: relief, driven trail, sites and rover. Draws a few times a second and
 * only while it is on screen.
 */
export class DriveMap {
  readonly root = el(
    'div',
    'drive-map panel',
    `<canvas role="img" aria-label="Map of the survey, north up"></canvas>
     <span class="drive-map-north" aria-hidden="true">N</span><span class="drive-map-tip" hidden></span>`,
  );
  private readonly canvas = this.root.querySelector('canvas')!;
  private readonly tip = this.root.querySelector<HTMLElement>('.drive-map-tip')!;
  private readonly ctx = this.canvas.getContext('2d')!;
  /** The relief is baked once, on the first drive; `null` until somebody asks for it. */
  private relief: HTMLCanvasElement | null = null;
  /** Side of the canvas in CSS pixels, 0 while it is off screen. */
  private side = 0;
  private due = 0;
  private hovered: SurveySite | null = null;
  private survey: Survey | null = null;
  private readonly press = { id: -1, x: 0, y: 0 };

  /** @param onPick an open site was chosen as the next target */
  constructor(
    private readonly terrain: Terrain,
    private readonly sunDir: THREE.Vector3,
    private readonly onPick: (site: SurveySite) => void,
  ) {
    new ResizeObserver(([entry]) => {
      this.side = entry.contentRect.width;
      // Nothing says that the pointer has left when the map goes from under it.
      if (this.side === 0) this.hover(null);
      this.refresh();
    }).observe(this.canvas);
    this.bind();
  }

  /** Shades the ground in small time slices, once. */
  bake() {
    if (this.relief) return;
    this.relief = document.createElement('canvas');
    void this.shade(this.relief);
  }

  /** Redraws with the next frame. */
  refresh() {
    this.due = 0;
  }

  /** Call once per frame. */
  frame(dt: number, survey: Survey, rover: MapRover) {
    this.survey = survey;
    this.due -= dt;
    if (this.side === 0 || this.due > 0) return;
    this.due = REDRAW;
    this.paint(this.ctx, this.side, survey, rover);
    if (this.hovered) this.label(this.hovered, rover);
  }

  /** Draws the map into any square canvas of `side` CSS pixels. Without a rover it shows a finished survey. */
  paint(ctx: CanvasRenderingContext2D, side: number, survey: Survey, rover: MapRover | null) {
    const density = Math.min(3, window.devicePixelRatio || 1);
    const pixels = Math.round(side * density);
    if (ctx.canvas.width !== pixels) ctx.canvas.width = ctx.canvas.height = pixels;
    const scale = pixels / side;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, side, side);
    if (this.relief) ctx.drawImage(this.relief, 0, 0, side, side);
    drawTrail(ctx, side, survey, rover);
    for (const site of survey.sites) if (site.logged) drawDot(ctx, side, site, survey.target);
    for (const site of survey.sites) if (!site.logged) drawDot(ctx, side, site, survey.target);
    if (rover) drawRover(ctx, side, rover);
  }

  // ---------------------------------------------------------------------------
  // Pointer

  private bind() {
    const { canvas, press } = this;
    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse') this.hover(this.siteNear(e.offsetX, e.offsetY, REACH.mouse));
    });
    canvas.addEventListener('pointerleave', () => this.hover(null));
    // Not `click`, which browsers do not send for a second finger while the first is on a pedal.
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      press.id = e.pointerId;
      press.x = e.offsetX;
      press.y = e.offsetY;
    });
    canvas.addEventListener('pointerup', (e) => {
      if (e.pointerId !== press.id) return;
      press.id = -1;
      if (Math.hypot(e.offsetX - press.x, e.offsetY - press.y) > TAP_SLOP) return;
      const site = this.siteNear(e.offsetX, e.offsetY, e.pointerType === 'mouse' ? REACH.mouse : REACH.touch);
      if (!site || site.logged) return;
      this.onPick(site);
      this.refresh();
    });
  }

  private siteNear(px: number, py: number, reach: number): SurveySite | null {
    const { survey, side } = this;
    let nearest: SurveySite | null = null;
    let best = reach;
    for (const site of survey?.sites ?? []) {
      const d = Math.hypot(toX(site.x, side) - px, toY(site.z, side) - py);
      if (d >= best) continue;
      best = d;
      nearest = site;
    }
    return nearest;
  }

  private hover(site: SurveySite | null) {
    if (site === this.hovered) return;
    this.hovered = site;
    this.tip.hidden = !site;
    this.canvas.style.cursor = site && !site.logged ? 'pointer' : '';
    this.refresh();
  }

  /** Name and distance of the site under the pointer, kept inside the panel. */
  private label(site: SurveySite, rover: MapRover) {
    const { tip, side } = this;
    const text = `${site.asset.shortName} · ${formatRange(Math.hypot(site.x - rover.x, site.z - rover.z))}`;
    if (tip.textContent === text && tip.dataset.site === site.asset.id) return;
    tip.textContent = text;
    tip.dataset.site = site.asset.id;
    const half = tip.offsetWidth / 2;
    const y = toY(site.z, side);
    // Names are wider than half the panel, so they may stand out of it to the left, where there is room.
    tip.style.left = `${Math.min(side - half, toX(site.x, side))}px`;
    tip.style.top = `${y}px`;
    tip.classList.toggle('below', y < 30);
  }

  // ---------------------------------------------------------------------------
  // Relief

  /** Hill-shades the terrain as the map of the base does: the real Sun azimuth, but higher, so hollows stay readable. */
  private async shade(canvas: HTMLCanvasElement) {
    const tick = makeSlicer(4);
    canvas.width = canvas.height = RELIEF;
    const ctx = canvas.getContext('2d')!;
    const image = ctx.createImageData(RELIEF, RELIEF);
    const step = FRAME.side / RELIEF;
    const flat = Math.hypot(this.sunDir.x, this.sunDir.z);
    const tall = Math.hypot(1, 0.9);
    const sun = { x: this.sunDir.x / flat / tall, y: 0.9 / tall, z: this.sunDir.z / flat / tall };
    let above = new Float32Array(RELIEF + 1);
    let below = new Float32Array(RELIEF + 1);
    const sample = (row: Float32Array, j: number) => {
      const z = FRAME.z + (j + 0.5) * step;
      for (let i = 0; i <= RELIEF; i++) row[i] = this.terrain.heightAt(FRAME.x + (i + 0.5) * step, z, step);
    };
    sample(above, 0);
    for (let j = 0; j < RELIEF; j++) {
      sample(below, j + 1);
      for (let i = 0; i < RELIEF; i++) {
        const nx = (above[i] - above[i + 1]) / step;
        const nz = (above[i] - below[i]) / step;
        const facing = (nx * sun.x + sun.y + nz * sun.z) / Math.hypot(nx, 1, nz);
        const light = 34 + 160 * Math.max(0, facing) ** 1.6;
        const k = (j * RELIEF + i) * 4;
        image.data[k] = image.data[k + 1] = light;
        image.data[k + 2] = light + 5;
        image.data[k + 3] = 255;
      }
      [above, below] = [below, above];
      await tick();
    }
    ctx.putImageData(image, 0, 0);
    this.refresh();
  }
}

/** Distances as they are read while driving: 5 m steps, then tenths of a kilometre. */
export const formatRange = (m: number) => (m < 995 ? `${Math.round(m / 5) * 5} m` : `${(m / 1000).toFixed(1)} km`);

const toX = (x: number, side: number) => ((x - FRAME.x) / FRAME.side) * side;
const toY = (z: number, side: number) => ((z - FRAME.z) / FRAME.side) * side;
const inside = (px: number, side: number) => Math.min(side - 6, Math.max(6, px));

function drawTrail(ctx: CanvasRenderingContext2D, side: number, { trail }: Survey, rover: MapRover | null) {
  const { points, count, gap } = trail;
  if (count === 0) return;
  let x = points[0];
  let z = points[1];
  ctx.beginPath();
  ctx.moveTo(toX(x, side), toY(z, side));
  for (let i = 1; i <= count; i++) {
    const last = i === count;
    if (last && !rover) break;
    const nextX = last ? rover!.x : points[2 * i];
    const nextZ = last ? rover!.z : points[2 * i + 1];
    if (Math.hypot(nextX - x, nextZ - z) > gap) ctx.moveTo(toX(nextX, side), toY(nextZ, side));
    else ctx.lineTo(toX(nextX, side), toY(nextZ, side));
    x = nextX;
    z = nextZ;
  }
  ctx.lineJoin = ctx.lineCap = 'round';
  ctx.strokeStyle = INK;
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 3.2;
  ctx.stroke();
  ctx.strokeStyle = COLOR.trail;
  ctx.globalAlpha = 1;
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

function drawDot(ctx: CanvasRenderingContext2D, side: number, site: SurveySite, target: SurveySite | null) {
  const x = toX(site.x, side);
  const y = toY(site.z, side);
  ctx.beginPath();
  ctx.arc(x, y, 3, 0, Math.PI * 2);
  ctx.fillStyle = site.logged ? COLOR.logged : INK;
  ctx.strokeStyle = site.logged ? INK : COLOR.open;
  ctx.lineWidth = site.logged ? 1 : 1.5;
  ctx.fill();
  ctx.stroke();
  if (site !== target) return;
  ctx.beginPath();
  ctx.arc(x, y, 6.5, 0, Math.PI * 2);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 3.4;
  ctx.stroke();
  ctx.strokeStyle = COLOR.target;
  ctx.lineWidth = 1.8;
  ctx.stroke();
}

/** A white arrowhead, as on the map of the base. Off the map it waits at the edge the rover lies beyond. */
function drawRover(ctx: CanvasRenderingContext2D, side: number, { x, z, heading }: MapRover) {
  ctx.save();
  ctx.translate(inside(toX(x, side), side), inside(toY(z, side), side));
  ctx.rotate(heading);
  ctx.beginPath();
  ctx.moveTo(0, -7);
  ctx.lineTo(4.6, 5);
  ctx.lineTo(0, 2.6);
  ctx.lineTo(-4.6, 5);
  ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2.4;
  ctx.stroke();
  ctx.fillStyle = '#fff';
  ctx.fill();
  ctx.restore();
}
