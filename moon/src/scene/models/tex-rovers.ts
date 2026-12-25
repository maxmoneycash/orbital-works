import * as THREE from 'three';
import type { PartBuilder } from '../build';
import { hash3, mulberry32, periodicFbm, periodicNoise, smoothstep } from '../noise';
import { beam, bevelBox, card, facets, plate, tube, turned, type Vec2, type Vec3 } from './hardsurface';

/**
 * One material for all rover and lander hardware. Paint, composite, foil, solar cells and lettering live
 * in a single atlas (albedo, roughness/metalness, normal), and dust plus contact occlusion are baked into
 * vertex colours, so a whole vehicle body is one or two draw calls.
 */

const S = 1024;
/** Texels kept clear of a cell's edge so mipmaps never pull in the neighbour. */
const GUTTER = 5;

interface Cell {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Metres covered by the cell's width; larger parts stretch the cell to fit. */
  span: number;
}

interface FinishSpec extends Cell {
  color: number;
  rough: number;
  metal: number;
}

const finish = (x: number, y: number, w: number, h: number, span: number, color: number, rough: number, metal: number): FinishSpec => ({
  x,
  y,
  w,
  h,
  span,
  color,
  rough,
  metal,
});

/** Surface finishes. Colours are sRGB means; the painter adds wear around them. */
const FINISHES = {
  white: finish(0, 0, 256, 256, 1.1, 0xc9c9c6, 0.52, 0.02),
  fabric: finish(256, 0, 256, 256, 0.5, 0xb9b7b0, 0.85, 0),
  dark: finish(512, 0, 256, 256, 1, 0x34373c, 0.5, 0.35),
  alloy: finish(768, 0, 256, 256, 1, 0x92969b, 0.48, 0.85),
  blackFoil: finish(0, 256, 256, 256, 0.8, 0x1f2024, 0.4, 0.55),
  silverFoil: finish(256, 256, 256, 256, 0.9, 0xa7aaaf, 0.42, 0.9),
  goldFoil: finish(512, 256, 256, 256, 0.9, 0xc79a4b, 0.38, 0.92),
  solar: finish(768, 256, 256, 256, 1, 0x11141f, 0.3, 0.35),
  tread: finish(0, 512, 256, 128, 0.36, 0xb9b3a4, 0.78, 0),
  weave: finish(0, 640, 256, 128, 0.36, 0x5d6065, 0.55, 0.8),
  grille: finish(256, 512, 256, 128, 0.5, 0x3d4046, 0.45, 0.7),
  radiator: finish(256, 640, 256, 128, 0.8, 0xa9afb8, 0.42, 0.35),
  rubber: finish(512, 512, 128, 128, 0.4, 0x1b1c1f, 0.85, 0),
  orange: finish(640, 512, 128, 128, 0.6, 0xd2601a, 0.5, 0.02),
  yellow: finish(768, 512, 128, 128, 0.6, 0xdfae1c, 0.5, 0.02),
  copper: finish(896, 512, 128, 128, 0.6, 0x9b5a34, 0.4, 0.8),
  lens: finish(512, 640, 128, 128, 0.4, 0x0b0d12, 0.12, 0.4),
  gold: finish(640, 640, 128, 128, 0.4, 0xd6a13a, 0.18, 1),
  red: finish(768, 640, 128, 128, 0.6, 0xb0302a, 0.5, 0.02),
  steel: finish(896, 640, 128, 128, 0.6, 0x6f747b, 0.42, 0.85),
} satisfies Record<string, FinishSpec>;

export type Finish = keyof typeof FINISHES;
const FINISH_LIST = Object.entries(FINISHES) as [Finish, FinishSpec][];

/** Artwork cells: x, y, w, h in texels. All sit on white paint unless noted. */
const ART = {
  flagStripes: [0, 768, 152, 88],
  flagDisc: [152, 768, 120, 88],
  ltv1: [272, 768, 256, 88],
  ltv2: [528, 768, 256, 88],
  flip: [784, 768, 240, 88],
  cruiser: [0, 856, 512, 72],
  griffin: [512, 856, 320, 72],
  hazard: [832, 856, 192, 36],
  noStep: [832, 892, 192, 36],
  caution: [0, 928, 176, 96],
  plate: [176, 928, 136, 96],
  display: [312, 928, 200, 96],
  arrow: [512, 928, 80, 96],
  amber: [592, 928, 48, 48],
  marker: [640, 928, 48, 48],
  lamp: [688, 928, 48, 48],
  cool: [736, 928, 48, 48],
} satisfies Record<string, [number, number, number, number]>;

export type Art = keyof typeof ART;

const css = (hex: number) => `#${hex.toString(16).padStart(6, '0')}`;

function layer(): CanvasRenderingContext2D {
  const c = document.createElement('canvas');
  c.width = c.height = S;
  return c.getContext('2d')!;
}

/** Broad stains and small scuffs that keep large painted areas from looking like flat plastic. */
function wear(albedo: CanvasRenderingContext2D, orm: CanvasRenderingContext2D, f: FinishSpec, rand: () => number) {
  const dark = f.color & 0xff ? (f.color & 0xff) < 90 : true;
  const strength = f.metal > 0.5 ? 0.05 : 0.07;
  const blot = (ctx: CanvasRenderingContext2D, rgb: string, alpha: number, r: number) => {
    const x = f.x + rand() * f.w;
    const y = f.y + rand() * f.h;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(${rgb},${alpha})`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  };
  for (const ctx of [albedo, orm]) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(f.x, f.y, f.w, f.h);
    ctx.clip();
  }
  const area = (f.w * f.h) / 65536;
  for (let i = 0; i < 26 * area; i++) {
    blot(albedo, rand() < 0.5 ? '120,112,100' : dark ? '150,150,150' : '255,255,255', strength * (0.5 + rand()), 14 + rand() * 60);
    blot(orm, rand() < 0.55 ? '255,255,0' : '0,20,0', 0.06 + rand() * 0.07, 8 + rand() * 46);
  }
  for (let i = 0; i < 34 * area; i++) {
    const x = f.x + rand() * f.w;
    const y = f.y + rand() * f.h;
    const a = rand() * Math.PI;
    const len = 4 + rand() * 22;
    for (const [ctx, style] of [
      [albedo, dark ? 'rgba(170,170,168,0.10)' : 'rgba(80,78,74,0.10)'],
      [orm, 'rgba(255,220,0,0.12)'],
    ] as const) {
      ctx.strokeStyle = style;
      ctx.lineWidth = 0.8 + rand() * 0.7;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
      ctx.stroke();
    }
  }
  albedo.restore();
  orm.restore();
}

/** Relief of one finish in texels of height, sampled at cell-relative texel (x, y). */
type Relief = (x: number, y: number, f: FinishSpec) => number;

const crinkle: Relief = (x, y, f) => {
  const u = (x / f.w) * 5;
  const v = (y / f.h) * 5;
  const wx = periodicNoise(u, v, 5, 71) * 0.45;
  const a = 1 - Math.abs(periodicNoise(u + wx, v - wx, 5, 911));
  const b = 1 - Math.abs(periodicNoise((u - wx) * 2, (v + wx) * 2, 10, 415));
  const c = 1 - Math.abs(periodicNoise(u * 5, v * 5, 25, 87));
  return a ** 4 * 5 + b ** 3 * 3.6 + c * c * 1.5;
};

const RELIEFS: Partial<Record<Finish, Relief>> = {
  blackFoil: crinkle,
  silverFoil: crinkle,
  goldFoil: crinkle,
  // Quilted soft goods: a woven grain with slack folds.
  fabric: (x, y, f) =>
    periodicFbm((x / f.w) * 4, (y / f.h) * 7, 4, 3, 33) * 5 + Math.sin(x * 1.6) * 0.16 + Math.sin(y * 1.6) * 0.16,
  // Fine lateral ribs of a flexible composite tread.
  tread: (_x, y) => Math.max(0, Math.sin((y / 128) * Math.PI * 2 * 9)) ** 0.6 * 0.7,
  // Woven steel wire: over-under in both directions.
  weave: (x, y) => {
    const s = 12.8;
    const i = Math.floor(x / s);
    const j = Math.floor(y / s);
    const fx = Math.sin(((x % s) / s) * Math.PI);
    const fy = Math.sin(((y % s) / s) * Math.PI);
    return (i + j) % 2 === 0 ? fx * (0.7 + 0.3 * fy) * 1.9 : fy * (0.7 + 0.3 * fx) * 1.9;
  },
  solar: (x, y) => (x % 32 < 2 || y % 32 < 2 ? -0.7 : 0),
  radiator: (x, y) => (x % 32 < 2 || y % 32 < 2 ? -0.8 : 0),
  white: (x, y, f) => periodicFbm((x / f.w) * 6, (y / f.h) * 6, 6, 3, 19) * 0.22,
  dark: (x, y, f) => periodicFbm((x / f.w) * 40, (y / f.h) * 40, 40, 2, 23) * 0.07,
};

/** Normal map for the finishes that have relief; everything else stays flat. */
function reliefLayer(): CanvasRenderingContext2D {
  const ctx = layer();
  ctx.fillStyle = 'rgb(128,128,255)';
  ctx.fillRect(0, 0, S, S);
  for (const [name, f] of FINISH_LIST) {
    const relief = RELIEFS[name];
    if (!relief) continue;
    const heights = new Float32Array(f.w * f.h);
    for (let y = 0; y < f.h; y++) for (let x = 0; x < f.w; x++) heights[y * f.w + x] = relief(x, y, f);
    const img = ctx.createImageData(f.w, f.h);
    for (let y = 0; y < f.h; y++) {
      for (let x = 0; x < f.w; x++) {
        const left = heights[y * f.w + Math.max(0, x - 1)];
        const right = heights[y * f.w + Math.min(f.w - 1, x + 1)];
        const above = heights[Math.max(0, y - 1) * f.w + x];
        const below = heights[Math.min(f.h - 1, y + 1) * f.w + x];
        const nx = (left - right) * 0.5;
        // Canvas rows run down while texture v runs up.
        const ny = (below - above) * 0.5;
        const inv = 1 / Math.sqrt(nx * nx + ny * ny + 1);
        const i = (y * f.w + x) * 4;
        img.data[i] = (nx * inv * 0.5 + 0.5) * 255;
        img.data[i + 1] = (ny * inv * 0.5 + 0.5) * 255;
        img.data[i + 2] = (inv * 0.5 + 0.5) * 255;
        img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, f.x, f.y);
  }
  return ctx;
}

/** Triple-junction cells: near-black blue tiles with clipped corners on a copper-toned substrate. */
function paintSolar(albedo: CanvasRenderingContext2D, orm: CanvasRenderingContext2D, rand: () => number) {
  const f = FINISHES.solar;
  albedo.fillStyle = '#54402f';
  albedo.fillRect(f.x, f.y, f.w, f.h);
  orm.fillStyle = 'rgb(255,120,150)';
  orm.fillRect(f.x, f.y, f.w, f.h);
  const s = 32;
  for (let j = 0; j < f.h / s; j++) {
    for (let i = 0; i < f.w / s; i++) {
      const x = f.x + i * s + 1;
      const y = f.y + j * s + 1;
      const w = s - 2;
      const tone = 13 + rand() * 7;
      albedo.fillStyle = `rgb(${tone},${tone + 3},${tone * 1.9 + 8})`;
      orm.fillStyle = `rgb(255,${98 + rand() * 24},26)`;
      for (const ctx of [albedo, orm]) {
        ctx.beginPath();
        ctx.moveTo(x + 5, y);
        ctx.lineTo(x + w - 5, y);
        ctx.lineTo(x + w, y + 5);
        ctx.lineTo(x + w, y + w - 5);
        ctx.lineTo(x + w - 5, y + w);
        ctx.lineTo(x + 5, y + w);
        ctx.lineTo(x, y + w - 5);
        ctx.lineTo(x, y + 5);
        ctx.closePath();
        ctx.fill();
      }
      albedo.fillStyle = 'rgba(150,155,170,0.3)';
      albedo.fillRect(x + w * 0.5, y + 1, 1, w - 2);
    }
  }
}

/** Triangular perforations of an isogrid grille, punched dark. */
function paintGrille(albedo: CanvasRenderingContext2D, orm: CanvasRenderingContext2D) {
  const f = FINISHES.grille;
  const s = 21.33;
  const h = 21.33;
  for (let j = 0; j < 6; j++) {
    for (let i = -1; i < 25; i++) {
      const up = i % 2 === 0;
      const x = f.x + (i * s) / 2 + (j % 2) * (s / 2);
      const y = f.y + j * h;
      if (x < f.x || x + s > f.x + f.w) continue;
      const m = 3.2;
      for (const [ctx, style] of [
        [albedo, '#060708'],
        [orm, 'rgb(255,240,0)'],
      ] as const) {
        ctx.fillStyle = style;
        ctx.beginPath();
        if (up) {
          ctx.moveTo(x + s / 2, y + m * 1.3);
          ctx.lineTo(x + s - m, y + h - m * 0.7);
          ctx.lineTo(x + m, y + h - m * 0.7);
        } else {
          ctx.moveTo(x + s / 2, y + h - m * 1.3);
          ctx.lineTo(x + s - m, y + m * 0.7);
          ctx.lineTo(x + m, y + m * 0.7);
        }
        ctx.closePath();
        ctx.fill();
      }
    }
  }
}

function paintLines(ctx: CanvasRenderingContext2D, f: Cell, step: number, style: string, width: number) {
  ctx.fillStyle = style;
  for (let x = 0; x < f.w; x += step) ctx.fillRect(f.x + x, f.y, width, f.h);
  for (let y = 0; y < f.h; y += step) ctx.fillRect(f.x, f.y + y, f.w, width);
}

function averageColor(ctx: CanvasRenderingContext2D, f: Cell): string {
  const { data } = ctx.getImageData(f.x, f.y, f.w, f.h);
  const sum = [0, 0, 0];
  for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c++) sum[c] += data[i + c];
  return `rgb(${sum.map((v) => Math.round((v * 4) / data.length)).join(',')})`;
}

/** Lettering, placards and lamp faces. Generic markings only. */
function paintArt(albedo: CanvasRenderingContext2D, orm: CanvasRenderingContext2D) {
  // Placards share the worn paint's average tone, or they would show as clean rectangles.
  albedo.fillStyle = averageColor(albedo, FINISHES.white);
  albedo.fillRect(0, 768, S, 256);
  orm.fillStyle = 'rgb(255,122,5)';
  orm.fillRect(0, 768, S, 256);
  const text = (label: string, art: Art, font: string, color: string, dy = 0) => {
    const [x, y, w, h] = ART[art];
    albedo.fillStyle = color;
    albedo.font = font;
    albedo.textAlign = 'center';
    albedo.textBaseline = 'middle';
    albedo.fillText(label, x + w / 2, y + h / 2 + dy, w - 12);
  };
  const face = '"Space Grotesk", "Arial Narrow", Arial, sans-serif';
  const fill = (art: Art, color: string, rough: number, metal = 0) => {
    const [x, y, w, h] = ART[art];
    albedo.fillStyle = color;
    albedo.fillRect(x, y, w, h);
    orm.fillStyle = `rgb(255,${rough * 255},${metal * 255})`;
    orm.fillRect(x, y, w, h);
  };

  {
    const [x, y, w, h] = ART.flagStripes;
    const [fx, fy, fw, fh] = [x + 10, y + 8, w - 20, h - 16];
    for (let s = 0; s < 13; s++) {
      albedo.fillStyle = s % 2 === 0 ? '#a8242f' : '#eceae6';
      albedo.fillRect(fx, fy + (s * fh) / 13, fw, fh / 13 + 0.5);
    }
    albedo.fillStyle = '#2c3560';
    albedo.fillRect(fx, fy, fw * 0.42, (fh * 7) / 13);
    albedo.fillStyle = '#e8e8ea';
    for (let r = 0; r < 4; r++) for (let q = 0; q < 5; q++) albedo.fillRect(fx + 6 + q * 10, fy + 5 + r * 9, 2.4, 2.4);
  }
  {
    const [x, y, w, h] = ART.flagDisc;
    albedo.fillStyle = '#f2f1ee';
    albedo.fillRect(x + 8, y + 8, w - 16, h - 16);
    albedo.strokeStyle = 'rgba(60,60,60,0.35)';
    albedo.strokeRect(x + 8, y + 8, w - 16, h - 16);
    albedo.fillStyle = '#b5202e';
    albedo.beginPath();
    albedo.arc(x + w / 2, y + h / 2, h * 0.24, 0, Math.PI * 2);
    albedo.fill();
  }
  text('LTV 01', 'ltv1', `700 62px ${face}`, '#23262b', 3);
  text('LTV 02', 'ltv2', `700 62px ${face}`, '#23262b', 3);
  fill('flip', '#1f2024', 0.45, 0.4);
  text('FLIP', 'flip', `700 62px ${face}`, '#d2601a', 3);
  text('LUNAR CRUISER', 'cruiser', `700 54px ${face}`, '#23262b', 3);
  fill('griffin', '#c3c6cb', 0.45, 0.8);
  text('GRIFFIN-1', 'griffin', `700 50px ${face}`, '#23262b', 3);
  {
    const [x, y, w, h] = ART.hazard;
    fill('hazard', '#dfae1c', 0.55);
    albedo.save();
    albedo.beginPath();
    albedo.rect(x, y, w, h);
    albedo.clip();
    albedo.fillStyle = '#17181a';
    for (let i = -2; i < w / 24; i++) {
      albedo.beginPath();
      albedo.moveTo(x + i * 24, y + h);
      albedo.lineTo(x + i * 24 + h, y);
      albedo.lineTo(x + i * 24 + h + 12, y);
      albedo.lineTo(x + i * 24 + 12, y + h);
      albedo.fill();
    }
    albedo.restore();
  }
  text('NO STEP', 'noStep', `700 24px ${face}`, '#a8242f', 2);
  {
    const [x, y, w] = ART.caution;
    albedo.fillStyle = '#dfae1c';
    albedo.fillRect(x + 8, y + 8, w - 16, 30);
    albedo.fillStyle = '#17181a';
    albedo.font = `700 23px ${face}`;
    albedo.textAlign = 'center';
    albedo.fillText('CAUTION', x + w / 2, y + 25);
    albedo.font = `600 14px ${face}`;
    ['PINCH POINT', 'KEEP GLOVES CLEAR'].forEach((line, i) => albedo.fillText(line, x + w / 2, y + 54 + i * 20));
    albedo.strokeStyle = '#17181a';
    albedo.lineWidth = 2;
    albedo.strokeRect(x + 8, y + 8, w - 16, 80);
  }
  {
    // Data plate: rows of small print on bare metal.
    const [x, y, w, h] = ART.plate;
    fill('plate', '#9a9ea4', 0.45, 0.8);
    const rand = mulberry32(77);
    albedo.fillStyle = '#2a2c30';
    for (let r = 0; r < 7; r++) albedo.fillRect(x + 12, y + 14 + r * 10, (w - 30) * (0.4 + rand() * 0.6), 3.4);
    albedo.strokeStyle = '#4c5056';
    albedo.strokeRect(x + 5, y + 5, w - 10, h - 10);
  }
  {
    // Crew display: horizon tape, map and status bars.
    const [x, y, , h] = ART.display;
    fill('display', '#04070a', 0.2, 0.1);
    albedo.strokeStyle = '#3f9fb8';
    albedo.lineWidth = 1.5;
    for (let r = 10; r < 44; r += 11) {
      albedo.beginPath();
      albedo.arc(x + 52, y + h / 2, r, 0, Math.PI * 2);
      albedo.stroke();
    }
    albedo.strokeStyle = '#d9e6ea';
    albedo.beginPath();
    albedo.moveTo(x + 18, y + h - 20);
    albedo.lineTo(x + 40, y + 52);
    albedo.lineTo(x + 58, y + 44);
    albedo.lineTo(x + 84, y + 16);
    albedo.stroke();
    const rand = mulberry32(5);
    for (let r = 0; r < 6; r++) {
      albedo.fillStyle = r === 4 ? '#d79a2b' : '#5fb58a';
      albedo.fillRect(x + 110, y + 12 + r * 13, 18 + rand() * 56, 6);
    }
  }
  {
    const [x, y, w, h] = ART.arrow;
    albedo.fillStyle = '#a8242f';
    albedo.beginPath();
    albedo.moveTo(x + w / 2, y + 10);
    albedo.lineTo(x + w - 14, y + 46);
    albedo.lineTo(x + w * 0.62, y + 46);
    albedo.lineTo(x + w * 0.62, y + h - 10);
    albedo.lineTo(x + w * 0.38, y + h - 10);
    albedo.lineTo(x + w * 0.38, y + 46);
    albedo.lineTo(x + 14, y + 46);
    albedo.fill();
  }
  fill('amber', '#ff9a2a', 0.4);
  fill('marker', '#ff3a26', 0.4);
  fill('lamp', '#ffffff', 0.4);
  fill('cool', '#cfe6ff', 0.4);
}

interface AtlasMaps {
  map: THREE.Texture;
  orm: THREE.Texture;
  normal: THREE.Texture;
}

let atlas: AtlasMaps | null = null;

function atlasMaps(): AtlasMaps {
  if (atlas) return atlas;
  const albedo = layer();
  const orm = layer();
  FINISH_LIST.forEach(([name, f], i) => {
    const rand = mulberry32(900 + i);
    albedo.fillStyle = css(f.color);
    albedo.fillRect(f.x, f.y, f.w, f.h);
    orm.fillStyle = `rgb(255,${f.rough * 255},${f.metal * 255})`;
    orm.fillRect(f.x, f.y, f.w, f.h);
    if (name === 'solar') paintSolar(albedo, orm, rand);
    if (name === 'lens' || name === 'gold') return;
    wear(albedo, orm, f, rand);
    if (name === 'grille') paintGrille(albedo, orm);
    if (name === 'radiator') paintLines(albedo, f, 32, 'rgba(70,76,88,0.55)', 1.6);
  });
  paintArt(albedo, orm);
  const texture = (ctx: CanvasRenderingContext2D, srgb: boolean) => {
    const t = new THREE.CanvasTexture(ctx.canvas);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  };
  atlas = { map: texture(albedo, true), orm: texture(orm, false), normal: texture(reliefLayer(), false) };
  return atlas;
}

// ---------------------------------------------------------------------------
// Kit

/** Emissive strength of a lit headlight lens: just enough to bloom at its centre. */
export const LAMP_GLOW = 2.2;

export interface RoverMaterials {
  /** Everything opaque; needs the vertex colours that `weather` bakes. */
  body: THREE.MeshStandardMaterial;
  /** Displays and small marker lights: glows with the atlas colours. */
  glow: THREE.MeshStandardMaterial;
  /** Headlight lenses. */
  lamp: THREE.MeshStandardMaterial;
}

export function roverMaterials(): RoverMaterials {
  const { map, orm, normal } = atlasMaps();
  return {
    body: new THREE.MeshStandardMaterial({
      map,
      roughnessMap: orm,
      metalnessMap: orm,
      normalMap: normal,
      roughness: 1,
      metalness: 1,
      vertexColors: true,
    }),
    glow: new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 0.3, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: 1.3 }),
    lamp: new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.15, metalness: 0.2, emissive: 0xfff3df, emissiveIntensity: LAMP_GLOW }),
  };
}

/** Maps metric UVs into a finish cell, shifted by `seed` so neighbouring parts never share a stain. */
export function applyFinish(geo: THREE.BufferGeometry, name: Finish, seed = 0): THREE.BufferGeometry {
  const f: Cell = FINISHES[name];
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  let u0 = Infinity;
  let u1 = -Infinity;
  let v0 = Infinity;
  let v1 = -Infinity;
  for (let i = 0; i < uv.count; i++) {
    u0 = Math.min(u0, uv.getX(i));
    u1 = Math.max(u1, uv.getX(i));
    v0 = Math.min(v0, uv.getY(i));
    v1 = Math.max(v1, uv.getY(i));
  }
  const w = f.w - GUTTER * 2;
  const h = f.h - GUTTER * 2;
  const perMetre = f.w / f.span;
  const ku = Math.min(perMetre, w / Math.max(1e-6, u1 - u0));
  const kv = Math.min(perMetre, h / Math.max(1e-6, v1 - v0));
  const x = f.x + GUTTER + (w - (u1 - u0) * ku) * hash3(seed, 3, 11);
  const y = f.y + GUTTER + (h - (v1 - v0) * kv) * hash3(seed, 7, 5);
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, (x + (uv.getX(i) - u0) * ku) / S, 1 - (y + (v1 - uv.getY(i)) * kv) / S);
  }
  return geo;
}

/** Maps 0..1 UVs onto a piece of artwork. */
export function applyArt(geo: THREE.BufferGeometry, name: Art): THREE.BufferGeometry {
  const [x, y, w, h] = ART[name];
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  const inset = 1.5;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(
      i,
      (x + inset + uv.getX(i) * (w - inset * 2)) / S,
      1 - (y + inset + (1 - uv.getY(i)) * (h - inset * 2)) / S,
    );
  }
  return geo;
}

export const artAspect = (name: Art) => ART[name][2] / ART[name][3];

export interface Placement {
  at?: Vec3;
  rot?: Vec3;
  /** Fine part: hidden at distance and casts no shadow. */
  detail?: boolean;
  cast?: boolean;
}

/** Shorthand for bolting finished parts onto a PartBuilder in metres. */
export class RoverKit {
  private seed = 0;

  constructor(
    readonly b: PartBuilder,
    readonly materials: RoverMaterials,
    readonly low: boolean,
  ) {}

  /** Same kit writing into another builder, for sub-assemblies that move. */
  on(b: PartBuilder): RoverKit {
    return new RoverKit(b, this.materials, this.low);
  }

  /** Fewer segments on constrained devices. */
  seg(n: number): number {
    return this.low ? Math.max(5, Math.round(n * 0.6)) : n;
  }

  put(geo: THREE.BufferGeometry, material: THREE.Material, place: Placement = {}): this {
    const mesh = new THREE.Mesh(geo, material);
    if (place.at) mesh.position.set(...place.at);
    if (place.rot) mesh.rotation.set(...place.rot);
    this.b.add(mesh, { detail: place.detail, cast: place.cast });
    return this;
  }

  part(geo: THREE.BufferGeometry, name: Finish, place: Placement = {}): this {
    return this.put(applyFinish(geo, name, ++this.seed), this.materials.body, place);
  }

  box(w: number, h: number, d: number, name: Finish, at: Vec3, opts: Placement & { bevel?: number; cell?: number } = {}): this {
    const bevel = opts.bevel ?? Math.min(0.014, Math.min(w, h, d) * 0.2);
    return this.part(bevelBox(w, h, d, bevel, this.low ? Infinity : opts.cell), name, { ...opts, at });
  }

  tube(points: readonly Vec3[], r: number, name: Finish, opts: Placement & { sides?: number; corner?: number; taper?: number } = {}): this {
    return this.part(tube(points, r, this.seg(opts.sides ?? 8), opts.corner, opts.taper), name, opts);
  }

  beam(
    points: readonly Vec3[],
    w: number,
    h: number,
    name: Finish,
    opts: Placement & { corner?: number; taper?: number; up?: Vec3; bevel?: number } = {},
  ): this {
    return this.part(beam(points, w, h, opts), name, opts);
  }

  /** Turned part whose axis is laid along X, Y or Z (profile y then runs along that axis). */
  turned(profile: readonly Vec2[], name: Finish, at: Vec3, axis: 'x' | 'y' | 'z' = 'y', opts: Placement & { seg?: number; smooth?: boolean } = {}): this {
    const geo = turned(profile, this.seg(opts.seg ?? 18), opts.smooth);
    if (axis === 'x') geo.rotateZ(-Math.PI / 2);
    if (axis === 'z') geo.rotateX(Math.PI / 2);
    return this.part(geo, name, { ...opts, at });
  }

  /** Dome or barrel dressed in blanket gores, so foil keeps its true crinkle size all the way round. */
  gored(profile: readonly Vec2[], name: Finish, at: Vec3, gores: number, rot?: Vec3): this {
    const sweep = (Math.PI * 2) / gores;
    for (let i = 0; i < gores; i++) this.part(turned(profile, this.seg(6), true, [i * sweep, sweep]), name, { at, rot });
    return this;
  }

  plate(outline: readonly Vec2[], thickness: number, name: Finish, place: Placement & { bevel?: number; holes?: readonly (readonly Vec2[])[] } = {}): this {
    return this.part(plate(outline, thickness, place.bevel, place.holes), name, place);
  }

  shell(vertices: readonly Vec3[], faces: readonly (readonly number[])[], inside: Vec3, name: Finish, place: Placement = {}): this {
    return this.part(facets(vertices, faces, inside), name, place);
  }

  /** Placard or lettering `w` metres wide, facing +Z before rotation. */
  art(name: Art, w: number, at: Vec3, rot: Vec3 = [0, 0, 0]): this {
    return this.put(applyArt(card(w, w / artAspect(name)), name), this.materials.body, { at, rot, detail: true });
  }

  /**
   * Artwork laid on the sloping panel through `corners`, centred at their `weights` and turned to face
   * away from the vehicle's centre line. Its top edge points as far up as the panel allows.
   */
  decal(name: Art, w: number, corners: PanelCorners, weights: Vec3 = [1, 1, 1]): this {
    const { at, rot } = onPanel(corners, weights, 0.006);
    return this.art(name, w, at, rot);
  }

  /** Raised cover plate bolted to a sloping panel, placed the same way as `decal`. */
  cover(w: number, h: number, depth: number, name: Finish, corners: PanelCorners, weights: Vec3 = [1, 1, 1]): this {
    const { at, rot } = onPanel(corners, weights, depth * 0.3);
    return this.box(w, h, depth, name, at, { rot, bevel: Math.min(0.012, depth * 0.3) });
  }

  /** Self-lit artwork: displays, marker lights, light bars. */
  glow(name: Art, w: number, h: number, at: Vec3, rot: Vec3 = [0, 0, 0]): this {
    return this.put(applyArt(card(w, h), name), this.materials.glow, { at, rot, cast: false });
  }

  /** Raised joint strip along a panel edge; reads as a seam without a texture of its own. */
  seam(points: readonly Vec3[], up: Vec3, name: Finish = 'steel'): this {
    return this.part(beam(points, 0.006, 0.005, { up, bevel: 0.001 }), name, { detail: true });
  }

  /** Row of cap screws from `a` to `b` on a surface facing `normal`. */
  bolts(a: Vec3, b: Vec3, normal: Vec3, count: number, r = 0.009, name: Finish = 'steel'): this {
    if (this.low) return this;
    const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...normal).normalize());
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0.5 : i / (count - 1);
      const geo = turned(
        [
          [r, 0],
          [r * 0.86, r * 0.55],
          [0, r * 0.55],
        ],
        6,
      );
      geo.applyQuaternion(turn);
      this.part(geo, name, { at: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t], detail: true });
    }
    return this;
  }
}

type PanelCorners = readonly [Vec3, Vec3, Vec3];

/** Position and rotation of something lying on the panel through `corners`, `lift` metres proud of it. */
function onPanel(corners: PanelCorners, weights: Vec3, lift: number): { at: Vec3; rot: Vec3 } {
  const [a, b, c] = corners.map((p) => new THREE.Vector3(...p));
  const at = new THREE.Vector3()
    .addScaledVector(a, weights[0])
    .addScaledVector(b, weights[1])
    .addScaledVector(c, weights[2])
    .divideScalar(weights[0] + weights[1] + weights[2]);
  const z = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
  if (z.x * at.x + z.z * at.z < 0) z.negate();
  const x = new THREE.Vector3(0, 1, 0).cross(z).normalize();
  const turn = new THREE.Euler().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, z.clone().cross(x), z));
  at.addScaledVector(z, lift);
  return { at: [at.x, at.y, at.z], rot: [turn.x, turn.y, turn.z] };
}

/** Runs a construction step once per side; `s` is +1 on the left (+X) and -1 on the right. */
export function bothSides(step: (s: 1 | -1) => void) {
  step(1);
  step(-1);
}

// ---------------------------------------------------------------------------
// Weathering

const DUST = new THREE.Color(0x8a8378);
const finishMeans = new Map<Finish, THREE.Color>(FINISH_LIST.map(([name, f]) => [name, new THREE.Color(f.color)]));
const artMean = new THREE.Color(FINISHES.white.color);

function meanColorAt(u: number, v: number): THREE.Color {
  const x = u * S;
  const y = (1 - v) * S;
  for (const [name, f] of FINISH_LIST) {
    if (x >= f.x && x < f.x + f.w && y >= f.y && y < f.y + f.h) return finishMeans.get(name)!;
  }
  return artMean;
}

/** Sparse voxel copy of a model, used to find how enclosed each vertex is. */
class Occupancy {
  private readonly cells = new Set<number>();

  constructor(private readonly size: number) {}

  private key(x: number, y: number, z: number) {
    return (Math.floor(x / this.size) + 512) * 1048576 + (Math.floor(y / this.size) + 512) * 1024 + Math.floor(z / this.size) + 512;
  }

  addTriangle(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) {
    const steps = Math.min(96, Math.ceil(Math.max(a.distanceTo(b), a.distanceTo(c), b.distanceTo(c)) / (this.size * 0.7)));
    for (let i = 0; i <= steps; i++) {
      for (let j = 0; j <= steps - i; j++) {
        const u = i / Math.max(1, steps);
        const v = j / Math.max(1, steps);
        const w = 1 - u - v;
        this.cells.add(this.key(a.x * w + b.x * u + c.x * v, a.y * w + b.y * u + c.y * v, a.z * w + b.z * u + c.z * v));
      }
    }
  }

  has(x: number, y: number, z: number) {
    return this.cells.has(this.key(x, y, z));
  }
}

const RAYS = (() => {
  const rays: THREE.Vector3[] = [];
  const n = 22;
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * (i + 0.5)) / n;
    const r = Math.sqrt(1 - y * y);
    const a = i * 2.39996;
    rays.push(new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r));
  }
  return rays;
})();

function occlusionAt(grid: Occupancy, size: number, p: THREE.Vector3, n: THREE.Vector3): number {
  let blocked = 0;
  let weight = 0;
  const reach = 6;
  for (const d of RAYS) {
    const cos = d.dot(n);
    if (cos < 0.12) continue;
    weight += cos;
    for (let k = 1; k <= reach; k++) {
      const t = size * (0.7 + k * 1.15);
      const x = p.x + n.x * size * 1.1 + d.x * t;
      const y = p.y + n.y * size * 1.1 + d.y * t;
      const z = p.z + n.z * size * 1.1 + d.z * t;
      if (grid.has(x, y, z)) {
        blocked += cos * (1 - (k - 1) / reach);
        break;
      }
    }
  }
  return weight > 0 ? blocked / weight : 0;
}

export interface WeatherOptions {
  /** Height above which only a film of dust remains. */
  dustTop: number;
  /** 0 spotless, 1 heavily used. */
  dust?: number;
  /** Voxel edge for the occlusion bake; about 1/60 of the model's length. */
  voxel?: number;
}

/**
 * Bakes regolith dust (thick low down and on ledges, thin film elsewhere) and contact occlusion into the
 * vertex colours of every mesh that uses `material`. Call after `PartBuilder.build()`, with `root` at rest.
 */
export function weather(root: THREE.Object3D, material: THREE.Material, opts: WeatherOptions) {
  const size = opts.voxel ?? 0.06;
  const amount = opts.dust ?? 0.6;
  root.updateMatrixWorld(true);
  const toRoot = root.matrixWorld.clone().invert();
  const meshes: { geo: THREE.BufferGeometry; points: THREE.Vector3[]; matrix: THREE.Matrix4 }[] = [];
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || (mesh as THREE.InstancedMesh).isInstancedMesh || mesh.material !== material) return;
    const matrix = toRoot.clone().multiply(mesh.matrixWorld);
    const position = mesh.geometry.getAttribute('position');
    const points = Array.from({ length: position.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(matrix));
    meshes.push({ geo: mesh.geometry, points, matrix });
  });

  const grid = new Occupancy(size);
  for (const { geo, points } of meshes) {
    const index = geo.index!;
    for (let i = 0; i + 2 < index.count; i += 3) grid.addTriangle(points[index.getX(i)], points[index.getX(i + 1)], points[index.getX(i + 2)]);
  }

  const n = new THREE.Vector3();
  for (const { geo, points, matrix } of meshes) {
    const normal = geo.getAttribute('normal');
    const uv = geo.getAttribute('uv');
    const colors = new Float32Array(points.length * 3);
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      n.fromBufferAttribute(normal, i).transformDirection(matrix);
      const occlusion = occlusionAt(grid, size, p, n);
      const low = 1 - smoothstep(0.1, opts.dustTop, p.y);
      const mottle = 0.75 + 0.5 * periodicNoise(p.x * 5 + 40, p.y * 5 + p.z * 3 + 40, 97, 61);
      const ledge = Math.max(0, n.y - 0.35) * 0.55;
      const dust = Math.min(0.9, amount * (low * low * 0.95 + ledge + occlusion * 0.25 + 0.05) * mottle);
      writeDust(colors, i, meanColorAt(uv.getX(i), uv.getY(i)), dust, 1 - occlusion * 0.62);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }
}

/** Vertex colour that turns a finish of mean colour `base` into a blend with dust, then shades it. */
function writeDust(colors: Float32Array, i: number, base: THREE.Color, dust: number, shade: number) {
  colors[i * 3] = (1 + (DUST.r / base.r - 1) * dust) * shade;
  colors[i * 3 + 1] = (1 + (DUST.g / base.g - 1) * dust) * shade;
  colors[i * 3 + 2] = (1 + (DUST.b / base.b - 1) * dust) * shade;
}

/**
 * Dusts a part that is drawn as instances, where a height-based bake makes no sense.
 * `amountAt` returns the dust cover (0..1) and shade (0..1) for a position in the part's own frame.
 */
export function dustPart(geo: THREE.BufferGeometry, amountAt: (p: THREE.Vector3) => { dust: number; shade: number }): THREE.BufferGeometry {
  const position = geo.getAttribute('position');
  const uv = geo.getAttribute('uv');
  const colors = new Float32Array(position.count * 3);
  const p = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i);
    const { dust, shade } = amountAt(p);
    const mottle = 0.8 + 0.4 * hash3(Math.round(p.x * 90), Math.round(p.y * 90), Math.round(p.z * 90));
    writeDust(colors, i, meanColorAt(uv.getX(i), uv.getY(i)), Math.min(0.92, dust * mottle), shade);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}
