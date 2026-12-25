import * as THREE from 'three';
import type { Slicer } from './async';
import { fbm, hash3, makeNoise, smoothstep } from './noise';

/**
 * Procedural textures. Everything here is deterministic (seeded PRNG, never `Math.random`),
 * so two loads of the app produce identical pixels.
 */

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return { c, ctx: c.getContext('2d')! };
}

function canvasTexture(c: HTMLCanvasElement, srgb = true, repeat = false): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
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

/** Tangent-space normal map (RGBA8) from a tileable height field. Row y maps to v = y / h. */
function heightToNormal(heights: Float32Array, w: number, h: number, strength: number): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const yu = ((y + 1) % h) * w;
    const yd = ((y - 1 + h) % h) * w;
    for (let x = 0; x < w; x++) {
      const hx = heights[y * w + ((x + 1) % w)] - heights[y * w + ((x - 1 + w) % w)];
      const hy = heights[yu + x] - heights[yd + x];
      const nx = -hx * strength;
      const ny = -hy * strength;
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

const clamp255 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);

// ---------------------------------------------------------------------------
// Sprites

let glowTex: THREE.Texture | null = null;
export function glowTexture(): THREE.Texture {
  if (glowTex) return glowTex;
  const { c, ctx } = canvas(128, 128);
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.15, 'rgba(255,255,255,0.75)');
  g.addColorStop(0.4, 'rgba(255,255,255,0.22)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  glowTex = canvasTexture(c);
  return glowTex;
}

// ---------------------------------------------------------------------------
// Hardware surfaces

let foilTex: THREE.Texture | null = null;
/** Crinkled Kapton-style foil normal map for descent stages and RTG housings. */
export function foilNormalMap(): THREE.Texture {
  if (foilTex) return foilTex;
  const S = 256;
  const noise = makeNoise(515);
  const heights = new Float32Array(S * S);
  const TAU = Math.PI * 2;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const a = (x / S) * TAU;
      const b = (y / S) * TAU;
      const n1 = noise(Math.cos(a) * 2.2 + Math.cos(b) * 1.3, Math.sin(a) * 2.2 + Math.sin(b) * 1.3);
      const n2 = noise(Math.cos(a) * 5 + Math.sin(b) * 4 + 9, Math.sin(a) * 5 + Math.cos(b) * 4);
      // Ridged noise gives sharp creases.
      heights[y * S + x] = (1 - Math.abs(n1)) * 2.4 + (1 - Math.abs(n2)) * 1.2;
    }
  }
  foilTex = dataTexture(heightToNormal(heights, S, S, 0.9), S, S, false, 4);
  return foilTex;
}

let padTex: THREE.Texture | null = null;
/**
 * Sintered-regolith landing pad seen from above, for a disc 12 % larger than the pad: hex pavers,
 * a scorched centre, ejecta streaks and a rim that dissolves into loose dust through the alpha channel.
 */
export async function paintPadTexture(tick: Slicer) {
  const S = 1024;
  const data = new Uint8Array(S * S * 4);
  const noise = makeNoise(1201);
  const cell = S / 54;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = ((x + 0.5) / S) * 2 - 1;
      const v = ((y + 0.5) / S) * 2 - 1;
      // 1 at the rim of the pad proper.
      const r = Math.hypot(u, v) * 1.12;
      const ang = Math.atan2(v, u);

      // Hex paver lattice: distance to the nearest joint, and a stable id per paver.
      const q = x / cell;
      const w = y / (cell * 0.8660254);
      const row = Math.round(w);
      const ox = (row & 1) * 0.5;
      let bestD = 9;
      let nextD = 9;
      let id = 0;
      for (let dr = -1; dr <= 1; dr++) {
        const rr = row + dr;
        const off = (rr & 1) * 0.5;
        const cq = Math.round(q - off);
        for (let dc = -1; dc <= 1; dc++) {
          const dx = q - (cq + dc + off);
          const dy = (w - rr) * 0.8660254;
          const d = dx * dx + dy * dy;
          if (d < bestD) {
            nextD = bestD;
            bestD = d;
            id = hash3(cq + dc, rr, 77);
          } else if (d < nextD) nextD = d;
        }
      }
      const joint = smoothstep(0.0, 0.07, Math.sqrt(nextD) - Math.sqrt(bestD) - 0.015);

      const grain = noise(x * 0.35, y * 0.35) * 0.5 + noise(x * 0.09 + ox, y * 0.09) * 0.5;
      const streak = noise(Math.cos(ang) * 9, Math.sin(ang) * 9 + r * 0.6);
      const drift = noise(u * 4.1 + 7, v * 4.1) * 0.6 + noise(u * 13, v * 13 + 5) * 0.4;
      // Exhaust sweeps the centre clean; toward the rim loose dust drifts over the pavers and joints.
      const swept = Math.exp(-((r / (0.34 + 0.07 * streak)) ** 2));
      const dust = Math.max(
        smoothstep(0.4, 1.0, r + 0.2 * drift + 0.12 * streak),
        smoothstep(-0.15, 0.65, drift) * (1 - swept) * 0.75,
      );
      // Brightness on the terrain's own albedo scale, sRGB-encoded.
      let lum = 0.372 + (id - 0.5) * 0.03 + grain * 0.02;
      lum *= 0.8 + 0.2 * joint;
      lum *= 1 - 0.17 * swept;
      lum += (0.412 + grain * 0.025 - lum) * dust * 0.88;
      const edge = 1 - smoothstep(0.9, 1.09, r + 0.09 * drift + 0.02 * grain);

      const i = (y * S + x) * 4;
      data[i] = clamp255(lum * 255 * 1.014);
      data[i + 1] = clamp255(lum * 255);
      data[i + 2] = clamp255(lum * 255 * 0.978);
      data[i + 3] = clamp255(edge * 255);
    }
    if (y % 16 === 0) await tick();
  }
  padTex = dataTexture(data, S, S, true, 8);
  padTex.wrapS = padTex.wrapT = THREE.ClampToEdgeWrapping;
}

/** The surface of every landing pad; `paintPadTexture` has to run first. */
export function padTexture(): THREE.Texture {
  if (!padTex) throw new Error('The pad texture has not been painted yet');
  return padTex;
}

let treadTex: THREE.Texture | null = null;
/** Compressed-regolith wheel track with cleat imprints; v repeats along the track. */
export function treadTrackTexture(): THREE.Texture {
  if (treadTex) return treadTex;
  const W = 64;
  const H = 64;
  const { c, ctx } = canvas(W, H);
  ctx.clearRect(0, 0, W, H);
  const rut = (x0: number, x1: number) => {
    const g = ctx.createLinearGradient(x0, 0, x1, 0);
    g.addColorStop(0, 'rgba(18,17,16,0)');
    g.addColorStop(0.25, 'rgba(18,17,16,0.5)');
    g.addColorStop(0.75, 'rgba(18,17,16,0.5)');
    g.addColorStop(1, 'rgba(18,17,16,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x0, 0, x1 - x0, H);
    ctx.fillStyle = 'rgba(8,8,8,0.42)';
    for (let y = 0; y < H; y += 8) ctx.fillRect(x0 + 3, y, x1 - x0 - 6, 3);
  };
  rut(2, 22);
  rut(42, 62);
  treadTex = canvasTexture(c, true, true);
  return treadTex;
}

// ---------------------------------------------------------------------------
// Earth

/**
 * Fallback Earth day map (1024×512 equirectangular), used only if the NASA Blue Marble image
 * cannot be loaded: domain-warped continents at roughly 29 % land, latitude biomes and ice caps.
 */
export async function proceduralEarthTexture(tick?: Slicer): Promise<THREE.Texture> {
  const W = 1024;
  const H = 512;
  const noise = makeNoise(7);
  const warpN = makeNoise(8);
  const detail = makeNoise(9);
  const { c, ctx } = canvas(W, H);
  const img = ctx.createImageData(W, H);
  for (let y = 0; y < H; y++) {
    const lat = (0.5 - (y + 0.5) / H) * Math.PI;
    const cl = Math.cos(lat);
    const py = Math.sin(lat);
    for (let x = 0; x < W; x++) {
      const lon = ((x + 0.5) / W) * Math.PI * 2;
      const px = cl * Math.cos(lon);
      const pz = cl * Math.sin(lon);
      // Sample 2D noise on three projected planes so there is no seam or polar pinch.
      const wx = fbm(warpN, px * 1.3 + 3, pz * 1.3 + py, 3) * 0.55;
      const wz = fbm(warpN, pz * 1.3 - 5, py * 1.3 + px, 3) * 0.55;
      const qx = px + wx;
      const qy = py + wz * 0.6;
      const qz = pz + wz;
      const land =
        fbm(noise, qx * 1.25 + qz * 0.6, qy * 1.25 - qz * 0.7, 6) * 0.6 +
        fbm(noise, qz * 1.25 + 11, qx * 1.25 + qy * 0.9, 6) * 0.4 -
        0.085;
      const grain = fbm(detail, px * 9 + pz * 4, py * 9 - pz * 5, 3);
      const absLat = Math.abs(lat);
      const ice = absLat > 1.2 + 0.07 * grain + (land > 0 ? -0.12 : 0.06);
      let r: number, g: number, b: number;
      if (ice) {
        r = 236; g = 241; b = 246;
      } else if (land > 0) {
        // Biomes by latitude and moisture: rainforest, desert belts, temperate, tundra.
        const moist = 0.5 + 0.5 * fbm(detail, px * 3 + 20, pz * 3 + py * 2, 4);
        const desertBelt = Math.exp(-(((absLat - 0.42) / 0.16) ** 2));
        const dry = Math.max(0, Math.min(1, desertBelt * 1.3 - moist * 0.7 + 0.15));
        const cold = Math.max(0, Math.min(1, (absLat - 0.85) / 0.35));
        const elev = Math.min(1, land * 4);
        r = 44 + dry * 150 + cold * 60 + elev * 26;
        g = 84 + dry * 86 + cold * 30 + elev * 14 - moist * 10;
        b = 38 + dry * 58 + cold * 50 + elev * 12;
      } else {
        const depth = Math.max(0, Math.min(1, -land * 3.2));
        r = 10 + (1 - depth) * 22;
        g = 40 + (1 - depth) * 52;
        b = 96 + (1 - depth) * 72;
      }
      const i = (y * W + x) * 4;
      img.data[i] = clamp255(r + grain * 8);
      img.data[i + 1] = clamp255(g + grain * 8);
      img.data[i + 2] = clamp255(b + grain * 6);
      img.data[i + 3] = 255;
    }
    if (tick && (y & 15) === 15) await tick();
  }
  ctx.putImageData(img, 0, 0);
  const t = canvasTexture(c, true, false);
  t.wrapS = THREE.RepeatWrapping;
  return t;
}
