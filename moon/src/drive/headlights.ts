import * as THREE from 'three';
import { LAMP_GLSL, LAMP_REACH, LAMP_SPREAD, LAMP_UNIFORMS } from '../scene/materials';
import type { Terrain } from '../scene/terrain';
import { SURFACE_GLSL } from '../scene/terrain/shading';
import { decalUniforms, GROUND_DECAL_GLSL } from './groundDecal';

const POWER = 270;
/** Where the lit fan of ground begins (m). */
const NEAR = 0.8;
/** Fine enough to follow the rims of small craters. */
const ROWS = 130;
const COLUMNS = 80;

const VERTEX = /* glsl */ `
uniform vec3 uLamp;
uniform vec3 uLampBeam;
varying vec3 vPoint;
${GROUND_DECAL_GLSL}
void main() {
  float reach = ${NEAR.toFixed(1)} * pow(${(LAMP_REACH / NEAR).toFixed(2)}, position.y);
  float a = position.x * ${LAMP_SPREAD};
  vec2 ahead = normalize(uLampBeam.xz);
  vec2 dir = ahead * cos(a) + vec2(ahead.y, -ahead.x) * sin(a);
  vPoint = onGround(uLamp.xz + dir * reach);
  gl_Position = projectionMatrix * viewMatrix * vec4(vPoint, 1.0);
}`;

/** Light added to the ground: slope and albedo come from the terrain's own maps. */
const FRAGMENT = /* glsl */ `
#include <common>
precision highp sampler2DArray;
uniform vec4 uCenters[LEVELS];
uniform int uLayers[LEVELS];
uniform float uHalf;
uniform float uSunTan;
varying vec3 vPoint;
${SURFACE_GLSL}
${LAMP_GLSL}
void main() {
  vec4 ground = surfaceAt(vPoint.xz, dFdx(vPoint.xz), dFdy(vPoint.xz));
  vec3 n = normalize(vec3(-ground.x, 1.0, -ground.y));
  vec3 ray = vPoint - uLamp;
  float facing = max(dot(n, -normalize(ray)), 0.0);
  gl_FragColor = vec4(lampLight(ray, facing) * facing * ground.a * ${(1 / Math.PI).toFixed(4)}, 1.0);
}`;

/**
 * The rover's headlights. Rocks and hardware add the beam in their own shaders (`lampLighting`); the
 * terrain shader keeps every direct light but the Sun and Earth out of shadowed ground, so there the
 * beam is a decal: one draw call, only while the lamps are on. The rover itself takes no part.
 */
export class Headlights {
  readonly object: THREE.Mesh;

  /** @param mount lamp position in the rover's frame */
  constructor(terrain: Terrain, private readonly mount: THREE.Vector3) {
    const material = new THREE.ShaderMaterial({
      defines: { ...terrain.defines },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: decalUniforms(terrain, LAMP_UNIFORMS),
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
      blending: THREE.AdditiveBlending,
    });
    this.object = new THREE.Mesh(fanGeometry(), material);
    this.object.frustumCulled = false;
    // Not `transparent`, and right after the terrain: everything drawn later covers the decal, so soil
    // and hardware close to the ground are not lit twice.
    this.object.renderOrder = terrain.mesh.renderOrder + 1;
    this.object.name = 'drive-headlights';
  }

  setOn(on: boolean) {
    this.object.visible = on;
    LAMP_UNIFORMS.uLampPower.value = on ? POWER : 0;
  }

  update(position: THREE.Vector3, quaternion: THREE.Quaternion) {
    LAMP_UNIFORMS.uLamp.value.copy(this.mount).applyQuaternion(quaternion).add(position);
    LAMP_UNIFORMS.uLampBeam.value.set(0, -0.11, 1).normalize().applyQuaternion(quaternion);
  }
}

/** Grid over (-1..1, 0..1): angle across the beam and share of the reach. */
function fanGeometry(): THREE.BufferGeometry {
  const plane = new THREE.PlaneGeometry(2, 1, COLUMNS, ROWS);
  plane.translate(0, 0.5, 0);
  plane.deleteAttribute('normal');
  plane.deleteAttribute('uv');
  return plane;
}
