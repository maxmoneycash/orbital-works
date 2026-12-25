/**
 * The stars too faint to send one by one. Roman's picture of the Milky Way's
 * core holds three hundred million; the brightest come from it, each in its
 * place, and these fill the light between them: as many and as bright as the
 * picture is bright there, in colours the picture's own stars have.
 *
 * They hang on lattices fixed in space, each half as wide as the last, of which
 * only the part round the camera is drawn. So there are as many in view from
 * ten light-years as from a thousand, and none of them moves.
 */
import * as THREE from 'three';
import type { Gas } from './gas';
import type { PlaceData } from './load';
import { FRAG, POINT } from './stars';

export interface CrowdLook {
  /** How bright they are; and how thickly they stand, 0 to 1. */
  gain: number; much: number;
  /** The layer they fill: how far back its middle is, half its depth, and how it leans. Half heights. */
  at: number; deep: number; tilt?: [number, number];
  /** Fewer where the picture is dark: how bright it has to be for all of them. */
  light?: number;
  /** How far from the colours of the bright ones toward blue, 0 to 1. */
  cool?: number;
}
const SIZES = 6, WIDEST = 0.15;

const VERT = /* glsl */ `
  precision highp float; precision highp int;
  in vec4 cell;
  uniform mat4 viewMatrix, projectionMatrix; uniform vec3 uCam, uAhead, uMove; uniform vec2 uView, uTilt; uniform sampler2D tLight, tWhere, tGas, tHues;
  uniform float uEye, uAspect, uOpen, uSize, uGain, uMuch, uAt, uDeep, uLit, uCool, uHalf, uTexels, uRound;${POINT}
  out vec3 vCol; out float vSpike, vPx, vB; out vec2 vStreak;
  uvec3 mixed(uvec3 v) { v = v * 1664525u + 1013904223u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; v ^= v >> 16u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; return v; }
  void main() {
    gl_Position = vec4(2., 2., 2., 1.); gl_PointSize = 1.; vSpike = 0.; vStreak = vec2(0.); vCol = vec3(0.); vPx = 1.; vB = 0.;
    float size = ${WIDEST.toFixed(3)} * exp2(-cell.w); vec3 mid = uCam + uAhead * size * uHalf * .72; ivec3 c = ivec3(floor(mid / size)) + ivec3(cell.xyz);
    uvec3 k = mixed(uvec3(c + 1048576) + uint(cell.w) * 7919u), k2 = mixed(k); vec3 h = vec3(k) / 4294967295., h2 = vec3(k2) / 4294967295., p = (vec3(c) + h) * size;
    vec3 o3 = abs(p - mid) / (size * uHalf); float inside = 1. - smoothstep(.72, .96, max(o3.x, max(o3.y, o3.z))); if (inside <= 0.) return;
    // Where that is in the picture, and whether there is one there.
    float s = max((uEye - p.z) / uEye, .02); vec2 uv = vec2(p.x / (uAspect * s) * .5 + .5, .5 - p.y / s * .5); vec2 ed = min(uv, 1. - uv) * vec2(uAspect, 1.) * 2.; if (min(ed.x, ed.y) < h2.z * .30 || length(uv * 2. - 1.) > uRound * (1.03 - h2.z * .26)) return;
    float off = (-p.z - uAt - (uv.x * 2. - 1.) * uAspect * uTilt.x - (1. - uv.y * 2.) * uTilt.y) / uDeep; vec3 there = textureLod(tGas, uv, clamp(log2(size * uTexels * .10), 1., 3.6)).rgb; there *= there;      // finely enough that a lane of dust is a lane with few stars in it
    float lum = dot(there, vec3(.3, .55, .15)); if (h2.x > uMuch * exp(-.5 * off * off) * (uLit > 0. ? pow(min(1., lum / uLit), 1.4) : 1.)) return;
    vec4 e = viewMatrix * vec4(p, 1.); if (e.z > -.002) return; vec4 q4 = projectionMatrix * e; if (abs(q4.x) > q4.w * 1.05 || abs(q4.y) > q4.w * 1.05) return;
    float r = length(e.xyz), M = length(p - vec3(0., 0., uEye)) / max(r, .004);
    // Few bright, many faint: ten times the light, a tenth as many. The finer the lattice the fainter its stars, so that each size of it looks the same from as near.
    float b = uGain * (uLit > 0. ? clamp(lum / uLit, 1., 3.) : 1.) * min(40., pow(h2.y + .004, -.85)) * pow(size * uHalf / max(r, size * .02), 1.35) * inside * uOpen * smoothstep(.004, .02, r);
    vec2 q = q4.xy / q4.w * .5 + .5; float far = texture(tWhere, q).r, by = texture(tLight, q).a; b *= mix(1., by, smoothstep(far - .05, far + .05, r));
    b = min(1.06 * pow(b, .86), 60.); if (b < .012) return;
    vPx = reach(b); vB = b; float px = uSize * width(M, b) * vPx;
    vec4 c2 = projectionMatrix * (viewMatrix * vec4(p + uMove, 1.)); vec2 m = (c2.xy / max(c2.w, .001) - q4.xy / q4.w) * uView * .5; float len = min(length(m), 60. * uSize); if (c2.w < .01) len = 0.; if (len > .5) vStreak = m / length(m) * len; vB *= spread(len, px);
    gl_Position = q4; gl_PointSize = px + len; vStreak /= gl_PointSize;
    vec3 hue = mix(texture(tHues, vec2(fract(h.x * 37.), .5)).rgb, vec3(.62, .78, 1.), uCool * step(.35, h.y)) * mix(vec3(1.), there / max(max(there.r, there.g), max(there.b, .02)), .45);
    vCol = pow(starlight(hue), vec3(1.7));
  }`;

export class Crowd {
  private scene = new THREE.Scene(); readonly mat: THREE.RawShaderMaterial; private geo = new THREE.BufferGeometry(); private hues: THREE.DataTexture;
  constructor(p: PlaceData, gas: Gas, look: CrowdLook, side: number) {
    const n = side ** 3 * SIZES, cell = new Int8Array(n * 4); let i = 0;
    for (let w = 0; w < SIZES; w++) for (let z = 0; z < side; z++) for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) { cell[i++] = x - side / 2; cell[i++] = y - side / 2; cell[i++] = z - side / 2; cell[i++] = w; }
    this.geo.setAttribute('cell', new THREE.BufferAttribute(cell, 4)); this.geo.setAttribute('position', new THREE.BufferAttribute(new Int8Array(n), 1)); this.geo.setDrawRange(0, n); this.geo.boundingSphere = new THREE.Sphere();
    // Colours to draw from: those of the picture's own stars, taken evenly from bright to faint.
    const m = 256, rgba = new Uint8Array(m * 4); for (let j = 0; j < m; j++) { const s = Math.floor((j + 0.5) / m * p.stars.n) * 3; for (let c = 0; c < 3; c++) rgba[j * 4 + c] = p.stars.color[s + c]; rgba[j * 4 + 3] = 255; }
    this.hues = new THREE.DataTexture(rgba, m, 1); this.hues.needsUpdate = true;
    const g = gas.mat.uniforms, U = (value: unknown) => ({ value });
    this.mat = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      uniforms: { uCam: U(new THREE.Vector3()), uAhead: U(new THREE.Vector3()), uMove: U(new THREE.Vector3()), uView: U(new THREE.Vector2(1, 1)), uTilt: U(new THREE.Vector2(...(look.tilt ?? [0, 0]))), tLight: gas.light, tWhere: U(gas.target.textures[1]), tGas: g.tGas, tHues: U(this.hues),
        uEye: g.uEye, uRound: g.uRound, uAspect: U(p.aspect), uOpen: g.uOpen, uSize: U(1), uGain: U(look.gain), uMuch: U(look.much), uAt: U(look.at), uDeep: U(look.deep), uLit: U(look.light ?? 0), uCool: U(look.cool ?? 0), uGrow: U(3.6), uHalf: U(side / 2), uTexels: U((p.gas.image as { width: number }).width / 2 / p.aspect) } });
    const pts = new THREE.Points(this.geo, this.mat); pts.frustumCulled = false; this.scene.add(pts);
  }
  size(w: number, h: number) { this.mat.uniforms.uView.value.set(w, h); this.mat.uniforms.uSize.value = Math.max(1, h / 800); }
  draw(r: THREE.WebGLRenderer, c: THREE.Camera) { const u = this.mat.uniforms; u.uCam.value.copy(c.position); u.uAhead.value.setFromMatrixColumn(c.matrixWorld, 2).negate(); if (u.uOpen.value > 0.02) r.render(this.scene, c); }
  dispose() { this.geo.dispose(); this.mat.dispose(); this.hues.dispose(); }
}
