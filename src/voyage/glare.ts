/**
 * A star's leftover light as a landscape. Roman's coronagraph cancelled it a
 * little better with every try; each square of its movie stands here as high
 * as it was bright, in the movie's own colours, and sinks as the movie runs.
 * Seen from straight above, where the picture was taken, it is the movie.
 */
import * as THREE from 'three';
import { ROUND, type Slot } from './endless';

/** The most copies of it in sight at once. */
const MOST = 14;

const VERT = /* glsl */ `precision highp float; precision highp sampler2D;
  in vec3 position; in vec3 normal; uniform vec4 uCells[${MOST}]; uniform float uSides[${MOST}]; uniform vec3 uFrom; uniform float uFree, uWide; uniform sampler2D tCells; uniform float uN, uT, uAt, uOpen, uEye; out float vV, vUp, vFar, vTop; out vec3 vN;
  uniform mat4 viewMatrix, projectionMatrix; uniform float uRound; vec2 cell;
  // As in endless.ts, for a sheet that lies this way or that.
  vec3 bent(vec3 o, float side, float t, vec2 q, float high) { vec3 p = vec3(o.xy + vec2(side, 1.) * t * q, o.z + side * high); float r = length(p.xy), psi = min(r / uRound, 2.3), lean = clamp(-o.z / .6, -1., 1.); return vec3(p.xy * (r > 1e-4 ? uRound * sin(psi) / r : 1.) * (1. - lean * side * high / uRound), p.z * cos(psi)); }
  float light(float t) { return texelFetch(tCells, ivec2(int(cell.x), int(cell.y) + int(t) * int(uN)), 0).r; }
  void main() {
    int n = int(uN), id = gl_InstanceID % (n * n), copy = gl_InstanceID / (n * n); cell = vec2(id % n, id / n);
    float a = floor(uAt), v = mix(light(a), light(min(a + 1., uT - 1.)), uAt - a), h = .92 * pow(v, 1.5) * uOpen + .004;
    float z = position.z * h, s = (uEye - z) / uEye, pitch = 2. / uN;
    vec2 p = ((cell + .5) * pitch - 1.) * vec2(1., -1.) + position.xy * pitch * mix(1.02, .46, uOpen);
    vec3 at = vec3(p * s, z) - uFrom; if (uFree > 0.) { vec4 C = uCells[copy]; vec3 laid = bent(C.xyz, uSides[copy], sign(C.w), p * uWide, z); at = abs(C.w) > 1.5 ? mix(at, laid, uFree) : laid; if (abs(C.w) < 1.5) v *= uFree; }
    vec4 e = vec4(mat3(viewMatrix) * at, 1.); gl_Position = projectionMatrix * e; vV = v; vUp = position.z; vTop = normal.z; vFar = mix(-e.z, length(e.xyz) * 1.1, uFree); vN = normal;      // (in flight by how far off it is, not how deep: what is out of reach has gone into the dark)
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
    geo.instanceCount = g.n * g.n;
    this.tex = new THREE.DataTexture(g.cells, g.n, g.n * g.t, THREE.RedFormat); this.tex.unpackAlignment = 1; this.tex.needsUpdate = true;
    this.mesh = new THREE.Mesh(geo, new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: FRAG, uniforms: { tCells: { value: this.tex }, uN: { value: g.n }, uT: { value: g.t }, uAt: { value: 0 }, uFade: { value: 0 }, uOpen: uniforms.uOpen, uEye: uniforms.uEye, uFrom: { value: new THREE.Vector3() }, uFree: { value: 0 }, uWide: { value: 1 }, uRound: { value: ROUND }, uCells: { value: Array.from({ length: MOST }, () => new THREE.Vector4()) }, uSides: { value: new Array(MOST).fill(1) } } }));
    this.mesh.frustumCulled = false;
  }
  /** Where whoever looks is; and, laid out for flying, every copy of it that is near enough to be seen through the dark. */
  see(from: THREE.Vector3, free: number, slots: Slot[], wide = 1) {
    const u = this.mesh.material.uniforms; u.uWide.value = wide; const cells = u.uCells.value as THREE.Vector4[], all = free > 0 ? slots.flatMap((s) => s.copies.map((c) => ({ c, s: s.s, d: Math.hypot(Math.max(0, Math.abs(c.o.x) - wide), Math.max(0, Math.abs(c.o.y) - wide), c.o.z) }))).filter((x) => x.d < 3.1).sort((a, b) => a.d - b.d).slice(0, MOST) : [];
    (u.uFrom.value as THREE.Vector3).copy(from); u.uFree.value = all.length ? free : 0; all.forEach(({ c, s }, i) => { cells[i].set(c.o.x, c.o.y, c.o.z, c.t * (c.home ? 2 : 1)); u.uSides.value[i] = s; }); this.mesh.geometry.instanceCount = this.g.n * this.g.n * Math.max(1, all.length);
  }
  /** done: how much of the movie has been earned, 0 to 1. It runs on to there, or back. */
  update(dt: number, done: number, fade: number) { const u = this.mesh.material.uniforms, end = this.g.t - 1.001; this.want = done * end; u.uAt.value += Math.max(-dt * 5, Math.min(this.want - u.uAt.value, dt * 1.1)); u.uFade.value = fade; }
  /** How high the light stands at a point of the picture, now. */
  heightAt(x: number, y: number) { const { n, t, cells } = this.g, i = Math.floor((x + 1) / 2 * n), j = Math.floor((1 - y) / 2 * n); if (i < 0 || j < 0 || i >= n || j >= n) return 0; const at = this.mesh.material.uniforms.uAt.value, a = Math.floor(at), f = at - a, v = (k: number) => cells[Math.min(t - 1, k) * n * n + j * n + i] / 255; return 0.92 * Math.pow(v(a) * (1 - f) + v(a + 1) * f, 1.5); }
  dispose() { this.mesh.geometry.dispose(); this.mesh.material.dispose(); this.tex.dispose(); }
}
