/**
 * The spacecraft of a Command mission as real hardware, for the close shots.
 *
 * LOOKOUT-1 and the things it docks with are put together from the anatomy
 * view's parts (`data/spacecraft-geometry.ts`: arrays, telescope, dish, tanks,
 * radiators), with its cell and foil maps, so nothing is downloaded. The other
 * side's machines are drawn here: dark, faceted, swept blades, a red eye.
 *
 * A part is dozens of small meshes, each with its own material. `bake` welds
 * each craft's still parts into one mesh per finish, so a craft costs a
 * handful of draw calls on a phone.
 *
 * Units are metres. Forward is +z, up (away from the Earth) is +y.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { buildPart } from '../data/spacecraft-geometry';
import type { Part } from '../data/spacecraft';
import { hullDetailMaps } from './spacecraft-render';

export type CraftId = 'lookout' | 'inspector' | 'depot' | 'module' | 'core' | 'object-b';

/**
 * The globe's renderer writes linear values straight to the screen (its
 * textures are already display-encoded), so lit hardware would come out far
 * too dark. Encode it here, before the bloom and tone mapping.
 */
function displayEncode(shader: { fragmentShader: string }) {
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <colorspace_fragment>',
    '#include <colorspace_fragment>\n  gl_FragColor.rgb = pow( max( gl_FragColor.rgb, vec3( 0.0 ) ), vec3( 0.4545 ) );',
  );
}

function lit<T extends THREE.Material>(m: T): T {
  m.onBeforeCompile = displayEncode;
  m.customProgramCacheKey = () => 'encounter';
  return m;
}

/* ------------------------------------------------------------- light, gas -- */

/**
 * Glowing gas and light: a tube that is brightest where you look through the
 * most of it, fading along its length. The nozzle end is uv.y = 1.
 */
const GLOW_VERT = /* glsl */ `
varying float vAlong;
varying vec3 vN;
varying vec3 vP;
void main() {
  vAlong = 1.0 - uv.y;
  vN = normalMatrix * normal;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vP = mv.xyz;
  gl_Position = projectionMatrix * mv;
}
`;
const GLOW_FRAG = /* glsl */ `
uniform vec3 core;
uniform vec3 edge;
uniform float power;
uniform float time;
uniform float fade;
varying float vAlong;
varying vec3 vN;
varying vec3 vP;
void main() {
  float facing = abs(dot(normalize(vN), normalize(vP)));
  float tail = pow(max(1.0 - vAlong, 0.0), 1.7);
  float body = mix(1.0, tail, fade) * pow(facing, 1.6);
  float beat = 0.88 + 0.12 * sin(vAlong * 34.0 - time * 46.0);
  vec3 c = mix(core, edge, smoothstep(0.0, mix(1.6, 0.55, fade), vAlong + (1.0 - facing) * 0.5));
  gl_FragColor = vec4(c * body * beat * power, 1.0);
}
`;

function glowMaterial(core: number[], edge: number[], fade = 1) {
  return new THREE.ShaderMaterial({
    uniforms: {
      core: { value: new THREE.Vector3(...core) }, edge: { value: new THREE.Vector3(...edge) },
      power: { value: 0 }, time: { value: 0 }, fade: { value: fade },
    },
    vertexShader: GLOW_VERT, fragmentShader: GLOW_FRAG,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
  });
}

/** An engine's exhaust, leaving along -z from the origin. */
export class Plume {
  readonly root = new THREE.Group();
  private outer: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private inner: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  constructor(r: number, len: number, core: number[], edge: number[]) {
    const cone = (r0: number, r1: number, h: number, c: number[], e: number[]) => {
      const g = new THREE.CylinderGeometry(r0, r1, h, 20, 1, true);
      g.translate(0, -h / 2, 0);
      g.rotateX(Math.PI / 2);
      const m = new THREE.Mesh(g, glowMaterial(c, e));
      m.frustumCulled = false;
      return m;
    };
    this.outer = cone(r * 0.95, r * 2.7, len, edge, edge.map((v) => v * 0.5));
    this.inner = cone(r * 0.7, r * 0.9, len * 0.62, core, edge);
    this.root.add(this.outer, this.inner);
    this.root.visible = false;
  }
  /** `power` 0 to 1. */
  set(power: number, time: number) {
    this.root.visible = power > 0.01;
    if (!this.root.visible) return;
    const p = Math.min(1, power) * (1 + 0.05 * Math.sin(time * 71) + 0.03 * Math.sin(time * 133));
    this.root.scale.set(0.75 + 0.25 * p, 0.75 + 0.25 * p, 0.35 + 0.65 * p);
    for (const m of [this.outer, this.inner]) { m.material.uniforms.power.value = p; m.material.uniforms.time.value = time; }
  }
}

/** A beam of light between two points: a hot thread inside a coloured sheath. */
export class Beam {
  readonly root = new THREE.Group();
  private mats: THREE.ShaderMaterial[] = [];
  private d = new THREE.Vector3();
  private static readonly Y = new THREE.Vector3(0, 1, 0);
  constructor(core: number[], edge: number[]) {
    for (const [r, c, e] of [[0.05, core, core], [0.2, edge, edge.map((v) => v * 0.6)]] as [number, number[], number[]][]) {
      const g = new THREE.CylinderGeometry(r, r, 1, 14, 1, true);
      const m = glowMaterial(c, e, 0);
      this.mats.push(m);
      const mesh = new THREE.Mesh(g, m);
      mesh.frustumCulled = false;
      this.root.add(mesh);
    }
    this.root.visible = false;
  }
  set(a: THREE.Vector3, b: THREE.Vector3, power: number, time: number) {
    this.root.visible = power > 0.01;
    if (!this.root.visible) return;
    this.d.subVectors(b, a);
    const l = this.d.length();
    this.root.position.addVectors(a, b).multiplyScalar(0.5);
    this.root.quaternion.setFromUnitVectors(Beam.Y, this.d.divideScalar(l));
    const w = 0.8 + 0.4 * power;
    this.root.scale.set(w, l, w);
    for (const m of this.mats) { m.uniforms.power.value = power; m.uniforms.time.value = time; }
  }
}

/* -------------------------------------------------------------- building -- */

interface Finish { color: number; rough: number; metal: number; hull?: boolean; flat?: boolean; both?: boolean }
const FINISH = {
  shell: { color: 0x9aa3ac, rough: 0.42, metal: 1, hull: true },
  white: { color: 0xe6ebef, rough: 0.6, metal: 0.04, hull: true },
  dark: { color: 0x14171b, rough: 0.55, metal: 0.15 },
  copper: { color: 0xc9743a, rough: 0.34, metal: 1 },
  // The other side's hull: gunmetal facets that catch one edge at a time.
  gun: { color: 0x2b3038, rough: 0.38, metal: 0.85, flat: true },
  coal: { color: 0x101216, rough: 0.5, metal: 0.5, flat: true },
  bell: { color: 0x3a3230, rough: 0.35, metal: 0.95, both: true },
} satisfies Record<string, Finish>;

function finish(f: Finish) {
  const m = new THREE.MeshStandardMaterial({
    color: f.color, roughness: f.rough, metalness: f.metal, flatShading: !!f.flat, side: f.both ? THREE.DoubleSide : THREE.FrontSide,
  });
  if (f.hull) {
    const d = hullDetailMaps();
    m.normalMap = d.normal;
    m.normalScale.set(0.5, 0.5);
    m.roughnessMap = d.roughness;
  }
  return m;
}

const part = (geom: Record<string, unknown>, bus: Record<string, number> = { w: 1.7, d: 2.3, h: 1.7 }) => buildPart({ geom } as unknown as Part, bus);

function put<T extends THREE.Object3D>(parent: THREE.Object3D, o: T, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): T {
  o.position.set(x, y, z);
  o.rotation.set(rx, ry, rz);
  parent.add(o);
  return o;
}

function maker() {
  const mats = new Map<string, THREE.MeshStandardMaterial>();
  const mat = (k: keyof typeof FINISH) => {
    let m = mats.get(k);
    if (!m) { m = finish(FINISH[k]); mats.set(k, m); }
    return m;
  };
  return {
    mat,
    box: (w: number, h: number, d: number, k: keyof typeof FINISH) => new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(k)),
    /** A cylinder lying along z: `r0` at the front, `r1` at the back. */
    tube: (r0: number, r1: number, len: number, k: keyof typeof FINISH, sides = 24, open = false) => {
      const g = new THREE.CylinderGeometry(r0, r1, len, sides, 1, open);
      g.rotateX(Math.PI / 2);
      return new THREE.Mesh(g, mat(k));
    },
    ring: (r: number, t: number, k: keyof typeof FINISH, seg = 32) => new THREE.Mesh(new THREE.TorusGeometry(r, t, 8, seg), mat(k)),
    ball: (r: number, k: keyof typeof FINISH) => new THREE.Mesh(new THREE.SphereGeometry(r, 20, 14), mat(k)),
  };
}

/** Weld a group's meshes together, one mesh per finish. Drawing-style edge lines are left out. */
function bake(src: THREE.Object3D): THREE.Group {
  src.updateMatrixWorld(true);
  const inv = src.matrixWorld.clone().invert();
  const bins = new Map<string, { mat: THREE.MeshStandardMaterial; geos: THREE.BufferGeometry[] }>();
  const old = new Set<{ dispose(): void }>();
  src.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if ((o as THREE.LineSegments).isLine) { old.add(mesh.geometry); old.add(mesh.material as THREE.Material); return; }
    if (!mesh.isMesh) return;
    const m = mesh.material as THREE.MeshStandardMaterial;
    old.add(mesh.geometry);
    if (!m.isMeshStandardMaterial) { old.add(m); return; }
    const key = [m.color.getHex(), m.roughness, m.metalness, m.side, m.flatShading, m.transparent, !!m.map, m.normalMap?.uuid ?? ''].join();
    let bin = bins.get(key);
    if (!bin) { bin = { mat: m, geos: [] }; bins.set(key, bin); } else if (bin.mat !== m) old.add(m);
    const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
    g.clearGroups();
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, mesh.matrixWorld));
    bin.geos.push(g);
  });
  const out = new THREE.Group();
  for (const { mat, geos } of bins.values()) {
    const merged = mergeGeometries(geos, false);
    for (const g of geos) g.dispose();
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, lit(mat));
    mesh.castShadow = mesh.receiveShadow = true;
    out.add(mesh);
  }
  for (const d of old) d.dispose();
  return out;
}

/** Small lights on a craft that change colour together or one by one. */
export class Lamps {
  readonly mesh: THREE.InstancedMesh;
  private c = new THREE.Color();
  constructor(at: THREE.Vector3[], r: number) {
    this.mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(r, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffffff }), at.length);
    const m = new THREE.Matrix4();
    at.forEach((p, i) => { this.mesh.setMatrixAt(i, m.makeTranslation(p)); this.mesh.setColorAt(i, this.c.setRGB(0, 0, 0)); });
    this.mesh.frustumCulled = false;
  }
  set(i: number, r: number, g: number, b: number) { this.mesh.setColorAt(i, this.c.setRGB(r, g, b)); this.mesh.instanceColor!.needsUpdate = true; }
  all(r: number, g: number, b: number) { for (let i = 0; i < this.mesh.count; i++) this.set(i, r, g, b); }
}

const ringOf = (n: number, r: number, z: number) => Array.from({ length: n }, (_, i) => {
  const a = (i / n) * Math.PI * 2;
  return new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, z);
});

export interface Craft {
  root: THREE.Group;
  /** Sun-tracking arrays, turned about x; null when they are fixed. */
  wings: THREE.Object3D | null;
  /** Distance from the middle to the face of the docking ring ahead, and behind. */
  front: number;
  back: number;
  main: Plume | null;
  /** Small jets that push backwards (they fire forward), for braking. */
  brakes: Plume[];
  /** Where a jet of cold gas can leave, metres from the middle. */
  jets: THREE.Vector3[];
  /** The docking ring's lights. */
  ring: Lamps | null;
  /** The craft's own running lights. */
  marks: Lamps | null;
  /** The other side's sensor: a turning head with a lit iris. */
  eye: { head: THREE.Group; iris: THREE.MeshBasicMaterial; halo: THREE.Sprite } | null;
  dispose(): void;
}

const AMBER = { core: [3.2, 2.7, 1.9], edge: [1.9, 0.85, 0.22] };
const COLD = { core: [2.4, 2.6, 3.0], edge: [0.75, 0.9, 1.25] };
const RED = { core: [3.2, 1.6, 1.2], edge: [1.9, 0.35, 0.16] };

function craft(root: THREE.Group, x: Partial<Craft>): Craft {
  return {
    root, wings: null, front: 0, back: 0, main: null, brakes: [], jets: [], ring: null, marks: null, eye: null, ...x,
    dispose() {
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry && !(o as THREE.Sprite).isSprite) m.geometry.dispose();
        if (m.material) (m.material as THREE.Material).dispose();
        if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose();
      });
      root.removeFromParent();
    },
  };
}

/** A docking ring on the front (+1) or back (-1) of a craft, its face at `z`. */
function port(k: ReturnType<typeof maker>, to: THREE.Object3D, z: number, dir: 1 | -1, r = 0.62) {
  put(to, k.tube(r * 0.9, r * 1.15, 0.34, 'shell'), 0, 0, z - dir * 0.2, 0, dir < 0 ? Math.PI : 0);
  put(to, k.ring(r, 0.075, 'shell'), 0, 0, z - dir * 0.06);
  put(to, k.tube(r * 0.62, r * 0.62, 0.05, 'dark'), 0, 0, z - dir * 0.045);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + (dir > 0 ? 0.5 : 0.5 + Math.PI / 3);
    put(to, k.box(0.2, 0.05, 0.2, 'copper'), Math.cos(a) * r * 0.8, Math.sin(a) * r * 0.8, z - dir * 0.03, 0, 0, a);
  }
}

/** LOOKOUT-1: gold foil, white radiators, blue cells, a telescope looking down. */
function buildLookout(): Craft {
  const root = new THREE.Group(), s = new THREE.Group(), k = maker();
  put(s, part({ kind: 'box', w: 1.62, h: 1.62, d: 2.24, mat: 'gold' }));
  // The frame the foil is stretched over, and the bulkheads it ends at.
  for (const x of [-1, 1]) for (const y of [-1, 1]) put(s, k.box(0.09, 0.09, 2.34, 'shell'), x * 0.81, y * 0.81, 0);
  for (const z of [-1, 1]) put(s, k.box(1.78, 1.78, 0.08, 'white'), 0, 0, z * 1.15);
  put(s, part({ kind: 'radiator', w: 1.3, d: 1.7 }), 0, 0.86, 0.1);
  put(s, part({ kind: 'telescope', r: 0.5, len: 1.2 }), 0, -1.49, 0);
  put(s, part({ kind: 'dish', r: 0.46, count: 1 }), 0.32, 1.42, -0.62);
  put(s, k.tube(0.04, 0.04, 0.5, 'shell', 8), 0.32, 1.1, -0.62, Math.PI / 2);
  put(s, part({ kind: 'tracker', r: 0.09, h: 0.3, count: 2 }), -0.42, 0.92, 0.55);
  for (const x of [-1, 1]) put(s, part({ kind: 'tank', r: 0.27, mat: 'white' }), x * 0.52, -0.5, -1.36);
  // The engine: a bell out of the back.
  put(s, k.tube(0.17, 0.4, 0.62, 'bell', 28, true), 0, 0.1, -1.5);
  put(s, k.ring(0.4, 0.03, 'copper'), 0, 0.1, -1.81);
  for (const x of [-1, 1]) for (const z of [-1, 1]) put(s, k.box(0.2, 0.2, 0.2, 'dark'), x * 0.9, 0.62, z * 0.95);
  port(k, s, 1.62, 1);
  root.add(bake(s));

  const wings = new THREE.Group();
  wings.add(bake(part({ kind: 'wing', len: 3.7, wid: 1.6, panels: 3, sides: 2 })));
  root.add(wings);

  const main = new Plume(0.36, 5.2, AMBER.core, AMBER.edge);
  put(root, main.root, 0, 0.1, -1.8);
  const brakes = [-1, 1].map((x) => {
    const p = new Plume(0.07, 1.5, COLD.core, COLD.edge);
    put(root, p.root, x * 0.9, 0.62, 1.06, 0, Math.PI);
    return p;
  });
  const ring = new Lamps(ringOf(8, 0.78, 1.5), 0.05);
  const marks = new Lamps([new THREE.Vector3(-0.9, 0.2, 0.7), new THREE.Vector3(-0.9, 0.2, -0.7), new THREE.Vector3(0.9, 0.2, 0.7), new THREE.Vector3(0.9, 0.2, -0.7)], 0.06);
  root.add(ring.mesh, marks.mesh);
  return craft(root, {
    wings, front: 1.62, back: 1.8, main, brakes, ring, marks,
    jets: [new THREE.Vector3(-0.95, 0.62, 1.05), new THREE.Vector3(0.95, 0.62, 1.05), new THREE.Vector3(-0.95, 0.62, -1.05), new THREE.Vector3(0.95, 0.62, -1.05)],
  });
}

/** A swept blade reaching out along +x from the hull. */
function blade(k: ReturnType<typeof maker>, len: number, root: number, tip: number, sweep: number) {
  const g = new THREE.Group();
  const sh = new THREE.Shape([new THREE.Vector2(0, root / 2), new THREE.Vector2(len, -sweep + tip / 2), new THREE.Vector2(len, -sweep - tip / 2), new THREE.Vector2(0, -root / 2)]);
  const geo = new THREE.ExtrudeGeometry(sh, { depth: 0.05, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.03, bevelSegments: 1 });
  geo.rotateX(Math.PI / 2);
  put(g, new THREE.Mesh(geo, k.mat('coal')));
  // Ribs, so the face reads as built.
  for (const f of [0.25, 0.5, 0.75]) put(g, k.box(0.045, 0.12, (root + (tip - root) * f) * 0.98, 'gun'), len * f, -0.025, -sweep * f);
  const edge = Math.hypot(len, root / 2 + sweep - tip / 2);
  put(g, k.box(edge, 0.09, 0.06, 'gun'), len / 2, -0.025, (root / 2 - sweep + tip / 2) / 2, 0, Math.atan2(root / 2 + sweep - tip / 2, len));
  return g;
}

function eyeHead(k: ReturnType<typeof maker>, r: number, glow: THREE.Texture) {
  const head = new THREE.Group(), s = new THREE.Group();
  put(s, k.ball(r * 1.12, 'gun'), 0, 0, -r * 0.2);
  put(s, k.tube(r, r * 1.08, r * 0.9, 'coal', 28, false), 0, 0, r * 0.45);
  put(s, k.ring(r * 0.98, r * 0.14, 'gun'), 0, 0, r * 0.92);
  put(s, k.ring(r * 0.66, r * 0.05, 'copper'), 0, 0, r * 0.93);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.5;
    put(s, k.box(r * 0.22, r * 0.5, r * 0.5, 'gun'), Math.cos(a) * r * 1.12, Math.sin(a) * r * 1.12, r * 0.6, 0, 0, a);
  }
  head.add(bake(s));
  const iris = new THREE.MeshBasicMaterial({ color: 0x000000 });
  const disc = new THREE.Mesh(new THREE.CircleGeometry(r * 0.56, 28), iris);
  disc.position.z = r * 0.95;
  const pupil = new THREE.Mesh(new THREE.CircleGeometry(r * 0.2, 20), new THREE.MeshBasicMaterial({ color: 0x050102 }));
  pupil.position.z = r * 0.97;
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 }));
  halo.position.z = r * 1.15;
  halo.scale.setScalar(r * 4);
  head.add(disc, pupil, halo);
  return { head, iris, halo };
}

/** The inspector: a dark hexagonal hull, four swept blades in an X, two reaching arms, and one red eye. */
function buildInspector(glow: THREE.Texture): Craft {
  const root = new THREE.Group(), s = new THREE.Group(), k = maker();
  put(s, k.tube(0.86, 1.12, 2.3, 'gun', 6), 0, 0, -0.1);
  put(s, k.tube(0.62, 0.9, 0.5, 'coal', 6), 0, 0, 1.25);
  put(s, k.tube(1.16, 0.8, 0.5, 'coal', 6), 0, 0, -1.45);
  // Armour standing off the hull.
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
    put(s, k.box(0.1, 0.62, 1.25, 'coal'), Math.cos(a) * 1.0, Math.sin(a) * 1.0, 0.05, 0, 0, a);
  }
  for (const a of [35, 145, 215, 325]) {
    const b = new THREE.Group();
    put(b, blade(k, 2.7, 1.5, 0.5, 0.85), 0.72, 0, 0);
    put(s, b, 0, 0, -0.35, 0, 0, (a * Math.PI) / 180);
  }
  // Arms, folded forward round the eye.
  for (const x of [-1, 1]) {
    put(s, k.box(0.17, 0.17, 1.35, 'gun'), x * 0.92, -0.42, 1.35, 0, x * 0.16);
    put(s, k.ball(0.15, 'shell'), x * 1.02, -0.42, 2.02);
    put(s, k.box(0.13, 0.13, 0.95, 'gun'), x * 0.83, -0.38, 2.42, 0, -x * 0.42);
    for (const y of [-1, 1]) put(s, k.box(0.05, 0.05, 0.42, 'shell'), x * 0.58, -0.38 + y * 0.09, 2.98, -y * 0.2, -x * 0.5);
  }
  put(s, k.tube(0.24, 0.52, 0.6, 'bell', 24, true), 0, 0, -1.95);
  const pods = [[0.95, 0.72], [-0.95, 0.72], [0.95, -0.72], [-0.95, -0.72]];
  for (const [x, y] of pods) {
    put(s, k.tube(0.13, 0.15, 0.8, 'coal', 12), x, y, 0.62);
    put(s, k.tube(0.17, 0.09, 0.22, 'bell', 16, true), x, y, 1.1);
  }
  root.add(bake(s));
  const eye = eyeHead(k, 0.52, glow);
  put(root, eye.head, 0, 0.02, 1.62);
  const main = new Plume(0.44, 5, RED.core, RED.edge);
  put(root, main.root, 0, 0, -2.2);
  const brakes = pods.map(([x, y]) => {
    const p = new Plume(0.15, 3.2, RED.core, RED.edge);
    put(root, p.root, x, y, 1.2, 0, Math.PI);
    return p;
  });
  const marks = new Lamps([35, 145, 215, 325].map((a) => {
    const t = (a * Math.PI) / 180;
    return new THREE.Vector3(Math.cos(t) * 3.42, Math.sin(t) * 3.42, -1.2);
  }), 0.06);
  root.add(marks.mesh);
  return craft(root, { front: 2.2, back: 2.2, main, brakes, eye, marks, jets: pods.map(([x, y]) => new THREE.Vector3(x * 1.2, y * 1.2, 0.2)) });
}

/** OBJECT B: the same yard, a reconnaissance satellite: a long barrel and two dark blades. */
function buildObjectB(glow: THREE.Texture): Craft {
  const root = new THREE.Group(), s = new THREE.Group(), k = maker();
  put(s, k.tube(0.95, 1.05, 2.0, 'gun', 8), 0, 0, -0.4);
  put(s, k.tube(0.7, 0.92, 1.5, 'coal', 24), 0, 0, 1.3);
  put(s, k.ring(0.94, 0.06, 'shell'), 0, 0, 0.62);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    put(s, k.box(0.09, 0.5, 1.5, 'coal'), Math.cos(a) * 1.02, Math.sin(a) * 1.02, -0.4, 0, 0, a);
  }
  for (const x of [0, Math.PI]) {
    const b = new THREE.Group();
    put(b, blade(k, 3.5, 1.35, 0.9, 0.5), 0.9, 0, 0);
    put(s, b, 0, 0, -0.3, x, 0, x);
  }
  put(s, part({ kind: 'dish', r: 0.42, count: 1 }), 0, 1.5, -0.6);
  put(s, k.tube(0.05, 0.05, 0.6, 'shell', 8), 0, 1.2, -0.6, Math.PI / 2);
  put(s, k.tube(0.3, 0.55, 0.55, 'bell', 24, true), 0, 0, -1.68);
  port(k, s, -2.0, -1, 0.66);
  root.add(bake(s));
  const eye = eyeHead(k, 0.46, glow);
  put(root, eye.head, 0, 0, 2.15);
  const main = new Plume(0.46, 5.4, RED.core, RED.edge);
  put(root, main.root, 0, 0, -1.95);
  const marks = new Lamps([new THREE.Vector3(4.4, 0, -0.7), new THREE.Vector3(-4.4, 0, -0.7), new THREE.Vector3(0, 1.06, 0.3)], 0.07);
  const ring = new Lamps(ringOf(8, 0.82, -1.86), 0.05);
  root.add(marks.mesh, ring.mesh);
  return craft(root, { front: 2.7, back: 2.0, main, eye, marks, ring, jets: [new THREE.Vector3(1.05, 0, 0.6), new THREE.Vector3(-1.05, 0, 0.6), new THREE.Vector3(1.05, 0, -1.2), new THREE.Vector3(-1.05, 0, -1.2)] });
}

/** DEPOT-1: four tanks round a spine, white and gold. */
function buildDepot(): Craft {
  const root = new THREE.Group(), s = new THREE.Group(), k = maker();
  put(s, k.tube(0.42, 0.42, 4.1, 'shell', 12));
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    put(s, part({ kind: 'tank', r: 0.74, h: 1.7, mat: i % 2 ? 'gold' : 'white' }), Math.cos(a) * 1.08, Math.sin(a) * 1.08, 0.15, Math.PI / 2);
  }
  for (const z of [-1.55, 1.75]) put(s, k.ring(1.3, 0.09, 'shell', 40), 0, 0, z);
  for (const z of [-1.55, 1.75]) for (let i = 0; i < 4; i++) put(s, k.box(2.6, 0.08, 0.08, 'shell'), 0, 0, z, 0, 0, (i * Math.PI) / 4);
  put(s, part({ kind: 'radiator', w: 1.7, d: 2.4 }), 0, 2.75, 0.3, 0, 0, 0);
  put(s, k.tube(0.05, 0.05, 1.0, 'shell', 8), 0, 2.2, 0.3, Math.PI / 2);
  put(s, part({ kind: 'dish', r: 0.4, count: 1 }), 0, -2.3, 1.1, Math.PI);
  put(s, k.tube(0.04, 0.04, 0.6, 'shell', 8), 0, -1.95, 1.1, Math.PI / 2);
  port(k, s, -2.3, -1);
  put(s, k.tube(0.75, 0.5, 0.4, 'white'), 0, 0, -1.9);
  root.add(bake(s));
  const wings = new THREE.Group();
  wings.add(bake(part({ kind: 'wing', len: 2.8, wid: 1.5, panels: 3, sides: 2 }, { w: 3.6, d: 2, h: 2 })));
  wings.position.z = 0.9;
  root.add(wings);
  const ring = new Lamps(ringOf(8, 0.78, -2.18), 0.055);
  const marks = new Lamps([new THREE.Vector3(0, 1.42, -1.55), new THREE.Vector3(0, -1.42, -1.55), new THREE.Vector3(1.42, 0, 1.75), new THREE.Vector3(-1.42, 0, 1.75)], 0.07);
  root.add(ring.mesh, marks.mesh);
  return craft(root, { wings, front: 2.1, back: 2.3, ring, marks });
}

/** MODULE-A: a pressurised can with a port at each end and lit windows. */
function buildModule(): Craft {
  const root = new THREE.Group(), s = new THREE.Group(), k = maker();
  put(s, k.tube(1.05, 1.05, 2.5, 'white', 32));
  for (const d of [-1, 1] as const) {
    put(s, k.tube(d > 0 ? 0.68 : 1.05, d > 0 ? 1.05 : 0.68, 0.42, 'white', 32), 0, 0, d * 1.46);
    port(k, s, d * 1.95, d);
    put(s, k.ring(1.06, 0.045, 'shell', 40), 0, 0, d * 1.22);
  }
  for (const z of [-0.45, 0.45]) put(s, k.ring(1.06, 0.03, 'shell', 40), 0, 0, z);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    put(s, k.box(0.05, 0.05, 2.1, 'copper'), Math.cos(a) * 1.13, Math.sin(a) * 1.13, 0);
  }
  for (const a of [0.55, Math.PI - 0.55]) put(s, part({ kind: 'radiator', w: 1.0, d: 1.7 }), Math.cos(a) * 1.35, Math.sin(a) * 1.35, 0, 0, 0, a - Math.PI / 2);
  root.add(bake(s));
  const ring = new Lamps(ringOf(8, 0.78, -1.83), 0.055);
  const at: THREE.Vector3[] = [];
  for (const x of [-1, 1]) for (const z of [-0.8, 0, 0.8]) at.push(new THREE.Vector3(x * 1.03, 0.12, z));
  const marks = new Lamps(at, 0.11);
  root.add(ring.mesh, marks.mesh);
  return craft(root, { front: 1.95, back: 1.95, ring, marks });
}

/** CORE: the station's first node: a hub, a crossing module and big arrays. */
function buildCore(): Craft {
  const root = new THREE.Group(), s = new THREE.Group(), k = maker();
  put(s, k.tube(1.15, 1.15, 3.2, 'white', 32), 0, 0, 0.2);
  put(s, k.tube(1.15, 0.7, 0.5, 'white', 32), 0, 0, -1.65);
  for (const z of [-1.2, -0.2, 0.8, 1.75]) put(s, k.ring(1.16, 0.05, 'shell', 40), 0, 0, z);
  // The module across it.
  put(s, k.tube(0.82, 0.82, 4.4, 'white', 28), 0, 0, 0.9, Math.PI / 2);
  for (const y of [-1, 1]) { put(s, k.ring(0.84, 0.05, 'shell'), 0, y * 2.1, 0.9, Math.PI / 2); put(s, k.tube(0.5, 0.5, 0.3, 'shell'), 0, y * 2.3, 0.9, Math.PI / 2); }
  put(s, part({ kind: 'box', w: 1.1, h: 1.1, d: 1.2, mat: 'gold' }), 0, 0, 2.4);
  put(s, part({ kind: 'dish', r: 0.55, count: 1 }), 0, 0.3, 3.35, Math.PI / 2);
  for (const x of [-1, 1]) put(s, k.box(1.0, 0.3, 0.3, 'shell'), x * 1.4, 0, 1.4);
  port(k, s, -2.15, -1);
  root.add(bake(s));
  const wings = new THREE.Group();
  wings.add(bake(part({ kind: 'wing', len: 3.6, wid: 1.9, panels: 4, sides: 2 }, { w: 3.4, d: 2, h: 2 })));
  wings.position.z = 1.4;
  root.add(wings);
  const ring = new Lamps(ringOf(8, 0.78, -2.03), 0.055);
  const at: THREE.Vector3[] = [];
  for (const x of [-1, 1]) for (const z of [-0.7, 0.3]) at.push(new THREE.Vector3(x * 1.13, 0.15, z));
  for (const y of [-1.2, 1.2]) at.push(new THREE.Vector3(0.81, y, 0.9), new THREE.Vector3(-0.81, y, 0.9));
  const marks = new Lamps(at, 0.11);
  root.add(ring.mesh, marks.mesh);
  return craft(root, { wings, front: 3.4, back: 2.15, ring, marks });
}

export function buildCraft(id: CraftId, glow: THREE.Texture): Craft {
  switch (id) {
    case 'lookout': return buildLookout();
    case 'inspector': return buildInspector(glow);
    case 'depot': return buildDepot();
    case 'core': return buildCore();
    case 'object-b': return buildObjectB(glow);
    default: return buildModule();
  }
}
