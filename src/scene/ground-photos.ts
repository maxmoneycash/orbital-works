/**
 * Photographs of the ground where the view comes down to it: the coast round
 * the launch pad, and the Moon's south pole (scripts/world/ground.py). The
 * globe's own maps have a few kilometres in a pixel; these go down to the
 * height at which the pad and the Moon base take over, each lying in the middle
 * of the last. Close in they are seen in daylight, as the pad is; further out
 * the globe's own light, day or night, comes over them, and then its own map.
 */
import * as THREE from 'three';
import { DRAW_SCALE, EARTH_RADIUS_KM, MOON_RADIUS_KM, DEG2RAD } from '../constants';
import { STARBASE } from './starbase';

const VERT = /* glsl */ `attribute vec2 at; varying vec2 vAt; varying vec3 vN; void main() { vAt = at; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`;
const FRAG = /* glsl */ `uniform sampler2D map; uniform vec3 uSun; uniform float uK, uDay, uGain; varying vec2 vAt; varying vec3 vN;
  void main() {
    float edge = 1. - smoothstep(.5, .99, length(vAt * 2. - 1.));
    // Where it is night the photograph goes with its daylight, and the lights of the cities are under it.
    float up = smoothstep(-.12, .3, dot(normalize(vN), uSun)), light = mix(up, 1., uDay);
    gl_FragColor = vec4(texture2D(map, vAt).rgb * light * uGain, edge * uK * max(uDay, up));
  }`;

interface Photo { mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>; file: string; /** Seen from below this height, km, and as it is from below that. */ from: number; full: number }

class Photos {
  readonly group = new THREE.Group();
  private photos: Photo[] = [];
  private asked = false;
  private left = 0;
  constructor(private lite: boolean, private renderer: THREE.WebGLRenderer) { this.group.visible = false; }

  /** A square of ground: `place` says where a point of it is, across and up, 0 to 1. */
  protected add(file: string, from: number, full: number, order: number, gain: number, place: (u: number, v: number, out: THREE.Vector3) => void) {
    const n = 40, p = new Float32Array((n + 1) ** 2 * 3), q = new Float32Array((n + 1) ** 2 * 3), at = new Float32Array((n + 1) ** 2 * 2), ix: number[] = [], v3 = new THREE.Vector3(), c = new THREE.Vector3();
    for (let j = 0, i = 0; j <= n; j++) for (let k = 0; k <= n; k++, i++) { place(k / n, j / n, v3); p.set([v3.x, v3.y, v3.z], i * 3); c.copy(v3).normalize(); q.set([c.x, c.y, c.z], i * 3); at.set([k / n, j / n], i * 2); }
    for (let j = 0; j < n; j++) for (let k = 0; k < n; k++) { const a = j * (n + 1) + k, b = a + n + 1; ix.push(a, a + 1, b, a + 1, b + 1, b); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.BufferAttribute(q, 3)); g.setAttribute('at', new THREE.BufferAttribute(at, 2)); g.setIndex(ix);
    const m = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide, uniforms: { map: { value: null }, uSun: { value: new THREE.Vector3(1, 0, 0) }, uK: { value: 0 }, uDay: { value: 0 }, uGain: { value: gain } } });
    // Over the globe, whose own ground stands a little proud of it, and under everything else.
    const mesh = new THREE.Mesh(g, m); mesh.renderOrder = -20 + order; mesh.frustumCulled = false; mesh.visible = false; this.group.add(mesh); this.photos.push({ mesh, file, from, full });
  }
  /** Fetch them: on the way there. Without them the globe's own map does. */
  load() {
    if (this.asked) return; this.asked = true; this.left = this.photos.length; const l = new THREE.TextureLoader();
    for (const p of this.photos) l.load(`/world/${p.file}${this.lite ? '.lite' : ''}.webp?v=1`, (t) => { t.colorSpace = THREE.NoColorSpace; t.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy()); this.renderer.initTexture(t); p.mesh.material.uniforms.map.value = t; this.left--; }, undefined, () => { this.left--; });
  }
  get ready() { return this.asked && this.left <= 0; }
  /** `km`: how high the view is over this ground; `day`: how much of the photograph's own daylight is kept, 0 to 1. */
  update(km: number, sun: THREE.Vector3, day: number) {
    let any = false;
    for (const p of this.photos) { const u = p.mesh.material.uniforms, k = u.map.value ? 1 - THREE.MathUtils.smoothstep(km, p.full, p.from) : 0; p.mesh.visible = k > 0.004; any ||= p.mesh.visible; u.uK.value = k; u.uDay.value = day; u.uSun.value.copy(sun); }
    this.group.visible = any;
  }
}

/** Round the launch pad: 18, 4 and 0.8 degrees of it. Turned with the Earth. */
export class Coast extends Photos {
  constructor(lite: boolean, renderer: THREE.WebGLRenderer) {
    super(lite, renderer); const R = EARTH_RADIUS_KM / DRAW_SCALE;
    const on = (half: number) => (u: number, v: number, out: THREE.Vector3) => { const la = (STARBASE.lat + (v * 2 - 1) * half) * DEG2RAD, lo = (STARBASE.lon + (u * 2 - 1) * half) * DEG2RAD; out.set(Math.cos(la) * Math.cos(lo) * R, Math.sin(la) * R, -Math.cos(la) * Math.sin(lo) * R); };
    this.add('coast-far', 2500, 1300, 0, 1.12, on(9)); this.add('coast-mid', 1000, 420, 1, 0.98, on(2)); this.add('coast-near', 230, 100, 2, 0.98, on(0.4));
  }
}
/** Over the Moon's south pole, 548 km of it, in the Moon's own axes. */
export class Pole extends Photos {
  constructor(lite: boolean, renderer: THREE.WebGLRenderer) {
    super(lite, renderer); const R = MOON_RADIUS_KM / DRAW_SCALE, half = 274;
    // Polar stereographic, as the mosaic is: up the picture is toward the side that faces Earth.
    this.add('pole', 1100, 420, 0, 0.92, (u, v, out) => { const x = (u * 2 - 1) * half, y = (v * 2 - 1) * half, c = 2 * Math.atan(Math.hypot(x, y) / (2 * MOON_RADIUS_KM)), lo = Math.atan2(x, y); out.set(Math.sin(c) * Math.cos(lo) * R, -Math.cos(c) * R, -Math.sin(c) * Math.sin(lo) * R); });
  }
}
