import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { PartBuilder, PartOptions } from '../build';
import { mat } from '../materials';
import { fbm, makeNoise, mulberry32, smoothstep } from '../noise';
import { V } from './common';
import { labelUV, powerAtlas, SOIL_TILE, soilMaps, swatchUV, type Label, type Swatch } from './tex-power';

/** Parts, cables and earthworks shared by the reactor and the solar / radioisotope station. */

// ---------------------------------------------------------------------------
// Hardware kit

const METALS = ['alu', 'steel', 'dark', 'foil'] as const;
type Metal = (typeof METALS)[number];
/** A bare metal, or a paint colour from the atlas. */
export type Finish = Metal | Swatch;

const isMetal = (f: Finish): f is Metal => (METALS as readonly string[]).includes(f);

export interface PlaceOptions extends PartOptions {
  rx?: number;
  ry?: number;
  rz?: number;
  /** Radial segments of round parts. */
  seg?: number;
}

/** Height in metres below which wheels and boots have coated the hardware with dust. */
const DUST_LINE = 1.5;

type KitMaterials = Record<Metal | 'paint', THREE.MeshStandardMaterial>;

function kitMaterials(): KitMaterials {
  return {
    alu: mat.grey({ color: 0xb6b6b3, metalness: 0.55, roughness: 0.46 }),
    steel: mat.steel({ color: 0xb8ad9c, metalness: 0.8, roughness: 0.5 }),
    dark: mat.dark({ color: 0x33363b, metalness: 0.35, roughness: 0.6 }),
    foil: mat.foil({ color: 0xc9b083, metalness: 0.8, roughness: 0.46 }),
    paint: new THREE.MeshStandardMaterial({ map: powerAtlas(), roughness: 0.62, metalness: 0.04 }),
  };
}

/**
 * Thin layer over PartBuilder that places primitives by finish and position. Every painted part and
 * label shares the atlas material, so a whole asset stays within a handful of draw calls.
 * `at()` returns the same kit in a child frame, which keeps sub-assemblies in their own coordinates.
 */
export class PowerKit {
  constructor(
    readonly b: PartBuilder,
    readonly low: boolean,
    readonly mats: KitMaterials = kitMaterials(),
    readonly frame: THREE.Matrix4 = new THREE.Matrix4(),
    /** Ground height under this assembly in the builder's frame; paint gathers dust just above it. */
    private readonly floor = 0,
  ) {}

  at(x: number, y: number, z: number, ry = 0, rx = 0): PowerKit {
    const local = new THREE.Matrix4().compose(
      V(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, 0, 'YXZ')),
      V(1, 1, 1),
    );
    return new PowerKit(this.b, this.low, this.mats, this.frame.clone().multiply(local), this.floor);
  }

  /** Frame of an assembly standing on ground of height `y`. */
  standing(x: number, y: number, z: number, ry = 0): PowerKit {
    const k = this.at(x, y, z, ry);
    return new PowerKit(k.b, k.low, k.mats, k.frame, k.frame.elements[13]);
  }

  /** Position of a point of this frame in the builder's frame. */
  toBuilder(p: THREE.Vector3): THREE.Vector3 {
    return p.clone().applyMatrix4(this.frame);
  }

  /** Segment count for round parts, halved on constrained devices. */
  seg(n: number): number {
    return this.low ? Math.max(5, Math.round(n * 0.55)) : n;
  }

  /** Builder-frame transform of a part placed at (x, y, z) in this frame. */
  private place(x: number, y: number, z: number, o: PlaceOptions): THREE.Matrix4 {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(o.rx ?? 0, o.ry ?? 0, o.rz ?? 0, 'YXZ'));
    return this.frame.clone().multiply(new THREE.Matrix4().compose(V(x, y, z), q, V(1, 1, 1)));
  }

  /** Places a geometry in the given material, keeping its own texture coordinates. */
  mesh(geo: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number, o: PlaceOptions = {}) {
    const mesh = new THREE.Mesh(geo, material);
    mesh.matrixAutoUpdate = false;
    mesh.matrix.copy(this.place(x, y, z, o));
    this.b.add(mesh, { detail: o.detail, cast: o.cast });
  }

  /** Places a geometry in a metal or paint finish. */
  put(geo: THREE.BufferGeometry, finish: Finish, x = 0, y = 0, z = 0, o: PlaceOptions = {}) {
    if (isMetal(finish)) {
      this.mesh(geo, this.mats[finish], x, y, z, o);
      return;
    }
    const e = this.place(x, y, z, o).elements;
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) {
      const height = e[1] * pos.getX(i) + e[5] * pos.getY(i) + e[9] * pos.getZ(i) + e[13] - this.floor;
      const [u, v] = swatchUV(finish, 1 - smoothstep(0, DUST_LINE, height));
      uv.setXY(i, u, v);
    }
    this.mesh(geo, this.mats.paint, x, y, z, o);
  }

  /** Box with softened edges; `bevel` 0 gives a plain box for small parts. */
  box(finish: Finish, w: number, h: number, d: number, x: number, y: number, z: number, o: PlaceOptions & { bevel?: number } = {}) {
    const bevel = o.bevel ?? 0;
    const geo = bevel > 0 && !this.low ? new RoundedBoxGeometry(w, h, d, 1, bevel) : new THREE.BoxGeometry(w, h, d);
    this.put(geo, finish, x, y, z, o);
  }

  /** Cylinder or frustum standing along +Y before rotation. */
  cyl(finish: Finish, rTop: number, rBottom: number, h: number, x: number, y: number, z: number, o: PlaceOptions = {}) {
    this.put(new THREE.CylinderGeometry(rTop, rBottom, h, this.seg(o.seg ?? 16)), finish, x, y, z, o);
  }

  /** Body of revolution from a [radius, height] profile, lowest point first. */
  lathe(finish: Finish, profile: [number, number][], x: number, y: number, z: number, o: PlaceOptions = {}) {
    const pts = profile.map(([r, h]) => new THREE.Vector2(r, h));
    this.put(new THREE.LatheGeometry(pts, this.seg(o.seg ?? 24)), finish, x, y, z, o);
  }

  torus(finish: Finish, radius: number, tube: number, x: number, y: number, z: number, o: PlaceOptions & { arc?: number } = {}) {
    const geo = new THREE.TorusGeometry(radius, tube, this.low || tube < 0.05 ? 5 : 7, this.seg(o.seg ?? 24), o.arc ?? Math.PI * 2);
    this.put(geo, finish, x, y, z, o);
  }

  /** Straight round member between two points of this frame. */
  rod(finish: Finish, a: THREE.Vector3, c: THREE.Vector3, r: number, o: PlaceOptions = {}) {
    const len = a.distanceTo(c);
    // Thin members end inside a fitting, so they need no caps.
    const geo = new THREE.CylinderGeometry(r, r, len, o.seg ?? 6, 1, r < 0.03);
    geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), c.clone().sub(a).normalize()));
    this.put(geo, finish, (a.x + c.x) / 2, (a.y + c.y) / 2, (a.z + c.z) / 2, { detail: o.detail, cast: o.cast });
  }

  /** Smooth hose, pipe or hanging cable through points of this frame. */
  hose(finish: Finish, pts: THREE.Vector3[], r: number, o: PlaceOptions & { steps?: number } = {}) {
    const steps = this.low ? pts.length * 3 : (o.steps ?? pts.length * 5);
    const geo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'centripetal'), steps, r, o.seg ?? 6);
    this.put(geo, finish, 0, 0, 0, { detail: o.detail, cast: o.cast });
  }

  /** Repeats a painted geometry at several places of this frame, merged with the rest of the paint. */
  repeat(geo: THREE.BufferGeometry, places: THREE.Matrix4[], o: PartOptions = {}) {
    if (!places.length) return;
    this.mesh(mergeAll(places.map((m) => geo.clone().applyMatrix4(m))), this.mats.paint, 0, 0, 0, o);
    geo.dispose();
  }

  /** Printed label or sign facing +Z before rotation. */
  label(name: Label, w: number, h: number, x: number, y: number, z: number, o: PlaceOptions = {}) {
    this.mesh(labelGeometry(name, w, h), this.mats.paint, x, y, z, { detail: true, ...o });
  }

  /**
   * Levelling jack: sleeve, screw and dished pad. (x, z) is in this frame, `top` is the height of the
   * bracket, and the pad is sunk a few centimetres into the soil at `ground`.
   */
  jack(x: number, z: number, top: number, ground: number, size = 1, finish: Finish = 'alu') {
    const pad = ground - 0.015 * size;
    this.cyl(finish, 0.055 * size, 0.055 * size, 0.34 * size, x, top, z, { seg: 10 });
    this.cyl('steel', 0.028 * size, 0.028 * size, top - pad, x, (top + pad) / 2, z, { seg: 8 });
    this.lathe(
      'dusty',
      [
        [0.2 * size, -0.06 * size],
        [0.21 * size, 0.0],
        [0.17 * size, 0.035 * size],
        [0.06 * size, 0.055 * size],
        [0.045 * size, 0.12 * size],
        [0, 0.12 * size],
      ],
      x,
      pad,
      z,
      { seg: 12 },
    );
    this.cyl('dark', 0.075 * size, 0.075 * size, 0.05 * size, x, top + 0.19 * size, z, { seg: 8, detail: true });
  }

  /** Row of cooling fins standing on a surface; fins run along local Z. */
  fins(finish: Finish, count: number, w: number, h: number, d: number, x: number, y: number, z: number, o: PlaceOptions = {}) {
    const parts: THREE.BufferGeometry[] = [];
    for (let i = 0; i < count; i++) {
      const g = new THREE.BoxGeometry(0.012, h, d);
      g.translate(((i + 0.5) / count - 0.5) * w, h / 2, 0);
      parts.push(g);
    }
    this.put(mergeAll(parts), finish, x, y, z, { detail: true, ...o });
  }

  /** Cable reel lying along local Z: hub, spoked flanges and wound layers of cable. */
  reel(radius: number, width: number, x: number, y: number, z: number, cable: Finish, o: { fill?: number; ry?: number } = {}) {
    const k = this.at(x, y, z, o.ry ?? 0);
    const wound = radius * (o.fill ?? 0.74);
    const turns = this.low ? 5 : 9;
    for (let i = 0; i < turns; i++) {
      const tube = width / turns / 2;
      k.torus(cable, wound - tube, tube, 0, 0, ((i + 0.5) / turns - 0.5) * width, { seg: 20 });
    }
    k.cyl('dark', wound - 0.03, wound - 0.03, width, 0, 0, 0, { rx: Math.PI / 2, seg: 20 });
    for (const s of [-1, 1]) {
      const zf = s * (width / 2 + 0.02);
      k.torus('alu', radius, 0.022, 0, 0, zf, { seg: 28 });
      k.torus('alu', radius * 0.55, 0.014, 0, 0, zf, { seg: 20, detail: true });
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        k.rod('alu', V(0, 0, zf), V(Math.cos(a) * radius, Math.sin(a) * radius, zf), 0.016, { seg: 5 });
      }
      k.cyl('steel', 0.07, 0.07, 0.07, 0, 0, zf + s * 0.03, { rx: Math.PI / 2, seg: 12 });
    }
  }
}

/** Plane carrying one atlas label, facing +Z. */
export function labelGeometry(name: Label, w: number, h: number): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(w, h);
  const [u0, v0, u1, v1] = labelUV(name);
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + (u1 - u0) * uv.getX(i), v0 + (v1 - v0) * uv.getY(i));
  return geo;
}

/** Sets every texture coordinate of a geometry to one atlas paint colour. */
export function painted(geo: THREE.BufferGeometry, color: Swatch): THREE.BufferGeometry {
  const [u, v] = swatchUV(color);
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, u, v);
  return geo;
}

/** Merges geometries (indexed or not) into one and frees the parts. */
export function mergeAll(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const plain = parts.map((p) => (p.index ? p.toNonIndexed() : p));
  const merged = mergeGeometries(plain, false);
  for (const p of new Set([...parts, ...plain])) p.dispose();
  return merged;
}

// ---------------------------------------------------------------------------
// Field markers

/** Fibreglass stake with two reflective bands and a wire-stiffened pennant. */
export function stakeGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const band = (r: number, h: number, y: number, color: Swatch) => {
    const g = new THREE.CylinderGeometry(r, r, h, 7);
    g.translate(0, y, 0);
    parts.push(painted(g, color));
  };
  band(0.016, 1.62, 0.66, 'white');
  band(0.0195, 0.1, 1.08, 'red');
  band(0.0195, 0.1, 0.86, 'red');
  band(0.024, 0.05, 1.47, 'black');
  const wire = new THREE.CylinderGeometry(0.004, 0.004, 0.34, 4);
  wire.rotateZ(Math.PI / 2);
  wire.translate(0.17, 1.44, 0);
  parts.push(painted(wire, 'grey'));
  for (const face of [0, Math.PI]) {
    const flag = new THREE.PlaneGeometry(0.32, 0.2, 5, 1);
    const pos = flag.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const u = pos.getX(i) / 0.32 + 0.5;
      // Tapers to a point and keeps the ripples it was folded with; nothing here will ever flutter it.
      pos.setXYZ(i, u * 0.32, 1.34 + pos.getY(i) * (1 - u * 0.72) + u * 0.055, Math.sin(u * 7) * 0.012 * u);
    }
    if (face) {
      const idx = Array.from(flag.index!.array);
      for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
      flag.setIndex(idx);
    }
    flag.computeVertexNormals();
    parts.push(painted(flag, 'orange'));
  }
  return mergeAll(parts);
}

/** Warning board on a splayed two-leg stand, facing +Z. */
export function signGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const rod = (a: THREE.Vector3, c: THREE.Vector3, r: number) => {
    const g = new THREE.CylinderGeometry(r, r, a.distanceTo(c), 6);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), c.clone().sub(a).normalize()));
    g.translate((a.x + c.x) / 2, (a.y + c.y) / 2, (a.z + c.z) / 2);
    parts.push(painted(g, 'lightGrey'));
  };
  for (const s of [-1, 1]) {
    rod(V(s * 0.24, -0.12, 0.02), V(s * 0.21, 1.72, -0.03), 0.015);
    rod(V(s * 0.24, -0.1, -0.6), V(s * 0.21, 1.2, -0.04), 0.012);
  }
  rod(V(-0.235, 0.35, 0.0), V(0.235, 0.35, 0.0), 0.01);
  const board = new THREE.BoxGeometry(0.62, 0.8, 0.018);
  board.translate(0, 1.36, 0.005);
  parts.push(painted(board, 'lightGrey'));
  const face = labelGeometry('keepOut', 0.6, 0.78);
  face.translate(0, 1.36, 0.019);
  parts.push(face);
  return mergeAll(parts);
}

/** Sandbag slumped under its own weight, long axis along X. */
export function bagGeometry(): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, 12, 7);
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const pinch = (v: number, p: number) => Math.sign(v) * Math.abs(v) ** p;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    pos.setXYZ(i, pinch(pos.getX(i), 0.62) * 0.3, (y < 0 ? y * 0.6 : y) * 0.16 + 0.03, pinch(pos.getZ(i), 0.7) * 0.17);
  }
  g.computeVertexNormals();
  return painted(g, 'bag');
}

// ---------------------------------------------------------------------------
// Ground work

/** Height of the finished ground, earthworks included, at a local XZ. */
export type Surface = (x: number, z: number) => number;
export interface XZ {
  x: number;
  z: number;
}

const wobble = makeNoise(6107);

/** Evenly spaced points on a smooth curve through the waypoints. */
export function samplePath(way: XZ[], step: number): XZ[] {
  const curve = new THREE.CatmullRomCurve3(way.map((p) => V(p.x, 0, p.z)), false, 'centripetal');
  curve.arcLengthDivisions = Math.max(200, way.length * 40);
  return curve.getSpacedPoints(Math.max(2, Math.ceil(curve.getLength() / step))).map((p) => ({ x: p.x, z: p.z }));
}

/** Unit tangents of a polyline in the ground plane. */
function tangents(pts: XZ[]): XZ[] {
  return pts.map((_, i) => {
    const a = pts[Math.max(0, i - 1)];
    const c = pts[Math.min(pts.length - 1, i + 1)];
    const len = Math.hypot(c.x - a.x, c.z - a.z) || 1;
    return { x: (c.x - a.x) / len, z: (c.z - a.z) / len };
  });
}

/** Moves a path sideways by `offset` metres plus a lazy meander, so parallel cables never look ruled. */
export function offsetPath(pts: XZ[], offset: number, meander = 0, seed = 0): XZ[] {
  const tan = tangents(pts);
  return pts.map((p, i) => {
    const ease = Math.min(1, Math.min(i, pts.length - 1 - i) / 4);
    const d = offset + meander * ease * wobble(i * 0.13 + seed * 7.7, seed * 3.1);
    return { x: p.x - tan[i].z * d, z: p.z + tan[i].x * d };
  });
}

/** Height of the centre line of a ground cable that has settled by `bury`; see `groundCable`. */
export const cableRest = (radius: number, bury = 0) => radius * (0.72 - 2.1 * bury);

/**
 * Cable lying on the ground. `bury(s)` in [0, 1] says how deep it has settled at path fraction s:
 * 0 rests on the soil, 1 is just below the surface.
 */
export function groundCable(surface: Surface, pts: XZ[], radius: number, bury: (s: number) => number, sides = 6): THREE.BufferGeometry {
  const n = pts.length;
  const tan = tangents(pts);
  const pos = new Float32Array(n * sides * 3);
  const uv = new Float32Array(n * sides * 2);
  const index: number[] = [];
  for (let i = 0; i < n; i++) {
    const { x, z } = pts[i];
    const y = surface(x, z) + cableRest(radius, bury(i / (n - 1)));
    for (let j = 0; j < sides; j++) {
      const a = (j / sides) * Math.PI * 2;
      const side = Math.cos(a) * radius;
      const k = (i * sides + j) * 3;
      pos[k] = x - tan[i].z * side;
      pos[k + 1] = y + Math.sin(a) * radius;
      pos[k + 2] = z + tan[i].x * side;
      if (i < n - 1) {
        const p = i * sides + j;
        const q = i * sides + ((j + 1) % sides);
        index.push(p, p + sides, q, q, p + sides, q + sides);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo;
}

export interface SoilPoint extends XZ {
  y: number;
  /** 0 = bare terrain shows through, 1 = solid soil. */
  alpha: number;
  /** Brightness relative to the surrounding ground. */
  shade: number;
}

/**
 * Regular grid of soil samples. Texture coordinates follow the ground plane, and the vertex alpha
 * feathers the edge so the foot of a pile melts into the terrain. `closed` joins the last row to the first.
 */
export function soilGrid(rows: number, cols: number, closed: boolean, at: (row: number, col: number) => SoilPoint): THREE.BufferGeometry {
  const pos = new Float32Array(rows * cols * 3);
  const uv = new Float32Array(rows * cols * 2);
  const color = new Float32Array(rows * cols * 4);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const p = at(r, c);
      const i = r * cols + c;
      pos.set([p.x, p.y, p.z], i * 3);
      uv.set([p.x / SOIL_TILE, p.z / SOIL_TILE], i * 2);
      color.set([p.shade, p.shade, p.shade, p.alpha], i * 4);
    }
  }
  const index: number[] = [];
  const lastRow = closed ? rows : rows - 1;
  for (let r = 0; r < lastRow; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c;
      const d = ((r + 1) % rows) * cols + c;
      index.push(a, d, a + 1, a + 1, d, d + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(color, 4));
  geo.setIndex(index);
  geo.computeVertexNormals();
  // The grid may run either way round; soil always faces up.
  const normals = geo.getAttribute('normal') as THREE.BufferAttribute;
  let up = 0;
  for (let i = 0; i < normals.count; i++) up += normals.getY(i);
  if (up < 0) {
    for (let i = 0; i < index.length; i += 3) [index[i + 1], index[i + 2]] = [index[i + 2], index[i + 1]];
    geo.setIndex(index);
    geo.computeVertexNormals();
  }
  return geo;
}

/** Small irregular heap banked against a foot, anchor or post. `hole` leaves the middle free for a footpad. */
export function soilHeap(surface: Surface, x: number, z: number, radius: number, height: number, seed: number, hole = 0): THREE.BufferGeometry {
  const rings = 5;
  const segments = 14;
  return soilGrid(segments, rings, true, (r, c) => {
    const a = (r / segments) * Math.PI * 2;
    const t = c / (rings - 1);
    const reach = radius * (1 + 0.28 * wobble(Math.cos(a) * 1.4 + seed, Math.sin(a) * 1.4));
    const px = x + Math.cos(a) * (hole + (reach - hole) * t);
    const pz = z + Math.sin(a) * (hole + (reach - hole) * t);
    const lift = height * (1 - t) ** 1.3 * (1 + 0.3 * wobble(px * 5, pz * 5 + seed));
    return { x: px, z: pz, y: surface(px, pz) + 0.008 + lift, alpha: 1 - smoothstep(0.45, 1, t), shade: 0.97 };
  });
}

export interface TrenchOptions {
  /** Half-width from the centre line to the outer edge of the spoil, in metres. */
  half: number;
  /** Height of the spoil ridges either side of the open trench. */
  ridge: number;
  /** 0 = open with the cable on the floor, 1 = backfilled to a single low mound; by path fraction. */
  backfill: (s: number) => number;
}

/** Cable trench: two spoil ridges with a floor between them that closes into one mound where backfilled. */
export function trenchSoil(surface: Surface, pts: XZ[], o: TrenchOptions): THREE.BufferGeometry {
  const across = [-1, -0.74, -0.5, -0.24, 0, 0.24, 0.5, 0.74, 1];
  const open = [0, 0.5, 1, 0.3, 0.04, 0.3, 1, 0.5, 0];
  const mound = [0, 0.1, 0.3, 0.5, 0.55, 0.5, 0.3, 0.1, 0];
  const tan = tangents(pts);
  const n = pts.length;
  const length = pts.reduce((sum, p, i) => (i ? sum + Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z) : 0), 0);
  /** Distance over which either end fades out. */
  const ease = Math.min(1.8, length * 0.2) / length;
  return soilGrid(n, across.length, false, (r, c) => {
    const s = r / (n - 1);
    const fill = o.backfill(s);
    const p = pts[r];
    const u = across[c];
    const lump = wobble(p.x * 0.9 + u * 2.3, p.z * 0.9 - u * 1.7);
    const d = u * o.half * (1 + 0.16 * lump);
    const x = p.x - tan[r].z * d;
    const z = p.z + tan[r].x * d;
    const ends = smoothstep(0, ease, s) * (1 - smoothstep(1 - ease, 1, s));
    const shape = open[c] * (1 - fill) + mound[c] * fill;
    const lift = o.ridge * shape * (1 + 0.45 * lump) * ends;
    const edge = Math.abs(u) === 1;
    return {
      x,
      z,
      y: surface(x, z) + (edge ? -0.02 : 0.012 + lift),
      alpha: edge ? 0 : ends * (Math.abs(u) > 0.7 ? 0.5 : 1) * (1 - fill * (0.35 + 0.3 * lump)),
      shade: 0.9 + 0.1 * shape,
    };
  });
}

/** Lit soil material for `soilGrid` geometry, on the terrain's own brightness scale. */
export function soilMaterial(): THREE.MeshStandardMaterial {
  const maps = soilMaps();
  return mat.regolith({
    color: 0x6e6d6a,
    map: maps.map,
    normalMap: maps.normalMap,
    normalScale: new THREE.Vector2(0.75, 0.75),
    vertexColors: true,
    transparent: true,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
}

/**
 * Adds soil pieces to the builder as one merged mesh. Only tall piles should cast: with the Sun this low
 * the shadow map turns a hand-high ridge into a hard black band many times its size.
 */
export function addSoil(b: PartBuilder, pieces: THREE.BufferGeometry[], cast: boolean) {
  const mesh = new THREE.Mesh(pieces.length > 1 ? mergeGeometries(pieces, false) : pieces[0], soilMaterial());
  if (pieces.length > 1) for (const p of pieces) p.dispose();
  mesh.userData.noPick = true;
  b.attach(mesh, { cast });
}

/**
 * Loose stones as one instanced draw. `place` returns candidate positions (or null to skip a draw);
 * sizes follow the steep lunar power law, so nearly everything is gravel with the odd block.
 */
export function scatterStones(
  b: PartBuilder,
  surface: Surface,
  count: number,
  seed: number,
  sizes: { min: number; max: number },
  place: (rand: () => number) => XZ | null,
) {
  const rand = mulberry32(seed);
  const matrices: THREE.Matrix4[] = [];
  const e = new THREE.Euler();
  const q = new THREE.Quaternion();
  for (let guard = 0; matrices.length < count && guard < count * 8; guard++) {
    const p = place(rand);
    if (!p) continue;
    const s = Math.min(sizes.max, sizes.min * (1 - rand()) ** (-1 / 3.3));
    q.setFromEuler(e.set((rand() - 0.5) * 0.9, rand() * Math.PI * 2, (rand() - 0.5) * 0.9));
    const y = surface(p.x, p.z) + s * 0.1;
    matrices.push(new THREE.Matrix4().compose(V(p.x, y, p.z), q.clone(), V(s * 0.5, s * (0.27 + rand() * 0.1), s * 0.36)));
  }
  const mesh = b.instances(stoneGeometry(), mat.regolith({ color: 0xffffff }), matrices);
  const tone = new THREE.Color();
  for (let i = 0; i < matrices.length; i++) {
    const g = 0.15 + rand() * 0.09;
    mesh.setColorAt(i, tone.setRGB(g, g * 0.975, g * 0.94));
  }
}

/** Broken block: a sphere cut by random planes, so it has real fracture faces and worn corners. */
function stoneGeometry(): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1, 1);
  const rand = mulberry32(9917);
  const cuts = Array.from({ length: 7 }, () => {
    const n = V(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize();
    return { n, d: 0.62 + rand() * 0.24 };
  });
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const p = V(0, 0, 0);
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    p.multiplyScalar(1 + 0.1 * fbm(wobble, p.x * 1.6 + p.y, p.z * 1.6 - p.y, 2));
    for (const { n, d } of cuts) {
      const over = p.dot(n) - d;
      if (over > 0) p.addScaledVector(n, -over * 0.92);
    }
    pos.setXYZ(i, p.x, p.y, p.z);
  }
  geo.computeVertexNormals();
  return geo;
}
