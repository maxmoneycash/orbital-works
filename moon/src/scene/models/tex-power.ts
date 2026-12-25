import * as THREE from 'three';
import { hash3, mulberry32, periodicFbm } from '../noise';

/**
 * Procedural textures of the two power assets: loose soil, heat-rejection panels, solar blankets and
 * one atlas that carries every paint colour, label and warning sign (so they all share a draw call).
 */

const clamp255 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return { c, g: c.getContext('2d')! };
}

function finish<T extends THREE.Texture>(t: T, srgb: boolean, repeat: boolean, anisotropy = 8): T {
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  return t;
}

const bytes = (data: Uint8Array, w: number, h: number) =>
  new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);

/** Tangent-space normal map from a tileable height field; row y maps to v = y / h. */
function normalFromHeights(heights: Float32Array, w: number, h: number, strength: number): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const up = ((y + 1) % h) * w;
    const down = ((y - 1 + h) % h) * w;
    for (let x = 0; x < w; x++) {
      const nx = -(heights[y * w + ((x + 1) % w)] - heights[y * w + ((x - 1 + w) % w)]) * strength;
      const ny = -(heights[up + x] - heights[down + x]) * strength;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + 1);
      const i = (y * w + x) * 4;
      out[i] = (nx * inv * 0.5 + 0.5) * 255;
      out[i + 1] = (ny * inv * 0.5 + 0.5) * 255;
      out[i + 2] = (inv * 0.5 + 0.5) * 255;
      out[i + 3] = 255;
    }
  }
  return out;
}

export interface MapPair {
  map: THREE.Texture;
  normalMap: THREE.Texture;
}

// ---------------------------------------------------------------------------
// Loose soil

/** Edge length in metres of one soil tile. */
export const SOIL_TILE = 2.6;

let soil: MapPair | null = null;
/** Freshly moved regolith: crumbly clods and grit over soft lumps. Tileable and neutral grey. */
export function soilMaps(): MapPair {
  if (soil) return soil;
  const S = 256;
  const heights = new Float32Array(S * S);
  const tone = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const v = periodicFbm((x / S) * 6, (y / S) * 6, 6, 5, 2203);
      heights[y * S + x] = v * 3.2;
      tone[y * S + x] = v * 0.12;
    }
  }
  const rand = mulberry32(2204);
  for (let k = 0; k < 900; k++) {
    const r = 0.8 + Math.pow(rand(), 5) * 5;
    const cx = rand() * S;
    const cy = rand() * S;
    const lift = r * (0.22 + rand() * 0.2);
    const turn = rand() * Math.PI * 2;
    const bright = 0.02 + rand() * 0.13;
    const reach = Math.ceil(r);
    for (let dy = -reach; dy <= reach; dy++) {
      for (let dx = -reach; dx <= reach; dx++) {
        // Clods are angular, so the outline is a wobbly triangle rather than a disc.
        const a = Math.atan2(dy, dx) + turn;
        const d = (Math.hypot(dx, dy) / r) * (1.16 + 0.16 * Math.sin(a * 3) + 0.1 * Math.sin(a * 5 + turn));
        if (d >= 1) continue;
        const i = ((Math.round(cy) + dy + S) % S) * S + ((Math.round(cx) + dx + S) % S);
        const f = Math.min(1, (1 - d) * 1.7);
        heights[i] += lift * f;
        tone[i] += bright * f;
      }
    }
  }
  const map = new Uint8Array(S * S * 4);
  for (let i = 0; i < S * S; i++) {
    const g = clamp255((0.8 + tone[i] + (rand() - 0.5) * 0.05) * 255);
    map[i * 4] = map[i * 4 + 1] = map[i * 4 + 2] = g;
    map[i * 4 + 3] = 255;
  }
  soil = {
    map: finish(bytes(map, S, S), true, true),
    normalMap: finish(bytes(normalFromHeights(heights, S, S, 0.42), S, S), false, true, 4),
  };
  return soil;
}

// ---------------------------------------------------------------------------
// Radiators

let radiator: MapPair | null = null;
/**
 * One radiator panel in white thermal paint: 26 bonded heat pipes run up the panel between a feed and a
 * return manifold, three face sheets meet at riveted seams, and the paint has worn off the edges and aged
 * unevenly. Contrast is set so the frame, seams and manifolds still read from 60 m.
 */
export function radiatorPanelTextures(): MapPair {
  if (radiator) return radiator;
  const W = 512;
  const H = 256;
  const { c, g } = canvas(W, H);
  const rand = mulberry32(311);
  g.fillStyle = '#d9dad6';
  g.fillRect(0, 0, W, H);
  const PIPES = 26;
  for (let i = 0; i < PIPES; i++) {
    const x = ((i + 0.5) / PIPES) * W;
    // Pipes age at slightly different rates; the odd one has been repaired and shows bare primer.
    const l = 168 + Math.floor(rand() * 34);
    g.fillStyle = `rgba(${l},${l},${l - 6},0.9)`;
    g.fillRect(x - 5, 9, 10, H - 18);
    g.fillStyle = 'rgba(84,86,90,0.6)';
    g.fillRect(x + 4, 9, 2, H - 18);
  }
  // Blotchy ageing of the paint.
  for (let i = 0; i < 70; i++) {
    const r = 14 + rand() * 60;
    const x = rand() * W;
    const y = rand() * H;
    const blot = g.createRadialGradient(x, y, 0, x, y, r);
    const warm = rand() < 0.5;
    blot.addColorStop(0, warm ? 'rgba(150,132,100,0.16)' : 'rgba(118,121,127,0.15)');
    blot.addColorStop(1, 'rgba(160,160,160,0)');
    g.fillStyle = blot;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const dust = g.createLinearGradient(0, H, 0, H * 0.72);
  dust.addColorStop(0, 'rgba(112,104,92,0.42)');
  dust.addColorStop(1, 'rgba(120,112,100,0)');
  g.fillStyle = dust;
  g.fillRect(0, 0, W, H);
  // Face-sheet seams, close-out frame and rivets.
  g.fillStyle = 'rgba(58,62,68,0.9)';
  for (const u of [1 / 3, 2 / 3]) g.fillRect(u * W - 2, 0, 4, H);
  g.fillStyle = '#7d8187';
  g.fillRect(0, 0, W, 12);
  g.fillRect(0, H - 12, W, 12);
  g.fillRect(0, 0, 9, H);
  g.fillRect(W - 9, 0, 9, H);
  // Feed and return manifolds across the pipe ends.
  for (const y of [15, H - 31]) {
    g.fillStyle = '#b3b4b0';
    g.fillRect(9, y, W - 18, 16);
    g.fillStyle = 'rgba(70,74,80,0.75)';
    g.fillRect(9, y + 13, W - 18, 3);
  }
  // Paint chipped back to primer along the frame, where the folded stack rubbed on the way down.
  for (let i = 0; i < 90; i++) {
    const alongX = rand() < 0.7;
    const x = alongX ? rand() * W : rand() < 0.5 ? 9 : W - 15;
    const y = alongX ? (rand() < 0.5 ? 12 + rand() * 5 : H - 17 - rand() * 5) : rand() * H;
    g.fillStyle = rand() < 0.6 ? 'rgba(98,100,98,0.75)' : 'rgba(136,124,98,0.7)';
    g.fillRect(x, y, 2 + rand() * (alongX ? 12 : 4), 1.5 + rand() * (alongX ? 3 : 10));
  }
  g.fillStyle = 'rgba(58,62,68,0.85)';
  for (let x = 12; x < W; x += 20) {
    g.fillRect(x, 3, 2.4, 2.4);
    g.fillRect(x, H - 5.5, 2.4, 2.4);
  }
  for (let y = 14; y < H; y += 20) {
    for (const x of [2.5, W - 5, W / 3 - 6, W / 3 + 4, (2 * W) / 3 - 6, (2 * W) / 3 + 4]) g.fillRect(x, y, 2.2, 2.2);
  }

  const heights = new Float32Array(W * H);
  for (let x = 0; x < W; x++) {
    const p = Math.abs((((x / W) * PIPES) % 1) - 0.5) * 2;
    const pipe = Math.sqrt(Math.max(0, 1 - (p / 0.42) ** 2)) * 2.4;
    const seam = Math.min(Math.abs(x - W / 3), Math.abs(x - (2 * W) / 3)) < 1.5 ? -2 : 0;
    // Slight oil-canning between the pipes keeps the sheet from looking computer-flat.
    const wave = Math.sin((x / W) * 37) * 0.5;
    for (let y = 0; y < H; y++) {
      const frame = x < 9 || x > W - 10 || y < 12 || y > H - 13;
      const manifold = !frame && (y < 31 || y > H - 32);
      heights[y * W + x] = frame ? 1.6 : manifold ? 3.4 : pipe + seam + wave * Math.sin((y / H) * 9 + x * 0.02);
    }
  }
  radiator = {
    map: finish(new THREE.CanvasTexture(c), true, false),
    normalMap: finish(bytes(normalFromHeights(heights, W, H, 0.35), W, H), false, false, 4),
  };
  return radiator;
}

// ---------------------------------------------------------------------------
// Solar blankets

/** Edge length in metres of one blanket tile (5 × 10 cells of 12 × 6 cm). */
export const BLANKET_TILE = 0.6;

let cells: THREE.Texture | null = null;
/** Front of a flexible blanket: near-black triple-junction cells with clipped corners and silver contacts. */
export function solarCellFront(): THREE.Texture {
  if (cells) return cells;
  const S = 512;
  const { c, g } = canvas(S, S);
  const cols = 5;
  const rows = 10;
  const cw = S / cols;
  const ch = S / rows;
  g.fillStyle = '#221c16';
  g.fillRect(0, 0, S, S);
  for (let r = 0; r < rows; r++) {
    for (let q = 0; q < cols; q++) {
      const x = q * cw + 2;
      const y = r * ch + 2;
      const w = cw - 4;
      const h = ch - 4;
      const t = hash3(q, r, 91);
      const warm = hash3(q, r, 92);
      const base = 6 + t * 13;
      const grad = g.createLinearGradient(x, y, x + w, y + h);
      grad.addColorStop(0, `rgb(${base * 0.8 + warm * 4},${base + 5},${base + 24 + t * 10})`);
      grad.addColorStop(1, `rgb(${base * 0.55 + warm * 3},${base * 0.8 + 4},${base + 14 + t * 8})`);
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(x + 9, y);
      g.lineTo(x + w - 9, y);
      g.lineTo(x + w, y + 9);
      g.lineTo(x + w, y + h);
      g.lineTo(x, y + h);
      g.lineTo(x, y + 9);
      g.closePath();
      g.fill();
      // Hair-fine contact fingers, a bus bar and the interconnect tabs to the next cell.
      g.fillStyle = 'rgba(150,165,205,0.13)';
      for (let k = 6; k < w; k += 6) g.fillRect(x + k, y + 1, 1, h - 5);
      g.fillStyle = 'rgba(170,178,196,0.42)';
      g.fillRect(x, y + h - 3, w, 2);
      g.fillStyle = 'rgba(190,196,208,0.5)';
      for (const u of [0.2, 0.5, 0.8]) g.fillRect(x + w * u - 3, y + h - 2, 6, 6);
    }
  }
  cells = finish(new THREE.CanvasTexture(c), true, true, 16);
  return cells;
}

let backing: THREE.Texture | null = null;
/** Rear of the blanket: amber polyimide film with the cell shadows, tapes and flat harness runs. */
export function solarCellBack(): THREE.Texture {
  if (backing) return backing;
  const S = 256;
  const { c, g } = canvas(S, S);
  const rand = mulberry32(733);
  g.fillStyle = '#a0783c';
  g.fillRect(0, 0, S, S);
  const cw = S / 5;
  const ch = S / 10;
  for (let r = 0; r < 10; r++) {
    for (let q = 0; q < 5; q++) {
      const v = 92 + Math.floor(rand() * 18);
      g.fillStyle = `rgb(${v},${Math.floor(v * 0.72)},${Math.floor(v * 0.36)})`;
      g.fillRect(q * cw + 1.5, r * ch + 1.5, cw - 3, ch - 3);
    }
  }
  g.fillStyle = 'rgba(176,172,160,0.8)';
  g.fillRect(S * 0.1 - 4, 0, 8, S);
  g.fillRect(S * 0.9 - 3, 0, 6, S);
  g.fillStyle = 'rgba(40,30,18,0.5)';
  g.fillRect(S * 0.1 + 4, 0, 2, S);
  backing = finish(new THREE.CanvasTexture(c), true, true);
  return backing;
}

// ---------------------------------------------------------------------------
// Paint, labels and signs

/** Flat paint colours held by the atlas. */
export const SWATCHES = {
  white: '#cdcdc7',
  cream: '#bdb8a8',
  lightGrey: '#a3a6a8',
  grey: '#74777b',
  darkGrey: '#3e4146',
  black: '#17181b',
  red: '#a62a22',
  orange: '#c0601c',
  yellow: '#d6a51c',
  cable: '#c9c6bc',
  cableDark: '#2a2b2e',
  dusty: '#8b857a',
  bag: '#7b766b',
  hinge: '#4c4037',
} as const;

export type Swatch = keyof typeof SWATCHES;

const ATLAS_SIZE = 1024;
const SWATCH_PX = 64;

/** Label rectangles in atlas pixels: [x, y, w, h]. */
export const LABELS = {
  keepOut: [0, 64, 320, 416],
  highVoltage: [320, 64, 320, 208],
  hotSurface: [320, 272, 320, 208],
  lr1: [640, 64, 384, 128],
  control: [640, 192, 384, 96],
  hazard: [640, 288, 384, 64],
  connectors: [640, 352, 384, 256],
  trefoil: [0, 480, 256, 256],
  rps: [256, 480, 384, 192],
  pdu: [256, 672, 384, 96],
  lift: [640, 608, 192, 96],
  ground: [832, 608, 192, 96],
  tower1: [0, 768, 200, 96],
  tower2: [200, 768, 200, 96],
  tower3: [400, 768, 200, 96],
  tower4: [600, 768, 200, 96],
  tower5: [800, 768, 200, 96],
} as const;

export type Label = keyof typeof LABELS;

/** Texture coordinates of a paint colour. Each swatch grades from clean (`dust` 0) to dust-coated (1). */
export function swatchUV(name: Swatch, dust = 0): [number, number] {
  const i = Object.keys(SWATCHES).indexOf(name);
  const margin = 5;
  return [((i + 0.5) * SWATCH_PX) / ATLAS_SIZE, 1 - (margin + dust * (SWATCH_PX - 2 * margin)) / ATLAS_SIZE];
}

/** Texture rectangle of a label: [u0, v0, u1, v1] with v0 at the bottom edge. */
export function labelUV(name: Label): [number, number, number, number] {
  const [x, y, w, h] = LABELS[name];
  const S = ATLAS_SIZE;
  return [(x + 1) / S, 1 - (y + h - 1) / S, (x + w - 1) / S, 1 - (y + 1) / S];
}

const FONT = '"Arial Narrow", Arial, sans-serif';

function text(g: CanvasRenderingContext2D, s: string, x: number, y: number, px: number, color: string, maxWidth?: number) {
  g.fillStyle = color;
  g.font = `700 ${px}px ${FONT}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(s, x, y, maxWidth);
}

function plate(g: CanvasRenderingContext2D, name: Label, fill: string, border: string) {
  const [x, y, w, h] = LABELS[name];
  g.fillStyle = fill;
  g.fillRect(x, y, w, h);
  g.strokeStyle = border;
  g.lineWidth = 6;
  g.strokeRect(x + 8, y + 8, w - 16, h - 16);
  return { x, y, w, h, cx: x + w / 2, cy: y + h / 2 };
}

/** The ISO radiation symbol, centred at (x, y). */
function trefoil(g: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  g.fillStyle = color;
  for (let i = 0; i < 3; i++) {
    const a = -Math.PI / 2 + (i * Math.PI * 2) / 3 + Math.PI / 3;
    g.beginPath();
    g.arc(x, y, r, a - Math.PI / 6, a + Math.PI / 6);
    g.arc(x, y, r * 0.3, a + Math.PI / 6, a - Math.PI / 6, true);
    g.closePath();
    g.fill();
  }
  g.beginPath();
  g.arc(x, y, r * 0.2, 0, Math.PI * 2);
  g.fill();
}

function drawSigns(g: CanvasRenderingContext2D) {
  const INK = '#17181a';
  const AMBER = '#d9a91f';
  let p = plate(g, 'keepOut', AMBER, INK);
  trefoil(g, p.cx, p.y + 136, 96, INK);
  text(g, 'CAUTION', p.cx, p.y + 268, 50, INK);
  text(g, 'RADIATION AREA', p.cx, p.y + 318, 34, INK, p.w - 40);
  text(g, 'NO EVA PAST THIS POST', p.cx, p.y + 362, 24, INK, p.w - 40);

  p = plate(g, 'trefoil', AMBER, INK);
  trefoil(g, p.cx, p.cy, 88, INK);

  p = plate(g, 'highVoltage', '#e0ddd2', INK);
  g.fillStyle = '#b3261c';
  g.fillRect(p.x + 14, p.y + 14, p.w - 28, 62);
  text(g, 'DANGER', p.cx, p.y + 46, 48, '#efece2');
  text(g, 'HIGH VOLTAGE', p.cx, p.y + 114, 40, INK, p.w - 40);
  text(g, '2800 V DC', p.cx, p.y + 164, 38, INK);

  p = plate(g, 'hotSurface', AMBER, INK);
  text(g, 'HOT', p.cx, p.y + 78, 84, INK);
  text(g, 'SURFACE 400 K', p.cx, p.y + 152, 38, INK, p.w - 40);

  p = plate(g, 'lr1', '#dcdcd6', '#dcdcd6');
  text(g, 'LR-1', p.cx, p.cy, 112, INK);
  p = plate(g, 'control', '#dcdcd6', '#dcdcd6');
  text(g, 'POWER CONTROL', p.cx, p.cy, 48, INK, p.w - 30);
  p = plate(g, 'pdu', '#dcdcd6', '#dcdcd6');
  text(g, 'POWER DISTRIBUTION', p.cx, p.cy, 44, INK, p.w - 30);
  p = plate(g, 'lift', '#dcdcd6', '#a62a22');
  text(g, 'LIFT HERE', p.cx, p.cy, 36, '#a62a22');
  p = plate(g, 'ground', '#dcdcd6', '#33506e');
  text(g, 'BOND PT', p.cx, p.cy, 36, '#33506e');

  p = plate(g, 'rps', '#dcdcd6', INK);
  trefoil(g, p.x + 78, p.cy, 54, '#8c2a6a');
  text(g, 'RADIOISOTOPE', p.x + 256, p.cy - 28, 36, INK, 220);
  text(g, 'POWER SYSTEM', p.x + 256, p.cy + 20, 36, INK, 220);

  for (let i = 1; i <= 5; i++) {
    p = plate(g, `tower${i}` as Label, '#dcdcd6', '#dcdcd6');
    text(g, `SA-0${i}`, p.cx, p.cy, 66, INK);
  }

  const [hx, hy, hw, hh] = LABELS.hazard;
  g.save();
  g.beginPath();
  g.rect(hx, hy, hw, hh);
  g.clip();
  g.fillStyle = AMBER;
  g.fillRect(hx, hy, hw, hh);
  g.fillStyle = INK;
  for (let x = hx - hh; x < hx + hw; x += 48) {
    g.beginPath();
    g.moveTo(x, hy + hh);
    g.lineTo(x + 24, hy + hh);
    g.lineTo(x + 24 + hh, hy);
    g.lineTo(x + hh, hy);
    g.fill();
  }
  g.restore();
}

/** Connector bulkhead: rows of circular connectors with bayonet rings, dust caps and numbering. */
function drawConnectors(g: CanvasRenderingContext2D) {
  const [x0, y0, w, h] = LABELS.connectors;
  g.fillStyle = '#4b4f55';
  g.fillRect(x0, y0, w, h);
  g.fillStyle = '#9da2a8';
  for (let i = 0; i < 12; i++) {
    for (const y of [y0 + 8, y0 + h - 12]) g.fillRect(x0 + 10 + i * 33, y, 5, 5);
  }
  for (let r = 0; r < 2; r++) {
    for (let q = 0; q < 4; q++) {
      const cx = x0 + 54 + q * 92;
      const cy = y0 + 70 + r * 114;
      g.fillStyle = '#b4b8bc';
      g.beginPath();
      g.arc(cx, cy, 36, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = hash3(q, r, 5) < 0.4 ? '#a62a22' : '#24262a';
      g.beginPath();
      g.arc(cx, cy, 27, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#c9b27a';
      for (let k = 0; k < 7; k++) {
        const a = (k / 7) * Math.PI * 2;
        g.fillRect(cx + Math.cos(a) * 15 - 2, cy + Math.sin(a) * 15 - 2, 4, 4);
      }
      text(g, `J${r * 4 + q + 1}`, cx, cy + 47, 17, '#dcdcd6');
    }
  }
}

let atlas: THREE.Texture | null = null;
/** Every flat paint colour, label and sign used by the power assets. */
export function powerAtlas(): THREE.Texture {
  if (atlas) return atlas;
  const { c, g } = canvas(ATLAS_SIZE, ATLAS_SIZE);
  g.fillStyle = '#74777b';
  g.fillRect(0, 0, ATLAS_SIZE, ATLAS_SIZE);
  Object.values(SWATCHES).forEach((color, i) => {
    g.fillStyle = color;
    g.fillRect(i * SWATCH_PX, 0, SWATCH_PX, SWATCH_PX);
    const dust = g.createLinearGradient(0, 6, 0, SWATCH_PX - 6);
    dust.addColorStop(0, 'rgba(118,113,104,0)');
    dust.addColorStop(1, 'rgba(118,113,104,0.72)');
    g.fillStyle = dust;
    g.fillRect(i * SWATCH_PX, 0, SWATCH_PX, SWATCH_PX);
  });
  drawSigns(g);
  drawConnectors(g);
  atlas = finish(new THREE.CanvasTexture(c), true, false);
  return atlas;
}
