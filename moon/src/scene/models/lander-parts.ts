import * as THREE from 'three';
import type { PartBuilder, PartOptions } from '../build';
import { mulberry32, periodicNoise } from '../noise';
import { TAU, V } from './common';
import {
  blanketMaps,
  carbonTexture,
  cellTexture,
  crumpledFoilMaps,
  decalAtlas,
  decalUv,
  paletteMaps,
  shieldPanelMaps,
  swatchUv,
  type CellSpec,
  type DecalName,
  type Swatch,
} from './tex-landers';

/**
 * Building kit shared by the landers. Conventions: angles are measured around +Y from +Z toward +X,
 * and anything mounted on a hull is modelled in a local frame with +Z outward, +Y up, +X to the right.
 */

const UP = V(0, 1, 0);
const IDENTITY = new THREE.Matrix4();

/** Point on a vertical cylinder of radius `r` at angle `a`. */
export const polar = (a: number, r: number, y: number) => V(Math.sin(a) * r, y, Math.cos(a) * r);

/** Frame on a vertical cylinder: +Z points outward. `pitch` tips the outward axis down, `roll` spins about it. */
export function onHull(a: number, r: number, y: number, pitch = 0, roll = 0): THREE.Matrix4 {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, a, roll, 'YXZ'));
  return new THREE.Matrix4().compose(polar(a, r, y), q, V(1, 1, 1));
}

/** `frame` moved by (x, y, z) along its own axes. */
export function shifted(frame: THREE.Matrix4, x: number, y: number, z: number): THREE.Matrix4 {
  return frame.clone().multiply(new THREE.Matrix4().makeTranslation(x, y, z));
}

/** Frame at `a` whose +Y axis points toward `b`. */
export function along(a: THREE.Vector3, b: THREE.Vector3): THREE.Matrix4 {
  const q = new THREE.Quaternion().setFromUnitVectors(UP, b.clone().sub(a).normalize());
  return new THREE.Matrix4().compose(a, q, V(1, 1, 1));
}

// ---------------------------------------------------------------------------
// Skins: textured materials for hull-scale surfaces

type StdParams = THREE.MeshStandardMaterialParameters;

/** Metres covered by one texture tile: one number, or separate values across and up. */
export type Tile = number | readonly [across: number, up: number];

const tilePair = (t: Tile): readonly [number, number] => (typeof t === 'number' ? [t, t] : t);

/** Tile of each skin. Foil hangs, so its creases are stretched vertically. */
export const TILE = { foil: [1.7, 2.9], blanket: 1, shield: [4, 2], carbon: 0.25 } as const satisfies Record<string, Tile>;

export const skin = {
  /** Crumpled metallised film in any colour. */
  foil: (color: number, p: StdParams = {}) =>
    new THREE.MeshStandardMaterial({
      ...crumpledFoilMaps(),
      color,
      metalness: 0.86,
      roughness: 0.4,
      ...p,
    }),
  /** Sewn white blanket. Albedo stays near 0.55 so sunlit cloth keeps its texture instead of clipping. */
  blanket: (p: StdParams = {}) =>
    new THREE.MeshStandardMaterial({ ...blanketMaps(), color: 0xb8babb, metalness: 0.02, roughness: 0.72, ...p }),
  /** Painted aluminium shield panels. */
  shield: (p: StdParams = {}) =>
    new THREE.MeshStandardMaterial({ ...shieldPanelMaps(), color: 0xb9bbbd, metalness: 0.06, roughness: 0.58, ...p }),
  /** Bare carbon-fibre laminate. */
  carbon: (p: StdParams = {}) =>
    new THREE.MeshStandardMaterial({ map: carbonTexture(), color: 0x4c4f55, metalness: 0.05, roughness: 0.56, ...p }),
  cells: (spec: CellSpec, p: StdParams = {}) =>
    new THREE.MeshStandardMaterial({ map: cellTexture(spec), metalness: 0.05, roughness: 0.66, ...p }),
};

// ---------------------------------------------------------------------------
// Geometry

/** Grid of (rows + 1) × (cols + 1) points. Rows run upward and columns toward +angle for outward faces. */
function gridGeometry(
  rows: number,
  cols: number,
  point: (row: number, col: number) => [x: number, y: number, z: number, u: number, v: number],
  skipRow: (row: number) => boolean = () => false,
): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= rows; i++) {
    for (let j = 0; j <= cols; j++) {
      const [x, y, z, u, v] = point(i, j);
      pos.push(x, y, z);
      uv.push(u, v);
      if (i === rows || j === cols || skipRow(i)) continue;
      const a = i * (cols + 1) + j;
      const d = a + cols + 1;
      index.push(a, a + 1, d, a + 1, d + 1, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo;
}

/** Averages the normals of the first and last column so a full revolution shows no seam. */
function weldSeam(geo: THREE.BufferGeometry, rows: number, cols: number) {
  const n = geo.getAttribute('normal') as THREE.BufferAttribute;
  const a = V(0, 0, 0);
  const b = V(0, 0, 0);
  for (let i = 0; i <= rows; i++) {
    const first = i * (cols + 1);
    const last = first + cols;
    a.fromBufferAttribute(n, first).add(b.fromBufferAttribute(n, last)).normalize();
    n.setXYZ(first, a.x, a.y, a.z);
    n.setXYZ(last, a.x, a.y, a.z);
  }
}

export interface Drape {
  /** How far the cloth pillows out between its tie-downs, in metres. */
  amp: number;
  /** Vertical folds per revolution. */
  folds: number;
  seed: number;
}

/** Radial offset of draped cloth at angle `a`, height `y`; `t` runs 0 → 1 between the tie-downs. */
function drapeOffset(d: Drape, a: number, y: number, t: number): number {
  const slack = Math.min(1, 9 * t * (1 - t));
  const x = (a / TAU) * d.folds;
  const n =
    periodicNoise(x, y * 1.1, d.folds, d.seed) * 0.65 + periodicNoise(x * 2, y * 2.6, d.folds * 2, d.seed + 5) * 0.35;
  return d.amp * slack * (0.35 + n);
}

/** Radius-versus-height outline, listed bottom to top. */
export type Profile = readonly (readonly [r: number, y: number])[];

/** Resamples a profile so no step is longer than `step`; keeps the original corners. */
function resample(profile: Profile, step: number): [number, number][] {
  const out: [number, number][] = [[profile[0][0], profile[0][1]]];
  for (let i = 1; i < profile.length; i++) {
    const [r0, y0] = profile[i - 1];
    const [r1, y1] = profile[i];
    const n = Math.max(1, Math.ceil(Math.hypot(r1 - r0, y1 - y0) / step));
    for (let k = 1; k <= n; k++) out.push([r0 + ((r1 - r0) * k) / n, y0 + ((y1 - y0) * k) / n]);
  }
  return out;
}

/**
 * Foil or cloth wrapped around a body of revolution, slack between its top and bottom tie-downs.
 * Pass `arc` to cover only part of the circumference.
 */
export function drapedShell(
  profile: Profile,
  tile: Tile,
  drape: Drape,
  segments: number,
  step: number,
  arc: readonly [from: number, to: number] = [0, TAU],
): THREE.BufferGeometry {
  const pts = resample(profile, step);
  const rMax = Math.max(...pts.map((p) => p[0]));
  const lengths = [0];
  for (let i = 1; i < pts.length; i++) {
    lengths.push(lengths[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  }
  const total = lengths[lengths.length - 1];
  const [tileU, tileV] = tilePair(tile);
  const around = Math.max(1, Math.round((TAU * rMax) / tileU)) / TAU;
  const rows = pts.length - 1;
  const geo = gridGeometry(rows, segments, (i, j) => {
    const a = arc[0] + ((arc[1] - arc[0]) * j) / segments;
    const [r, y] = pts[i];
    const rr = r + drapeOffset(drape, a, y, lengths[i] / total) * Math.min(1, r / (rMax * 0.5));
    return [Math.sin(a) * rr, y, Math.cos(a) * rr, a * around, lengths[i] / tileV];
  });
  if (arc[1] - arc[0] >= TAU - 1e-6) weldSeam(geo, rows, segments);
  return geo;
}

/** Outline of a capsule tank centred on the origin: ellipsoidal domes on a cylinder. */
export function capsuleProfile(radius: number, height: number, domeHeight: number, steps = 6): Profile {
  const barrel = height / 2 - domeHeight;
  const out: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * (Math.PI / 2);
    out.push([Math.sin(t) * radius, -barrel - Math.cos(t) * domeHeight]);
  }
  for (let i = steps; i >= 0; i--) {
    const t = (i / steps) * (Math.PI / 2);
    out.push([Math.sin(t) * radius, barrel + Math.cos(t) * domeHeight]);
  }
  return out;
}

export interface OpenSkirtSpec {
  y0: number;
  y1: number;
  radius(y: number): number;
  /** Number of evenly spaced openings; the first is centred on angle 0. */
  count: number;
  halfWidth: number;
  openY0: number;
  openY1: number;
  /** Size of the 45° corners of each opening. */
  chamfer: number;
  /** Depth of the return flange around each opening. */
  lip: number;
  tile: Tile;
  drape: Drape;
  /** Columns of quads per web between two openings. */
  cols: number;
}

/** Corner points (angle offset in metres of arc, height) of one skirt opening, counter-clockwise from outside. */
export function openingOutline(s: OpenSkirtSpec): [number, number][] {
  const w = s.halfWidth;
  const c = s.chamfer;
  return [
    [-(w - c), s.openY0],
    [w - c, s.openY0],
    [w, s.openY0 + c],
    [w, s.openY1 - c],
    [w - c, s.openY1],
    [-(w - c), s.openY1],
    [-w, s.openY1 - c],
    [-w, s.openY0 + c],
  ];
}

/** Cylindrical skirt pierced by octagonal tank bays, returned as separate webs plus the opening flanges. */
export function openSkirt(s: OpenSkirtSpec): THREE.BufferGeometry[] {
  const pitch = TAU / s.count;
  const ys: { y: number; w: number }[] = [];
  const run = (y0: number, y1: number, w0: number, w1: number, n: number) => {
    for (let k = 0; k <= n; k++) ys.push({ y: y0 + ((y1 - y0) * k) / n, w: w0 + ((w1 - w0) * k) / n });
  };
  const inner = s.halfWidth - s.chamfer;
  run(s.y0, s.openY0, 0, 0, 1);
  run(s.openY0, s.openY0 + s.chamfer, inner, s.halfWidth, 2);
  run(s.openY0 + s.chamfer, s.openY1 - s.chamfer, s.halfWidth, s.halfWidth, 6);
  run(s.openY1 - s.chamfer, s.openY1, s.halfWidth, inner, 2);
  run(s.openY1, s.y1, 0, 0, 2);

  const rRef = s.radius((s.y0 + s.y1) / 2);
  const [tileU, tileV] = tilePair(s.tile);
  const around = Math.max(1, Math.round((TAU * rRef) / tileU)) / TAU;
  const out: THREE.BufferGeometry[] = [];
  for (let k = 0; k < s.count; k++) {
    out.push(
      gridGeometry(
        ys.length - 1,
        s.cols,
        (i, j) => {
          const { y, w } = ys[i];
          const r = s.radius(y);
          const from = k * pitch + w / r;
          const to = (k + 1) * pitch - w / r;
          const f = j / s.cols;
          const a = from + (to - from) * f;
          const pinned = w > 0 ? Math.min(1, 8 * f * (1 - f)) : 1;
          const rr = r + drapeOffset(s.drape, a, y, (y - s.y0) / (s.y1 - s.y0)) * pinned;
          return [Math.sin(a) * rr, y, Math.cos(a) * rr, a * around, y / tileV];
        },
        (i) => ys[i + 1].y - ys[i].y < 1e-6,
      ),
    );
    const loop = openingOutline(s);
    for (let e = 0; e < loop.length; e++) {
      const [x0, y0] = loop[e];
      const [x1, y1] = loop[(e + 1) % loop.length];
      const steps = Math.abs(y1 - y0) < 1e-6 ? 4 : 1;
      // Columns run back-to-front so the flange faces the inside of the bay.
      out.push(
        gridGeometry(steps, 1, (i, j) => {
          const f = i / steps;
          const y = y0 + (y1 - y0) * f;
          const r = s.radius(y);
          const a = k * pitch + (x0 + (x1 - x0) * f) / r;
          const rr = r - (1 - j) * s.lip;
          return [Math.sin(a) * rr, y, Math.cos(a) * rr, (f * Math.hypot(x1 - x0, y1 - y0)) / tileU, (j * s.lip) / tileV];
        }),
      );
    }
  }
  return out;
}

/** Solid of revolution with crisp edges between segments (lathe shading is smooth around, flat along). */
export function turned(profile: Profile, segments: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const index: number[] = [];
  for (let i = 1; i < profile.length; i++) {
    const [r0, y0] = profile[i - 1];
    const [r1, y1] = profile[i];
    const len = Math.hypot(r1 - r0, y1 - y0);
    if (len < 1e-7) continue;
    const nr = (y1 - y0) / len;
    const ny = (r0 - r1) / len;
    const base = pos.length / 3;
    for (let j = 0; j <= segments; j++) {
      const a = (j / segments) * TAU;
      const s = Math.sin(a);
      const c = Math.cos(a);
      pos.push(s * r0, y0, c * r0, s * r1, y1, c * r1);
      nor.push(s * nr, ny, c * nr, s * nr, ny, c * nr);
      if (j === segments) continue;
      const k = base + j * 2;
      if (r0 > 1e-6) index.push(k, k + 2, k + 1);
      if (r1 > 1e-6) index.push(k + 2, k + 3, k + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setIndex(index);
  return geo;
}

/** Convex solid from outward-ordered or unordered planar faces around the origin; flat shaded. */
function convexFaces(faces: THREE.Vector3[][]): THREE.BufferGeometry {
  const pos: number[] = [];
  const n = V(0, 0, 0);
  const e = V(0, 0, 0);
  for (const f of faces) {
    n.subVectors(f[1], f[0]).cross(e.subVectors(f[2], f[0]));
    const ordered = n.dot(f[0]) >= 0 ? f : [...f].reverse();
    for (let i = 1; i + 1 < ordered.length; i++) {
      for (const p of [ordered[0], ordered[i], ordered[i + 1]]) pos.push(p.x, p.y, p.z);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

/** Box with 45° chamfered edges, so every edge catches a thin highlight. */
export function chamferBox(w: number, h: number, d: number, c = Math.min(w, h, d) * 0.12): THREE.BufferGeometry {
  const hx = w / 2;
  const hy = h / 2;
  const hz = d / 2;
  const X = (x: number, y: number, z: number) => V(x * hx, y * (hy - c), z * (hz - c));
  const Y = (x: number, y: number, z: number) => V(x * (hx - c), y * hy, z * (hz - c));
  const Z = (x: number, y: number, z: number) => V(x * (hx - c), y * (hy - c), z * hz);
  const faces: THREE.Vector3[][] = [];
  for (const s of [-1, 1]) {
    faces.push([X(s, -1, -1), X(s, 1, -1), X(s, 1, 1), X(s, -1, 1)]);
    faces.push([Y(-1, s, -1), Y(1, s, -1), Y(1, s, 1), Y(-1, s, 1)]);
    faces.push([Z(-1, -1, s), Z(1, -1, s), Z(1, 1, s), Z(-1, 1, s)]);
    for (const t of [-1, 1]) {
      faces.push([X(s, t, -1), X(s, t, 1), Y(s, t, 1), Y(s, t, -1)]);
      faces.push([X(s, -1, t), X(s, 1, t), Z(s, 1, t), Z(s, -1, t)]);
      faces.push([Y(-1, s, t), Y(1, s, t), Z(1, s, t), Z(-1, s, t)]);
      for (const q of [-1, 1]) faces.push([X(s, t, q), Y(s, t, q), Z(s, t, q)]);
    }
  }
  return convexFaces(faces);
}

/** Flat plate cut to a convex outline in XY; the front face sits at z = 0 and the plate extends behind it. */
export function plate(outline: readonly (readonly [number, number])[], thickness: number): THREE.BufferGeometry {
  const cx = outline.reduce((s, p) => s + p[0], 0) / outline.length;
  const cy = outline.reduce((s, p) => s + p[1], 0) / outline.length;
  const at = (i: number, z: number) => {
    const p = outline[i % outline.length];
    return V(p[0] - cx, p[1] - cy, z);
  };
  const h = thickness / 2;
  const faces = [outline.map((_, i) => at(i, h)), outline.map((_, i) => at(i, -h))];
  for (let i = 0; i < outline.length; i++) faces.push([at(i, h), at(i + 1, h), at(i + 1, -h), at(i, -h)]);
  return convexFaces(faces).translate(cx, cy, -h);
}

/** Frame whose +X axis points outward at angle `a`: side-view outlines (radius, height) cut as a plate stand on it. */
export const radialFrame = (a: number) => new THREE.Matrix4().makeRotationY(a - Math.PI / 2);

/** Horizontal regular prism with its top face at y = 0; the first corner is at angle `offset`. */
export function polygonSlab(circumradius: number, sides: number, thickness: number, offset = 0): THREE.BufferGeometry {
  const outline = Array.from({ length: sides }, (_, i): [number, number] => {
    const a = offset + (i / sides) * TAU;
    return [Math.sin(a) * circumradius, -Math.cos(a) * circumradius];
  });
  return plate(outline, thickness).rotateX(-Math.PI / 2);
}

/** Bevelled box centred on the origin, for foil- or cloth-wrapped equipment. */
export function wrappedBox(w: number, h: number, d: number, c = 0.04): THREE.BufferGeometry {
  const x = w / 2;
  const y = h / 2;
  const outline: [number, number][] = [
    [-x + c, -y],
    [x - c, -y],
    [x, -y + c],
    [x, y - c],
    [x - c, y],
    [-x + c, y],
    [-x, y - c],
    [-x, -y + c],
  ];
  return plate(outline, d).translate(0, 0, d / 2);
}

/** Planar UVs in metres / `tile`, projected per triangle along the dominant axis of its normal. */
export function boxUv(source: THREE.BufferGeometry, tile: Tile): THREE.BufferGeometry {
  const [tileU, tileV] = tilePair(tile);
  const geo = source.index ? source.toNonIndexed() : source;
  const p = geo.getAttribute('position');
  const n = geo.getAttribute('normal');
  const uv = new Float32Array(p.count * 2);
  const sum = (get: (i: number) => number, t: number) => Math.abs(get(t) + get(t + 1) + get(t + 2));
  for (let t = 0; t < p.count; t += 3) {
    const nx = sum((i) => n.getX(i), t);
    const ny = sum((i) => n.getY(i), t);
    const nz = sum((i) => n.getZ(i), t);
    for (let i = t; i < t + 3; i++) {
      const [u, v] =
        nz >= nx && nz >= ny ? [p.getX(i), p.getY(i)] : nx >= ny ? [p.getZ(i), p.getY(i)] : [p.getX(i), p.getZ(i)];
      uv[i * 2] = u / tileU;
      uv[i * 2 + 1] = v / tileV;
    }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

/** Rounded-rectangle slab with a small bevel; front face at z = `depth`, back at z = 0. */
export function roundedSlab(w: number, h: number, corner: number, depth: number, bevel = 0.012): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const x = w / 2 - bevel;
  const y = h / 2 - bevel;
  const r = Math.max(0.001, corner - bevel);
  s.moveTo(-x + r, -y);
  s.lineTo(x - r, -y);
  s.absarc(x - r, -y + r, r, -Math.PI / 2, 0, false);
  s.lineTo(x, y - r);
  s.absarc(x - r, y - r, r, 0, Math.PI / 2, false);
  s.lineTo(-x + r, y);
  s.absarc(-x + r, y - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(-x, -y + r);
  s.absarc(-x + r, -y + r, r, Math.PI, Math.PI * 1.5, false);
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: depth - bevel,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 1,
    curveSegments: 5,
  });
  return geo;
}

/** Thin-walled nozzle opening toward +Y with its throat at the origin; both walls are modelled. */
export function nozzleGeometry(throat: number, exit: number, length: number, segments: number, steps = 1): THREE.BufferGeometry {
  const wall = Math.max(0.004, exit * 0.04);
  const outer: THREE.Vector2[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    outer.push(new THREE.Vector2(throat + (exit - throat) * Math.pow(t, steps > 1 ? 0.58 : 1), t * length));
  }
  const inner = outer.map((p) => new THREE.Vector2(Math.max(0.001, p.x - wall), p.y)).reverse();
  return new THREE.LatheGeometry([...outer, ...inner], segments);
}

// ---------------------------------------------------------------------------
// Hardware: every small part of a lander in one material

export interface MemberOptions extends PartOptions {
  sides?: number;
  /** Finish of the end fittings; omit for a plain tube. */
  fitting?: Swatch;
}

/** Adds small parts to a builder. All of them share one palette material, so they merge into one or two draws. */
export class Hardware {
  private readonly rand: () => number;

  constructor(
    readonly builder: PartBuilder,
    private readonly low: boolean,
    seed: number,
    readonly material: THREE.MeshStandardMaterial = new THREE.MeshStandardMaterial({
      map: paletteMaps().map,
      roughnessMap: paletteMaps().surface,
      metalnessMap: paletteMaps().surface,
      roughness: 1,
      metalness: 1,
    }),
  ) {
    this.rand = mulberry32(seed);
  }

  /** The same finishes on a moving sub-assembly. */
  on(builder: PartBuilder): Hardware {
    return new Hardware(builder, this.low, 7, this.material);
  }

  /** Radial segments, halved on constrained devices. */
  seg(n: number): number {
    return this.low ? Math.max(5, Math.round(n / 2)) : n;
  }

  put(geo: THREE.BufferGeometry, finish: Swatch, frame: THREE.Matrix4 = IDENTITY, opts: PartOptions = {}): this {
    const [u, v] = swatchUv(finish, this.rand());
    const count = geo.getAttribute('position').count;
    const uv = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      uv[i * 2] = u;
      uv[i * 2 + 1] = v;
    }
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    return this.skinned(geo, this.material, frame, opts);
  }

  /** Adds a geometry that carries its own texture coordinates. */
  skinned(geo: THREE.BufferGeometry, material: THREE.Material, frame: THREE.Matrix4 = IDENTITY, opts: PartOptions = {}): this {
    const mesh = new THREE.Mesh(geo, material);
    mesh.applyMatrix4(frame);
    this.builder.add(mesh, opts);
    return this;
  }

  /** Chamfered box; parts too thin for a visible chamfer stay plain. */
  box(w: number, h: number, d: number, finish: Swatch, frame: THREE.Matrix4, opts: PartOptions = {}): this {
    const thin = Math.min(w, h, d) < (this.low ? 0.1 : 0.032);
    return this.put(thin ? new THREE.BoxGeometry(w, h, d) : chamferBox(w, h, d), finish, frame, opts);
  }

  /** Plain tube, or a strut that necks down into rod ends when `fitting` is given. */
  member(a: THREE.Vector3, b: THREE.Vector3, r: number, finish: Swatch, opts: MemberOptions = {}): this {
    const len = a.distanceTo(b);
    const sides = this.seg(opts.sides ?? 8);
    const frame = along(a, b);
    if (!opts.fitting) return this.put(new THREE.CylinderGeometry(r, r, len, sides).translate(0, len / 2, 0), finish, frame, opts);
    const neck = Math.min(r * 2.4, len * 0.16);
    const rod = r * 0.55;
    this.put(turned([[rod, neck * 1.5], [r, neck * 2], [r, len - neck * 2], [rod, len - neck * 1.5]], sides), finish, frame, opts);
    for (const [y0, y1] of [
      [0, neck * 1.6],
      [len - neck * 1.6, len],
    ]) {
      this.put(turned([[rod, y0], [rod, y1]], sides), opts.fitting, frame, opts);
    }
    for (const y of [neck * 1.8, len - neck * 2.6]) {
      this.put(turned([[r, y], [r * 1.16, y], [r * 1.16, y + neck * 0.8], [r, y + neck * 0.8]], sides), opts.fitting, frame, {
        ...opts,
        detail: true,
      });
    }
    return this;
  }

  /** Lug-and-pin joint at `at`: base plate on the hull, two cheeks and a cross pin. `out` points off the hull. */
  clevis(at: THREE.Vector3, out: THREE.Vector3, size: number, finish: Swatch = 'silver'): this {
    const frame = along(at.clone().addScaledVector(out, -size * 1.1), at);
    const fine = { detail: true };
    this.box(size * 2.4, size * 0.35, size * 2.4, finish, shifted(frame, 0, size * 0.1, 0), fine);
    for (const s of [-1, 1]) this.box(size * 0.34, size * 1.7, size * 1.3, finish, shifted(frame, s * size * 0.72, size * 0.95, 0), fine);
    const pin = new THREE.CylinderGeometry(size * 0.28, size * 0.28, size * 2.2, 8).rotateZ(Math.PI / 2);
    return this.put(pin, 'steel', shifted(frame, 0, size * 1.1, 0), fine);
  }

  /** Hose or cable bundle through the given points. */
  cable(points: THREE.Vector3[], r: number, finish: Swatch): this {
    const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal');
    const n = (points.length - 1) * (this.low ? 3 : 4);
    return this.put(new THREE.TubeGeometry(curve, n, r, this.low ? 4 : 5), finish, IDENTITY, { detail: true });
  }

  /** Small thruster nozzle with its throat at the frame origin, opening along the frame's +Y. */
  nozzle(frame: THREE.Matrix4, exit: number, length: number, finish: Swatch = 'darkSteel'): this {
    this.put(nozzleGeometry(exit * 0.36, exit, length, this.seg(12)), finish, frame, { detail: true });
    const valve = new THREE.CylinderGeometry(exit * 0.55, exit * 0.55, length * 0.5, this.seg(8)).translate(0, -length * 0.2, 0);
    return this.put(valve, 'silver', frame, { detail: true });
  }

  /** Hex bolt heads standing on +Z of each frame. */
  bolts(frames: THREE.Matrix4[], r: number, finish: Swatch = 'steel'): this {
    for (const f of frames) {
      const head = turned([[r, 0], [r * 0.92, r], [0, r]], 6).rotateX(Math.PI / 2);
      this.put(head, finish, f, { detail: true });
    }
    return this;
  }

  /** Shallow conical landing pad resting on y = `at.y`, with a ball joint for the leg. */
  footpad(at: THREE.Vector3, radius: number, finish: Swatch = 'dust'): this {
    const h = radius * 0.16;
    const rim = turned(
      [
        [0, 0],
        [radius * 0.9, 0],
        [radius, h * 0.35],
        [radius, h * 0.55],
        [radius * 0.9, h * 0.75],
        [radius * 0.34, h * 1.9],
        [radius * 0.3, h * 2.4],
        [0, h * 2.4],
      ],
      this.seg(28),
    );
    this.put(rim, finish, new THREE.Matrix4().setPosition(at));
    const ball = new THREE.SphereGeometry(radius * 0.2, this.seg(12), this.seg(8));
    return this.put(ball, 'steel', new THREE.Matrix4().makeTranslation(at.x, at.y + h * 2.6, at.z));
  }

  /**
   * Pump-fed engine with its nozzle exit centred at `exitAt`, firing down: bell with stiffening
   * bands, throat, injector dome, turbopump and feed lines up to the thrust structure.
   */
  engine(exitAt: THREE.Vector3, exitRadius: number, length: number, topY: number): this {
    const flip = new THREE.Matrix4().makeRotationX(Math.PI);
    const throatY = exitAt.y + length;
    const at = (y: number) => new THREE.Matrix4().makeTranslation(exitAt.x, y, exitAt.z);
    const throat = exitRadius * 0.2;
    this.put(nozzleGeometry(throat, exitRadius, length, this.seg(30), 8), 'darkSteel', at(throatY).multiply(flip));
    for (const t of [0.45, 0.72, 0.98]) {
      const r = throat + (exitRadius - throat) * Math.pow(t, 0.58);
      const band = new THREE.TorusGeometry(r + 0.006, 0.012, 4, this.seg(30)).rotateX(Math.PI / 2);
      this.put(band, 'steel', at(throatY - t * length), { detail: true });
    }
    const chamber = turned(
      [
        [throat, 0],
        [throat * 1.7, exitRadius * 0.28],
        [throat * 1.7, exitRadius * 0.8],
        [throat * 2.3, exitRadius * 0.84],
        [throat * 2.3, exitRadius * 1.0],
        [throat * 0.8, exitRadius * 1.15],
        [throat * 0.8, Math.max(exitRadius * 1.2, topY - throatY)],
      ],
      this.seg(16),
    );
    this.put(chamber, 'copper', at(throatY));
    for (const s of [-1, 1]) {
      const pump = new THREE.CylinderGeometry(throat * 0.9, throat * 0.7, exitRadius * 0.7, this.seg(12));
      this.put(pump, 'silver', at(throatY + exitRadius * 0.65).multiply(new THREE.Matrix4().makeTranslation(s * throat * 3.2, 0, 0)), {
        detail: true,
      });
      const x = exitAt.x + s * throat * 3.2;
      this.cable(
        [
          V(x, throatY + exitRadius * 0.35, exitAt.z),
          V(x, throatY + exitRadius * 0.05, exitAt.z + throat),
          V(exitAt.x + s * throat * 1.4, throatY + exitRadius * 0.1, exitAt.z + throat * 1.2),
        ],
        throat * 0.3,
        'silver',
      );
    }
    return this;
  }
}

// ---------------------------------------------------------------------------
// Decals

/** Printed markings from the shared atlas. One transparent material per lander. */
export class Decals {
  readonly material = new THREE.MeshStandardMaterial({
    map: decalAtlas(),
    roughness: 0.6,
    metalness: 0,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  constructor(private readonly builder: PartBuilder) {}

  /** Flat sticker, `width` metres wide, centred on the frame and facing its +Z. */
  flat(name: DecalName, width: number, frame: THREE.Matrix4): this {
    const { aspect } = decalUv(name);
    return this.place(name, new THREE.PlaneGeometry(width, width / aspect), frame);
  }

  /** Marking wrapped onto a vertical cylinder of radius `r`, centred at angle `a` and height `y`. */
  wrapped(name: DecalName, width: number, a: number, r: number, y: number): this {
    const h = width / decalUv(name).aspect;
    const sweep = width / r;
    const geo = gridGeometry(1, 10, (i, j) => {
      const at = a + sweep * (j / 10 - 0.5);
      return [Math.sin(at) * r, y + h * (i - 0.5), Math.cos(at) * r, j / 10, i];
    });
    return this.place(name, geo, IDENTITY);
  }

  private place(name: DecalName, geo: THREE.BufferGeometry, frame: THREE.Matrix4): this {
    const { u0, v0, u1, v1 } = decalUv(name);
    const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + (u1 - u0) * uv.getX(i), v0 + (v1 - v0) * uv.getY(i));
    const mesh = new THREE.Mesh(geo, this.material);
    mesh.applyMatrix4(frame);
    this.builder.add(mesh, { detail: true, cast: false });
    return this;
  }
}

/** Evenly spaced angles, `count` around the vehicle starting at `offset`. */
export const ringAngles = (count: number, offset = 0): number[] =>
  Array.from({ length: count }, (_, i) => offset + (i / count) * TAU);
