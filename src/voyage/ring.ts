/**
 * The ring of light round what is chosen: Roman's own mirror, more or less.
 * It takes the thing's colour, splits it at the edge the way the telescope's
 * prism does, and carries the twelve spikes its six struts make. Everything
 * inside it can be reached. Under it, hairlines give the space a floor: a
 * level circle, an upright, and the line back to Earth.
 */
import * as THREE from 'three';

const FRAG = /* glsl */ `precision highp float; in vec2 v; out vec4 o; uniform vec2 uView, uAt; uniform float uR, uT, uA, uPx; uniform vec3 uHue;
  float h1(float n) { n = fract(n * .1031); n *= n + 33.33; n *= n + n; return fract(n); }
  float n1(float x) { float i = floor(x), f = fract(x); f = f * f * (3. - 2. * f); return mix(h1(i), h1(i + 1.), f); }
  vec3 bow(float x) { return exp(-vec3(x - .55, x, x + .55) * vec3(x - .55, x, x + .55) * 5.5); }     // red outside, blue inside
  void main() {
    vec2 p = v * uView - uAt; float r = length(p), k = r / uR; if (uA < .004) discard; if (k > 2.1) { o = vec4(0., 0., 0., .32 * uA); return; }
    float a = atan(p.y, p.x), w = max(2.2 * uPx, uR * .016), d = (r - uR) / w;
    vec3 c = bow(d * .62) * 1.25 + vec3(1.) * exp(-d * d * 1.6) * .55;
    // Arcs further out, each a piece of a rainbow, each turning at its own pace.
    float g = 1. - smoothstep(0., .5, abs(fract(a / 6.28318 - uT * .011 + .20) - .5) * 1.35); c += bow((r - uR * 1.115) / (w * 2.2)) * g * g * .42;
    g = 1. - smoothstep(0., .5, abs(fract(a / 6.28318 + uT * .017 + .62) - .5) * 1.7); c += bow((r - uR * 1.27) / (w * 3.4)) * g * g * .26;
    // Rays: fine, uneven, mostly near the edge, out and in.
    float t = a * 57.2958; float ray = n1(t * 1.7 + uT * .25) * .5 + n1(t * .62 - uT * .11 + 40.) * .5; ray = ray * ray * 1.9;
    float fall = k > 1. ? exp(-(k - 1.) * 6.5) : mix(1., .62, smoothstep(1., .92, k)) * exp(-(1. - k) * 2.9) * smoothstep(.02, .55, k); vec3 soft = uHue * ray * fall * .27;
    // Twelve spikes, unevenly spaced as the struts are, slowly swinging.
    float s = 0.; for (int i = 0; i < 6; i++) { float q = float(i) * .5236 + (mod(float(i), 2.) < .5 ? .07 : -.07) + uT * .006; float off = abs(p.x * sin(q) - p.y * cos(q)); s += exp(-off * off / (uPx * uPx * .9)); }
    soft += uHue * s * exp(-abs(k - 1.) * 5.5) * .20;
    // A lens: clear inside, the rest of the place a little darker. It keeps the light of the edge from washing out, and the words round it readable.
    float dark = .32 * smoothstep(.985, 1.30, k) + .34 * exp(-d * d * .05);
    o = vec4((c * mix(vec3(1.), uHue, .45) * .58 + soft) * uA, clamp(dark, 0., .85) * uA);
  }`;

export class Ring {
  private scene = new THREE.Scene(); private cam = new THREE.Camera(); private quad: THREE.Mesh<THREE.PlaneGeometry, THREE.RawShaderMaterial>;
  private lines = new THREE.Scene(); private round: THREE.LineSegments; private home: THREE.LineSegments; frame: THREE.LineSegments | null = null;
  private thin = (color: number, opacity: number) => new THREE.LineBasicMaterial({ color, opacity, transparent: true, depthTest: false, depthWrite: false, toneMapped: false });
  constructor() {
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: 'in vec3 position; out vec2 v; void main(){ v = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0., 1.); }', fragmentShader: FRAG, depthTest: false, depthWrite: false, transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: { uView: { value: new THREE.Vector2() }, uAt: { value: new THREE.Vector2() }, uR: { value: 100 }, uT: { value: 0 }, uA: { value: 0 }, uPx: { value: 1 }, uHue: { value: new THREE.Color(1, 0.7, 0.4) } } }));
    this.quad.frustumCulled = false; this.scene.add(this.quad);
    const seg: number[] = [], N = 144; for (let i = 0; i < N; i++) { const a = (i / N) * Math.PI * 2, b = ((i + 1) / N) * Math.PI * 2; seg.push(Math.cos(a), 0, Math.sin(a), Math.cos(b), 0, Math.sin(b)); if (i % 12 === 0) { const k = i % 36 === 0 ? 0.90 : 0.955; seg.push(Math.cos(a) * k, 0, Math.sin(a) * k, Math.cos(a), 0, Math.sin(a)); } }
    seg.push(0, -0.92, 0, 0, -0.03, 0, 0, 0.03, 0, 0, 0.92, 0, -0.02, 0.92, 0, 0.02, 0.92, 0, -0.02, -0.92, 0, 0.02, -0.92, 0);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(seg, 3)); this.round = new THREE.LineSegments(g, this.thin(0xe0a368, 0.55)); this.round.frustumCulled = false;
    const h = new THREE.BufferGeometry(); h.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.03, 0, 0, 1.6], 3)); this.home = new THREE.LineSegments(h, this.thin(0x8fb7e8, 0.4)); this.home.frustumCulled = false;
    this.lines.add(this.round, this.home);
  }
  /** The edge of Roman's picture, and light-years ruled across it. */
  setFrame(aspect: number, step: number) {
    if (this.frame) { this.lines.remove(this.frame); this.frame.geometry.dispose(); } const s: number[] = [], A = aspect;
    s.push(-A, -1, 0, A, -1, 0, A, -1, 0, A, 1, 0, A, 1, 0, -A, 1, 0, -A, 1, 0, -A, -1, 0);
    for (let x = step; x < A; x += step) for (const q of [-x, x]) s.push(q, -1, 0, q, 1, 0); s.push(0, -1, 0, 0, 1, 0, -A, 0, 0, A, 0, 0); for (let y = step; y < 1; y += step) for (const q of [-y, y]) s.push(-A, q, 0, A, q, 0);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(s, 3)); this.frame = new THREE.LineSegments(g, this.thin(0xe0a368, 0.16)); this.frame.frustumCulled = false; this.lines.add(this.frame);
  }
  /** at, r: pixels from the bottom left of the drawing; world: how big the ring is out there. */
  set(view: [number, number], at: THREE.Vector2, r: number, alpha: number, t: number, px: number, hue: THREE.Color, anchor: THREE.Vector3, world: number, grid: number) {
    const u = this.quad.material.uniforms; u.uView.value.set(...view); u.uAt.value.copy(at); u.uR.value = r; u.uA.value = alpha; u.uT.value = t; u.uPx.value = px; u.uHue.value.copy(hue);
    for (const l of [this.round, this.home]) { l.position.copy(anchor); l.scale.setScalar(world); }
    (this.round.material as THREE.LineBasicMaterial).opacity = 0.5 * alpha; (this.home.material as THREE.LineBasicMaterial).opacity = 0.38 * alpha; if (this.frame) { (this.frame.material as THREE.LineBasicMaterial).opacity = 0.42 * grid; this.frame.visible = grid > 0.01; }
  }
  draw(r: THREE.WebGLRenderer, c: THREE.Camera) { r.render(this.lines, c); if (this.quad.material.uniforms.uA.value > 0.004) r.render(this.scene, this.cam); }
  dispose() { for (const l of [this.round, this.home, this.frame]) { l?.geometry.dispose(); (l?.material as THREE.Material | undefined)?.dispose(); } this.quad.geometry.dispose(); this.quad.material.dispose(); }
}
