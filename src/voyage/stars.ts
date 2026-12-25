/**
 * The picture's own stars, each along the line it was seen on. Gas in front of
 * one dims it; coming near makes it brighter, as it would. The twelve spikes
 * belong to Roman's mirror supports, not to the star, so they are only there
 * from where Roman is.
 */
import * as THREE from 'three';
import type { Gas } from './gas';
import type { PlaceData } from './load';

const VERT = /* glsl */ `
  precision highp float;
  in vec3 position; in vec3 color; in float flux;
  uniform mat4 viewMatrix, projectionMatrix; uniform vec3 uCam, uMove; uniform vec2 uView; uniform sampler2D tLight, tWhere;
  uniform float uEye, uAspect, uOpen, uSize, uSpikes, uGain;
  out vec3 vCol; out float vSpike, vPx, vB; out vec2 vStreak;
  void main() {
    float z = position.z * uOpen, s = (z + uEye) / uEye;
    vec3 p = vec3((position.x * 2. - 1.) * uAspect * s, (1. - position.y * 2.) * s, -z);
    vec4 e = viewMatrix * vec4(p, 1.); gl_Position = projectionMatrix * e;
    float r = length(e.xyz), r0 = length(p - vec3(0., 0., uEye));
    float b = flux * uGain * pow(r0 / max(r, .004), 1.35);
    // Behind the gas it is seen through what the gas lets by.
    vec2 q = gl_Position.xy / gl_Position.w * .5 + .5; float far = texture(tWhere, q).r, by = texture(tLight, q).a;
    b *= mix(1., by, smoothstep(far - .05, far + .05, r) * uOpen);
    b *= smoothstep(.006, .03, r);
    // The field thins out toward its edge, star by star, instead of stopping at a line.
    float lot = fract(sin(dot(position.xy, vec2(127.1, 311.7))) * 43758.5453); vec2 ed = min(position.xy, 1. - position.xy) * vec2(uAspect, 1.) * 2.; b *= mix(1., step(lot * .30, min(ed.x, ed.y)) * step(length(position.xy * 2. - 1.) + lot * .35, 1.38), uOpen);
    b = min(1.06 * pow(b, .86), 500.); vSpike = uSpikes * smoothstep(10., 60., flux);
    // As big as its glow can be seen: a bright star is not a wider dot, it only lights more of the telescope.
    float px = uSize * clamp(3.4 * sqrt(pow(b * 1.2 + 1., .6667) - .55), 3.4, 44.); vPx = px / uSize; vB = b;
    // Moving fast, a star is a line.
    vec4 e2 = viewMatrix * vec4(p + uMove, 1.); vec4 c2 = projectionMatrix * e2; vec2 m = (c2.xy / max(c2.w, .001) - gl_Position.xy / gl_Position.w) * uView * .5;
    float len = min(length(m), 60. * uSize); if (e2.z > -.01 || e.z > -.01) len = 0.;
    vStreak = len > .5 ? m / length(m) * len : vec2(0.);
    gl_PointSize = (px + len) * (vSpike > .01 ? 3.4 : 1.); vSpike = vSpike > .01 ? vSpike : 0.;
    vStreak /= gl_PointSize; vec3 hue = max(vec3(0.), mix(vec3(dot(color, vec3(.3, .55, .15))), color, 1.7)); hue /= max(max(hue.r, hue.g), max(hue.b, .01)); vCol = pow(hue, vec3(1.35));
    if (e.z > -.002 || b < .004) gl_Position = vec4(2., 2., 2., 1.);
  }`;
const FRAG = /* glsl */ `
  precision highp float;
  in vec3 vCol; in float vSpike, vPx, vB; in vec2 vStreak; out vec4 o;
  void main() {
    vec2 p = (gl_PointCoord - .5) * vec2(1., -1.); float k = vSpike > 0. ? 3.4 : 1.;
    vec2 a = p + vStreak * .5; float l2 = dot(vStreak, vStreak); vec2 near = l2 > 1e-6 ? p - vStreak * (clamp(dot(p, vStreak) / l2, -.5, .5)) : p;
    float d = length(near) * 2. * k / max(.15, 1. - length(vStreak));
    float r = d * vPx * .5, g = (.95 * exp(-r * r * 2.3) + .010 * pow(1. + r * r * .30, -1.5)) * smoothstep(1., .6, d);
    if (vSpike > 0.) { float ang = atan(p.y, p.x), rr = length(p) * 2., s = 0.;
      s = pow(abs(cos(ang * 6. + .26)), 260. * rr + 4.) * exp(-rr * 5.) * smoothstep(1., .5, rr); g += s * .006 * vSpike; }
    float L = g * vB; vec3 c = mix(vCol * (1. - exp(-L * 1.7)), vec3(1.), 1. - exp(-L * .055)); if (c.r + c.g + c.b < .008) discard;      // its middle burns white, its glow keeps the colour
    o = vec4(c, 0.);
  }`;

export class Sky {
  private scene = new THREE.Scene();
  readonly mat: THREE.RawShaderMaterial;
  readonly points: THREE.Points;
  constructor(p: PlaceData, private gas: Gas, max = Infinity) {
    const g = new THREE.BufferGeometry(), n = Math.min(max, p.stars.n), at = p.stars.at.slice(0, n * 3);
    g.setAttribute('position', new THREE.BufferAttribute(at, 3)); g.setAttribute('color', new THREE.BufferAttribute(p.stars.color.slice(0, n * 3), 3, true)); g.setAttribute('flux', new THREE.BufferAttribute(p.stars.flux.slice(0, n), 1));
    this.mat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      uniforms: { uCam: { value: new THREE.Vector3() }, uMove: { value: new THREE.Vector3() }, uView: { value: new THREE.Vector2(1, 1) }, tLight: gas.light, tWhere: { value: gas.target.textures[1] }, uEye: gas.mat.uniforms.uEye, uAspect: { value: p.aspect }, uOpen: gas.mat.uniforms.uOpen, uSize: { value: 1 }, uSpikes: { value: 0 }, uGain: { value: 0.35 } },
    });
    this.points = new THREE.Points(g, this.mat); this.points.frustumCulled = false; this.scene.add(this.points);
  }
  size(w: number, h: number) { this.mat.uniforms.uView.value.set(w, h); this.mat.uniforms.uSize.value = Math.max(1, h / 800); }
  draw(r: THREE.WebGLRenderer, c: THREE.Camera) { r.render(this.scene, c); }
  dispose() { this.points.geometry.dispose(); this.mat.dispose(); }
}
