/**
 * Draws a picture without an end (endless.ts says where everything is): every copy of the
 * ground in sight, and of the stars and galaxies that stand in front of it.
 *
 * One sheet after another, the one that is furthest first, each over the last: where a
 * sheet thins out toward the eye's level, or opens for somebody going through it, there is
 * the next. On a sheet the copies are drawn one kind after another, each running out over
 * the ones before it. Those further off are one coarse landscape each, all in one go; close
 * by they are the squares that ground.ts keeps sharp.
 */
import * as THREE from 'three';
import { BENT, ROUND, SEEN, type Copy, type Endless, type Slot } from './endless';
import type { Ground, Square } from './ground';
import { deepAt } from './ground';
import type { Cuts, PlaceData } from './load';

/** Where whoever looks is, for one frame. */
export interface Sight {
  /** 0: as it was taken, 1: laid out without an end. */ free: number;
  /** The eye, in the picture as it was taken. */ from: THREE.Vector3;
  /** Starship, from the eye; and how far open the way through a sheet is, 0 to 1. */ ship: THREE.Vector3; hole: number;
}

const VERT = /* glsl */ `precision highp float; in vec4 position; in float high; in vec4 over, gain;
  #ifdef MANY
    in vec4 iAt; in vec2 iHow;
  #else
    uniform vec4 uCopy; uniform vec2 uHow;
    #define iAt uCopy
    #define iHow uHow
  #endif
  uniform float uEye, uAspect, uOpen, uLift, uTop, uFree, uSpan; uniform vec4 uAt; uniform vec3 uFrom; uniform float uWide; out vec2 vAll, vOwn; out float vEdge, vPsi, vCover, vHome; out vec3 vRel, vGain; ${BENT}
  void main() {
    // Every kind a hair nearer than the ones before it, whichever side it is seen from: where they meet they are at one height, as near as 256 steps can say it.
    float kind = iHow.x, lift = (uLift + kind * .0045) * uTop; vec2 q = vec2((position.x * 2. - 1.) * uAspect, 1. - position.y * 2.);
    vec3 p = bent(iAt.xyz, vec2(uSide, 1.) * iAt.w * uWide, q, high + lift, vPsi);
    if (uFree < 1. && iHow.y > .5) { float z = position.z * uOpen - lift, s = (z + uEye) / uEye; p = mix(vec3(q * s, -z) - uFrom, p, uFree); }
    vRel = p; gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * p, 1.); vAll = position.xy; vOwn = (position.xy - uAt.xy) / uAt.zw; vEdge = position.w; vHome = iHow.y;
    vCover = kind < .5 ? mix(1., over.w, uFree) : kind < 1.5 ? over.x : kind < 2.5 ? over.y : over.z; vGain = exp2((gain.rgb - .5) * 2. * uSpan);
  }`;
const FRAG = /* glsl */ `precision highp float; in vec2 vAll, vOwn; in float vEdge, vPsi, vCover, vHome; in vec3 vRel, vGain; out vec4 o; uniform sampler2D tAll, tHalf, tFull; uniform float uHalf, uFull, uFade, uOpen, uSoft, uFree, uFar; ${SEEN}
  void main() {
    vec2 q = vOwn * .984375 + .0078125; vec3 c = texture(tAll, vAll).rgb; if (uHalf > 0.) c = mix(c, texture(tHalf, q).rgb, uHalf); if (uFull > 0.) c = mix(c, texture(tFull, q).rgb, uFull);
    float a = vCover * mix(vHome, seen(vRel, vPsi), uFree); if (uSoft > 0.) { vec2 e = abs(vOwn * 2. - 1.); a *= smoothstep(1., .72, max(length(e) * .92, max(e.x, e.y))) * uFull; } if (a < .02) discard;
    o = vec4(c * mix(vec3(mix(1., vEdge, uOpen)), vGain * uFar, uFree) * uFade * a, a);
  }`;

/** The most copies of the stars in sight on one sheet, and how far off they are still drawn. */
const MOST = 64, STARS = 4.6;
const STAR_V = /* glsl */ `precision highp float; precision highp sampler2D; in vec3 position; uniform sampler2D tStars; uniform vec4 uCells[${MOST}]; uniform int uN; uniform float uEye, uAspect, uOpen, uFree, uFace, uPx, uWide; uniform vec2 uSheet; uniform vec3 uFrom; out vec2 vUv; out float vK; ${BENT} ${SEEN}
  void main() {
    int n = gl_InstanceID % uN; vec4 a = texelFetch(tStars, ivec2(n, 0), 0), b = texelFetch(tStars, ivec2(n, 1), 0), e = texelFetch(tStars, ivec2(n, 2), 0), C = uCells[gl_InstanceID / uN]; vec2 lean = texelFetch(tStars, ivec2(n, 3), 0).xy;
    float t = sign(C.w), home = step(1.5, abs(C.w)), psi, h = a.w * 2. * uAspect; vec2 m = vec2(uSide, 1.) * t, q = vec2((a.x * 2. - 1.) * uAspect, 1. - a.y * 2.); vec3 c = bent(C.xyz, m * uWide, q, b.x + b.y * uFace, psi);
    if (uFree < 1. && home > .5) { float z = a.z * uOpen, s = (z + uEye) / uEye; c = mix(vec3(q * s, -z) - uFrom, c, uFree); h *= mix(s, uWide, uFree); } else h *= uWide;
    float d = length(c); vec3 to = -c / d, right, up; vK = smoothstep(.30, 1.1, d / h) * smoothstep(5., 2.6, h / d * uPx / (e.z * 2048.)) * mix(home, b.w * seen(c, psi), uFree);
    if (b.z > .75) { float k = mix(uOpen, uSide * uFace, uFree); right = vec3(mix(1., m.x, uFree), 0., lean.x * k); up = vec3(0., mix(1., m.y, uFree), -lean.y * k); }
    else { right = normalize(cross(vec3(0., 1., 0.), to) + vec3(1e-5, 0., 0.)); up = cross(to, right); }
    vUv = vec2(e.x + (position.x * .5 + .5) * e.z, e.y + (.5 - position.y * .5) * e.z) * uSheet;
    gl_Position = vK < .004 ? vec4(2., 2., 2., 1.) : projectionMatrix * vec4(mat3(viewMatrix) * (c + (right * position.x + up * position.y) * h), 1.);
  }`;
const STAR_F = /* glsl */ `precision highp float; in vec2 vUv; in float vK; out vec4 o; uniform sampler2D tSheet; uniform float uFade;
  void main() { vec3 c = max(texture(tSheet, vUv).rgb - .008, 0.) * 1.008; if (c.r + c.g + c.b < .006) discard; o = vec4(c * vK * uFade, 0.); }`;

/** Numbers beside each point of a landscape: how high it stands laid out, and what happens near the picture's edges. */
export function lay(g: THREE.BufferGeometry, e: Endless, /** One flat piece, as high as its middle. */ level: number | null = null) {
  const p = g.getAttribute('position') as THREE.BufferAttribute, n = p.count, high = new Float32Array(n), over = new Uint8Array(n * 4), gain = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) { const u = p.getX(i), v = p.getY(i); high[i] = level ?? e.flat(u, v); e.edge(e.map.over, u, v, over, i * 4); e.edge(e.map.gain, u, v, gain, i * 4); }
  g.setAttribute('high', new THREE.BufferAttribute(high, 1)); g.setAttribute('over', new THREE.BufferAttribute(over, 4, true)); g.setAttribute('gain', new THREE.BufferAttribute(gain, 4, true));
}

type Uniforms = Record<string, THREE.IUniform>;
const quad = () => { const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]); return g; };

/** What it takes to draw one sheet. There are three: what is behind the nearest, the other one, and the nearest. */
class Layer {
  readonly scene = new THREE.Scene(); readonly u: Uniforms;
  private many: {
    mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.RawShaderMaterial>;
    at: THREE.InterleavedBufferAttribute; how: THREE.InterleavedBufferAttribute;
    range: { start: number; count: number };
  }[] = [];
  private pool: THREE.Mesh<THREE.BufferGeometry, THREE.RawShaderMaterial>[] = []; private stars: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.RawShaderMaterial> | null = null;
  constructor(private d: PlaceData, private g: Ground, coarse: THREE.BufferGeometry, shared: Uniforms, private none: THREE.Texture, table: THREE.DataTexture | null, wide: number) {
    const v = (x: unknown) => ({ value: x }); this.u = { ...shared, uSide: v(1), uLean: v(1), uRound: v(ROUND), uSeenRound: v(ROUND), uLevel: v(1), uFirm: v(1), uEdge: v(new THREE.Vector2()), uHole: v(new THREE.Vector2()), uShip: v(new THREE.Vector3()), uTop: v(1), uFree: v(0), uFrom: v(new THREE.Vector3()), uFace: v(1), uFar: v(1), uSpan: v(d.free!.span), uAspect: v(d.aspect) }; this.u.uWide = v(wide);
    for (let kind = 0; kind < 4; kind++) {
      const geo = new THREE.InstancedBufferGeometry(); geo.index = coarse.index; for (const n of Object.keys(coarse.attributes)) geo.setAttribute(n, coarse.getAttribute(n));
      // A distant copy always moves as one record: origin, turn, kind and home flag.
      const copies = new THREE.InstancedInterleavedBuffer(new Float32Array(MOST * 6), 6);
      copies.setUsage(THREE.DynamicDrawUsage);
      const at = new THREE.InterleavedBufferAttribute(copies, 4, 0);
      const how = new THREE.InterleavedBufferAttribute(copies, 2, 4);
      geo.setAttribute('iAt', at); geo.setAttribute('iHow', how);
      const mesh = new THREE.Mesh(geo, this.material(true)); mesh.frustumCulled = false; mesh.renderOrder = kind;
      this.scene.add(mesh);
      this.many.push({ mesh, at, how, range: { start: 0, count: 0 } });
    }
    if (d.cuts && table) {
      this.stars = new THREE.Mesh(quad(), new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: STAR_V, fragmentShader: STAR_F, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcColorFactor,
        uniforms: { ...this.u, tStars: v(table), uCells: v(Array.from({ length: MOST }, () => new THREE.Vector4())), uN: v(d.cuts.n), uPx: v(1000), uSheet: v(new THREE.Vector2(1, d.cuts.size[0] / d.cuts.size[1])), tSheet: v(d.cuts.sheet) } }));
      this.stars.frustumCulled = false; this.stars.renderOrder = 6; this.scene.add(this.stars);
    }
  }
  private material(many: boolean): THREE.RawShaderMaterial {
    const v = (x: unknown) => ({ value: x }), m = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide, transparent: true, depthWrite: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, defines: many ? { MANY: 1 } : {},
      uniforms: { ...this.u, uCopy: v(new THREE.Vector4()), uHow: v(new THREE.Vector2()), uAt: v(new THREE.Vector4(0, 0, 1, 1)), uLift: v(0), uSoft: v(0), tAll: v(this.d.picture), tHalf: v(this.none), tFull: v(this.none), uHalf: v(0), uFull: v(0) } }); return m;
  }
  /** Everything of a sheet put in its place. */
  set(slot: Slot, sight: Sight, sharp: (q: Square, c: Copy) => boolean, tall: number) {
    const { u } = this, S = slot, hole = sight.hole; u.uSide.value = S.s; u.uLean.value = THREE.MathUtils.clamp(-S.v / 0.6, -1, 1); u.uLevel.value = Math.abs(S.v); u.uFirm.value = S.firm; (u.uEdge.value as THREE.Vector2).set(...S.edge); u.uTop.value = S.s * S.v < 0 ? 1 : -1; u.uFree.value = sight.free; (u.uFrom.value as THREE.Vector3).copy(sight.from); u.uFace.value = S.face;
    // What is overhead is a little darker than what is under the ship, so that there is a way up.
    u.uFar.value = 1 - 0.14 * THREE.MathUtils.smoothstep(S.v, 0, 0.8); (u.uShip.value as THREE.Vector3).copy(sight.ship); (u.uHole.value as THREE.Vector2).set(0.004 + 0.07 * hole, 0.012 + 0.36 * hole);
    const n = [0, 0, 0, 0]; let near = 0;
    for (const c of S.copies) {
      const home = c.home && sight.free < 1; if (!c.home && sight.free <= 0) continue;
      if (c.near || home) {
        for (const q of this.g.pieces) {
          if (!sharp(q, c)) continue; const m = (this.pool[near] ??= this.fresh()), to = m.material.uniforms, of = q.mesh.material.uniforms; near++; m.visible = true; m.geometry = q.mesh.geometry; m.renderOrder = q.soft ? 4 + c.kind * 0.1 : c.kind; m.material.depthWrite = !q.soft;
          (to.uCopy.value as THREE.Vector4).set(c.o.x, c.o.y, c.o.z, c.t); (to.uHow.value as THREE.Vector2).set(c.kind, c.home ? 1 : 0); (to.uAt.value as THREE.Vector4).copy(of.uAt.value); to.uLift.value = q.soft ? 0.004 : 0; to.uSoft.value = of.uSoft.value; to.tHalf.value = of.tHalf.value; to.tFull.value = of.tFull.value; to.uHalf.value = of.uHalf.value; to.uFull.value = of.uFull.value;
        }
      } else if (n[c.kind] < MOST) { const M = this.many[c.kind], i = n[c.kind]++; M.at.setXYZW(i, c.o.x, c.o.y, c.o.z, c.t); M.how.setXY(i, c.kind, c.home ? 1 : 0); }
    }
    for (let k = 0; k < this.many.length; k++) {
      const { mesh, at, range } = this.many[k];
      mesh.visible = n[k] > 0;
      mesh.geometry.instanceCount = n[k];
      if (!mesh.visible) continue;
      // Three clears updateRanges after each upload. Reuse this single
      // range and replace any pending frame with the visible prefix.
      range.count = n[k] * at.data.stride;
      at.data.updateRanges[0] = range;
      at.data.needsUpdate = true;
    }
    for (let i = near; i < this.pool.length; i++) this.pool[i].visible = false;
    if (this.stars) { const cells = this.stars.material.uniforms.uCells.value as THREE.Vector4[]; let k = 0; for (const c of [...S.copies].sort((a, b) => a.o.lengthSq() - b.o.lengthSq())) if (k < MOST && (c.home || sight.free > 0) && Math.hypot(c.o.x, c.o.y) < STARS + this.d.aspect) cells[k++].set(c.o.x, c.o.y, c.o.z, c.t * (c.home ? 2 : 1)); this.stars.visible = k > 0; this.stars.geometry.instanceCount = k * this.d.cuts!.n; this.stars.material.uniforms.uPx.value = tall; }
  }
  private fresh() { const m = new THREE.Mesh<THREE.BufferGeometry, THREE.RawShaderMaterial>(undefined, this.material(false)); m.frustumCulled = false; this.scene.add(m); return m; }
  dispose() { for (const m of this.many) { m.mesh.geometry.dispose(); m.mesh.material.dispose(); } for (const m of this.pool) m.material.dispose(); this.stars?.geometry.dispose(); this.stars?.material.dispose(); }
}

export class Sheets {
  private layers: Layer[]; private coarse: THREE.BufferGeometry; private table: THREE.DataTexture | null = null; private none = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  private slots: Slot[] = []; private box = new THREE.Frustum(); private m = new THREE.Matrix4(); private ball = new THREE.Sphere(); private p = new THREE.Vector3();
  constructor(private d: PlaceData, private e: Endless, private g: Ground, u: Uniforms, private lite: boolean) {
    this.none.needsUpdate = true; const nx = lite ? 56 : 104, ny = Math.round(nx / d.aspect), r = d.relief, p = new Float32Array((nx + 1) * (ny + 1) * 4), ix = new Uint16Array(nx * ny * 6); let i = 0;
    for (let y = 0; y <= ny; y++) for (let x = 0; x <= nx; x++) { const s = x / nx, t = y / ny, k = Math.round(t * r.ny) * (r.nx + 1) + Math.round(s * r.nx); p.set([s, t, deepAt(r, s, t), r.edge[k]], i); i += 4; }
    i = 0; for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) { const a = y * (nx + 1) + x, b = a + nx + 1; ix.set([a, b, a + 1, a + 1, b, b + 1], i); i += 6; }
    this.coarse = new THREE.BufferGeometry(); this.coarse.setAttribute('position', new THREE.BufferAttribute(p, 4)); this.coarse.setIndex(new THREE.BufferAttribute(ix, 1)); lay(this.coarse, e); for (const q of g.pieces) this.lay(q);
    if (d.cuts) this.table = this.list(d.cuts); this.layers = [0, 1, 2].map(() => new Layer(d, g, this.coarse, { uEye: u.uEye, uOpen: u.uOpen, uFade: u.uFade }, this.none, this.table, e.B));
  }
  /** A square gets what it needs to be laid out. */
  lay(q: Square) { q.laid.set((q.at.x * 2 + q.at.z - 1) * this.e.A, (1 - q.at.y * 2 - q.at.w) * this.e.B, this.e.flat(q.at.x + q.at.z / 2, q.at.y + q.at.w / 2)); if (!q.mesh.geometry.getAttribute('high')) lay(q.mesh.geometry, this.e, q.flat ? this.e.flat(q.at.x + q.at.z / 2, q.at.y + q.at.w / 2) : null); }
  /** The stars and galaxies, four rows of four numbers each: where in the picture, how deep, how large; how high the ground is there and how far in front of it they stand, which sort, how much of one there is near an edge; its cell in the sheet; its lean. */
  private list(c: Cuts): THREE.DataTexture {
    const n = c.n, t = new Float32Array(n * 16), d = c.rows, over = new Uint8Array(4);
    for (let i = 0; i < n; i++) { const o = i * 10, u = d[o], v = d[o + 1], deep = d[o + 2]; this.e.edge(this.e.map.over, u, v, over, 0); t.set([u, v, deep, d[o + 3]], i * 4); t.set([this.e.flat(u, v), deepAt(this.d.relief, u, v) - deep, d[o + 9], over[2] / 255], (n + i) * 4); t.set([d[o + 6], d[o + 7], d[o + 8]], (2 * n + i) * 4); t.set([d[o + 4], d[o + 5]], (3 * n + i) * 4); }
    const x = new THREE.DataTexture(t, n, 4, THREE.RGBAFormat, THREE.FloatType); x.needsUpdate = true; return x;
  }
  /** What is in sight from here, for draw() and for what has to be sharp. */
  look(eye: THREE.Vector3, cam: THREE.PerspectiveCamera, dt: number) { this.box.setFromProjectionMatrix(this.m.extractRotation(cam.matrixWorldInverse).premultiply(cam.projectionMatrix)); this.slots = this.e.see(eye, cam, dt, this.lite ? 0.5 : 0.95); return this.slots; }
  /** Where a square of a copy is from the eye, as it is seen. */
  private where(q: Square, c: Copy, s: Slot) { const p = this.p.copy(q.laid); p.set(c.o.x + s.s * c.t * p.x, c.o.y + c.t * p.y, c.o.z + s.s * p.z); return this.e.bend(p, c.o.z, this.e.lean(s.v)); }
  /** How far the nearest copy of a square is, and whether it is in sight. soon: how far the eye will have moved in a moment. */
  near(q: Square, soon: THREE.Vector3): { d: number; seen: boolean } {
    let d = Infinity, seen = false; for (const s of this.slots) for (const c of s.copies) if (c.near || c.home) { const p = this.where(q, c, s), l = Math.min(p.length(), p.distanceTo(soon)), on = this.box.intersectsSphere(this.ball.set(p, q.r)) || p.distanceTo(soon) < 0.6; if ((on && !seen) || (on === seen && l < d)) { d = l; seen = on; } } return { d, seen };
  }
  /** tall: pixels down the screen. */
  draw(r: THREE.WebGLRenderer, cam: THREE.PerspectiveCamera, sight: Sight, tall: number) {
    const px = tall / Math.tan((cam.fov * THREE.MathUtils.DEG2RAD) / 2), from = this.layers.length - this.slots.length;
    this.slots.forEach((s, i) => { const L = this.layers[from + i]; L.set(s, sight, (q, c) => (!q.soft || q.full != null) && (sight.free < 1 && c.home ? true : this.box.intersectsSphere(this.ball.set(this.where(q, c, s), q.r * 1.15))), px); if (i) r.clearDepth(); r.render(L.scene, cam); });
  }
  dispose() { for (const l of this.layers) l.dispose(); this.coarse.dispose(); this.table?.dispose(); this.none.dispose(); }
}
