import * as THREE from 'three';
import type { Slicer } from '../async';
import { fbm, hash3, makeNoise, smoothstep } from '../noise';

const RING = 1.84;
const SKIRT_Y = 1.75;

/** Heights (metres above the pad) and proportions the hull geometry and its wrap textures share. */
export const HULL = {
  radius: 4.5,
  /** One rolled barrel ring; every weld sits at a multiple of this above the skirt. */
  ring: RING,
  skirtY: SKIRT_Y,
  /** Bare stainless ends here and the solar band starts. */
  steelTop: SKIRT_Y + RING * 8,
  whiteY: SKIRT_Y + RING * 10,
  /** The landing-thruster ring. */
  portsY: SKIRT_Y + RING * 16,
  bayY: SKIRT_Y + RING * 17,
  windowsY: SKIRT_Y + RING * 20,
  /** The ogive starts here; it is cut off at `tipY` by the docking port. */
  noseY: SKIRT_Y + RING * 21,
  tipY: 50.6,
} as const;

const TAU = Math.PI * 2;
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const mix = (a: number, b: number, k: number) => a + (b - a) * k;

export type Rect = readonly [u0: number, v0: number, u1: number, v1: number];

// ---------------------------------------------------------------------------
// Texture plumbing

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

/** Tangent-space normal map from a tileable height field. Row y maps to v = y / h. */
function normalTexture(heights: Float32Array, w: number, h: number, strength: number): THREE.DataTexture {
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const up = ((y + 1) % h) * w;
    const down = ((y - 1 + h) % h) * w;
    for (let x = 0; x < w; x++) {
      const nx = (heights[y * w + ((x - 1 + w) % w)] - heights[y * w + ((x + 1) % w)]) * strength;
      const ny = (heights[down + x] - heights[up + x]) * strength;
      const k = 127.5 / Math.sqrt(nx * nx + ny * ny + 1);
      const i = (y * w + x) * 4;
      out[i] = nx * k + 127.5;
      out[i + 1] = ny * k + 127.5;
      out[i + 2] = k + 127.5;
      out[i + 3] = 255;
    }
  }
  return dataTexture(out, w, h, false, 4);
}

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return { c, g: c.getContext('2d')! };
}

function canvasTexture(c: HTMLCanvasElement): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Atlas rectangle given in canvas pixels (origin top left), inset so mipmaps do not bleed. */
function pixelRect(x: number, y: number, w: number, h: number, size: readonly [number, number], inset = 2): Rect {
  return [(x + inset) / size[0], 1 - (y + h - inset) / size[1], (x + w - inset) / size[0], 1 - (y + inset) / size[1]];
}

// ---------------------------------------------------------------------------
// Hull

/**
 * Weld detail shared by both hull sections. One tile is two rings tall and an eighth of the way
 * round: raised horizontal beads and faint stringer spot welds. The few vertical seams are drawn in
 * the wrap textures instead, where they need not repeat.
 */
function weldNormals(size: number): THREE.DataTexture {
  const heights = new Float32Array(size * size);
  const noise = makeNoise(303);
  const px = size / 512;
  const half = size / 2;
  for (let y = 0; y < size; y++) {
    const ring = y < half ? 0 : 1;
    const inRing = y % half;
    const toWeld = Math.min(inRing, half - inRing) / px;
    const bead = Math.exp(-(toWeld * toWeld) / 5);
    for (let x = 0; x < size; x++) {
      const a = (x / size) * TAU;
      const brushed = noise(Math.cos(a) * 0.8 + ring * 7, y * 0.55 + Math.sin(a) * 0.4);
      const column = Math.abs((((x / size) * 12) % 1) - 0.5) * (size / 12 / px);
      const row = Math.abs((((inRing / half) * 26) % 1) - 0.5) * (half / 26 / px);
      const spot = Math.exp(-(column * column + row * row) / 3.2);
      heights[y * size + x] = bead * 1.7 - spot * 0.4 + brushed * 0.07;
    }
  }
  return normalTexture(heights, size, size, 0.55);
}

/** Plates rolled into each barrel ring; their vertical seams fall at a different angle on every ring. */
const PLATES = 3;

/** Plate under a point of a ring: its id, and how strongly the seam beside it shows (0-1). */
function plateAt(u: number, ring: number, width: number) {
  const across = (u * PLATES + hash3(ring, 7, 41) * PLATES) % PLATES;
  const edge = across % 1;
  return { id: Math.floor(across), seam: smoothstep(width, width * 0.35, Math.min(edge, 1 - edge) / PLATES) };
}

/** Bare stainless wrapped once round the lower hull: per-plate finish, engine heat tint and dust. */
function steelWrap(w: number, h: number) {
  const map = new Uint8Array(w * h * 4);
  const orm = new Uint8Array(w * h * 4);
  const noise = makeNoise(907);
  const height = HULL.steelTop - HULL.skirtY;
  for (let y = 0; y < h; y++) {
    const above = ((y + 0.5) / h) * height;
    const ring = Math.floor(above / RING);
    const ringFinish = hash3(ring, 3, 11);
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w;
      const cx = Math.cos(u * TAU);
      const cz = Math.sin(u * TAU);
      const plate = plateAt(u, ring, 0.0022);
      const finish = hash3(ring, plate.id, 29);
      const brushed = noise(cx * 5 + ring * 3, above * 9 + cz * 5);
      const streak = noise(cx * 26 + 4, cz * 26 + above * 0.16);
      const cloud = fbm(noise, cx * 3 + 9, cz * 3 + above * 0.42, 3);

      const tone = 146 + (ringFinish - 0.5) * 12 + (finish - 0.5) * 9 + streak * 4 + cloud * 8 - plate.seam * 34;
      // Heat tint from the engines: straw at first, drifting to blue-grey nearer the bells.
      const heat = smoothstep(4.2, 0.5, above + cloud * 1.5) * 0.5;
      const blue = smoothstep(2, 0.2, above + cloud * 1.2);
      // Regolith thrown up on landing clings to the lowest metres.
      const dust = smoothstep(2.6, 0.1, above + cloud * 1.3 + streak * 0.22) * 0.72;
      const rough =
        0.38 + ringFinish * 0.07 + finish * 0.04 + brushed * 0.03 + cloud * 0.045 + heat * 0.06 + plate.seam * 0.2;

      const i = (y * w + x) * 4;
      map[i] = mix(mix(tone, mix(168, 112, blue), heat), 141, dust);
      map[i + 1] = mix(mix(tone * 0.99, mix(142, 116, blue), heat), 135, dust);
      map[i + 2] = mix(mix(tone * 0.965, mix(108, 138, blue), heat), 126, dust);
      map[i + 3] = 255;
      orm[i] = 255;
      orm[i + 1] = clamp01(mix(rough, 0.94, dust)) * 255;
      orm[i + 2] = mix(1, 0.12, dust) * 255;
      orm[i + 3] = 255;
    }
  }
  return { map: dataTexture(map, w, h, true), orm: dataTexture(orm, w, h, false) };
}

/** White thermal coating wrapped once round the upper hull and nose. */
function whiteWrap(size: number): THREE.DataTexture {
  const map = new Uint8Array(size * size * 4);
  const noise = makeNoise(1969);
  const height = HULL.tipY - HULL.whiteY;
  for (let y = 0; y < size; y++) {
    const above = ((y + 0.5) / size) * height;
    const ring = Math.floor(above / RING);
    const toWeld = Math.min(above % RING, RING - (above % RING));
    const weld = smoothstep(0.045, 0.012, toWeld);
    // Plume staining just below the landing thrusters.
    const below = HULL.portsY - HULL.whiteY - above;
    const plume = below > 0 ? Math.exp(-below / 0.9) : 0;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const cx = Math.cos(u * TAU);
      const cz = Math.sin(u * TAU);
      const plate = plateAt(u, ring, 0.002);
      const cloud = fbm(noise, cx * 2.4, cz * 2.4 + above * 0.3, 3);
      const streak = noise(cx * 34, cz * 34 + above * 0.1);
      const tone =
        205 +
        (hash3(ring, plate.id, 5) - 0.5) * 4 +
        cloud * 8 +
        streak * 3 -
        weld * 12 -
        plate.seam * 9 -
        plume * (16 + streak * 14);
      const i = (y * size + x) * 4;
      map[i] = tone;
      map[i + 1] = tone * 0.998;
      map[i + 2] = tone * 0.988 - plume * 4;
      map[i + 3] = 255;
    }
  }
  return dataTexture(map, size, size, true);
}

/** One body-mounted solar panel: dark chamfered cells, silver interconnects and a thin frame. */
function solarPanelTexture(): THREE.CanvasTexture {
  const W = 256;
  const H = 512;
  const { c, g } = canvas(W, H);
  g.fillStyle = '#8f959c';
  g.fillRect(0, 0, W, H);
  g.fillStyle = '#0b0d13';
  g.fillRect(6, 6, W - 12, H - 12);
  const cols = 6;
  const rows = 12;
  const cw = (W - 20) / cols;
  const ch = (H - 20) / rows;
  const cut = 5;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const x = 10 + i * cw;
      const y = 10 + j * ch;
      const k = hash3(i, j, 91);
      g.fillStyle = `rgb(${11 + k * 6},${15 + k * 8},${29 + k * 13})`;
      g.beginPath();
      g.moveTo(x + cut + 1, y + 1);
      g.lineTo(x + cw - cut - 1, y + 1);
      g.lineTo(x + cw - 1, y + cut + 1);
      g.lineTo(x + cw - 1, y + ch - cut - 1);
      g.lineTo(x + cw - cut - 1, y + ch - 1);
      g.lineTo(x + cut + 1, y + ch - 1);
      g.lineTo(x + 1, y + ch - cut - 1);
      g.lineTo(x + 1, y + cut + 1);
      g.closePath();
      g.fill();
      g.fillStyle = 'rgba(168,180,200,0.34)';
      for (const f of [0.28, 0.72]) g.fillRect(x + cw * f, y + 1, 1.2, ch - 2);
    }
  }
  return canvasTexture(c);
}

// ---------------------------------------------------------------------------
// Hardware atlas

type Texel = [r: number, g: number, b: number, alpha: number, rough: number, metal: number];
type Painter = (u: number, v: number, grain: number, blotch: number) => Texel;

/** Perforated plate: `n` square holes per side, `web` = bar width as a fraction of the pitch. */
const perforated =
  (n: number, web: number, tone: number, metal: number): Painter =>
  (u, v, grain) => {
    const fu = Math.abs(((u * n) % 1) - 0.5);
    const fv = Math.abs(((v * n) % 1) - 0.5);
    const solid = clamp01((Math.max(fu, fv) - (0.5 - web / 2)) * 12 + 0.5);
    return [tone + grain * 10, tone + grain * 10, tone + grain * 9, solid * 255, 0.55, metal];
  };

/**
 * Finishes for all the small hardware, packed in one atlas so frames, legs, rails, gratings and
 * bolts merge into a single draw. V runs up the part, so gradients follow struts and posts. The strong
 * colours come last, away from the plain metals, because neighbouring cells blend at a distance.
 */
const FINISHES = {
  paint: (_u, _v, n, b) => [212 + n * 8 + b * 8, 212 + n * 8 + b * 8, 209 + n * 8 + b * 7, 255, 0.5 + b * 0.08, 0.05],
  steel: (_u, _v, n, b) => [158 + n * 12 + b * 10, 157 + n * 12 + b * 10, 154 + n * 12 + b * 10, 255, 0.46 + n * 0.06, 0.95],
  gunmetal: (_u, _v, n, b) => [88 + n * 7 + b * 5, 88 + n * 7 + b * 5, 90 + n * 7 + b * 4, 255, 0.5 + b * 0.05, 0.8],
  composite: (_u, _v, n, b) => [41 + n * 3 + b * 2, 42 + n * 3 + b * 2, 45 + n * 3 + b * 2, 255, 0.66 + b * 0.03, 0.05],
  fairing: (_u, _v, n, b) => [64 + n * 4 + b * 4, 65 + n * 4 + b * 4, 68 + n * 4 + b * 4, 255, 0.6 + b * 0.04, 0.05],
  // Dust cakes the bottom of a strut and thins out up it.
  dusty: (_u, v, n, b) => {
    const dust = clamp01(1.25 - v * 1.7 + b * 0.5);
    const tone = mix(94, 138, dust) + n * 12;
    return [tone, tone * (1 - 0.04 * dust), tone * (1 - 0.1 * dust), 255, mix(0.45, 0.95, dust), mix(0.85, 0.05, dust)];
  },
  // Burnt metal: bare at the mouth of a nozzle (v = 0), black towards its throat.
  soot: (_u, v, n) => {
    const k = 14 + (1 - v) ** 2 * 62 + n * 5;
    return [k, k * 0.97, k * 0.95, 255, 0.72, 0.45];
  },
  rubber: (_u, _v, n) => [26 + n * 4, 26 + n * 4, 28 + n * 4, 255, 0.88, 0],
  mesh: perforated(9, 0.34, 210, 0.05),
  grating: perforated(11, 0.42, 92, 0.6),
  softgoods: (u, v, n) => {
    const tone = 186 + Math.sin(u * 160) * Math.sin(v * 160) * 6 + n * 10;
    return [tone, tone * 0.97, tone * 0.9, 255, 0.92, 0];
  },
  copper: (_u, _v, n, b) => [168 + n * 14 + b * 16, 108 + n * 10 + b * 10, 72 + n * 8, 255, 0.4, 0.95],
  hazard: (u, v, n) =>
    (u * 4 + v) % 1 < 0.5 ? [30, 30, 31, 255, 0.7, 0] : [214 + n * 10, 164 + n * 8, 30, 255, 0.6, 0],
  yellow: (_u, _v, n) => [212 + n * 10, 158 + n * 8, 30, 255, 0.5, 0.05],
  red: (_u, _v, n) => [168 + n * 8, 38, 32, 255, 0.55, 0],
} satisfies Record<string, Painter>;

export type Finish = keyof typeof FINISHES;
const FINISH_NAMES = Object.keys(FINISHES) as Finish[];
const GRID = 4;

function hardwareAtlas() {
  const cell = 128;
  const S = cell * GRID;
  const map = new Uint8Array(S * S * 4).fill(255);
  const orm = new Uint8Array(S * S * 4).fill(255);
  const noise = makeNoise(77);
  FINISH_NAMES.forEach((name, k) => {
    const paint: Painter = FINISHES[name];
    const ox = (k % GRID) * cell;
    const oy = Math.floor(k / GRID) * cell;
    for (let y = 0; y < cell; y++) {
      for (let x = 0; x < cell; x++) {
        const grain = noise(x * 0.6 + k * 40, y * 0.6);
        const blotch = noise(x * 0.045 + k * 11, y * 0.045 + 5);
        const [r, g, b, alpha, rough, metal] = paint((x + 0.5) / cell, (y + 0.5) / cell, grain, blotch);
        const i = ((oy + y) * S + ox + x) * 4;
        map[i] = r;
        map[i + 1] = g;
        map[i + 2] = b;
        map[i + 3] = alpha;
        orm[i] = 255;
        orm[i + 1] = clamp01(rough) * 255;
        orm[i + 2] = metal * 255;
        orm[i + 3] = 255;
      }
    }
  });
  const maps = { map: dataTexture(map, S, S, true), orm: dataTexture(orm, S, S, false) };
  for (const t of [maps.map, maps.orm]) t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return maps;
}

/** Atlas rectangle of a finish. Perforated sheets use the whole cell, solid ones stay off the edges. */
export function finishRect(name: Finish): Rect {
  const k = FINISH_NAMES.indexOf(name);
  const inset = name === 'mesh' || name === 'grating' ? 0.004 : 0.09;
  const u = k % GRID;
  const v = Math.floor(k / GRID);
  return [(u + inset) / GRID, (v + inset) / GRID, (u + 1 - inset) / GRID, (v + 1 - inset) / GRID];
}

// ---------------------------------------------------------------------------
// Lit interiors

const LIT_SIZE = [1024, 512] as const;

/** Regions of the self-lit atlas: bay surfaces with baked lamp light, windows and lamps. */
export const LIT = {
  back: pixelRect(0, 0, 256, 256, LIT_SIZE),
  side: pixelRect(256, 0, 256, 256, LIT_SIZE),
  ceiling: pixelRect(512, 0, 256, 256, LIT_SIZE),
  floor: pixelRect(768, 0, 256, 256, LIT_SIZE),
  airlock: pixelRect(0, 256, 256, 256, LIT_SIZE),
  chamber: pixelRect(256, 256, 128, 256, LIT_SIZE),
  hatch: pixelRect(384, 256, 128, 256, LIT_SIZE),
  window: pixelRect(768, 320, 256, 192, LIT_SIZE),
  lamp: pixelRect(640, 256, 64, 64, LIT_SIZE, 12),
  cyan: pixelRect(704, 256, 64, 64, LIT_SIZE, 12),
  red: pixelRect(768, 256, 64, 64, LIT_SIZE, 12),
  screen: pixelRect(640, 320, 128, 96, LIT_SIZE),
} as const;
export type LitRegion = keyof typeof LIT;

/** Peak luminance of the lamps; everything else in the atlas is a fraction of it. */
const LAMP_LEVEL = 1.9;

/** Paints the unlit surfaces of the bay; `paintLight` multiplies the baked lamp light over a copy. */
function paintInterior(g: CanvasRenderingContext2D) {
  const panel = (x: number, y: number, w: number, h: number, tone: number) => {
    g.fillStyle = `rgb(${tone},${tone},${tone - 3})`;
    g.fillRect(x, y, w, h);
    g.strokeStyle = 'rgba(30,32,36,0.55)';
    g.lineWidth = 1.5;
    g.strokeRect(x + 1, y + 1, w - 2, h - 2);
  };
  const tile = (ox: number, oy: number, draw: () => void) => {
    g.save();
    g.beginPath();
    g.rect(ox, oy, 256, 256);
    g.clip();
    g.translate(ox, oy);
    draw();
    g.restore();
  };
  const wall = (seed: number) => {
    for (let j = 0; j < 4; j++) {
      for (let i = 0; i < 4; i++) panel(i * 64, j * 64, 64, 64, 176 + hash3(i, j, seed) * 26);
    }
  };
  tile(0, 0, () => {
    wall(1);
    // Cable trays and conduit between the two airlocks.
    g.fillStyle = '#4b4e53';
    g.fillRect(112, 0, 32, 256);
    g.fillStyle = '#c8772c';
    g.fillRect(118, 0, 5, 256);
    g.fillStyle = '#2d3036';
    for (const x of [126, 133]) g.fillRect(x, 0, 4, 256);
  });
  tile(256, 0, () => {
    wall(2);
    // Tool lockers with latches, and a strap rail.
    for (const [x, y, w, h] of [
      [22, 104, 74, 64],
      [102, 104, 60, 64],
      [22, 174, 140, 70],
    ]) {
      panel(x, y, w, h, 140);
      g.fillStyle = '#d9a227';
      g.fillRect(x + w / 2 - 8, y + 8, 16, 5);
    }
    g.fillStyle = '#3b3e44';
    g.fillRect(0, 84, 256, 6);
  });
  tile(512, 0, () => {
    g.fillStyle = '#8a8d90';
    g.fillRect(0, 0, 256, 256);
    g.fillStyle = '#5b5e63';
    for (let i = 0; i < 6; i++) g.fillRect(0, i * 48 + 6, 256, 10);
    for (const x of [30, 122, 214]) g.fillRect(x, 0, 12, 256);
  });
  tile(768, 0, () => {
    g.fillStyle = '#4a4c50';
    g.fillRect(0, 0, 256, 256);
    g.fillStyle = 'rgba(14,15,17,0.8)';
    for (let y = 0; y < 256; y += 8) for (let x = 0; x < 256; x += 8) g.fillRect(x + 1, y + 1, 5, 5);
    g.fillStyle = '#5f6165';
    for (let i = 0; i <= 4; i++) {
      g.fillRect(i * 64 - 2, 0, 4, 256);
      g.fillRect(0, i * 64 - 2, 256, 4);
    }
  });
  tile(0, 256, () => {
    g.fillStyle = '#d6d6d3';
    g.fillRect(0, 0, 256, 256);
    g.fillStyle = 'rgba(40,42,46,0.4)';
    for (const y of [40, 206]) g.fillRect(0, y, 256, 2);
    for (const x of [40, 216]) g.fillRect(x, 40, 1.5, 166);
  });
  // View into a lit airlock: back wall, side walls, floor and a hanging strap.
  g.fillStyle = '#e6e2d8';
  g.fillRect(256, 256, 128, 256);
  g.fillStyle = '#bdb9ae';
  g.fillRect(256, 256, 30, 256);
  g.fillRect(356, 256, 28, 256);
  g.fillStyle = '#4b4b4c';
  g.fillRect(256, 474, 128, 38);
  g.fillStyle = '#8d9196';
  g.fillRect(302, 330, 34, 46);
  g.strokeStyle = '#3e4c78';
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(344, 256);
  g.lineTo(341, 352);
  g.stroke();
  // Closed hatch with a stiffening rim, a viewport and a handwheel.
  g.fillStyle = '#c4c5c4';
  g.fillRect(384, 256, 128, 256);
  g.strokeStyle = 'rgba(40,42,46,0.7)';
  g.lineWidth = 4;
  g.strokeRect(400, 276, 96, 216);
  g.lineWidth = 7;
  g.beginPath();
  g.arc(448, 420, 22, 0, TAU);
  g.moveTo(426, 420);
  g.lineTo(470, 420);
  g.moveTo(448, 398);
  g.lineTo(448, 442);
  g.stroke();
  g.fillStyle = '#11151b';
  g.beginPath();
  g.arc(448, 326, 19, 0, TAU);
  g.fill();
  // Cabin windows and lamps are dark when unlit; what shines through is only in the emissive copy.
  g.fillStyle = '#0d1014';
  g.fillRect(512, 256, 512, 256);
}

function paintLight(g: CanvasRenderingContext2D, albedo: HTMLCanvasElement) {
  g.drawImage(albedo, 0, 0);
  g.globalCompositeOperation = 'multiply';
  const wash = (x: number, y: number, w: number, h: number, stops: [number, string][]) => {
    const grad = g.createLinearGradient(0, y, 0, y + h);
    for (const [k, color] of stops) grad.addColorStop(k, color);
    g.fillStyle = grad;
    g.fillRect(x, y, w, h);
  };
  wash(0, 0, 512, 256, [
    [0, '#b9b1a2'],
    [0.35, '#968f82'],
    [1, '#4f4b45'],
  ]);
  wash(512, 0, 256, 256, [
    [0, '#5e5a52'],
    [0.5, '#8a8478'],
    [1, '#4a4640'],
  ]);
  wash(768, 0, 256, 256, [
    [0, '#a39c8f'],
    [1, '#6d685f'],
  ]);
  wash(0, 256, 256, 256, [
    [0, '#c0b8a8'],
    [0.5, '#908a7e'],
    [1, '#57534c'],
  ]);
  wash(256, 256, 128, 256, [
    [0, '#b3a893'],
    [1, '#7b7365'],
  ]);
  wash(384, 256, 128, 256, [
    [0, '#b3ab9c'],
    [1, '#6b665d'],
  ]);
  g.globalCompositeOperation = 'source-over';

  // Ceiling light bars.
  g.fillStyle = '#fff4df';
  for (const x of [66, 178]) g.fillRect(512 + x, 26, 12, 204);

  // The cabin seen through the row of windows: lit ceiling, warm wall, lockers, seats and a doorway.
  wash(768, 320, 256, 192, [
    [0, '#b9ab8b'],
    [0.15, '#d6c8a6'],
    [0.2, '#9d8f72'],
    [0.66, '#857860'],
    [0.8, '#4a4338'],
    [1, '#2b2823'],
  ]);
  for (const [x, y, w, h, color] of [
    [776, 372, 20, 52, 'rgba(66,60,50,0.7)'],
    [799, 372, 20, 52, 'rgba(58,53,45,0.75)'],
    [838, 356, 30, 118, 'rgba(30,29,28,0.85)'],
    [842, 362, 22, 112, 'rgba(120,150,160,0.4)'],
    [888, 418, 15, 54, 'rgba(40,46,60,0.9)'],
    [891, 404, 9, 16, 'rgba(40,46,60,0.9)'],
    [921, 418, 15, 54, 'rgba(40,46,60,0.9)'],
    [924, 404, 9, 16, 'rgba(40,46,60,0.9)'],
    [952, 366, 40, 34, 'rgba(70,64,54,0.7)'],
    [957, 371, 30, 22, 'rgba(110,160,165,0.55)'],
    [1003, 345, 6, 130, 'rgba(52,48,42,0.8)'],
  ] as const) {
    g.fillStyle = color;
    g.fillRect(x, y, w, h);
  }

  const lamps = ['#fff3dc', '#7fd9e8', '#d23a2c'];
  lamps.forEach((color, i) => {
    g.fillStyle = color;
    g.fillRect(640 + i * 64, 256, 64, 64);
  });

  // Control-panel display.
  g.fillStyle = '#0c1a22';
  g.fillRect(640, 320, 128, 96);
  g.fillStyle = '#4fa7a0';
  for (let i = 0; i < 5; i++) g.fillRect(650, 332 + i * 15, 30 + hash3(i, 2, 8) * 50, 5);
  g.fillStyle = '#b98a3a';
  g.fillRect(738, 332, 18, 18);
}

function litAtlas() {
  const albedo = canvas(LIT_SIZE[0], LIT_SIZE[1]);
  paintInterior(albedo.g);
  const light = canvas(LIT_SIZE[0], LIT_SIZE[1]);
  paintLight(light.g, albedo.c);
  return { map: canvasTexture(albedo.c), emissiveMap: canvasTexture(light.c) };
}

// ---------------------------------------------------------------------------
// Decals

const DECAL_SIZE = [1024, 768] as const;

/** Stencilled markings; a decal's size on the hull should keep its region's aspect ratio. */
export const DECALS = {
  hls: pixelRect(0, 0, 640, 256, DECAL_SIZE),
  flag: pixelRect(640, 0, 384, 208, DECAL_SIZE),
  thrusters: pixelRect(0, 256, 512, 96, DECAL_SIZE),
  load: pixelRect(512, 256, 384, 128, DECAL_SIZE),
  noStep: pixelRect(0, 352, 256, 64, DECAL_SIZE),
  rescue: pixelRect(256, 352, 256, 128, DECAL_SIZE),
  umbilical: pixelRect(512, 384, 256, 96, DECAL_SIZE),
  triangle: pixelRect(768, 384, 128, 128, DECAL_SIZE),
  scuff: pixelRect(0, 512, 1024, 256, DECAL_SIZE),
} as const;
export type Decal = keyof typeof DECALS;

function decalAtlas(): THREE.CanvasTexture {
  const { c, g } = canvas(DECAL_SIZE[0], DECAL_SIZE[1]);
  const ink = '#23272d';
  const red = '#a32632';
  const amber = '#d8a324';
  const label = (text: string, x: number, y: number, size: number, color = ink, weight = 700) => {
    g.fillStyle = color;
    g.font = `${weight} ${size}px "Space Grotesk", "Arial Narrow", Arial, sans-serif`;
    g.fillText(text, x, y);
  };
  g.textAlign = 'center';
  g.textBaseline = 'middle';

  label('HLS', 320, 112, 214);
  label('HUMAN LANDING SYSTEM', 320, 226, 38, ink, 600);

  // Flag: 13 stripes with a blue canton.
  const [fx, fy, fw, fh] = [644, 4, 376, 200];
  for (let s = 0; s < 13; s++) {
    g.fillStyle = s % 2 === 0 ? red : '#e4e3e0';
    g.fillRect(fx, fy + (s * fh) / 13, fw, fh / 13 + 0.6);
  }
  g.fillStyle = '#2f3560';
  g.fillRect(fx, fy, fw * 0.4, (fh * 7) / 13);
  g.fillStyle = '#e4e3e0';
  for (let r = 0; r < 9; r++) {
    for (let q = 0; q < (r % 2 === 0 ? 6 : 5); q++) {
      g.beginPath();
      g.arc(fx + 13 + q * 25 + (r % 2) * 12.5, fy + 11 + r * 11, 3, 0, TAU);
      g.fill();
    }
  }

  g.strokeStyle = red;
  g.lineWidth = 6;
  g.strokeRect(8, 264, 496, 80);
  label('CAUTION  THRUSTER PLUME', 256, 290, 32, red);
  label('KEEP CLEAR 15 m', 256, 324, 28, red);

  g.strokeStyle = ink;
  g.lineWidth = 4;
  g.strokeRect(518, 262, 372, 116);
  label('CREW ELEVATOR', 704, 290, 36);
  label('MAX 3 CREW  1200 kg', 704, 322, 26, ink, 600);
  label('CHECK GATE LATCHED', 704, 354, 26, red, 600);

  label('NO STEP', 128, 384, 44, red);

  g.fillStyle = amber;
  g.fillRect(260, 356, 248, 120);
  label('RESCUE', 384, 394, 44);
  label('PULL TO OPEN HATCH', 384, 438, 21, ink, 600);

  label('LO2    LCH4', 640, 408, 38);
  label('GND PWR   28 V', 640, 450, 28, ink, 600);

  g.fillStyle = amber;
  g.beginPath();
  g.moveTo(832, 392);
  g.lineTo(888, 500);
  g.lineTo(776, 500);
  g.closePath();
  g.fill();
  label('!', 832, 464, 70);

  // Vertical wear below the bay sill, strongest at the top.
  for (let i = 0; i < 170; i++) {
    const x = hash3(i, 1, 6) * 1016;
    const len = 30 + hash3(i, 2, 6) * 220;
    const streak = g.createLinearGradient(0, 512, 0, 512 + len);
    streak.addColorStop(0, `rgba(84,79,72,${0.05 + hash3(i, 4, 6) * 0.13})`);
    streak.addColorStop(1, 'rgba(84,79,72,0)');
    g.fillStyle = streak;
    g.fillRect(x, 512, 1 + hash3(i, 3, 6) * 7, len);
  }
  return canvasTexture(c);
}

// ---------------------------------------------------------------------------
// Engines

/** Regeneratively cooled bell: heat-tinted along its length (v = 0 throat, 1 exit) with stiffener bands. */
function bellMap(): THREE.DataTexture {
  const W = 64;
  const H = 256;
  const data = new Uint8Array(W * H * 4);
  const noise = makeNoise(515);
  for (let y = 0; y < H; y++) {
    const v = y / H;
    const straw = Math.exp(-(((v - 0.42) / 0.16) ** 2));
    const blue = Math.exp(-(((v - 0.66) / 0.13) ** 2));
    const band = smoothstep(0.012, 0.004, Math.abs(((v * 5) % 1) - 0.5) / 5);
    for (let x = 0; x < W; x++) {
      const n = noise(Math.cos((x / W) * TAU) * 2, Math.sin((x / W) * TAU) * 2 + v * 7);
      const tone = 126 + n * 14 + band * 26 - smoothstep(0.86, 1, v) * 40;
      const i = (y * W + x) * 4;
      data[i] = tone + straw * 30 - blue * 26;
      data[i + 1] = tone + straw * 4 - blue * 16;
      data[i + 2] = tone - straw * 26 + blue * 20;
      data[i + 3] = 255;
    }
  }
  return dataTexture(data, W, H, true);
}

/** Coolant-channel ribs running down the bell. */
function bellRibs(): THREE.DataTexture {
  const W = 128;
  const H = 4;
  const heights = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) heights[y * W + x] = Math.abs(Math.sin((x / W) * Math.PI * 8)) * 3;
  }
  return normalTexture(heights, W, H, 0.5);
}

// ---------------------------------------------------------------------------
// Materials

interface Textures {
  welds: ReturnType<typeof weldNormals>;
  steel: ReturnType<typeof steelWrap>;
  white: ReturnType<typeof whiteWrap>;
  solar: ReturnType<typeof solarPanelTexture>;
  hardware: ReturnType<typeof hardwareAtlas>;
  lit: ReturnType<typeof litAtlas>;
  decals: ReturnType<typeof decalAtlas>;
  bell: ReturnType<typeof bellMap>;
  ribs: ReturnType<typeof bellRibs>;
}

let textures: Textures | null = null;

/** Paints the textures one by one, so the page keeps answering meanwhile. Run before `starshipMaterials`. */
export async function paintStarshipTextures(lowPower: boolean, tick: Slicer) {
  const step = async <T>(texture: T) => {
    await tick();
    return texture;
  };
  textures = {
    welds: await step(weldNormals(lowPower ? 256 : 512)),
    steel: await step(steelWrap(lowPower ? 512 : 1024, lowPower ? 256 : 512)),
    white: await step(whiteWrap(lowPower ? 512 : 1024)),
    solar: await step(solarPanelTexture()),
    hardware: await step(hardwareAtlas()),
    lit: await step(litAtlas()),
    decals: await step(decalAtlas()),
    bell: await step(bellMap()),
    ribs: await step(bellRibs()),
  };
}

function repeated(tex: THREE.DataTexture, rx: number, ry: number): THREE.DataTexture {
  const t = tex.clone();
  t.repeat.set(rx, ry);
  t.needsUpdate = true;
  return t;
}

export interface StarshipMaterials {
  steel: THREE.MeshStandardMaterial;
  white: THREE.MeshStandardMaterial;
  solar: THREE.MeshStandardMaterial;
  /** Every small painted, metal or perforated part; UVs come from `finishRect`. */
  hardware: THREE.MeshStandardMaterial;
  /** Bay interior, windows and lamps; UVs come from `LIT`. */
  lit: THREE.MeshStandardMaterial;
  /** Stencils; UVs come from `DECALS`. */
  decal: THREE.MeshStandardMaterial;
  bell: THREE.MeshStandardMaterial;
}

/** Fresh materials over shared textures, so hover tinting stays with this asset. */
export function starshipMaterials(): StarshipMaterials {
  if (!textures) throw new Error('The Starship textures have not been painted yet');
  const t = textures;
  const tile = RING * 2;
  const std = (p: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(p);
  return {
    steel: std({
      map: t.steel.map,
      roughnessMap: t.steel.orm,
      metalnessMap: t.steel.orm,
      roughness: 1,
      metalness: 1,
      normalMap: repeated(t.welds, 8, (HULL.steelTop - HULL.skirtY) / tile),
      normalScale: new THREE.Vector2(0.8, 0.8),
    }),
    white: std({
      map: t.white,
      roughness: 0.5,
      metalness: 0,
      normalMap: repeated(t.welds, 8, (HULL.tipY - HULL.whiteY) / tile),
      normalScale: new THREE.Vector2(0.28, 0.28),
    }),
    solar: std({ map: t.solar, roughness: 0.24, metalness: 0.35 }),
    hardware: std({
      map: t.hardware.map,
      roughnessMap: t.hardware.orm,
      metalnessMap: t.hardware.orm,
      roughness: 1,
      metalness: 1,
      alphaTest: 0.5,
    }),
    lit: std({
      map: t.lit.map,
      emissive: 0xffffff,
      emissiveMap: t.lit.emissiveMap,
      emissiveIntensity: LAMP_LEVEL,
      roughness: 0.45,
      metalness: 0,
    }),
    decal: std({
      map: t.decals,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      roughness: 0.6,
      metalness: 0,
    }),
    bell: std({
      map: t.bell,
      normalMap: repeated(t.ribs, 14, 1),
      normalScale: new THREE.Vector2(0.5, 0.5),
      roughness: 0.4,
      metalness: 0.9,
      side: THREE.DoubleSide,
    }),
  };
}
