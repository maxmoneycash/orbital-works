import * as THREE from 'three';
import { PAD_Y } from './models/common';
import { makeNoise } from './noise';
import { VEIL_GLSL, VEIL_LAYER, VEIL_UNIFORMS } from './post';
import { dustRayTexture } from './models/tex-comms';
import type { LanderSpec } from './models/types';

/**
 * A powered landing in vacuum. The exhaust is a short bright core inside a wide, almost invisible fan.
 * The soil it drives out has no air to billow in: it leaves in flat, straight rays, and the moment the
 * engine stops the last of it races away and the view is clear.
 */

/** Seconds after touchdown until the last dust has gone. */
export const CLEARING = 3.2;

const TAU = Math.PI * 2;
/** Descent rate at contact (m/s) and the braking that leads to it (m/s²), for a lander of size 1. */
const CONTACT_SPEED = 0.7;
const BRAKING = 1.5;
/** Speed (m/s) of the dust that is seen, and its reach (m), for a lander of size 1. */
const DUST_SPEED = 30;
const DUST_REACH = 62;

/** Height above the pad `left` seconds before touchdown. */
export function altitudeAt(left: number, size: number): number {
  return left <= 0 ? 0 : (CONTACT_SPEED * left + 0.5 * BRAKING * left * left) * size;
}

export interface LandingSite {
  /** Ground height in the frame of the asset. */
  groundLocal(x: number, z: number): number;
  lowPower: boolean;
}

// ---------------------------------------------------------------------------
// Exhaust

const PLUME_VERT = /* glsl */ `
attribute vec3 aExit;
attribute vec3 aAxis;
attribute float aRadius;
uniform float uGround;
varying vec2 vAt;
varying float vHeight;
varying float vRadius;
varying float vDepth;
void main() {
  // position.x: across, -1 to 1; position.y: along the exhaust, 0 to 1.
  float along = position.y * position.y * ${(46).toFixed(1)};
  float across = position.x * (2.2 + along * 0.85);
  vec3 exit = (modelMatrix * vec4(aExit, 1.0)).xyz;
  vec3 axis = normalize(mat3(modelMatrix) * aAxis);
  vec3 side = normalize(cross(axis, cameraPosition - exit));
  vec3 wp = exit + (axis * along + side * across) * aRadius;
  vAt = vec2(across, along);
  vHeight = wp.y - uGround;
  vRadius = aRadius;
  vec4 seen = viewMatrix * vec4(wp, 1.0);
  vDepth = -seen.z;
  gl_Position = projectionMatrix * seen;
}`;

const PLUME_FRAG = /* glsl */ `
uniform vec3 uTint;
uniform float uPower;
uniform float uFlow;
varying vec2 vAt;
varying float vHeight;
varying float vRadius;
varying float vDepth;
${VEIL_GLSL}
void main() {
  float s = vAt.y;
  float fan = 1.0 + 0.36 * s;
  float throat = 0.5 + 0.13 * s;
  float core = exp(-pow(vAt.x / throat, 2.0)) * exp(-s / 2.6) / (1.0 + 0.25 * s);
  float veil = exp(-1.7 * pow(vAt.x / fan, 2.0)) * pow(fan, -1.5);
  float flutter = 0.92 + 0.08 * sin(s * 2.3 - uFlow * 61.0) * sin(s * 0.7 - uFlow * 37.0);
  vec3 light = mix(uTint, vec3(1.0), 0.6) * core * 7.0 + uTint * veil * 0.5;
  // The far end thins out to nothing, and near the ground the gas turns outward.
  float fade = smoothstep(46.0, 26.0, s) * smoothstep(0.0, 1.6 * vRadius, vHeight);
  gl_FragColor = vec4(light * fade * flutter * uPower * veilFade(vDepth), 1.0);
}`;

function exhaust({ nozzles, tint }: LanderSpec) {
  const rows = 14;
  const quad = new THREE.PlaneGeometry(2, 1, 1, rows).translate(0, 0.5, 0);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex(quad.index);
  geometry.setAttribute('position', quad.getAttribute('position'));
  const list = (pick: (n: LanderSpec['nozzles'][number]) => number[], size: number) =>
    new THREE.InstancedBufferAttribute(new Float32Array(nozzles.flatMap(pick)), size);
  geometry.setAttribute('aExit', list((n) => n.at.toArray(), 3));
  geometry.setAttribute('aAxis', list((n) => (n.axis ?? new THREE.Vector3(0, -1, 0)).toArray(), 3));
  geometry.setAttribute('aRadius', list((n) => [n.radius], 1));
  geometry.instanceCount = nozzles.length;
  const uniforms = {
    uTint: { value: new THREE.Color(tint) },
    uPower: { value: 0 },
    uFlow: { value: 0 },
    uGround: { value: 0 },
  };
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      vertexShader: PLUME_VERT,
      fragmentShader: PLUME_FRAG,
      uniforms: { ...uniforms, ...VEIL_UNIFORMS },
      transparent: true,
      depthWrite: false,
      // Adds light. On the veil it gives back what the dust before it takes from the exhaust in the scene.
      blending: THREE.CustomBlending,
      blendSrc: THREE.DstAlphaFactor,
      blendDst: THREE.OneFactor,
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: THREE.OneFactor,
      side: THREE.DoubleSide,
    }),
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  mesh.layers.enable(VEIL_LAYER);
  return { mesh, uniforms };
}

// ---------------------------------------------------------------------------
// Ground

/** How steeply (rise per metre) each sheet of dust leaves the pad, and its share of the dust. */
const SHEETS: [rise: number, density: number][] = [
  [0.002, 0.8],
  [0.011, 0.75],
  [0.022, 0.66],
  [0.036, 0.56],
  [0.053, 0.22],
  [0.075, 0.09],
];

/**
 * Discs around the pad, one per sheet, sharing one set of ground samples. Each leaves the centre in
 * straight lines, whatever the ground does below, and slides along the ground where that is higher.
 * uv = (share of a turn, metres from the centre); the colour's alpha is the density of the sheet.
 */
function groundRings(site: LandingSite, sheets: typeof SHEETS, from: number, reach: number): THREE.BufferGeometry {
  const around = site.lowPower ? 40 : 72;
  const rows = site.lowPower ? 10 : 16;
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const color: number[] = [];
  const index: number[] = [];
  const radius = (j: number) => from + (reach - from) * (j / rows) ** 1.7;
  const ground: number[][] = Array.from({ length: rows + 1 }, (_, j) =>
    Array.from({ length: around }, (_, i) => {
      const a = (i / around) * TAU;
      return site.groundLocal(Math.sin(a) * radius(j), Math.cos(a) * radius(j));
    }),
  );
  // Bundles of rays leave at slightly different angles, so a sheet has no even edge.
  const bundle = makeNoise(1969);
  for (const [k, [rise, density]] of sheets.entries()) {
    const base = pos.length / 3;
    for (let j = 0; j <= rows; j++) {
      const r = radius(j);
      for (let i = 0; i <= around; i++) {
        const a = (i / around) * TAU;
        const climb = rise * (1 + 0.55 * bundle(Math.sin(a) * 2.6 + k * 7, Math.cos(a) * 2.6));
        pos.push(Math.sin(a) * r, 0.04 + Math.max(PAD_Y, ground[j][i % around], PAD_Y + r * climb), Math.cos(a) * r);
        nor.push(-Math.sin(a) * climb, 1, -Math.cos(a) * climb);
        uv.push(i / around, r);
        color.push(1, 1, 1, density);
      }
    }
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < around; i++) {
        const a = base + j * (around + 1) + i;
        const b = a + around + 1;
        index.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(color, 4));
  geo.setIndex(index);
  return geo;
}

const DUST_GLSL = /* glsl */ `
uniform sampler2D uRays;
uniform vec3 uBlastTint;
/** Radius of the blast, how far the first and the last of the dust have come, and how much there is. */
uniform vec4 uBlast;
uniform float uFlow;
/** Engine light on the dust: strength and height of the flame. */
uniform vec2 uFlame;
float dustColumn(vec2 at, float rank) {
  float r = at.y;
  float u = at.x + rank * 0.37;
  float drift = uFlow * ${(DUST_SPEED / 46).toFixed(3)};
  float fine = texture2D(uRays, vec2(u * 2.0, r / 46.0 - drift)).a;
  float wide = texture2D(uRays, vec2(u + 0.21, r / 90.0 - drift * 0.8)).a;
  float rays = 0.08 + 2.6 * fine * wide * (0.6 + wide);
  float wave = 0.72 + 0.28 * wide;
  float window = (1.0 - smoothstep(uBlast.y * 0.55, uBlast.y, r / wave)) * smoothstep(uBlast.z * 0.4, uBlast.z + 0.01, r * wave);
  float start = smoothstep(uBlast.x * 0.45, uBlast.x * 1.8, r);
  float reach = 1.0 - smoothstep(0.55, 1.0, r / ${DUST_REACH.toFixed(1)} / uBlast.x * ${(1.6).toFixed(1)});
  return rays * window * start * reach * pow(uBlast.x / max(r, uBlast.x), 0.7) * uBlast.w;
}`;

/**
 * Sheets of regolith leaving in straight lines. A lit material, so the lander's shadow and the
 * terrain's fall across the dust; the optical depth grows as a sheet is seen edge-on.
 */
function dustSheets(site: LandingSite, size: number, tint: THREE.Color, sunlit: (m: THREE.Material) => void) {
  const map = dustRayTexture().clone();
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.needsUpdate = true;
  const uniforms = {
    uRays: { value: map },
    uBlastTint: { value: tint },
    uBlast: { value: new THREE.Vector4(1.6 * size, 0, 0, 0) },
    uFlow: { value: 0 },
    uFlame: { value: new THREE.Vector2() },
  };
  const material = new THREE.MeshLambertMaterial({
    color: 0x8d877c,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    forceSinglePass: true,
  });
  material.defines = { ...material.defines, USE_UV: '' };
  sunlit(material);
  const lit = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    lit.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms, VEIL_UNIFORMS);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSheet;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSheet = mat3(modelMatrix) * normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vSheet;\n${VEIL_GLSL}\n${DUST_GLSL}`)
      .replace(
        '#include <color_fragment>',
        `vec3 dustEye = cameraPosition - assetP;
float dustRange = length(dustEye);
float dustFacing = abs(dot(normalize(vSheet), dustEye / dustRange));
float dustDepth = dustColumn(vUv, vColor.a) * vColor.a / (dustFacing + 0.12);
// Really a layer, not a surface: its rim is as soft as its face.
diffuseColor.a = (1.0 - exp(-dustDepth)) * smoothstep(0.0, 0.05, dustFacing) * smoothstep(1.0, 9.0, dustRange) * veilFade(vViewPosition.z);
if (diffuseColor.a < 0.004) discard;`,
      )
      // Grains scatter light from any side, so a sheet has no facing; looking up-sun they glow.
      .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize((viewMatrix * vec4(uSunDirW, 0.0)).xyz);\nvec3 nonPerturbedNormal = normal;')
      .replace(
        '#include <opaque_fragment>',
        `float dustGlare = pow(max(dot(-dustEye / dustRange, uSunDirW), 0.0), 8.0);
outgoingLight *= 0.34 + 1.6 * dustGlare;
outgoingLight += uBlastTint * uFlame.x / (1.0 + vUv.y * vUv.y / (uFlame.y * uFlame.y + 0.5));
#include <opaque_fragment>`,
      )
      .replace('uniform float uAssetDim;', 'uniform float uAssetDim;\nuniform vec3 uSunDirW;');
  };
  const mesh = new THREE.Mesh(groundRings(site, SHEETS, 0.3, DUST_REACH * size), material);
  mesh.receiveShadow = true;
  mesh.renderOrder = 3;
  mesh.frustumCulled = false;
  mesh.layers.set(VEIL_LAYER);
  return { mesh, uniforms };
}

const WASH_VERT = /* glsl */ `
varying float vR;
void main() {
  vR = uv.y;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const WASH_FRAG = /* glsl */ `
uniform vec3 uTint;
uniform float uPower;
uniform float uHeight;
varying float vR;
void main() {
  // Light of a small flame at that height on flat ground.
  float d2 = uHeight * uHeight + vR * vR;
  gl_FragColor = vec4(uTint * uPower * uHeight / (d2 * sqrt(d2)), 1.0);
}`;

/** The engine lights the soil below it: brightens what is already drawn there. */
function engineLight(site: LandingSite, size: number, tint: THREE.Color) {
  const uniforms = { uTint: { value: tint }, uPower: { value: 0 }, uHeight: { value: 1 } };
  const mesh = new THREE.Mesh(
    groundRings(site, [[0, 1]], 0, 26 * size),
    new THREE.ShaderMaterial({
      vertexShader: WASH_VERT,
      fragmentShader: WASH_FRAG,
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.DstColorFactor,
      blendDst: THREE.OneFactor,
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: THREE.OneFactor,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    }),
  );
  mesh.renderOrder = 1;
  return { mesh, uniforms };
}

// ---------------------------------------------------------------------------

/** Flies one lander down onto its pad. Everything follows from a single number, the time to touchdown. */
export class Touchdown {
  /** The effects around the lander; add it to the frame of the asset. */
  readonly object = new THREE.Group();
  private readonly rest: number;
  private readonly plume: ReturnType<typeof exhaust>;
  private readonly dust: ReturnType<typeof dustSheets>;
  private readonly wash: ReturnType<typeof engineLight>;
  /** Height of the lowest nozzle above the pad once landed. */
  private readonly nozzleY: number;
  /** Height of the lander above its place on the pad right now. */
  altitude = 0;

  /** @param sunlit prepares a material for sunlight and terrain shadow at this site */
  constructor(
    private readonly spec: LanderSpec,
    site: LandingSite,
    sunlit: (m: THREE.Material) => void,
  ) {
    this.rest = spec.body.position.y;
    this.nozzleY = Math.min(...spec.nozzles.map((n) => n.at.y));
    const tint = new THREE.Color(spec.tint);
    this.plume = exhaust(spec);
    this.dust = dustSheets(site, spec.size, tint, sunlit);
    this.wash = engineLight(site, spec.size, tint);
    this.object.add(this.dust.mesh, this.wash.mesh);
    this.object.traverse((o) => (o.userData.noPick = true));
    // Nothing hides the effects before the first `pose`: they are drawn once without any power, so that the
    // first landing finds their buffers on the GPU.
    spec.body.add(this.plume.mesh);
  }

  get isDusty(): boolean {
    return this.object.visible && this.dust.mesh.visible;
  }

  /**
   * @param s seconds since touchdown; negative while still descending
   * @param quiet leaves out the exhaust and all it does to the ground
   */
  pose(s: number, quiet = false) {
    const { spec, plume, dust, wash } = this;
    const { size } = spec;
    const altitude = (this.altitude = altitudeAt(-s, size));
    // The legs give a little on contact.
    const sink = s > 0 ? 0.05 * s * 9 * Math.exp(1 - s * 9) : 0;
    spec.body.position.y = this.rest + altitude - sink;

    const power = 1 - THREE.MathUtils.smoothstep(s, -0.03, 0.09);
    const flutter = 0.94 + 0.06 * Math.sin(s * 71) * Math.sin(s * 29);
    this.object.visible = s < CLEARING && !quiet;
    plume.mesh.visible = power > 0 && !quiet;
    plume.uniforms.uPower.value = power * flutter;
    plume.uniforms.uFlow.value = s;
    plume.uniforms.uGround.value = this.object.parent ? this.object.parent.position.y + PAD_Y : 0;

    const flame = altitude + this.nozzleY;
    wash.uniforms.uPower.value = power * flutter * 26 * size * size;
    wash.uniforms.uHeight.value = flame + 0.4;

    // The jet starts to scour the ground from a height of about twenty blast radii.
    const starts = -3.6;
    const strength = Math.exp(-((altitude / (13 * size)) ** 2));
    dust.uniforms.uBlast.value.set(
      1.6 * size,
      Math.max(0, s - starts) * DUST_SPEED * size,
      Math.max(0, s) * DUST_SPEED * size * 1.25,
      strength * 1.15,
    );
    dust.uniforms.uFlow.value = s + 20;
    // Engines high on the hull are too far away to colour the dust.
    const reach = 1 / (1 + (this.nozzleY / (3 * size)) ** 2);
    dust.uniforms.uFlame.value.set(power * 0.5 * reach * Math.exp(-altitude / (6 * size)), flame);
    dust.mesh.visible = s > starts;
  }

  // ---- flown by hand (src/land) ----
  private scoured = 0;
  private cleared = 0;
  private strength = 0;

  /**
   * Puts the lander where whoever flies it has got to.
   * @param at from its place on the pad, in the frame of the asset
   * @param turn how it leans
   * @param power what its engines give, 0 to 1
   * @param t seconds, for the flicker
   * @param ground height of the ground under it, in the same frame
   * @param blast more dust than its engines would raise: it has come down hard
   */
  fly(at: THREE.Vector3, turn: THREE.Quaternion, power: number, t: number, dt: number, ground = 0, blast = 0) {
    const { spec, plume, dust, wash } = this;
    const { size } = spec;
    spec.body.position.set(at.x, this.rest + at.y, at.z);
    spec.body.quaternion.copy(turn);
    this.altitude = at.y;
    const above = Math.max(0, at.y - ground);
    const flutter = 0.94 + 0.06 * Math.sin(t * 71) * Math.sin(t * 29);
    this.object.visible = true;
    this.object.position.set(at.x, ground, at.z);
    plume.mesh.visible = power > 0.01;
    plume.uniforms.uPower.value = power * flutter;
    plume.uniforms.uFlow.value = t;
    plume.uniforms.uGround.value = this.object.parent ? this.object.parent.position.y + ground + PAD_Y : 0;
    const flame = above + this.nozzleY;
    wash.uniforms.uPower.value = power * flutter * 26 * size * size;
    wash.uniforms.uHeight.value = flame + 0.4;
    // Burnt in pulses the dust comes and goes; it only races away for good once the engines have been out for a while.
    const wanted = Math.max(blast, Math.min(1, power * 1.8) * Math.exp(-((above / (15 * size)) ** 2)) * 2.6);
    this.strength += (wanted - this.strength) * (1 - Math.exp(-dt / (wanted > this.strength ? 0.12 : 0.9)));
    if (this.strength > 0.02) this.scoured += dt;
    else this.scoured = 0;
    this.cleared = power > 0.02 || blast > 0 ? 0 : this.cleared + dt;
    const tail = above < 1 ? this.cleared * DUST_SPEED * size * 1.25 : 0;
    dust.uniforms.uBlast.value.set(1.6 * size, this.scoured * DUST_SPEED * size, tail, above < 1 ? Math.max(wanted, 2.4 * Math.exp(-this.cleared * 0.8)) : this.strength);
    dust.uniforms.uFlow.value = t + 20;
    const reach = 1 / (1 + (this.nozzleY / (3 * size)) ** 2);
    dust.uniforms.uFlame.value.set(power * 0.5 * reach * Math.exp(-above / (6 * size)), flame);
    dust.mesh.visible = this.scoured > 0 && !(above < 1 && this.cleared > CLEARING);
  }

  /** Back on its pad, as `pose` expects it. */
  settle() {
    this.spec.body.position.set(0, this.rest, 0);
    this.spec.body.quaternion.identity();
    this.spec.body.visible = true;
    this.object.position.set(0, 0, 0);
    this.scoured = this.cleared = this.strength = 0;
    this.pose(CLEARING);
  }

  get body() {
    return this.spec.body;
  }
}
