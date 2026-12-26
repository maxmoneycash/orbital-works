/**
 * The rings a lap goes through: the ring of light that marks what is chosen,
 * standing in the place itself. The one to go for is lit; the ones after it
 * are lines, fainter the later they come; one flown through opens and goes out.
 */
import * as THREE from 'three';
import { WIDE, type Gate, type Way } from './lap';

const VERT = /* glsl */ `precision highp float; in vec3 position, at, way; in vec4 how;      // how: light, how far it has burst, 1 for the one to go for, 1 for one that was missed
  uniform mat4 viewMatrix, projectionMatrix; uniform vec3 uCam; uniform float uWide, uDim; out vec2 p; out vec4 h; out float vK;
  void main() {
    if (how.x < .004) { gl_Position = vec4(2., 2., 2., 1.); return; }
    vec3 r = normalize(cross(vec3(0., 1., 0.), way) + vec3(1e-4, 0., 0.)), u = cross(way, r); p = position.xy * 2.3; h = how;
    gl_Position = projectionMatrix * viewMatrix * vec4(at + (r * p.x + u * p.y) * uWide * (1. + .8 * how.y), 1.);
    vK = smoothstep(.02, .07, distance(at, uCam)) * uDim;
  }`;
const FRAG = /* glsl */ `precision highp float; in vec2 p; in vec4 h; in float vK; out vec4 o; uniform float uT; uniform vec3 uHue;
  float h1(float n) { n = fract(n * .1031); n *= n + 33.33; n *= n + n; return fract(n); }
  float n1(float x, float n) { float i = floor(x), f = fract(x); f = f * f * (3. - 2. * f); return mix(h1(mod(i, n)), h1(mod(i + 1., n)), f); }      // n of them once round, so that there is no seam
  vec3 bow(float x) { return exp(-vec3(x - .55, x, x + .55) * vec3(x - .55, x, x + .55) * 5.5); }
  void main() {
    float r = length(p), px = fwidth(r), w = min(max(mix(.026, .036, h.z), px * 1.3), px * 4.2), d = (r - 1.) / w, a = atan(p.y, p.x), go = h.z * (1. - h.y);
    vec3 c = bow(d * .62) * 1.25 + vec3(1.) * exp(-d * d * 1.6) * .55; if (h.w > .5) c = vec3(1., .62, .25) * dot(c, vec3(.4));
    // The one to go for: rays off its edge, a second line turning round it, and a film across it like a bubble's, which breaks when it is flown through.
    float ray = n1(a * 9.5493 + uT * .9, 60.) * .5 + n1(a * 3.18310 - uT * .5, 20.) * .5; c += uHue * ray * ray * exp(-abs(r - 1.) * 5.5) * .85 * go;
    float g = 1. - smoothstep(0., .5, abs(fract(a / 6.28318 - uT * .16) - .5) * 1.6); c += bow((r - 1.20) / (w * 1.5)) * g * g * .75 * go;
    float film = smoothstep(1., .15, r) * (.5 + .5 * sin(r * 9. + a + uT * 1.3)); c += mix(uHue, vec3(.55, .75, 1.), film) * film * .10 * go;
    c = mix(c * mix(vec3(1.), uHue, .5), c, h.z) + uHue * exp(-abs(r - 1.) * 4.) * mix(.24, .16, h.z); c += vec3(1.) * h.y * exp(-abs(r - 1.) * 3.) * .5 * (1. - h.w);
    float dark = .42 * exp(-d * d * .03) + .10 * go * smoothstep(1.02, .9, r), end = smoothstep(2.3, 1.7, r), k = h.x * vK * (1. - h.y) * end;
    o = vec4(c * k, clamp(dark, 0., .8) * k);
  }`;

export class Rings {
  private scene = new THREE.Scene(); private geo = new THREE.InstancedBufferGeometry(); readonly mat: THREE.RawShaderMaterial; private how: THREE.InstancedBufferAttribute; private burst: Float32Array; private lost: Uint8Array; private light: Float32Array; private lit: Float32Array;
  constructor(private readonly way: Way) {
    const n = way.gates.length, at = new Float32Array(n * 3), to = new Float32Array(n * 3); way.gates.forEach((g, i) => { g.p.toArray(at, i * 3); g.f.toArray(to, i * 3); });
    this.how = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4); this.how.setUsage(THREE.DynamicDrawUsage); this.burst = new Float32Array(n).fill(-1); this.lost = new Uint8Array(n); this.light = new Float32Array(n); this.lit = new Float32Array(n);
    this.geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3)); this.geo.setIndex([0, 1, 2, 0, 2, 3]);
    this.geo.setAttribute('at', new THREE.InstancedBufferAttribute(at, 3)); this.geo.setAttribute('way', new THREE.InstancedBufferAttribute(to, 3)); this.geo.setAttribute('how', this.how); this.geo.instanceCount = n;
    this.mat = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthTest: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: { uCam: { value: new THREE.Vector3() }, uWide: { value: WIDE }, uT: { value: 0 }, uHue: { value: new THREE.Color(1, 0.8, 0.6) }, uDim: { value: 1 } } });
    const m = new THREE.Mesh(this.geo, this.mat); m.frustumCulled = false; this.scene.add(m);
  }
  /** One was flown through, or past. */
  pop(i: number, missed: boolean) { this.burst[i] = 0; this.lost[i] = missed ? 1 : 0; }
  forget() { this.burst.fill(-1); this.lost.fill(0); }
  /** next: the one to go for, or -1; ahead: how many after it are shown (all of them when no lap is on); on: how much of all this is seen, 0 to 1. */
  update(dt: number, t: number, next: number, ahead: number, on: number, hue: THREE.Color) {
    const n = this.burst.length, a = this.how.array as Float32Array, ease = (k: number) => 1 - Math.exp(-dt * k); this.mat.uniforms.uT.value = t; this.mat.uniforms.uHue.value.copy(hue);
    for (let i = 0; i < n; i++) {
      const off = next < 0 ? n : (i - next + n) % n, want = off === 0 ? 1 : off <= ahead ? 0.72 * Math.pow(0.74, off - 1) : 0; if (this.burst[i] >= 0) { this.burst[i] += dt * 1.9; if (this.burst[i] >= 1) { this.burst[i] = -1; this.light[i] = 0; this.lost[i] = 0; } }
      const gone = this.burst[i] >= 0; if (!gone) { this.light[i] += (want - this.light[i]) * ease(4); this.lit[i] += ((off === 0 ? 1 : 0) - this.lit[i]) * ease(7); }
      a[i * 4] = this.light[i] * on; a[i * 4 + 1] = gone ? 1 - (1 - this.burst[i]) ** 2 : 0; a[i * 4 + 2] = this.lit[i]; a[i * 4 + 3] = this.lost[i];
    }
    this.how.needsUpdate = true;
  }
  /** Where they stand just now, and which way through, when that is not where the way says. */
  put(at: (g: Gate, p: THREE.Vector3, f: THREE.Vector3) => void) { const a = this.geo.getAttribute('at') as THREE.InstancedBufferAttribute, b = this.geo.getAttribute('way') as THREE.InstancedBufferAttribute, p = new THREE.Vector3(), f = new THREE.Vector3(); this.way.gates.forEach((g, i) => { at(g, p, f); a.setXYZ(i, p.x, p.y, p.z); b.setXYZ(i, f.x, f.y, f.z); }); a.needsUpdate = b.needsUpdate = true; }
  /** Behind a hill it is dimmer, never gone: it is where to fly. */
  draw(r: THREE.WebGLRenderer, c: THREE.PerspectiveCamera) { const u = this.mat.uniforms; u.uCam.value.setFromMatrixPosition(c.matrixWorld); this.mat.depthFunc = THREE.GreaterDepth; u.uDim.value = 0.22; r.render(this.scene, c); this.mat.depthFunc = THREE.LessEqualDepth; u.uDim.value = 1; r.render(this.scene, c); }
  dispose() { this.geo.dispose(); this.mat.dispose(); }
}
