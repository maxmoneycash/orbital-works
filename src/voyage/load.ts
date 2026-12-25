/** Fetch one of Roman's pictures as the parts a place is built from (scripts/voyage makes them). */
import * as THREE from 'three';
import type { GasMaps } from './gas';
import type { GlareCells } from './glare';

export interface StarList { n: number; /** x, y across the picture (0..1, y up), z in half heights. */ at: Float32Array; /** The star's own colour, 0..1. */ color: Uint8Array; /** Light, in the picture's units. */ flux: Float32Array }
/** Rows of ten: x, y, z; half width as a fraction of the picture's; the disc's lean (2); its cell in the atlas (3); 1 for a disc. */
export interface GalaxyList { n: number; rows: Float32Array; atlas: THREE.Texture; size: [number, number] }
export interface PlaceData extends GasMaps { id: string; stars: StarList; galaxies?: GalaxyList; glare?: GlareCells; finds: number[]; /** 32 pixels of the gas across, for lighting the ship by where it is. */ tint: { w: number; h: number; rgb: Float32Array }; /** How far back the gas is, coarsely, for the ship to keep in front of it; and how much there is. */ floor: { w: number; h: number; back: Float32Array; much: Float32Array } }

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

/** Ten bytes a star: x, y, z; its colour; how bright. */
export function starList(buf: ArrayBuffer, n = Math.floor(buf.byteLength / 10)): StarList {
  const v = new DataView(buf), at = new Float32Array(n * 3), color = new Uint8Array(n * 3), flux = new Float32Array(n);
  for (let i = 0, o = 0; i < n; i++, o += 10) {
    at[i * 3] = v.getUint16(o, true) / 65535; at[i * 3 + 1] = v.getUint16(o + 2, true) / 65535; at[i * 3 + 2] = (v.getUint16(o + 4, true) / 65535) * 5 - 2;
    color[i * 3] = v.getUint8(o + 6); color[i * 3 + 1] = v.getUint8(o + 7); color[i * 3 + 2] = v.getUint8(o + 8); flux[i] = 2 ** ((v.getUint8(o + 9) - 80) / 16);
  }
  return { n, at, color, flux };
}
/** What there is of a find close by: Roman's full-size picture of its clouds, and the stars the whole picture was too coarse for. */
export async function loadNear(place: string, id: string): Promise<{ image: ImageBitmap; stars: StarList }> {
  const [image, buf] = await Promise.all([bitmap(file(`${place}/${id}-near.webp`)), get(file(`${place}/${id}-stars.bin`)).then((r) => r.arrayBuffer())]), stars = starList(buf);
  // It is a square of the sky; seen from the side a square of stars is a box. They thin out toward its edge instead, one by one.
  let [l, r, t, b] = [1, 0, 1, 0]; for (let i = 0; i < stars.n; i++) { const x = stars.at[i * 3], y = stars.at[i * 3 + 1]; l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); b = Math.max(b, y); }
  for (let i = 0; i < stars.n; i++) { const q = Math.hypot((stars.at[i * 3] - (l + r) / 2) / (r - l || 1), (stars.at[i * 3 + 1] - (t + b) / 2) / (b - t || 1)) * 2, toss = Math.abs(Math.sin(i * 91.7) * 4375.85) % 1; if (q > 0.45 + 0.6 * toss) stars.flux[i] = 0; }
  return { image, stars };
}

export async function loadPlace(id: string, renderer: THREE.WebGLRenderer, onProgress: (k: number) => void = () => {}): Promise<PlaceData> {
  let done = 0; const step = <T>(p: Promise<T>) => p.then((v) => { onProgress(++done / 4); return v; });
  const at = (name: string) => file(`${id}/${name}`);
  const [meta, gasBmp, formBmp, starBuf] = await Promise.all([
    step(get(at('place.json')).then((r) => r.json() as Promise<{ aspect: number; lo: number; hi: number; stars: number; finds: number[]; galaxies?: number; atlas?: [number, number]; thick?: number; soft?: number; glare?: [number, number] }>)),
    step(bitmap(at('gas.webp'))), step(bitmap(at('form.webp'))), step(get(at('stars.bin')).then((r) => r.arrayBuffer())),
  ]);
  const tw = 48, th = Math.round(48 / meta.aspect), tp = pixels(gasBmp, tw, th), tint = { w: tw, h: th, rgb: new Float32Array(tw * th * 3) };
  for (let i = 0; i < tw * th; i++) for (let c = 0; c < 3; c++) tint.rgb[i * 3 + c] = (tp[i * 4 + c] / 255) ** 2;

  const gas = new THREE.Texture(gasBmp as unknown as HTMLImageElement);
  gas.flipY = false; gas.generateMipmaps = true; gas.minFilter = THREE.LinearMipmapLinearFilter; gas.magFilter = THREE.LinearFilter; gas.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy()); gas.needsUpdate = true; letGo(gas);

  // Five grey pictures one above the other: depth, thickness, amount; then the dust in front: depth, amount. Depth is smoothed as numbers, so that 256 greys are not 256 terraces.
  const w = formBmp.width, h = formBmp.height / 5, px = pixels(formBmp), half = new Uint16Array(w * h * 4), to = THREE.DataUtils.toHalfFloat;
  formBmp.close();
  const g = (t: number, x: number, y: number) => px[((t * h + Math.min(h - 1, Math.max(0, y))) * w + Math.min(w - 1, Math.max(0, x))) * 4];
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
    const d = (g(0, x, y) * 4 + (g(0, x - 1, y) + g(0, x + 1, y) + g(0, x, y - 1) + g(0, x, y + 1)) * 2 + g(0, x - 1, y - 1) + g(0, x + 1, y - 1) + g(0, x - 1, y + 1) + g(0, x + 1, y + 1)) / 16;
    half[i] = to(d / 255); half[i + 1] = to(g(1, x, y) / 255); half[i + 2] = to(g(2, x, y) / 255); half[i + 3] = to(1);
  }
  // How steep the surface is, as the cosine it is seen at (the steepest nearby, so that no step jumps through a wall), and which way it falls.
  const D = (x: number, y: number) => D0[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))], cos = new Float32Array(w * h), D0 = new Float32Array(w * h), more = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) D0[i] = THREE.DataUtils.fromHalfFloat(half[i * 4]);
  const k = ((meta.hi - meta.lo) * h) / 12;
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
    const gx = (D(x + 3, y) - D(x - 3, y)) * k, gy = -(D(x, y + 3) - D(x, y - 3)) * k, l = Math.hypot(gx, gy), u = l > 1e-3 ? Math.min(1, l * 1.2) / l : 0; cos[i] = 1 / Math.sqrt(1 + l * l);
    more[i * 4] = 127.5 + 127.5 * gx * u; more[i * 4 + 1] = 127.5 + 127.5 * gy * u; more[i * 4 + 2] = g(3, x, y); more[i * 4 + 3] = g(4, x, y);
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let m = 1; for (const [a, b] of [[0, 0], [5, 0], [-5, 0], [0, 5], [0, -5], [4, 4], [-4, 4], [4, -4], [-4, -4]]) m = Math.min(m, cos[Math.min(h - 1, Math.max(0, y + b)) * w + Math.min(w - 1, Math.max(0, x + a))]); half[(y * w + x) * 4 + 3] = to(m); }
  const moreT = new THREE.DataTexture(more, w, h, THREE.RGBAFormat); moreT.minFilter = moreT.magFilter = THREE.LinearFilter; moreT.needsUpdate = true;
  const fw = Math.min(192, w), fh = Math.max(2, Math.round((fw * h) / w)), floor = { w: fw, h: fh, back: new Float32Array(fw * fh), much: new Float32Array(fw * fh) };
  for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++) { const a = Math.floor((x + 0.5) * w / fw), b = Math.floor((y + 0.5) * h / fh); floor.back[y * fw + x] = meta.lo + (g(0, a, b) / 255) * (meta.hi - meta.lo); floor.much[y * fw + x] = g(2, a, b) / 255; }
  const form = new THREE.DataTexture(half, w, h, THREE.RGBAFormat, THREE.HalfFloatType); form.magFilter = THREE.LinearFilter; form.minFilter = THREE.LinearMipmapLinearFilter; form.generateMipmaps = true; form.needsUpdate = true;

  let galaxies: GalaxyList | undefined;
  if (meta.galaxies && meta.atlas) {
    const [rows, bmp] = await Promise.all([get(at('galaxies.bin')).then((r) => r.arrayBuffer()), bitmap(at('atlas.webp'))]);
    const atlas = new THREE.Texture(bmp as unknown as HTMLImageElement); atlas.flipY = false; atlas.minFilter = THREE.LinearMipmapLinearFilter; atlas.magFilter = THREE.LinearFilter; atlas.anisotropy = 4; atlas.needsUpdate = true; letGo(atlas);
    galaxies = { n: meta.galaxies, rows: new Float32Array(rows), atlas, size: meta.atlas };
  }
  const glare = meta.glare ? { n: meta.glare[0], t: meta.glare[1], cells: new Uint8Array(await (await get(at('glare.bin'))).arrayBuffer()) } : undefined;
  return { id, floor, galaxies, glare, gas, form, more: moreT, aspect: meta.aspect, lo: meta.lo, hi: meta.hi, thick: meta.thick ?? 0.2, soft: meta.soft ?? 0, finds: meta.finds, stars: starList(starBuf, meta.stars), tint };
}
