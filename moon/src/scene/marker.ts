import * as THREE from 'three';
import type { Terrain } from './terrain';

const SEGMENTS = 96;
const RINGS = 14;
/** How far the arrival wave travels, as a multiple of the ring radius. */
const REACH = 2.4;
const WAVE_SECONDS = 1.7;
/** Strength of the wave and length of its tail in ring radii: seen from afar, and beside the hardware. */
const CREST = { far: [0.6, 0.35], near: [0.16, 0.12] };
/** Up close the ring announces itself for this long, then steps back to leave the hardware alone. */
const ANNOUNCE_SECONDS = 2.2;
const SETTLED = 0.22;

const VERT = /* glsl */ `
attribute vec2 aPolar;
varying vec2 vPolar;
varying float vDist;
void main() {
  vPolar = aPolar;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vDist = -mv.z;
  gl_Position = projectionMatrix * mv;
  // Win against the ground it is draped over, at any distance.
  gl_Position.z -= 0.00004 * gl_Position.w;
}`;

const FRAG = /* glsl */ `
uniform float uRadius;
uniform float uShow;
uniform float uWave;
uniform vec2 uCrest;
uniform float uTime;
uniform float uGain;
varying vec2 vPolar;
varying float vDist;
float line(float r, float at, float width) {
  float px = fwidth(r);
  float w = max(width, px * 0.9);
  return smoothstep(w + px, w - px * 0.5, abs(r - at)) * min(1.0, width / w + 0.35);
}
void main() {
  float r = vPolar.x;
  float turn = vPolar.y;
  float width = clamp(vDist * 0.0011, 0.03, 6.0);
  // Four long arcs with a finer, slowly turning graduated ring just outside them.
  float arcs = smoothstep(0.012, 0.02, abs(fract(turn * 4.0) - 0.5) - 0.02);
  float ticks = step(0.55, fract((turn + uTime * 0.006) * 72.0));
  float a = line(r, uRadius, width) * arcs + line(r, uRadius * 1.07, width * 0.7) * ticks * 0.5;
  a += smoothstep(uRadius * 0.8, uRadius, r) * step(r, uRadius) * 0.04;
  a *= uShow;
  if (uWave < 1.0) {
    float front = uRadius * mix(0.3, ${REACH.toFixed(1)}, 1.0 - (1.0 - uWave) * (1.0 - uWave));
    float tail = clamp((r - front) / (uRadius * uCrest.y) + 1.0, 0.0, 1.0) * step(r, front);
    a += (1.0 - uWave) * tail * tail * uCrest.x;
  }
  gl_FragColor = vec4(vec3(0.31, 0.82, 1.0) * a * uGain, 1.0);
}`;

/** Selection ring and arrival wave, draped over the ground around a site. */
export class SiteMarker {
  readonly mesh: THREE.Mesh;
  private readonly material: THREE.ShaderMaterial;
  private wave = 1;
  private shown = 0;
  private held = 0;

  constructor(terrain: Terrain, x: number, z: number, radius: number) {
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uRadius: { value: radius },
        uShow: { value: 0 },
        uWave: { value: 1 },
        uCrest: { value: new THREE.Vector2() },
        uTime: { value: 0 },
        uGain: { value: 1 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const verts = (RINGS + 1) * (SEGMENTS + 1);
    const pos = new Float32Array(verts * 3);
    const polar = new Float32Array(verts * 2);
    const index: number[] = [];
    for (let j = 0; j <= RINGS; j++) {
      const r = radius * (0.3 + (REACH - 0.3) * (j / RINGS));
      for (let i = 0; i <= SEGMENTS; i++) {
        const k = j * (SEGMENTS + 1) + i;
        const a = (i / SEGMENTS) * Math.PI * 2;
        const wx = x + Math.cos(a) * r;
        const wz = z + Math.sin(a) * r;
        pos.set([wx, terrain.heightAt(wx, wz, 1.5) + 0.18, wz], k * 3);
        polar.set([r, i / SEGMENTS], k * 2);
        if (j < RINGS && i < SEGMENTS) index.push(k, k + 1, k + SEGMENTS + 1, k + 1, k + SEGMENTS + 2, k + SEGMENTS + 1);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aPolar', new THREE.BufferAttribute(polar, 2));
    geo.setIndex(index);
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.renderOrder = 4;
    this.mesh.visible = false;
  }

  /** Sends one wave outward: something has just arrived here. */
  flash() {
    this.wave = 0;
  }

  /** @param near whether the camera is close enough for the site to fill the view */
  update(t: number, dt: number, target: number, near: boolean, gain: number) {
    this.held = target > 0 ? this.held + dt : 0;
    const settled = near && this.held > ANNOUNCE_SECONDS;
    const level = settled ? target * SETTLED : target;
    this.shown += (level - this.shown) * Math.min(1, dt * (settled ? 1.6 : 9));
    if (this.shown < 0.005 && target === 0) this.shown = 0;
    this.wave = Math.min(1, this.wave + dt / WAVE_SECONDS);
    this.mesh.visible = this.shown > 0 || this.wave < 1;
    if (!this.mesh.visible) return;
    const u = this.material.uniforms;
    u.uShow.value = this.shown;
    u.uWave.value = this.wave;
    u.uCrest.value.fromArray(near ? CREST.near : CREST.far);
    u.uTime.value = t;
    u.uGain.value = gain;
  }
}
