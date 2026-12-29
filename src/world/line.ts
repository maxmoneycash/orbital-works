/**
 * The line through NASA's pictures. Past Roman there is nothing for a hundred
 * light-years, and then one after another, each further than the last, the
 * places in the pictures: every one hangs in the dark as an island of its own
 * light, on the shape its clouds were given (src/voyage/ground.ts), and Starship
 * flies from one to the next. Going into one, the camera comes to where the
 * picture was taken from, and there it is the picture exactly, edge to edge:
 * that is where the inside of it (src/voyage/engine.ts) takes over.
 *
 * Drawn by the tracker's own renderer, in place of the globe. The distances are
 * the real ones, in order; the space between them is not to scale.
 */
import * as THREE from 'three';
import { PLACES } from '../voyage/places';
import { bitmap, file, get, letGo, uploadTexture } from '../voyage/load';
import type { Lead } from './lead';
import { glide, turnTo } from './arc';
import { closest, FOUND_IN, LINE } from './stops';
import type { LineScene } from './ways';

const { clamp, lerp, smoothstep, DEG2RAD, RAD2DEG } = THREE.MathUtils;
/** Half heights from a picture to where it was taken from: as in src/voyage. */
const EYE = 2.4;
const LENS = 45;
/** From one picture to the next, half heights. */
const STEP = 12;
/** How much of the screen's height the picture in front fills, edge to edge, and of a tall screen's width: more than all of it, since it thins out before it ends. */
const FILL = 1.02, FILL_TALL = 1.22;
/** Where the line begins: Earth a dot behind, the pictures ahead. */
const HOME = -1;
const ALL = LINE.map((_, i) => i), FOUND = ALL.filter(i => FOUND_IN.includes(LINE[i].id));
// Found still flies through these camera positions. Use the photographs'
// native proportions without downloading their images or depth metadata.
const SKY_ASPECT: Record<string, number> = { betacar: 1, tree: 3 / 4, pillars: 8423 / 10529 };

const CARD_V = /* glsl */ `uniform sampler2D tShape; uniform vec2 uDeep; uniform float uAspect, uOpen, uRows; varying vec2 vAt; varying float vEdge;
  void main() {
    vAt = vec2(uv.x, 1. - uv.y); float low = .75 / uRows, z = mix(uDeep.x, uDeep.y, texture2D(tShape, vec2(vAt.x, clamp(vAt.y * .5, low, .5 - low))).r) * uOpen, s = (z + ${EYE.toFixed(1)}) / ${EYE.toFixed(1)};
    vEdge = uRows <= 2. ? 1. : texture2D(tShape, vec2(vAt.x, clamp(.5 + vAt.y * .5, .5 + low, 1. - low))).r;
    gl_Position = projectionMatrix * modelViewMatrix * vec4((vAt.x * 2. - 1.) * uAspect * s, (1. - vAt.y * 2.) * s, -z, 1.);
  }`;
const CARD_F = /* glsl */ `uniform sampler2D tMap, tFine; uniform float uFine, uLit, uSoft, uAspect, uSeed; varying vec2 vAt; varying float vEdge;
  float h(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
  float n(vec2 p) { vec2 i = floor(p), f = fract(p), u = f * f * (3. - 2. * f); return mix(mix(h(i), h(i + vec2(1., 0.)), u.x), mix(h(i + vec2(0., 1.)), h(i + vec2(1., 1.)), u.x), u.y); }
  void main() {
    vec3 c = texture2D(tMap, vAt).rgb; if (uFine > 0.) c = mix(c, texture2D(tFine, vAt).rgb, uFine);
    // No frame: it thins out toward its edge the way a cloud does, further in here and further out there.
    vec2 p = (vAt * 2. - 1.) * vec2(uAspect, 1.), q = vec2(uAspect, 1.) - abs(p); float ragged = n(p * 2.3 + uSeed) * .6 + n(p * 6.1 + uSeed) * .4, round = length(max(vec2(.62) - q, 0.)) / .62;
    float a = smoothstep(1., .12, round + (ragged - .5) * .55 * smoothstep(0., .5, round)) * smoothstep(0., .05, min(q.x, q.y)) * smoothstep(.02, .9, vEdge);
    // What is behind it is behind it: a photograph of a piece of sky does not let the rest of the sky through.
    a = mix(1., a, uSoft); gl_FragColor = vec4(c * a * uLit, a * a * uLit);
  }`;
/** The whole sky, as the tracker shows it, and brighter further out. */
export const SKY_V = /* glsl */ `varying vec3 vDir; void main() { vDir = position; vec4 p = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position, 1.); gl_Position = p.xyww; }`;
export const SKY_F = /* glsl */ `uniform sampler2D tSky; uniform float uGain; varying vec3 vDir;
  vec3 film(vec3 x) { x /= .6; return clamp((x * (x + .0245786) - .000090537) / (x * (.983729 * x + .4329510) + .238081), 0., 1.); }
  float h(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }
  void main() {
    vec3 d = normalize(vDir); vec2 at = vec2(atan(d.z, d.x) * .15915494 + .5, asin(clamp(d.y, -1., 1.)) * .31830989 + .5), gx = dFdx(d.xy) * .16, gy = dFdy(d.xy) * .16;
    // The stars as sharp as they are; the glow between them, which the picture has in blocks, smooth. Brighter, both are, and a grain of noise keeps the dark from banding.
    vec3 all = textureGrad(tSky, at, gx, gy).rgb, near = textureGrad(tSky, at, vec2(.004, 0.), vec2(0., .004)).rgb, wide = textureGrad(tSky, at, vec2(.016, 0.), vec2(0., .016)).rgb; float k = smoothstep(1., 1.5, uGain);
    vec3 c = mix(all, max(all - near * 1.12 - .006, 0.) * 1.25 + max(wide - .004, 0.), k); gl_FragColor = vec4(film(c * uGain) + (h(gl_FragCoord.xy) - .5) / 255. * k, 1.);
  }`;
/** Wrap the field around the moving observer. On the planetary flight the
 * camera stays at the origin and uEye is a simulated displacement. On the
 * picture line the camera actually moves. Both need only the view rotation. */
export const DUST_V = /* glsl */ `
  attribute float end;
  uniform vec3 uEye, uMove;
  uniform float uK, uBox;
  varying float vK;
  void main() {
    vec3 p = mod(position * uBox - uEye, uBox) - uBox * .5;
    float r = length(p);
    float fade = (1. - smoothstep(uBox * .3, uBox * .5, r)) * smoothstep(.25, .9, r);
    vK = uK * fade * (1. - end * .90);
    vec3 tail = uMove * min(1., .35 * r / max(.001, length(uMove)));
    gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * (p + tail * end), 1.);
  }`;
export const DUST_F = /* glsl */ `varying float vK; void main() { gl_FragColor = vec4(vec3(.72, .82, 1.) * vK, 1.); }`;

interface DepthRange { lo: number; hi: number }
interface Card {
  id: string;
  /** Its place in the whole line. */
  i: number;
  aspect: number;
  at: THREE.Vector3;
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  lit: number;
  tint: { w: number; h: number; rgb: Float32Array } | null;
  preview?: Promise<void>;
  fine: 'no' | 'asked' | 'in' | 'missed';
  request?: AbortController;
  missing?: { network: number; part: 'card' | 'depth'; ground?: DepthRange };
  missedFineOn?: number;
}
interface Pose { p: THREE.Vector3; q: THREE.Quaternion; fov: number }
interface Go { from: number; to: number; t: number; T: number; done: () => void; /** By herself: how fast she already is, 1 being as fast as she gets. */ sail?: number; offset?: THREE.Vector3 }

const DIR = new THREE.Vector3(0, 0, -1), UP = new THREE.Vector3(0, 1, 0), TINY = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
TINY.needsUpdate = true;

/** What the screen over it needs to know. */
export interface LineEvents {
  /** How far along: 0 at the first picture, -1 where the line begins. */
  onMove(s: number): void;
  /** The picture in front, or none between two. */
  onNear(id: string | null): void;
}

export class Line implements LineScene {
  readonly cam = new THREE.PerspectiveCamera(LENS, 1, 0.02, 400);
  /** Being drawn. */
  on = false;
  ready: Promise<void>;
  /** Only the pictures in which people have found something. */
  private found = false;
  get people() { return this.found; }
  set people(value: boolean) { if (value !== this.found) this.restorePictures(undefined, value); }
  private scene = new THREE.Scene();
  private cards: Card[] = [];
  private pictures = new AbortController();
  private deadline?: Promise<void>;
  private network = 0;
  private reconnected = false;
  private releaseAfter: ReturnType<typeof setTimeout> | undefined;
  private sky: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  private dust: THREE.LineSegments<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private earth: THREE.Sprite;
  private shipAt = new THREE.Vector3();
  private shipK = 0;
  /** Where along it: the view, and where the hand has pushed it to. */
  private s = HOME;
  private want = HOME;
  private go_: Go | null = null;
  private idle = 0;
  private loose = false;
  /** How far into the picture in front, 0 to 1, and which way that is going. */
  private in = 0;
  private inTo: { to: number; t: number; T: number; from: number; done: () => void } | null = null;
  private lean = { x: 0, y: 0, tx: 0, ty: 0 };
  private clock = 0;
  private push = 0;
  private yaw = 0;
  private bank = 0;
  private eye = new THREE.Vector3();
  private w = 1;
  private h = 1;
  private lastS = HOME;
  private nearId: string | null | undefined = undefined;
  private events: LineEvents;
  /** How the sky is turned: set so that it hangs as it does in space at the moment the one takes over from the other. */
  private readonly turned = new THREE.Quaternion();

  // ── She flies by herself (ways.ts) ──
  /** She came straight on from the planets, or has been through a picture: what is behind is behind, and nobody looks back at the Earth. */
  private ahead = false;
  private riding = false;
  /** Where in the picture she goes in: the start of the way round inside it. */
  private dock = new THREE.Vector3();
  /** How she was seen before this: how large, and how wide the view. */
  private big = 1;
  constructor(private renderer: THREE.WebGLRenderer, stars: Promise<THREE.Texture>, private lite: boolean, private calm: boolean, events: LineEvents, private lead: Lead, /** How the way out was looking when it ended, and how the sky hangs there. */ private came: () => { view: THREE.Quaternion; sky: THREE.Quaternion } | null = () => null, initial = LINE[0].id, people = false) {
    this.found = people;
    this.events = events;
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), new THREE.ShaderMaterial({ vertexShader: SKY_V, fragmentShader: SKY_F, side: THREE.BackSide, depthTest: false, depthWrite: false, uniforms: { tSky: { value: TINY }, uGain: { value: 1 } } }));
    this.sky.frustumCulled = false; this.sky.renderOrder = -10;
    const n = lite ? 260 : 620, at = new Float32Array(n * 6), end = new Float32Array(n * 2); let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < n; i++) { const p = [rnd(), rnd(), rnd()]; at.set([...p, ...p], i * 6); end[i * 2 + 1] = 1; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(at, 3)); g.setAttribute('end', new THREE.BufferAttribute(end, 1));
    this.dust = new THREE.LineSegments(g, new THREE.ShaderMaterial({ vertexShader: DUST_V, fragmentShader: DUST_F, transparent: true, depthWrite: false, depthTest: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, uniforms: { uEye: { value: new THREE.Vector3() }, uMove: { value: new THREE.Vector3() }, uK: { value: 0 }, uBox: { value: 9 } } }));
    this.dust.frustumCulled = false; this.dust.renderOrder = 5;
    this.earth = new THREE.Sprite(new THREE.SpriteMaterial({ map: lead.ship.dot, color: 0x9fc4ff, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, transparent: true, sizeAttenuation: false, toneMapped: false }));
    this.earth.scale.setScalar(0.018);
    this.scene.add(this.sky, this.dust, this.earth);
    LINE.forEach((l, i) => {
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, lite ? 64 : 110, lite ? 48 : 80), new THREE.ShaderMaterial({ vertexShader: CARD_V, fragmentShader: CARD_F, side: THREE.DoubleSide, transparent: true, depthWrite: false, depthTest: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
        uniforms: { tMap: { value: TINY }, tFine: { value: TINY }, tShape: { value: TINY }, uDeep: { value: new THREE.Vector2() }, uRows: { value: 2 }, uAspect: { value: 1.4 }, uOpen: { value: 1 }, uFine: { value: 0 }, uLit: { value: 0 }, uSoft: { value: 1 }, uSeed: { value: i * 7.3 } } }));
      mesh.frustumCulled = false; mesh.visible = false; this.scene.add(mesh);
      this.cards.push({ id: l.id, i, aspect: SKY_ASPECT[l.id] ?? 1.4, at: new THREE.Vector3(), mesh, lit: 0, tint: null, fine: 'no' });
    });
    // Only the first visible photograph matters at handover. Distant
    // pictures, the galaxy and terrain can all arrive while we fly.
    void stars.then(t => { this.sky.material.uniforms.tSky.value = t; });
    if (renderer.getContext().isContextLost()) this.pictures.abort();
    this.ready = this.pictures.signal.aborted ? Promise.resolve() : this.loadPictures(this.card(closest(initial, people)));
  }

  // ── Pictures ──
  private loadPictures(first: Card) {
    const { signal } = this.pictures;
    if (!this.deadline) {
      // One handover budget across changes of course. A stalled card
      // must not hold up another that has already arrived.
      this.deadline = new Promise<void>(done => setTimeout(done, 2500));
      globalThis.addEventListener?.('online', () => { this.network++; this.reconnected = true; }, { signal });
    }
    const preview = (c: Card) => c.preview ??= this.load(c, signal);
    const loaded = preview(first);
    for (const i of this.stops) void preview(this.cards[i]);
    return Promise.race([loaded, this.deadline]);
  }
  /** Discard idle or lost uploads without disturbing a trip or a dive. */
  releasePictures() {
    clearTimeout(this.releaseAfter);
    this.pictures.abort();
    this.deadline = undefined;
    for (const c of this.cards) {
      this.dropFine(c);
      c.preview = undefined;
      c.missing = undefined;
      const u = c.mesh.material.uniforms;
      for (const key of ['tMap', 'tShape']) {
        const map = u[key].value as THREE.Texture;
        if (map !== TINY) map.dispose();
        u[key].value = TINY;
      }
      u.uRows.value = 2;
      u.uDeep.value.set(0, 0);
      c.mesh.visible = false;
      c.lit = 0;
    }
  }
  restorePictures(initial?: string, people = this.people) {
    clearTimeout(this.releaseAfter);
    const fresh = this.pictures.signal.aborted;
    if (!fresh && this.found === people && (!initial || this.on)) return;
    // A card returning to the line may have missed the reconnect frame.
    if (this.found !== people) this.reconnected = true;
    this.found = people;
    if (this.renderer.getContext().isContextLost()) return;
    if (fresh) this.pictures = new AbortController();
    const first = initial ? this.card(closest(initial, people)) : this.cards[this.nearest(this.go_?.to ?? this.s)];
    const loaded = this.loadPictures(first);
    if (fresh || !this.on) this.ready = loaded;
    if (fresh && this.on && (this.riding || this.in > 0 || Math.abs(first.i - this.s) < 0.6)) this.sharpen(first);
  }
  // A request from the previous network can fail after the reconnect
  // frame. Only that request gets a second chance on the new network.
  private missed(c: Card, network: number, part: 'card' | 'depth' | 'fine', ground?: DepthRange) {
    if (part === 'fine') { c.fine = 'missed'; c.missedFineOn = network; }
    else c.missing = { network, part, ground };
    if (network !== this.network) this.reconnected = true;
  }
  private async load(c: Card, signal: AbortSignal) {
    const network = this.network;
    c.missing = undefined;
    const u = c.mesh.material.uniforms;
    // The thumbnail is a complete picture. It also supplies the framing
    // if the metadata or depth map is unavailable.
    try {
      const card = await bitmap(file(`${c.id}/card.webp`), signal);
      const aspect = card.width / card.height, tint = tintOf(card, aspect);
      u.tMap.value = this.texture(card, signal);
      c.aspect = u.uAspect.value = aspect;
      c.tint = tint;
      c.mesh.visible = true;
    } catch (e) {
      if (!signal.aborted) { this.missed(c, network, 'card'); console.warn('picture', c.id, e); }
      return;
    }
    void this.depth(c, signal);
  }
  private async depth(c: Card, signal: AbortSignal, ground?: DepthRange) {
    const network = this.network;
    c.missing = undefined;
    const u = c.mesh.material.uniforms;
    try {
      if (!ground) {
        const meta = await (await get(file(`${c.id}/place.json`), signal)).json() as { aspect: number; ground?: DepthRange };
        signal.throwIfAborted();
        c.aspect = u.uAspect.value = meta.aspect;
        if (!meta.ground) return;
        ground = meta.ground;
      }
      const shape = await bitmap(file(`${c.id}/relief.webp`), signal);
      const rows = shape.height;
      u.tShape.value = this.texture(shape, signal, false);
      u.uDeep.value.set(ground.lo, ground.hi);
      u.uRows.value = rows;
    } catch (e) {
      // Keep the working photograph and any metadata already loaded.
      if (!signal.aborted) { this.missed(c, network, 'depth', ground); console.warn('depth', c.id, e); }
    }
  }
  private texture(b: ImageBitmap, signal: AbortSignal, mips = true) {
    const t = new THREE.Texture(b as unknown as HTMLImageElement); t.flipY = false; t.minFilter = mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter; t.generateMipmaps = mips; t.magFilter = THREE.LinearFilter; t.anisotropy = 4; t.needsUpdate = true;
    return uploadTexture(this.renderer, letGo(t), signal);
  }
  /** The viewer already asked for the full photograph. If its thumbnail
   * is still missing after the fold, either can carry the same handoff. */
  prepareExit(id: string) {
    const c = this.card(id);
    if (c.mesh.visible) return;
    const preview = this.ready, photo = this.sharpen(c, true);
    if (photo) this.ready = Promise.race([preview, photo.then(() => c.mesh.visible ? undefined : preview)]);
  }

  /** The picture in front, sharper, once it is stopped at. The one before gives its own back. */
  private sharpen(c: Card, folded = false) {
    if (c.fine !== 'no' || this.pictures.signal.aborted) return;
    c.fine = 'asked';
    const network = this.network;
    const request = c.request = new AbortController();
    return bitmap(file(`${c.id}/picture.webp`), request.signal).then((b) => {
      if (request.signal.aborted) { b.close(); return; }
      const wanted = this.on ? Math.abs(c.i - this.s) <= 0.6 || this.go_?.to === c.i : folded;
      if (!wanted) {
        b.close();
        c.fine = 'no';
        return;
      }
      // A larger copy can stand in for a missing thumbnail, but only
      // publish its framing after the upload has succeeded.
      const aspect = b.width / b.height, tint = c.mesh.visible ? null : tintOf(b, aspect);
      const fine = this.texture(b, request.signal);
      if (!c.mesh.visible) {
        c.aspect = c.mesh.material.uniforms.uAspect.value = aspect;
        c.tint = tint;
        c.mesh.material.uniforms.uFine.value = 1;
        c.mesh.visible = true;
      }
      for (const o of this.cards) if (o !== c && Math.abs(o.i - this.s) > 0.6) this.dropFine(o);
      c.mesh.material.uniforms.tFine.value = fine; c.fine = 'in';
    }).catch(() => { if (!request.signal.aborted) this.missed(c, network, 'fine'); })
      .finally(() => { if (c.request === request) c.request = undefined; });
  }

  private dropFine(c: Card) {
    c.request?.abort();
    c.request = undefined;
    if (c.fine !== 'in') { c.fine = 'no'; return; }
    const u = c.mesh.material.uniforms;
    (u.tFine.value as THREE.Texture).dispose();
    u.tFine.value = TINY;
    u.uFine.value = 0;
    c.fine = 'no';
    c.mesh.visible = u.tMap.value !== TINY;
  }

  // ── Where things are ──
  private get tall() { return this.cam.aspect < 1; }
  /** The pictures weave from side to side, so that beyond the one in front the next can be seen; on a tall screen up and down. */
  private put(c: Card) {
    const side = c.i % 2 ? 1 : -1, a = Math.sin(c.i * 2.4), z = -c.i * STEP;
    if (this.tall) c.at.set(a * 0.9, side * 2.5, z); else c.at.set(side * 3.5, a * 0.9, z);
    c.mesh.position.copy(c.at);
  }
  /** How far in front of a picture to stop, for it to fill the screen as it should. */
  private off(c: Card) { const t = Math.tan((LENS * DEG2RAD) / 2); return this.tall ? Math.max(1 / (FILL * t), c.aspect / (FILL_TALL * t * this.cam.aspect)) : Math.max(1 / (FILL * t), c.aspect / (1.02 * t * this.cam.aspect)); }
  /** The view at a stop. */
  private stopAt(i: number): Pose {
    const c = this.cards[clamp(i, 0, this.cards.length - 1)], d = this.off(c), t = Math.tan((LENS * DEG2RAD) / 2) * d;
    // On a wide screen a little to the right of the middle, clear of its name; on a tall one above it.
    const p = c.at.clone().add(this.tall ? new THREE.Vector3(0, -t * 0.17, d) : new THREE.Vector3(-t * this.cam.aspect * 0.09, -t * 0.02, d));
    if (i < 0) return this.ahead ? { p: p.add(new THREE.Vector3(this.tall ? 0.4 : 1.2, 0.5, STEP * 1.5)), q: new THREE.Quaternion(), fov: LENS } : { p: p.clone().add(new THREE.Vector3(this.tall ? 0.6 : 2.4, 1.2, 9)), q: new THREE.Quaternion().setFromAxisAngle(UP, 2.62), fov: LENS };
    return { p, q: new THREE.Quaternion(), fov: LENS };
  }
  /** The view anywhere along the line. */
  private poseAt(s: number): Pose {
    const n = this.cards.length, i = Math.floor(clamp(s, HOME, n - 1.0001)), u = clamp(s - i, 0, 1), a = this.stopAt(i), b = this.stopAt(Math.min(i + 1, n - 1));
    const k = u * u * (3 - 2 * u), p = new THREE.Vector3(lerp(a.p.x, b.p.x, k), lerp(a.p.y, b.p.y, k), lerp(a.p.z, b.p.z, u + 0.10 * Math.sin(2 * Math.PI * u) * -1));
    // Turning round, away from Earth: early, so that what is ahead is seen coming.
    const q = i < 0 ? a.q.clone().slerp(b.q, glide(clamp(u * 1.5, 0, 1))) : a.q.clone().slerp(b.q, k);
    // Into the bends.
    if (i >= 0) { const way = b.p.clone().sub(a.p), bend = Math.sin(Math.PI * u); q.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler((way.y / STEP) * 0.34 * bend, (-way.x / STEP) * 0.34 * bend, (-way.x / STEP) * 0.16 * bend, 'YXZ'))); }
    return { p, q, fov: LENS };
  }
  /** Where the picture was taken from, and the angle at which it fills the screen: the first view inside it (`wide` in src/voyage/engine.ts). */
  private eyeOf(c: Card): Pose {
    const fit = 2 * Math.atan(1 / EYE) * RAD2DEG;
    return { p: c.at.clone().add(new THREE.Vector3(0, 0, EYE)), q: new THREE.Quaternion(), fov: this.cam.aspect < 1 ? fit * 1.02 : Math.min(fit, 2 * Math.atan(c.aspect / this.cam.aspect / EYE) * RAD2DEG) * 0.98 };
  }
  private card(id: string) { return this.cards.find((c) => c.id === id)!; }
  size(w: number, h: number) { this.w = w; this.h = h; this.cam.aspect = w / h; for (const c of this.cards) this.put(c); }

  // ── Coming and going ──
  /** What space looked at last: the sky is turned to match. */
  meet(from: THREE.Quaternion, sky: THREE.Quaternion) { this.turned.copy(this.stopAt(HOME).q).multiply(from.clone().invert()).multiply(sky); }
  enter(from: 'space' | string) {
    this.fresh(); this.ahead = this.riding = false; const ship = this.lead.group;
    if (from === 'space' || from === 'home') {
      // A turn back from the planets can reach this same view before the
      // globe loads. Match its sky just as we would the tracker's.
      const c = from === 'home' && this.came();
      if (c) this.meet(c.view, c.sky);
      this.s = this.want = HOME; this.in = 0; ship.visible = false; this.shipK = 0;
    }
    else { this.s = this.want = this.card(from).i; this.in = 1; this.sharpen(this.card(from)); ship.visible = false; }
    this.lastS = this.s; this.eye.copy(this.poseAt(this.s).p); this.shipAt.copy(this.eye);
  }
  private fresh() { this.restorePictures(); this.size(innerWidth, innerHeight); this.on = true; this.go_ = this.inTo = null; this.loose = false; this.lean = { x: 0, y: 0, tx: 0, ty: 0 }; this.nearId = undefined; }
  /** She is where the way out left her, with the first picture far ahead: the sky hangs as it did there. */
  arrive() { this.fresh(); this.ahead = this.riding = true; this.s = this.want = -0.9; this.in = 0; const c = this.came(), q = this.poseAt(this.s).q; if (c) this.turned.copy(q).multiply(c.view.clone().invert()).multiply(c.sky); this.start(1); }
  /** She comes out of the back of a picture. */
  through(id: string) { this.fresh(); this.ahead = this.riding = true; this.s = this.want = this.card(id).i + 0.27; this.in = 0; this.start(0.55); }
  private start(push: number) { this.lastS = this.s; const at = this.poseAt(this.s); this.eye.copy(at.p); this.cam.position.copy(at.p); this.cam.quaternion.copy(at.q); this.push = push; this.shipK = 1; this.yaw = this.bank = 0; this.lead.group.visible = true; this.shipAt.copy(this.berth(at.q)); this.big = 1; }
  /** Up to a picture, off at the speed she has and slower as it comes near. */
  async sail(id: string): Promise<boolean> {
    if (!this.on) return false;
    const card = this.card(id), from = this.s, to = card.i;
    this.go_?.done();
    // Starting at the gallery, the photograph is already in front of us.
    // Bring the ship in from its resting position, then dive straight in.
    const here = !this.riding && Math.abs(from - to) < 0.05;
    const offset = here && !this.calm && this.shipK > 0.5
      ? this.shipAt.clone().sub(this.berth(this.cam.quaternion)) : undefined;
    this.riding = true;
    this.loose = false;
    this.sharpen(card);
    const T = this.calm ? 0.01 : here ? 1.1 : from < 0 ? 5.2 : 4.6;
    return new Promise<boolean>(done => {
      this.go_ = {
        from, to, t: 0, T, offset, sail: from < 0 ? 1 : 0.35,
        done: () => {
          const arrived = !!this.go_ && this.go_.t >= T;
          this.go_ = null;
          done(arrived);
        },
      };
    });
  }
  leave() {
    this.on = this.riding = false;
    // Direct jumps inside the photographs no longer move this camera.
    // Its last reading would mask every subsequent destination.
    this.events.onNear(null);
    if (this.in < 1) this.lead.group.visible = false;
    for (const c of this.cards) this.dropFine(c);
    // Keep the previews between photographs and on a quick return
    // from Earth. A new approach cancels this during preloading.
    if (this.s === HOME && !this.in) {
      clearTimeout(this.releaseAfter);
      this.releaseAfter = setTimeout(() => this.releasePictures(), 60_000);
    }
  }
  go(id: string): Promise<void> {
    // The page opened here: a little way off, and on to it.
    if (!this.on) { this.enter('space'); this.s = this.want = this.card(id).i - 0.55; this.lastS = this.s; this.eye.copy(this.poseAt(this.s).p); this.shipAt.copy(this.eye); }
    this.riding = false;
    return this.run(this.card(id).i);
  }
  back() { this.riding = this.ahead = false; return this.run(HOME); }
  halt() {
    this.riding = false;
    if (this.go_) { this.want = this.s; this.go_.done(); }
    // An interrupted approach will be reversed by outOf. The outward
    // movement itself must finish before we travel along the gallery.
    if (this.inTo?.to === 1) this.inTo.done();
  }
  private run(to: number): Promise<void> {
    this.go_?.done(); this.loose = false; const from = this.s, far = Math.abs(to - from);
    if (far < 0.002) { this.s = this.want = to; return Promise.resolve(); }
    return new Promise((done) => { this.go_ = { from, to, t: 0, T: this.calm ? 0.01 : clamp(1.35 + 0.95 * Math.sqrt(far), 1.5, 4.4), done: () => { this.go_ = null; done(); } }; });
  }
  into(id: string) { this.sharpen(this.card(id)); if (this.riding) { const c = this.card(id), w = told(id).lap?.way[0], [x, y, d] = w ?? [0.5, 0.5, 0], s = (EYE + d) / EYE; this.dock.set((x * 2 - 1) * c.aspect * s, (1 - y * 2) * s, -d).add(c.at); } return this.dive(1, this.riding ? 2.1 : 1.5); }
  outOf(_id: string) { return this.in ? this.dive(0, 1.5 * Math.sqrt(this.in)) : Promise.resolve(); }
  private dive(to: number, T: number): Promise<void> { this.inTo?.done(); return new Promise((done) => { this.inTo = { to, from: this.in, t: 0, T: this.calm ? 0.01 : T, done: () => { this.inTo = null; done(); } }; }); }

  // ── Hands ──
  /** The stops there are to stop at now. */
  private get stops() { return this.people ? FOUND : ALL; }
  private nearest(s: number) { return this.stops.reduce((a, b) => (Math.abs(b - s) < Math.abs(a - s) ? b : a)); }
  get nearestId() { return this.cards[this.nearest(this.s)].id; }
  /** Moved along by hand, in stops: a wheel, or a finger, which holds on to it until release(). Below the first picture is the way back to Earth. */
  nudge(by: number, held = false) {
    if (this.go_ || this.in > 0 || this.inTo) return;
    if (!this.loose || this.settling !== null) this.since = this.want;
    this.settling = null;
    this.loose = true;
    this.held = held;
    this.idle = 0;
    this.want = clamp(this.want + by, HOME, this.stops[this.stops.length - 1]);
  }
  private held = false;
  /** Where this push began. A second push can interrupt a glide. */
  private since = 0;
  private settling: number | null = null;
  private meant() {
    const l = this.stops, to = this.nearest(this.want), d = this.want - this.since;
    // A small push goes one stop. Reversing toward the same picture
    // during its glide must not skip past it in the opposite direction.
    const by = Math.sign(d);
    if (to === this.nearest(this.since) && Math.abs(d) > 0.15 && (this.want - to) * by > 0.15) {
      return l[clamp(l.indexOf(to) + by, 0, l.length - 1)];
    }
    return to;
  }
  /** Let go: to whichever is meant. True when that is back past the first of them, home. */
  release(speed = 0, cancelled = false): boolean {
    if (!this.loose || !this.held) return false;
    this.held = false;
    this.idle = 1;
    const l = this.stops, start = this.nearest(this.since);
    if (cancelled) { this.want = this.settling = start; return false; }
    const flick = Math.abs(speed) > 0.5;
    const home = start === l[0] && (flick ? speed < 0 : this.want < l[0] - 0.25);
    this.want = this.settling = flick ? l[clamp(l.indexOf(start) + Math.sign(speed), 0, l.length - 1)] : this.meant();
    return home;
  }
  /** Normalise away the camera's head start when it comes through a picture.
   * The distance readout starts at the object we just left. */
  get along() {
    const move = this.go_;
    if (!move || move.sail === undefined) return this.riding ? Math.floor(this.s) : this.s;
    const start = Math.floor(move.from);
    return start + (this.s - move.from) * (move.to - start) / (move.to - move.from || 1);
  }
  /** How far before the first picture the hand has pushed: from about -0.5 on, back toward Earth. */
  get lag() { return this.want - this.stops[0]; }
  /** The one after the one in front, or before it: null past either end. */
  next(by: 1 | -1): string | null {
    // A reversal steps back from the intended picture. Accelerating
    // through the wheel threshold is still part of the same push.
    const l = this.stops, reversing = (this.want - this.since) * by < 0;
    let at = this.nearest(this.go_?.to ?? this.want);
    if (this.loose) at = this.settling ?? (reversing ? this.meant() : at);
    return this.cards[l[l.indexOf(at) + by]]?.id ?? null;
  }
  /** Looked round, as far as a picture can be: -1 to 1 each way. */
  look(x: number, y: number) { this.lean.tx = clamp(x, -1, 1); this.lean.ty = clamp(y, -1, 1); }
  /** What is under a point of the page. */
  pick(x: number, y: number): string | null {
    const ray = new THREE.Raycaster(); ray.setFromCamera(new THREE.Vector2((x / this.w) * 2 - 1, 1 - (y / this.h) * 2), this.cam); let best: string | null = null, far = Infinity;
    for (const c of this.cards) {
      if (c.lit < 0.12 || !this.stops.includes(c.i)) continue; const t = (c.at.z - ray.ray.origin.z) / ray.ray.direction.z; if (t <= 0.4 || t > far) continue;
      const px = ray.ray.origin.x + ray.ray.direction.x * t - c.at.x, py = ray.ray.origin.y + ray.ray.direction.y * t - c.at.y; if (Math.abs(px) < c.aspect * 0.94 && Math.abs(py) < 0.94) { best = c.id; far = t; }
    }
    return best;
  }

  // ── Every frame ──
  frame(dt: number) {
    if (this.w !== innerWidth || this.h !== innerHeight) this.size(innerWidth, innerHeight);
    if (this.reconnected && this.on && !globalThis.document?.hidden && !this.pictures.signal.aborted) {
      this.reconnected = false;
      for (const i of this.stops) {
        const c = this.cards[i];
        if (c.missing && c.missing.network !== this.network) {
          if (c.missing.part === 'card') void this.load(c, this.pictures.signal);
          else void this.depth(c, this.pictures.signal, c.missing.ground);
        }
        if (c.fine === 'missed' && c.missedFineOn !== this.network) c.fine = 'no';
      }
    }
    // Glides and dives sample a fixed path by time. Only dragging needs
    // the smaller step that keeps a fresh input from moving too far.
    const go = this.go_;
    const coasting = this.loose && !this.held && this.idle > 0;
    dt = clamp(dt, 0, go || this.inTo ? 0.5 : coasting ? 0.25 : 0.05);
    this.clock += dt;
    if (go) { go.t += dt; const u = clamp(go.t / go.T, 0, 1), e = go.sail === undefined ? glide(u) : lerp(glide(u), 1 - Math.pow(1 - u, 2.6), go.sail); this.s = this.want = lerp(go.from, go.to, e); if (go.t >= go.T) { this.s = this.want = go.to; go.done(); } }
    else if (this.loose) {
      // Choose once when the push ends. Reinterpreting the remaining
      // distance as new input made the view oscillate between pictures.
      if (!this.held) this.idle += dt;
      if (this.idle > 0.22 && this.want > -0.6) {
        const to = this.settling ??= this.meant();
        this.want += (to - this.want) * (1 - Math.exp(-dt * 6));
        if (Math.abs(this.want - to) < 0.001) this.want = to;
      }
      this.s += (this.want - this.s) * (1 - Math.exp(-dt * 7)); if (this.idle > 1 && Math.abs(this.s - this.want) < 0.0005) { this.s = this.want; this.loose = false; }
    }
    const I = this.inTo; if (I) { I.t += dt; this.in = lerp(I.from, I.to, glide(clamp(I.t / I.T, 0, 1))); if (I.t >= I.T) { this.in = I.to; I.done(); } }
    this.pose(dt); this.light(dt); this.fly(dt); this.draw();
    if (Math.abs(this.s - this.lastS) > 0.0005) { this.lastS = this.s; this.events.onMove(this.s); }
    const c = this.cards[this.nearest(this.s)], near = Math.abs(c.i - this.s) < 0.32 ? c.id : null; if (near !== this.nearId) { this.nearId = near; this.events.onNear(near); if (near && !go) this.sharpen(c); }
    if (near && !go && c.fine === 'no') this.sharpen(c);
  }
  private pose(dt: number) {
    const L = this.lean, k = 1 - Math.exp(-dt * 3.2); L.x += (L.tx - L.x) * k; L.y += (L.ty - L.y) * k;
    const at = this.poseAt(this.s), c = this.cards[this.nearest(this.s)], rest = (1 - this.in) * smoothstep(0.5 - Math.abs(c.i - this.s), 0, 0.5);
    // It leans round the picture with the hand, and a little by itself: that is what shows how deep it is.
    if (rest > 0) { const d = at.p.z - c.at.z, a = (L.x * 0.16 + (this.calm ? 0 : 0.045 * Math.sin(this.clock * 0.21))) * rest, b = (L.y * 0.10 + (this.calm ? 0 : 0.025 * Math.sin(this.clock * 0.17 + 1))) * rest, turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(-b, a, 0, 'YXZ')), r = at.p.clone().sub(c.at); at.p.copy(c.at).add(r.applyQuaternion(turn)); at.q.premultiply(turn); if (d < 0) at.p.z = Math.max(at.p.z, c.at.z + 0.6); }
    if (this.in > 0) { const to = this.eyeOf(this.cards[Math.round(this.s)]); at.p.lerp(to.p, this.in); at.q.slerp(to.q, this.in); at.fov = lerp(at.fov, to.fov, this.in); }
    if (this.riding && !this.calm) at.fov += 9 * this.push * (1 - this.in);
    const was = this.cam.position.clone(); this.cam.position.copy(at.p); this.cam.quaternion.copy(at.q); this.cam.fov = at.fov; this.cam.updateProjectionMatrix(); this.cam.updateMatrixWorld();
    const v = at.p.clone().sub(was).divideScalar(Math.max(dt, 1e-3)), speed = v.length() > 200 ? 0 : v.length(); this.push += (clamp(speed / 9, 0, 1) - this.push) * (1 - Math.exp(-dt * 4)); this.eye.copy(at.p);
    const u = this.dust.material.uniforms; u.uEye.value.copy(at.p); u.uMove.value.copy(v).multiplyScalar(speed ? 0.035 : 0); u.uK.value = (0.10 + 0.5 * this.push) * (1 - this.in);
  }
  private light(dt: number) {
    const only = this.stops, u = this.sky.material.uniforms, out = smoothstep(this.s, HOME, HOME + 0.8);
    this.sky.quaternion.copy(this.turned);
    const cover = this.cards[Math.round(this.s)]?.mesh.visible ? this.in : 0;
    u.uGain.value = (this.ahead ? 3.2 : lerp(1, 3.4, out)) * (1 - cover) ** 2;
    for (const c of this.cards) {
      const m = c.mesh.material.uniforms, off = c.i - this.s, ahead = this.eye.z - c.at.z;
      // Once out of range, sharpen would discard a late decode. Cancel
      // it here, and let a failed picture try again on a return visit.
      if ((c.fine === 'asked' || c.fine === 'missed') && Math.abs(off) > 0.6 && this.go_?.to !== c.i) this.dropFine(c);
      // The one in front at its full light; the ones beyond it dimmer; one that is gone past thins out before it is walked into.
      let to = only.includes(c.i) && c.mesh.visible ? (Math.abs(off) < 0.5 ? 1 : lerp(1, 0.5, clamp((Math.abs(off) - 0.5) * 1.6, 0, 1))) * smoothstep(3.6, 1.4, off) * (this.ahead ? smoothstep(this.s, HOME + 0.1, HOME + 0.3) : smoothstep(this.s, HOME + 0.1, HOME + 0.65)) : 0;
      to *= smoothstep(ahead, 0.25, 1.5); if (this.in > 0 && Math.round(this.s) !== c.i) to *= 1 - this.in;
      c.lit += (to - c.lit) * (1 - Math.exp(-dt * 9)); if (this.in === 1 && Math.round(this.s) === c.i) c.lit = 1; m.uLit.value = c.lit; c.mesh.renderOrder = -Math.round(ahead * 10) / 1000;
      // At zero light both colour and alpha are zero. Keep mesh.visible
      // for upload readiness and preserve every frame of a fade.
      c.mesh.material.visible = c.lit > 0;
      const k = Math.round(this.s) === c.i ? this.in : 0; m.uSoft.value = 1 - smoothstep(k, 0.25, 0.9); m.uOpen.value = 1 - smoothstep(k, 0.3, 1); if (c.fine === 'in' && m.uFine.value < 1) m.uFine.value = Math.min(1, m.uFine.value + dt * 2.5);
    }
    const home = this.stopAt(HOME), e = this.earth; e.position.copy(home.p).add(DIR.clone().applyQuaternion(home.q).multiplyScalar(120)); (e.material as THREE.SpriteMaterial).opacity = this.ahead ? 0 : 0.9 * (1 - out);
  }
  /** Where she sits when she flies by herself: as on the way out (out.ts), in the middle and low. */
  private berth(q: THREE.Quaternion) {
    const d = 1.5, t = Math.tan((this.cam.fov * DEG2RAD) / 2) * d, bob = this.calm ? 0 : 1;
    const x = (this.tall ? 0.04 : 0.10) * t * this.cam.aspect + 0.02 * bob * Math.sin(this.clock * 0.5);
    const y = (this.tall ? -0.11 : -0.30) * t + 0.014 * bob * Math.sin(this.clock * 0.7);
    return new THREE.Vector3(x, y, -d - 0.12 * this.push).applyQuaternion(q).add(this.eye);
  }
  /** Starship, ahead: she leads the way, and waits. */
  private fly(dt: number) {
    const g = this.lead.group; if (!this.lead.ship.ready) return; const c = this.cards[this.nearest(this.s)], ride = this.riding;
    this.shipK += (((this.s > HOME + 0.25 || this.ahead) && (ride || this.in < 0.6) ? 1 : 0) - this.shipK) * (1 - Math.exp(-dt * 1.8)); g.visible = this.shipK > 0.02; if (!g.visible) return;
    if (c.tint && this.push < 0.3) this.lead.in(`line-${c.id}`, c.tint);
    const tall = this.tall, d = 1.5, t = Math.tan((this.cam.fov * DEG2RAD) / 2) * d, bob = this.calm ? 0 : 1, was = this.shipAt.clone();
    if (ride) {
      // Follow the camera even at peak speed. Easing the world position separately
      // let the camera catch the ship on the fast approach to the first photo.
      this.shipAt.copy(this.berth(this.cam.quaternion));
      const go = this.go_;
      if (go?.offset) this.shipAt.addScaledVector(go.offset, 1 - glide(go.t / go.T));
      if (this.in > 0) this.shipAt.lerp(this.dock, glide(this.in));
    } else {
      const x = (tall ? 0.30 : 0.42) * t * this.cam.aspect + 0.03 * bob * Math.sin(this.clock * 0.5), y = (tall ? -0.08 : -0.44) * t + 0.02 * bob * Math.sin(this.clock * 0.7), ahead = d + 0.9 * this.push + this.in * 2.6, to = new THREE.Vector3(x * (1 - this.in * 0.7), y, -ahead).applyQuaternion(this.cam.quaternion).add(this.eye);
      this.shipAt.lerp(to, 1 - Math.exp(-dt * (this.push > 0.2 ? 9 : 4))); if (this.shipAt.distanceTo(to) > 3) this.shipAt.copy(to);
    }
    const v = this.shipAt.clone().sub(was).applyQuaternion(this.cam.quaternion.clone().invert()), yaw = clamp(Math.atan2(v.x, Math.abs(v.z) + 0.02), -0.8, 0.8) * this.push + (ride ? 0.24 * (1 - this.in) : 0.42) * (1 - this.push); this.yaw += (yaw - this.yaw) * (1 - Math.exp(-dt * 3)); this.bank += (clamp(-v.x * 14, -0.9, 0.9) - this.bank) * (1 - Math.exp(-dt * 3));
    // As large as she is on the way out; into a picture, as small as she is in it.
    this.big += ((ride ? 1 : 0) - this.big) * (1 - Math.exp(-dt * 3)); const size = lerp(7 * (tall ? 0.72 : 1), tall ? 5.6 : 8.6, this.big); g.position.copy(this.shipAt); g.quaternion.copy(this.cam.quaternion).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0.12 * (1 - this.push), -this.yaw, 0, 'YXZ'))); g.scale.setScalar(ride ? Math.exp(lerp(Math.log(size), 0, glide(this.in))) : size * (0.3 + 0.7 * this.shipK));
    this.lead.update(dt, 0.12 + 0.88 * Math.max(this.push, this.inTo?.to === 1 ? this.in : 0), this.bank, this.sunny.copy(c.at).sub(this.shipAt).normalize(), this.eye);
  }
  private sunny = new THREE.Vector3();
  private draw() {
    const r = this.renderer, was = { tone: r.toneMapping, exp: r.toneMappingExposure, space: r.outputColorSpace }; r.setRenderTarget(null);
    r.toneMapping = THREE.NoToneMapping; r.clear(); r.render(this.scene, this.cam); r.toneMapping = was.tone; r.toneMappingExposure = was.exp; r.outputColorSpace = was.space; this.lead.draw(this.cam);
  }
  /** How the camera is turned where the line begins, for space to take over from. */
  get home() { return this.stopAt(HOME).q; }
}

/** A picture's own light, 48 pixels across: what the steel of the ship is to reflect. */
function tintOf(b: ImageBitmap, aspect: number) {
  // The ship can keep its current reflection if canvas readback is
  // unavailable. The photograph itself can still be uploaded to WebGL.
  const w = 48, h = Math.max(8, Math.round(48 / aspect)), c = document.createElement('canvas');
  c.width = w; c.height = h;
  try {
    const g = c.getContext('2d', { willReadFrequently: true });
    if (!g) return null;
    g.drawImage(b, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h).data, rgb = new Float32Array(w * h * 3); for (let i = 0; i < w * h; i++) for (let k = 0; k < 3; k++) rgb[i * 3 + k] = (d[i * 4 + k] / 255) ** 2; return { w, h, rgb };
  } catch { return null; }
  finally { c.width = c.height = 0; }
}
/** Everything the line says about a picture. */
export const told = (id: string) => PLACES.find((p) => p.id === id)!;
export { turnTo };
