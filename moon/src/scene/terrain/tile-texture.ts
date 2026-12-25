import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const VERT = /* glsl */ `
void main() { gl_Position = vec4(position.xy, 1.0, 1.0); }`;

/** Tileable fine relief: craterlets, clods and grain. Everything wraps at the tile edge. */
const RELIEF_FRAG = /* glsl */ `
precision highp float;
precision highp int;
layout(location = 0) out vec4 outColor;
const float SIZE = float(TILE);
float hash(ivec2 c, int k, int period) {
  c = ivec2((c.x % period + period) % period, (c.y % period + period) % period);
  uint h = uint(c.x) * 374761393u ^ uint(c.y) * 668265263u ^ uint(k) * 2147483647u;
  h = (h ^ (h >> 13)) * 1274126177u;
  h ^= h >> 16;
  return float(h) / 4294967296.0;
}
float gnoise(vec2 p, int period, int k) {
  ivec2 i = ivec2(floor(p));
  vec2 f = p - vec2(i);
  vec2 w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float v[4];
  for (int n = 0; n < 4; n++) {
    ivec2 o = ivec2(n & 1, n >> 1);
    float a = hash(i + o, k, period) * 6.2831853;
    v[n] = dot(vec2(cos(a), sin(a)), f - vec2(o));
  }
  return mix(mix(v[0], v[1], w.x), mix(v[2], v[3], w.x), w.y) * 1.41;
}
float craterlets(vec2 uv, int period, int k, float density, inout float tint) {
  vec2 p = uv * float(period);
  ivec2 base = ivec2(floor(p));
  float h = 0.0;
  for (int n = 0; n < 9; n++) {
    ivec2 c = base + ivec2(n % 3 - 1, n / 3 - 1);
    float pick = hash(c, k, period);
    if (pick > density) continue;
    float s = hash(c, k + 3, period);
    float r = 0.1 + 0.32 * s * s;
    float q = length(p - vec2(c) - 0.15 - 0.7 * vec2(hash(c, k + 1, period), hash(c, k + 2, period))) / r;
    if (q > 2.4) continue;
    float young = pick / density;
    float depth = r * 0.3 * (0.2 + 0.8 * young * young);
    float t = (q - 1.0) / 0.42;
    float sharp = q < 1.0 ? -depth * (1.0 - q * q) + depth * 0.22 * q * q * q * q : depth * 0.22 * exp(-t * t);
    h += mix(-depth * 0.8 * (1.0 - smoothstep(0.0, 1.3, q)), sharp, young);
    tint += young * young * 0.05 * exp(-t * t);
  }
  return h / float(period);
}
/** Rounded lumps, a few of them bright chips of fresh rock. */
float clods(vec2 uv, int period, int k, float density, inout float tint) {
  vec2 p = uv * float(period);
  ivec2 base = ivec2(floor(p));
  float h = 0.0;
  for (int n = 0; n < 9; n++) {
    ivec2 c = base + ivec2(n % 3 - 1, n / 3 - 1);
    float s = hash(c, k, period);
    if (s > density) continue;
    float u = hash(c, k + 3, period);
    float r = 0.16 + 0.34 * u * u;
    vec2 v = p - vec2(c) - vec2(hash(c, k + 1, period), hash(c, k + 2, period));
    float a = u * 40.0;
    v = vec2(v.x * cos(a) - v.y * sin(a), (v.x * sin(a) + v.y * cos(a)) * 1.35);
    float q = length(v) / r;
    if (q >= 1.0) continue;
    h = max(h, r * 0.42 * pow(1.0 - q * q, 0.6));
    if (u > 0.8) tint += 0.09 * (1.0 - q);
  }
  return h / float(period);
}
void main() {
  vec2 uv = floor(gl_FragCoord.xy) / SIZE;
  float tint = 0.0;
  float h = 0.0;
  h += craterlets(uv, 9, 11, 0.34, tint);
  h += craterlets(uv, 23, 21, 0.22, tint);
  h += craterlets(uv, 58, 31, 0.12, tint);
  float grain = 0.0;
  float amp = 1.0;
  int period = 12;
  for (int o = 0; o < 6; o++) {
    grain += amp * gnoise(uv * float(period), period, 50 + o);
    amp *= 0.6;
    period *= 2;
  }
  h += grain * 0.0024;
  // Crumbs and clods: gardened soil is lumpy at every size, and patchy.
  float patchy = 0.55 + 0.9 * gnoise(uv * 6.0, 6, 71);
  h += clods(uv, 31, 81, 0.16 * patchy, tint);
  h += clods(uv, 74, 91, 0.42 * patchy, tint);
  h += clods(uv, 140, 101, 0.55 * patchy, tint);
  tint += grain * 0.05;
  outColor = vec4(h, tint, 0.0, 1.0);
}`;

/** rg = slope, b = brightness relative to 0.5. */
const ENCODE_FRAG = /* glsl */ `
precision highp float;
layout(location = 0) out vec4 outColor;
uniform sampler2D uRelief;
float relief(ivec2 t) { return texelFetch(uRelief, ivec2((t.x + TILE) % TILE, (t.y + TILE) % TILE), 0).r; }
void main() {
  ivec2 t = ivec2(gl_FragCoord.xy);
  vec2 slope = vec2(
    relief(t + ivec2(1, 0)) - relief(t - ivec2(1, 0)),
    relief(t + ivec2(0, 1)) - relief(t - ivec2(0, 1))) * float(TILE) * 0.5;
  outColor = vec4(clamp(slope * 0.5, -0.5, 0.5) + 0.5, 0.5 + texelFetch(uRelief, t, 0).g, 1.0);
}`;

/** Tileable regolith close-up, generated on the GPU. rg = ground slope (-1..1), b = relative brightness. */
export function bakeRegolithTile(renderer: THREE.WebGLRenderer, size: number): THREE.WebGLRenderTarget {
  const relief = new THREE.WebGLRenderTarget(size, size, {
    type: THREE.HalfFloatType,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    depthBuffer: false,
  });
  const tile = new THREE.WebGLRenderTarget(size, size, {
    type: THREE.UnsignedByteType,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: true,
    anisotropy: 4,
    depthBuffer: false,
  });
  const base = { glslVersion: THREE.GLSL3, vertexShader: VERT, depthTest: false, depthWrite: false, defines: { TILE: size } };
  const passes: [THREE.ShaderMaterial, THREE.WebGLRenderTarget][] = [
    [new THREE.ShaderMaterial({ ...base, fragmentShader: RELIEF_FRAG }), relief],
    [new THREE.ShaderMaterial({ ...base, fragmentShader: ENCODE_FRAG, uniforms: { uRelief: { value: relief.texture } } }), tile],
  ];
  const quad = new FullScreenQuad();
  const previous = renderer.getRenderTarget();
  for (const [material, target] of passes) {
    quad.material = material;
    renderer.setRenderTarget(target);
    quad.render(renderer);
    material.dispose();
  }
  renderer.setRenderTarget(previous);
  quad.dispose();
  relief.dispose();
  return tile;
}
