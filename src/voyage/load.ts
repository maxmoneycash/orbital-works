/** Fetch one of Roman's pictures as the parts a place is built from (scripts/voyage makes them). */
import * as THREE from 'three';
import type { GlareCells } from './glare';
import type { Relief } from './ground';
import type { FreeMap } from './endless';

/** Stars and near galaxies cut out of the picture. Rows of ten: x, y, z; half width as a fraction of the picture's; a flat one's lean (2); its cell in the sheet (3); 0 a star, a half a round galaxy, 1 a flat one. */
export interface Cuts { n: number; rows: Float32Array; sheet: THREE.Texture; size: [number, number] }
export interface PlaceData {
  id: string; aspect: number; /** The whole picture, small. */ picture: THREE.Texture; /** Squares across and down. */ grid: [number, number]; relief: Relief; /** The nearest and the furthest the ground gets, half heights behind the picture's plane. */ lo: number; hi: number;
  cuts: Cuts | null; glare?: GlareCells; /** How far back the ground is at each find. */ finds: number[]; /** Finds there is a full-size picture for. */ close: string[];
  /** The picture's light, 48 pixels across: for lighting the ship by where it is. */ tint: { w: number; h: number; rgb: Float32Array };
  /** Stars that people found changing (src/voyage/lights.ts). */ stars: Uint16Array | null;
  /** How it goes on without an end (src/voyage/endless.ts). */ free: FreeMap | null;
}

import { EDITION } from './places';

/** Where a file of a place is. */
export const file = (path: string) => `${import.meta.env?.BASE_URL ?? '/'}voyage/${path}?v=${EDITION}`;
/** A file, with a second and third try: a phone's connection drops for a moment more often than it is gone. */
export async function get(url: string, signal?: AbortSignal): Promise<Response> {
  for (let n = 0; ; n++) {
    signal?.throwIfAborted();
    try { const r = await fetch(url, { signal }); if (r.ok) return r; if (r.status === 404 || n > 1) throw new Error(`${url}: ${r.status}`); }
    catch (e) { if (signal?.aborted || n > 1 || (e instanceof Error && e.message.endsWith('404'))) throw e; }
    await new Promise((next) => setTimeout(next, 500 * (n + 1)));
  }
}
/** Once a picture is on the graphics chip its copy in memory can go: tens of megabytes, on a phone. */
export function letGo<T extends THREE.Texture>(t: T): T {
  // A navigation or context loss may discard a queued tile before its first upload.
  let pending = true;
  function close() {
    if (!pending) return;
    pending = false;
    t.removeEventListener('dispose', close);
    (t.image as ImageBitmap | null)?.close?.();
  }
  t.onUpdate = close;
  t.addEventListener('dispose', close);
  return t;
}
/** A staged texture is not owned by its scene until initTexture returns.
 * A failed or cancelled upload must release both its bitmap (letGo) and
 * any storage the renderer already allocated. */
export function uploadTexture(renderer: THREE.WebGLRenderer, t: THREE.Texture, signal: AbortSignal) {
  try {
    signal.throwIfAborted();
    renderer.initTexture(t);
    signal.throwIfAborted();
    return t;
  } catch (error) {
    t.dispose();
    throw error;
  }
}
/** A picture, decoded. By image tag, not as a blob: browsers keep big blobs in files of their own, and when those go missing nothing loads. */
export async function bitmap(url: string, signal?: AbortSignal, advance?: (k: number) => void): Promise<ImageBitmap> {
  for (let n = 0; ; n++) {
    try { return await decodeBitmap(url, signal, n, advance); }
    catch (e) { if (signal?.aborted || n > 1) throw e; }
    await new Promise((next) => setTimeout(next, 500 * (n + 1)));
  }
}

/** One attempt. Terrain shares the decoder but schedules retries only
 * while the picture is visible and the tile is still wanted. */
export async function decodeBitmap(url: string, signal?: AbortSignal, attempt = 0, advance?: (k: number) => void): Promise<ImageBitmap> {
  signal?.throwIfAborted();
  const i = new Image();
  const cancel = () => i.removeAttribute('src');
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    // A large star sheet can spend a separate wait in each of the
    // download, decoder and bitmap queues. Report actual progress only.
    if (advance) i.onload = () => advance(0.5);
    i.src = attempt ? `${url}&try=${attempt}` : url;
    await i.decode();
    signal?.throwIfAborted();
    advance?.(0.75);
    const image = await createImageBitmap(i, { imageOrientation: 'none', colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    if (signal?.aborted) { image.close(); throw signal.reason; }
    return image;
  } finally {
    if (advance) i.onload = null;
    signal?.removeEventListener('abort', cancel);
  }
}
function pixels(b: ImageBitmap, w = b.width, h = b.height): Uint8ClampedArray {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  try {
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(b, 0, 0, w, h);
    return g.getImageData(0, 0, w, h).data;
  } finally {
    c.width = c.height = 0;
  }
}
export function texture(b: ImageBitmap, renderer: THREE.WebGLRenderer, sharp = 8): THREE.Texture {
  const t = new THREE.Texture(b as unknown as HTMLImageElement); t.flipY = false; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = Math.min(sharp, renderer.capabilities.getMaxAnisotropy()); t.needsUpdate = true; return letGo(t);
}

interface Meta { aspect: number; finds: number[]; glare?: [number, number]; ground?: { grid: [number, number]; lo: number; hi: number; lift: number; sheet: [number, number]; close?: string[] }; free?: { px: number; py: number; ox: number; turn: [number, number]; lo: number; hi: number; span: number } }
/** Smooth the first grey map so its 256 shades don't become terraces.
 * The weights separate by axis. Keep one row of exact vertical sums
 * (at most 9 × 255), then normalize only after the horizontal pass. */
function heights(px: Uint8ClampedArray, w: number, h: number, { lo, hi }: { lo: number; hi: number }, weights: number[]) {
  const radius = (weights.length - 1) / 2;
  const total = weights.reduce((a, b) => a + b) ** 2;
  const row = new Uint16Array(w + 2 * radius), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    row.fill(0);
    for (let k = 0; k < weights.length; k++) {
      const offset = Math.max(0, Math.min(h - 1, y + k - radius)) * w * 4;
      for (let x = 0; x < w; x++) row[x + radius] += px[offset + x * 4] * weights[k];
    }
    // Repeat the border just as we did for the top and bottom rows.
    row.fill(row[radius], 0, radius);
    row.fill(row[w + radius - 1], w + radius);
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let k = 0; k < weights.length; k++) sum += row[x + k] * weights[k];
      out[y * w + x] = lo + (sum / total / 255) * (hi - lo);
    }
  }
  return out;
}

/** The shape: two grey pictures one above the other. */
function reliefMap(shape: ImageBitmap, G: NonNullable<Meta['ground']>): Relief {
  const W = shape.width, H = shape.height / 2, px = pixels(shape), n = W * H;
  const deep = heights(px, W, H, G, [1, 2, 3, 2, 1]), edge = new Float32Array(n);
  for (let i = 0; i < n; i++) edge[i] = px[(n + i) * 4] / 255;
  return { nx: W - 1, ny: H - 1, deep, edge };
}

/** The eight maps of free.webp. */
function freeMap(b: ImageBitmap, F: NonNullable<Meta['free']>): FreeMap {
  const w = b.width, h = b.height / 8, n = w * h, px = pixels(b);
  const flat = heights(px, w, h, F, [1, 2, 1]), over = new Uint8Array(n * 4), gain = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 4; c++) over[i * 4 + c] = px[((1 + c) * n + i) * 4];
    for (let c = 0; c < 3; c++) gain[i * 4 + c] = px[((5 + c) * n + i) * 4];
  }
  return { px: F.px, py: F.py, ox: F.ox, turn: F.turn, w, h, flat, over, gain, span: F.span };
}
/** Of something that has no ground: the same thing over and over, side by side. */
const bare = (aspect: number): FreeMap => ({ px: 2 * aspect, py: 2, ox: 0, turn: [0, 0], w: 2, h: 2, flat: new Float32Array(4), over: new Uint8Array(16).fill(255), gain: new Uint8Array(16).fill(128), span: 1 });
export async function loadPlace(id: string, renderer: THREE.WebGLRenderer, onProgress: (k: number) => void = () => {}, crowds = false, signal?: AbortSignal): Promise<PlaceData> {
  const request = (name: string) => get(file(`${id}/${name}`), signal);
  const meta: Meta = await (await request('place.json')).json(), G = meta.ground, F = meta.free;
  signal?.throwIfAborted();
  // Include preparing the decoded maps. Their CPU work can be substantial
  // on a phone while the ship is still downloading in parallel.
  const total = 3 + Number(!!G) + (G?.lift ? 2 : 0) + Number(crowds) + Number(!!F) + Number(!!meta.glare);
  let done = 1;
  onProgress(done / total);
  // Promise.all rejects as soon as one file fails. Close both the images it
  // already has and any still being decoded when the picture is abandoned.
  let pending: Set<ImageBitmap> | null = new Set();
  const release = () => {
    if (!pending) return;
    for (const image of pending) image.close();
    pending = null;
  };
  // createImageBitmap cannot be aborted. Don't hold the rest of this
  // picture in memory until the last conversion or retry finishes.
  signal?.addEventListener('abort', release, { once: true });
  const bytes = async (name: string) => {
    const result = await (await request(name)).arrayBuffer();
    if (pending) onProgress(++done / total);
    return result;
  };
  const image = async (name: string) => {
    // A cache hit can decode before load fires. A retry can repeat both.
    let reached = 0;
    const advance = (k: number) => {
      if (!pending || k <= reached) return;
      done += k - reached;
      reached = k;
      onProgress(done / total);
    };
    const b = await bitmap(file(`${id}/${name}`), signal, advance);
    if (pending) pending.add(b); else b.close();
    advance(1);
    return b;
  };
  // Neither map goes to the GPU. Finish each as soon as it arrives, so
  // a slow star sheet doesn't hold the decoded maps or delay their work.
  const prepare = async <T>(name: string, read: (b: ImageBitmap) => T) => {
    const b = await image(name);
    if (!pending?.delete(b)) return null;
    try { return read(b); } finally { b.close(); }
  };
  try {
    const [all, shape, cuts, rows, stars, more, cells] = await Promise.all([
      image(G ? 'ground.webp' : 'gas.webp'),
      G ? prepare('relief.webp', b => reliefMap(b, G)) : null,
      G?.lift ? image('lift.webp') : null,
      G?.lift ? bytes('lift.bin') : null,
      crowds ? bytes('found/stars.bin') : null,
      F ? prepare('free.webp', b => freeMap(b, F)) : null,
      meta.glare ? bytes('glare.bin') : null,
    ]);
    signal?.throwIfAborted();
    const tw = 48, th = Math.round(48 / meta.aspect), tp = pixels(all, tw, th), tint = { w: tw, h: th, rgb: new Float32Array(tw * th * 3) };
    for (let i = 0; i < tw * th; i++) for (let c = 0; c < 3; c++) tint.rgb[i * 3 + c] = (tp[i * 4 + c] / 255) ** 2;

    const relief = shape ?? { nx: 1, ny: 1, deep: new Float32Array(4), edge: new Float32Array(4).fill(1) };
    const glare = meta.glare && cells ? { n: meta.glare[0], t: meta.glare[1], cells: new Uint8Array(cells) } : undefined;
    const data: PlaceData = { id, aspect: meta.aspect, picture: texture(all, renderer), grid: G?.grid ?? [1, 1], relief, lo: G?.lo ?? -0.9, hi: G?.hi ?? 0.2, cuts: G && cuts && rows ? { n: G.lift, rows: new Float32Array(rows), sheet: texture(cuts, renderer), size: G.sheet } : null, glare, finds: meta.finds, close: G?.close ?? [], tint, stars: stars && new Uint16Array(stars), free: more ?? (meta.glare ? bare(meta.aspect) : null) };
    onProgress(1);
    signal?.throwIfAborted();
    // Only these two images have been handed to the renderer. letGo owns them now.
    pending.delete(all);
    if (cuts) pending.delete(cuts);
    return data;
  } finally {
    signal?.removeEventListener('abort', release);
    release();
  }
}
