import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { FIELD_GLSL, type LunarField } from './field';

/** Texel size of the finest map level, in metres. Each level doubles it. */
export const FINEST_TEXEL = 0.0625;
/** A level is re-baked once the camera has drifted this fraction of its width from its centre. */
const DRIFT = 1 / 20;
/** Past this drift a map no longer covers the ground around the camera at all. */
const LOST = 0.4;
const FADE_SECONDS = 0.35;
/** The passes over a map. Each is cut into strips, so no frame pays for a whole map. */
const PASSES = [
  { name: 'height', strips: 8 },
  { name: 'ceiling', strips: 4 },
  { name: 'surface', strips: 4 },
] as const;
type Pass = (typeof PASSES)[number]['name'];

/** Steps toward the Sun, one texel each, that a shadow ceiling is searched with before the next coarser map takes over. */
const CEILING_STEPS = 128;
/** The same for the ground itself, which then goes on from the ceiling of its own map. */
const SURFACE_STEPS = 32;
/** Farthest relief that can cast a shadow, in metres. */
const SHADOW_REACH = 14000;

const VERT = /* glsl */ `
void main() { gl_Position = vec4(position.xy, 1.0, 1.0); }`;

/** Splits a height into three half floats without losing sub-millimetre steps. */
export const PACK_GLSL = /* glsl */ `
vec3 packHeight(float h) {
  float a = floor(h / 8.0) * 8.0;
  float r = h - a;
  float b = floor(r * 128.0) / 128.0;
  return vec3(a, b, r - b);
}
float unpackHeight(vec4 t) { return t.x + t.y + t.z; }`;

const HEIGHT_FRAG = /* glsl */ `
precision highp float;
precision highp int;
layout(location = 0) out vec4 outColor;
uniform vec2 uCenter;
uniform float uTexel;
uniform float uHalf;
${FIELD_GLSL}
${PACK_GLSL}
void main() {
  vec2 p = uCenter + (floor(gl_FragCoord.xy) - uHalf) * uTexel;
  float albedo;
  float h = lunarHeight(p, uTexel, albedo);
  outColor = vec4(packHeight(h), albedo);
}`;

/**
 * Walks from a texel toward the Sun, exactly one row (or column) of texels per step, so a height
 * takes two reads and no crest slips between two samples.
 */
const MARCH_GLSL = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2DArray;
layout(location = 0) out vec4 outColor;
uniform sampler2DArray uHeights;
uniform int uLayer;
uniform float uTexel;
/** One step toward the Sun, in texels: exactly 1 along the longer axis. */
uniform vec2 uStride;
uniform float uSunTan;
${PACK_GLSL}
float heightAt(ivec2 t) {
  return unpackHeight(texelFetch(uHeights, ivec3(clamp(t, ivec2(0), ivec2(SIZE - 1)), uLayer), 0));
}
float heightAlong(ivec2 t, int i) {
  vec2 g = vec2(t) + uStride * float(i);
  ivec2 a = ivec2(floor(g));
  ivec2 side = ivec2(lessThan(abs(uStride), vec2(1.0)));
  return mix(heightAt(a), heightAt(a + side), dot(g - vec2(a), vec2(side)));
}
/** Whether the i-th step from a texel is still on the map. */
bool onMap(ivec2 t, int i) {
  vec2 off = abs(vec2(t) + uStride * float(i) - float(SIZE / 2));
  return max(off.x, off.y) < float(SIZE / 2 - 2);
}
/** Shadow ceiling (x) and distance to what casts it (y) at a texel position of a ceiling map. */
vec2 ceilingAt(sampler2D map, vec2 g) {
  vec2 b = floor(g);
  vec2 f = g - b;
  ivec2 t = ivec2(b);
  ivec2 last = textureSize(map, 0) - 1;
  vec3 c = mix(
    mix(texelFetch(map, clamp(t, ivec2(0), last), 0).xyz, texelFetch(map, clamp(t + ivec2(1, 0), ivec2(0), last), 0).xyz, f.x),
    mix(texelFetch(map, clamp(t + ivec2(0, 1), ivec2(0), last), 0).xyz, texelFetch(map, clamp(t + 1, ivec2(0), last), 0).xyz, f.x),
    f.y);
  return vec2(c.x + c.y, c.z);
}`;

/**
 * Second pass, at half the resolution: the shadow ceiling, the height below which the relief up-sun
 * hides the centre of the Sun, and the distance to that relief. Each map looks only as far as its
 * own texels resolve a crest well and takes the rest from the next coarser one, so the edge of a
 * distant ridge's shadow stays smooth and the cost does not grow with the distance.
 */
const CEILING_FRAG = /* glsl */ `
${MARCH_GLSL}
uniform sampler2D uNext;
/** Centre and texel size of the next coarser ceiling map; size 0 when there is none. */
uniform vec3 uNextArea;
uniform vec2 uCenter;
void main() {
  ivec2 t = ivec2(gl_FragCoord.xy) * 2;
  float h = heightAt(t);
  float run = length(uStride) * uTexel;
  // Nothing up-sun, which is all that the outermost texels of the coarsest map can see.
  vec2 best = vec2(h - uSunTan * SHADOW_REACH, SHADOW_REACH);
  float bestRank = -1e6;
  int i = 1;
  for (; i <= SIZE; i++) {
    float dist = run * float(i);
    if (i > CEILING_STEPS && uNextArea.z > 0.0 || dist > SHADOW_REACH || !onMap(t, i)) break;
    float ceiling = heightAlong(t, i) - uSunTan * dist;
    // In shadow the highest ceiling counts; in the light, what covers most of the Sun's disc.
    float rank = ceiling > h ? ceiling - h : (ceiling - h) / dist;
    if (rank > bestRank) {
      bestRank = rank;
      best = vec2(ceiling, dist);
    }
  }
  if (uNextArea.z > 0.0) {
    float dist = run * float(i - 1);
    vec2 q = uCenter + (vec2(t - SIZE / 2) + uStride * float(i - 1)) * uTexel;
    vec2 far = ceilingAt(uNext, (q - uNextArea.xy) / uNextArea.z + float(SIZE / 4));
    far += vec2(-uSunTan, 1.0) * dist;
    float rank = far.x > h ? far.x - h : (far.x - h) / far.y;
    if (rank > bestRank) best = far;
  }
  float whole = floor(best.x / 8.0) * 8.0;
  outColor = vec4(whole, best.x - whole, best.y, 1.0);
}`;

/**
 * Third pass: ground slope, albedo and the horizon toward the Sun. Storing the horizon angle, not a
 * lit/unlit flag, lets the terrain shader cut a crisp shadow edge with a physical penumbra out of a
 * smoothly interpolated value at any magnification.
 */
const SURFACE_FRAG = /* glsl */ `
${MARCH_GLSL}
uniform sampler2D uCeiling;
void main() {
  ivec2 t = ivec2(gl_FragCoord.xy);
  vec4 self = texelFetch(uHeights, ivec3(t, uLayer), 0);
  float h = unpackHeight(self);
  float l = heightAt(t - ivec2(1, 0));
  float r = heightAt(t + ivec2(1, 0));
  float d = heightAt(t - ivec2(0, 1));
  float u = heightAt(t + ivec2(0, 1));
  vec2 slope = vec2(r - l, u - d) / (2.0 * uTexel);

  float run = length(uStride) * uTexel;
  // The first look is one and a half steps out: a shadow any shorter would show up close as a lone dark facet.
  float horizon = (0.5 * (heightAlong(t, 1) + heightAlong(t, 2)) - h) / (run * 1.5);
  int i = 2;
  for (; i <= SURFACE_STEPS && onMap(t, i); i++) horizon = max(horizon, (heightAlong(t, i) - h) / (run * float(i)));
  float dist = run * float(i - 1);
  vec2 far = ceilingAt(uCeiling, (vec2(t) + uStride * float(i - 1)) * 0.5);
  horizon = max(horizon, uSunTan + (far.x - uSunTan * dist - h) / (dist + far.y));

  float albedo = self.a;
  float steep = 1.0 - inversesqrt(1.0 + dot(slope, slope));
  // Steep faces shed mature soil and expose brighter material; hollows collect darker fines.
  albedo += smoothstep(0.05, 0.3, steep) * 0.035;
  albedo *= 1.0 - clamp((l + r + d + u - 4.0 * h) / uTexel * 0.22, -0.07, 0.14);
  outColor = vec4(slope, horizon, max(albedo, 0.05));
}`;

interface Level {
  x: number;
  z: number;
  texel: number;
  fade: number;
  ready: boolean;
}

/** A map being re-baked, strip by strip, into the spare layer. */
interface Job {
  level: number;
  x: number;
  z: number;
  /** Index in `PASSES`, and strips of it that are done. */
  pass: number;
  strip: number;
}

/**
 * Nested square maps of the ground around the camera, baked on the GPU from `FIELD_GLSL`. Each level
 * covers twice the width of the previous one at half the resolution, so detail follows the viewer
 * and nothing has to be generated or uploaded by the CPU. A level is re-baked into a spare layer
 * while its old contents stay in use, then the two are swapped.
 */
export class TerrainMaps {
  readonly heights: THREE.WebGLArrayRenderTarget;
  readonly surface: THREE.WebGLArrayRenderTarget;
  /** Per level: centre x, centre z, texel size, fade-in weight. */
  readonly centers: THREE.Vector4[];
  /** Per level: the texture layer that holds it. */
  readonly layers: number[];
  readonly half: number;
  /** Shadow ceilings, one half-size map per layer. Separate, because each is baked from another. */
  private readonly ceilings: THREE.WebGLRenderTarget[];
  private spare: number;
  private job: Job | null = null;
  private readonly levels: Level[];
  private readonly materials: Record<Pass, THREE.ShaderMaterial>;
  private readonly quad = new FullScreenQuad();

  constructor(
    field: LunarField,
    sun: THREE.Vector3,
    readonly size: number,
    readonly count: number,
    anisotropy: number,
  ) {
    this.half = size / 2;
    const options = (filter: THREE.MagnificationTextureFilter) => ({
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      depthBuffer: false,
      minFilter: filter,
      magFilter: filter,
    });
    const target = (filter: THREE.MagnificationTextureFilter) =>
      new THREE.WebGLArrayRenderTarget(size, size, count + 1, options(filter));
    this.heights = target(THREE.NearestFilter);
    // No mipmaps: the next level is the next mip.
    this.surface = target(THREE.LinearFilter);
    this.surface.texture.anisotropy = anisotropy;
    this.ceilings = Array.from({ length: count + 1 }, () => new THREE.WebGLRenderTarget(size / 2, size / 2, options(THREE.NearestFilter)));
    this.levels = Array.from({ length: count }, (_, k) => ({ x: 0, z: 0, texel: FINEST_TEXEL * 2 ** k, fade: 0, ready: false }));
    this.centers = this.levels.map((l) => new THREE.Vector4(0, 0, l.texel, 0));
    this.layers = this.levels.map((_, k) => k);
    this.spare = count;

    const major = Math.max(Math.abs(sun.x), Math.abs(sun.z));
    const march = () => ({
      uHeights: { value: this.heights.texture },
      uLayer: { value: 0 },
      uTexel: { value: 1 },
      uStride: { value: new THREE.Vector2(sun.x / major, sun.z / major) },
      uSunTan: { value: sun.y / Math.hypot(sun.x, sun.z) },
    });
    const material = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>) =>
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: VERT,
        fragmentShader,
        uniforms,
        defines: { SIZE: size, CEILING_STEPS, SURFACE_STEPS, SHADOW_REACH: SHADOW_REACH.toFixed(1) },
        depthTest: false,
        depthWrite: false,
      });
    this.materials = {
      height: material(HEIGHT_FRAG, {
        ...field.uniforms,
        uCenter: { value: new THREE.Vector2() },
        uTexel: { value: 1 },
        uHalf: { value: this.half },
      }),
      ceiling: material(CEILING_FRAG, {
        ...march(),
        uCenter: { value: new THREE.Vector2() },
        uNext: { value: null },
        uNextArea: { value: new THREE.Vector3() },
      }),
      surface: material(SURFACE_FRAG, { ...march(), uCeiling: { value: null } }),
    };
  }

  /** Objects whose programs can be compiled ahead of the first bake. */
  warmUpMeshes(): THREE.Mesh[] {
    // Programs also depend on the attributes there are, so this has to match the full-screen quad.
    const geo = new THREE.PlaneGeometry(2, 2).deleteAttribute('normal');
    return PASSES.map(({ name }) => new THREE.Mesh(geo, this.materials[name]));
  }

  /**
   * Keeps the maps centred on the camera, baking at most `strips` strips per call. Levels finer than
   * `finest` are skipped: from high up, or at speed, nobody can see them.
   */
  update(renderer: THREE.WebGLRenderer, x: number, z: number, finest: number, strips: number, dt: number) {
    this.levels.forEach((l, k) => {
      if (k < finest) l.ready = false;
      if (!l.ready) l.fade = 0;
      else if (l.fade < 1) l.fade = Math.min(1, l.fade + dt / FADE_SECONDS);
    });
    if (this.job && this.job.level < finest) this.job = null;
    const previous = renderer.getRenderTarget();
    for (let left = strips; left > 0; left--) {
      this.job ??= this.nextJob(x, z, finest);
      if (!this.job) break;
      this.bakeStrip(renderer, this.job);
    }
    renderer.setRenderTarget(previous);
    this.levels.forEach((l, k) => this.centers[k].set(l.x, l.z, l.texel, l.fade));
  }

  /**
   * Missing levels first, coarse to fine, because each one looks for its horizon in the coarser maps;
   * then whichever has drifted the most.
   */
  private nextJob(x: number, z: number, finest: number): Job | null {
    let level = -1;
    let worst = DRIFT;
    for (let k = this.count - 1; k >= finest; k--) {
      const l = this.levels[k];
      let drift = l.ready ? Math.max(Math.abs(x - l.x), Math.abs(z - l.z)) / (this.size * l.texel) : Infinity;
      if (drift > LOST) drift = Infinity;
      if (drift <= worst) continue;
      worst = drift;
      level = k;
    }
    if (level < 0) return null;
    const step = this.levels[level].texel * 2;
    return { level, x: Math.round(x / step) * step, z: Math.round(z / step) * step, pass: 0, strip: 0 };
  }

  private bakeStrip(renderer: THREE.WebGLRenderer, job: Job) {
    const l = this.levels[job.level];
    const { name, strips } = PASSES[job.pass];
    const material = this.materials[name];
    if (job.strip === 0) this.aim(job, name, material.uniforms);
    const target = name === 'ceiling' ? this.ceilings[this.spare] : this[name === 'height' ? 'heights' : 'surface'];
    const rows = target.height / strips;
    target.scissorTest = true;
    target.scissor.set(0, job.strip * rows, target.width, rows);
    this.quad.material = material;
    renderer.setRenderTarget(target, name === 'ceiling' ? 0 : this.spare);
    this.quad.render(renderer);

    if (++job.strip < strips) return;
    job.strip = 0;
    if (++job.pass < PASSES.length) return;
    // A level that jumps to new ground fades in; one that slides along does not need to.
    if (!l.ready || Math.max(Math.abs(job.x - l.x), Math.abs(job.z - l.z)) > this.size * l.texel * 0.25) l.fade = 0;
    l.x = job.x;
    l.z = job.z;
    l.ready = true;
    const old = this.layers[job.level];
    this.layers[job.level] = this.spare;
    this.spare = old;
    this.job = null;
  }

  /** Points a pass at the map being baked and at what it reads. */
  private aim({ level, x, z }: Job, pass: Pass, uniforms: Record<string, THREE.IUniform>) {
    uniforms.uTexel.value = this.levels[level].texel;
    if (pass !== 'surface') uniforms.uCenter.value.set(x, z);
    if (pass !== 'height') uniforms.uLayer.value = this.spare;
    if (pass === 'surface') uniforms.uCeiling.value = this.ceilings[this.spare].texture;
    if (pass !== 'ceiling') return;
    const next = Math.min(level + 1, this.count - 1);
    const n = this.levels[next];
    uniforms.uNext.value = this.ceilings[this.layers[next]].texture;
    uniforms.uNextArea.value.set(n.x, n.z, next > level ? n.texel * 2 : 0);
  }

  /** Skips the fade-in, for camera cuts and the first frame. */
  settle() {
    this.levels.forEach((l, k) => {
      if (l.ready) l.fade = this.centers[k].w = 1;
    });
  }

  dispose() {
    this.heights.dispose();
    this.surface.dispose();
    this.ceilings.forEach((c) => c.dispose());
    Object.values(this.materials).forEach((m) => m.dispose());
    this.quad.dispose();
  }
}
