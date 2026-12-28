/**
 * A planet, drawn by asking of every pixel where its line of sight meets the ground: no edges to
 * count however close it gets, air round the limb, and Saturn's rings in the same breath, each
 * throwing its shadow on the other. Everything in the planet's own radii, from its middle, its
 * north up. The Sun sets the terminator. A little fill keeps the night side legible.
 */
import * as THREE from 'three';
import { slowly } from './maps';

export type Kind = 'earth' | 'moon' | 'mars' | 'gas' | 'ice';
export interface Look {
  kind: Kind;
  /** How much wider it is than tall: 1 less its height by its width. */
  flat?: number;
  map: string;
  /** Its heights, its lights at night, its clouds: files, too. */
  high?: string; night?: string; cloud?: string; bump?: number;
  /** The air round its edge: its colour, and how far it reaches, radii. */
  air?: [number, number, number]; reach?: number;
  rings?: 'saturn' | 'uranus';
  /** Turned so far round, degrees. */
  turn?: number;
  /** Colours a little calmer than the map's, 0 to 1. */
  calm?: number;
}

const VERT = /* glsl */ `uniform vec4 uRect; uniform mat4 uBack; uniform mat3 uIn; varying vec3 vRay;
  void main() { vec2 p = mix(uRect.xy, uRect.zw, uv); vec4 d = uBack * vec4(p, 1., 1.); vRay = uIn * (d.xyz / d.w); gl_Position = vec4(p, 0., 1.); }`;
const FRAG = /* glsl */ `precision highp float; varying vec3 vRay;
  uniform vec3 uFrom, uSun, uAir; uniform float uFlat, uPixel, uReach, uBump, uTurn, uLit, uCalm, uTime, uFine; uniform sampler2D tMap, tHigh, tNight, tCloud, tRing; uniform vec2 uRing;
  const float PI = 3.14159265;
  vec3 lin(vec3 c) { return c * c; }
  float h1(vec3 p) { p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float noise(vec3 x) { vec3 i = floor(x), f = fract(x); f = f * f * (3. - 2. * f); return mix(mix(mix(h1(i), h1(i + vec3(1, 0, 0)), f.x), mix(h1(i + vec3(0, 1, 0)), h1(i + vec3(1, 1, 0)), f.x), f.y), mix(mix(h1(i + vec3(0, 0, 1)), h1(i + vec3(1, 0, 1)), f.x), mix(h1(i + vec3(0, 1, 1)), h1(i + vec3(1, 1, 1)), f.x), f.y), f.z); }
  // Where on its map a point of it is; twice, so that where the map's two ends meet there is no seam.
  vec2 at(vec3 n) { float u = atan(-n.z, n.x) / (2. * PI) + .5 + uTurn, a = fract(u), b = fract(u + .5) - .5; return vec2(fwidth(a) < fwidth(b) + 1e-6 ? a : b, asin(clamp(n.y, -1., 1.)) / PI + .5); }
#ifdef RINGS
  // How much light the rings take at a distance from the middle, and their colour.
  vec4 ring(float r) { float x = (r - uRing.x) / (uRing.y - uRing.x); return x < 0. || x > 1. ? vec4(0.) : texture2D(tRing, vec2(x, .5)); }
#endif
  void main() {
    // (Flattened, it is a ball in a space that is stretched the other way.)
    vec3 S = vec3(1., 1. / (1. - uFlat), 1.), eye = normalize(vRay), o = uFrom * S, d = eye * S; float m = length(d); d /= m;
    vec3 sun = normalize(uSun * S); float b = dot(o, d); vec3 p = o - d * b; float off = length(p), px = uPixel * max(-b, .02), h = 1. - off * off; vec3 n = p - d * sqrt(max(h, 0.));
    float on = b < 0. || dot(o, o) < 1. ? smoothstep(1. + px, 1. - px, off) : 0.; vec3 c = vec3(0.); vec4 res = vec4(0.);
    if (on > 0.) {
      vec3 up = normalize(n * S), g = up; vec2 q = at(n); float mu = clamp(dot(up, -eye), 0., 1.);
#ifdef HIGH
      vec3 E = normalize(vec3(-up.z, 0., up.x) + 1e-5), N = cross(up, -E); vec2 e = vec2(1. / 4096., 1. / 2048.) * max(1., uFine); float w = 1. / max(.12, length(up.xz));
      g = normalize(up - uBump * ((texture2D(tHigh, q + vec2(e.x, 0.)).r - texture2D(tHigh, q - vec2(e.x, 0.)).r) * w * -E + (texture2D(tHigh, q + vec2(0., e.y)).r - texture2D(tHigh, q - vec2(0., e.y)).r) * N) / max(1., uFine));
#endif
      float mu0 = dot(g, uSun), flat0 = dot(up, uSun); vec3 t = lin(texture2D(tMap, q).rgb); t = mix(t, vec3(dot(t, vec3(.3, .55, .15))), uCalm);
#ifdef MOON
      // Dust throws light back where it came from: a full Moon is as bright at its edge as in the middle.
      float k = max(mu0, 0.); c = t * 1.55 * mix(k, 2. * k / (k + mu + .06), .55) * smoothstep(-.02, .05, flat0);
#endif
#ifdef MARS
      float k = max(mu0, 0.); c = t * 1.5 * pow(k, .86) * smoothstep(-.05, .10, flat0); float haze = pow(1. - mu, 3.2) * smoothstep(-.12, .35, flat0); c = mix(c, uAir * .85 * smoothstep(-.1, .6, flat0), haze * .62);
#endif
#ifdef GAS
      // Finer than the map goes: the wind draws everything out along itself.
      if (uFine < 6.) { float a = noise(vec3(n.x, n.y * 5.5, n.z) * 34. + noise(n * vec3(9., 60., 9.)) * 3.), a2 = noise(vec3(n.x, n.y * 4., n.z) * 90. + a * 2.); t *= 1. + (a - .5) * .16 * uLit + (a2 - .5) * .10 * uLit; }
      float k = smoothstep(-.09, .16, flat0) * max(flat0 + .05, 0.); c = t * 1.42 * pow(k, .82) * (.42 + .58 * pow(mu, .55)); c = mix(c, uAir * k, .30 * pow(1. - mu, 3.));
#ifndef RINGS
      // Its night: auroras round both poles, and lightning in the clouds, each flash as wide as a country.
      float night = 1. - smoothstep(-.10, .06, flat0), oval = asin(clamp(up.y, -1., 1.)) * 57.3; float band = (abs(oval) - 70. - 3. * sin(atan(up.z, up.x) + 1.)) / 1.7; oval = exp(-band * band); c += night * oval * vec3(.30, .34, 1.) * (.35 + .9 * noise(vec3(up.xz * 30., uTime * .7))) * .30;
      for (int i = 0; i < 9; i++) { float w = floor(uTime * 1.7 + float(i) * .37), l = fract(uTime * 1.7 + float(i) * .37); vec3 r = vec3(h1(vec3(w, float(i), 1.)), h1(vec3(w, float(i), 2.)), h1(vec3(w, float(i), 3.))) * 2. - 1.; r.y *= .55; r = normalize(r); float a = acos(clamp(dot(up, r), -1., 1.)); c += night * vec3(.62, .74, 1.) * exp(-a * a * 5200.) * exp(-l * 9.) * step(.2, h1(vec3(w, float(i), 4.))) * (.6 + .6 * noise(up * 150.)) * 2.4; }
#endif
#endif
#ifdef ICE
      float k = smoothstep(-.12, .20, flat0) * max(flat0 + .07, 0.); float band = .5 + .5 * sin(n.y * 26. + noise(n * 4.) * 1.6); t *= 1. + (band - .5) * .045 + (noise(vec3(n.x, n.y * 7., n.z) * 16.) - .5) * .05; c = t * 1.5 * pow(k, .85) * (.50 + .50 * pow(mu, .5)); c = mix(c, uAir * k * 1.1, .55 * pow(1. - mu, 2.4));
#endif
#ifdef EARTH
      float k = max(mu0, 0.), day = smoothstep(-.06, .16, flat0), cloud = texture2D(tCloud, q + vec2(uTime * .0004, 0.)).r; cloud = smoothstep(.10, .92, cloud); vec3 half_ = normalize(uSun - eye);
      float sea = smoothstep(.02, .10, t.b - t.r * .9); c = t * 1.5 * k * day + sea * vec3(1., .93, .80) * pow(max(dot(up, half_), 0.), 180.) * 1.1 * day; vec3 white = mix(vec3(1., .62, .38), vec3(1.), smoothstep(0., .34, flat0)) * max(flat0 + .04, 0.) * 1.2; c = mix(c, white, cloud * .92 * day);
      c += lin(texture2D(tNight, q).rgb) * vec3(1.5, 1.15, .72) * 1.5 * (1. - day) * (1. - cloud * .75);
      float air = pow(1. - mu, 2.6); c = mix(c, uAir * 1.15 * smoothstep(-.12, .5, flat0), air * .72 * smoothstep(-.14, .2, flat0));
#endif
#ifdef RINGS
      // The rings' shadow on it.
      float s = -n.y / (sun.y + (sun.y < 0. ? -1e-4 : 1e-4)); if (s > 0.) c *= 1. - .92 * ring(length((n + sun * s).xz)).a;
      // And their light on its night, on the side of them that the Sun is on.
      float lat = up.y * sign(sun.y); c += t * vec3(1., .93, .80) * .085 * max(lat, 0.) * sqrt(max(1. - lat * lat, 0.)) * (1. - smoothstep(-.1, .2, flat0)) * (.35 + .65 * mu);
#endif
      // At closest approach the night side can cover the entire view.
      // Lift the shadows gently without moving the terminator or losing city lights.
      float shadow = 1. - smoothstep(-.18, .06, flat0);
      vec3 fill = t * vec3(.009, .014, .023) * (.5 + .5 * mu);
      fill += uAir * .007 * pow(1. - mu, 3.);
      c += shadow * fill;
      res = vec4(c * uLit, 1.) * on;
    }
    // The air beyond its edge, where the Sun is on it.
    if (uReach > 0. && b < 0.) { float a = exp(-max(off - 1., 0.) / uReach), l = smoothstep(-.22, .42, dot(p / max(off, 1e-6), uSun)); res.rgb += lin(uAir) * a * a * l * .55 * (1. - on) * uLit; }
#ifdef RINGS
    // The rings: across its middle, in front of it on this side, behind it on the other.
    float z = abs(d.y) > 1e-7 ? -o.y / d.y : -1.; if (z > 0.) {
      vec3 w = o + d * z; float r = length(w.xz); vec4 a = ring(r);
      if (a.a > 0.) {
        float hid = on * step(-b - sqrt(max(h, 0.)), z), near = length(w - sun * dot(w, sun)), dark = dot(w, sun) < 0. ? smoothstep(.985, 1.015, near) : 1., same = sun.y * o.y > 0. ? 1. : 0., thin = clamp(a.a / max(abs(d.y), .10), 0., 1.);
        float al = mix(a.a, min(1., thin), .35), bright = mix(.42 * (1. - a.a * .55), 1., same) * (.60 + 1.5 * min(abs(sun.y) * 2., .6)); vec3 col = lin(a.rgb) * bright * 1.18 * mix(.015, 1., dark) * uLit; al *= 1. - hid; res = vec4(res.rgb * (1. - al) + col * al, res.a * (1. - al) + al);
      }
    }
#endif
    if (res.a + dot(res.rgb, vec3(1.)) < .002) discard; res.rgb = pow(1. - exp(-res.rgb * 1.35), vec3(1. / 2.2)); gl_FragColor = res;
  }`;

/** Saturn's rings as they were measured (radii of 60,268 km), and the fine lines of Uranus'. */
function ringed(which: 'saturn' | 'uranus'): { map: THREE.DataTexture; span: [number, number] } {
  const n = 2048, px = new Uint8Array(n * 4), span: [number, number] = which === 'saturn' ? [1.11, 2.35] : [1.55, 2.06]; let s = 77; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const rough = [64, 160, 380, 900].map((m) => Float32Array.from({ length: m + 2 }, rnd)), grain = (x: number, k: number) => { const l = rough[k], q = x * (l.length - 2), i = Math.floor(q), f = q - i; return l[i] + (l[i + 1] - l[i]) * f * f * (3 - 2 * f); }, step = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  for (let i = 0; i < n; i++) {
    const x = i / (n - 1), r = span[0] + (span[1] - span[0]) * x, g = 0.5 * grain(x, 1) + 0.3 * grain(x, 2) + 0.2 * grain(x, 3); let a = 0, c = [0.86, 0.79, 0.68], l = 1;
    if (which === 'uranus') { for (const [at, w, k] of [[1.637, 0.0009, 0.22], [1.652, 0.0009, 0.22], [1.666, 0.0009, 0.24], [1.750, 0.0012, 0.34], [1.787, 0.0012, 0.30], [1.834, 0.0010, 0.22], [1.863, 0.0010, 0.24], [1.900, 0.0012, 0.28], [2.001, 0.0022, 0.60]]) a = Math.max(a, k * step(w * 2, w * 0.4, Math.abs(r - at))); c = [0.34, 0.35, 0.37]; }
    else if (r < 1.239) { a = 0.018 * step(1.11, 1.2, r); l = 0.5; } else if (r < 1.527) { a = 0.07 + 0.16 * step(1.24, 1.52, r) + 0.12 * step(0.62, 0.8, grain(x, 0)); c = [0.60, 0.55, 0.49]; l = 0.72; }
    else if (r < 1.951) { const k = step(1.527, 1.64, r); a = 0.62 + 0.36 * k - (1 - k) * 0.35 * g - 0.10 * k * grain(x, 2); l = 0.80 + 0.22 * k - 0.24 * (g - 0.5); c = [0.92, 0.84, 0.72]; }
    else if (r < 2.027) { a = 0.05 + 0.13 * step(1.958, 1.985, r) * (0.5 + grain(x, 2)); c = [0.62, 0.58, 0.53]; l = 0.8; } else if (r < 2.269) { a = 0.70 - 0.20 * step(2.03, 2.26, r) - 0.10 * (g - 0.5); if (Math.abs(r - 2.2154) < 0.0024) a *= 0.04; if (Math.abs(r - 2.2652) < 0.0010) a *= 0.2; l = 0.86 - 0.14 * (g - 0.5); c = [0.84, 0.78, 0.70]; }
    else if (Math.abs(r - 2.326) < 0.0024) { a = 0.16; }
    for (let k = 0; k < 3; k++) px[i * 4 + k] = Math.min(255, 255 * c[k] * l); px[i * 4 + 3] = 255 * Math.min(1, Math.max(0, a));
  }
  const map = new THREE.DataTexture(px, n, 1); map.magFilter = THREE.LinearFilter; map.minFilter = THREE.LinearMipmapLinearFilter; map.generateMipmaps = true; map.anisotropy = 8; map.needsUpdate = true; return { map, span };
}

const BLANK = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); BLANK.needsUpdate = true;

export class Ball {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private extent: number; private spin = new THREE.Quaternion(); private request: AbortController | null = null;
  private network = 0;
  private missed = new Set<string>();
  /** 0 to 1: how much of it has come up since it loaded. */
  private lit = 0; private there = false;
  constructor(readonly look: Look, north: THREE.Vector3, private readonly lite: boolean) {
    const u: Record<string, THREE.IUniform> = { uRect: { value: new THREE.Vector4(-1, -1, 1, 1) }, uBack: { value: new THREE.Matrix4() }, uIn: { value: new THREE.Matrix3() }, uFrom: { value: new THREE.Vector3() }, uSun: { value: new THREE.Vector3(1, 0, 0) }, uAir: { value: new THREE.Vector3(...(look.air ?? [0, 0, 0])) }, uFlat: { value: look.flat ?? 0 }, uPixel: { value: 1e-3 }, uReach: { value: look.reach ?? 0 }, uBump: { value: look.bump ?? 0 }, uTurn: { value: (look.turn ?? 0) / 360 }, uLit: { value: 0 }, uCalm: { value: look.calm ?? 0 }, uTime: { value: 0 }, uFine: { value: 1 }, tMap: { value: BLANK }, tHigh: { value: BLANK }, tNight: { value: BLANK }, tCloud: { value: BLANK }, tRing: { value: BLANK }, uRing: { value: new THREE.Vector2(1, 2) } };
    const defines: Record<string, string> = { [look.kind.toUpperCase()]: '' }; this.extent = 1 + (look.reach ?? 0) * 7; if (look.high && !lite) defines.HIGH = ''; if (look.rings) { defines.RINGS = ''; const r = ringed(look.rings); u.tRing.value = r.map; (u.uRing.value as THREE.Vector2).set(...r.span); this.extent = r.span[1]; }
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: u, defines, transparent: true, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, toneMapped: false })); this.mesh.frustumCulled = false; this.mesh.visible = false;
    this.spin.setFromUnitVectors(new THREE.Vector3(0, 1, 0), north.clone().normalize());
  }
  /** Its maps, once they are wanted. */
  async load(renderer: THREE.WebGLRenderer, reconnect = false): Promise<void> {
    if (renderer.getContext().isContextLost()) return;
    const fresh = !this.request;
    if (reconnect) this.network++;
    if (!fresh && (!reconnect || !this.missed.size)) return;
    const { signal } = this.request ??= new AbortController();
    const { look, lite } = this, u = this.mesh.material.uniforms;
    const most = ((navigator as { deviceMemory?: number }).deviceMemory ?? 4) < 8 ? 4096 : 8192;
    const bring = async (key: string, url: string): Promise<void> => {
      const network = this.network;
      const small = lite && /\/(earth|moon|mars|jupiter|saturn)\//.test(url);
      try {
        const map = await slowly(renderer, small ? url.replace('.webp', '.lite.webp') : url, most, signal);
        if (signal.aborted) { map.dispose(); return; }
        u[key].value = map;
        if (key === 'tMap') this.there = true;
      } catch (error) {
        if (signal.aborted) return;
        // An old request can finish after the reconnect. Give it one
        // chance on the new connection, without duplicating a live load.
        if (network !== this.network) return bring(key, url);
        if (key === 'tMap') this.drop();
        else this.missed.add(key);
        console.warn('planet', url, error);
      }
    };

    // Cloud, night and height maps can arrive later. Waiting for any of
    // these can leave a perfectly good planet invisible for its whole flyby.
    const wanted = (key: string) => fresh || this.missed.delete(key);
    const ready = fresh ? bring('tMap', look.map) : undefined;
    if (look.high && !lite && wanted('tHigh')) void bring('tHigh', look.high);
    if (look.night && wanted('tNight')) void bring('tNight', look.night);
    if (look.cloud && wanted('tCloud')) void bring('tCloud', look.cloud);
    await ready;
  }
  /** Seen from here. at: from the eye to its middle, in its own radii; sun: which way the Sun is from it; both as the sky lies. */
  see(cam: THREE.PerspectiveCamera, at: THREE.Vector3, sun: THREE.Vector3, high: number, dt: number, time: number): boolean {
    const u = this.mesh.material.uniforms, d = at.length(), E = this.extent; this.lit = Math.min(1, this.lit + (this.there ? dt * 1.4 : 0)); const v = A.copy(at).applyQuaternion(Q.copy(cam.quaternion).invert()), half = (cam.fov * Math.PI) / 360, tall = Math.tan(half), wide = tall * cam.aspect; let shown = this.lit > 0;
    // The part of the screen it can be in.
    const r = u.uRect.value as THREE.Vector4; if (d > E * 1.02) { const a = Math.asin(E / d), off = Math.atan2(Math.hypot(v.x, v.y), -v.z); if (off - a > Math.atan(Math.hypot(tall, wide))) shown = false; if (off + a < 1.35) { const t = Math.tan(off + a) - Math.tan(Math.max(off - a, -1.3)), R = Math.max(t, 2 * Math.tan(a)) * 0.75 / 1 + 4 / high, m = Math.max(1e-6, Math.hypot(v.x, v.y)), mid = (Math.tan(off + a) + Math.tan(off - a)) / 2, x = (v.x / m) * mid, y = (v.y / m) * mid; r.set(Math.max(-1, (x - R) / wide), Math.max(-1, (y - R) / tall), Math.min(1, (x + R) / wide), Math.min(1, (y + R) / tall)); if (r.x >= r.z || r.y >= r.w) shown = false; } else r.set(-1, -1, 1, 1); } else r.set(-1, -1, 1, 1);
    this.mesh.visible = shown; if (!shown) return false; const back = Q.copy(this.spin).invert(); u.uPixel.value = (2 * tall) / high; (u.uBack.value as THREE.Matrix4).copy(cam.projectionMatrixInverse); (u.uIn.value as THREE.Matrix3).setFromMatrix4(M.makeRotationFromQuaternion(Q2.copy(back).multiply(cam.quaternion)));
    (u.uFrom.value as THREE.Vector3).copy(at).negate().applyQuaternion(back); (u.uSun.value as THREE.Vector3).copy(sun).applyQuaternion(back).normalize(); u.uLit.value = this.lit; u.uTime.value = time; u.uFine.value = Math.max(0.5, (u.uPixel.value * Math.max(0.05, d - 1)) / (Math.PI / 2048)); return true;
  }
  /** Gone past: its maps are given back. */
  drop() {
    this.request?.abort();
    this.request = null;
    this.missed.clear();
    this.there = false;
    this.lit = 0;
    const u = this.mesh.material.uniforms;
    for (const key of ['tMap', 'tHigh', 'tNight', 'tCloud']) {
      if (u[key].value !== BLANK) u[key].value.dispose();
      u[key].value = BLANK;
    }
    this.mesh.visible = false;
  }
  dispose() { this.drop(); this.mesh.geometry.dispose(); this.mesh.material.dispose(); }
}
const A = new THREE.Vector3(), Q = new THREE.Quaternion(), Q2 = new THREE.Quaternion(), M = new THREE.Matrix4();
