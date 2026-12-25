/** Fetch one of Roman's pictures as the parts a place is built from (scripts/voyage makes them). */
import * as THREE from 'three';
import type { GlareCells } from './glare';
import type { Relief } from './ground';

/** Stars and near galaxies cut out of the picture. Rows of ten: x, y, z; half width as a fraction of the picture's; a flat one's lean (2); its cell in the sheet (3); 0 a star, a half a round galaxy, 1 a flat one. */
export interface Cuts { n: number; rows: Float32Array; sheet: THREE.Texture; size: [number, number] }
export interface PlaceData {
  id: string; aspect: number; /** The whole picture, small. */ picture: THREE.Texture; /** Squares across and down. */ grid: [number, number]; relief: Relief; /** The nearest and the furthest the ground gets, half heights behind the picture's plane. */ lo: number; hi: number;
  cuts: Cuts | null; glare?: GlareCells; /** How far back the ground is at each find. */ finds: number[]; /** Finds there is a full-size picture for. */ close: string[];
  /** The picture's light, 48 pixels across: for lighting the ship by where it is. */ tint: { w: number; h: number; rgb: Float32Array };
  /** Stars that people found changing (src/voyage/lights.ts). */ stars: Uint16Array | null;
}

import { EDITION } from './places';

/** Where a file of a place is. */
export const file = (path: string) => `${import.meta.env.BASE_URL}voyage/${path}?v=${EDITION}`;
/** A file, with a second and third try: a phone's connection drops for a moment more often than it is gone. */
export async function get(url: string): Promise<Response> {
  for (let n = 0; ; n++) {
    try { const r = await fetch(url); if (r.ok) return r; if (r.status === 404 || n > 1) throw new Error(`${url}: ${r.status}`); }
    catch (e) { if (n > 1 || (e instanceof Error && e.message.endsWith('404'))) throw e; }
    await new Promise((next) => setTimeout(next, 500 * (n + 1)));
  }
}
/** Once a picture is on the graphics chip its copy in memory can go: tens of megabytes, on a phone. */
export function letGo<T extends THREE.Texture>(t: T): T { let gone = false; t.onUpdate = () => { if (!gone) { gone = true; (t.image as ImageBitmap | null)?.close?.(); } }; return t; }
/** A picture, decoded. By image tag, not as a blob: browsers keep big blobs in files of their own, and when those go missing nothing loads. */
export async function bitmap(url: string): Promise<ImageBitmap> {
  for (let n = 0; ; n++) {
    const i = new Image(); i.src = n ? `${url}&try=${n}` : url;
    try { await i.decode(); return await createImageBitmap(i, { imageOrientation: 'none', colorSpaceConversion: 'none', premultiplyAlpha: 'none' }); }
    catch (e) { if (n > 1) throw e; }
    await new Promise((next) => setTimeout(next, 500 * (n + 1)));
  }
}
function pixels(b: ImageBitmap, w = b.width, h = b.height): Uint8ClampedArray {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true })!; g.imageSmoothingQuality = 'high'; g.drawImage(b, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data; c.width = c.height = 0; return d;
}
export function texture(b: ImageBitmap, renderer: THREE.WebGLRenderer, sharp = 8): THREE.Texture {
  const t = new THREE.Texture(b as unknown as HTMLImageElement); t.flipY = false; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = Math.min(sharp, renderer.capabilities.getMaxAnisotropy()); t.needsUpdate = true; return letGo(t);
}

interface Meta { aspect: number; finds: number[]; glare?: [number, number]; ground?: { grid: [number, number]; lo: number; hi: number; lift: number; sheet: [number, number]; close?: string[] } }
export async function loadPlace(id: string, renderer: THREE.WebGLRenderer, onProgress: (k: number) => void = () => {}, crowds = false): Promise<PlaceData> {
  let done = 0; const step = <T>(p: Promise<T>) => p.then((v) => { onProgress(++done / 4); return v; }), at = (name: string) => file(`${id}/${name}`), meta = await step(get(at('place.json')).then((r) => r.json() as Promise<Meta>)), G = meta.ground;
  const [all, shape, cuts, rows, stars] = await Promise.all([step(bitmap(at(G ? 'ground.webp' : 'gas.webp'))), step(G ? bitmap(at('relief.webp')) : Promise.resolve(null)), G?.lift ? bitmap(at('lift.webp')) : null, step(G?.lift ? get(at('lift.bin')).then((r) => r.arrayBuffer()) : Promise.resolve(null)), crowds ? get(at('found/stars.bin')).then((r) => r.arrayBuffer()) : null]);
  const tw = 48, th = Math.round(48 / meta.aspect), tp = pixels(all, tw, th), tint = { w: tw, h: th, rgb: new Float32Array(tw * th * 3) };
  for (let i = 0; i < tw * th; i++) for (let c = 0; c < 3; c++) tint.rgb[i * 3 + c] = (tp[i * 4 + c] / 255) ** 2;

  // The shape: two grey pictures one above the other. Smoothed as numbers, so that 256 greys are not 256 terraces.
  let relief: Relief = { nx: 1, ny: 1, deep: new Float32Array(4), edge: new Float32Array(4).fill(1) };
  if (G && shape) {
    const W = shape.width, H = shape.height / 2, px = pixels(shape), n = W * H, deep = new Float32Array(n), edge = new Float32Array(n); shape.close(); const g = (x: number, y: number) => px[(Math.min(H - 1, Math.max(0, y)) * W + Math.min(W - 1, Math.max(0, x))) * 4];
    for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) { let s = 0, w = 0; for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) { const k = (3 - Math.abs(a)) * (3 - Math.abs(b)); s += g(x + a, y + b) * k; w += k; } deep[i] = G.lo + (s / w / 255) * (G.hi - G.lo); edge[i] = px[(n + i) * 4] / 255; }
    relief = { nx: W - 1, ny: H - 1, deep, edge };
  }
  const glare = meta.glare ? { n: meta.glare[0], t: meta.glare[1], cells: new Uint8Array(await (await get(at('glare.bin'))).arrayBuffer()) } : undefined;
  return { id, aspect: meta.aspect, picture: texture(all, renderer), grid: G?.grid ?? [1, 1], relief, lo: G?.lo ?? -0.9, hi: G?.hi ?? 0.2, cuts: G && cuts && rows ? { n: G.lift, rows: new Float32Array(rows), sheet: texture(cuts, renderer), size: G.sheet } : null, glare, finds: meta.finds, close: G?.close ?? [], tint, stars: stars && new Uint16Array(stars) };
}
