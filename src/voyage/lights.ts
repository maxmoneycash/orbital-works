/**
 * What people caught changing in Roman's pictures, changing again, each at its own spot. The picture is one moment;
 * this is the light that came and went, laid over it as light. Nothing in the picture itself is touched.
 *
 * Two sorts. The crowds: thousands of stars, each at the pace that was measured for it, an hour to a second, going up and
 * down the way its kind does. And the ones with a name, each following the line of its own measurements, or its own path.
 * How far they swing is drawn much larger than it is, and where in its beat each begins is made up; the screen says so.
 */
import * as THREE from 'three';
import { BENT, ROUND, type Endless } from './endless';
import { deepAt } from './ground';
import type { PlaceData } from './load';
import type { PlaceDef } from './places';

/** Numbers to a star in stars.bin, and what kind of star the sixth of them says it is (scripts/found/build.py). */
const WORDS = 11, SLOW = 6, RULER = 7;
/** One star of a crowd. */
export interface Star { u: number; v: number; /** How long its beat takes. */ hours: number; kind: number; /** Its number in the finders' list. */ name: string | null; /** The same beat on another night: 2 yes, 1 no, 0 could not be told. */ again: number }

const VERT = /* glsl */ `precision highp float;
  in vec3 position; in float high; in vec4 how; in vec4 tint; uniform vec3 uCam; uniform vec4 uCopy; uniform float uEye, uAspect, uOpen, uT, uPx, uNamed, uFor, uFree, uWide; ${BENT} uniform int uOn; out vec3 vC; out float vK; flat out float vNamed;
  const float TAU = 6.2831853;
  // How bright, 0 to 1, a part p of the way through its beat.
  float shape(float p, float kind) {
    if (kind < .5) return pow(.5 + .5 * cos(TAU * fract(p + .06 * sin(TAU * p))), 1.6);                                  // it swells fast and shrinks slower
    if (kind < 1.5) { float c = abs(cos(TAU * p)); return 1. - c * c * c * c; }                                            // two stars that touch: never still
    if (kind < 2.5) { float a = abs(p - .5) * 2., b = 1. - a; return 1. - smoothstep(.13, .05, b) - .6 * smoothstep(.13, .05, a); }   // one hides the other: steady, then not
    if (kind < 3.5) return .5 + .5 * cos(2. * TAU * p) * (.75 + .25 * cos(TAU * p));                                       // it turns
    if (kind < 4.5 || (kind > 6.5 && kind < 7.5)) return smoothstep(0., .14, p) * exp(-max(0., p - .14) * 2.7);            // an old star: a jump, and a long way down
    if (kind < 6.5) return .5 - .5 * cos(TAU * p);                                                                         // it changed, nobody knows how often
    return smoothstep(0., .32, p) * smoothstep(1., .62, p);                                                                // up or down, once
  }
  void main() {
    // From the eye: as it was taken; and laid out for flying (endless.ts), on the copy that Starship is over.
    float z = position.z * uOpen, s = (z + uEye) / uEye, psi; vec2 q = vec2((position.x * 2. - 1.) * uAspect, 1. - position.y * 2.); vec3 c = vec3(q * s, -z) - uCam; if (uFree > 0.) c = mix(c, bent(uCopy.xyz, vec2(uSide, 1.) * uCopy.w * uWide, q, high, psi), uFree); vec3 to = -c; float d = length(to);
    vK = uNamed > .5 ? how.x : shape(fract(uT * how.x + how.y), how.w) * how.z + .03; vC = tint.rgb; bool on = uNamed < .5 && gl_VertexID == uOn; vNamed = on ? 1. : uNamed; if (on) vK = vK * .9 + .1; gl_PointSize = uPx * (on ? 62. : tint.a) * pow(clamp(uFor / d, .2, 9.), .6) * (.72 + .28 * vK);
    if (vK < .02) { gl_Position = vec4(2., 2., 2., 1.); return; }
    // Where the star is, but a hair in front of the ground it lies on.
    mat3 turn = mat3(viewMatrix); vec4 n = projectionMatrix * vec4(turn * (c + to / d * min(.012, d * .3)), 1.); gl_Position = projectionMatrix * vec4(turn * c, 1.); gl_Position.z = n.z / n.w * gl_Position.w;
  }`;
const FRAG = /* glsl */ `precision highp float; in vec3 vC; in float vK; flat in float vNamed; out vec4 o; uniform float uFade;
  void main() {
    vec2 q = gl_PointCoord * 2. - 1.; float r = dot(q, q), l = sqrt(r), i; if (r > 1.) discard;
    if (vNamed > .5) { float a = cos(atan(q.y, q.x) * 3. + .4); i = exp(-r * 260.) * 1.3 + exp(-r * 40.) * .55 + exp(-l * 7.) * .34 + pow(a * a, 60.) * exp(-l * 5.2) * .5; }   // with the six spikes of Roman's mirror
    else i = exp(-r * 34.) * 1.25 + exp(-r * 7.) * .34;
    o = vec4(mix(vC, vec3(1.), clamp(i * vK - .45, 0., .8)) * i * vK * (1. - r) * uFade, 0.);
  }`;

/** One that acts by itself: a star after its own measurements, or a point that moves. */
interface Act { id: string; secs: number; /** When its line last began. */ from: number; color: THREE.Color; line?: number[]; at: [number, number, number]; path?: [number, number, number, number] }
/** Points drawn behind one that moves. */
const TAIL = 14;

export class Lights {
  private scene = new THREE.Scene(); private mats: THREE.RawShaderMaterial[] = []; private all: THREE.Points[] = []; private acts: Act[] = []; private at: Float32Array; private high: Float32Array; private how: Float32Array; private tint: Float32Array; private t = 0; private calm = false; private rows: Uint16Array;
  /** How much of them is lit. The picture under them steps back while they are what is looked at, and they do not. */
  readonly fade = { value: 0 };
  /** Where each star of the crowd is once the picture has opened: three numbers each. */
  readonly spots: Float32Array; readonly n: number;
  /** What takes the whole of the picture stepping back: those that stand for a crowd. */
  readonly crowds: Set<string>;
  constructor(private d: PlaceData, private u: Record<string, THREE.IUniform>, place: PlaceDef, color: (u: number, v: number) => [number, number, number], eye: number, lite: boolean, private e: Endless | null = null) {
    this.crowds = new Set(place.finds.filter((f) => f.crowd).map((f) => f.id)); this.rows = d.stars ?? new Uint16Array(0); const n = (this.n = Math.floor(this.rows.length / WORDS)); this.spots = new Float32Array(n * 3);
    if (n) {
      const at = new Float32Array(n * 3), how = new Float32Array(n * 4), tint = new Float32Array(n * 4), r = this.rows, blue = new THREE.Color(0.55, 0.72, 1), white = new THREE.Color(1, 0.95, 0.86), red = new THREE.Color(1, 0.50, 0.22), c = new THREE.Color();
      for (let i = 0; i < n; i++) {
        const o = i * WORDS, x = r[o] / 65535, y = r[o + 1] / 65535, z = deepAt(d.relief, x, y), s = (eye + z) / eye, warm = r[o + 4] / 255, kind = r[o + 5]; at.set([x, y, z], i * 3); this.spots.set([(x * 2 - 1) * d.aspect * s, (1 - y * 2) * s, -z], i * 3);
        how.set([3000 / r[o + 2], r[o + 7] / 65535, 0.62 + 0.38 * Math.min(1, r[o + 3] / 200), kind], i * 4); if (warm < 0.5) c.lerpColors(blue, white, warm * 2); else c.lerpColors(white, red, warm * 2 - 1);
        tint.set([c.r, c.g, c.b, (kind === RULER ? 22 : kind >= SLOW ? 20 : 10 + 9 * r[o + 6] / 255) * (lite ? 0.92 : 1)], i * 4);
      }
      this.points(at, how, tint, false);
    }
    const warm = new THREE.Color(1, 0.93, 0.85);
    for (const f of place.finds) if (f.line) this.acts.push({ id: f.id, secs: f.line.secs, from: -Math.random() * 6, color: new THREE.Color(...color(f.x, f.y)).lerp(warm, 0.72), line: f.line.y, at: [f.x, f.y, deepAt(d.relief, f.x, f.y)] });
    place.people?.paths?.forEach((path, i) => this.acts.push({ id: i ? `path${i}` : 'mover', secs: 9, from: -i * 1.7, color: new THREE.Color(0.80, 0.90, 1), at: [0, 0, 0], path }));
    const m = this.acts.reduce((s, a) => s + (a.path ? TAIL : 1), 0) || 1; this.high = new Float32Array(m); this.at = new Float32Array(m * 3); this.how = new Float32Array(m * 4); this.tint = new Float32Array(m * 4); this.points(this.at, this.how, this.tint, true); this.update(0);
  }
  private points(at: Float32Array, how: Float32Array, tint: Float32Array, named: boolean) {
    const high = new Float32Array(at.length / 3); for (let i = 0; i < high.length; i++) high[i] = this.e?.flat(at[i * 3], at[i * 3 + 1]) ?? 0; if (named) this.high = high;
    const g = new THREE.BufferGeometry(), m = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcColorFactor,
      uniforms: { uEye: this.u.uEye, uOpen: this.u.uOpen, uFade: this.fade, uAspect: { value: this.d.aspect }, uCam: { value: new THREE.Vector3() }, uCopy: { value: new THREE.Vector4(0, 0, 0, 1) }, uFree: { value: 0 }, uWide: { value: this.e?.B ?? 1 }, uSide: { value: 1 }, uLean: { value: 1 }, uRound: { value: ROUND }, uT: { value: 0 }, uPx: { value: 1 }, uNamed: { value: named ? 1 : 0 }, uOn: { value: -1 }, uFor: { value: named ? 0.16 : 0.9 } } });
    g.setAttribute('position', new THREE.BufferAttribute(at, 3)); g.setAttribute('high', new THREE.BufferAttribute(high, 1)); g.setAttribute('how', new THREE.BufferAttribute(how, 4)); g.setAttribute('tint', new THREE.BufferAttribute(tint, 4)); const p = new THREE.Points(g, m); p.frustumCulled = false; this.mats.push(m); this.all.push(p); this.scene.add(p);
  }
  star(i: number): Star | null { if (!(i >= 0 && i < this.n)) return null; const o = i * WORDS, r = this.rows, wfi = r[o + 8] & 31; return { u: r[o] / 65535, v: r[o + 1] / 65535, hours: r[o + 2] / 3000, kind: r[o + 5], name: wfi ? `RLMCV ${String(wfi).padStart(2, '0')}-${String(r[o + 9] + r[o + 10] * 65536).padStart(6, '0')}` : null, again: r[o + 8] >> 5 }; }
  /** One of them has been reached: its line, from the start. */
  begin(id: string) { const a = this.acts.find((x) => x.id === id); if (a) a.from = this.t; }
  /** How far along its line it is, 0 to 1; or -1. */
  along(id: string | undefined): number { const a = this.acts.find((x) => x.id === id && x.line); return !a ? -1 : this.calm ? this.top(a.line!) / (a.line!.length - 1) : this.part(a); }
  private top(y: number[]) { return y.indexOf(Math.max(...y)); }
  private part(a: Act) { const p = ((this.t - a.from) / a.secs) % 1; return p < 0 ? p + 1 : p; }
  /** calm: for people who would rather nothing moved, each as it was at its brightest. */
  update(dt: number, calm = false) {
    this.calm = calm; this.t += dt; let i = 0; const { at, how, tint } = this, put = (x: number, y: number, z: number, k: number, c: THREE.Color, size: number) => { at[i * 3] = x; at[i * 3 + 1] = y; at[i * 3 + 2] = z; this.high[i] = this.e?.flat(x, y) ?? 0; how[i * 4] = k; tint[i * 4] = c.r; tint[i * 4 + 1] = c.g; tint[i * 4 + 2] = c.b; tint[i * 4 + 3] = size; i++; };
    for (const a of this.acts) {
      const p = this.part(a);
      if (a.line) { const y = a.line, q = calm ? this.top(y) : p * (y.length - 1), j = Math.min(y.length - 2, Math.floor(q)); put(...a.at, 0.10 + 0.0090 * (y[j] + (y[j + 1] - y[j]) * (q - j)), a.color, 200); }
      else if (a.path) { const [u0, v0, u1, v1] = a.path, k = calm ? 1 : Math.min(1, Math.min(p, 1 - p) * 9); for (let n = 0; n < TAIL; n++) { const q = calm ? 1 - n / TAIL : Math.max(0, p - n * 0.028), x = u0 + (u1 - u0) * q, y = v0 + (v1 - v0) * q; put(x, y, deepAt(this.d.relief, x, y), k * (n ? 0.30 * (1 - n / TAIL) ** 2 : 0.85), a.color, n ? 23 : 46); } }
    }
    for (const name of ['position', 'high', 'how', 'tint']) (this.all[this.all.length - 1].geometry.getAttribute(name) as THREE.BufferAttribute).needsUpdate = true;
  }
  /** px: pixels of the drawing to one of the page. */
  draw(r: THREE.WebGLRenderer, c: THREE.PerspectiveCamera, px: number, clock: number, /** The one that has been chosen, if it is one of a crowd: larger. */ on = -1, /** Laid out for flying: how far; the eye in the picture as it was taken; where the copy they are on is from there, and whether it is turned round; and how it leans. */ free: { k: number; from: THREE.Vector3; copy: THREE.Vector4; lean: number } | null = null) { for (const { uniforms: u } of this.mats) { u.uOn.value = on; u.uFree.value = free?.k ?? 0; if (free) { (u.uCam.value as THREE.Vector3).copy(free.from); (u.uCopy.value as THREE.Vector4).copy(free.copy); u.uLean.value = free.lean; } else (u.uCam.value as THREE.Vector3).setFromMatrixPosition(c.matrixWorld); u.uT.value = clock; u.uPx.value = px; } r.render(this.scene, c); }
  dispose() { for (const p of this.all) p.geometry.dispose(); for (const m of this.mats) m.dispose(); }
}
