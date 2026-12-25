import type * as THREE from 'three';
import { PACK_GLSL } from './maps';

/** Reads ground height in a vertex shader from the baked maps. */
export const GROUND_VERTEX_GLSL = /* glsl */ `
precision highp sampler2DArray;
uniform sampler2DArray uHeights;
uniform vec4 uCenters[LEVELS];
uniform int uLayers[LEVELS];
uniform float uHalf;
${PACK_GLSL}
float mapHeight(ivec2 t, int level) {
  return unpackHeight(texelFetch(uHeights, ivec3(clamp(t, ivec2(0), ivec2(MAP_SIZE - 1)), uLayers[level]), 0));
}
bool levelCovers(vec2 p, int level) {
  vec2 off = abs(p - uCenters[level].xy) / uCenters[level].z;
  return uCenters[level].w > 0.0 && max(off.x, off.y) < uHalf - 2.0;
}
/** Ground height at p from the given level, or the next coarser one that has been baked there. */
float groundHeight(vec2 p, int level) {
  level = min(level, LEVELS - 1);
  for (int k = 0; k < LEVELS; k++) {
    if (level >= LEVELS - 1 || levelCovers(p, level)) break;
    level++;
  }
  vec2 g = (p - uCenters[level].xy) / uCenters[level].z + uHalf;
  vec2 b = floor(g + 0.001);
  vec2 f = clamp(g - b, 0.0, 1.0);
  ivec2 t = ivec2(b);
  float h = mapHeight(t, level);
  if (max(f.x, f.y) > 0.01) {
    h = mix(
      mix(h, mapHeight(t + ivec2(1, 0), level), f.x),
      mix(mapHeight(t + ivec2(0, 1), level), mapHeight(t + ivec2(1, 1), level), f.x), f.y);
  }
  return h;
}`;

/**
 * How regolith scatters light, for the ground itself and for anything made of it (pads, berms, spoil).
 * `soilGain` turns Lambert into Lommel–Seeliger scattering (the Moon has no Lambertian limb darkening)
 * with an opposition surge around the anti-sun point.
 */
export const REGOLITH_GLSL = /* glsl */ `
uniform vec3 uSunDirW;
float soilGain(vec3 n, vec3 toEye) {
  float mu0 = clamp(dot(n, uSunDirW), 0.0, 1.0);
  float mu = clamp(dot(n, toEye), 0.0, 1.0);
  float seeliger = mix(1.0, min(2.0 / (mu0 + mu + 0.06), 3.2), 0.55);
  // tan(phase / 2) from the half-angle identity, so no inverse trigonometry is needed.
  float c = dot(uSunDirW, toEye);
  float halfPhase = sqrt(max(1.0 - c, 0.0) / max(1.0 + c, 1e-4));
  return seeliger * (1.0 + 0.8 / (1.0 + halfPhase / 0.055));
}
/**
 * Light bounced off the surrounding terrain. Faces turned away from the Sun look toward sunlit slopes;
 * faces toward it see the shadowed backs of others. This is all that reveals form inside a shadow.
 */
float groundBounce(vec3 n) {
  return clamp(1.3 - 2.9 * dot(n.xz, normalize(uSunDirW.xz)) - 0.5 * (1.0 - n.y), 0.16, 3.2);
}`;

/** Reads slope, horizon and albedo in a fragment (or vertex) shader from the baked maps. */
export const SURFACE_GLSL = /* glsl */ `
uniform sampler2DArray uSurface;
${REGOLITH_GLSL}
vec4 surfaceLevel(vec2 p, int level, vec2 dx, vec2 dy) {
  float inv = 1.0 / (uCenters[level].z * float(MAP_SIZE));
  vec2 uv = (p - uCenters[level].xy) * inv + 0.5 + 0.5 / float(MAP_SIZE);
  return textureGrad(uSurface, vec3(uv, float(uLayers[level])), dx * inv, dy * inv);
}
/**
 * rg = slope, b = tangent of the horizon toward the Sun, a = albedo. Reads the finest map that covers
 * the point and is not finer than the pixel's footprint, blending into the next at both limits.
 */
vec4 surfaceAt(vec2 p, vec2 dx, vec2 dy) {
  float need = 0.5 * log2(max(dot(dx, dx), dot(dy, dy)) / (FINEST_TEXEL * FINEST_TEXEL * 100.0));
  need = clamp(need, 0.0, float(LEVELS) - 1.001);
  int first = int(need);
  int level = first;
  float edge = 1.0;
  for (; level < LEVELS - 1; level++) {
    vec2 off = abs(p - uCenters[level].xy) / (uCenters[level].z * uHalf);
    edge = max(off.x, off.y);
    if (edge < 0.95 && uCenters[level].w > 0.0) break;
  }
  float w = uCenters[level].w * (1.0 - smoothstep(0.7, 0.95, edge));
  if (level == first) w *= 1.0 - fract(need);
  if (level == LEVELS - 1) w = 1.0;
  vec4 s = surfaceLevel(p, level, dx, dy);
  if (w < 0.999) s = mix(surfaceLevel(p, level + 1, dx, dy), s, w);
  return s;
}
/** Fraction of the solar disc above the horizon; \`blur\` widens the edge to at least a pixel. */
float sunAbove(float horizon, float blur) {
  float r = 0.0047 + blur;
  return smoothstep(-r, r, uSunTan - horizon);
}`;

const TERRAIN_VERTEX_PARS = /* glsl */ `
attribute vec4 aTile;
uniform float uMapOffset;
uniform vec3 uEye;
uniform float uRatio;
varying vec3 vWPos;
${GROUND_VERTEX_GLSL}
vec3 terrainVertex() {
  float quad = aTile.z;
  int level = int(aTile.w + uMapOffset + 0.5);
  vec2 fine = aTile.xy + position.xz * quad;
  vec2 coarse = aTile.xy + (position.xz - mod(position.xz, 2.0)) * quad;
  float dist = length(vec3(fine - uEye.xz, uEye.y));
  float morph = smoothstep(0.8, 0.98, dist / (quad * uRatio));
  float h = 0.0;
  if (morph < 1.0) h = (1.0 - morph) * groundHeight(fine, level);
  if (morph > 0.0) h += morph * groundHeight(coarse, level + 1);
  vec2 xz = mix(fine, coarse, morph);
  return vec3(xz.x, h, xz.y);
}`;

const TERRAIN_FRAGMENT_PARS = /* glsl */ `
precision highp sampler2DArray;
uniform float uGrid;
uniform sampler2D uTile;
uniform vec4 uCenters[LEVELS];
uniform int uLayers[LEVELS];
uniform float uHalf;
uniform vec3 uEarthDirW;
uniform vec3 uEarthIrr;
uniform float uSunTan;
varying vec3 vWPos;
${SURFACE_GLSL}
const mat2 TURN = mat2(0.8, 0.6, -0.6, 0.8);
/** One octave of the close-up tile at world size \`span\`: slope in xy, brightness in z. */
vec3 tileOctave(vec2 p, vec2 dx, vec2 dy, float octave) {
  float inv = exp2(-octave);
  float turn = mod(octave, 2.0);
  mat2 m = turn < 0.5 ? mat2(1.0) : TURN;
  vec3 t = textureGrad(uTile, m * p * inv + octave * 0.37, m * dx * inv, m * dy * inv).rgb;
  return vec3((t.xy * 2.0 - 1.0) * m, t.z - 0.5);
}
/**
 * Self-similar detail: the tile is sampled at the two octaves nearest the pixel size and cross-faded,
 * so the ground keeps resolving into finer craterlets however close the camera gets.
 */
vec3 closeUp(vec2 p, vec2 dx, vec2 dy) {
  float footprint = sqrt(length(dx) * length(dy) + 1e-12);
  float octave = clamp(log2(footprint * float(TILE_SIZE) * 0.7), 0.3, 12.0);
  float base = floor(octave);
  return mix(tileOctave(p, dx, dy, base), tileOctave(p, dx, dy, base + 1.0), octave - base);
}
float gridLine(float v, float spacing, float width) {
  float c = v / spacing;
  float f = abs(fract(c - 0.5) - 0.5) / fwidth(c);
  return 1.0 - min(f / width, 1.0);
}`;

const TERRAIN_SURFACE = /* glsl */ `
vec3 rgDx = dFdx(vWPos);
vec3 rgDy = dFdy(vWPos);
vec4 rgS = surfaceAt(vWPos.xz, rgDx.xz, rgDy.xz);
vec3 rgN = normalize(vec3(-rgS.x, 1.0, -rgS.y));
vec3 rgBump;
float rgTint;
{
  vec3 side = pow(abs(rgN), vec3(4.0));
  side.xz *= smoothstep(0.12, 0.3, 1.0 - rgN.y);
  side /= side.x + side.y + side.z;
  vec3 t = closeUp(vWPos.xz, rgDx.xz, rgDy.xz);
  rgBump = vec3(-t.x, 0.0, -t.y) * side.y;
  rgTint = t.z * side.y;
  // Steep walls: project the close-up from the side so it never stretches down the slope.
  if (side.x > 0.03) {
    t = closeUp(vWPos.zy, rgDx.zy, rgDy.zy);
    rgBump += vec3(0.0, -t.y, -t.x) * side.x;
    rgTint += t.z * side.x;
  }
  if (side.z > 0.03) {
    t = closeUp(vWPos.xy, rgDx.xy, rgDy.xy);
    rgBump += vec3(-t.x, -t.y, 0.0) * side.z;
    rgTint += t.z * side.z;
  }
}
rgN = normalize(rgN + rgBump * 0.55);
float rgSun = sunAbove(rgS.z, fwidth(rgS.z) * 0.7);
float rgAlbedo = rgS.w * (1.0 + rgTint * 1.5);
diffuseColor.rgb = rgAlbedo * vec3(1.03, 1.0, 0.955);`;

/** Regolith scattering, baked terrain shadows for the Sun only, and light bounced off sunlit ground. */
const TERRAIN_LIGHT = /* glsl */ `
#include <lights_fragment_end>
{
  vec3 toEye = normalize(cameraPosition - vWPos);
  vec3 brdf = BRDF_Lambert(material.diffuseColor);
  vec3 earthPart = uEarthIrr * saturate(dot(rgN, uEarthDirW)) * brdf;
  vec3 sunPart = max(reflectedLight.directDiffuse - earthPart, vec3(0.0));
  reflectedLight.directDiffuse = sunPart * rgSun * soilGain(rgN, toEye) + earthPart;
  // The close-up relief counts extra here, or shaded ground turns into a flat grey sheet.
  reflectedLight.indirectDiffuse *= groundBounce(normalize(rgN + rgBump * 0.8));
}`;

const TERRAIN_GRID = /* glsl */ `
if (uGrid > 0.001) {
  float minor = gridLine(vWPos.x, 100.0, 1.0) + gridLine(vWPos.z, 100.0, 1.0);
  float major = gridLine(vWPos.x, 500.0, 1.4) + gridLine(vWPos.z, 500.0, 1.4);
  float contour = gridLine(vWPos.y, 20.0, 0.9);
  float contourMajor = gridLine(vWPos.y, 100.0, 1.3);
  float fade = (1.0 - smoothstep(2500.0, 7000.0, length(vWPos.xz - cameraPosition.xz))) * uGrid;
  float g = clamp(minor * 0.25 + major * 0.6, 0.0, 1.0) * fade;
  float c = clamp(contour * 0.22 + contourMajor * 0.5, 0.0, 1.0) * fade;
  gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.9, 0.65, 0.29), c * 0.55);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.31, 0.82, 1.0), g * 0.6);
}
#include <tonemapping_fragment>`;

/** Turns a MeshLambertMaterial into the regolith shader. */
export function patchTerrainMaterial(m: THREE.MeshLambertMaterial, uniforms: Record<string, THREE.IUniform>) {
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${TERRAIN_VERTEX_PARS}`)
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);')
      .replace('#include <begin_vertex>', 'vec3 transformed = terrainVertex();\nvWPos = transformed;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${TERRAIN_FRAGMENT_PARS}`)
      .replace('#include <map_fragment>', TERRAIN_SURFACE)
      .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(rgN, 0.0)).xyz);')
      .replace('#include <lights_fragment_end>', TERRAIN_LIGHT)
      .replace('#include <tonemapping_fragment>', TERRAIN_GRID);
  };
}
