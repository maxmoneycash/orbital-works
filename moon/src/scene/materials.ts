import * as THREE from 'three';
import { foilNormalMap, glowTexture } from './textures';

type StdParams = THREE.MeshStandardMaterialParameters;
const std = (p: StdParams) => new THREE.MeshStandardMaterial(p);

/**
 * Fresh material instances per asset, so hover tinting never leaks between assets.
 * Textures are shared; only the lightweight material objects are duplicated.
 */
export const mat = {
  steel: (p: StdParams = {}) => std({ color: 0xd9dee4, metalness: 0.95, roughness: 0.27, ...p }),
  white: (p: StdParams = {}) => std({ color: 0xe9ebee, metalness: 0.05, roughness: 0.55, ...p }),
  grey: (p: StdParams = {}) => std({ color: 0x8a8f96, metalness: 0.35, roughness: 0.6, ...p }),
  dark: (p: StdParams = {}) => std({ color: 0x2a2d33, metalness: 0.5, roughness: 0.55, ...p }),
  emissive: (color: number, intensity = 2) =>
    std({ color: 0x111111, emissive: color, emissiveIntensity: intensity, roughness: 0.6 }),
  /**
   * Anything made of lunar soil. Shaded like the terrain, whose albedo is 0.12 to 0.18 (0x646464 to
   * 0x767676). `relief` makes up for grains and lumps the geometry leaves out: standing in low Sun,
   * they make real soil brighter than its flat average.
   */
  regolith: (p: StdParams = {}, relief = 1) => {
    const m = std({ color: 0x6b6a67, metalness: 0, roughness: 1, envMapIntensity: 0, ...p });
    m.defines = { ...m.defines, REGOLITH: relief.toFixed(2) };
    return m;
  },

  /** Crinkled gold/kapton foil. */
  foil: (p: StdParams = {}) =>
    std({
      color: 0xc9b58a,
      metalness: 0.9,
      roughness: 0.42,
      normalMap: foilNormalMap(),
      normalScale: new THREE.Vector2(0.7, 0.7),
      ...p,
    }),
};

/**
 * Additive glow sprite. `boost` pushes the colour into HDR so the bloom pass picks it up;
 * keep it at 1 for dust or haze that should not bloom.
 */
export function glowSprite(color: number, scale: number, opacity = 1, boost = 2.4): THREE.Sprite {
  const s = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowTexture(),
      color: new THREE.Color(color).multiplyScalar(boost),
      opacity,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  s.scale.setScalar(scale);
  s.userData.baseOpacity = opacity;
  s.userData.baseScale = scale;
  return s;
}

/** Blinking navigation light: a small emissive bulb plus an additive glow sprite. */
export class Beacon {
  readonly object = new THREE.Group();
  private sprite: THREE.Sprite;
  private bulb: THREE.Mesh;
  constructor(
    color = 0xff3b3b,
    private period = 1.6,
    private phase = 0,
    size = 3,
  ) {
    this.bulb = new THREE.Mesh(new THREE.SphereGeometry(size * 0.08, 10, 8), mat.emissive(color, 3));
    this.bulb.userData.cast = false;
    this.sprite = glowSprite(color, size, 1, 1.4);
    this.object.add(this.bulb, this.sprite);
  }
  update(t: number) {
    const x = ((t + this.phase) % this.period) / this.period;
    const on = Math.pow(Math.max(0, Math.sin(x * Math.PI * 2)), 10);
    const base = this.sprite.userData.baseScale as number;
    this.sprite.material.opacity = 0.08 + on;
    this.sprite.scale.setScalar(base * (0.6 + on * 0.8));
    (this.bulb.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.4 + on * 4;
  }
}

/** How far the rover's headlights reach (m), and the half angle they cover (rad). */
export const LAMP_REACH = 55;
export const LAMP_SPREAD = 0.8;

/**
 * The rover's headlights, read by the ground decal and by every rock and piece of hardware. A real
 * light would recompile all materials when it is switched on; these are always there and cost one
 * comparison per pixel while the power is zero.
 */
export const LAMP_UNIFORMS = {
  uLamp: { value: new THREE.Vector3() },
  uLampBeam: { value: new THREE.Vector3(0, 0, 1) },
  uLampPower: { value: 0 },
};

/** Up close the beam levels off at the strength of sunlight, as an eye would adapt, so nothing washes out. */
const LAMP_CEILING = 5.2;

/** Pairs of values at which the parts of the beam start to fade in and are at full strength. */
const LAMP_EDGES = [
  [-0.05, 0.25],
  [0.74, 0.35],
  [Math.cos(LAMP_SPREAD), Math.cos(LAMP_SPREAD * 0.8)],
  [LAMP_REACH, LAMP_REACH * 0.6],
];
const vec4 = (v: number[]) => `vec4(${v.map((x) => x.toFixed(4)).join(', ')})`;

/**
 * `vec3 lampLight(vec3 ray, float facing)`: light at the end of a ray (m) from the lamps, before it is
 * spread by the angle of the surface; `facing` is the cosine of that angle.
 */
export const LAMP_GLSL = /* glsl */ `
uniform vec3 uLamp;
uniform vec3 uLampBeam;
uniform float uLampPower;
vec3 lampLight(vec3 ray, float facing) {
  float d2 = dot(ray, ray) + 0.01;
  float d = sqrt(d2);
  ray /= d;
  // Sines of the angles off the beam: to the side and below it.
  vec2 ahead = normalize(uLampBeam.xz);
  vec2 heading = normalize(ray.xz);
  float swing = dot(heading, vec2(ahead.y, -ahead.x));
  float dip = uLampBeam.y - ray.y;
  // Two overlapping lamps with a soft upper cut-off, plus a wide spill near the bumper.
  vec4 bell = vec4(swing - 0.13, swing + 0.13, dip, swing) * vec4(5.0, 5.0, 6.25, 2.0);
  bell = exp(-bell * bell);
  // Where the spill starts and the bumper hides it, the sides of the beam, and its reach.
  vec4 fade = clamp((vec4(dip, dip, dot(heading, ahead), d) - ${vec4(LAMP_EDGES.map(([from]) => from))}) * ${vec4(LAMP_EDGES.map(([from, to]) => 1 / (to - from)))}, 0.0, 1.0);
  fade *= fade * (3.0 - 2.0 * fade);
  float beam = ((bell.x + bell.y) * bell.z + 0.22 * bell.w * fade.x * fade.y) * fade.z * fade.w;
  float light = uLampPower * beam / d2;
  return vec3(1.0, 0.95, 0.86) * light / (1.0 + light * facing / ${LAMP_CEILING.toFixed(1)});
}`;

/**
 * Adds the headlights to a lit material, after `lights_fragment_end` and anything that dims sunlight.
 * @param point name of the fragment's world position
 */
export const lampLighting = (point: string) => /* glsl */ `
if (uLampPower > 0.0) {
  vec3 lampRay = ${point} - uLamp;
  IncidentLight lamp;
  lamp.visible = true;
  lamp.direction = normalize((viewMatrix * vec4(-lampRay, 0.0)).xyz);
  lamp.color = lampLight(lampRay, saturate(dot(geometryNormal, lamp.direction)));
  RE_Direct(lamp, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
}`;

/** Look of a projected asset. Shared by the hologram and by the hardware that is built up inside it. */
export interface HologramUniforms {
  uHoloColor: { value: THREE.Color };
  uHoloTime: { value: number };
  uHoloOpacity: { value: number };
  uHoloGain: { value: number };
}

export const hologramUniforms = (color: THREE.ColorRepresentation): HologramUniforms => ({
  uHoloColor: { value: new THREE.Color(color) },
  uHoloTime: { value: 0 },
  uHoloOpacity: { value: 0.75 },
  uHoloGain: { value: 1 },
});

/**
 * `vec4 hologram(vec3 n, float up, vec3 eye, float range, float y)`: a translucent projection. Faces are
 * barely there, creases and silhouettes are drawn, scan lines climb. `n` is the normal and `eye` the
 * direction to the camera, in any one frame; `up` is the upward part of the normal, `range` the distance
 * to the camera and `y` the height, both in the world.
 */
export const HOLOGRAM_GLSL = /* glsl */ `
uniform vec3 uHoloColor;
uniform float uHoloTime;
uniform float uHoloOpacity;
uniform float uHoloGain;
vec4 hologram(vec3 n, float up, vec3 eye, float range, float y) {
  float rim = pow(1.0 - clamp(abs(dot(n, eye)), 0.0, 1.0), 2.2);
  float far = smoothstep(120.0, 1500.0, range);
  // Small on screen every pixel is a crease, so distance hands over to an even glow.
  float crease = smoothstep(0.12, 0.7, length(fwidth(n))) * (1.0 - far);
  float row = y * 5.0 - uHoloTime * 0.6;
  float fine = 1.0 - smoothstep(0.2, 0.6, fwidth(row));
  float scan = 1.0 - 0.35 * fine * smoothstep(0.35, 0.65, abs(fract(row) - 0.5) * 2.0);
  float sweep = smoothstep(0.95, 1.0, fract(y * 0.04 - uHoloTime * 0.16));
  float form = 0.1 + 0.16 * (0.5 + 0.5 * up);
  float light = (form + rim * 0.6 + crease * 0.55) * scan + sweep * 0.3 + far * 0.9;
  return vec4(uHoloColor * light * uHoloGain * 1.5, clamp(0.42 + rim * 0.35 + crease * 0.3 + far * 0.4, 0.0, 0.95) * uHoloOpacity);
}`;

const HOLO_VERT = /* glsl */ `
varying vec3 vN;
varying vec3 vWPos;
#include <skinning_pars_vertex>
void main() {
  #include <beginnormal_vertex>
  #include <begin_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <skinning_vertex>
  vec4 lp = vec4(transformed, 1.0);
  vec3 ln = objectNormal;
  #ifdef USE_INSTANCING
    lp = instanceMatrix * lp;
    ln = mat3(instanceMatrix) * ln;
  #endif
  vec4 wp = modelMatrix * lp;
  vWPos = wp.xyz;
  vN = normalize(mat3(modelMatrix) * ln);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const HOLO_FRAG = /* glsl */ `
varying vec3 vN;
varying vec3 vWPos;
${HOLOGRAM_GLSL}
void main() {
  vec3 n = normalize(vN);
  vec3 toEye = cameraPosition - vWPos;
  float range = length(toEye);
  gl_FragColor = hologram(n, n.y, toEye / range, range, vWPos.y);
}`;

/** @param uniforms used as they are, so whoever keeps them can animate the hologram */
export function hologramMaterial(uniforms: HologramUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: HOLO_VERT,
    fragmentShader: HOLO_FRAG,
    uniforms: { ...uniforms },
    transparent: true,
    side: THREE.DoubleSide,
  });
}

/** Thin strut between two points, used for legs, trusses and cables. */
export function strut(a: THREE.Vector3, b: THREE.Vector3, radius: number, material: THREE.Material, sides = 6) {
  const len = a.distanceTo(b);
  const m = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, len, sides), material);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  return m;
}

export function box(w: number, h: number, d: number, material: THREE.Material) {
  return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
}

export function cyl(rt: number, rb: number, h: number, material: THREE.Material, seg = 24, open = false) {
  return new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg, 1, open), material);
}
