/**
 * The science stage: what Roman will see, drawn over the 3D scene.
 *
 * Act III of the story (and the coronagraph's window in Act II) is pictures,
 * not hardware: NASA's first-photons frame, its simulations of Andromeda, the
 * Galactic bulge and a deep field, and three pieces of physics drawn from
 * their equations: a microlensing event, the cosmic web, and a coronagraph's
 * dark hole. Like the rest of the story, every frame is a pure function of
 * the scroll position `t`: scrolling back plays it in reverse, and a
 * recording steps it exactly.
 *
 * Two canvases: WebGL for the imagery (one full-screen quad whose shader is
 * chosen per scene, and a point cloud for the web), and 2D on top of it for
 * the annotations, so text and outlines stay crisp.
 */
import * as THREE from 'three';
import { CHAPTERS } from '../../scene/roman-story';
import { LENS, A_PLANET, A_STAR } from './lens-curve';
import { M31_CHIPS, M31_HUBBLE, M31_FOCUS } from './sky-data';

const BASE = import.meta.env.BASE_URL;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (x: number) => { const k = clamp01(x); return k * k * k * (k * (k * 6 - 15) + 10); };
const r = (t: number, a: number, b: number) => smooth((t - a) / (b - a));
const span = (t: number, a: number, b: number, c: number, d: number) => r(t, a, b) * (1 - r(t, c, d));
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
/** Zoom moves in log space, so a long pull-back keeps its pace. */
const lmix = (a: number, b: number, k: number) => Math.exp(Math.log(a) + (Math.log(b) - Math.log(a)) * k);
/** Progress through a chapter, 0 … 1. */
const prog = (t: number, id: keyof typeof CHAPTERS) => { const [a, b] = CHAPTERS[id]; return (t - a) / (b - a); };

export interface Rect { x: number; y: number; w: number; h: number }
interface Img { tex: THREE.Texture | null; w: number; h: number; url: string; loading?: Promise<void> }

/** Image pixels to screen pixels for an image shown at `zoom` × "contain" (or "cover") in `frame`, centred on (cx, cy) in its UV. */
export interface ImageView { cx: number; cy: number; zoom: number; cover?: boolean }
function mapper(img: { w: number; h: number }, f: Rect, v: ImageView) {
  const base = v.cover ? Math.max(f.w / img.w, f.h / img.h) : Math.min(f.w / img.w, f.h / img.h);
  const k = base * v.zoom;
  const fx = f.x + f.w / 2, fy = f.y + f.h / 2;
  return {
    k, fx, fy,
    x: (u: number) => fx + (u - v.cx) * img.w * k,
    y: (w: number) => fy + (w - v.cy) * img.h * k,
  };
}

/* ------------------------------------------------------------- shaders -- */

const VERT = `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

/** Shared: grain and a soft vignette, so the imagery reads as a photograph on a screen, not a texture. */
const FINISH = `
  float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
  vec3 finish(vec3 c, vec2 px, vec2 size, float seed) {
    vec2 q = px / size - 0.5;
    c *= 1.0 - dot(q, q) * 0.55;
    c += (hash12(px + seed * 113.0) - 0.5) * 0.028;
    return c;
  }`;

/** An image, mapped by ImageView, with an optional reveal sweep and twinkle. */
const IMAGE_FRAG = `
  uniform sampler2D uTex; uniform vec2 uSize; uniform vec2 uImg; uniform vec4 uMap; uniform vec2 uCenter;
  uniform float uAlpha, uSweep, uSeed, uTwinkle, uFrame, uGain; uniform vec2 uFade;
  varying vec2 vUv;
  ${FINISH}
  void main() {
    vec2 px = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y);
    vec2 ip = uCenter + (px - uMap.xy) / uMap.z;
    vec2 uv = ip / uImg;
    vec3 c = vec3(0.0);
    if (uv.x >= 0.0 && uv.y >= 0.0 && uv.x <= 1.0 && uv.y <= 1.0) {
      c = texture2D(uTex, uv).rgb * uGain;
      // Frame to frame, stars flicker a little: each 12-minute frame a new draw.
      if (uTwinkle > 0.0) {
        float n = hash12(floor(uv * uImg / 3.0) + uFrame * 17.0);
        c *= 1.0 + (n - 0.5) * uTwinkle * smoothstep(0.25, 0.9, max(c.r, max(c.g, c.b)));
      }
      // The readout: the frame appears behind a sweeping line.
      if (uSweep < 1.0) {
        float d = uv.y - uSweep;
        c *= step(d, 0.0);
        c += vec3(0.55, 0.75, 1.0) * exp(-d * d * 9000.0) * 0.6 * step(0.001, uSweep);
      }
    }
    c *= uFade.y > uFade.x ? smoothstep(uFade.x, uFade.y, px.x) : 1.0;
    gl_FragColor = vec4(finish(c, px, uSize, uSeed) * uAlpha, uAlpha);
  }`;

/**
 * Microlensing, from the lens equation. In Einstein radii, an image-plane
 * point θ sees the source plane at
 *   β = θ − m₁θ/|θ|² − m₂(θ − θp)/|θ − θp|²
 * for a star (m₁) and its planet (m₂ at θp). The background is the bulge
 * field, sampled at β; the source star is drawn there too. Surface brightness
 * is conserved, so the stretched images are brighter in total, as the
 * curve below says. (The source star is drawn larger than life, to be seen.)
 */
const LENS_FRAG = `
  uniform sampler2D uTex; uniform vec2 uSize; uniform vec2 uLens; uniform float uRE; uniform float uQ; uniform float uS;
  uniform vec2 uSrc; uniform float uRho; uniform float uAlpha; uniform float uSeed; uniform vec2 uRot;
  uniform vec2 uSky; uniform float uSkyScale; uniform float uPlanet; uniform float uRing;
  varying vec2 vUv;
  ${FINISH}
  vec2 rot(vec2 v, vec2 cs) { return vec2(cs.x * v.x - cs.y * v.y, cs.y * v.x + cs.x * v.y); }
  void main() {
    vec2 px = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y);
    // Screen to Einstein radii, turned so the source's track runs left to right.
    vec2 th = rot((px - uLens) / uRE * vec2(1.0, -1.0), uRot);
    float m1 = 1.0 / (1.0 + uQ), m2 = uQ / (1.0 + uQ);
    vec2 tp = vec2(uS, 0.0);
    vec2 d = th - tp;
    vec2 b = th - m1 * th / max(dot(th, th), 1e-6) - m2 * d / max(dot(d, d), 1e-8);
    // The sky behind: the bulge field, moving with the source.
    vec2 sky = uSky + (b - uSrc) * uSkyScale;
    vec3 c = texture2D(uTex, fract(sky)).rgb * 0.42;
    // The source star, a warm disc at β = uSrc.
    float ds = length(b - uSrc) / uRho;
    c += vec3(1.0, 0.86, 0.62) * (1.0 - smoothstep(0.6, 1.0, ds)) * 3.0;
    // The lens star itself, a dim red dwarf, and the planet's place.
    float dl = length(th) * uRE;
    c += vec3(1.0, 0.42, 0.25) * exp(-dl * dl / 18.0) * 0.9;
    float dp = length(th - tp) * uRE;
    c += vec3(0.6, 0.85, 1.0) * exp(-dp * dp / 6.0) * 0.8 * uPlanet;
    // The Einstein ring's radius, faintly, while the words point at it.
    float ring = abs(length(th) - 1.0) * uRE;
    c += vec3(0.27, 1.0, 0.27) * exp(-ring * ring / 2.0) * 0.18 * uRing;
    gl_FragColor = vec4(finish(c, px, uSize, uSeed) * uAlpha, uAlpha);
  }`;

/**
 * A coronagraph's view of a star, in λ/D, on a log scale (it spans ten
 * decades). The star: an Airy core and rings plus a halo of speckles from
 * imperfect optics. The focal-plane mask takes out the core; the two
 * deformable mirrors then flatten the speckles in an annulus (the dark
 * hole, 3–9 λ/D), where a planet ten million times fainter can show.
 */
const CORO_FRAG = `
  uniform vec2 uSize; uniform vec2 uC; uniform float uR; uniform float uScale; uniform float uMask; uniform float uHole;
  uniform float uPlanet; uniform float uAlpha; uniform float uSeed;
  varying vec2 vUv;
  ${FINISH}
  // The Airy pattern; across a 10% band its rings wash out with distance, leaving the envelope.
  float airy(float r) {
    float x = 3.14159 * max(r, 1e-3);
    if (x < 3.0) { float j1 = x * 0.5 - x * x * x / 16.0 + x * x * x * x * x / 384.0; float a = 2.0 * j1 / x; return a * a; }
    float env = 8.0 / (3.14159 * x * x * x);
    float c = cos(x - 2.356); c *= c;
    return env * mix(0.5, c, exp(-r * r / 70.0));
  }
  vec3 ramp(float v) {
    // A detector's display: black, ember, amber, white.
    vec3 a = vec3(0.0), b = vec3(0.36, 0.07, 0.03), c = vec3(0.92, 0.4, 0.08), d = vec3(1.0, 0.82, 0.42), e = vec3(1.0, 0.98, 0.92);
    return v < 0.2 ? mix(a, b, v / 0.2) : v < 0.45 ? mix(b, c, (v - 0.2) / 0.25) : v < 0.75 ? mix(c, d, (v - 0.45) / 0.3) : mix(d, e, (v - 0.75) / 0.25);
  }
  void main() {
    vec2 px = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y);
    vec2 q = (px - uC) / uScale;      // λ/D
    float r = length(q);
    float inside = 1.0 - smoothstep(uR / uScale - 0.15, uR / uScale, r);
    if (inside <= 0.0) { gl_FragColor = vec4(0.0); return; }
    // The mask and Lyot stop take out the star's diffraction, core and rings;
    // what the optics' small errors scatter (speckles) mostly remains.
    float core = airy(r) * pow(3e-4, uMask);
    // Speckles are interference: light the optics' small errors scatter, summed
    // over spatial frequencies the pupil passes, so each grain is about λ/D.
    vec2 E = vec2(0.0);
    for (int i = 0; i < 40; i++) {
      float fi = float(i);
      float a = fi * 2.39996;
      vec2 k = vec2(cos(a), sin(a)) * (0.6 + 2.5 * fract(fi * 0.6180339));
      float ph = dot(k, q) + fi * 1.7 + hash12(vec2(fi, 3.0)) * 6.283;
      E += vec2(cos(ph), sin(ph));
    }
    float s = dot(E, E) / 40.0;
    float halo = s * 1.4e-5 / (1.0 + pow(r / 2.0, 3.0)) * pow(0.4, uMask);
    // The deformable mirrors cancel those speckles in an annulus: the dark hole.
    float hole = uHole * smoothstep(2.6, 3.2, r) * (1.0 - smoothstep(8.6, 9.4, r));
    // Suppression works in decades, so it is eased in log space.
    halo *= pow(1e-3, hole);
    core *= pow(1e-2, hole);
    vec2 pp = q - vec2(4.6, 3.9);
    float planet = 1e-7 * exp(-dot(pp, pp) / 0.32) * uPlanet;
    float I = core + halo + planet + 1e-11;
    float v = clamp((log(I) / log(10.0) + 10.0) / 8.0, 0.0, 1.0);
    vec3 c = ramp(v);
    // The window's rim.
    float rim = abs(r - uR / uScale) * uScale;
    c += vec3(0.85) * exp(-rim * rim / 1.2) * 0.35;
    gl_FragColor = vec4(finish(c, px, uSize, uSeed) * uAlpha * inside, uAlpha * inside);
  }`;

/* ---------------------------------------------------------- the web ---- */

/**
 * The cosmic web, generated: knots where filaments meet, filaments between
 * neighbouring knots, sheets of field galaxies between. Seeded, so it is the
 * same web on every load. Colour runs with distance as redshift would.
 */
function makeWeb(n: number): THREE.Points {
  let seed = 1234567;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const gauss = () => { const u = Math.max(1e-9, rnd()), v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(6.2832 * v); };
  const BOX = 60, DEPTH = 260;
  const knots: THREE.Vector3[] = [];
  for (let i = 0; i < 170; i++) knots.push(new THREE.Vector3((rnd() - 0.5) * BOX * 2, (rnd() - 0.5) * BOX * 1.3, -rnd() * DEPTH));
  const edges: [number, number][] = [];
  knots.forEach((k, i) => {
    const near = knots.map((o, j) => [j, o.distanceToSquared(k)] as [number, number]).filter(([j]) => j !== i).sort((a, b) => a[1] - b[1]).slice(0, 3);
    for (const [j] of near) if (i < j) edges.push([i, j]);
  });
  const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), size = new Float32Array(n), phase = new Float32Array(n);
  const c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const kind = rnd();
    let p: THREE.Vector3;
    if (kind < 0.18) {
      const k = knots[Math.floor(rnd() * knots.length)];
      p = k.clone().add(new THREE.Vector3(gauss(), gauss(), gauss()).multiplyScalar(1.6));
    } else if (kind < 0.85) {
      const [a, b] = edges[Math.floor(rnd() * edges.length)];
      p = knots[a].clone().lerp(knots[b], rnd()).add(new THREE.Vector3(gauss(), gauss(), gauss()).multiplyScalar(0.9));
    } else {
      p = new THREE.Vector3((rnd() - 0.5) * BOX * 2.2, (rnd() - 0.5) * BOX * 1.5, -rnd() * DEPTH);
    }
    pos.set([p.x, p.y, p.z], i * 3);
    const z = clamp01(-p.z / DEPTH);
    // Near: blue-white; far: amber, as their light stretches.
    c.setRGB(mix(0.72, 1.0, z), mix(0.84, 0.6, z), mix(1.0, 0.34, z));
    col.set([c.r, c.g, c.b], i * 3);
    size[i] = 0.5 + Math.pow(rnd(), 5) * 3.2;
    phase[i] = rnd();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  g.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true,
    uniforms: { uScale: { value: 300 }, uAlpha: { value: 1 }, uFlash: { value: new THREE.Vector4(0, 0, 0, 0) }, uFlashAmt: { value: 0 } },
    vertexShader: `
      attribute float aSize; attribute float aPhase; uniform float uScale; uniform vec4 uFlash; uniform float uFlashAmt;
      varying vec3 vC; varying float vA;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float d = -mv.z;
        vC = color;
        float fl = uFlashAmt * exp(-distance(position, uFlash.xyz) * 6.0);
        vC += vec3(0.9, 0.95, 1.0) * fl * 6.0;
        vA = smoothstep(0.5, 6.0, d) * (1.0 - smoothstep(150.0, 260.0, d));
        gl_PointSize = clamp(0.13 * aSize * uScale / d * (1.0 + fl * 10.0), 1.4, 40.0);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform float uAlpha; varying vec3 vC; varying float vA;
      void main() {
        vec2 p = gl_PointCoord - 0.5;
        float a = exp(-dot(p, p) * 18.0);
        gl_FragColor = vec4(vC * a * vA * uAlpha * 1.15, 1.0);
      }`,
  });
  const pts = new THREE.Points(g, m);
  pts.frustumCulled = false;
  return pts;
}

/* -------------------------------------------------------------- stage -- */

export interface StageLayout { width: number; height: number; dpr: number; mobile: boolean }

export class ScienceStage {
  private renderer: THREE.WebGLRenderer;
  private ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private quadScene = new THREE.Scene();
  private quad: THREE.Mesh;
  private backdropScene = new THREE.Scene();
  private backdrop: THREE.Mesh;
  private imageMat: THREE.ShaderMaterial;
  private lensMat: THREE.ShaderMaterial;
  private coroMat: THREE.ShaderMaterial;
  private webScene = new THREE.Scene();
  private webCam = new THREE.PerspectiveCamera(55, 1, 0.1, 400);
  private web: THREE.Points | null = null;
  private ann: CanvasRenderingContext2D;
  private imgs: Record<'first' | 'm31' | 'bulge' | 'deep', Img> = {
    first: { tex: null, w: 2048, h: 2048, url: `${BASE}roman/first-light.webp` },
    m31: { tex: null, w: 3072, h: 1890, url: `${BASE}roman/andromeda.webp` },
    bulge: { tex: null, w: 1536, h: 1536, url: `${BASE}roman/bulge.webp` },
    deep: { tex: null, w: 2048, h: 2048, url: `${BASE}roman/deep-field.webp` },
  };
  private loader = new THREE.TextureLoader();
  private layout: StageLayout = { width: 1, height: 1, dpr: 1, mobile: false };
  private mobileWeb: boolean;
  /** What the annotations need from the last frame. */
  ready = false;

  constructor(private gl: HTMLCanvasElement, annotations: HTMLCanvasElement, mobile: boolean) {
    this.renderer = new THREE.WebGLRenderer({ canvas: gl, alpha: true, antialias: false, premultipliedAlpha: true, preserveDrawingBuffer: false });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.autoClear = false;
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.ann = annotations.getContext('2d')!;
    const uni = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { value: v }]));
    // Every layer is premultiplied and composited over what is under it, so
    // scenes cross-fade at their seams and the stage fades over the 3D.
    const over = { transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor } as const;
    this.backdrop = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      vertexShader: VERT, depthTest: false, depthWrite: false, ...over,
      uniforms: { uAlpha: { value: 1 } },
      fragmentShader: 'uniform float uAlpha; void main() { gl_FragColor = vec4(0.0, 0.0, 0.0, uAlpha); }',
    }));
    this.backdrop.frustumCulled = false;
    this.backdropScene.add(this.backdrop);
    this.imageMat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: IMAGE_FRAG, depthTest: false, depthWrite: false, ...over,
      uniforms: uni({ uTex: null, uSize: new THREE.Vector2(), uImg: new THREE.Vector2(), uMap: new THREE.Vector4(), uCenter: new THREE.Vector2(), uAlpha: 1, uSweep: 1, uSeed: 0, uTwinkle: 0, uFrame: 0, uGain: 1, uFade: new THREE.Vector2() }),
    });
    this.lensMat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: LENS_FRAG, depthTest: false, depthWrite: false, ...over,
      uniforms: uni({ uTex: null, uSize: new THREE.Vector2(), uLens: new THREE.Vector2(), uRE: 100, uQ: LENS.q, uS: LENS.s, uSrc: new THREE.Vector2(), uRho: LENS.rho * 6,
        uAlpha: 1, uSeed: 0, uRot: new THREE.Vector2(1, 0), uSky: new THREE.Vector2(0.5, 0.5), uSkyScale: 0.12, uPlanet: 0, uRing: 0 }),
    });
    this.coroMat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: CORO_FRAG, depthTest: false, depthWrite: false, ...over,
      uniforms: uni({ uSize: new THREE.Vector2(), uC: new THREE.Vector2(), uR: 100, uScale: 10, uMask: 0, uHole: 0, uPlanet: 0, uAlpha: 0, uSeed: 0 }),
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.imageMat);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
    this.mobileWeb = mobile;
  }

  /** Fetch the pictures a chapter or two ahead, so none pops in. */
  private need(key: keyof ScienceStage['imgs']) {
    const im = this.imgs[key];
    if (im.tex || im.loading) return;
    im.loading = this.loader.loadAsync(im.url).then((tex) => {
      tex.colorSpace = THREE.NoColorSpace;
      tex.flipY = false;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.anisotropy = 4;
      if (key === 'bulge') tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.needsUpdate = true;
      im.tex = tex;
    }).catch(() => { im.loading = undefined; });
  }

  /** Preload everything the stage will show (called as the story nears Act III). */
  preload() { (Object.keys(this.imgs) as (keyof ScienceStage['imgs'])[]).forEach((k) => this.need(k)); }

  /** True once every picture is in (the recorder waits for it). */
  get loaded() { return Object.values(this.imgs).every((i) => !!i.tex); }

  resize(l: StageLayout) {
    this.layout = l;
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(Math.round(l.width * l.dpr), Math.round(l.height * l.dpr), false);
    const a = this.ann.canvas;
    a.width = Math.round(l.width * l.dpr);
    a.height = Math.round(l.height * l.dpr);
  }

  /** Where the pictures sit: right of the words on a wide screen, above them on a phone. In device px. */
  frame(): Rect {
    const { width: W, height: H, dpr, mobile } = this.layout;
    if (mobile || W / H < 0.9) return { x: 0, y: 0, w: W * dpr, h: H * 0.6 * dpr };
    const left = W * 0.34;
    return { x: left * dpr, y: 0, w: (W - left) * dpr, h: H * dpr };
  }

  /** Draw the stage at story position `t`; `cover` is how far it covers the 3D scene. Returns whether anything was drawn. */
  render(t: number, cover: number): boolean {
    const { width: W, height: H, dpr } = this.layout;
    const S = new THREE.Vector2(W * dpr, H * dpr);
    const g = this.ann;
    if (t > CHAPTERS.image[0]) this.preload();
    const coro = this.coroWindow(t);
    if (cover <= 0.001 && coro <= 0.001) {
      if (this.drawn) { g.clearRect(0, 0, g.canvas.width, g.canvas.height); this.renderer.clear(); this.drawn = false; }
      return false;
    }
    this.drawn = true;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, g.canvas.width, g.canvas.height);
    const seed = Math.floor(t * 60);
    const f = this.frame();
    this.renderer.clear();

    if (cover > 0.001) {
      // Black under every scene, as far as the stage covers the 3D.
      ((this.backdrop.material as THREE.ShaderMaterial).uniforms.uAlpha.value = cover);
      this.renderer.autoClear = false;
      this.renderer.render(this.backdropScene, this.ortho);
      // Which picture: each scene owns its chapter and cross-fades at the seams.
      const scenes: [number, () => void][] = [
        [span(t, 16.75, 17.05, 17.85, 18.1), () => this.drawFirst(t, f, S, seed)],
        [span(t, 17.9, 18.15, 19.7, 19.95), () => this.drawM31(t, f, S, seed)],
        [span(t, 19.75, 20.0, 21.15, 21.35), () => this.drawBulge(t, f, S, seed)],
        [span(t, 21.15, 21.4, 23.1, 23.35), () => this.drawLens(t, f, S, seed)],
        [span(t, 23.1, 23.4, 25.1, 25.35), () => this.drawWeb(t, f, S)],
        [span(t, 25.1, 25.35, 26.45, 26.8), () => this.drawDeep(t, f, S, seed)],
      ];
      for (const [a, draw] of scenes) {
        if (a <= 0.002) continue;
        this.alpha = a;
        draw();
      }
    }
    if (coro > 0.001) this.drawCoro(t, coro, S, seed);
    g.globalAlpha = 1;
    return true;
  }

  private alpha = 1;
  private drawn = true;

  /* --------------------------------------------------------- the scenes -- */

  private drawImage(key: keyof ScienceStage['imgs'], v: ImageView, f: Rect, S: THREE.Vector2, seed: number, extra: Record<string, number> = {}) {
    this.need(key);
    const im = this.imgs[key];
    if (!im.tex) return null;
    const m = mapper(im, f, v);
    const u = this.imageMat.uniforms;
    u.uTex.value = im.tex;
    u.uSize.value.copy(S);
    u.uImg.value.set(im.w, im.h);
    u.uMap.value.set(m.fx, m.fy, m.k, 0);
    u.uCenter.value.set(v.cx * im.w, v.cy * im.h);
    u.uAlpha.value = this.alpha;
    u.uSweep.value = extra.sweep ?? 1;
    u.uSeed.value = seed;
    u.uTwinkle.value = extra.twinkle ?? 0;
    u.uFrame.value = extra.frame ?? 0;
    u.uGain.value = extra.gain ?? 1;
    // On a wide screen the picture fades in from its frame's left edge, under the words.
    if (!this.layout.mobile && f.x > 0) u.uFade.value.set(f.x - f.w * 0.04, f.x + f.w * 0.22); else u.uFade.value.set(0, 0);
    this.quad.material = this.imageMat;
    this.renderer.render(this.quadScene, this.ortho);
    return { m, im };
  }

  /** First photons: the real test frame, read out, then in on one star. */
  private drawFirst(t: number, f: Rect, S: THREE.Vector2, seed: number) {
    const p = prog(t, 'first');
    const sweep = r(p, 0.02, 0.38);
    const k = r(p, 0.5, 0.98);
    const v: ImageView = { cx: mix(0.5, M31_FOCUS.firstInset[0], k), cy: mix(0.5, M31_FOCUS.firstInset[1], k), zoom: lmix(1.02, 3.3, k) };
    const d = this.drawImage('first', v, f, S, seed, { sweep: sweep >= 0.999 ? 1 : sweep });
    if (!d) return;
    const g = this.ann;
    g.globalAlpha = this.alpha * span(p, 0.7, 0.8, 1.2, 1.3);
    // On the donut's ring, up and to the right of its centre.
    const x = d.m.x(M31_FOCUS.firstInset[0]), y = d.m.y(M31_FOCUS.firstInset[1]);
    const h = 0.12 * d.im.w * d.m.k;
    this.callout(x + h * 0.5, y - h * 0.5, x + h * 1.1, y - h * 1.0, 'One star, far from focus', 'the dark centre is the secondary mirror’s shadow');
  }

  /** Andromeda: one Hubble infrared field, then the 218 that fill one Roman pointing. */
  private drawM31(t: number, f: Rect, S: THREE.Vector2, seed: number) {
    const p = prog(t, 'fov');
    const out = r(p, 0.22, 0.62);
    const hb = M31_HUBBLE;
    const v: ImageView = { cx: mix(hb.cx, 0.5, out), cy: mix(hb.cy, 0.5, out), zoom: lmix(6.2, 1.04, out) };
    const d = this.drawImage('m31', v, f, S, seed);
    if (!d) return;
    const g = this.ann, m = d.m, dpr = this.layout.dpr;
    const hw = hb.w, hh = hb.h;
    // The one Hubble field, drawn on.
    const one = r(p, 0.04, 0.2);
    g.globalAlpha = this.alpha * (1 - r(p, 0.66, 0.78));
    g.strokeStyle = 'rgba(255,196,92,0.95)';
    g.lineWidth = 1.5 * dpr;
    this.drawBox(m.x(hb.cx - hw / 2), m.y(hb.cy - hh / 2), hw * d.im.w * m.k, hh * d.im.h * m.k, one);
    if (one > 0.5) this.tag(m.x(hb.cx - hw / 2), m.y(hb.cy - hh / 2) - 10 * dpr, 'Hubble’s infrared camera', 'rgba(255,196,92,0.95)', clamp01(one * 2 - 1));
    // Tiling: Hubble fields fill each detector in turn, counted.
    const fill = r(p, 0.36, 0.7);
    let shown = 0;
    const per = 218 / 18;
    M31_CHIPS.forEach((c, i) => {
      const k = clamp01(fill * 18 - i);
      if (k <= 0) return;
      const nx = Math.ceil((c[2] - c[0]) / hw), ny = Math.ceil((c[3] - c[1]) / hh);
      const cells = nx * ny, on = Math.ceil(cells * k);
      g.save();
      g.beginPath();
      g.rect(m.x(c[0]), m.y(c[1]), (c[2] - c[0]) * d.im.w * m.k, (c[3] - c[1]) * d.im.h * m.k);
      g.clip();
      g.strokeStyle = 'rgba(255,196,92,0.55)';
      g.lineWidth = 1 * dpr;
      for (let j = 0; j < on; j++) {
        const x = c[0] + (j % nx) * hw, y = c[1] + Math.floor(j / nx) * hh;
        g.strokeRect(m.x(x) + 0.5, m.y(y) + 0.5, hw * d.im.w * m.k - 1, hh * d.im.h * m.k - 1);
      }
      g.restore();
      shown += per * k;
    });
    if (fill > 0) {
      g.globalAlpha = this.alpha * (1 - r(p, 0.8, 0.92));
      const n = Math.round(shown);
      this.bigNumber(f, `${n}`, n === 218 ? 'Hubble fields in one Roman pointing' : 'Hubble fields', 'rgba(255,196,92,1)');
    }
    // Then the pointing alone, named.
    g.globalAlpha = this.alpha * r(p, 0.82, 0.92);
    this.tag(m.x(M31_CHIPS[0][0]), m.y(0.04), 'One Roman pointing · 0.28 square degrees', 'rgba(242,241,236,0.92)', 1);
  }

  /** The bulge: hundreds of millions of stars, a frame every 12.1 minutes. */
  private drawBulge(t: number, f: Rect, S: THREE.Vector2, seed: number) {
    const p = prog(t, 'bulge');
    const frameNo = Math.floor(p * 14);
    const v: ImageView = { cx: mix(0.5, 0.56, p), cy: mix(0.5, 0.46, p), zoom: lmix(1.0, 1.9, p), cover: true };
    const d = this.drawImage('bulge', v, f, S, seed, { twinkle: 0.32, frame: frameNo, gain: 1.05 });
    if (!d) return;
    const g = this.ann, dpr = this.layout.dpr;
    g.globalAlpha = this.alpha * r(p, 0.08, 0.2);
    const minutes = Math.round(frameNo * 12.1);
    const hh = String(Math.floor(minutes / 60)).padStart(2, '0'), mm = String(minutes % 60).padStart(2, '0');
    g.font = `500 ${11 * dpr}px "Overpass Mono", ui-monospace, monospace`;
    g.fillStyle = 'rgba(242,241,236,0.75)';
    g.textAlign = 'right';
    const x = f.x + f.w - 24 * dpr, y = f.y + 30 * dpr + (this.layout.mobile ? 56 * dpr : 40 * dpr);
    g.fillText(`FRAME ${String(frameNo + 1).padStart(3, '0')}`, x, y);
    g.fillStyle = 'rgba(68,255,68,0.95)';
    g.fillText(`T + ${hh}:${mm}`, x, y + 18 * dpr);
    g.textAlign = 'left';
  }

  /** Microlensing: the star and its planet pass in front of a bulge star. */
  private drawLens(t: number, f: Rect, S: THREE.Vector2, seed: number) {
    this.need('bulge');
    const im = this.imgs.bulge;
    if (!im.tex) return;
    const p = prog(t, 'lens');
    const dpr = this.layout.dpr, mobile = this.layout.mobile || f.w / f.h < 1.1;
    // The event runs over the middle of the chapter.
    const e = clamp01((p - 0.1) / 0.75);
    const tau = mix(LENS.tau[0] * 0.82, LENS.tau[1] * 0.82, e);
    const RE = Math.min(f.w, f.h) * (mobile ? 0.17 : 0.17);
    const cx = f.x + f.w * (mobile ? 0.5 : 0.48), cy = f.y + f.h * (mobile ? 0.36 : 0.4);
    const ang = Math.atan2(LENS.dir[1], LENS.dir[0]);
    const u = this.lensMat.uniforms;
    u.uTex.value = im.tex;
    u.uSize.value.copy(S);
    u.uLens.value.set(cx, cy);
    u.uRE.value = RE;
    u.uSrc.value.set(LENS.closest[0] + LENS.dir[0] * tau, LENS.closest[1] + LENS.dir[1] * tau);
    u.uRot.value.set(Math.cos(ang), Math.sin(ang));
    u.uSky.value.set(0.43, 0.57);
    u.uSkyScale.value = 0.09;
    u.uAlpha.value = this.alpha;
    u.uSeed.value = seed;
    u.uPlanet.value = r(p, 0.12, 0.25);
    u.uRing.value = span(p, 0.3, 0.42, 0.62, 0.72);
    this.quad.material = this.lensMat;
    this.renderer.render(this.quadScene, this.ortho);

    // The light curve, drawn as it happens.
    const g = this.ann;
    g.globalAlpha = this.alpha * r(p, 0.04, 0.14);
    const gw = mobile ? f.w * 0.86 : Math.min(f.w * 0.62, 620 * dpr), gh = mobile ? f.h * 0.16 : 150 * dpr;
    const gx = mobile ? f.x + (f.w - gw) / 2 : f.x + f.w * 0.5 - gw / 2, gy = mobile ? f.y + f.h * 0.66 : f.y + f.h * 0.72;
    const n = A_PLANET.length, Amax = 9.2;
    const X = (i: number) => gx + (i / (n - 1)) * gw;
    const Y = (a: number) => gy + gh - ((a - 1) / (Amax - 1)) * gh;
    const at = clamp01((tau - LENS.tau[0]) / (LENS.tau[1] - LENS.tau[0])) * (n - 1);
    g.strokeStyle = 'rgba(242,241,236,0.16)';
    g.lineWidth = 1 * dpr;
    g.beginPath(); g.moveTo(gx, gy + gh); g.lineTo(gx + gw, gy + gh); g.stroke();
    // The star alone, faintly, where the curve has yet to go.
    g.setLineDash([3 * dpr, 4 * dpr]);
    g.strokeStyle = 'rgba(242,241,236,0.22)';
    g.beginPath();
    for (let i = 0; i < n; i += 2) i === 0 ? g.moveTo(X(i), Y(A_STAR[i])) : g.lineTo(X(i), Y(A_STAR[i]));
    g.stroke();
    g.setLineDash([]);
    g.strokeStyle = 'rgba(68,255,68,0.95)';
    g.lineWidth = 1.6 * dpr;
    g.beginPath();
    for (let i = 0; i <= at; i++) i === 0 ? g.moveTo(X(i), Y(A_PLANET[i])) : g.lineTo(X(i), Y(A_PLANET[i]));
    g.stroke();
    const i0 = Math.floor(at), aNow = A_PLANET[i0] ?? 1;
    g.fillStyle = '#44ff44';
    g.beginPath(); g.arc(X(at), Y(aNow), 3.2 * dpr, 0, Math.PI * 2); g.fill();
    g.font = `500 ${11 * dpr}px "Overpass Mono", ui-monospace, monospace`;
    g.fillStyle = 'rgba(242,241,236,0.7)';
    g.fillText(`BRIGHTNESS  ×${aNow.toFixed(1)}`, gx, gy - 10 * dpr);
    g.textAlign = 'right';
    g.fillText(`${Math.round((tau - LENS.tau[0]) * 19)} DAYS`, gx + gw, gy - 10 * dpr);
    g.textAlign = 'left';
    // Name the planet's blip once the curve has passed it.
    const blip = A_PLANET.reduce((bi, a, i) => (Math.abs(a - A_STAR[i]) > Math.abs(A_PLANET[bi] - A_STAR[bi]) ? i : bi), 0);
    if (at > blip + 8) {
      g.globalAlpha = this.alpha * clamp01((at - blip - 8) / 30);
      this.callout(X(blip), Y(A_PLANET[blip]), X(blip) + 46 * dpr, Y(A_PLANET[blip]) - 26 * dpr, 'The planet', 'about a day of the event');
    }
    // Name the lens and the ring while they are the point.
    g.globalAlpha = this.alpha * span(p, 0.14, 0.24, 0.5, 0.6);
    this.tag(cx + 12 * dpr, cy + 22 * dpr, 'Lens star', 'rgba(255,150,110,0.95)', 1);
    g.globalAlpha = this.alpha * span(p, 0.32, 0.42, 0.62, 0.72);
    this.tag(cx + RE * 0.72, cy - RE * 0.78, 'Einstein ring · ~1 milliarcsecond', 'rgba(68,255,68,0.95)', 1);
  }

  /** The cosmic web, flown through, with a supernova going off. */
  private drawWeb(t: number, f: Rect, S: THREE.Vector2) {
    if (!this.web) {
      this.web = makeWeb(this.mobileWeb ? 60000 : 140000);
      this.webScene.add(this.web);
    }
    const p = prog(t, 'web');
    const { width: W, height: H, dpr } = this.layout;
    const cam = this.webCam;
    cam.aspect = W / H;
    // Frame the web in the stage's frame, not the whole screen.
    const fxOff = (f.x + f.w / 2) - (W * dpr) / 2, fyOff = (f.y + f.h / 2) - (H * dpr) / 2;
    cam.setViewOffset(W * dpr, H * dpr, -fxOff, -fyOff, W * dpr, H * dpr);
    const z = mix(30, -150, p);
    cam.position.set(Math.sin(p * 2.2) * 6, Math.cos(p * 1.7) * 3 + 2, z);
    cam.lookAt(Math.sin(p * 2.2 + 0.4) * 4, 0, z - 40);
    cam.updateProjectionMatrix();
    const m = this.web.material as THREE.ShaderMaterial;
    m.uniforms.uAlpha.value = this.alpha;
    m.uniforms.uScale.value = (H * dpr) / (2 * Math.tan((cam.fov * Math.PI) / 360));
    // A type Ia supernova flares and fades in one galaxy ahead.
    const flash = span(p, 0.52, 0.56, 0.6, 0.78);
    const sn = new THREE.Vector3(Math.sin(0.62 * 2.2 + 0.4) * 4 + 3, 1.5, mix(30, -150, 0.56) - 34);
    m.uniforms.uFlash.value.set(sn.x, sn.y, sn.z, 0);
    m.uniforms.uFlashAmt.value = flash;
    this.renderer.render(this.webScene, cam);
    if (flash > 0.05) {
      const s = sn.clone().project(cam);
      const x = (s.x * 0.5 + 0.5) * W * dpr, y = (-s.y * 0.5 + 0.5) * H * dpr;
      this.ann.globalAlpha = this.alpha * clamp01(flash * 1.6);
      this.callout(x, y, x + 40 * dpr, y - 30 * dpr, 'Type Ia supernova', 'a standard candle for distance');
    }
  }

  /** The deep field, out from one Hubble Ultra Deep Field's worth. */
  private drawDeep(t: number, f: Rect, S: THREE.Vector2, seed: number) {
    const p = prog(t, 'deep');
    const out = r(p, 0.28, 0.85);
    const side = 1 / Math.sqrt(300);
    const c = [0.62, 0.38];
    const v: ImageView = { cx: mix(c[0], 0.5, out), cy: mix(c[1], 0.5, out), zoom: lmix(0.42 / side, 1.0, out), cover: false };
    const d = this.drawImage('deep', v, f, S, seed, { gain: 1.25 });
    if (!d) return;
    const g = this.ann, m = d.m, dpr = this.layout.dpr;
    g.globalAlpha = this.alpha * r(p, 0.06, 0.2);
    g.strokeStyle = 'rgba(255,196,92,0.95)';
    g.lineWidth = 1.5 * dpr;
    this.drawBox(m.x(c[0] - side / 2), m.y(c[1] - side / 2), side * d.im.w * m.k, side * d.im.h * m.k, r(p, 0.06, 0.22));
    this.tag(m.x(c[0] - side / 2), m.y(c[1] - side / 2) - 10 * dpr, 'Hubble Ultra Deep Field, to scale', 'rgba(255,196,92,0.95)', r(p, 0.12, 0.24));
  }

  /** The coronagraph's window: how far it is open. */
  private coroWindow(t: number) { return span(t, 14.1, 14.35, 15.0, 15.2); }

  private drawCoro(t: number, open: number, S: THREE.Vector2, seed: number) {
    const p = prog(t, 'corona');
    const { width: W, height: H, dpr, mobile } = this.layout;
    const portrait = mobile || W / H < 0.9;
    const R = (portrait ? Math.min(W * 0.38, H * 0.2) : Math.min(H * 0.3, W * 0.2)) * dpr * (0.6 + 0.4 * open);
    const cx = portrait ? W * 0.5 * dpr : W * 0.72 * dpr, cy = portrait ? H * 0.3 * dpr : H * 0.5 * dpr;
    const u = this.coroMat.uniforms;
    u.uSize.value.copy(S);
    u.uC.value.set(cx, cy);
    u.uR.value = R;
    u.uScale.value = R / 12;
    u.uMask.value = r(p, 0.42, 0.52);
    u.uHole.value = r(p, 0.55, 0.75);
    u.uPlanet.value = r(p, 0.7, 0.8);
    u.uAlpha.value = open;
    u.uSeed.value = seed;
    this.quad.material = this.coroMat;
    this.renderer.render(this.quadScene, this.ortho);
    const g = this.ann;
    g.globalAlpha = open;
    const step = p < 0.42 ? 'The star, unmasked' : p < 0.55 ? 'Mask in: the core is gone' : p < 0.75 ? 'Deformable mirrors dig the dark hole' : 'A planet, ten million times fainter';
    g.font = `500 ${11 * dpr}px "Overpass Mono", ui-monospace, monospace`;
    g.textAlign = 'center';
    g.fillStyle = p >= 0.75 ? 'rgba(68,255,68,0.95)' : 'rgba(242,241,236,0.85)';
    g.fillText(step.toUpperCase(), cx, cy + R + 22 * dpr);
    g.fillStyle = 'rgba(242,241,236,0.5)';
    g.fillText('LOG BRIGHTNESS · 10 DECADES', cx, cy - R - 14 * dpr);
    g.textAlign = 'left';
    if (p >= 0.75) {
      const px = cx + 4.6 * (R / 12), py = cy + 3.9 * (R / 12);
      g.globalAlpha = open * r(p, 0.76, 0.84);
      g.strokeStyle = 'rgba(68,255,68,0.9)';
      g.lineWidth = 1.2 * dpr;
      g.beginPath(); g.arc(px, py, 9 * dpr, 0, Math.PI * 2); g.stroke();
    }
  }

  /* -------------------------------------------------------- annotation -- */

  /** A rectangle drawn on, side by side, `k` of the way. */
  private drawBox(x: number, y: number, w: number, h: number, k: number) {
    const g = this.ann;
    const L = 2 * (w + h) * clamp01(k);
    g.beginPath();
    let left = L;
    const seg = (x0: number, y0: number, x1: number, y1: number, len: number) => {
      if (left <= 0) return;
      const f2 = Math.min(1, left / len);
      g.moveTo(x0, y0); g.lineTo(x0 + (x1 - x0) * f2, y0 + (y1 - y0) * f2);
      left -= len;
    };
    seg(x, y, x + w, y, w); seg(x + w, y, x + w, y + h, h); seg(x + w, y + h, x, y + h, w); seg(x, y + h, x, y, h);
    g.stroke();
  }

  private tag(x: number, y: number, text: string, color: string, a: number) {
    if (a <= 0) return;
    const g = this.ann, dpr = this.layout.dpr;
    const was = g.globalAlpha;
    g.globalAlpha = was * a;
    g.font = `500 ${11.5 * dpr}px "Overpass Mono", ui-monospace, monospace`;
    g.shadowColor = 'rgba(0,0,0,0.9)';
    g.shadowBlur = 8 * dpr;
    g.fillStyle = color;
    // Keep the whole name on screen.
    const w = g.measureText(text).width, m = 12 * dpr;
    g.fillText(text, Math.max(m, Math.min(x, g.canvas.width - w - m)), y);
    g.shadowBlur = 0;
    g.globalAlpha = was;
  }

  /** A leader from a point to two lines of text. */
  private callout(x0: number, y0: number, x1: number, y1: number, title: string, sub: string) {
    const g = this.ann, dpr = this.layout.dpr;
    g.font = `500 ${11.5 * dpr}px "Overpass Mono", ui-monospace, monospace`;
    const w = Math.max(g.measureText(title).width, g.measureText(sub).width);
    // Near the right edge the leader turns back and the words sit to its left.
    const flip = x1 + 24 * dpr + w > g.canvas.width - 12 * dpr;
    if (flip) x1 = x0 - (x1 - x0);
    const dir = flip ? -1 : 1;
    g.strokeStyle = 'rgba(242,241,236,0.6)';
    g.lineWidth = 1 * dpr;
    g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.lineTo(x1 + 18 * dpr * dir, y1); g.stroke();
    g.fillStyle = '#f2f1ec';
    g.beginPath(); g.arc(x0, y0, 2.6 * dpr, 0, Math.PI * 2); g.fill();
    const tx = flip ? x1 - 24 * dpr - w : x1 + 24 * dpr;
    this.tag(tx, y1 + 4 * dpr, title, 'rgba(242,241,236,0.95)', 1);
    this.tag(tx, y1 + 20 * dpr, sub, 'rgba(242,241,236,0.6)', 1);
  }

  /** A large counted figure in the frame's top-right corner. */
  private bigNumber(f: Rect, n: string, label: string, color: string) {
    const g = this.ann, dpr = this.layout.dpr, mobile = this.layout.mobile;
    const x = f.x + f.w - (mobile ? 20 : 36) * dpr, y = f.y + (mobile ? 118 : 140) * dpr;
    g.textAlign = 'right';
    g.font = `400 ${(mobile ? 54 : 84) * dpr}px "Instrument Serif", Georgia, serif`;
    g.shadowColor = 'rgba(0,0,0,0.9)';
    g.shadowBlur = 16 * dpr;
    g.fillStyle = color;
    g.fillText(n, x, y);
    g.font = `500 ${11 * dpr}px "Overpass Mono", ui-monospace, monospace`;
    g.fillStyle = 'rgba(242,241,236,0.8)';
    g.fillText(label.toUpperCase(), x, y + 22 * dpr);
    g.shadowBlur = 0;
    g.textAlign = 'left';
  }

  dispose() {
    for (const i of Object.values(this.imgs)) i.tex?.dispose();
    this.web?.geometry.dispose();
    (this.web?.material as THREE.Material | undefined)?.dispose();
    this.imageMat.dispose(); this.lensMat.dispose(); this.coroMat.dispose();
    this.quad.geometry.dispose();
    this.renderer.dispose();
  }
}
