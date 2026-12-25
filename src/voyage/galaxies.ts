/**
 * Galaxies cut out of the picture, each where its distance puts it. A round
 * smooth one is a ball and always faces you. A disc is a disc: it leans the way
 * its outline says, so passing it you see it turn, and edge-on it is a line.
 */
import * as THREE from 'three';
import { letGo, type PlaceData } from './load';

const VERT = /* glsl */ `precision highp float;
  in vec3 position; in vec4 at; in vec4 slope; in vec3 cell; uniform mat4 viewMatrix, projectionMatrix; uniform float uEye, uAspect, uOpen; uniform vec3 uCam; uniform vec2 uAtlas; out vec2 vUv, vP; out float vK;
  void main() {
    float z = at.z * uOpen, s = (z + uEye) / uEye, h = at.w * 2. * uAspect * s;
    vec3 c = vec3((at.x * 2. - 1.) * uAspect * s, (1. - at.y * 2.) * s, -z), to = uCam - c; float d = length(to); to /= d;
    vec3 right, up;
    if (slope.z > .5) { right = vec3(1., 0., slope.x * uOpen); up = vec3(0., 1., -slope.y * uOpen); }
    else { right = normalize(cross(vec3(0., 1., 0.), to)); up = cross(to, right); }
    vec3 p = c + (right * position.x + up * position.y) * h;
    vP = position.xy; vUv = vec2(cell.x + (position.x * .5 + .5) * cell.z, cell.y + (.5 - position.y * .5) * cell.z) * uAtlas;
    vK = smoothstep(.35, 1.3, d / h); gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
    if (vK < .004) gl_Position = vec4(2., 2., 2., 1.);
  }`;
const FRAG = /* glsl */ `precision highp float; in vec2 vUv, vP; in float vK; out vec4 o; uniform sampler2D tAtlas; uniform float uGain;
  void main() { vec3 c = texture(tAtlas, vUv).rgb; o = vec4(c * uGain * vK, 0.); }`;

export class Galaxies {
  private scene = new THREE.Scene(); readonly mat: THREE.RawShaderMaterial; private geo = new THREE.InstancedBufferGeometry(); private tex: THREE.Texture;
  /** skip: where a close-up stands instead (u, v, and how far round, in half heights). */
  constructor(p: PlaceData, uniforms: Record<string, THREE.IUniform>, skip: { u: number; v: number; r: number }[] = []) {
    const g = p.galaxies!, n = g.n, at = new Float32Array(n * 4), slope = new Float32Array(n * 4), cell = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { const o = i * 10, d = g.rows; const gone = skip.some((s) => Math.hypot((d[o] - s.u) * 2 * p.aspect, (d[o + 1] - s.v) * 2) < s.r); at.set([d[o], d[o + 1], d[o + 2], gone ? 0 : d[o + 3]], i * 4); slope.set([d[o + 4], d[o + 5], d[o + 9], 0], i * 4); cell.set([d[o + 6], d[o + 7], d[o + 8]], i * 3); }
    this.geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3)); this.geo.setIndex([0, 1, 2, 0, 2, 3]);
    this.geo.setAttribute('at', new THREE.InstancedBufferAttribute(at, 4)); this.geo.setAttribute('slope', new THREE.InstancedBufferAttribute(slope, 4)); this.geo.setAttribute('cell', new THREE.InstancedBufferAttribute(cell, 3)); this.geo.instanceCount = n;
    this.tex = g.atlas;
    this.mat = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      uniforms: { uEye: uniforms.uEye, uOpen: uniforms.uOpen, uAspect: { value: p.aspect }, uCam: { value: new THREE.Vector3() }, uAtlas: { value: new THREE.Vector2(1, g.size[0] / g.size[1]) }, tAtlas: { value: this.tex }, uGain: { value: 1.25 } } });
    const m = new THREE.Mesh(this.geo, this.mat); m.frustumCulled = false; this.scene.add(m);
  }
  draw(r: THREE.WebGLRenderer, c: THREE.PerspectiveCamera, fade: number) { this.mat.uniforms.uCam.value.setFromMatrixPosition(c.matrixWorld); this.mat.uniforms.uGain.value = 1.25 * fade; r.render(this.scene, c); }
  dispose() { this.geo.dispose(); this.mat.dispose(); this.tex.dispose(); }
}

/** Roman's full-size close-up of a small thing, standing where the thing is. */
export interface Closeup { at: THREE.Vector3; /** Half the picture's side out there, half heights. */ half: number; image: ImageBitmap; /** What of it to show, in fractions of its half side: middle (x, y up), half width, half height, and the turn of that oval. */ oval: [number, number, number, number, number]; /** How a flat thing leans, as Galaxies has it; a round one faces whoever looks. */ slope?: [number, number]; gain: number }
const NEAR_V = /* glsl */ `precision highp float; in vec3 position; uniform mat4 viewMatrix, projectionMatrix; uniform vec3 uAt, uCam; uniform vec2 uSlope; uniform float uHalf, uFlat; out vec2 vP; out float vK;
  void main() { vec3 to = uCam - uAt; float d = length(to); to /= d; vec3 right = uFlat > .5 ? vec3(1., 0., uSlope.x) : normalize(cross(vec3(0., 1., 0.), to)), up = uFlat > .5 ? vec3(0., 1., -uSlope.y) : cross(to, right);
    vP = position.xy; vK = smoothstep(.10, .55, d / uHalf); gl_Position = projectionMatrix * viewMatrix * vec4(uAt + (right * position.x + up * position.y) * uHalf, 1.); }`;
const NEAR_F = /* glsl */ `precision highp float; in vec2 vP; in float vK; out vec4 o; uniform sampler2D t; uniform vec3 uSky; uniform vec4 uOval; uniform float uTurn, uGain;
  void main() { vec2 q = vP - uOval.xy; float a = cos(uTurn), b = sin(uTurn); q = vec2(q.x * a + q.y * b, -q.x * b + q.y * a) / uOval.zw; float w = smoothstep(1., .62, length(q)); if (w <= 0.) discard;
    vec3 c = max(texture(t, vec2(vP.x * .5 + .5, .5 - vP.y * .5)).rgb - uSky, 0.); o = vec4(c * uGain * w * vK, 0.); }`;
export class Closeups {
  private scene = new THREE.Scene(); private mats: THREE.RawShaderMaterial[] = []; private geo = new THREE.PlaneGeometry(2, 2);
  constructor(list: Closeup[]) {
    for (const c of list) {
      const t = new THREE.Texture(c.image as unknown as HTMLImageElement); t.flipY = false; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 4; t.needsUpdate = true;
      const m = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: NEAR_V, fragmentShader: NEAR_F, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
        uniforms: { t: { value: t }, uAt: { value: c.at }, uCam: { value: new THREE.Vector3() }, uHalf: { value: c.half }, uSlope: { value: new THREE.Vector2(...(c.slope ?? [0, 0])) }, uFlat: { value: c.slope ? 1 : 0 }, uSky: { value: Closeups.sky(c.image) }, uOval: { value: new THREE.Vector4(c.oval[0], c.oval[1], c.oval[2], c.oval[3]) }, uTurn: { value: c.oval[4] }, uGain: { value: 1 }, uBase: { value: c.gain } } });
      letGo(t); const q = new THREE.Mesh(this.geo, m); q.frustumCulled = false; this.mats.push(m); this.scene.add(q);
    }
  }
  /** The empty part of the picture: what most of its darker half is. */
  private static sky(b: ImageBitmap): THREE.Vector3 {
    const c = document.createElement('canvas'), n = 24; c.width = c.height = n; const g = c.getContext('2d', { willReadFrequently: true })!; g.drawImage(b, 0, 0, n, n); const d = g.getImageData(0, 0, n, n).data; c.width = c.height = 0;
    const at = [0, 1, 2].map((k) => { const v: number[] = []; for (let i = k; i < d.length; i += 4) v.push(d[i]); return v.sort((a, b) => a - b)[Math.floor(v.length * 0.36)] / 255 + 0.008; }); return new THREE.Vector3(at[0], at[1], at[2]);
  }
  draw(r: THREE.WebGLRenderer, c: THREE.PerspectiveCamera, fade: number) { for (const m of this.mats) { m.uniforms.uCam.value.setFromMatrixPosition(c.matrixWorld); m.uniforms.uGain.value = m.uniforms.uBase.value * fade; } r.render(this.scene, c); }
  dispose() { for (const m of this.mats) { (m.uniforms.t.value as THREE.Texture).dispose(); m.dispose(); } this.geo.dispose(); }
}
