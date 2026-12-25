import * as THREE from 'three';
import { fbm, makeNoise, mulberry32, periodicFbm, smoothstep } from '../noise';

/** Colour, normal and occlusion/roughness/metalness maps of one surface. */
export interface PbrMaps {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  /** Roughness in G, metalness in B. */
  ormMap?: THREE.Texture;
}

const TAU = Math.PI * 2;

/** Repeating RGBA8 texture with mipmaps. */
export function dataTexture(data: Uint8Array, w: number, h: number, srgb: boolean, anisotropy = 4): THREE.DataTexture {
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
export function normalMapFromHeights(heights: Float32Array, w: number, h: number, strength: number): THREE.DataTexture {
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const up = ((y + 1) % h) * w;
    const down = ((y - 1 + h) % h) * w;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const nx = (heights[row + ((x - 1 + w) % w)] - heights[row + ((x + 1) % w)]) * strength;
      const ny = (heights[down + x] - heights[up + x]) * strength;
      const inv = 127.5 / Math.sqrt(nx * nx + ny * ny + 1);
      const i = (row + x) * 4;
      out[i] = nx * inv + 127.5;
      out[i + 1] = ny * inv + 127.5;
      out[i + 2] = inv + 127.5;
      out[i + 3] = 255;
    }
  }
  return dataTexture(out, w, h, false);
}

function canvas2d(w: number, h: number): CanvasRenderingContext2D {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  if (!g) throw new Error('2D canvas unavailable');
  return g;
}

function canvasTexture(g: CanvasRenderingContext2D, srgb: boolean): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(g.canvas);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/** Runs a texture recipe once and shares the result between habitats. */
function once<T>(make: () => T): () => T {
  let value: T | undefined;
  return () => (value ??= make());
}

// ---------------------------------------------------------------------------
// Hull panels

/** Quadrants of the hull-panel atlas, as `[u, v]` of the lower-left corner. */
export const PANELS = {
  plain: [0, 0],
  access: [0.5, 0],
  /** Dust climbs the lower part of this one. */
  dusty: [0, 0.5],
  radiator: [0.5, 0.5],
} satisfies Record<string, [number, number]>;
export type PanelName = keyof typeof PANELS;

/**
 * Four painted aluminium panels, each filling one quadrant: a raised field inside a fastened
 * flange, faint oil-canning, handling smudges and (on `radiator`) embossed coolant channels.
 */
export const hullPanelMaps = once((): PbrMaps => {
  const S = 1024;
  const Q = S / 2;
  const noise = makeNoise(408);
  const rand = mulberry32(3301);
  const relief = canvas2d(S, S);
  const paint = canvas2d(S, S);
  relief.fillStyle = '#808080';
  relief.fillRect(0, 0, S, S);
  paint.fillStyle = '#ffffff';
  paint.fillRect(0, 0, S, S);

  (Object.keys(PANELS) as PanelName[]).forEach((name) => {
    const [u, v] = PANELS[name];
    const x0 = u * S;
    const y0 = v * S;
    const frame = (inset: number, w: number, h: number, dx = 0, dy = 0) => {
      relief.strokeStyle = '#4c4c4c';
      relief.lineWidth = 3;
      relief.strokeRect(x0 + dx + inset, y0 + dy + inset, w - inset * 2, h - inset * 2);
      paint.strokeStyle = 'rgba(52,54,58,0.6)';
      paint.lineWidth = 2;
      paint.strokeRect(x0 + dx + inset, y0 + dy + inset, w - inset * 2, h - inset * 2);
    };
    const bolt = (x: number, y: number, r = 4.5) => {
      for (const [g, colour] of [
        [relief, '#c8c8c8'],
        [paint, 'rgba(92,95,100,0.62)'],
      ] as const) {
        g.fillStyle = colour;
        g.beginPath();
        g.arc(x0 + x, y0 + y, r, 0, TAU);
        g.fill();
      }
    };
    if (name === 'radiator') {
      frame(7, Q, Q);
      for (let i = 1; i < 12; i++) {
        relief.fillStyle = '#929292';
        relief.fillRect(x0 + (i * Q) / 12 - 4, y0 + 26, 8, Q - 52);
        paint.fillStyle = 'rgba(140,146,156,0.16)';
        paint.fillRect(x0 + (i * Q) / 12 - 5, y0 + 26, 10, Q - 52);
      }
      for (let i = 0; i <= 5; i++) for (const y of [16, Q - 16]) bolt(24 + (i * (Q - 48)) / 5, y);
      return;
    }
    frame(30, Q, Q);
    for (let i = 0; i <= 7; i++) {
      const at = 16 + (i * (Q - 32)) / 7;
      bolt(at, 15);
      bolt(at, Q - 15);
      if (i > 0 && i < 7) {
        bolt(15, at);
        bolt(Q - 15, at);
      }
    }
    if (name === 'access') {
      frame(0, 190, 150, 236, 190);
      paint.fillStyle = 'rgba(205,207,210,0.6)';
      paint.fillRect(x0 + 238, y0 + 192, 186, 146);
      for (const [x, y] of [
        [250, 204],
        [331, 204],
        [412, 204],
        [250, 326],
        [331, 326],
        [412, 326],
      ])
        bolt(x, y, 4);
    }
    // Scuffs from handling and gloves.
    paint.lineCap = 'round';
    for (let i = 0; i < 9; i++) {
      const x = x0 + 60 + rand() * (Q - 120);
      const y = y0 + 60 + rand() * (Q - 120);
      paint.strokeStyle = `rgba(120,116,108,${0.05 + rand() * 0.08})`;
      paint.lineWidth = 1 + rand() * 3;
      paint.beginPath();
      paint.moveTo(x, y);
      paint.lineTo(x + (rand() - 0.5) * 70, y + (rand() - 0.5) * 22);
      paint.stroke();
    }
  });

  const reliefPx = relief.getImageData(0, 0, S, S).data;
  const paintPx = paint.getImageData(0, 0, S, S).data;
  const heights = new Float32Array(S * S);
  const map = new Uint8Array(S * S * 4);
  const orm = new Uint8Array(S * S * 4);
  // The slow stains only need a coarse grid, interpolated so it leaves no steps in the relief.
  const C = 128;
  const stain = new Float32Array((C + 1) * (C + 1));
  for (let y = 0; y <= C; y++) for (let x = 0; x <= C; x++) stain[y * (C + 1) + x] = fbm(noise, x * 0.045, y * 0.045, 4);
  const stainAt = (x: number, y: number) => {
    const [fx, fy] = [(x * C) / S, (y * C) / S];
    const [ix, iy] = [Math.floor(fx), Math.floor(fy)];
    const i = iy * (C + 1) + ix;
    const top = stain[i] + (stain[i + 1] - stain[i]) * (fx - ix);
    const bottom = stain[i + C + 1] + (stain[i + C + 2] - stain[i + C + 1]) * (fx - ix);
    return top + (bottom - top) * (fy - iy);
  };
  for (let y = 0; y < S; y++) {
    const v = (y % Q) / Q;
    for (let x = 0; x < S; x++) {
      const u = (x % Q) / Q;
      const i = y * S + x;
      const s = stainAt(x, y);
      heights[i] = (reliefPx[i * 4] - 128) * 0.03 + Math.sin(u * Math.PI) * Math.sin(v * Math.PI) * 9 + s * 1.5;
      const dusty = x < Q && y >= Q;
      const dust = dusty ? smoothstep(1.05, 0, v + s * 0.12) * 0.85 : 0.05 + Math.max(0, s) * 0.1;
      const lum = (x < Q ? 200 : 193) * (1 + s * 0.03);
      for (let k = 0; k < 3; k++) {
        const clean = (lum * paintPx[i * 4 + k]) / 255;
        map[i * 4 + k] = clean + ([142, 135, 124][k] - clean) * dust;
      }
      map[i * 4 + 3] = 255;
      orm[i * 4] = 255;
      orm[i * 4 + 1] = 255 * (0.62 + s * 0.07 + dust * 0.32);
      orm[i * 4 + 2] = 10;
      orm[i * 4 + 3] = 255;
    }
  }
  return {
    map: dataTexture(map, S, S, true, 8),
    normalMap: normalMapFromHeights(heights, S, S, 0.55),
    ormMap: dataTexture(orm, S, S, false),
  };
});

// ---------------------------------------------------------------------------
// Thermal blankets

/** White beta-cloth blanket: sewn seams every half tile, tie-down buttons and soft random wrinkles. */
export const blanketMaps = once((): PbrMaps => {
  const S = 512;
  const heights = new Float32Array(S * S);
  const map = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const v = y / S;
      const broad = periodicFbm(u * 3, v * 3, 3, 3, 71);
      const crease = 1 - Math.abs(periodicFbm(u * 5 + broad * 0.7, v * 5, 5, 2, 503));
      const seamX = Math.abs(((u * 2 + 0.5) % 1) - 0.5) * (S / 2);
      const seamY = Math.abs(((v * 2 + 0.5) % 1) - 0.5) * (S / 2);
      const seam = Math.min(seamX, seamY);
      const sewn = Math.exp(-(seam * seam) / 14);
      const button = Math.hypot(((u * 4) % 1) - 0.5, ((v * 4) % 1) - 0.5) * (S / 4);
      const dimple = Math.exp(-(button * button) / 90);
      const i = y * S + x;
      heights[i] = broad * 9 + crease ** 5 * 6 - sewn * 5 - dimple * 5;
      const g = 212 + broad * 16 + crease ** 5 * 8 - sewn * 34 - (button < 3.4 ? 60 : 0);
      map[i * 4] = Math.min(255, g);
      map[i * 4 + 1] = Math.min(255, g * 0.992);
      map[i * 4 + 2] = Math.min(255, g * 0.965);
      map[i * 4 + 3] = 255;
    }
  }
  return { map: dataTexture(map, S, S, true), normalMap: normalMapFromHeights(heights, S, S, 0.42) };
});

// ---------------------------------------------------------------------------
// Hardware atlas

/** Flat finishes along the bottom of the hardware atlas: colour (sRGB), roughness, metalness. */
const FINISHES = {
  white: [206, 207, 205, 0.68, 0],
  cream: [190, 185, 172, 0.78, 0],
  alu: [163, 163, 161, 0.5, 0.4],
  steel: [104, 104, 103, 0.62, 0.3],
  gunmetal: [62, 62, 64, 0.66, 0.25],
  rubber: [34, 35, 38, 0.85, 0],
  yellow: [214, 164, 32, 0.55, 0.05],
  orange: [196, 92, 28, 0.6, 0],
  red: [168, 40, 34, 0.6, 0],
  blue: [40, 72, 140, 0.55, 0],
  green: [34, 120, 66, 0.6, 0],
  dusty: [128, 122, 113, 0.88, 0.1],
  screen: [14, 16, 20, 0.45, 0],
  bag: [176, 164, 140, 0.9, 0],
  gold: [186, 138, 66, 0.52, 0.8],
  shadow: [10, 10, 11, 0.95, 0],
} satisfies Record<string, [number, number, number, number, number]>;
export type Finish = keyof typeof FINISHES;
const FINISH_NAMES = Object.keys(FINISHES) as Finish[];
/** Height of the finishes strip in V. */
const STRIP = 0.125;

/** UV that samples one finish. */
export const finishUV = (name: Finish): [number, number] => [
  (FINISH_NAMES.indexOf(name) + 0.5) / FINISH_NAMES.length,
  STRIP / 2,
];

/** Decal rectangles in pixels from the top-left of the 512 px atlas: x, y, w, h. */
const SIGNS = {
  name: [0, 0, 256, 112],
  flag: [264, 0, 150, 100],
  hazard: [0, 120, 256, 32],
  rescue: [264, 108, 120, 60],
  connectors: [0, 160, 192, 128],
  grille: [200, 176, 128, 96],
  tag: [420, 0, 88, 60],
  weave: [344, 176, 96, 192],
} satisfies Record<string, [number, number, number, number]>;
export type Sign = keyof typeof SIGNS;

/** UV rectangle `[u0, v0, u1, v1]` of a decal. */
export function signUV(name: Sign): [number, number, number, number] {
  const [x, y, w, h] = SIGNS[name];
  const pad = 1.5;
  return [(x + pad) / 512, 1 - (y + h - pad) / 512, (x + w - pad) / 512, 1 - (y + pad) / 512];
}

/** One atlas for every solid-coloured fitting plus the lettering, so all hardware shares a material. */
export const hardwareMaps = once(() => {
  const S = 512;
  const g = canvas2d(S, S);
  const orm = canvas2d(S, S);
  g.fillStyle = '#e2e3e2';
  g.fillRect(0, 0, S, S);
  orm.fillStyle = 'rgb(255,168,4)';
  orm.fillRect(0, 0, S, S);

  const w = S / FINISH_NAMES.length;
  FINISH_NAMES.forEach((name, i) => {
    const [r, gr, b, rough, metal] = FINISHES[name];
    g.fillStyle = `rgb(${r},${gr},${b})`;
    g.fillRect(i * w, S * (1 - STRIP), w, S * STRIP);
    orm.fillStyle = `rgb(255,${Math.round(rough * 255)},${Math.round(metal * 255)})`;
    orm.fillRect(i * w, S * (1 - STRIP), w, S * STRIP);
  });

  const area = (name: Sign) => SIGNS[name];
  {
    const [x, y, ww, h] = area('name');
    g.fillStyle = '#23262c';
    g.font = '700 84px Arial, Helvetica, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('MPH', x + ww / 2, y + h / 2 + 4);
  }
  {
    const [x, y, ww, h] = area('flag');
    ['#1c8a4c', '#eceeec', '#c02f38'].forEach((c, i) => {
      g.fillStyle = c;
      g.fillRect(x + (i * ww) / 3, y, ww / 3, h);
    });
  }
  {
    const [x, y, ww, h] = area('hazard');
    g.save();
    g.beginPath();
    g.rect(x, y, ww, h);
    g.clip();
    g.fillStyle = '#d3a11f';
    g.fillRect(x, y, ww, h);
    g.fillStyle = '#1c1d20';
    for (let i = -1; i < 9; i++) {
      g.beginPath();
      g.moveTo(x + i * 32, y + h);
      g.lineTo(x + i * 32 + 16, y + h);
      g.lineTo(x + i * 32 + 16 + h, y);
      g.lineTo(x + i * 32 + h, y);
      g.fill();
    }
    g.restore();
  }
  {
    const [x, y, ww, h] = area('rescue');
    g.fillStyle = '#b8322a';
    g.fillRect(x, y, ww, h);
    g.fillStyle = '#f2f2ef';
    g.font = '700 21px Arial, Helvetica, sans-serif';
    g.fillText('HATCH', x + ww / 2, y + 20);
    g.fillText('RELEASE', x + ww / 2, y + 43);
  }
  {
    // Umbilical plate: two rows of round connectors with colour rings.
    const [x, y, ww, h] = area('connectors');
    g.fillStyle = '#8f949b';
    g.fillRect(x, y, ww, h);
    const rings = ['#c45c1c', '#2f5da8', '#c45c1c', '#b8322a', '#2f8a50', '#2f5da8', '#d3a11f', '#d3a11f'];
    rings.forEach((c, i) => {
      const cx = x + 26 + (i % 4) * 46.5;
      const cy = y + 34 + Math.floor(i / 4) * 60;
      for (const [r, fill] of [
        [18, c],
        [14, '#3b3e44'],
        [8, '#15161a'],
      ] as const) {
        g.fillStyle = fill;
        g.beginPath();
        g.arc(cx, cy, r, 0, TAU);
        g.fill();
      }
    });
  }
  {
    const [x, y, ww, h] = area('grille');
    g.fillStyle = '#6d7178';
    g.fillRect(x, y, ww, h);
    g.fillStyle = '#17181b';
    for (let i = 0; i < 8; i++) g.fillRect(x + 8, y + 7 + i * 11, ww - 16, 6);
  }
  {
    const [x, y, ww, h] = area('tag');
    g.fillStyle = '#2b2e34';
    g.font = '600 13px Arial, Helvetica, sans-serif';
    ['EVA TOOLS', 'KIT 04', 'MASS 38 KG'].forEach((line, i) => g.fillText(line, x + ww / 2, y + 13 + i * 17));
    g.strokeStyle = '#2b2e34';
    g.strokeRect(x + 2, y + 2, ww - 4, h - 4);
  }
  {
    // Woven tread strip, dustier towards the middle where it meets the ground.
    const [x, y, ww, h] = area('weave');
    g.save();
    g.beginPath();
    g.rect(x, y, ww, h);
    g.clip();
    g.fillStyle = '#2a2927';
    g.fillRect(x, y, ww, h);
    for (const [colour, width] of [
      ['#4e4b46', 9],
      ['#a09a8f', 5],
    ] as const) {
      g.strokeStyle = colour;
      g.lineWidth = width;
      for (let i = -8; i < 8; i++) {
        for (const dir of [-1, 1]) {
          g.beginPath();
          g.moveTo(x + i * 24, dir > 0 ? y : y + h);
          g.lineTo(x + i * 24 + h, dir > 0 ? y + h : y);
          g.stroke();
        }
      }
    }
    const dust = g.createLinearGradient(0, y, 0, y + h);
    dust.addColorStop(0, 'rgba(126,119,108,0.1)');
    dust.addColorStop(0.5, 'rgba(126,119,108,0.55)');
    dust.addColorStop(1, 'rgba(126,119,108,0.1)');
    g.fillStyle = dust;
    g.fillRect(x, y, ww, h);
    g.restore();
  }
  return { map: canvasTexture(g, true), ormMap: canvasTexture(orm, false) };
});

// ---------------------------------------------------------------------------
// Solar blanket and windows

/** Roll-out solar blanket: cells in the left half of the tile, the kapton back in the right half. */
export const solarBlanketMap = once((): THREE.Texture => {
  const S = 512;
  const half = S / 2;
  const g = canvas2d(S, S);
  const rand = mulberry32(77);
  g.fillStyle = '#7b8089';
  g.fillRect(0, 0, half, S);
  const cols = 8;
  const rows = 12;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = 10 + (c * (half - 20)) / cols;
      const y = (r * S) / rows;
      const w = (half - 20) / cols - 1;
      const h = S / rows - 1;
      const k = rand() * 9;
      g.fillStyle = `rgb(${17 + k},${23 + k},${47 + k * 1.7})`;
      g.beginPath();
      // Clipped cell corners.
      g.moveTo(x + 4, y + 1);
      g.lineTo(x + w - 4, y + 1);
      g.lineTo(x + w, y + 5);
      g.lineTo(x + w, y + h - 4);
      g.lineTo(x + w - 4, y + h);
      g.lineTo(x + 4, y + h);
      g.lineTo(x, y + h - 4);
      g.lineTo(x, y + 5);
      g.fill();
      g.fillStyle = 'rgba(176,186,206,0.35)';
      g.fillRect(x + w * 0.33, y + 1, 1, h);
      g.fillRect(x + w * 0.67, y + 1, 1, h);
    }
  }
  g.fillStyle = '#8d8272';
  g.fillRect(half, 0, half, S);
  g.fillStyle = 'rgba(60,52,42,0.35)';
  for (let r = 0; r < rows; r++) g.fillRect(half, (r * S) / rows - 1, half, 2);
  g.fillStyle = '#a56a35';
  for (const u of [0.12, 0.5, 0.88]) g.fillRect(half + u * half - 5, 0, 10, S);
  return canvasTexture(g, true);
});

/** Left half: a cabin seen through a window, lit from above. Right half: plain white for lamps. */
export const cabinGlowMap = once((): THREE.Texture => {
  const S = 128;
  const g = canvas2d(S * 2, S);
  const light = g.createLinearGradient(0, 0, 0, S);
  light.addColorStop(0, '#ffe6bd');
  light.addColorStop(0.32, '#e0a869');
  light.addColorStop(1, '#5a3a20');
  g.fillStyle = light;
  g.fillRect(0, 0, S, S);
  g.fillStyle = 'rgba(38,24,14,0.72)';
  // Racks, a stowage bag and a tablet arm in silhouette.
  g.fillRect(10, 44, 30, 84);
  g.fillRect(88, 30, 34, 98);
  g.fillRect(46, 92, 38, 36);
  g.fillStyle = 'rgba(255,238,205,0.75)';
  g.fillRect(94, 42, 22, 5);
  g.fillRect(16, 60, 17, 12);
  g.fillStyle = '#ffffff';
  g.fillRect(S, 0, S, S);
  return canvasTexture(g, true);
});

// ---------------------------------------------------------------------------
// Regolith

/** Heaped, shovelled regolith: clods and grit over soft lumps. */
export const heapedRegolithMaps = once((): PbrMaps => {
  const S = 512;
  const heights = new Float32Array(S * S);
  const rand = mulberry32(6021);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) heights[y * S + x] = periodicFbm((x / S) * 6, (y / S) * 6, 6, 6, 19) * 11;
  }
  for (let k = 0; k < 1500; k++) {
    const r = 1.2 + rand() ** 5 * 9;
    const cx = Math.floor(rand() * S);
    const cy = Math.floor(rand() * S);
    const reach = Math.ceil(r);
    for (let dy = -reach; dy <= reach; dy++) {
      for (let dx = -reach; dx <= reach; dx++) {
        const d = Math.hypot(dx, dy) / r;
        if (d >= 1) continue;
        heights[((cy + dy + S) % S) * S + ((cx + dx + S) % S)] += r * 0.3 * (1 - d * d);
      }
    }
  }
  const map = new Uint8Array(S * S * 4);
  for (let i = 0; i < S * S; i++) {
    const g = 152 + heights[i] * 1.6 + (rand() - 0.5) * 14;
    map[i * 4] = Math.min(255, g);
    map[i * 4 + 1] = Math.min(255, g * 0.985);
    map[i * 4 + 2] = Math.min(255, g * 0.955);
    map[i * 4 + 3] = 255;
  }
  return { map: dataTexture(map, S, S, true), normalMap: normalMapFromHeights(heights, S, S, 0.5) };
});

/**
 * Marks pressed into the ground. Left half: a wheel track whose cleat bars repeat along v.
 * Right half: one boot print, toe towards +v. Alpha feathers both into the soil.
 */
export const groundMarkMaps = once((): PbrMaps => {
  const S = 256;
  const half = S / 2;
  const noise = makeNoise(118);
  const heights = new Float32Array(S * S);
  const map = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    const v = y / S;
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const grit = noise(x * 0.21, y * 0.21) * 0.6 + noise(x * 0.06, y * 0.06) * 0.4;
      let depth: number;
      let alpha: number;
      if (x < half) {
        const u = (x / half) * 2 - 1;
        const inside = smoothstep(0.86, 0.7, Math.abs(u) + grit * 0.05);
        const cleat = smoothstep(0.3, 0.6, Math.abs(((v * 8 + Math.abs(u) * 0.35) % 1) - 0.5) * 2);
        const rim = Math.exp(-(((Math.abs(u) - 0.86) / 0.07) ** 2));
        depth = inside * (0.55 + cleat * 0.45) - rim * 0.6;
        alpha = smoothstep(1, 0.7, Math.abs(u) + grit * 0.12) * (0.72 + grit * 0.25);
      } else {
        // Sole outline: broad forefoot and narrower heel, blended through the waist.
        const u = ((x - half) / half) * 2 - 1;
        const fore = Math.hypot(u / 0.66, (v - 0.63) / 0.29);
        const heel = Math.hypot(u / 0.54, (v - 0.28) / 0.21);
        const r = -Math.log(Math.exp(-7 * fore) + Math.exp(-7 * heel)) / 7;
        const inside = smoothstep(1.04, 0.88, r + grit * 0.06);
        const rib = smoothstep(0.35, 0.65, Math.abs(((v * 13) % 1) - 0.5) * 2);
        const rim = Math.exp(-(((r - 1.14) / 0.12) ** 2));
        depth = inside * (0.6 + rib * 0.4) - rim * 0.3;
        alpha = smoothstep(1.4, 0.95, r);
      }
      heights[i] = -depth * 7 + grit * 1.2;
      const g = 158 - Math.max(0, depth) * 38 - Math.min(0, depth) * 12 + grit * 9;
      map[i * 4] = g;
      map[i * 4 + 1] = g * 0.985;
      map[i * 4 + 2] = g * 0.955;
      map[i * 4 + 3] = alpha * 255;
    }
  }
  return { map: dataTexture(map, S, S, true, 8), normalMap: normalMapFromHeights(heights, S, S, 0.5) };
});
