import type * as THREE from 'three';
import type { Terrain } from '../scene/terrain';
import { GROUND_VERTEX_GLSL } from '../scene/terrain/shading';
import { FINEST_QUAD } from '../scene/terrain/tiles';

/**
 * Vertex helper for things painted on the ground: puts a point on the terrain exactly as it is drawn
 * at that distance, then nudges it along the line of sight so it never fights the surface for depth.
 */
export const GROUND_DECAL_GLSL = /* glsl */ `
uniform vec3 uEye;
uniform float uRatio;
uniform float uMapOffset;
${GROUND_VERTEX_GLSL}
vec3 onGround(vec2 p) {
  float dist = length(vec3(p - uEye.xz, uEye.y));
  float level = max(0.0, ceil(log2(dist / (${FINEST_QUAD} * uRatio)))) + uMapOffset;
  vec3 ground = vec3(p.x, groundHeight(p, int(min(level, float(LEVELS - 1)))), p.y);
  vec3 toEye = cameraPosition - ground;
  float away = length(toEye);
  return ground + toEye / away * min(0.03 + 0.006 * away, 0.5 * away);
}`;

/** The terrain uniforms a ground decal needs, shared by reference, plus its own. */
export function decalUniforms(terrain: Terrain, own: Record<string, THREE.IUniform>): Record<string, THREE.IUniform> {
  return { ...terrain.uniforms, ...own };
}
