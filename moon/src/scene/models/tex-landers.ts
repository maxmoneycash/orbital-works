import * as THREE from 'three';
import { hash3, mulberry32, periodicFbm, periodicNoise, smoothstep } from '../noise';

/**
 * Procedural textures for the three landers: crumpled foil, quilted blankets, shield panels, solar
 * cells, carbon-fibre weave, a swatch palette for small hardware and a decal atlas.
 * All seeded, all built once and shared between landers.
 */

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return { c, ctx: c.getContext('2d')! };
}

function canvasTexture(c: HTMLCanvasElement, repeat: boolean, anisotropy = 8): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = anisotropy;
  return t;
}

function dataTexture(data: Uint8Array, w: number, h: number, srgb: boolean, anisotropy = 8): THREE.DataTexture {
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  return t;
}

const byte = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);

/** Writes the unit normal of a surface with slopes (sx, sy) at texel `i`. */
function putNormal(out: Uint8Array, i: number, sx: number, sy: number) {
  const inv = 1 / Math.sqrt(sx * sx + sy * sy + 1);
  out[i * 4] = byte((-sx * inv * 0.5 + 0.5) * 255);
  out[i * 4 + 1] = byte((-sy * inv * 0.5 + 0.5) * 255);
  out[i * 4 + 2] = byte((inv * 0.5 + 0.5) * 255);
  out[i * 4 + 3] = 255;
}

function normalsFromHeight(heights: Float32Array, w: number, h: number, strength: number): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const up = ((y + 1) % h) * w;
    const dn = ((y - 1 + h) % h) * w;
    for (let x = 0; x < w; x++) {
      const sx = heights[y * w + ((x + 1) % w)] - heights[y * w + ((x - 1 + w) % w)];
      putNormal(out, y * w + x, sx * strength, (heights[up + x] - heights[dn + x]) * strength);
    }
  }
  return out;
}

export interface SkinMaps {
  map: THREE.Texture;
  normalMap: THREE.Texture;
}

// ---------------------------------------------------------------------------
// Crumpled foil

interface Facet {
  sx: number;
  sy: number;
  tone: number;
}

/**
 * One scale of creases: a periodic Voronoi diagram whose cells are flat facets with random tilts,
 * blended only right at the crease. This is what makes foil glitter in patches instead of rippling.
 * Odd rows are shifted by half a cell so creases never line up into a long straight edge; `cells`
 * must be even for that to wrap.
 */
function facetLayer(cells: number, seed: number, tilt: number, crease: number) {
  const n = cells * cells;
  const px = new Float32Array(n);
  const py = new Float32Array(n);
  const sx = new Float32Array(n);
  const sy = new Float32Array(n);
  const tone = new Float32Array(n);
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      const k = j * cells + i;
      // Jitter is limited so the nearest site always lies within the 3 × 3 cells searched below.
      px[k] = i + 0.2 + hash3(i, j, seed) * 0.6;
      py[k] = j + 0.2 + hash3(i, j, seed + 1) * 0.6;
      const a = hash3(i, j, seed + 2) * Math.PI * 2;
      const t = Math.sqrt(hash3(i, j, seed + 3)) * tilt;
      sx[k] = Math.cos(a) * t;
      sy[k] = Math.sin(a) * t;
      tone[k] = hash3(i, j, seed + 4) - 0.5;
    }
  }
  return (u: number, v: number, out: Facet) => {
    const x = u * cells;
    const y = v * cells;
    const yi = Math.floor(y);
    let d1 = 1e9;
    let d2 = 1e9;
    let k1 = 0;
    let k2 = 0;
    for (let dj = -1; dj <= 1; dj++) {
      const j = yi + dj;
      const jw = ((j % cells) + cells) % cells;
      const xr = x - (jw % 2) * 0.5;
      const xi = Math.floor(xr);
      for (let di = -1; di <= 1; di++) {
        const i = xi + di;
        const iw = ((i % cells) + cells) % cells;
        const k = jw * cells + iw;
        const ex = px[k] + i - iw - xr;
        const ey = py[k] + j - jw - y;
        const d = ex * ex + ey * ey;
        if (d < d1) {
          d2 = d1;
          k2 = k1;
          d1 = d;
          k1 = k;
        } else if (d < d2) {
          d2 = d;
          k2 = k;
        }
      }
    }
    const w = 0.5 + 0.5 * smoothstep(0, crease, Math.sqrt(d2) - Math.sqrt(d1));
    out.sx += sx[k1] * w + sx[k2] * (1 - w);
    out.sy += sy[k1] * w + sy[k2] * (1 - w);
    out.tone += tone[k1] * w + tone[k2] * (1 - w);
  };
}

let foil: SkinMaps | null = null;
/**
 * Crumpled metallised film: flat facets at three scales over ridged folds, so highlights break into
 * sharp-edged patches. The map is a near-neutral tone sheet, so one pair serves every foil colour.
 */
export function crumpledFoilMaps(): SkinMaps {
  if (foil) return foil;
  const S = 512;
  const big = facetLayer(4, 11, 0.24, 0.3);
  const mid = facetLayer(10, 23, 0.2, 0.12);
  const fine = facetLayer(24, 37, 0.08, 0.2);
  const heights = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const v = y / S;
      // |noise| is smooth except at its zero crossings, where the slope flips: a folded crease.
      const bend = periodicNoise(u * 12, v * 12, 12, 98) * 0.35;
      const a = periodicNoise(u * 5 + bend, v * 5, 5, 95);
      const b = periodicNoise(u * 11 + a * 0.8, v * 11, 11, 96);
      const c = periodicNoise(u * 24, v * 24 + b * 0.7, 24, 97);
      heights[y * S + x] = -Math.abs(a) * 15 - Math.abs(b) * 6.5 - Math.abs(c) * 1.9;
    }
  }
  const normal = new Uint8Array(S * S * 4);
  const map = new Uint8Array(S * S * 4);
  const f: Facet = { sx: 0, sy: 0, tone: 0 };
  for (let y = 0; y < S; y++) {
    const up = ((y + 1) % S) * S;
    const dn = ((y - 1 + S) % S) * S;
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const v = y / S;
      // Warp the lattice so creases bend instead of running dead straight between cells.
      const wu = u + periodicNoise(u * 6, v * 6, 6, 91) * 0.05;
      const wv = v + periodicNoise(u * 6, v * 6, 6, 92) * 0.05;
      f.sx = f.sy = f.tone = 0;
      big(wu, wv, f);
      mid(wu, wv, f);
      fine(u, v, f);
      const i = y * S + x;
      const cx = heights[y * S + ((x + 1) % S)] - heights[y * S + ((x - 1 + S) % S)];
      const cy = heights[up + x] - heights[dn + x];
      putNormal(normal, i, f.sx + cx, f.sy + cy);
      const g = 226 + f.tone * 12;
      map[i * 4] = byte(g + 3);
      map[i * 4 + 1] = byte(g);
      map[i * 4 + 2] = byte(g - 4);
      map[i * 4 + 3] = 255;
    }
  }
  foil = { map: dataTexture(map, S, S, true), normalMap: dataTexture(normal, S, S, false) };
  return foil;
}

// ---------------------------------------------------------------------------
// White blankets, shield panels, carbon fibre

let blanket: SkinMaps | null = null;
/** White beta-cloth blanket, one tile = 1 m: soft wrinkles gathered along two fine stitched seams. */
export function blanketMaps(): SkinMaps {
  if (blanket) return blanket;
  const S = 384;
  const heights = new Float32Array(S * S);
  const map = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const v = y / S;
      const eu = Math.min(u, 1 - u);
      const ev = Math.min(v, 1 - v);
      const edge = Math.min(eu, ev);
      // Broad slack folds with soft ridges; the cloth puckers only close to a seam.
      const fold = Math.abs(periodicNoise(u * 3, v * 3, 3, 400));
      const crease = Math.abs(periodicNoise(u * 8, v * 8, 8, 401));
      const gather = Math.exp(-edge * 26);
      const pucker = periodicNoise(eu < ev ? 0.5 : u * 28, eu < ev ? v * 28 : 0.5, 28, 410) * gather;
      const seam = Math.exp(-(edge * edge) / 0.00003);
      heights[y * S + x] = -fold * 3.2 - crease * 1 - gather * 1.2 + pucker * 1.8 - seam * 0.8;
      const g = 236 - seam * 26 - gather * 5 - crease * 6 + periodicFbm(u * 6, v * 6, 6, 3, 402) * 9;
      const i = (y * S + x) * 4;
      map[i] = byte(g);
      map[i + 1] = byte(g * 0.995);
      map[i + 2] = byte(g * 0.975);
      map[i + 3] = 255;
    }
  }
  blanket = {
    map: dataTexture(map, S, S, true),
    normalMap: dataTexture(normalsFromHeight(heights, S, S, 0.55), S, S, false),
  };
  return blanket;
}

let shield: SkinMaps | null = null;
/**
 * Painted aluminium shield panels, one tile = 4 m wide × 2 m tall: two rows of large panels on a
 * common grid with a real groove in the normal map, countersunk fasteners along every edge and slight tone differences.
 */
export function shieldPanelMaps(): SkinMaps {
  if (shield) return shield;
  const W = 1024;
  const H = 512;
  const FASTENER_PITCH = 0.25;
  const rowEdges = [0, 0.5, 1];
  const colEdges = [
    [0, 0.5],
    [0, 0.5, 0.68],
  ];
  const heights = new Float32Array(W * H);
  const map = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    const v = y / H;
    let row = 0;
    while (v >= rowEdges[row + 1]) row++;
    const dv = Math.min(v - rowEdges[row], rowEdges[row + 1] - v) * 2;
    const cols = colEdges[row];
    for (let x = 0; x < W; x++) {
      const u = x / W;
      let col = cols.length - 1;
      for (let c = 0; c < cols.length; c++) if (u >= cols[c]) col = c;
      if (u < cols[0]) col = cols.length - 1;
      const left = cols[col];
      const right = cols[(col + 1) % cols.length];
      const du = Math.min((u - left + 1) % 1, (right - u + 1) % 1) * 4;
      const edge = Math.min(du, dv);
      const groove = 1 - smoothstep(0.003, 0.009, edge);
      const along = du < dv ? v * 2 : u * 4;
      const pitch = Math.abs(((along / FASTENER_PITCH) % 1) - 0.5) * FASTENER_PITCH;
      const bolt = 1 - smoothstep(0.004, 0.008, Math.hypot(pitch, edge - 0.035));
      const stain = periodicFbm(u * 12, v * 12, 12, 4, 500);
      heights[y * W + x] = -groove * 1.6 - bolt * 0.7 + stain * 0.12;
      const tone = (hash3(col, row, 61) - 0.5) * 14;
      const g = 234 + tone - groove * 84 - bolt * 34 + stain * 11;
      const i = (y * W + x) * 4;
      map[i] = byte(g);
      map[i + 1] = byte(g);
      map[i + 2] = byte(g * 0.985);
      map[i + 3] = 255;
    }
  }
  shield = {
    map: dataTexture(map, W, H, true),
    normalMap: dataTexture(normalsFromHeight(heights, W, H, 0.9), W, H, false),
  };
  return shield;
}

let carbon: THREE.Texture | null = null;
/** Twill carbon-fibre laminate, one tile = 0.25 m, with faint resin mottling. */
export function carbonTexture(): THREE.Texture {
  if (carbon) return carbon;
  const S = 128;
  const TOWS = 16;
  const data = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const tx = (x / S) * TOWS;
      const ty = (y / S) * TOWS;
      const warp = (Math.floor(tx) + Math.floor(ty)) % 4 < 2;
      const across = warp ? tx % 1 : ty % 1;
      const sheen = Math.sin(across * Math.PI);
      const g = (warp ? 150 : 104) + sheen * 38 + periodicFbm((x / S) * 4, (y / S) * 4, 4, 3, 71) * 34;
      const i = (y * S + x) * 4;
      data[i] = byte(g);
      data[i + 1] = byte(g * 1.01);
      data[i + 2] = byte(g * 1.04);
      data[i + 3] = 255;
    }
  }
  carbon = dataTexture(data, S, S, true);
  return carbon;
}

// ---------------------------------------------------------------------------
// Solar cells

export interface CellSpec {
  /** Cells across and down one texture tile. */
  cols: number;
  rows: number;
  /** Cell colours (top-left → bottom-right gradient) and the substrate that shows between them. */
  from: string;
  to: string;
  gap: string;
  /** Gap width as a fraction of a cell. */
  gapWidth: number;
  /** Vertical bus bars per cell. */
  buses: number;
}

const cellCache = new Map<string, THREE.Texture>();
/** Tileable solar-cell sheet with clipped cell corners, bus bars and slight cell-to-cell mismatch. */
export function cellTexture(spec: CellSpec): THREE.Texture {
  const key = JSON.stringify(spec);
  const hit = cellCache.get(key);
  if (hit) return hit;
  const S = 512;
  const { c, ctx } = canvas(S, S);
  const rand = mulberry32(2203);
  ctx.fillStyle = spec.gap;
  ctx.fillRect(0, 0, S, S);
  const cw = S / spec.cols;
  const ch = S / spec.rows;
  const gap = Math.min(cw, ch) * spec.gapWidth;
  const clip = Math.min(cw, ch) * 0.1;
  for (let j = 0; j < spec.rows; j++) {
    for (let i = 0; i < spec.cols; i++) {
      const x0 = i * cw + gap / 2;
      const y0 = j * ch + gap / 2;
      const w = cw - gap;
      const h = ch - gap;
      const g = ctx.createLinearGradient(x0, y0, x0 + w, y0 + h);
      g.addColorStop(0, spec.from);
      g.addColorStop(1, spec.to);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(x0 + clip, y0);
      ctx.lineTo(x0 + w - clip, y0);
      ctx.lineTo(x0 + w, y0 + clip);
      ctx.lineTo(x0 + w, y0 + h);
      ctx.lineTo(x0, y0 + h);
      ctx.lineTo(x0, y0 + clip);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = `rgba(255,255,255,${(rand() * 0.07).toFixed(3)})`;
      ctx.fill();
      ctx.fillStyle = 'rgba(205,212,224,0.38)';
      for (let k = 1; k <= spec.buses; k++) ctx.fillRect(x0 + (w * k) / (spec.buses + 1) - 0.6, y0, 1.2, h);
    }
  }
  const t = canvasTexture(c, true);
  cellCache.set(key, t);
  return t;
}

// ---------------------------------------------------------------------------
// Swatch palette: many small parts, one material

interface Finish {
  color: number;
  metalness: number;
  roughness: number;
}

const SWATCHES = {
  silver: { color: 0x9b9fa4, metalness: 0.78, roughness: 0.56 },
  steel: { color: 0x6f737a, metalness: 0.8, roughness: 0.52 },
  darkSteel: { color: 0x3b3d42, metalness: 0.8, roughness: 0.48 },
  white: { color: 0xb2b4b6, metalness: 0.02, roughness: 0.62 },
  grey: { color: 0x7d8084, metalness: 0.1, roughness: 0.6 },
  black: { color: 0x141518, metalness: 0, roughness: 0.92 },
  carbon: { color: 0x26282c, metalness: 0.25, roughness: 0.4 },
  lens: { color: 0x080a10, metalness: 0.4, roughness: 0.08 },
  copper: { color: 0xb8693a, metalness: 0.92, roughness: 0.36 },
  kapton: { color: 0xc27a24, metalness: 0.55, roughness: 0.4 },
  gold: { color: 0xbb9350, metalness: 0.86, roughness: 0.44 },
  bronze: { color: 0x7a5136, metalness: 0.8, roughness: 0.46 },
  blue: { color: 0x1f3f9c, metalness: 0.05, roughness: 0.5 },
  red: { color: 0xa82a22, metalness: 0.05, roughness: 0.55 },
  yellow: { color: 0xc99a18, metalness: 0.05, roughness: 0.55 },
  dust: { color: 0x8f8a82, metalness: 0.15, roughness: 0.92 },
} satisfies Record<string, Finish>;

export type Swatch = keyof typeof SWATCHES;

const SWATCH_NAMES = Object.keys(SWATCHES) as Swatch[];
const PALETTE_CELLS = 4;
const CELL_TEXELS = 8;

let palette: { map: THREE.DataTexture; surface: THREE.DataTexture } | null = null;
/** 16 swatches of 8 × 8 texels; each texel is a slightly different batch of the same finish. */
export function paletteMaps() {
  if (palette) return palette;
  const S = PALETTE_CELLS * CELL_TEXELS;
  const map = new Uint8Array(S * S * 4);
  const surface = new Uint8Array(S * S * 4);
  const rand = mulberry32(5150);
  SWATCH_NAMES.forEach((name, k) => {
    const s: Finish = SWATCHES[name];
    const x0 = (k % PALETTE_CELLS) * CELL_TEXELS;
    const y0 = Math.floor(k / PALETTE_CELLS) * CELL_TEXELS;
    for (let y = 0; y < CELL_TEXELS; y++) {
      for (let x = 0; x < CELL_TEXELS; x++) {
        const i = ((y0 + y) * S + x0 + x) * 4;
        const tone = 0.92 + rand() * 0.16;
        map[i] = byte(((s.color >> 16) & 255) * tone);
        map[i + 1] = byte(((s.color >> 8) & 255) * tone);
        map[i + 2] = byte((s.color & 255) * tone);
        map[i + 3] = 255;
        surface[i] = 255;
        surface[i + 1] = byte((s.roughness + (rand() - 0.5) * 0.08) * 255);
        surface[i + 2] = byte(s.metalness * 255);
        surface[i + 3] = 255;
      }
    }
  });
  const nearest = (t: THREE.DataTexture) => {
    t.magFilter = t.minFilter = THREE.NearestFilter;
    t.generateMipmaps = false;
    t.anisotropy = 1;
    return t;
  };
  palette = { map: nearest(dataTexture(map, S, S, true)), surface: nearest(dataTexture(surface, S, S, false)) };
  return palette;
}

/** Centre of one texel of a swatch; `pick` in [0, 1) chooses which. */
export function swatchUv(name: Swatch, pick: number): [number, number] {
  const k = SWATCH_NAMES.indexOf(name);
  const texel = Math.floor(pick * CELL_TEXELS * CELL_TEXELS);
  const x = (k % PALETTE_CELLS) * CELL_TEXELS + (texel % CELL_TEXELS);
  const y = Math.floor(k / PALETTE_CELLS) * CELL_TEXELS + Math.floor(texel / CELL_TEXELS);
  const S = PALETTE_CELLS * CELL_TEXELS;
  return [(x + 0.5) / S, (y + 0.5) / S];
}

// ---------------------------------------------------------------------------
// Decals

const ATLAS = 1024;

/** Pixel rectangles [x, y, w, h] in the decal atlas. */
const DECAL_RECTS = {
  flag: [4, 4, 380, 200],
  blueMoon: [4, 216, 620, 76],
  endurance: [4, 300, 620, 76],
  novaC: [4, 384, 400, 76],
  mark2: [416, 384, 280, 76],
  im4: [708, 384, 200, 76],
  hazard: [396, 4, 616, 44],
  cryoH2: [396, 60, 300, 140],
  cryoO2: [708, 60, 300, 140],
  noStep: [636, 216, 220, 76],
  keepClear: [636, 300, 372, 76],
  dataPlate: [256, 472, 200, 130],
  barcode: [468, 472, 220, 70],
  rescue: [700, 472, 300, 130],
  arrow: [868, 216, 76, 76],
} satisfies Record<string, [number, number, number, number]>;

export type DecalName = keyof typeof DECAL_RECTS;

/** UV rectangle (u0, v0, u1, v1) and aspect ratio of a decal. */
export function decalUv(name: DecalName) {
  const [x, y, w, h] = DECAL_RECTS[name];
  return { u0: x / ATLAS, v0: 1 - (y + h) / ATLAS, u1: (x + w) / ATLAS, v1: 1 - y / ATLAS, aspect: w / h };
}

const SANS = '"Arial Narrow", "Helvetica Neue", Arial, sans-serif';

function drawFlag(ctx: CanvasRenderingContext2D, [x, y, w, h]: readonly number[]) {
  for (let s = 0; s < 13; s++) {
    ctx.fillStyle = s % 2 === 0 ? '#a3242f' : '#d8d8d6';
    ctx.fillRect(x, y + (s * h) / 13, w, h / 13 + 0.5);
  }
  const cw = w * 0.4;
  const ch = (h * 7) / 13;
  ctx.fillStyle = '#2c3566';
  ctx.fillRect(x, y, cw, ch);
  ctx.fillStyle = '#dcdcda';
  for (let r = 0; r < 9; r++) {
    const n = r % 2 === 0 ? 6 : 5;
    for (let q = 0; q < n; q++) {
      ctx.beginPath();
      ctx.arc(x + (cw * (q + (r % 2 === 0 ? 0.5 : 1))) / 6, y + (ch * (r + 0.5)) / 9, h * 0.013, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function drawLabel(ctx: CanvasRenderingContext2D, name: DecalName, lines: string[], ink: string, plate?: string) {
  const [x, y, w, h] = DECAL_RECTS[name];
  if (plate) {
    ctx.fillStyle = plate;
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 4;
    ctx.strokeRect(x + 5, y + 5, w - 10, h - 10);
  }
  ctx.fillStyle = ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const lh = (h * (plate ? 0.78 : 1)) / lines.length;
  lines.forEach((line, i) => {
    ctx.font = `700 ${Math.floor(lh * 0.82)}px ${SANS}`;
    ctx.fillText(line, x + w / 2, y + h / 2 + (i - (lines.length - 1) / 2) * lh, w * (plate ? 0.88 : 0.98));
  });
}

function drawHazardStripes(ctx: CanvasRenderingContext2D, [x, y, w, h]: readonly number[]) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.fillStyle = '#c9a227';
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = '#1a1a1a';
  for (let sx = x - h; sx < x + w + h; sx += 56) {
    ctx.beginPath();
    ctx.moveTo(sx, y + h);
    ctx.lineTo(sx + 28, y + h);
    ctx.lineTo(sx + 28 + h, y);
    ctx.lineTo(sx + h, y);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function drawBarcode(ctx: CanvasRenderingContext2D, [x, y, w, h]: readonly number[]) {
  const rand = mulberry32(12);
  ctx.fillStyle = '#c6c7c5';
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = '#1c1d20';
  for (let bx = x + 10; bx < x + w - 12; ) {
    const bw = 2 + Math.floor(rand() * 5);
    ctx.fillRect(bx, y + 8, bw, h - 16);
    bx += bw + 2 + Math.floor(rand() * 5);
  }
}

function drawArrow(ctx: CanvasRenderingContext2D, [x, y, w, h]: readonly number[]) {
  ctx.fillStyle = '#33363b';
  ctx.beginPath();
  ctx.moveTo(x + w / 2, y + 4);
  ctx.lineTo(x + w - 8, y + h * 0.5);
  ctx.lineTo(x + w * 0.64, y + h * 0.5);
  ctx.lineTo(x + w * 0.64, y + h - 4);
  ctx.lineTo(x + w * 0.36, y + h - 4);
  ctx.lineTo(x + w * 0.36, y + h * 0.5);
  ctx.lineTo(x + 8, y + h * 0.5);
  ctx.closePath();
  ctx.fill();
}

let decals: THREE.Texture | null = null;
/** Transparent atlas with a flag, plain lettering and stencilled servicing labels. */
export function decalAtlas(): THREE.Texture {
  if (decals) return decals;
  const { c, ctx } = canvas(ATLAS, ATLAS);
  drawFlag(ctx, DECAL_RECTS.flag);
  drawHazardStripes(ctx, DECAL_RECTS.hazard);
  drawBarcode(ctx, DECAL_RECTS.barcode);
  drawArrow(ctx, DECAL_RECTS.arrow);
  const paleInk = '#d9d9d6';
  const greyInk = '#4a4d52';
  const caution = '#c9a227';
  const plate = '#cfcfcc';
  drawLabel(ctx, 'blueMoon', ['B L U E   M O O N'], greyInk);
  drawLabel(ctx, 'endurance', ['E N D U R A N C E'], '#17181b');
  drawLabel(ctx, 'novaC', ['NOVA-C'], paleInk);
  drawLabel(ctx, 'mark2', ['MK2'], '#17181b');
  drawLabel(ctx, 'im4', ['IM-4'], paleInk);
  drawLabel(ctx, 'cryoH2', ['CAUTION', 'CRYOGENIC LH2', 'VENT BEFORE SERVICE'], '#1a1a1a', caution);
  drawLabel(ctx, 'cryoO2', ['CAUTION', 'CRYOGENIC LO2', 'KEEP OIL FREE'], '#1a1a1a', caution);
  drawLabel(ctx, 'noStep', ['NO STEP'], '#a8322a', plate);
  drawLabel(ctx, 'keepClear', ['THRUSTER  KEEP CLEAR'], '#a8322a', plate);
  drawLabel(ctx, 'dataPlate', ['ASSY 7A-1142', 'S/N 0004', 'MASS 38.2 KG'], '#2b2d31', plate);
  drawLabel(ctx, 'rescue', ['HATCH RELEASE', 'TURN 90 DEG', 'PULL'], '#1a1a1a', caution);
  decals = canvasTexture(c, false);
  return decals;
}
