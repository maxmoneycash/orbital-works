/**
 * What stands in front of the ground: the brightest stars, and in a cluster
 * the galaxies nearest to us, each cut out of Roman's picture with its own
 * light. A star or a round galaxy faces whoever looks; a flat one leans the way
 * its outline says, so passing it you see it turn. Laid over what they were
 * taken off, from where Roman was, they are the picture again.
 */
import * as THREE from 'three';
import type { Cuts, PlaceData } from './load';

const VERT = /* glsl */ `precision highp float;
  in vec3 position; in vec4 at; in vec4 slope; in vec3 cell; uniform mat4 viewMatrix, projectionMatrix; uniform float uEye, uAspect, uOpen; uniform vec3 uCam; uniform vec2 uSheet; uniform float uPx; out vec2 vUv; out float vK;
  void main() {
    float z = at.z * uOpen, s = (z + uEye) / uEye, h = at.w * 2. * uAspect * s;
    vec3 c = vec3((at.x * 2. - 1.) * uAspect * s, (1. - at.y * 2.) * s, -z), to = uCam - c; float d = length(to); to /= d;
    vec3 right, up;
    if (slope.z > .75) { right = vec3(1., 0., slope.x * uOpen); up = vec3(0., 1., -slope.y * uOpen); }
    else { right = normalize(cross(vec3(0., 1., 0.), to) + vec3(1e-5, 0., 0.)); up = cross(to, right); }
    vUv = vec2(cell.x + (position.x * .5 + .5) * cell.z, cell.y + (.5 - position.y * .5) * cell.z) * uSheet; // Gone before it is too close to be sharp.
    vK = smoothstep(.30, 1.1, d / h) * smoothstep(5., 2.6, h / d * uPx / (cell.z * 2048.));
    vec3 p = c + (right * position.x + up * position.y) * h; gl_Position = vK < .004 ? vec4(2., 2., 2., 1.) : projectionMatrix * viewMatrix * vec4(p, 1.);
    // Until the picture has opened, everything in it lies in one plane, which would cut these in half: they count as standing a little nearer than they do.
    if (uOpen < 1. && vK >= .004) { vec4 n = projectionMatrix * viewMatrix * vec4(p + to * min(h * 1.3, d * .5) * (1. - uOpen), 1.); gl_Position.z = n.z / n.w * gl_Position.w; }
  }`;
const FRAG = /* glsl */ `precision highp float; in vec2 vUv; in float vK; out vec4 o; uniform sampler2D tSheet; uniform float uFade;
  void main() { vec3 c = max(texture(tSheet, vUv).rgb - .008, 0.) * 1.008; if (c.r + c.g + c.b < .006) discard; o = vec4(c * vK * uFade, 0.); }`;

export class Standing {
  private scene = new THREE.Scene(); private mat: THREE.RawShaderMaterial; private geo = new THREE.InstancedBufferGeometry(); private sheet: THREE.Texture;
  constructor(p: PlaceData, private c: Cuts, u: Record<string, THREE.IUniform>) {
    const n = c.n, at = new Float32Array(n * 4), slope = new Float32Array(n * 4), cell = new Float32Array(n * 3), d = c.rows; for (let i = 0; i < n; i++) { const o = i * 10; at.set([d[o], d[o + 1], d[o + 2], d[o + 3]], i * 4); slope.set([d[o + 4], d[o + 5], d[o + 9], 0], i * 4); cell.set([d[o + 6], d[o + 7], d[o + 8]], i * 3); }
    this.geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3)); this.geo.setIndex([0, 1, 2, 0, 2, 3]);
    this.geo.setAttribute('at', new THREE.InstancedBufferAttribute(at, 4)); this.geo.setAttribute('slope', new THREE.InstancedBufferAttribute(slope, 4)); this.geo.setAttribute('cell', new THREE.InstancedBufferAttribute(cell, 3)); this.geo.instanceCount = n; this.sheet = c.sheet;
    // Light laid over light, as on film: white over anything is white, and nothing goes past it.
    this.mat = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthTest: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcColorFactor,
      uniforms: { uEye: u.uEye, uOpen: u.uOpen, uFade: u.uFade, uAspect: { value: p.aspect }, uCam: { value: new THREE.Vector3() }, uSheet: { value: new THREE.Vector2(1, c.size[0] / c.size[1]) }, tSheet: { value: this.sheet }, uPx: { value: 1000 } } });
    const m = new THREE.Mesh(this.geo, this.mat); m.frustumCulled = false; this.scene.add(m);
  }
  /** tall: pixels down the screen. */
  draw(r: THREE.WebGLRenderer, c: THREE.PerspectiveCamera, tall: number) { this.mat.uniforms.uCam.value.setFromMatrixPosition(c.matrixWorld); this.mat.uniforms.uPx.value = tall / Math.tan(c.fov * THREE.MathUtils.DEG2RAD / 2); r.render(this.scene, c); }
  dispose() { this.geo.dispose(); this.mat.dispose(); this.sheet.dispose(); }
}

/** Specks close by, only while the engines are flat out: lines going past, which is what says how fast. */
export class Rush {
  private scene = new THREE.Scene(); private mat: THREE.RawShaderMaterial; private geo = new THREE.BufferGeometry();
  constructor(n: number) {
    const at = new Float32Array(n * 8); let s = 11; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647; for (let i = 0; i < n; i++) { const p = [rnd(), rnd(), rnd()]; at.set([...p, 0, ...p, 1], i * 8); }
    this.geo.setAttribute('position', new THREE.BufferAttribute(at, 4)); this.mat = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, uniforms: { uCam: { value: new THREE.Vector3() }, uMove: { value: new THREE.Vector3() }, uK: { value: 0 }, uHue: { value: new THREE.Color(1, 1, 1) } },
      vertexShader: 'precision highp float; in vec4 position; uniform mat4 viewMatrix, projectionMatrix; uniform vec3 uCam, uMove; uniform float uK; out float v; const float B = .9; void main() { vec3 p = mod(position.xyz * B - uCam, B) - B * .5; float r = length(p); v = uK * smoothstep(B * .5, B * .28, r) * smoothstep(.05, .14, r) * (1. - position.w * .9); gl_Position = projectionMatrix * viewMatrix * vec4(uCam + p - uMove * position.w, 1.); }',
      fragmentShader: 'precision highp float; in float v; uniform vec3 uHue; out vec4 o; void main() { o = vec4(uHue * v, 0.); }' });
    const l = new THREE.LineSegments(this.geo, this.mat); l.frustumCulled = false; this.scene.add(l);
  }
  draw(r: THREE.WebGLRenderer, c: THREE.PerspectiveCamera, move: THREE.Vector3, k: number, hue: THREE.Color) { if (k < 0.01) return; const u = this.mat.uniforms; u.uCam.value.setFromMatrixPosition(c.matrixWorld); u.uMove.value.copy(move); u.uK.value = k; u.uHue.value.copy(hue); r.render(this.scene, c); }
  dispose() { this.geo.dispose(); this.mat.dispose(); }
}
