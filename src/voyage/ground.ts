/**
 * Roman's picture itself, as a place: every pixel of it, on the shape its
 * clouds were given. Each point stands on the line it was photographed along,
 * so from where Roman was it is the picture exactly, and from anywhere else it
 * is a landscape made of the picture's own light. Nothing is lit or painted.
 *
 * It comes in squares (scripts/voyage/ground.py), each on its own piece of the
 * shape: first out of the whole picture, small; then its own at half size; then
 * sharp, for the ones the camera is close to.
 */
import * as THREE from 'three';
import { decodeBitmap, file, letGo, uploadTexture, type PlaceData } from './load';

const VERT = /* glsl */ `precision highp float; in vec4 position; uniform mat4 viewMatrix, projectionMatrix; uniform float uEye, uAspect, uOpen, uLift; uniform vec4 uAt; out vec2 vAll, vOwn; out float vEdge;
  void main() {
    float z = position.z * uOpen - uLift, s = (z + uEye) / uEye; vAll = position.xy; vOwn = (position.xy - uAt.xy) / uAt.zw; vEdge = position.w;
    gl_Position = projectionMatrix * viewMatrix * vec4((position.x * 2. - 1.) * uAspect * s, (1. - position.y * 2.) * s, -z, 1.);
  }`;
const FRAG = /* glsl */ `precision highp float; in vec2 vAll, vOwn; in float vEdge; out vec4 o; uniform sampler2D tAll, tHalf, tFull; uniform float uHalf, uFull, uFade, uOpen, uSoft;
  void main() {
    // Eight pixels of a square's 1024 are its neighbour's, so that nothing shows where they meet.
    vec2 q = vOwn * .984375 + .0078125; vec3 c = texture(tAll, vAll).rgb; if (uHalf > 0.) c = mix(c, texture(tHalf, q).rgb, uHalf); if (uFull > 0.) c = mix(c, texture(tFull, q).rgb, uFull);
    float a = 1.; if (uSoft > 0.) { vec2 e = abs(vOwn * 2. - 1.); a = smoothstep(1., .72, max(length(e) * .92, max(e.x, e.y))) * uFull; if (a < .004) discard; }
    o = vec4(c * uFade * mix(1., vEdge, uOpen), 1.) * a;
  }`;

/** How far back every point is, and how much is left of it near the picture's edge. */
export interface Relief { nx: number; ny: number; deep: Float32Array; edge: Float32Array }
export function deepAt(r: Relief, u: number, v: number): number {
  const x = Math.min(r.nx - 1e-3, Math.max(0, u * r.nx)), y = Math.min(r.ny - 1e-3, Math.max(0, v * r.ny)), i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j, k = j * (r.nx + 1) + i, d = r.deep; return (d[k] * (1 - a) + d[k + 1] * a) * (1 - b) + (d[k + r.nx + 1] * (1 - a) + d[k + r.nx + 2] * a) * b;
}

// A medium and a full tile may arrive out of order. Keep their budgets
// independent, including the time between decoding and the first upload.
interface TileRequest { pending: boolean; failures: number; after: number }
const request = (): TileRequest => ({ pending: false, failures: 0, after: 0 });

export interface Square { mesh: THREE.Mesh<THREE.BufferGeometry, THREE.RawShaderMaterial>; mid: THREE.Vector3; r: number; /** Which part of the picture: left, top, width, height. */ at: THREE.Vector4; /** Its middle, laid out (endless.ts). */ laid: THREE.Vector3; /** A close-up laid over the squares; and one that no slope may pull out of shape. */ soft: boolean; flat: boolean; url: (sharp: boolean) => string; half: THREE.Texture | null; full: THREE.Texture | null; md: TileRequest; hd: TileRequest; seen: boolean; sharp: boolean; /** Last wanted sharp. */ last: number }
const EYE = 2.4;

export class Ground {
  private scene = new THREE.Scene(); private finds = new THREE.Scene(); private squares: Square[] = []; private near = new Map<string, Square>(); private none = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); private loading = 0; private readonly requests = new AbortController(); private t = 0; private look = 0; private box = new THREE.Frustum(); private m = new THREE.Matrix4(); private all: THREE.Texture; private ready: { q: Square; t: THREE.Texture; sharp: boolean }[] = [];
  private retrying = 0;
  constructor(private d: PlaceData, private u: Record<string, THREE.IUniform>, private lite: boolean) {
    globalThis.addEventListener?.('online', () => {
      // The next visible frame can recover even previously exhausted files.
      for (const q of this.pieces) {
        q.md.failures = q.md.after = q.hd.failures = q.hd.after = 0;
      }
      this.look = 0;
    }, { signal: this.requests.signal });
    this.none.needsUpdate = true; this.all = d.picture; const [cols, rows] = d.grid, step = lite ? 2 : 1, w = d.relief.nx / cols, h = d.relief.ny / rows;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { const q = this.piece([c / cols, r / rows, 1 / cols, 1 / rows], w / step, h / step, (s) => file(`${d.id}/${s ? 'hd' : 'md'}/${c}_${r}.webp`)); this.squares.push(q); this.scene.add(q.mesh); }
  }
  // A sheet can visit the same list several times per frame. Extend it only
  // when adding a close-up, keeping the grid alone for the tile budget.
  private withDetails?: Square[];
  get pieces(): Square[] { return this.withDetails ?? this.squares; }
  /** Told of every new one. */
  added: ((q: Square) => void) | null = null;
  /** A piece of the picture (left, top, width, height: fractions of it) on its piece of the shape. */
  private piece(at: [number, number, number, number], nx: number, ny: number, url: Square['url'], soft = false, /** One flat piece, as deep as its middle, and as bright at the picture's edge as anywhere: a close-up of something small, which no slope may pull out of shape. */ flat = false): Square {
    const { relief, aspect: A } = this.d, level = deepAt(relief, at[0] + at[2] / 2, at[1] + at[3] / 2), p = new Float32Array((nx + 1) * (ny + 1) * 4), ix = new Uint16Array(nx * ny * 6), min = new THREE.Vector3(Infinity, Infinity, Infinity), max = min.clone().negate(), e = new THREE.Vector3(); let i = 0;
    for (let y = 0; y <= ny; y++) for (let x = 0; x <= nx; x++) { const u = at[0] + (x / nx) * at[2], v = at[1] + (y / ny) * at[3], z = flat ? level : deepAt(relief, u, v), s = (EYE + z) / EYE, k = Math.min(relief.ny, Math.max(0, Math.round(v * relief.ny))) * (relief.nx + 1) + Math.min(relief.nx, Math.max(0, Math.round(u * relief.nx))); p[i++] = u; p[i++] = v; p[i++] = z; p[i++] = flat ? 1 : relief.edge[k]; e.set((u * 2 - 1) * A * s, (1 - v * 2) * s, -z); min.min(e); max.max(e); }
    i = 0; for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) { const a = y * (nx + 1) + x, b = a + nx + 1; ix[i++] = a; ix[i++] = b; ix[i++] = a + 1; ix[i++] = a + 1; ix[i++] = b; ix[i++] = b + 1; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 4)); g.setIndex(new THREE.BufferAttribute(ix, 1));
    const m = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide, transparent: soft, depthWrite: !soft, depthTest: !flat, polygonOffset: soft, polygonOffsetFactor: -2, polygonOffsetUnits: -4, blending: soft ? THREE.CustomBlending : THREE.NoBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: { uEye: this.u.uEye, uOpen: this.u.uOpen, uFade: this.u.uFade, uAspect: { value: A }, uAt: { value: new THREE.Vector4(...at) }, tAll: { value: this.all }, tHalf: { value: this.none }, tFull: { value: this.none }, uHalf: { value: 0 }, uFull: { value: 0 }, uSoft: { value: soft ? 1 : 0 }, /** A patch lies a hair nearer than the ground it is laid over. */ uLift: { value: soft && !flat ? 0.005 : 0 } } });
    const mesh = new THREE.Mesh(g, m), mid = min.clone().add(max).multiplyScalar(0.5); mesh.frustumCulled = false; const q: Square = { mesh, mid, r: mid.distanceTo(max), at: new THREE.Vector4(...at), laid: new THREE.Vector3((at[0] * 2 + at[2] - 1) * A, 1 - at[1] * 2 - at[3], 0), soft, flat, url, half: null, full: null, md: request(), hd: request(), seen: false, sharp: false, last: -1 }; this.added?.(q); return q;
  }
  /** Roman's full size round a find, laid over the squares: once it is wanted. */
  bring(id: string, x: number, y: number, w: number, /** Somebody's own close-up of what they found. */ theirs = false) {
    if (this.near.has(id)) return;
    const h = w * this.d.aspect, q = this.piece([x - w / 2, y - h / 2, w, h], 48, 48, () => file(`${this.d.id}/${theirs ? `found/${id}` : `${id}-true`}.webp`), true, theirs);
    this.near.set(id, q);
    (this.withDetails ??= this.squares.slice()).push(q);
    this.finds.add(q.mesh);
    this.fetch(q, true);
  }
  private fetch(q: Square, sharp: boolean) {
    const item = sharp ? q.hd : q.md;
    if (this.loading >= 6 || q.full || item.pending || item.after > this.t) return;
    if (!sharp && (q.half || q.hd.pending)) return;
    // Cached previews and close-ups can still work offline. Full tiles
    // bypass the worker. Never send a cache-busting retry while offline.
    const attempt = item.failures;
    if (globalThis.document?.hidden || this.requests.signal.aborted) return;
    if (globalThis.navigator?.onLine === false && (attempt || (sharp && !q.soft))) return;
    // Leave at least four slots for fresh tiles on the next approach.
    if (attempt && this.retrying >= 2) return;
    if (attempt) this.retrying++;
    item.pending = true;
    this.loading++;
    decodeBitmap(q.url(sharp), this.requests.signal, attempt).then(b => {
      if (this.requests.signal.aborted) { b.close(); return; }
      const t = new THREE.Texture(b as unknown as HTMLImageElement);
      t.flipY = false;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.magFilter = THREE.LinearFilter;
      t.anisotropy = this.lite ? 4 : 8;
      t.needsUpdate = true;
      this.ready.push({ q, t: letGo(t), sharp });
    }).catch(() => this.miss(item)).finally(() => {
      this.loading--;
      if (attempt) this.retrying--;
    });
  }
  private miss(item: TileRequest) {
    item.pending = false;
    if (this.requests.signal.aborted) return;
    // Decoding and uploading share the three attempts per resolution.
    // Backoff costs no timer or download slot while the scene is paused.
    item.failures++;
    item.after = this.t + ([1, 4][item.failures - 1] ?? Infinity);
  }
  private get sharpLimit() { return this.lite ? 12 : 40; }
  // Keep a few extra full-size squares for turns. A fast flight can bring
  // six uploads between visibility checks, so make room at upload time.
  private get capacity() { return Math.ceil(this.sharpLimit * 1.3); }
  private makeRoom(extra = 0) {
    if (this.squares.length <= this.capacity) return;
    const held = this.squares.filter(q => q.full);
    let excess = held.length + extra - this.capacity;
    if (excess <= 0) return;
    for (const q of held.sort((a, b) => a.last - b.last)) {
      const u = q.mesh.material.uniforms;
      // Never trade detail in view for the overview image. Direct HD
      // loads may have no medium-size fallback until they leave the view.
      if (q.sharp || (q.seen && (!q.half || u.uHalf.value < 1))) continue;
      q.full!.dispose();
      q.full = null;
      u.uFull.value = 0;
      u.tFull.value = this.none;
      if (--excess === 0) return;
    }
  }
  /** px: pixels of the screen in one half height, one half height off. Sees to it that what is close is sharp, a little at a time. */
  update(dt: number, r: THREE.WebGLRenderer, cam: THREE.PerspectiveCamera, px: number, /** Where the camera will be in a moment. */ soon: THREE.Vector3 | null = null, /** Laid out: how far the nearest copy of one is, and whether it is in sight. */ copy: ((q: Square) => { d: number; seen: boolean }) | null = null) {
    this.t += dt;
    const got = this.ready.shift();
    if (got) (got.sharp ? got.q.hd : got.q.md).pending = false;
    const fits = this.squares.length <= this.capacity;
    if (got && fits && !got.sharp && got.q.full && got.q.mesh.material.uniforms.uFull.value === 1) {
      // A delayed medium image can arrive after the full one is on screen.
      got.t.dispose();
    } else if (got) {
      const { q, t, sharp } = got, u = q.mesh.material.uniforms;
      if (sharp && !q.soft && !q.full) this.makeRoom(1);
      const item = sharp ? q.hd : q.md;
      try { uploadTexture(r, t, this.requests.signal); }
      catch { this.miss(item); return; }
      item.failures = item.after = 0;
      if (sharp) {
        q.full?.dispose();
        q.full = t;
        u.tFull.value = t;
        u.uFull.value = 0;
      } else {
        q.half?.dispose();
        q.half = t;
        u.tHalf.value = t;
        u.uHalf.value = 0;
      }
    }
    for (const q of this.pieces) {
      const u = q.mesh.material.uniforms;
      if (q.half && u.uHalf.value < 1) u.uHalf.value = Math.min(1, u.uHalf.value + dt * 3);
      if (q.full && u.uFull.value < 1) u.uFull.value = Math.min(1, u.uFull.value + dt * 2.5);
      // If the entire grid fits, a full tile is permanent. Keep the
      // smaller copy only long enough to finish the crossfade.
      if (fits && q.half && q.full && u.uFull.value === 1) {
        q.half.dispose();
        q.half = null;
        u.tHalf.value = this.none;
        u.uHalf.value = 0;
      }
    }
    if (this.requests.signal.aborted || --this.look > 0) return;
    this.look = 6; this.box.setFromProjectionMatrix(this.m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)); const ball = new THREE.Sphere(), most = this.sharpLimit, have = (this.d.grid[1] * 504) / 2, list = this.squares.map((q) => { if (copy) { const { d, seen } = copy(q), off = Math.max(0.05, d - q.r * 0.8); return { q, seen, need: px / off / have, d: off }; } ball.set(q.mid, q.r); const d = Math.max(0.05, Math.min(cam.position.distanceTo(q.mid), soon ? soon.distanceTo(q.mid) : Infinity) - q.r * 0.8), seen = this.box.intersectsSphere(ball) || (!!soon && soon.distanceTo(q.mid) < 0.6); return { q, seen, need: px / d / have, d }; }).sort((a, b) => (a.seen === b.seen ? a.d - b.d : a.seen ? -1 : 1));
    // Close-ups share the limit, including those requested while offline
    // or while the six slots were already in use.
    for (const q of this.near.values()) if (!q.full) this.fetch(q, true);
    let sharp = 0;
    for (const { q, seen, need } of list) {
      q.seen = seen;
      q.sharp = seen && need > 0.9 && sharp < most && q.hd.after !== Infinity;
      if (q.sharp) {
        q.last = this.t;
        sharp++;
        if (q.half || need > 2 || q.md.failures) this.fetch(q, true);
      }
      if (!this.lite || (seen && need > 0.3)) this.fetch(q, false);
    }
    this.makeRoom();
  }
  /** Everything that has come in shown at once, not faded in. */
  finish() { for (const q of this.pieces) { const u = q.mesh.material.uniforms; if (q.half) u.uHalf.value = 1; if (q.full) u.uFull.value = 1; } }
  /** Whether everything in view is as sharp as it is going to be. */
  get settled() { return !this.loading && !this.ready.length; }
  draw(r: THREE.WebGLRenderer, c: THREE.PerspectiveCamera) {
    const ball = new THREE.Sphere(); this.box.setFromProjectionMatrix(this.m.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse)); for (const q of this.squares) q.mesh.visible = this.box.intersectsSphere(ball.set(q.mid, q.r * 1.1)); r.render(this.scene, c); if (this.near.size) r.render(this.finds, c);
  }
  /** The camera can still draw and finish crossfades on its way out. */
  stopRequests() {
    this.requests.abort();
    for (const x of this.ready) x.t.dispose();
    this.ready.length = 0;
  }
  dispose() {
    this.stopRequests();
    for (const q of this.pieces) {
      q.mesh.geometry.dispose();
      q.mesh.material.dispose();
      q.half?.dispose();
      q.full?.dispose();
    }
    this.none.dispose();
  }
}
