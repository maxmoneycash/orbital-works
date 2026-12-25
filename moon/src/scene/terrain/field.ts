import * as THREE from 'three';
import { createNoise2D, buildPermutationTable, type NoiseFunction2D } from 'simplex-noise';
import type { TerrainFeature } from '../../data/types';
import { fbm, hash3, mulberry32, RIDGE_ROUNDING, ridged, smoothstep } from '../noise';

/**
 * The lunar surface as a pure function of position.
 *
 * It exists twice, once in TypeScript (placing hardware, picking, driving) and once in GLSL (baking
 * the height maps the renderer draws from). Both read the same tables and must stay in step: change
 * one, change the other. World units are metres.
 */

export interface Site {
  x: number;
  z: number;
  /** Exactly level out to this radius. */
  flat: number;
  /** Back on the natural slope at this radius. */
  blend: number;
  /** Landing-pad radius, or 0. */
  pad: number;
}

export interface PathSegment {
  x1: number;
  z1: number;
  x2: number;
  z2: number;
}

export interface CraterInfo {
  x: number;
  z: number;
  radius: number;
  /** 0 (old, soft) → 1 (fresh, sharp, bright ejecta). */
  fresh: number;
}

/** Exaggerated lunar curvature radius, so the horizon falls away. */
const CURVATURE_R = 30000;

/**
 * Procedural crater populations, one jittered crater per grid cell. Every layer covers a similar share
 * of the ground, which gives the steep size-frequency distribution of a real, saturated surface.
 * `wear` is how strongly the population is degraded: most small craters are soft, shallow dimples.
 */
const CRATERS = [
  { cell: 520, density: 0.45, depth: 0.32, rim: 0.07, wear: 0.5 },
  { cell: 210, density: 0.5, depth: 0.34, rim: 0.08, wear: 0.62 },
  { cell: 90, density: 0.55, depth: 0.36, rim: 0.085, wear: 0.8 },
  { cell: 38, density: 0.55, depth: 0.38, rim: 0.09, wear: 0.86 },
  { cell: 15.5, density: 0.55, depth: 0.38, rim: 0.09, wear: 0.88 },
  { cell: 6.3, density: 0.55, depth: 0.36, rim: 0.085, wear: 0.9 },
  { cell: 2.6, density: 0.5, depth: 0.34, rim: 0.08, wear: 0.9 },
  { cell: 1.1, density: 0.45, depth: 0.32, rim: 0.07, wear: 0.9 },
];

/** Gentle undulation below the scale of the regional relief: [frequency, amplitude in metres]. */
const SWELL: [number, number][] = [
  [0.018, 1.3],
  [0.061, 0.3],
  [0.23, 0.07],
  [0.83, 0.02],
];

/** Wheel ruts worn into the routes between sites. */
const RUT = { gauge: 1.05, width: 0.24, depth: 0.045 };

/** Mountains beyond the explorable map, kept clear of the Sun and of Earth. */
const MASSIF = { near: 4000, far: 9500, height: 1500, freq: 0.00021 };

/** Half-width of the rounded rim crest of the named craters, as a fraction of their radius. */
const CREST = 0.07;

export const MAX_SITES = 16;
export const MAX_PATHS = 16;
const MAX_FEATURES = 8;

interface GradedSite extends Site {
  /** Finished ground level. */
  level: number;
  bermRadius: number;
  bermHeight: number;
}

/** Bowl plus raised rim for a crater of unit radius; `soft` = 1 is an old, rimless dimple. */
function craterProfile(q: number, depth: number, rim: number, soft: number): number {
  const q2 = q * q;
  const t = (q - 1) / 0.42;
  const sharp = q < 1 ? -depth * (1 - q2) + rim * q2 * q2 : rim * Math.exp(-t * t);
  const dimple = -depth * 0.8 * (1 - smoothstep(0, 1.3, q));
  return sharp + (dimple - sharp) * soft;
}

export class LunarField {
  readonly uniforms: Record<string, THREE.IUniform>;
  private readonly noise: NoiseFunction2D;
  private readonly noise2: NoiseFunction2D;
  private readonly sites: GradedSite[] = [];

  constructor(
    seed: number,
    private readonly features: TerrainFeature[],
    sites: Site[],
    private readonly paths: PathSegment[],
    /** Horizontal directions that distant mountains must not block, as unit vectors. */
    private readonly clear: { x: number; z: number }[],
  ) {
    const seeds = [seed, seed * 7 + 3];
    this.noise = createNoise2D(mulberry32(seeds[0]));
    this.noise2 = createNoise2D(mulberry32(seeds[1]));
    for (const s of sites) {
      // Balance cut and fill: grade to the mean natural height around the site.
      let level = 0;
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * Math.PI * 2;
        const r = s.flat * (i % 3 === 0 ? 0.35 : i % 3 === 1 ? 0.8 : 1.15);
        level += this.natural(s.x + Math.cos(a) * r, s.z + Math.sin(a) * r, 3) / 24;
      }
      this.sites.push({
        ...s,
        level,
        bermRadius: s.flat * 1.06 + 0.6,
        bermHeight: s.pad ? 0.35 + s.pad * 0.03 : 0,
      });
    }
    this.uniforms = this.buildUniforms(seeds);
  }

  /**
   * Height of the ground in metres. `scale` is the size of the smallest relief worth evaluating:
   * pass the sample spacing for coarse work (maps, long rays) to skip the small crater layers.
   */
  height(x: number, z: number, scale = 0): number {
    let h = this.natural(x, z, scale);
    let graded = 0;
    for (const s of this.sites) {
      const dx = x - s.x;
      const dz = z - s.z;
      const d2 = dx * dx + dz * dz;
      if (d2 >= s.blend * s.blend) continue;
      const d = Math.sqrt(d2);
      const w = 1 - smoothstep(s.flat, s.blend, d);
      graded = Math.max(graded, w);
      h += (s.level - h) * w;
      if (s.bermHeight > 0) h += this.berm(s, dx, dz, d);
    }
    if (scale < 0.5) h -= this.ruts(x, z) * (1 - graded);
    return h;
  }

  private berm(s: GradedSite, dx: number, dz: number, d: number): number {
    const width = 0.9 + s.pad * 0.045;
    const t = (d - s.bermRadius) / width;
    if (t < -3 || t > 3) return 0;
    const ux = dx / d;
    const uz = dz / d;
    const lump = 0.62 + 0.38 * this.noise2(ux * 3.1 + s.x, uz * 3.1 + s.z) + 0.16 * this.noise2(dx * 0.42, dz * 0.42);
    return s.bermHeight * Math.max(0, lump) * Math.exp(-t * t) * smoothstep(s.flat * 0.99, s.flat * 1.04, d);
  }

  private ruts(x: number, z: number): number {
    let depth = 0;
    for (const p of this.paths) {
      const ax = p.x2 - p.x1;
      const az = p.z2 - p.z1;
      const len = Math.hypot(ax, az);
      const t = ((x - p.x1) * ax + (z - p.z1) * az) / (len * len);
      if (t < 0 || t > 1) continue;
      const across = ((x - p.x1) * az - (z - p.z1) * ax) / len - this.wander(p, t);
      const u = (Math.abs(across) - RUT.gauge) / RUT.width;
      if (u < 3 && u > -3) depth = Math.max(depth, RUT.depth * Math.exp(-u * u));
    }
    return depth;
  }

  /** Sideways drift of a route, zero at both ends. */
  private wander(p: PathSegment, t: number): number {
    return 34 * this.noise2(t * 2.2 + p.x1 * 0.01, p.z1 * 0.01) * t * (1 - t);
  }

  /** Procedural craters whose centre lies within ±extent of the origin. */
  listCraters(extent: number, minRadius: number, maxRadius: number): CraterInfo[] {
    const out: CraterInfo[] = [];
    CRATERS.forEach((L, l) => {
      if (L.cell * 0.42 < minRadius) return;
      const lim = Math.ceil(extent / L.cell);
      for (let cz = -lim; cz < lim; cz++) {
        for (let cx = -lim; cx < lim; cx++) {
          const pick = hash3(cx, cz, l * 4 + 1);
          if (pick > L.density) continue;
          const s = hash3(cx, cz, l * 4 + 4);
          const radius = L.cell * (0.12 + 0.3 * s * s);
          if (radius < minRadius || radius > maxRadius) continue;
          out.push({
            x: (cx + 0.15 + 0.7 * hash3(cx, cz, l * 4 + 2)) * L.cell,
            z: (cz + 0.15 + 0.7 * hash3(cx, cz, l * 4 + 3)) * L.cell,
            radius,
            fresh: pick / L.density,
          });
        }
      }
    });
    return out;
  }

  private natural(x: number, z: number, scale: number): number {
    let h = fbm(this.noise, x * 0.00042, z * 0.00042, 5) * 120;
    h += ridged(this.noise2, x * 0.0021, z * 0.0021, 3) * 16;
    for (const [freq, amp] of SWELL) if (scale * freq < 0.35) h += this.noise(x * freq, z * freq) * amp;
    CRATERS.forEach((L, l) => {
      const k = 1 - smoothstep(0.35, 1.2, scale / (L.cell * 0.2));
      if (k > 0) h += this.craterLayer(x, z, l) * k;
    });
    for (const f of this.features) h += this.feature(f, x, z);
    return h + this.massif(x, z) - (x * x + z * z) / (2 * CURVATURE_R);
  }

  private massif(x: number, z: number): number {
    const d = Math.hypot(x, z);
    if (d < MASSIF.near) return 0;
    let open = 1;
    for (const c of this.clear) open *= 1 - smoothstep(0.55, 0.92, (x * c.x + z * c.z) / d);
    const n = this.noise2;
    const fx = x * MASSIF.freq + 5;
    const fz = z * MASSIF.freq;
    const r = 0.5 + 0.34 * n(fx, fz) + 0.12 * n(fx * 2.3, fz * 2.3) + 0.04 * n(fx * 5.3, fz * 5.3);
    return MASSIF.height * smoothstep(0.32, 0.98, r) * open * smoothstep(MASSIF.near, MASSIF.far, d);
  }

  private craterLayer(x: number, z: number, l: number): number {
    const L = CRATERS[l];
    const ci = Math.floor(x / L.cell);
    const cj = Math.floor(z / L.cell);
    let h = 0;
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        const cx = ci + di;
        const cz = cj + dj;
        const pick = hash3(cx, cz, l * 4 + 1);
        if (pick > L.density) continue;
        const dx = x - (cx + 0.15 + 0.7 * hash3(cx, cz, l * 4 + 2)) * L.cell;
        const dz = z - (cz + 0.15 + 0.7 * hash3(cx, cz, l * 4 + 3)) * L.cell;
        const s = hash3(cx, cz, l * 4 + 4);
        const radius = L.cell * (0.12 + 0.3 * s * s);
        const d2 = dx * dx + dz * dz;
        if (d2 > radius * radius * 6.25) continue;
        const young = pick / L.density;
        // Slightly out of round, by an amount and direction that differ per crater.
        const warp = ((dx * dx - dz * dz) * (s - 0.5) + dx * dz * (young - 0.5) * 2) / (d2 + 1e-6);
        const q = (Math.sqrt(d2) / radius) * (1 + 0.16 * warp);
        const strength = 1 - L.wear * (1 - Math.pow(young, 1 + 2 * L.wear));
        h += craterProfile(q, radius * L.depth * strength, radius * L.rim * strength, L.wear * (1 - young));
      }
    }
    return h;
  }

  private feature(f: TerrainFeature, x: number, z: number): number {
    const nz = this.noise;
    if (f.type === 'crater') {
      const dx = x - f.x;
      const dz = z - f.z;
      const d = Math.hypot(dx, dz);
      if (d > f.radius * 3.2) return 0;
      const ux = dx / (d + 1e-3);
      const uz = dz / (d + 1e-3);
      const wobble = 1 + 0.05 * nz(ux * 1.6 + f.x * 0.01, uz * 1.6) + 0.02 * nz(ux * 6, uz * 6 + f.x * 0.01);
      const r = d / (f.radius * wobble);
      const t = (r - 1) / 0.42;
      const outside = f.rimHeight * Math.exp(-t * t);
      if (r > 1 + CREST) return outside;
      const r2 = r * r;
      // Slumped terraces on the inner wall, broken up around the circumference.
      const terrace = Math.sin(r * 18 + 1.5 * nz(ux * 3, uz * 3)) * f.depth * 0.015 * r;
      const inside = -f.depth * (1 - r2) + f.rimHeight * r2 * r2 + terrace;
      return inside + (outside - inside) * smoothstep(1 - CREST, 1 + CREST, r);
    }
    if (f.type === 'ridge') {
      const ax = f.x2 - f.x;
      const az = f.z2 - f.z;
      const t = Math.max(-0.2, Math.min(1.2, ((x - f.x) * ax + (z - f.z) * az) / (ax * ax + az * az)));
      const tc = Math.max(0, Math.min(1, t));
      const d = Math.hypot(x - f.x - ax * tc, z - f.z - az * tc);
      const halfW = f.width * 0.5 * (1 + 0.25 * nz(t * 4, 9.3));
      const taper = smoothstep(-0.12, 0.1, t) * (1 - smoothstep(0.9, 1.12, t));
      return f.height * Math.exp(-((d / halfW) ** 2) * 1.4) * taper * (0.85 + 0.15 * nz(t * 7, 3.1));
    }
    const dx = x - f.x;
    const dz = z - f.z;
    const d = Math.hypot(dx, dz);
    if (d > f.radius * 2) return 0;
    const ux = dx / (d + 1e-3);
    const uz = dz / (d + 1e-3);
    const r = d / f.radius + 0.1 * nz(ux * 1.3 + 4, uz * 1.3) + 0.045 * nz(ux * 4.5, uz * 4.5 + 7);
    return f.height * (1 - smoothstep(0.62, 1.4, r));
  }

  private buildUniforms(seeds: number[]): Record<string, THREE.IUniform> {
    // Both permutation tables in one texture: r = permutation, gb = that entry's gradient.
    const perm = new Uint8Array(512 * 2 * 4);
    const GRAD = [1, 1, -1, 1, 1, -1, -1, -1, 1, 0, -1, 0, 1, 0, -1, 0, 0, 1, 0, -1, 0, 1, 0, -1];
    seeds.forEach((seed, row) => {
      buildPermutationTable(mulberry32(seed)).forEach((v, i) => {
        const o = (row * 512 + i) * 4;
        perm[o] = v;
        perm[o + 1] = (GRAD[(v % 12) * 2] + 1) * 127.5;
        perm[o + 2] = (GRAD[(v % 12) * 2 + 1] + 1) * 127.5;
        perm[o + 3] = 255;
      });
    });
    const table = new THREE.DataTexture(perm, 512, 2, THREE.RGBAFormat, THREE.UnsignedByteType);
    table.needsUpdate = true;

    const vec4s = (n: number, fill: (i: number) => [number, number, number, number] | undefined) =>
      Array.from({ length: n }, (_, i) => new THREE.Vector4(...(fill(i) ?? [0, 0, 0, 0])));
    const { sites, paths, features } = this;
    return {
      uPerm: { value: table },
      uClear: { value: this.clear.map((c) => new THREE.Vector2(c.x, c.z)) },
      uCraterA: { value: CRATERS.map((c) => new THREE.Vector4(c.cell, c.density, c.depth, c.rim)) },
      uCraterWear: { value: CRATERS.map((c) => c.wear) },
      uSiteCount: { value: sites.length },
      uSiteA: { value: vec4s(MAX_SITES, (i) => sites[i] && [sites[i].x, sites[i].z, sites[i].flat, sites[i].blend]) },
      uSiteB: {
        value: vec4s(MAX_SITES, (i) => sites[i] && [sites[i].level, sites[i].pad, sites[i].bermRadius, sites[i].bermHeight]),
      },
      uPathCount: { value: paths.length },
      uPath: { value: vec4s(MAX_PATHS, (i) => paths[i] && [paths[i].x1, paths[i].z1, paths[i].x2, paths[i].z2]) },
      uFeatureCount: { value: features.length },
      uFeatureA: {
        value: vec4s(MAX_FEATURES, (i) => {
          const f = features[i];
          if (!f) return undefined;
          return f.type === 'ridge' ? [f.x, f.z, f.x2, f.z2] : [f.x, f.z, f.radius, f.type === 'crater' ? f.depth : f.height];
        }),
      },
      uFeatureB: {
        value: vec4s(MAX_FEATURES, (i) => {
          const f = features[i];
          if (!f) return undefined;
          if (f.type === 'crater') return [0, f.rimHeight, 0, 0];
          return f.type === 'ridge' ? [1, f.width, f.height, 0] : [2, 0, 0, 0];
        }),
      },
    };
  }
}

const f1 = (v: number) => (Number.isInteger(v) ? `${v}.0` : `${v}`);

/** GLSL twin of `LunarField`. Declares `float lunarHeight(vec2 p, float scale, out float albedo)`. */
export const FIELD_GLSL = /* glsl */ `
#define CRATER_LAYERS ${CRATERS.length}
#define CREST ${CREST.toFixed(3)}
#define RIDGE_ROUNDING ${RIDGE_ROUNDING.toFixed(3)}
uniform sampler2D uPerm;
uniform vec4 uCraterA[CRATER_LAYERS];
uniform float uCraterWear[CRATER_LAYERS];
uniform vec2 uClear[2];
uniform int uSiteCount;
uniform vec4 uSiteA[${MAX_SITES}];
uniform vec4 uSiteB[${MAX_SITES}];
uniform int uPathCount;
uniform vec4 uPath[${MAX_PATHS}];
uniform int uFeatureCount;
uniform vec4 uFeatureA[${MAX_FEATURES}];
uniform vec4 uFeatureB[${MAX_FEATURES}];

int permAt(int i, int row) { return int(texelFetch(uPerm, ivec2(i, row), 0).r * 255.0 + 0.5); }
vec2 gradAt(int i, int row) { return floor(texelFetch(uPerm, ivec2(i, row), 0).gb * 2.0 + 0.5) - 1.0; }

float snoise(int row, vec2 p) {
  const float F2 = 0.3660254037844386;
  const float G2 = 0.21132486540518713;
  vec2 cell = floor(p + (p.x + p.y) * F2);
  vec2 d0 = p - (cell - (cell.x + cell.y) * G2);
  ivec2 o = d0.x > d0.y ? ivec2(1, 0) : ivec2(0, 1);
  vec2 d1 = d0 - vec2(o) + G2;
  vec2 d2 = d0 - 1.0 + 2.0 * G2;
  ivec2 c = ivec2(cell) & 255;
  vec3 m = max(0.5 - vec3(dot(d0, d0), dot(d1, d1), dot(d2, d2)), 0.0);
  m *= m;
  m *= m;
  return 70.0 * dot(m, vec3(
    dot(gradAt(c.x + permAt(c.y, row), row), d0),
    dot(gradAt(c.x + o.x + permAt(c.y + o.y, row), row), d1),
    dot(gradAt(c.x + 1 + permAt(c.y + 1, row), row), d2)));
}

float hashCell(ivec2 c, int k) {
  uint h = uint(c.x) * 374761393u ^ uint(c.y) * 668265263u ^ uint(k) * 2147483647u;
  h = (h ^ (h >> 13)) * 1274126177u;
  h ^= h >> 16;
  return float(h) / 4294967296.0;
}

float craterLayer(vec2 p, int l, inout float fresh) {
  vec4 L = uCraterA[l];
  float wear = uCraterWear[l];
  ivec2 base = ivec2(floor(p / L.x));
  float h = 0.0;
  for (int n = 0; n < 9; n++) {
    ivec2 c = base + ivec2(n % 3 - 1, n / 3 - 1);
    float pick = hashCell(c, l * 4 + 1);
    if (pick > L.y) continue;
    vec2 d = p - (vec2(c) + 0.15 + 0.7 * vec2(hashCell(c, l * 4 + 2), hashCell(c, l * 4 + 3))) * L.x;
    float s = hashCell(c, l * 4 + 4);
    float radius = L.x * (0.12 + 0.3 * s * s);
    float d2 = dot(d, d);
    if (d2 > radius * radius * 6.25) continue;
    float young = pick / L.y;
    float warp = ((d.x * d.x - d.y * d.y) * (s - 0.5) + d.x * d.y * (young - 0.5) * 2.0) / (d2 + 1e-6);
    float q = sqrt(d2) / radius * (1.0 + 0.16 * warp);
    float strength = 1.0 - wear * (1.0 - pow(young, 1.0 + 2.0 * wear));
    float depth = radius * L.z * strength;
    float rim = radius * L.w * strength;
    float q2 = q * q;
    float t = (q - 1.0) / 0.42;
    float sharp = q < 1.0 ? -depth * (1.0 - q2) + rim * q2 * q2 : rim * exp(-t * t);
    float dimple = -depth * 0.8 * (1.0 - smoothstep(0.0, 1.3, q));
    h += mix(sharp, dimple, wear * (1.0 - young));
    // Only the youngest craters keep bright rims and rayed ejecta blankets.
    float bright = max(0.0, young - 0.72) / 0.28;
    if (bright > 0.0) {
      float e = (q - 1.0) / (q < 1.0 ? 0.3 : 0.62);
      vec2 dir = d / (sqrt(d2) + 1e-4);
      fresh += bright * exp(-e * e) * (0.7 + 0.3 * snoise(1, dir * 3.0 + vec2(c)));
    }
  }
  return h;
}

float craterFeature(vec2 p, vec4 a, vec4 b, inout float fresh) {
  vec2 v = p - a.xy;
  float d = length(v);
  vec2 u = v / (d + 1e-3);
  float wobble = 1.0 + 0.05 * snoise(0, u * 1.6 + vec2(a.x * 0.01, 0.0)) + 0.02 * snoise(0, u * 6.0 + vec2(0.0, a.x * 0.01));
  float r = d / (a.z * wobble);
  float e = (r - 1.0) / 0.12;
  fresh += 0.25 * exp(-e * e);
  float t = (r - 1.0) / 0.42;
  float r2 = r * r;
  float bowl = -a.w * (1.0 - r2) + b.y * r2 * r2 + sin(r * 18.0 + 1.5 * snoise(0, u * 3.0)) * a.w * 0.015 * r;
  return mix(bowl, b.y * exp(-t * t), smoothstep(1.0 - CREST, 1.0 + CREST, r));
}

float ridgeFeature(vec2 p, vec4 a, vec4 b) {
  vec2 axis = a.zw - a.xy;
  float t = clamp(dot(p - a.xy, axis) / dot(axis, axis), -0.2, 1.2);
  float d = length(p - a.xy - axis * clamp(t, 0.0, 1.0));
  float w = d / (b.y * 0.5 * (1.0 + 0.25 * snoise(0, vec2(t * 4.0, 9.3))));
  float taper = smoothstep(-0.12, 0.1, t) * (1.0 - smoothstep(0.9, 1.12, t));
  return b.z * exp(-w * w * 1.4) * taper * (0.85 + 0.15 * snoise(0, vec2(t * 7.0, 3.1)));
}

float mesaFeature(vec2 p, vec4 a) {
  vec2 v = p - a.xy;
  float d = length(v);
  vec2 u = v / (d + 1e-3);
  float r = d / a.z + 0.1 * snoise(0, u * 1.3 + vec2(4.0, 0.0)) + 0.045 * snoise(0, u * 4.5 + vec2(0.0, 7.0));
  return a.w * (1.0 - smoothstep(0.62, 1.4, r));
}

float featureHeight(vec2 p, vec4 a, vec4 b, inout float fresh) {
  float h = 0.0;
  if (b.x < 0.5) {
    if (distance(p, a.xy) < a.z * 3.2) h = craterFeature(p, a, b, fresh);
  } else if (b.x < 1.5) {
    h = ridgeFeature(p, a, b);
  } else if (distance(p, a.xy) < a.z * 2.0) {
    h = mesaFeature(p, a);
  }
  return h;
}

float lunarHeight(vec2 p, float scale, out float albedo) {
  float h = 0.0;
  float amp = 1.0;
  float freq = 1.0;
  for (int o = 0; o < 5; o++) {
    h += amp * snoise(0, p * 0.00042 * freq + vec2(float(o) * 17.3, float(o) * -9.1));
    amp *= 0.5;
    freq *= 2.0;
  }
  h *= 120.0 / 1.9375;
  amp = 1.0;
  freq = 1.0;
  float ridge = 0.0;
  for (int o = 0; o < 3; o++) {
    float v = snoise(1, p * 0.0021 * freq + vec2(31.7, 11.3) * float(o));
    float n = 1.0 - sqrt(v * v + RIDGE_ROUNDING);
    ridge += amp * n * n;
    amp *= 0.5;
    freq *= 2.1;
  }
  h += ridge * 16.0 / 1.75;
  float away = length(p);
  if (away > ${f1(MASSIF.near)}) {
    float open = 1.0;
    for (int i = 0; i < 2; i++) open *= 1.0 - smoothstep(0.55, 0.92, dot(p, uClear[i]) / away);
    vec2 q = p * ${f1(MASSIF.freq)} + vec2(5.0, 0.0);
    float r = 0.5 + 0.34 * snoise(1, q) + 0.12 * snoise(1, q * 2.3) + 0.04 * snoise(1, q * 5.3);
    h += ${f1(MASSIF.height)} * smoothstep(0.32, 0.98, r) * open * smoothstep(${f1(MASSIF.near)}, ${f1(MASSIF.far)}, away);
  }
  ${SWELL.map(([f, a]) => `if (scale * ${f1(f)} < 0.35) h += snoise(0, p * ${f1(f)}) * ${f1(a)};`).join('\n  ')}

  float fresh = 0.0;
  for (int l = 0; l < CRATER_LAYERS; l++) {
    float k = 1.0 - smoothstep(0.35, 1.2, scale / (uCraterA[l].x * 0.2));
    if (k <= 0.0) break;
    float bright = 0.0;
    h += craterLayer(p, l, bright) * k;
    fresh += bright * k;
  }
  for (int i = 0; i < uFeatureCount; i++) h += featureHeight(p, uFeatureA[i], uFeatureB[i], fresh);
  float relief = h;
  h -= dot(p, p) / ${f1(2 * CURVATURE_R)};

  float graded = 0.0;
  float halo = 0.0;
  float bermSoil = 0.0;
  for (int i = 0; i < uSiteCount; i++) {
    vec4 a = uSiteA[i];
    vec4 b = uSiteB[i];
    vec2 dv = p - a.xy;
    float d = length(dv);
    if (d >= max(a.w, b.y * 3.6)) continue;
    vec2 u = dv / (d + 1e-4);
    float w = 1.0 - smoothstep(a.z, a.w, d);
    graded = max(graded, w);
    h += (b.x - h) * w;
    if (b.w > 0.0) {
      float t = (d - b.z) / (0.9 + b.y * 0.045);
      if (abs(t) < 3.0) {
        float lump = 0.62 + 0.38 * snoise(1, u * 3.1 + a.xy) + 0.16 * snoise(1, dv * 0.42);
        float pile = max(0.0, lump) * exp(-t * t) * smoothstep(a.z * 0.99, a.z * 1.04, d);
        h += b.w * pile;
        bermSoil = max(bermSoil, pile);
      }
      // Engine plumes strip the dark, mature dust and leave radial streaks of brighter soil.
      float q = d / b.y;
      float streak = 0.6 + 0.4 * snoise(1, u * 7.0 + vec2(q * 0.35, a.x));
      halo = max(halo, exp(-pow((q - 1.15) / 0.95, 2.0)) * streak);
    }
  }

  float worn = 0.0;
  if (scale < 12.0) {
    for (int i = 0; i < uPathCount; i++) {
      vec4 s = uPath[i];
      vec2 axis = s.zw - s.xy;
      float len = length(axis);
      float t = dot(p - s.xy, axis) / (len * len);
      if (t < 0.0 || t > 1.0) continue;
      float wander = 34.0 * snoise(1, vec2(t * 2.2 + s.x * 0.01, s.y * 0.01)) * t * (1.0 - t);
      float across = abs(((p.x - s.x) * axis.y - (p.y - s.y) * axis.x) / len - wander);
      if (across > 9.0) continue;
      float u = (across - ${f1(RUT.gauge)}) / ${f1(RUT.width)};
      float rut = exp(-u * u);
      if (scale < 0.5) h -= ${f1(RUT.depth)} * rut * (1.0 - graded);
      worn = max(worn, max(0.85 * rut, 0.45 * (1.0 - smoothstep(1.2, 4.5, across + 1.2 * snoise(1, p * 0.31)))));
    }
  }

  albedo = 0.145 + 0.03 * snoise(1, p * 0.0025) + 0.014 * snoise(1, p * 0.03);
  if (scale < 2.0) albedo += 0.008 * snoise(1, p * 0.4);
  albedo += smoothstep(-200.0, 250.0, relief) * 0.02;
  albedo += min(fresh, 1.0) * 0.075 * (1.0 - graded);
  albedo += halo * 0.055 + bermSoil * 0.012;
  albedo -= worn * 0.034 + graded * 0.008;
  return h;
}
`;
