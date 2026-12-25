import * as THREE from 'three';
import type { Terrain } from '../scene/terrain';
import { markRing } from './dust';
import { decalUniforms, GROUND_DECAL_GLSL } from './groundDecal';
import type { RoverPhysics, WheelState } from './physics';

/** Length of one printed piece, and the width of the ribbon including the pushed-up edges (m). */
const PIECE = 0.36;
const WIDTH = 0.46;
/** Pieces kept, both ribbons together. */
const CAPACITY = { high: 5000, low: 1800 };

const VERTEX = /* glsl */ `
attribute vec4 aFrom;
attribute vec4 aTo;
attribute vec3 aPrint;
uniform float uHead;
uniform float uCount;
varying vec2 vUv;
varying vec2 vDir;
varying float vSun;
varying float vFade;
${GROUND_DECAL_GLSL}
void main() {
  vDir = normalize(mix(aFrom.zw, aTo.zw, position.y));
  vec2 side = vec2(vDir.y, -vDir.x);
  vec2 p = mix(aFrom.xy, aTo.xy, position.y) + side * position.x * ${WIDTH / 2};
  vUv = vec2(position.x, aPrint.y + position.y * ${PIECE});
  vSun = aPrint.z;
  // The oldest pieces fade out before the ring buffer reuses them.
  vFade = 1.0 - smoothstep(0.82, 0.99, (uHead - aPrint.x) / uCount);
  gl_Position = projectionMatrix * viewMatrix * vec4(onGround(p), 1.0);
}`;

/**
 * The print multiplies the ground under it: a pressed bed with chevrons from the grousers and two low
 * berms. With the Sun this low, relief of a few millimetres already decides between glare and shade.
 */
const FRAGMENT = /* glsl */ `
uniform vec2 uSunFlat;
varying vec2 vUv;
varying vec2 vDir;
varying float vSun;
varying float vFade;
void main() {
  float u = vUv.x;
  float edge = abs(u);
  float s = vUv.y * 7.2 + edge * 1.1;
  float crisp = 1.0 - smoothstep(0.22, 0.6, fwidth(s));
  float bed = 1.0 - smoothstep(0.62, 0.72, edge);
  float wall = smoothstep(0.58, 0.7, edge) * (1.0 - smoothstep(0.72, 0.84, edge));
  float berm = smoothstep(0.78, 0.88, edge) * (1.0 - smoothstep(0.9, 1.0, edge));
  float across = sign(u) * (wall * 0.2 - berm * 0.09);
  float along = sin(s * 6.2832) * 0.1 * bed * crisp;
  vec2 side = vec2(vDir.y, -vDir.x);
  float relief = dot(side * across + vDir * along, uSunFlat);
  float lit = clamp(1.0 - relief * 9.0, 0.22, 1.75);
  float shade = mix(1.0, lit, vSun) * mix(1.0, 0.8, bed);
  gl_FragColor = vec4(vec3(mix(1.0, shade, vFade * (1.0 - smoothstep(0.96, 1.0, edge)))), 1.0);
}`;

interface Ribbon {
  wheel: number;
  drawing: boolean;
  x: number;
  z: number;
  dx: number;
  dz: number;
  length: number;
}

/** Wheel tracks: two ribbons cut into short pieces that live in one ring buffer and one draw call. */
export class WheelTracks {
  readonly object: THREE.Mesh;
  private readonly from: THREE.InstancedBufferAttribute;
  private readonly to: THREE.InstancedBufferAttribute;
  private readonly print: THREE.InstancedBufferAttribute;
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private readonly material: THREE.ShaderMaterial;
  private readonly ribbons: Ribbon[];
  private serial = 0;

  /** @param wheels indices of the last wheels to pass, one per side */
  constructor(terrain: Terrain, sunDir: THREE.Vector3, wheels: readonly number[], lowPower: boolean) {
    const count = lowPower ? CAPACITY.low : CAPACITY.high;
    this.ribbons = wheels.map((wheel) => ({ wheel, drawing: false, x: 0, z: 0, dx: 0, dz: 1, length: 0 }));
    const attribute = (size: number) =>
      new THREE.InstancedBufferAttribute(new Float32Array(count * size), size).setUsage(THREE.DynamicDrawUsage);
    this.from = attribute(4);
    this.to = attribute(4);
    this.print = attribute(3);
    this.geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 1, 0, 0, 1, 0, 1, 1, 0], 3));
    this.geometry.setIndex([0, 1, 3, 1, 4, 3, 1, 2, 4, 2, 5, 4]);
    this.geometry.setAttribute('aFrom', this.from);
    this.geometry.setAttribute('aTo', this.to);
    this.geometry.setAttribute('aPrint', this.print);
    this.geometry.instanceCount = 0;
    this.material = new THREE.ShaderMaterial({
      defines: { ...terrain.defines },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: decalUniforms(terrain, {
        uHead: { value: 0 },
        uCount: { value: count },
        uSunFlat: { value: new THREE.Vector2(sunDir.x, sunDir.z).normalize() },
      }),
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.DstColorFactor,
      blendDst: THREE.ZeroFactor,
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: THREE.OneFactor,
    });
    this.object = new THREE.Mesh(this.geometry, this.material);
    this.object.frustumCulled = false;
    this.object.renderOrder = 1;
    this.object.name = 'drive-tracks';
  }

  /** @param sunlight share of the Sun visible at the rover, 0 to 1 */
  update(rover: RoverPhysics, sunlight: number) {
    for (const ribbon of this.ribbons) this.roll(ribbon, rover.wheels[ribbon.wheel], sunlight);
    this.material.uniforms.uHead.value = this.serial;
  }

  /** Ends the current ribbons, for example because the rover was moved. */
  lift() {
    for (const ribbon of this.ribbons) ribbon.drawing = false;
  }

  private roll(r: Ribbon, wheel: WheelState, sunlight: number) {
    if (!wheel.grounded) {
      r.drawing = false;
      return;
    }
    const { x, z } = wheel.contact;
    if (!r.drawing) {
      Object.assign(r, { drawing: true, x, z, dx: 0, dz: 0 });
      return;
    }
    const length = Math.hypot(x - r.x, z - r.z);
    if (length < PIECE) return;
    const dx = (x - r.x) / length;
    const dz = (z - r.z) / length;
    // Turning back on the spot would fold the ribbon; start a new one instead.
    const fresh = r.dx * dx + r.dz * dz < 0.2;
    const fromX = fresh ? dx : r.dx;
    const fromZ = fresh ? dz : r.dz;
    const i = this.serial % this.from.count;
    this.from.setXYZW(i, r.x, r.z, fromX, fromZ);
    this.to.setXYZW(i, x, z, dx, dz);
    this.print.setXYZ(i, this.serial, r.length, sunlight);
    for (const attribute of [this.from, this.to, this.print]) markRing(attribute, i, (i + 1) % attribute.count);
    this.serial++;
    this.geometry.instanceCount = Math.min(this.serial, this.from.count);
    r.length = (r.length + length) % 1000;
    r.x = x;
    r.z = z;
    r.dx = dx;
    r.dz = dz;
  }
}
