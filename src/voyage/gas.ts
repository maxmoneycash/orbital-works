/**
 * Gas you can be inside, from one picture.
 *
 * A picture without its stars (`gas`) and a form for it (`form`: how far back
 * the gas sits, how thick it is there, how much of it there is) are read as a
 * volume and marched. Every point of the volume belongs to the line of sight
 * it was photographed along, so seen from where the picture was taken (`eye`)
 * the light adds up to the picture again; from anywhere else it is a place.
 *
 * Lengths are half heights of the picture. The eye sits at z = +eye looking
 * along -z; the picture's plane is z = 0, and further from Earth is more negative.
 */
import * as THREE from 'three';

export interface GasMaps { gas: THREE.Texture; form: THREE.Texture; more: THREE.Texture; aspect: number; lo: number; hi: number; /** The thickest it gets, and whether it thins out both ways (a galaxy) or has a face (a cloud). */ thick: number; soft: number }
export interface GasLook {
  /** How far back Roman's viewpoint is put, half heights. */
  eye: number;
  /** Small-scale billows added where the picture is too coarse to have any, 0 to 1. */
  billow: number;
  /** Thin glow filling the hollows, 0 to 1. */
  haze: number;
}

const VERT = /* glsl */ `
  out vec2 vNdc;
  void main() { vNdc = position.xy; gl_Position = vec4(position.xy, 1., 1.); }`;

const FRAG = /* glsl */ `
  precision highp float; precision highp sampler3D;
  layout(location = 0) out vec4 oLight;   // rgb: light toward the camera, a: what gets through from behind
  layout(location = 1) out vec4 oWhere;   // r: how far off the light comes from, on average
  in vec2 vNdc; uniform vec2 uJit;
  uniform sampler2D tGas, tForm, tMore; uniform sampler3D tNoise;
  uniform mat4 uInvProj, uWorld; uniform vec3 uCam, uSun;
  uniform float uEye, uAspect, uOpen, uBillow, uHaze, uSeed, uFine, uGain, uShade, uDense, uThick, uSoft, uSharp, uNearK, uLoose, uFree, uBroad, uRound; uniform vec2 uRange; uniform sampler2D tNear; uniform vec4 uNear;

  // Where a point of space is in the picture: xy in the picture (y down), z the widening of the view there. Depth grows away from Earth, -z.
  vec3 toPicture(vec3 p) { float s = max((uEye - p.z) / uEye, .02); return vec3(p.x / (uAspect * s) * .5 + .5, .5 - p.y / s * .5, s); }
  float grain(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }
  const mat3 T2 = mat3(.36, .48, -.8, -.8, .6, 0., .48, .64, .6), T3 = mat3(.6, 0., .8, -.64, .6, .48, -.48, -.8, .36);
  vec3 square(vec3 c) { return c * c; }              // the picture's values to light, near enough

  // The picture's light at a point of it; close to a find, from Roman's full-size picture of that part.
  vec3 paint(vec2 uv) {
    vec3 c = texture(tGas, uv, uSharp).rgb; if (uNearK <= 0.) return c;
    vec2 q = (uv - uNear.xy) / uNear.zw; float m = length(q); if (m >= 1.) return c;
    return mix(c, texture(tNear, q * .5 + .5, uSharp).rgb, uNearK * smoothstep(1., .60, m));
  }
  // Roman's picture has straight sides; the cloud has none. As it opens, its edge breaks up and rounds off.
  float coast(vec2 q, float n) { vec2 e = min(q, 1. - q) * vec2(uAspect, 1.) * 2., c = q * 2. - 1.; float m = smoothstep(.02, .34, min(e.x, e.y) + n * .34) * smoothstep(uRound, uRound * .64, length(c) + n * .5); return mix(1., m, uOpen); }
  void main() {
    vec4 h = uInvProj * vec4(vNdc + uJit, 1., 1.); vec3 rd = normalize((uWorld * vec4(normalize(h.xyz / h.w), 0.)).xyz), ro = uCam;
    // Between the nearest gas and the furthest.
    float z0 = -(uRange.x - 1.0 - uThick * 1.5 * uSoft), z1 = -(uRange.y + .25 + uThick * 1.5 * uSoft) * 1.4, t0 = 0., t1 = 13.;
    if (abs(rd.z) > 1e-4) { float a = (z0 - ro.z) / rd.z, b = (z1 - ro.z) / rd.z; t0 = max(t0, min(a, b)); t1 = min(t1, max(a, b)); }
    else if (ro.z > z0 || ro.z < z1) t1 = -1.;
    if (uDense <= 0.) t1 = -1.;                      // a place without gas
    vec3 light = vec3(0.); float through = 1., clear = 1., where = 0., weight = 0.;   // clear: what a star behind it is seen through. A glow that is itself stars hides none.
    float grit = grain(gl_FragCoord.xy + uSeed), t = t0 + .002 + .012 * grit;
    for (int i = 0; i < STEPS; i++) {
      if (t >= t1 || through < .012) break;
      vec3 p = ro + rd * t, q = toPicture(p);
      vec2 out2 = max(-q.xy, q.xy - 1.); float outside = max(out2.x, out2.y);
      if (outside > .02) { t += max(.03, outside * .7 * uAspect); continue; }
      // Where Roman's full-size picture is painted, the picture has all the detail there is: what is made up steps back, and the wall under it is broad and calm.
      vec2 nq = abs(q.xy - uNear.xy) / uNear.zw; float L = uNearK > 0. ? mix(1., uLoose, smoothstep(1.35, .85, length(nq))) : 1.;
      vec4 f = textureLod(tForm, q.xy, (1. - L) * 5.5), m = texture(tMore, q.xy); m.a *= mix(smoothstep(.30, .80, L), 1., uFree);
      float deep = -p.z / q.z, slope = mix(1., f.a, uOpen);
      // Along the line Roman looked, this is Roman's picture and nothing is added. Only from the side do the light and the wall's texture have to be made up.
      float side = 1. - smoothstep(.72, .992, abs(dot(rd, normalize(vec3(p.xy, p.z - uEye)))));
      // And up close, where the picture has no more detail to give.
      side = max(side, .85 * L * smoothstep(1.15, .22, t));

      // Billows: noise with a third dimension, which the picture has not, moves the surface about. n: its value; its slope comes with it.
      vec3 np = vec3(p.xy / q.z, p.z);
      vec4 a1 = texture(tNoise, np * .8) - .5, a2 = texture(tNoise, T2 * np * 2.1 + .37 + a1.yzw * .22) - .5;
      vec4 a3 = texture(tNoise, T3 * np * 5.9 + a2.yzw * .30) - .5;
      a2.yzw = a2.yzw * T2; a3.yzw = a3.yzw * T3;      // slopes back to our axes
      // Folded: rounded heads with creases between them, like the edge of a cloud being eaten by light.
      float fold = abs(a2.x) * 2., fold3 = abs(a3.x) * 2.;
      float move = uBillow * L * (.17 * a1.x + .11 * (.32 - fold) + .035 * (.32 - fold3));

      float back = uOpen * mix(uRange.x, uRange.y, f.r), off = deep - back - move;
      float thick = mix(.010, (.006 + f.g * uThick) * mix(.012, 1., L * L), uOpen), g = off * slope / thick, amount = f.b * 6. * uDense * coast(q.xy, a1.x + a2.x * .5);
      // Dust standing free in front of the wall.
      float off2 = deep - uOpen * mix(uRange.x - .9, uRange.y, m.b) - move * .6, thick2 = mix(.008, mix((.016 + .02 * fold) * mix(.25, 1., L), .008 + .022 * m.a * m.a * mix(.6, 1., L), uFree), uOpen), g2 = off2 / thick2, amount2 = m.a * 5. * uOpen;
      float near2 = m.a > .02 ? max(abs(off2) * .5, thick2 * .3) : 1.;
      float len = clamp(min(abs(off) * slope * .55, near2), max(uFine * thick, t * mix(.0016, .0042, L)), .12);

      if (amount2 > .1 && abs(g2) < 3.) {
        float a = 1. - exp(-amount2 * exp(-g2 * g2) * .5642 / thick2 * len * clamp(1.5 - 2.2 * fold3, .1, 2.));
        vec3 c = square(paint(q.xy + uBillow * a3.yz * .006 * L)) * mix(1., .55 + 1.5 * clamp(a3.y + a2.z + .3, 0., 1.), uShade * side);
        light += through * a * c; where += through * a * t; weight += through * a; through *= 1. - a; clear *= 1. - a;
      }
      if (g > -2.6 && g < 5.) {
        // A face toward us, a body behind it that thins out.
        float body = mix(g < 0. ? exp(-g * g * 1.4) : exp(-g * 1.05), exp(-g * g) * .94, uSoft), dens = amount * .60 * body / thick * slope;
        dens *= mix(1., clamp(1.9 - 2.6 * fold - 1.2 * fold3 * step(g, 1.), .04, 2.), uBillow * L * (.35 + .6 * side));
        float a = 1. - exp(-dens * len);
        // Down a steep wall the picture has only a line of pixels. The wall is read outward instead, further the deeper it goes, so it carries a stretch of the picture and not threads.
        vec2 grad = (m.rg * 2. - 1.); float steep = 1. - slope;
        vec2 uv = q.xy - vec2(grad.x / uAspect, -grad.y) * steep * (deep - back + .12) * .55 * uOpen * side * L + uBillow * L * (a3.yz * (.002 + .006 * side) + a2.yz * .018 * steep * side);
        vec3 c = square(paint(uv)); if (uFree > 0.) c = mix(c, square(textureLod(tGas, uv, uBroad).rgb), uFree * uOpen);      // stars too many to tell apart: a glow, without the picture's threads
        if (m.a > .05) c = mix(c, square(textureLod(tGas, q.xy, 6.).rgb), min(1., m.a * 1.6) * uOpen);
        if (uShade > 0.) {
          // The way the surface faces: the hollow's own slope, and the billows'.
          vec3 nor = normalize(vec3(-grad * steep * 1.6, 1.) + uBillow * L * (a1.yzw * .8 + a2.yzw * sign(a2.x) * 1.9 + a3.yzw * sign(a3.x) * 1.5));
          vec3 toSun = uSun - p; float far = length(toSun), lit = dot(nor, toSun / far) * .5 + .5;
          float shade = .13 + 1.9 * lit * lit * lit + .38 * exp(-far * far * 5.);
          shade *= mix(1., .45 + .8 * (1. - fold), .7 * L);
          c *= mix(1., shade, uShade * (.30 + .70 * side) * mix(.45, 1., L)) * (1. + .35 * side * uShade);
        }
        c *= uGain / (1. - exp(-amount) + .02);
        light += through * a * c; where += through * a * t * (1. - uFree); weight += through * a * (1. - uFree); through *= 1. - a; clear *= 1. - a * (1. - uFree);
      }
      // The hollow in front of a wall holds thin glowing gas: the wall's own colour, blurred.
      if (uHaze > 0. && off < 0. && off > -.8) {
        float ha = 1. - exp(-uHaze * L * .5 * smoothstep(-.8, -.1, off) * len * f.b * 6.);
        light += through * ha * square(textureLod(tGas, q.xy, 6.5).rgb) * 1.3; through *= 1. - ha * .5; clear *= 1. - ha * .5 * (1. - uFree);
      }
      // Uneven steps, different in every pixel: a little grain in place of rings.
      grit = fract(grit + .618034); t += len * (.80 + .40 * grit);
    }
    float grey = dot(light, vec3(.3, .55, .15)); light = max(vec3(0.), mix(vec3(grey), light, 1. + mix(.04, .34, uLoose) * uShade)); light *= mix(1., smoothstep(-.02, .30, grey) * .37 + .80, uShade);
    oLight = vec4(light, clear); oWhere = vec4(weight > .002 ? where / weight : 90., weight, 0., 1.);
  }`;

/**
 * Each frame looks through slightly different spots, fewer than the screen has
 * pixels; this puts the frames together at the screen's own size. What was seen
 * before is found again by where in space it was, and only believed as far as
 * the new frame's neighbourhood allows.
 */
const GATHER = /* glsl */ `
  precision highp float; in vec2 vNdc; out vec4 o; uniform sampler2D tNow, tWhere, tPast; uniform mat4 uInvProj, uWorld, uPast; uniform vec3 uCam; uniform vec2 uPx, uOut, uJit; uniform float uKeep;
  vec4 cubic(vec2 uv) { vec2 sz = 1. / uOut, p = uv * sz - .5, f = fract(p); p = floor(p) + .5; vec2 w0 = f * (-.5 + f * (1. - .5 * f)), w1 = 1. + f * f * (-2.5 + 1.5 * f), w2 = f * (.5 + f * (2. - 1.5 * f)), w3 = f * f * (-.5 + .5 * f), w12 = w1 + w2;
    vec2 a = (p - 1.) * uOut, b = (p + w2 / w12) * uOut, c = (p + 2.) * uOut; float k0 = w12.x * w0.y, k1 = w0.x * w12.y, k2 = w12.x * w12.y, k3 = w3.x * w12.y, k4 = w12.x * w3.y;
    return (texture(tPast, vec2(b.x, a.y)) * k0 + texture(tPast, vec2(a.x, b.y)) * k1 + texture(tPast, b) * k2 + texture(tPast, vec2(c.x, b.y)) * k3 + texture(tPast, vec2(b.x, c.y)) * k4) / (k0 + k1 + k2 + k3 + k4); }
  void main() {
    vec2 uv = vNdc * .5 + .5, g = uv / uPx, mid = floor(g) + .5, at = uJit / uPx * .5, big = uPx / uOut; vec4 now = vec4(0.), m = vec4(0.), s = vec4(0.); float w = 0., far = 60.;
    for (int y = -1; y < 2; y++) for (int x = -1; x < 2; x++) { vec2 c = mid + vec2(x, y), e = (c + at - g) * big; vec4 v = texture(tNow, c * uPx); v.rgb /= 1. + v.rgb; float k = exp(-1.9 * dot(e, e)) + 1e-4; now += v * k; w += k; m += v; s += v * v; far = min(far, texture(tWhere, c * uPx).r); }
    now /= w; m /= 9.; s = sqrt(max(s / 9. - m * m, 0.));
    vec4 h = uInvProj * vec4(vNdc, 1., 1.); vec3 rd = normalize((uWorld * vec4(normalize(h.xyz / h.w), 0.)).xyz); vec4 q = uPast * vec4(uCam + rd * far, 1.); vec2 p = q.xy / q.w * .5 + .5;
    float keep = q.w > 0. && p.x > 0. && p.x < 1. && p.y > 0. && p.y < 1. ? uKeep : 0.;
    if (keep > 0.) { vec4 was = cubic(p); was.rgb = max(was.rgb, 0.); was.rgb /= 1. + was.rgb; now = mix(clamp(was, m - s * 1.6, m + s * 1.6), now, (1. - keep) * clamp(w * 1.5, .12, 1.)); }
    o = vec4(now.rgb / max(1. - now.rgb, .02), now.a);
  }`;

/** Tileable noise with a third dimension: a few octaves, made once. The value, and which way it rises, in one texture. */
export function noiseTexture(n = 56): THREE.Data3DTexture {
  const acc = new Float32Array(n * n * n), out = new Uint8Array(n * n * n * 4);
  let seed = 9; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (const [cells, amp] of [[6, 1], [13, 0.5]] as const) {
    const dir = new Float32Array(cells ** 3 * 3), k = cells / n, s = (x: number) => x * x * x * (x * (x * 6 - 15) + 10);
    for (let i = 0; i < cells ** 3; i++) { const z = rnd() * 2 - 1, a = rnd() * Math.PI * 2, r = Math.sqrt(1 - z * z); dir[i * 3] = r * Math.cos(a); dir[i * 3 + 1] = r * Math.sin(a); dir[i * 3 + 2] = z; }
    const dot = (cx: number, cy: number, cz: number, x: number, y: number, z: number) => { const i = ((cz % cells) * cells * cells + (cy % cells) * cells + (cx % cells)) * 3; return dir[i] * (x - cx) + dir[i + 1] * (y - cy) + dir[i + 2] * (z - cz); };
    for (let z = 0, i = 0; z < n; z++) { const fz = z * k, z0 = Math.floor(fz), tz = s(fz - z0);
      for (let y = 0; y < n; y++) { const fy = y * k, y0 = Math.floor(fy), ty = s(fy - y0);
        for (let x = 0; x < n; x++, i++) { const fx = x * k, x0 = Math.floor(fx), tx = s(fx - x0); let v = 0;
          for (let c = 0; c < 8; c++) { const cx = x0 + (c & 1), cy = y0 + ((c >> 1) & 1), cz = z0 + (c >> 2); v += (c & 1 ? tx : 1 - tx) * (c & 2 ? ty : 1 - ty) * (c & 4 ? tz : 1 - tz) * dot(cx, cy, cz, fx, fy, fz); }
          acc[i] += amp * v;
        } } }
  }
  // Even out the values, so that half of space is on each side of the fold at one half.
  const sorted = Float32Array.from(acc).sort(), at = (v: number) => { let a = 0, b = sorted.length - 1; while (a < b) { const m = (a + b) >> 1; if (sorted[m] < v) a = m + 1; else b = m; } return a / sorted.length; };
  for (let i = 0; i < acc.length; i++) acc[i] = 0.5 * at(acc[i]) + 0.5 * (acc[i] - sorted[0]) / (sorted[sorted.length - 1] - sorted[0]);
  const v = (x: number, y: number, z: number) => acc[((z + n) % n) * n * n + ((y + n) % n) * n + ((x + n) % n)], b8 = (x: number) => Math.max(0, Math.min(255, Math.round(x * 255)));
  for (let z = 0, i = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++, i += 4) {
    out[i] = b8(v(x, y, z)); out[i + 1] = b8(0.5 + (v(x + 1, y, z) - v(x - 1, y, z)) * 1.6); out[i + 2] = b8(0.5 + (v(x, y + 1, z) - v(x, y - 1, z)) * 1.6); out[i + 3] = b8(0.5 + (v(x, y, z + 1) - v(x, y, z - 1)) * 1.6);
  }
  const t = new THREE.Data3DTexture(out, n, n, n);
  t.format = THREE.RGBAFormat; t.minFilter = t.magFilter = THREE.LinearFilter; t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping; t.unpackAlignment = 1; t.needsUpdate = true;
  return t;
}

export class Gas {
  readonly target: THREE.WebGLRenderTarget;
  private scene = new THREE.Scene();
  private cam = new THREE.Camera();
  readonly mat: THREE.RawShaderMaterial;
  private noise = noiseTexture();
  /** The gathered light, for whoever draws it. */
  readonly light: THREE.IUniform<THREE.Texture>;
  private two: THREE.WebGLRenderTarget[]; private flip = 0; private n = 0; private gather: THREE.RawShaderMaterial; private pass = new THREE.Scene(); private kept = 0;

  constructor(steps: number) {
    this.target = new THREE.WebGLRenderTarget(4, 4, { count: 2, type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.mat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: 'in vec3 position;' + VERT, fragmentShader: FRAG, defines: { STEPS: steps }, depthTest: false, depthWrite: false,
      uniforms: { tGas: { value: null }, tForm: { value: null }, tMore: { value: null }, tNoise: { value: this.noise }, uInvProj: { value: new THREE.Matrix4() }, uWorld: { value: new THREE.Matrix4() }, uCam: { value: new THREE.Vector3() }, uEye: { value: 2.4 }, uAspect: { value: 1 }, uOpen: { value: 1 }, uBillow: { value: 0 }, uHaze: { value: 0 }, uSeed: { value: 0 }, uFine: { value: 0.4 }, uGain: { value: 1 }, uShade: { value: 0 }, uDense: { value: 1 }, uSun: { value: new THREE.Vector3(0, 0, 0.1) }, uJit: { value: new THREE.Vector2() }, uSharp: { value: 0 }, tNear: { value: null }, uNear: { value: new THREE.Vector4(0.5, 0.5, 0.1, 0.1) }, uNearK: { value: 0 }, uLoose: { value: 1 }, uFree: { value: 0 }, uBroad: { value: 4.6 }, uRound: { value: 1.34 }, uThick: { value: 0.2 }, uSoft: { value: 0 }, uRange: { value: new THREE.Vector2(-0.5, 0.8) } },
    });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    const m = new THREE.Mesh(g, this.mat); m.frustumCulled = false; this.scene.add(m);
    this.two = [0, 1].map(() => new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter })); this.light = { value: this.two[0].texture };
    const u = this.mat.uniforms; this.gather = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: 'in vec3 position;' + VERT, fragmentShader: GATHER, depthTest: false, depthWrite: false, uniforms: { tNow: { value: this.target.textures[0] }, tWhere: { value: this.target.textures[1] }, tPast: { value: null }, uInvProj: u.uInvProj, uWorld: u.uWorld, uCam: u.uCam, uJit: u.uJit, uPast: { value: new THREE.Matrix4() }, uPx: { value: new THREE.Vector2(1, 1) }, uOut: { value: new THREE.Vector2(1, 1) }, uKeep: { value: 0 } } });
    const p = new THREE.Mesh(g, this.gather); p.frustumCulled = false; this.pass.add(p);
  }
  use(m: GasMaps) { const u = this.mat.uniforms; u.tGas.value = m.gas; u.tForm.value = m.form; u.tMore.value = m.more; u.uAspect.value = m.aspect; u.uRange.value.set(m.lo, m.hi); u.uThick.value = m.thick; u.uSoft.value = m.soft; this.forget(); }
  /** The next frame starts afresh: a cut, or a different place. */
  forget() { this.kept = 0; }
/** The screen, in pixels, and what share of them is looked through each frame. */
  size(W: number, H: number, k: number) { const n = (x: number) => Math.max(2, Math.round(x)), w = n(W * k), h = n(H * k), g = this.gather.uniforms; this.target.setSize(w, h); for (const t of this.two) if (t.width !== n(W) || t.height !== n(H)) { t.setSize(n(W), n(H)); this.forget(); } g.uPx.value.set(1 / w, 1 / h); g.uOut.value.set(1 / n(W), 1 / n(H)); this.mat.uniforms.uSharp.value = Math.log2(k) - 0.35; }
  draw(r: THREE.WebGLRenderer, c: THREE.PerspectiveCamera) {
    const u = this.mat.uniforms; u.uInvProj.value.copy(c.projectionMatrixInverse); u.uWorld.value.copy(c.matrixWorld); u.uCam.value.setFromMatrixPosition(c.matrixWorld);
    // A different spot in the pixel, and a different start along the ray, every frame.
    const g = this.gather.uniforms, n = (this.n = (this.n + 1) % 32), halton = (i: number, b: number) => { let f = 1, x = 0; while (i > 0) { f /= b; x += f * (i % b); i = Math.floor(i / b); } return x - 0.5; };
    u.uJit.value.set(halton(n + 1, 2) * 2 * g.uPx.value.x, halton(n + 1, 3) * 2 * g.uPx.value.y); u.uSeed.value = n * 5.588238;
    r.setRenderTarget(this.target); r.render(this.scene, this.cam);
    const past = this.two[this.flip], next = this.two[(this.flip = 1 - this.flip)]; g.tPast.value = past.texture; g.uKeep.value = this.kept ? Math.min(0.92, this.kept / (this.kept + 1)) : 0; this.kept++;
    r.setRenderTarget(next); r.render(this.pass, this.cam); r.setRenderTarget(null); this.light.value = next.texture; g.uPast.value.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse);
  }
  dispose() { this.target.dispose(); for (const t of this.two) t.dispose(); this.gather.dispose(); this.mat.dispose(); this.noise.dispose(); }
}
