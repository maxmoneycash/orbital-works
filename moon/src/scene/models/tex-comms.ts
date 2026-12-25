import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { fbm, hash3, makeNoise, mulberry32, periodicFbm, periodicNoise, smoothstep } from '../noise';
import { TAU, V } from './common';
import type { ModelContext } from './types';

/**
 * Procedural surfaces, ground decals and small part helpers shared by the MoonFall hoppers and the
 * communications array. All maps are deterministic and built once.
 */

// ---------------------------------------------------------------------------
// Texture plumbing

type Rgba = [r: number, g: number, b: number, a: number];

function memo<T>(make: () => T): () => T {
  let value: T | undefined;
  return () => (value ??= make());
}

function drawTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/** RGBA8 texture filled per texel; `fn` returns 0..1 channels for the texel centre (u, v) in [0, 1). */
function dataTexture(w: number, h: number, fn: (u: number, v: number) => Rgba, anisotropy = 4): THREE.DataTexture {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const px = fn((x + 0.5) / w, (y + 0.5) / h);
      const i = (y * w + x) * 4;
      for (let k = 0; k < 4; k++) data[i + k] = Math.min(255, Math.max(0, px[k] * 255));
    }
  }
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  return t;
}

const packNormal = (gx: number, gy: number): Rgba => {
  const inv = 1 / Math.hypot(gx, gy, 1);
  return [gx * inv * 0.5 + 0.5, gy * inv * 0.5 + 0.5, inv * 0.5 + 0.5, 1];
};

// ---------------------------------------------------------------------------
// Hardware surfaces

/**
 * Slope at (u, v) of film folded into flat facets. The difference of squared distances to the two nearest
 * cell seeds is linear between folds, so its gradient is constant on each facet and jumps at the crease.
 */
function foldSlope(u: number, v: number, cells: number, seed: number): [number, number] {
  const x = u * cells;
  const y = v * cells;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let d1 = 9;
  let d2 = 9;
  let near = [0, 0, 0];
  let next = [0, 0, 0];
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const cx = (ix + i + cells) % cells;
      const cy = (iy + j + cells) % cells;
      const px = ix + i + hash3(cx, cy, seed);
      const py = iy + j + hash3(cx, cy, seed + 1);
      const d = Math.hypot(px - x, py - y);
      if (d < d1) {
        d2 = d1;
        next = near;
        d1 = d;
        near = [px, py, hash3(cx, cy, seed + 2)];
      } else if (d < d2) {
        d2 = d;
        next = [px, py, 0];
      }
    }
  }
  // Half of the cells fold outward and half inward.
  const side = near[2] > 0.5 ? 1 : -1;
  return [(near[0] - next[0]) * side, (near[1] - next[1]) * side];
}

/** Crumpled aluminised film: flat facets and straight creases at three sizes. */
const crumpledFoilNormals = memo(() =>
  dataTexture(256, 256, (u, v) => {
    let gx = 0;
    let gy = 0;
    for (const [cells, seed, amount] of [
      [5, 11, 0.2],
      [12, 47, 0.2],
      [27, 83, 0.12],
    ]) {
      const [x, y] = foldSlope(u, v, cells, seed);
      gx += x * amount;
      gy += y * amount;
    }
    return packNormal(gx, gy);
  }),
);

/**
 * How strongly each facet of the foil catches light from around it. Lamps and earthshine reach the
 * hardware as indirect light, which ignores normal maps, so the creases are shaded in here instead.
 */
const crumpledFoilShade = memo(() => {
  const normals = crumpledFoilNormals().image.data as Uint8Array;
  return dataTexture(256, 256, (u, v) => {
    const i = (Math.floor(v * 256) * 256 + Math.floor(u * 256)) * 4;
    const facing = (normals[i] / 255 - 0.5) * 1.1 + (normals[i + 1] / 255 - 0.5) * 1.5;
    const s = Math.min(1, Math.max(0.42, 0.74 + facing * 0.75));
    return [s, s, s, 1];
  });
});

/** Triple-junction space cells: near-black blue, cropped corners, silver interconnect tabs. 4 x 4 cells per tile. */
const spaceCellTexture = memo(() =>
  drawTexture(512, 512, (g) => {
    const rand = mulberry32(2028);
    g.fillStyle = '#62666e';
    g.fillRect(0, 0, 512, 512);
    const s = 128;
    for (let j = 0; j < 4; j++) {
      for (let i = 0; i < 4; i++) {
        const x = i * s + 3;
        const y = j * s + 3;
        const e = s - 6;
        const k = 0.85 + rand() * 0.3;
        const grad = g.createLinearGradient(x, y, x + e, y + e);
        grad.addColorStop(0, `rgb(${17 * k},${31 * k},${72 * k})`);
        grad.addColorStop(1, `rgb(${9 * k},${17 * k},${44 * k})`);
        g.fillStyle = grad;
        const c = 16;
        g.beginPath();
        g.moveTo(x + c, y);
        g.lineTo(x + e - c, y);
        g.lineTo(x + e, y + c);
        g.lineTo(x + e, y + e);
        g.lineTo(x, y + e);
        g.lineTo(x, y + c);
        g.closePath();
        g.fill();
        g.fillStyle = 'rgba(150,170,215,0.16)';
        for (let f = 1; f < 14; f++) g.fillRect(x + (f * e) / 14, y + 6, 1, e - 8);
        g.fillStyle = '#c9ccd2';
        for (const f of [0.25, 0.5, 0.75]) g.fillRect(x + e * f - 4, y + e - 4, 8, 9);
      }
    }
  }),
);

/** Fabric sleeve wound around a strut; u runs around it, v along it (one tile is about 0.2 m). */
const wrappedTubeTexture = memo(() =>
  drawTexture(64, 128, (g) => {
    const rand = mulberry32(406);
    g.fillStyle = '#d6d4cd';
    g.fillRect(0, 0, 64, 128);
    for (let i = 0; i < 260; i++) {
      const c = 165 + rand() * 80;
      g.fillStyle = `rgba(${c},${c},${c * 0.97},0.25)`;
      g.fillRect(rand() * 64, rand() * 128, 4 + rand() * 14, 1 + rand() * 2);
    }
    g.strokeStyle = 'rgba(70,66,60,0.45)';
    g.lineWidth = 1.5;
    for (let k = -1; k < 5; k++) {
      g.beginPath();
      g.moveTo(0, k * 32);
      g.lineTo(64, k * 32 + 32);
      g.stroke();
    }
  }),
);

/** White thermal paint: faint mottling and dust specks, so painted hardware is never one flat value. */
const agedWhiteTexture = memo(() => {
  const t = dataTexture(128, 128, (u, v) => {
    const speck = hash3(Math.floor(u * 128), Math.floor(v * 128), 9) > 0.985 ? 0.1 : 0;
    const g = 0.9 + periodicFbm(u * 4, v * 4, 4, 4, 71) * 0.09 - speck;
    return [g, g * 0.995, g * 0.98, 1];
  });
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
});

/** Reflector skin for a lathed dish (u around, v from vertex to rim): petal joints, a ring joint and rivets. */
const reflectorTexture = memo(() =>
  drawTexture(1024, 256, (g) => {
    const rand = mulberry32(196);
    const petals = 16;
    const step = 1024 / petals;
    for (let i = 0; i < petals; i++) {
      const c = 218 + rand() * 18;
      g.fillStyle = `rgb(${c},${c},${c - 4})`;
      g.fillRect(i * step, 0, step + 1, 256);
    }
    g.fillStyle = 'rgba(58,60,64,0.6)';
    for (let i = 0; i < petals; i++) g.fillRect(i * step - 1, 0, 2, 200);
    g.fillRect(0, 118, 1024, 2);
    g.fillStyle = 'rgba(70,72,78,0.5)';
    for (let i = 0; i < petals; i++) {
      for (const y of [12, 40, 70, 100, 112, 126, 150, 176]) {
        g.fillRect(i * step + 6, y, 2, 2);
        g.fillRect((i + 1) * step - 8, y, 2, 2);
      }
    }
  }),
);

/** Radiator skin: white-coated panels with faint seams, tube lines and corner fasteners. */
const radiatorTexture = memo(() =>
  drawTexture(256, 256, (g) => {
    const rand = mulberry32(88);
    for (let j = 0; j < 2; j++) {
      for (let i = 0; i < 2; i++) {
        const c = 226 + rand() * 12;
        g.fillStyle = `rgb(${c},${c},${c - 2})`;
        g.fillRect(i * 128, j * 128, 128, 128);
        g.fillStyle = 'rgba(120,124,130,0.18)';
        for (let t = 1; t < 5; t++) g.fillRect(i * 128, j * 128 + t * 25.6 - 2, 128, 4);
        g.fillStyle = 'rgba(70,74,80,0.55)';
        g.fillRect(i * 128, j * 128, 128, 1.5);
        g.fillRect(i * 128, j * 128, 1.5, 128);
        for (const [x, y] of [[9, 9], [119, 9], [9, 119], [119, 119]]) g.fillRect(i * 128 + x - 1.5, j * 128 + y - 1.5, 3, 3);
      }
    }
  }),
);

/** Rays of dust for the plume-driven sheet: u around, v outward. Tiles both ways; only alpha varies. */
export const dustRayTexture = memo(() =>
  dataTexture(512, 128, (u, v) => {
    const ray = 0.5 + 0.5 * periodicNoise(u * 70, v * 2, 70, 5);
    const broad = 0.5 + 0.5 * periodicNoise(u * 9, v * 2 + 0.5, 9, 17);
    const grain = 0.5 + 0.5 * periodicNoise(u * 160, v * 14, 160, 23);
    return [1, 1, 1, ray ** 2 * (0.35 + 0.65 * broad) * (0.55 + 0.45 * grain) * 1.5];
  }),
);

const std = (p: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(p);

/** Fresh material instances per asset (the maps are shared), like `mat` in materials.ts. */
export const surface = {
  /** Satin aluminium tube and plate. */
  aluminium: () => std({ color: 0xb2b5b9, metalness: 0.4, roughness: 0.58 }),
  /** Black anodised fittings, harness, optics. */
  black: () => std({ color: 0x1c1d20, metalness: 0.3, roughness: 0.48 }),
  silverFoil: () => foil(0xa9aaac, 0.55, 0.47),
  goldFoil: () => foil(0xc08a35, 0.55, 0.47),
  wrapped: () => std({ map: wrappedTubeTexture(), metalness: 0, roughness: 0.85 }),
  whitePaint: () => std({ map: agedWhiteTexture(), color: 0xe6e6e2, metalness: 0, roughness: 0.6 }),
  reflector: () => std({ map: reflectorTexture(), metalness: 0, roughness: 0.62 }),
  radiator: () => std({ map: radiatorTexture(), metalness: 0, roughness: 0.42 }),
  /** Glowing parts: `glowPart` picks the colour, so lamps and status lights share a draw call. */
  glowing: () => std({ color: 0x14140f, emissive: 0xffffff, emissiveMap: glowColorTexture(), emissiveIntensity: 3 }),
  /** Cells sized 7 cm when UVs are in tiles of 0.28 m. */
  cells: () => std({ map: spaceCellTexture(), metalness: 0, roughness: 0.17 }),
};

function foil(color: number, metalness: number, roughness: number) {
  return std({
    color,
    metalness,
    roughness,
    normalMap: crumpledFoilNormals(),
    normalScale: new THREE.Vector2(1.35, 1.35),
    aoMap: crumpledFoilShade(),
  });
}

// ---------------------------------------------------------------------------
// Lamplight

/** Small work lamp whose light is baked into the hardware around it. */
export interface Lamp {
  at: THREE.Vector3;
  power: number;
}
/** True when something stands between a lamp and a point. */
export type Blocked = (lamp: THREE.Vector3, point: THREE.Vector3) => boolean;

const LAMP_TINT = [1, 0.93, 0.82] as const;
/** Irradiance of a fully lit vertex, tuned for an eye adapted to a shadowed crater. */
const LAMP_GAIN = 3;

/** Lamp light arriving at `point` on a surface facing `normal`, 0 to about 1. */
export function lampLight(lamps: Lamp[], blocked: Blocked, point: THREE.Vector3, normal: THREE.Vector3): number {
  let sum = 0;
  for (const lamp of lamps) {
    const dx = lamp.at.x - point.x;
    const dy = lamp.at.y - point.y;
    const dz = lamp.at.z - point.z;
    const d2 = dx * dx + dy * dy + dz * dz;
    const facing = (dx * normal.x + dy * normal.y + dz * normal.z) / Math.sqrt(d2);
    if (facing <= 0 || blocked(lamp.at, point)) continue;
    // The added constant is the size of the lamp: it keeps parts beside the lens from burning out.
    sum += (lamp.power * facing) / (d2 + 0.12);
  }
  return sum;
}

const GLOW_COLORS = { lamp: [1, 0.9, 0.74, 1], status: [0, 0.22, 0.06, 1] } satisfies Record<string, Rgba>;

const glowColorTexture = memo(() => {
  const t = dataTexture(2, 1, (u) => (u < 0.5 ? GLOW_COLORS.lamp : GLOW_COLORS.status));
  t.generateMipmaps = false;
  t.magFilter = t.minFilter = THREE.NearestFilter;
  return t;
});

/** Gives a mesh that uses `surface.glowing` its colour. */
export function glowPart(mesh: THREE.Mesh, color: keyof typeof GLOW_COLORS): THREE.Mesh {
  const uv = mesh.geometry.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, color === 'lamp' ? 0.25 : 0.75, 0.5);
  return mesh;
}

const lampRampTexture = memo(() => {
  const t = dataTexture(256, 1, (u) => [u * LAMP_TINT[0], u * LAMP_TINT[1], u * LAMP_TINT[2], 1]);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.generateMipmaps = false;
  t.minFilter = THREE.LinearFilter;
  t.channel = 1;
  return t;
});

/**
 * Bakes lamps into a finished part: the second UV set holds the light at each vertex and looks up a
 * colour ramp in the light map slot. It costs nothing per frame and moves with the part.
 */
export function bakeLamps(geo: THREE.BufferGeometry, material: THREE.MeshStandardMaterial, lamps: Lamp[], blocked: Blocked) {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const nor = geo.getAttribute('normal') as THREE.BufferAttribute;
  const uv = new Float32Array(pos.count * 2);
  const p = V(0, 0, 0);
  const n = V(0, 0, 0);
  for (let i = 0; i < pos.count; i++) {
    uv[i * 2] = lampLight(lamps, blocked, p.fromBufferAttribute(pos, i), n.fromBufferAttribute(nor, i));
    uv[i * 2 + 1] = 0.5;
  }
  geo.setAttribute('uv1', new THREE.BufferAttribute(uv, 2));
  material.lightMap = lampRampTexture();
  material.lightMapIntensity = LAMP_GAIN;
}

/**
 * Lamplight falling on the ground: `light(u, v)`, faded out toward the rim. The patch multiplies what is
 * already drawn, so the soil keeps its own grain, pebbles and footprints.
 */
export function groundLightTexture(size: number, light: (u: number, v: number) => number) {
  const t = dataTexture(size, size, (u, v) => {
    const l = light(u, v) * (1 - smoothstep(0.45, 1, Math.hypot(u * 2 - 1, v * 2 - 1)));
    return [l * LAMP_TINT[0], l * LAMP_TINT[1], l * LAMP_TINT[2], 1];
  });
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

// ---------------------------------------------------------------------------
// Lettering

/** Cells of the label sheet: 4 columns by 4 rows. */
const LABELS = ['MF-1', 'MF-2', 'MF-3', 'FLAG', 'DTE', 'RELAY', 'POWER', 'RF', 'RADIO', 'MAST', 'BATT', 'HOT'] as const;
export type Label = (typeof LABELS)[number];

function drawFlag(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  for (let s = 0; s < 13; s++) {
    g.fillStyle = s % 2 ? '#e8e8e6' : '#a3222f';
    g.fillRect(x, y + (s * h) / 13, w, h / 13 + 0.5);
  }
  g.fillStyle = '#33365f';
  g.fillRect(x, y, w * 0.42, (h * 7) / 13);
}

const labelTexture = memo(() =>
  drawTexture(512, 256, (g) => {
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    LABELS.forEach((label, i) => {
      const x = (i % 4) * 128;
      const y = Math.floor(i / 4) * 64;
      const warning = label === 'RF' || label === 'HOT';
      g.fillStyle = warning ? '#d9a514' : '#e4e4e0';
      g.fillRect(x, y, 128, 64);
      if (label === 'FLAG') {
        drawFlag(g, x + 14, y + 4, 100, 56);
        return;
      }
      g.fillStyle = '#1b1d21';
      if (warning) g.fillRect(x + 4, y + 4, 120, 14);
      g.font = `700 ${warning ? 24 : 34}px "Space Grotesk", "Arial Narrow", Arial, sans-serif`;
      const text = label === 'RF' ? 'RF HAZARD' : label === 'HOT' ? 'HOT' : label;
      g.fillText(text, x + 64, y + (warning ? 42 : 34), 116);
    });
  }),
);

/** Material for `labelPlate` meshes; share one per asset. */
export const labelMaterial = () => std({ map: labelTexture(), roughness: 0.6, metalness: 0 });

/** Printed plate in the XY plane facing +Z. */
export function labelPlate(label: Label, w: number, h: number, material: THREE.Material): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(w, h);
  const i = LABELS.indexOf(label);
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  for (let k = 0; k < uv.count; k++) {
    uv.setXY(k, ((i % 4) + uv.getX(k)) / 4, 1 - (Math.floor(i / 4) + 1 - uv.getY(k)) / 4);
  }
  return new THREE.Mesh(geo, material);
}

// ---------------------------------------------------------------------------
// Ground decals

/** Regions of the decal sheet, in cells of a 4 x 4 grid. */
const DECALS = {
  /** Plume-scoured halo with radial rays. */
  blast: { x: 0, y: 0, w: 2, h: 2 },
  /** Trampled, darker regolith around installed hardware. */
  worked: { x: 2, y: 0, w: 2, h: 2 },
  /** Dent left by a footpad; u points toward the Sun. */
  dent: { x: 0, y: 2, w: 1, h: 1 },
  /** Boot print; v points toward the toe. */
  boot: { x: 1, y: 2, w: 1, h: 1 },
  /** Pair of wheel ruts; v runs along the track and tiles. */
  track: { x: 2, y: 2, w: 2, h: 2 },
} as const;
export type DecalKind = keyof typeof DECALS;

/** Relative change of ground brightness at (u, v): positive brightens, negative darkens. */
type Shade = (u: number, v: number) => number;

const decalNoise = makeNoise(1610);

const blastShade: Shade = (u, v) => {
  const x = u * 2 - 1;
  const y = v * 2 - 1;
  const r = Math.hypot(x, y);
  const cx = x / (r + 1e-4);
  const cy = y / (r + 1e-4);
  const rays = fbm(decalNoise, cx * 5, cy * 5 + r * 0.6, 4);
  const fine = decalNoise(cx * 24, cy * 24 + r * 1.5);
  const reach = 0.78 + rays * 0.3;
  const halo = smoothstep(0.1, 0.3, r) * (1 - smoothstep(reach * 0.35, reach, r));
  const core = 1 - smoothstep(0.03, 0.2 + rays * 0.05, r);
  return halo * (0.24 + rays * 0.3 + fine * 0.1) - core * 0.16;
};

const workedShade: Shade = (u, v) => {
  const x = u * 2 - 1;
  const y = v * 2 - 1;
  const edge = 1 - smoothstep(0.3, 0.85 + fbm(decalNoise, x * 2 + 9, y * 2, 3) * 0.3, Math.hypot(x, y));
  return edge * (-0.2 + fbm(decalNoise, x * 9, y * 9 + 30, 4) * 0.34);
};

const dentShade: Shade = (u, v) => {
  const x = u * 2 - 1;
  const y = v * 2 - 1;
  const r = Math.hypot(x, y) + decalNoise(x * 3, y * 3) * 0.06;
  // The wall nearest the Sun is in shadow; the far wall and the rim catch the light.
  const bowl = (1 - smoothstep(0.5, 0.62, r)) * (-0.42 - x * 0.75);
  const rim = Math.exp(-(((r - 0.7) / 0.1) ** 2)) * (0.15 + x * 0.5);
  return bowl + rim;
};

const bootShade: Shade = (u, v) => {
  const x = Math.abs(u * 2 - 1) * 1.5;
  const y = v * 2 - 1;
  const waist = 0.62 - 0.16 * Math.exp(-(((y + 0.15) / 0.22) ** 2)) + (y > 0 ? 0.06 : 0);
  const half = waist * Math.sqrt(Math.max(0, 1 - (y / 0.9) ** 4));
  const inside = 1 - smoothstep(half - 0.1, half, x);
  const lip = smoothstep(half, half + 0.08, x) * (1 - smoothstep(half + 0.08, half + 0.3, x));
  const tread = Math.sin(y * 34) > 0 ? -0.3 : -0.17;
  return inside * tread + (Math.abs(y) < 0.85 ? lip * 0.08 : 0);
};

const trackShade: Shade = (u, v) => {
  const across = Math.min(Math.abs(u - 0.14), Math.abs(u - 0.86));
  const wobble = periodicNoise(v * 6, u * 6, 6, 3) * 0.012;
  const rut = 1 - smoothstep(0.075, 0.1, across + wobble);
  const berm = Math.exp(-(((across - 0.115) / 0.016) ** 2));
  // Loose soil slumps back into the cleat marks, so they come and go along the rut.
  const crisp = smoothstep(-0.25, 0.45, periodicNoise(v * 5, u * 9, 5, 21));
  const cleat = smoothstep(0.1, 0.24, Math.abs(((v * 16) % 1) - 0.5));
  return rut * (-0.13 - (1 - cleat) * crisp * 0.16) + berm * (0.06 + crisp * 0.08);
};

const SHADES: Record<DecalKind, Shade> = {
  blast: blastShade,
  worked: workedShade,
  dent: dentShade,
  boot: bootShade,
  track: trackShade,
};

const decalTexture = memo(() =>
  dataTexture(
    1024,
    1024,
    (u, v) => {
      for (const kind of Object.keys(DECALS) as DecalKind[]) {
        const d = DECALS[kind];
        const x = (u * 4 - d.x) / d.w;
        const y = (v * 4 - d.y) / d.h;
        if (x < 0 || x >= 1 || y < 0 || y >= 1) continue;
        const s = SHADES[kind](x, y);
        return s > 0 ? [s, s * 0.98, s * 0.93, 0] : [0, 0, 0, -s];
      }
      return [0, 0, 0, 0];
    },
    8,
  ),
);

/**
 * Decal material that scales the brightness of whatever ground lies beneath it:
 * result = ground * (1 + rgb - alpha). It needs no lighting of its own, so marks stay correct in
 * sunlight, in terrain shadow and across the shadows of the hardware.
 */
const decalMaterial = () =>
  new THREE.MeshBasicMaterial({
    map: decalTexture(),
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.DstColorFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });

/** Collects draped decals into one mesh; overlapping stamps multiply. */
export class DecalSheet {
  private readonly pos: number[] = [];
  private readonly uv: number[] = [];
  private readonly index: number[] = [];

  constructor(
    private readonly ctx: ModelContext,
    private readonly lift = 0.015,
  ) {}

  /** Stamps a decal centred at (x, z). `angle` turns its v axis from +Z toward +X. */
  stamp(kind: DecalKind, x: number, z: number, w: number, d: number, angle: number, segments = 1): this {
    const s = Math.sin(angle);
    const c = Math.cos(angle);
    this.grid(kind, segments, segments, (u, v) => {
      const a = (u - 0.5) * w;
      const b = (v - 0.5) * d;
      return { x: x + a * c + b * s, z: z - a * s + b * c };
    });
    return this;
  }

  /** Lays wheel ruts along a line of ground points; `width` is the full width of the vehicle's track. */
  track(points: THREE.Vector2[], width: number): this {
    const curve = new THREE.SplineCurve(points);
    // One texture tile covers `width` metres of track, so the strip is emitted tile by tile.
    const tiles = Math.max(1, Math.round(curve.getLength() / width));
    for (let k = 0; k < tiles; k++) {
      this.grid('track', 1, 3, (u, v) => {
        const t = (k + v) / tiles;
        const p = curve.getPointAt(t);
        const dir = curve.getTangentAt(t);
        return { x: p.x + dir.y * (u - 0.5) * width, z: p.y - dir.x * (u - 0.5) * width };
      });
    }
    return this;
  }

  /** Boot prints along a line of ground points, left and right of it. */
  walk(points: THREE.Vector2[], seed: number): this {
    const curve = new THREE.SplineCurve(points);
    const rand = mulberry32(seed);
    const steps = Math.floor(curve.getLength() / 0.62);
    for (let i = 0; i < steps; i++) {
      const t = (i + 0.3 + rand() * 0.4) / steps;
      const p = curve.getPointAt(t);
      const dir = curve.getTangentAt(t);
      const side = (i % 2 ? 1 : -1) * (0.13 + rand() * 0.05);
      const heading = Math.atan2(dir.x, dir.y) + (rand() - 0.5) * 0.25;
      this.stamp('boot', p.x + dir.y * side, p.y - dir.x * side, 0.26, 0.38, heading);
    }
    return this;
  }

  build(): THREE.Mesh {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    geo.setIndex(this.index);
    const mesh = new THREE.Mesh(geo, decalMaterial());
    mesh.userData.noPick = true;
    mesh.renderOrder = 1;
    return mesh;
  }

  private grid(kind: DecalKind, nu: number, nv: number, place: (u: number, v: number) => { x: number; z: number }) {
    const d = DECALS[kind];
    const base = this.pos.length / 3;
    // Half-texel inset keeps bilinear filtering inside the region.
    const inset = 0.5 / 256;
    for (let j = 0; j <= nv; j++) {
      for (let i = 0; i <= nu; i++) {
        const p = place(i / nu, j / nv);
        this.pos.push(p.x, this.ctx.groundLocal(p.x, p.z) + this.lift, p.z);
        this.uv.push(
          (d.x + d.w * (inset + (i / nu) * (1 - 2 * inset))) / 4,
          (d.y + d.h * (inset + (j / nv) * (1 - 2 * inset))) / 4,
        );
      }
    }
    for (let j = 0; j < nv; j++) {
      for (let i = 0; i < nu; i++) {
        const a = base + j * (nu + 1) + i;
        const b = a + nu + 1;
        this.index.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Part helpers

const UP = V(0, 1, 0);

/** Point at compass angle `deg` (0 = +Z, 90 = +X), radius `r` and height `y`. */
export const polar = (deg: number, r: number, y: number) => {
  const a = THREE.MathUtils.degToRad(deg);
  return V(Math.sin(a) * r, y, Math.cos(a) * r);
};

/** Places a part and returns it, for use inline in `add()`. */
export function put<T extends THREE.Object3D>(o: T, p: THREE.Vector3, rx = 0, ry = 0, rz = 0): T {
  o.position.copy(p);
  o.rotation.set(rx, ry, rz, 'YXZ');
  return o;
}

/** Open-ended round tube between two points. v runs along it, one unit per 0.2 m. */
export function rod(a: THREE.Vector3, b: THREE.Vector3, radius: number, material: THREE.Material, sides = 8, radiusB = radius) {
  const len = a.distanceTo(b);
  const geo = new THREE.CylinderGeometry(radiusB, radius, len, sides, 1, true);
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setY(i, (uv.getY(i) * len) / 0.2);
  const m = new THREE.Mesh(geo, material);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(UP, b.clone().sub(a).normalize());
  return m;
}

/** Capped cylinder centred at `p` with its axis along `dir`; `r2` is the radius at the `dir` end. */
export function drum(p: THREE.Vector3, dir: THREE.Vector3, r: number, len: number, material: THREE.Material, sides = 12, r2 = r) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r2, r, len, sides), material);
  m.position.copy(p);
  m.quaternion.setFromUnitVectors(UP, dir.clone().normalize());
  return m;
}

/** Smooth hose or cable through the given points. */
export function hose(points: THREE.Vector3[], radius: number, material: THREE.Material, segments = points.length * 4, sides = 5) {
  return new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), segments, radius, sides), material);
}

/** Box with rounded edges, so sunlight always finds a bevel. */
export const softBox = (w: number, h: number, d: number, material: THREE.Material, radius = 0.015) =>
  new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 1, Math.min(radius, w / 2.1, h / 2.1, d / 2.1)), material);

/**
 * Box wrapped in a loose insulation blanket: faces billow between the taped edges.
 * UVs are in units of 0.6 m, so foil creases keep one scale on every box.
 */
export function blanketBox(w: number, h: number, d: number, puff: number, material: THREE.Material, seed: number, segments = 7) {
  const geo = new THREE.BoxGeometry(w, h, d, segments, segments, segments);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  const nor = geo.getAttribute('normal') as THREE.BufferAttribute;
  const noise = makeNoise(seed);
  const p = V(0, 0, 0);
  const n = V(0, 0, 0);
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    n.fromBufferAttribute(nor, i);
    const taut = Math.max(0, Math.sin(uv.getX(i) * Math.PI) * Math.sin(uv.getY(i) * Math.PI)) ** 0.6;
    const wrinkle = fbm(noise, p.x * 3.1 + p.y * 1.7, p.z * 3.1 - p.y * 2.3, 3);
    p.addScaledVector(n, puff * taut * (0.7 + 0.9 * wrinkle));
    const [fu, fv] = Math.abs(n.x) > 0.5 ? [d, h] : Math.abs(n.y) > 0.5 ? [w, d] : [w, h];
    pos.setXYZ(i, p.x, p.y, p.z);
    uv.setXY(i, (uv.getX(i) * fu) / 0.6, (uv.getY(i) * fv) / 0.6);
  }
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, material);
}

/** Averages the normals of vertices that share a position, so seams between UV charts do not show. */
function weldNormals(geo: THREE.BufferGeometry) {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const nor = geo.getAttribute('normal') as THREE.BufferAttribute;
  const shared = new Map<string, THREE.Vector3>();
  const keyOf = (i: number) => `${pos.getX(i).toFixed(5)}|${pos.getY(i).toFixed(5)}|${pos.getZ(i).toFixed(5)}`;
  for (let i = 0; i < pos.count; i++) {
    const sum = shared.get(keyOf(i)) ?? V(0, 0, 0);
    shared.set(keyOf(i), sum.add(V(nor.getX(i), nor.getY(i), nor.getZ(i))));
  }
  for (let i = 0; i < pos.count; i++) {
    const n = shared.get(keyOf(i))!.clone().normalize();
    nor.setXYZ(i, n.x, n.y, n.z);
  }
}

/** Sphere under a loose blanket, mapped as six gores so the foil creases do not pinch at a pole. */
export function blanketSphere(radius: number, slack: number, material: THREE.Material, seed: number, segments = 12) {
  const geo = new THREE.BoxGeometry(1, 1, 1, segments, segments, segments);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  const noise = makeNoise(seed);
  const p = V(0, 0, 0);
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    // Tangent warp gives every gore cells of nearly equal area.
    p.set(Math.tan(p.x * 1.5708), Math.tan(p.y * 1.5708), Math.tan(p.z * 1.5708)).normalize();
    const wrinkle = fbm(noise, p.x * 2.6 + p.y * 1.3, p.z * 2.6 - p.y * 1.9, 3);
    p.multiplyScalar(radius + slack * wrinkle);
    pos.setXYZ(i, p.x, p.y, p.z);
    uv.setXY(i, (uv.getX(i) * radius * 1.57) / 0.6, (uv.getY(i) * radius * 1.57) / 0.6);
  }
  geo.computeVertexNormals();
  weldNormals(geo);
  return new THREE.Mesh(geo, material);
}

/**
 * Skin swept around the Y axis: `point(angle, row)` gives each vertex, with rows from 0 (bottom) to 1.
 */
export function sweptSkin(
  point: (angle: number, row: number, out: THREE.Vector3) => void,
  around: number,
  rows: number,
  material: THREE.Material,
  tiles: { around: number; up: number },
): THREE.Mesh {
  const pos: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  const p = V(0, 0, 0);
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= around; i++) {
      point(((i % around) / around) * TAU, j / rows, p);
      pos.push(p.x, p.y, p.z);
      uv.push((i / around) * tiles.around, (j / rows) * tiles.up);
    }
  }
  const w = around + 1;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < around; i++) {
      const a = j * w + i;
      index.push(a, a + 1, a + w, a + 1, a + w + 1, a + w);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
  weldNormals(geo);
  return new THREE.Mesh(geo, material);
}

/** Dished footpad, convex side down, with its rim at y = 0 and `depth` deep. */
export function footpad(radius: number, depth: number, material: THREE.Material, segments = 20): THREE.Mesh {
  const lip = radius * 0.07;
  const profile: [number, number][] = [
    [0.001, -depth],
    [radius * 0.45, -depth * 0.8],
    [radius * 0.85, -depth * 0.3],
    [radius, 0],
    [radius, lip],
    [radius - lip, lip],
    [radius * 0.8, -depth * 0.12],
    [radius * 0.25, -depth * 0.35],
    [0.001, -depth * 0.35],
  ];
  return new THREE.Mesh(new THREE.LatheGeometry(profile.map(([x, y]) => new THREE.Vector2(x, y)), segments), material);
}

/** Small thruster nozzle opening toward -Y with its throat at the origin; walled inside and out. */
export function nozzle(exitRadius: number, throatRadius: number, length: number, material: THREE.Material, segments = 14) {
  const wall = exitRadius * 0.06;
  const radiusAt = (t: number) => throatRadius + (exitRadius - throatRadius) * t ** 0.6;
  const steps = [0, 0.15, 0.4, 0.7, 1];
  const outer = steps.map((t) => new THREE.Vector2(radiusAt(t), -t * length));
  const inner = steps.map((t) => new THREE.Vector2(radiusAt(t) - wall, -t * length));
  // Up the outside and back down the inside, which leaves both faces pointing away from the wall.
  return new THREE.Mesh(new THREE.LatheGeometry([...outer.reverse(), ...inner], segments), material);
}
