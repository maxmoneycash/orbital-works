/**
 * A star's leftover light as a landscape. Roman's coronagraph cancelled it a
 * little better with every try; each square of its movie stands here as high
 * as it was bright, in the movie's own colours, and sinks as the movie runs.
 * Seen from straight above, where the picture was taken, it is the movie.
 */
import * as THREE from 'three';

const VERT = /* glsl */ `precision highp float; precision highp sampler2D;
  in vec3 position; in vec3 normal; in vec2 cell; uniform mat4 viewMatrix, projectionMatrix; uniform sampler2D tCells; uniform float uN, uT, uAt, uOpen, uEye; out float vV, vUp, vFar, vTop; out vec3 vN;
  float light(float t) { return texelFetch(tCells, ivec2(int(cell.x), int(cell.y) + int(t) * int(uN)), 0).r; }
  void main() {
    float a = floor(uAt), v = mix(light(a), light(min(a + 1., uT - 1.)), uAt - a), h = .92 * pow(v, 1.5) * uOpen + .004;
    float z = position.z * h, s = (uEye - z) / uEye, pitch = 2. / uN;
    vec2 p = ((cell + .5) * pitch - 1.) * vec2(1., -1.) + position.xy * pitch * mix(1.02, .46, uOpen);
    vec4 e = viewMatrix * vec4(p * s, z, 1.); gl_Position = projectionMatrix * e; vV = v; vUp = position.z; vTop = normal.z; vFar = -e.z; vN = normal;
  }`;
const FRAG = /* glsl */ `precision highp float; in float vV, vUp, vFar, vTop; in vec3 vN; out vec4 o; uniform float uFade, uOpen;
  vec3 scale(float v) { vec3 a = vec3(.105, .105, .225), b = vec3(.115, .235, .47), c = vec3(.21, .55, .64), d = vec3(.78, .96, .91); return v < .33 ? mix(a, b, v / .33) : v < .66 ? mix(b, c, (v - .33) / .33) : mix(c, d, (v - .66) / .34); }
  void main() {
    // A wall takes the colours of every brightness up to its own, as the scale runs; its top is the picture's.
    vec3 c = vTop > .5 ? scale(vV) : scale(vV * mix(.10, .92, vUp * vUp)) * (.62 + .38 * abs(vN.x)); if (vTop > .5) c *= mix(1., 1.18, uOpen);
    float fog = exp(-vFar * vFar * .42 * uOpen); o = vec4(mix(vec3(.030, .034, .075), c, fog) * uFade, 1.);
  }`;

export interface GlareCells { n: number; t: number; cells: Uint8Array<ArrayBuffer> }
export class Glare {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.RawShaderMaterial>;
  private tex: THREE.DataTexture; private want = 0;
  constructor(private g: GlareCells, uniforms: Record<string, THREE.IUniform>) {
    const box = new THREE.BoxGeometry(1, 1, 1); box.translate(0, 0, 0.5); const geo = new THREE.InstancedBufferGeometry(); geo.index = box.index; geo.setAttribute('position', box.getAttribute('position')); geo.setAttribute('normal', box.getAttribute('normal'));
    const cell = new Float32Array(g.n * g.n * 2); for (let y = 0, i = 0; y < g.n; y++) for (let x = 0; x < g.n; x++) { cell[i++] = x; cell[i++] = y; }
    geo.setAttribute('cell', new THREE.InstancedBufferAttribute(cell, 2)); geo.instanceCount = g.n * g.n;
    this.tex = new THREE.DataTexture(g.cells, g.n, g.n * g.t, THREE.RedFormat); this.tex.unpackAlignment = 1; this.tex.needsUpdate = true;
    this.mesh = new THREE.Mesh(geo, new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: FRAG, uniforms: { tCells: { value: this.tex }, uN: { value: g.n }, uT: { value: g.t }, uAt: { value: 0 }, uFade: { value: 0 }, uOpen: uniforms.uOpen, uEye: uniforms.uEye } }));
    this.mesh.frustumCulled = false;
  }
  /** done: how much of the movie has been earned, 0 to 1. It runs on to there, or back. */
  update(dt: number, done: number, fade: number) { const u = this.mesh.material.uniforms, end = this.g.t - 1.001; this.want = done * end; u.uAt.value += Math.max(-dt * 5, Math.min(this.want - u.uAt.value, dt * 1.1)); u.uFade.value = fade; }
  /** How high the light stands at a point of the picture, now. */
  heightAt(x: number, y: number) { const { n, t, cells } = this.g, i = Math.floor((x + 1) / 2 * n), j = Math.floor((1 - y) / 2 * n); if (i < 0 || j < 0 || i >= n || j >= n) return 0; const at = this.mesh.material.uniforms.uAt.value, a = Math.floor(at), f = at - a, v = (k: number) => cells[Math.min(t - 1, k) * n * n + j * n + i] / 255; return 0.92 * Math.pow(v(a) * (1 - f) + v(a + 1) * f, 1.5); }
  dispose() { this.mesh.geometry.dispose(); this.mesh.material.dispose(); this.tex.dispose(); }
}
