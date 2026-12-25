import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PartBuilder, type PartOptions } from '../build';
import { makeNoise } from '../noise';
import { astronaut, suitMaterials, type SuitMaterials } from './astronaut';
import { engineBell, EXHAUST, landingPad, PAD_Y, proxyBox, proxyCyl, TAU, V } from './common';
import { DECALS, finishRect, HULL, LIT, starshipMaterials } from './tex-starship';
import type { Decal, Finish, LitRegion, Rect, StarshipMaterials } from './tex-starship';
import type { BuiltModel, ModelContext } from './types';

/*
 * Ship frame: y = 0 is the pad surface, +Z is the crew-access side, +X is to the right when you
 * face it. Angles are measured from +Z towards +X. Hull parts are drawn flat (x across, y up,
 * z outwards) and then bent round the hull.
 */

const R: number = HULL.radius;
const DEG = Math.PI / 180;

/** Crew-access bay in the hull; `deck` is the height the elevator climbs to. */
const BAY = { deck: 34.6, w: 3.2, h: 3.06, r: 0.3, halfWidth: 2.75, back: 0.15 } as const;
const BAY_TOP = BAY.deck + BAY.h;
const BAY_MID = BAY.deck + BAY.h / 2;

/** Elevator basket footprint and height (from the full-scale mockup, about 3 x 2.6 x 2.6 m). */
const CAGE = { w: 3, back: 5.06, front: 7.66, h: 2.6, floor: 0.42 } as const;
const CAGE_MID = (CAGE.back + CAGE.front) / 2;
const BOOM_Y = 37.42;
const DOOR_REACH = 3.95;

/** How far a frame laps over the edge of the hole it trims, so no light shows between them. */
const LAP = 0.01;

const LEG_ANGLES = [45, 135, 225, 315].map((d) => d * DEG);

// ---------------------------------------------------------------------------
// Flat geometry that can be bent round the hull

type Pt = readonly [x: number, y: number];
type UvAt = (angle: number, y: number, row: number) => readonly [number, number];

function geometry(pos: number[], uv: number[], index: number[], normal?: number[]): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(index);
  if (normal) geo.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  else geo.computeVertexNormals();
  return geo;
}

const merge = (geos: THREE.BufferGeometry[]) => mergeGeometries(geos, false);

const linspace = (a: number, b: number, n: number) => Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);

/** Strip facing +Z between two height profiles, with a column of vertices at each x. */
function sheet(xs: number[], lo: (x: number) => number, hi: (x: number) => number, z = 0): THREE.BufferGeometry {
  const y0 = Math.min(...xs.map(lo));
  const y1 = Math.max(...xs.map(hi));
  const span = xs[xs.length - 1] - xs[0];
  const pos: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  xs.forEach((x, i) => {
    for (const y of [lo(x), hi(x)]) {
      pos.push(x, y, z);
      uv.push((x - xs[0]) / span, (y - y0) / (y1 - y0));
    }
    if (i === 0) return;
    const k = i * 2;
    index.push(k - 2, k, k - 1, k, k + 1, k - 1);
  });
  return geometry(pos, uv, index);
}

const rect = (x0: number, x1: number, y0: number, y1: number, cols = 1, z = 0) =>
  sheet(linspace(x0, x1, cols), () => y0, () => y1, z);

/** Rounded rectangle, or an ellipse when `oval`, described by its lower and upper edge. */
class Outline {
  constructor(
    readonly w: number,
    readonly h: number,
    readonly r: number,
    readonly cx = 0,
    readonly cy = 0,
    readonly oval = false,
  ) {}

  /** Same shape grown by `d` on every side. */
  grow(d: number): Outline {
    return new Outline(this.w + d * 2, this.h + d * 2, this.r + d, this.cx, this.cy, this.oval);
  }

  private half(x: number): number {
    const dx = Math.min(Math.abs(x - this.cx), this.w / 2);
    if (this.oval) return (this.h / 2) * Math.sqrt(Math.max(0, 1 - (dx / (this.w / 2)) ** 2));
    const over = dx - (this.w / 2 - this.r);
    return this.h / 2 - (over > 0 ? this.r - Math.sqrt(Math.max(0, this.r * this.r - over * over)) : 0);
  }

  lo = (x: number) => this.cy - this.half(x);
  hi = (x: number) => this.cy + this.half(x);

  /** Column positions, dense where the edge curves. */
  columns(corner: number, straight: number): number[] {
    const w = this.w / 2;
    if (this.oval) return linspace(0, Math.PI, corner * 2).map((t) => this.cx - w * Math.cos(t));
    const bend = linspace(0, Math.PI / 2, corner).map((t) => w - this.r * (1 - Math.cos(t)));
    const right = [...bend].reverse();
    const left = bend.map((x) => -x);
    const inner = linspace(-(w - this.r), w - this.r, straight).slice(1, -1);
    return [...left, ...inner, ...right].map((x) => this.cx + x);
  }

  /** Closed outline, anticlockwise seen from +Z. */
  loop(corner: number, straight: number): Pt[] {
    const xs = this.columns(corner, straight);
    const bottom = xs.map((x): Pt => [x, this.lo(x)]);
    const top = [...xs].reverse().map((x): Pt => [x, this.hi(x)]);
    return this.oval ? [...bottom, ...top.slice(1, -1)] : [...bottom, ...top];
  }

  face(corner: number, straight: number, z = 0): THREE.BufferGeometry {
    return sheet(this.columns(corner, straight), this.lo, this.hi, z);
  }
}

/** Rectangular patch of skin with one opening in it. */
function pierced(x0: number, x1: number, y0: number, y1: number, hole: Outline, corner: number, straight: number, z = 0) {
  const xs = hole.columns(corner, straight);
  const side = (a: number, b: number) => rect(a, b, y0, y1, Math.max(1, Math.round((b - a) / 0.35)), z);
  return merge([
    side(x0, xs[0]),
    sheet(xs, () => y0, hole.lo, z),
    sheet(xs, hole.hi, () => y1, z),
    side(xs[xs.length - 1], x1),
  ]);
}

/**
 * Skin joining matching outlines at different depths, with a hard edge at each one. Listing them
 * outer base → outer top → inner top → recess gives a frame whose faces all point outwards.
 */
function loft(loops: { pts: Pt[]; z: number }[]): THREE.BufferGeometry {
  const n = loops[0].pts.length;
  const bands: THREE.BufferGeometry[] = [];
  for (let k = 0; k < loops.length - 1; k++) {
    const pos: number[] = [];
    const uv: number[] = [];
    const index: number[] = [];
    for (const [v, { pts, z }] of [loops[k], loops[k + 1]].entries()) {
      pts.forEach(([x, y], i) => {
        pos.push(x, y, z);
        uv.push(i / n, (k + v) / (loops.length - 1));
      });
    }
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      index.push(i, j, n + i, j, n + j, n + i);
    }
    bands.push(geometry(pos, uv, index));
  }
  return merge(bands);
}

/** Moves every point of an anticlockwise outline inwards by `d`. */
function inset(pts: Pt[], d: number): Pt[] {
  return pts.map(([x, y], i): Pt => {
    const [ax, ay] = pts[(i + pts.length - 1) % pts.length];
    const [bx, by] = pts[(i + 1) % pts.length];
    const len = Math.hypot(bx - ax, by - ay);
    return [x - ((by - ay) / len) * d, y + ((bx - ax) / len) * d];
  });
}

/** Softens the hard edges of a loft or revolve by sharing normals between coincident vertices. */
function smoothed(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = geo.getAttribute('position');
  const nor = geo.getAttribute('normal');
  const sums = new Map<string, THREE.Vector3>();
  const keys: string[] = [];
  for (let i = 0; i < pos.count; i++) {
    const key = [pos.getX(i), pos.getY(i), pos.getZ(i)].map((n) => Math.round(n * 1e4)).join();
    const sum = sums.get(key) ?? new THREE.Vector3();
    sums.set(key, sum.add(V(nor.getX(i), nor.getY(i), nor.getZ(i))));
    keys.push(key);
  }
  sums.forEach((n) => n.normalize());
  keys.forEach((key, i) => nor.setXYZ(i, ...sums.get(key)!.toArray()));
  return geo;
}

/** Raised plate: a face at `z1` with walls down to `z0`. */
function slab(o: Outline, z0: number, z1: number, corner: number, straight: number): THREE.BufferGeometry {
  const pts = o.loop(corner, straight);
  return merge([loft([{ pts, z: z0 }, { pts, z: z1 }]), o.face(corner, straight, z1)]);
}

/** Same surface seen from the other side. */
function flipped(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const idx = geo.index!;
  for (let i = 0; i < idx.count; i += 3) {
    const a = idx.getX(i);
    idx.setX(i, idx.getX(i + 1));
    idx.setX(i + 1, a);
  }
  const n = geo.getAttribute('normal');
  for (let i = 0; i < n.count; i++) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i));
  return geo;
}

/** Wraps flat geometry round an upright cylinder of radius `r`, centred on `angle`. */
function bend(geo: THREE.BufferGeometry, angle = 0, r = R, uvAt?: UvAt): THREE.BufferGeometry {
  const pos = geo.getAttribute('position');
  const nor = geo.getAttribute('normal');
  const uv = geo.getAttribute('uv');
  for (let i = 0; i < pos.count; i++) {
    const a = angle + pos.getX(i) / r;
    const y = pos.getY(i);
    const rad = r + pos.getZ(i);
    const s = Math.sin(a);
    const c = Math.cos(a);
    const nx = nor.getX(i);
    const nz = nor.getZ(i);
    pos.setXYZ(i, s * rad, y, c * rad);
    nor.setXYZ(i, c * nx + s * nz, nor.getY(i), -s * nx + c * nz);
    if (uvAt) uv.setXY(i, ...uvAt(a, y, 0));
  }
  return geo;
}

interface Row {
  r: number;
  y: number;
  /** Outward and upward parts of the surface normal. */
  nr: number;
  ny: number;
}

/** Surface of revolution from explicit rows; `dent` nudges the normal to suggest uneven sheet metal. */
function revolve(rows: Row[], seg: number, uvAt: UvAt, dent?: (angle: number, y: number) => Pt): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  const n = new THREE.Vector3();
  rows.forEach((row, j) => {
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * TAU;
      const s = Math.sin(a);
      const c = Math.cos(a);
      const [da, dy] = dent ? dent(a, row.y) : [0, 0];
      n.set(s * row.nr + c * da, row.ny + dy, c * row.nr - s * da).normalize();
      pos.push(s * row.r, row.y, c * row.r);
      nor.push(n.x, n.y, n.z);
      uv.push(...uvAt(a, row.y, j));
      if (j === 0 || i === seg) continue;
      const hi = j * (seg + 1) + i;
      const lo = hi - seg - 1;
      index.push(lo, lo + 1, hi, lo + 1, hi + 1, hi);
    }
  });
  return geometry(pos, uv, index, nor);
}

/** Lathe-turned part with hard edges. Outer surfaces run bottom to top, inner ones top to bottom. */
function turned(profile: readonly Pt[], seg: number): THREE.BufferGeometry {
  const bands: THREE.BufferGeometry[] = [];
  const steps = profile.length - 1;
  for (let i = 0; i < steps; i++) {
    const [r0, y0] = profile[i];
    const [r1, y1] = profile[i + 1];
    const len = Math.hypot(r1 - r0, y1 - y0);
    const nr = (y1 - y0) / len;
    const ny = (r0 - r1) / len;
    const rows = [
      { r: r0, y: y0, nr, ny },
      { r: r1, y: y1, nr, ny },
    ];
    bands.push(revolve(rows, seg, (a, _y, row) => [a / TAU, (i + row) / steps]));
  }
  return merge(bands);
}

// ---------------------------------------------------------------------------
// Parts

/** Rescales a part's 0-1 UVs into one rectangle of an atlas. */
function toRect(geo: THREE.BufferGeometry, [u0, v0, u1, v1]: Rect): THREE.BufferGeometry {
  const uv = geo.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + (u1 - u0) * uv.getX(i), v0 + (v1 - v0) * uv.getY(i));
  return geo;
}

/** Adds finished parts to one builder; all hardware shares a single atlas material. */
class Fitter {
  constructor(
    readonly b: PartBuilder,
    readonly m: StarshipMaterials,
    readonly low: boolean,
  ) {}

  on(b: PartBuilder): Fitter {
    return new Fitter(b, this.m, this.low);
  }

  /** Full or reduced segment count. */
  seg(full: number): number {
    return this.low ? Math.max(5, Math.round(full * 0.55)) : full;
  }

  private place(geo: THREE.BufferGeometry, material: THREE.Material, opts: PartOptions, at?: THREE.Matrix4) {
    if (at) geo.applyMatrix4(at);
    this.b.add(new THREE.Mesh(geo, material), opts);
  }

  fit(geo: THREE.BufferGeometry, finish: Finish, opts: PartOptions = {}, at?: THREE.Matrix4) {
    this.place(toRect(geo, finishRect(finish)), this.m.hardware, opts, at);
  }

  glow(geo: THREE.BufferGeometry, region: LitRegion, opts: PartOptions = {}, at?: THREE.Matrix4) {
    this.place(toRect(geo, LIT[region]), this.m.lit, opts, at);
  }

  /** Stencil on the hull, or on anything curved like it when `at` moves it off. */
  stencil(name: Decal, w: number, h: number, angle: number, y: number, at?: THREE.Matrix4) {
    const flat = rect(-w / 2, w / 2, y - h / 2, y + h / 2, Math.max(1, Math.round(w / 0.4)), 0.02);
    this.place(toRect(bend(flat, angle), DECALS[name]), this.m.decal, { detail: true, cast: false }, at);
  }

  skin(geo: THREE.BufferGeometry, material: THREE.Material, opts: PartOptions = {}, at?: THREE.Matrix4) {
    this.place(geo, material, opts, at);
  }

  box(w: number, h: number, d: number, x: number, y: number, z: number, finish: Finish, opts: PartOptions = {}) {
    this.fit(new THREE.BoxGeometry(w, h, d), finish, opts, new THREE.Matrix4().makeTranslation(x, y, z));
  }

  /** Box on the hull at an angle: `out` is the distance of its centre from the skin. */
  hullBox(w: number, h: number, d: number, angle: number, y: number, out: number, finish: Finish, opts: PartOptions = {}) {
    this.fit(new THREE.BoxGeometry(w, h, d), finish, opts, onHull(angle, y, out));
  }

  /** Rectangular bar between two points; `w` is its width and `h` its height. */
  bar(a: THREE.Vector3, b: THREE.Vector3, w: number, h: number, finish: Finish, opts: PartOptions = {}) {
    this.fit(new THREE.BoxGeometry(w, h, a.distanceTo(b)), finish, opts, between(a, b, V(0, 0, 1)));
  }

  /** Round tube from `a` (radius `ra`, texture bottom) to `b` (radius `rb`). */
  tube(a: THREE.Vector3, b: THREE.Vector3, ra: number, rb: number, finish: Finish, sides = 8, opts: PartOptions = {}) {
    const geo = new THREE.CylinderGeometry(rb, ra, a.distanceTo(b), this.seg(sides));
    this.fit(geo, finish, opts, between(a, b, V(0, 1, 0)));
  }
}

/** Matrix that centres a part between two points with its own `axis` along the line. */
function between(a: THREE.Vector3, b: THREE.Vector3, axis: THREE.Vector3): THREE.Matrix4 {
  const dir = b.clone().sub(a).normalize();
  const mid = a.clone().add(b).multiplyScalar(0.5);
  if (axis.z === 1) {
    // Keep bars level: their local Y stays as close to vertical as the direction allows.
    const up = Math.abs(dir.y) > 0.98 ? V(0, 0, 1) : V(0, 1, 0);
    return new THREE.Matrix4().lookAt(dir, V(0, 0, 0), up).setPosition(mid);
  }
  const q = new THREE.Quaternion().setFromUnitVectors(axis, dir);
  return new THREE.Matrix4().compose(mid, q, V(1, 1, 1));
}

/** Point at radius `r` and height `y`, at an angle from the crew-access side. */
const polar = (r: number, y: number, angle: number) => V(Math.sin(angle) * r, y, Math.cos(angle) * r);

/** Frame on the hull skin with +Z pointing outwards. */
const onHull = (angle: number, y: number, out: number) =>
  new THREE.Matrix4().makeRotationY(angle).setPosition(polar(R + out, y, angle));

const move = (x: number, y: number, z: number) => new THREE.Matrix4().makeTranslation(x, y, z);

const DETAIL: PartOptions = { detail: true };

// ---------------------------------------------------------------------------
// Hull

const steelUv: UvAt = (a, y) => [a / TAU, (y - HULL.skirtY) / (HULL.steelTop - HULL.skirtY)];
const whiteUv: UvAt = (a, y) => [a / TAU, (y - HULL.whiteY) / (HULL.tipY - HULL.whiteY)];

/** Bare stainless barrel: each ring is pinched at its welds and slightly dented, so reflections ripple. */
function steelBarrel(f: Fitter) {
  const noise = makeNoise(4501);
  const pinch: Pt[] = [
    [0, 0],
    [0.05, -0.034],
    [0.25, -0.012],
    [0.5, 0],
    [0.75, 0.012],
    [0.95, 0.034],
  ];
  const rows: Row[] = [];
  const rings = Math.round((HULL.steelTop - HULL.skirtY) / HULL.ring);
  for (let k = 0; k < rings; k++) {
    for (const [at, ny] of pinch) rows.push({ r: R, y: HULL.skirtY + (k + at) * HULL.ring, nr: 1, ny });
  }
  rows.push({ r: R, y: HULL.steelTop, nr: 1, ny: 0 });
  const dent = (a: number, y: number): Pt => {
    const x = Math.sin(a) * 2.6;
    const z = Math.cos(a) * 2.6;
    return [noise(x + y * 0.7, z - y * 0.3) * 0.016, noise(x - y * 0.45 + 40, z + y * 0.8) * 0.018];
  };
  f.skin(revolve(rows, f.seg(128), steelUv, dent), f.m.steel);
}

/** White skin between two angles and heights. */
function whiteBand(f: Fitter, a0: number, a1: number, y0: number, y1: number) {
  const cols = Math.max(1, Math.round((a1 - a0) / ((f.low ? 7.5 : 3.75) * DEG)));
  f.skin(bend(rect(a0 * R, a1 * R, y0, y1, cols), 0, R, whiteUv), f.m.white);
}

/** Tangent ogive, cut off where the docking port starts. */
function nose(f: Fitter) {
  const length = 52 - HULL.noseY;
  const rho = (R * R + length * length) / (2 * R);
  const rows = linspace(0, HULL.tipY - HULL.noseY, f.low ? 12 : 22).map((x): Row => {
    const ny = x / rho;
    const nr = Math.sqrt(1 - ny * ny);
    return { r: rho * nr + R - rho, y: HULL.noseY + x, nr, ny };
  });
  f.skin(revolve(rows, f.seg(96), whiteUv), f.m.white);
  const tip = rows[rows.length - 1].r;
  dockingPort(f, tip);
}

/** Docking port at the tip: a collar, the guide ring with three petals, and a closed hatch. */
function dockingPort(f: Fitter, tip: number) {
  const y = HULL.tipY;
  const seg = f.seg(40);
  f.fit(turned([[tip, y], [tip + 0.03, y + 0.02], [tip + 0.03, y + 0.12], [1.02, y + 0.2]], seg), 'composite');
  f.fit(turned([[1.02, y + 0.2], [1.02, y + 0.62], [0.96, y + 0.68], [0.84, y + 0.68]], seg), 'steel');
  f.fit(turned([[0.84, y + 0.68], [0.84, y + 0.95], [0.8, y + 0.98], [0.7, y + 0.98], [0.7, y + 0.6]], seg), 'gunmetal');
  f.fit(turned([[0.7, y + 0.6], [0.52, y + 0.72], [0.001, y + 0.78]], seg), 'paint', DETAIL);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * TAU + 0.5;
    const petal = new THREE.Matrix4().makeRotationY(a).multiply(move(0, y + 1.08, 0.74)).multiply(new THREE.Matrix4().makeRotationX(-0.42));
    f.fit(new THREE.BoxGeometry(0.42, 0.3, 0.035), 'steel', DETAIL, petal);
  }
  for (let i = 0; i < 12; i++) {
    const latch = new THREE.Matrix4().makeRotationY((i / 12) * TAU).multiply(move(0, y + 0.45, 1.05));
    f.fit(new THREE.BoxGeometry(0.12, 0.2, 0.08), 'gunmetal', DETAIL, latch);
  }
}

/** Body-mounted solar panels round the joint between steel and coating, clear of the elevator track. */
function solarBand(f: Fitter) {
  whiteBand(f, 0, TAU, HULL.steelTop, HULL.whiteY);
  const count = 20;
  const y0 = HULL.steelTop + 0.14;
  const y1 = HULL.whiteY - 0.14;
  const panel = new Outline(1.31, y1 - y0, 0.04, 0, (y0 + y1) / 2);
  for (let i = 1; i < count; i++) {
    const a = (i / count) * TAU;
    const pts = panel.loop(1, 3);
    f.fit(bend(loft([{ pts, z: 0 }, { pts, z: 0.06 }]), a), 'gunmetal', DETAIL);
    f.skin(bend(panel.face(1, 3, 0.06), a), f.m.solar, { cast: false });
  }
}

/** Landing thrusters sit high on the hull, so they do not dig into the soil: six groups of three. */
const THRUSTER_ANGLES = [-1, 1].flatMap((side) =>
  [30, 90, 150].flatMap((group) => [-12, 0, 12].map((offset) => side * (group + offset) * DEG)),
);
/** How far their exhaust leans outward for each metre it travels down. */
const THRUSTER_CANT = 0.42;

/** Black ring of 18 canted landing thrusters in six groups, broken where the elevator track passes. */
function thrusterRing(f: Fitter) {
  const { portsY: y0, bayY: y1 } = HULL;
  const mid = (y0 + y1) / 2;
  const skin = 0.012;
  const corner = f.low ? 5 : 9;
  const dark = (geo: THREE.BufferGeometry, angle: number) => f.fit(bend(geo, angle), 'composite');
  whiteBand(f, -12 * DEG, 12 * DEG, y0, y1);
  const end = new Outline(1, y1 - y0 - 0.12, 0.28, 0, mid);
  for (const side of [-1, 1]) {
    // Rounded end of the band beside the track, then plain stretches between the groups.
    const xs = [...end.columns(5, 2).filter((x) => x < -0.2), -0.2];
    if (side < 0) xs.reverse().forEach((x, i) => (xs[i] = -x));
    dark(sheet(xs, end.lo, end.hi, skin), side * (12 * DEG + 0.2 / R));
    for (const centre of [60, 120]) {
      dark(rect(-12 * DEG * R, 12 * DEG * R, y0 + 0.06, y1 - 0.06, 6, skin), side * centre * DEG);
      f.glow(bend(slab(new Outline(0.09, 0.42, 0.03, 0, mid), 0, 0.05, 2, 1), side * centre * DEG), side > 0 ? 'cyan' : 'red');
    }
  }
  for (const a of THRUSTER_ANGLES) thrusterPort(f, a, mid, corner, skin);
  dark(rect(-12 * DEG * R, 12 * DEG * R, y0 + 0.06, y1 - 0.06, 6, skin), Math.PI);
  // Bright edge trims close the gap between the black band and the white skin.
  for (const y of [y0, y1]) {
    const trim = turned([[R, y - 0.06], [R + 0.03, y - 0.06], [R + 0.03, y + 0.06], [R, y + 0.06]], f.seg(96));
    f.fit(trim, 'paint');
  }
}

/** One canted nozzle: the hull cuts it at an angle, which leaves a tall ellipse running up into the ship. */
function thrusterPort(f: Fitter, angle: number, y: number, corner: number, skin: number) {
  const half = 6 * DEG * R;
  const mouth = new Outline(0.5, 1.42, 0, 0, y, true);
  f.fit(bend(pierced(-half, half, HULL.portsY + 0.06, HULL.bayY - 0.06, mouth, corner, 1, skin), angle), 'composite');
  const at = (o: Outline, z: number) => ({ pts: o.loop(corner, 1), z });
  const lip = mouth.grow(0.035);
  f.fit(bend(loft([at(lip, skin), at(lip, skin + 0.03), at(mouth, skin + 0.03), at(mouth, -0.02)]), angle), 'gunmetal', DETAIL);
  // The bore narrows as it climbs; only its lower wall catches any light.
  const steps = f.low ? 3 : 6;
  const bore = linspace(0, 1, steps).map((k) => {
    const open = Math.cos((k * Math.PI) / 2) ** 0.8;
    return at(new Outline(0.1 + 0.4 * open, 0.1 + 1.32 * open ** 1.4, 0, 0, y + 0.5 * k, true), -0.02 - 0.75 * k);
  });
  f.fit(bend(smoothed(loft(bore)), angle), 'soot');
}

/** Row of ten tall cabin windows above the bay. */
function windows(f: Fitter) {
  const { windowsY: y0, noseY: y1 } = HULL;
  const count = 10;
  const pitch = 7.5 * DEG;
  const mid = (y0 + y1) / 2 + 0.02;
  const corner = f.low ? 3 : 5;
  const pane = new Outline(0.46, 1, 0.15, 0, mid);
  const at = (o: Outline, z: number) => ({ pts: o.loop(corner, 1), z });
  const rim = pane.grow(0.045);
  const sight = pane.grow(-LAP);
  for (let i = 0; i < count; i++) {
    const a = (i - (count - 1) / 2) * pitch;
    const half = (pitch * R) / 2;
    f.skin(bend(pierced(-half, half, y0, y1, pane, corner, 1), a, R, whiteUv), f.m.white);
    f.fit(bend(loft([at(rim, 0), at(rim, 0.018), at(sight, 0.018), at(sight, -0.11)]), a), 'rubber', DETAIL);
    // Neighbouring windows look into one long cabin, so each shows the next stretch of it.
    const from = (i / (count - 1)) * 0.8;
    const view = toRect(pane.face(corner, 1, -0.1), [from, 0, from + 0.2, 1]);
    f.glow(bend(view, a), 'window');
  }
  const edge = (count * pitch) / 2;
  whiteBand(f, edge, TAU - edge, y0, y1);
}

// ---------------------------------------------------------------------------
// Engine bay

/** Open skirt with the thrust dome, three sea-level Raptors in the middle and three vacuum ones outside. */
function engineBay(f: Fitter) {
  const base = HULL.skirtY;
  const seg = f.seg(72);
  f.fit(turned([[R - 0.07, 5.2], [R - 0.07, base]], seg), 'soot');
  f.fit(turned([[R - 0.07, base], [R + 0.035, base], [R + 0.035, base + 0.16], [R, base + 0.18]], seg), 'gunmetal');
  f.fit(turned([[0.001, 4.25], [1.7, 4.4], [R - 0.07, 5.1]], f.seg(40)), 'soot');
  for (let i = 0; i < (f.low ? 12 : 24); i++) {
    const a = (i / (f.low ? 12 : 24)) * TAU;
    f.hullBox(0.07, 3, 0.12, a, base + 1.6, -0.12, 'gunmetal', DETAIL);
  }
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * TAU + Math.PI / 3;
    raptor(f, polar(1.02, 2.72, a), 0.65, 0.17, 1.6, 4.36);
    raptor(f, polar(2.92, 3.3, a + Math.PI / 3), 1.18, 0.19, 2.05, 4.73);
  }
}

/** Raptor: bell hung from its throat at `p`, with chamber, pumps, manifold and feed lines above, and a gimbal mount up to the dome at `domeY`. */
function raptor(f: Fitter, p: THREE.Vector3, exit: number, throat: number, length: number, domeY: number) {
  const bell = engineBell(exit, throat, length, f.m.bell, f.seg(36));
  bell.position.copy(p);
  f.b.add(bell);
  const at = (x: number, y: number, z: number) => p.clone().add(V(x, y, z));
  const rim = new THREE.TorusGeometry(exit, 0.028, 6, f.seg(36)).rotateX(Math.PI / 2);
  f.fit(rim, 'gunmetal', DETAIL, move(p.x, p.y - length, p.z));
  f.tube(at(0, -0.05, 0), at(0, 0.6, 0), throat * 1.25, 0.27, 'copper', 14, DETAIL);
  f.tube(at(0, 0.6, 0), at(0, 1.1, 0), 0.3, 0.3, 'gunmetal', 14, DETAIL);
  f.tube(at(0, 1.08, 0), V(p.x, domeY, p.z), 0.16, 0.24, 'gunmetal', 8, DETAIL);
  f.tube(at(0.42, 0.05, 0.05), at(0.42, 0.95, 0.05), 0.15, 0.17, 'steel', 10, DETAIL);
  f.tube(at(-0.36, 0.15, -0.2), at(-0.36, 0.95, -0.2), 0.13, 0.14, 'steel', 10, DETAIL);
  f.tube(at(0.42, 0.4, 0.05), at(0, 0.5, 0), 0.07, 0.07, 'steel', 8, DETAIL);
  f.tube(at(-0.36, 0.3, -0.2), at(throat, -0.35, 0), 0.045, 0.045, 'copper', 6, DETAIL);
  const manifold = new THREE.TorusGeometry(throat + 0.1, 0.055, 6, f.seg(20)).rotateX(Math.PI / 2);
  f.fit(manifold, 'steel', DETAIL, move(p.x, p.y - 0.12, p.z));
}

// ---------------------------------------------------------------------------
// Landing legs

/** Dark fairing that shields the hull behind a strut, with a raised edge and two joint battens. */
function legFairing(f: Fitter, angle: number) {
  const [top, half0, half1, y0] = [7.9, 0.95, 1.6, HULL.skirtY + 0.2];
  const edge = (x: number) => top - ((Math.abs(x) - half0) / (half1 - half0)) * (top - y0);
  const softMin = (a: number, b: number, k: number) => {
    const h = Math.max(0, k - Math.abs(a - b)) / k;
    return Math.min(a, b) - (h * h * k) / 4;
  };
  const hi = (x: number) => softMin(top, edge(x), 1.1);
  const xs = [
    ...linspace(-half1, -half0 + 0.3, 12),
    ...linspace(-half0 + 0.3, half0 - 0.3, 3).slice(1, -1),
    ...linspace(half0 - 0.3, half1, 12),
  ];
  const outline: Pt[] = [
    ...xs.map((x): Pt => [x, y0]),
    ...[...xs]
      .reverse()
      .slice(1, -1)
      .map((x): Pt => [x, hi(x)]),
  ];
  f.fit(bend(sheet(xs, () => y0, hi, 0.05), angle), 'fairing');
  const inner = inset(outline, 0.07);
  const trim = loft([
    { pts: outline, z: 0 },
    { pts: outline, z: 0.085 },
    { pts: inner, z: 0.085 },
    { pts: inner, z: 0.045 },
  ]);
  f.fit(bend(trim, angle), 'steel');
  for (const y of [3.75, 5.6]) {
    const half = half0 + ((top - y) / (top - y0)) * (half1 - half0) - 0.06;
    f.fit(bend(slab(new Outline(half * 2, 0.07, 0.02, 0, y), 0.045, 0.075, 1, 6), angle), 'gunmetal', DETAIL);
  }
}

/** Telescoping leg from a hooded hull fitting to a dished pad, steadied by two braces to the skirt. */
function leg(f: Fitter, angle: number) {
  const at = (r: number, y: number, da = 0) => polar(r, y, angle + da);
  legFairing(f, angle);

  // Hooded fitting that carries the strut load into the barrel.
  const hip = at(R + 0.44, 7.12);
  const ankle = at(7.95, 0.46);
  const along = (t: number) => hip.clone().lerp(ankle, t);
  const hood = turned([[0.36, -0.55], [0.3, 0.1], [0.04, 1.15], [0.001, 1.16]], f.seg(20));
  f.fit(hood, 'gunmetal', {}, between(at(R + 0.42, 7.18), at(R - 0.14, 8.1), V(0, 1, 0)));
  f.fit(new THREE.SphereGeometry(0.27, f.seg(16), f.seg(10)), 'steel', {}, move(hip.x, hip.y, hip.z));

  // Outer sleeve, inner piston, brace collar and the tapered ankle.
  f.tube(along(0.44), along(0.02), 0.26, 0.26, 'gunmetal', 20);
  f.tube(along(0.47), along(0.42), 0.3, 0.3, 'steel', 20);
  f.tube(along(0.84), along(0.46), 0.215, 0.215, 'steel', 20);
  f.tube(along(0.88), along(0.78), 0.29, 0.27, 'dusty', 20);
  f.tube(ankle, along(0.88), 0.1, 0.27, 'dusty', 18);
  f.fit(new THREE.SphereGeometry(0.15, 12, 8), 'steel', DETAIL, move(ankle.x, ankle.y - 0.04, ankle.z));
  f.tube(along(0.4), along(0.12), 0.035, 0.035, 'copper', 6, DETAIL);

  const node = along(0.83);
  for (const side of [-1, 1]) {
    const lug = at(R + 0.1, 2.3, side * 0.34);
    f.tube(node, lug, 0.13, 0.13, 'dusty', 14);
    f.tube(node.clone().lerp(lug, 0.42), node.clone().lerp(lug, 0.5), 0.165, 0.165, 'gunmetal', 14, DETAIL);
    f.hullBox(0.42, 0.5, 0.24, angle + side * 0.34, 2.3, 0.08, 'gunmetal');
  }

  const dish = turned([[0.5, -0.03], [0.86, 0.07], [0.93, 0.15], [0.9, 0.18], [0.3, 0.13], [0.2, 0.36], [0.001, 0.38]], f.seg(28));
  f.fit(dish, 'dusty', {}, move(Math.sin(angle) * 7.95, 0, Math.cos(angle) * 7.95));
}

// ---------------------------------------------------------------------------
// Crew-access bay

/** Opening in the hull with a lined, lit room behind it and the two airlocks side by side. */
function accessBay(f: Fitter) {
  const opening = new Outline(BAY.w, BAY.h, BAY.r, 0, BAY_MID);
  const half = 2.7;
  f.skin(bend(pierced(-half, half, HULL.bayY, HULL.windowsY, opening, 5, 14), 0, R, whiteUv), f.m.white);
  whiteBand(f, half / R, TAU - half / R, HULL.bayY, HULL.windowsY);

  const at = (o: Outline, z: number) => ({ pts: o.loop(5, 14), z });
  const rim = opening.grow(0.1);
  const lip = opening.grow(-LAP);
  f.fit(bend(loft([at(rim, 0), at(rim, 0.05), at(lip, 0.05), at(lip, -0.3)])), 'composite');

  // Room lining. Every wall casts, because its back is what blocks the Sun outside the opening.
  const inner = R - 0.3;
  const { halfWidth: w, back, deck } = BAY;
  const front = Math.sqrt(inner * inner - w * w);
  const roof = BAY_TOP;
  const xs = linspace(-w, w, 16);
  const arc = (x: number) => Math.sqrt(inner * inner - x * x);
  f.glow(sheet(xs, () => back, arc).rotateX(Math.PI / 2), 'ceiling', {}, move(0, roof, 0));
  f.glow(flipped(sheet(xs, () => back, arc)).rotateX(Math.PI / 2), 'floor', {}, move(0, deck, 0));
  f.glow(rect(-w, w, deck, roof), 'back', {}, move(0, 0, back));
  for (const side of [-1, 1]) {
    const wall = rect(-(front - back) / 2, (front - back) / 2, deck, roof).rotateY((-side * Math.PI) / 2);
    f.glow(wall, 'side', {}, move(side * w, 0, (front + back) / 2));
    const jamb = flipped(rect(BAY.w / 2, Math.asin(w / inner) * inner + 0.05, deck, roof, 5));
    if (side < 0) jamb.applyMatrix4(new THREE.Matrix4().makeTranslation(-BAY.w / 2 - Math.asin(w / inner) * inner - 0.05, 0, 0));
    f.glow(bend(jamb, 0, inner), 'side');
    airlock(f, side);
  }

  // Threshold plate, grab bars and the elevator call panel.
  f.box(BAY.w - 0.5, 0.05, 0.62, 0, deck + 0.005, R + 0.08, 'grating');
  f.box(BAY.w - 0.5, 0.055, 0.09, 0, deck + 0.012, R + 0.36, 'hazard', DETAIL);
  for (const side of [-1, 1]) {
    const z = 3.72;
    const x = side * 1.78;
    f.tube(V(x, deck + 0.7, z), V(x, deck + 1.9, z), 0.022, 0.022, 'yellow', 8, DETAIL);
    for (const y of [0.72, 1.88]) f.tube(V(x, deck + y, z), V(x + side * 0.12, deck + y, z), 0.018, 0.018, 'yellow', 6, DETAIL);
  }
  f.box(0.12, 0.44, 0.34, w - 0.05, deck + 1.35, 2.85, 'composite', DETAIL);
  f.glow(rect(-0.13, 0.13, -0.1, 0.1).rotateY(-Math.PI / 2), 'screen', {}, move(w - 0.115, deck + 1.42, 2.85));
}

/** Upright airlock drum with a framed hatch turned towards the opening; the left one stands open and lit. */
function airlock(f: Fitter, side: number) {
  const r = 1.18;
  const deck = BAY.deck;
  const at = move(side * 1.36, 0, 1.3);
  const open = side < 0;
  const dome: Pt[] = [
    [r, deck + 2.42],
    [r + 0.09, deck + 2.42],
    [r + 0.09, deck + 2.54],
    [r - 0.1, deck + 2.72],
    [0.5, deck + 2.98],
  ];
  f.glow(turned(dome, f.seg(36)), 'airlock', {}, at);
  const turn = -side * 0.42;
  const clear = new Outline(0.92, 1.78, 0.2, 0, deck + 1.16);
  const frame = clear.grow(0.1);
  const ring = (o: Outline, z: number) => ({ pts: o.loop(4, 3), z });
  f.glow(bend(pierced(-Math.PI * r, Math.PI * r, deck, deck + 2.42, clear, 4, 3), turn, r), 'airlock', {}, at);
  const lip = clear.grow(-LAP);
  const surround = loft([ring(frame, 0), ring(frame, 0.08), ring(lip, 0.08), ring(lip, -0.14)]);
  f.fit(bend(surround, turn, r), 'composite', {}, at);
  if (open) {
    // The chamber is a straight-sided room, so it is not bent with the drum.
    const room = clear.grow(0.02);
    const inside = at.clone().multiply(new THREE.Matrix4().makeRotationY(turn));
    f.glow(loft([ring(room, r - 0.12), ring(room, -0.8)]), 'airlock', {}, inside);
    f.glow(room.face(4, 3, -0.8), 'chamber', {}, inside);
  } else {
    f.glow(bend(clear.face(4, 3, -0.06), turn, r), 'hatch', {}, at);
  }
  for (const s of [-1, 1]) {
    const x = s * 0.66;
    const grab = merge([
      new THREE.CylinderGeometry(0.02, 0.02, 0.9, 6).translate(x, deck + 1.2, 0.13),
      new THREE.BoxGeometry(0.03, 0.03, 0.13).translate(x, deck + 0.77, 0.065),
      new THREE.BoxGeometry(0.03, 0.03, 0.13).translate(x, deck + 1.63, 0.065),
    ]);
    f.fit(bend(grab, turn, r), 'yellow', DETAIL, at);
  }
  f.fit(bend(new THREE.BoxGeometry(0.3, 0.11, 0.02).translate(0, deck + 2.27, 0.012), turn, r), open ? 'yellow' : 'red', DETAIL, at);
}

/** Bay door pushed straight out on its boom; the boom also carries the elevator hoist. */
function boomAndDoor(f: Fitter) {
  const out = move(0, 0, DOOR_REACH);
  const door = new Outline(BAY.w - 0.08, BAY.h - 0.08, BAY.r - 0.03, 0, BAY_MID);
  const pts = door.loop(5, 14);
  f.skin(bend(door.face(5, 14, 0), 0, R, whiteUv), f.m.white, {}, out);
  f.fit(bend(loft([{ pts, z: -0.13 }, { pts, z: 0 }])), 'composite', {}, out);
  f.fit(bend(flipped(door.face(5, 14, -0.13))), 'paint', {}, out);
  for (const y of [-1.05, -0.35, 0.35, 1.05]) {
    f.fit(bend(rect(-1.4, 1.4, BAY_MID + y - 0.05, BAY_MID + y + 0.05, 8)), 'gunmetal', DETAIL, move(0, 0, DOOR_REACH - 0.2));
    f.fit(bend(flipped(rect(-1.4, 1.4, BAY_MID + y - 0.05, BAY_MID + y + 0.05, 8))), 'gunmetal', DETAIL, move(0, 0, DOOR_REACH - 0.2));
  }
  f.stencil('hls', 1.75, 0.7, 0, BAY_MID + 0.52, out);
  f.stencil('flag', 1.18, 0.64, 0, BAY_MID - 0.52, out);

  const tip = R + DOOR_REACH - 0.14;
  for (const x of [-0.17, 0.17]) f.box(0.1, 0.26, tip - 2.4, x, BOOM_Y, (tip + 2.4) / 2, 'paint');
  f.box(0.24, 0.05, tip - 2.4, 0, BOOM_Y + 0.1, (tip + 2.4) / 2, 'steel');
  for (let z = 3; z < tip; z += 0.85) f.box(0.36, 0.2, 0.06, 0, BOOM_Y, z, 'paint', DETAIL);
  f.box(0.9, 0.5, 0.1, 0, BOOM_Y - 0.05, tip, 'gunmetal');

  // Hoist head: spreader, sheaves and the motor on top.
  f.box(1.24, 0.12, 0.16, 0, BOOM_Y - 0.19, CAGE_MID, 'steel');
  for (const x of [-0.52, 0.52]) {
    const sheave = turned([[0.17, -0.05], [0.13, -0.02], [0.13, 0.02], [0.17, 0.05], [0.03, 0.05]], f.seg(22)).rotateZ(Math.PI / 2);
    f.fit(sheave, 'gunmetal', DETAIL, move(x, BOOM_Y - 0.3, CAGE_MID));
    f.box(0.03, 0.3, 0.2, x - 0.07, BOOM_Y - 0.3, CAGE_MID, 'paint', DETAIL);
    f.box(0.03, 0.3, 0.2, x + 0.07, BOOM_Y - 0.3, CAGE_MID, 'paint', DETAIL);
  }
}

// ---------------------------------------------------------------------------
// Elevator

/** Twin guide rails on stand-off brackets, laced together, from the pad up to the sill of the bay. */
function elevatorTrack(f: Fitter) {
  const x = 0.42;
  const z = 4.87;
  const [y0, y1] = [0.12, BAY.deck - 0.24];
  const len = y1 - y0;
  for (const s of [-1, 1]) {
    f.box(0.18, len, 0.035, s * x, y0 + len / 2, z + 0.09, 'paint');
    f.box(0.07, len, 0.012, s * x, y0 + len / 2, z + 0.112, 'steel', DETAIL);
    f.box(0.045, len, 0.15, s * x, y0 + len / 2, z, 'paint');
    f.box(0.18, len, 0.035, s * x, y0 + len / 2, z - 0.09, 'paint');
  }
  f.box(0.1, len - 2, 0.05, 0, y0 + 1 + len / 2, z - 0.24, 'rubber', DETAIL);

  const rung = HULL.ring / 2;
  let flip = 1;
  for (let y = HULL.skirtY + 0.32, k = 0; y < y1; y += rung, k++) {
    f.box(x * 2 + 0.1, 0.07, 0.05, 0, y, z - 0.115, 'paint');
    if (y + rung < y1) {
      f.bar(V(-x * flip, y, z - 0.115), V(x * flip, y + rung, z - 0.115), 0.035, 0.035, 'paint', DETAIL);
      flip = -flip;
    }
    if (k % 2 !== 0) continue;
    for (const s of [-1, 1]) {
      f.box(0.09, 0.12, z - 0.09 - R + 0.08, s * x, y, (z - 0.09 + R - 0.08) / 2, 'paint');
      f.box(0.26, 0.34, 0.06, s * x, y, R - 0.01, 'paint', DETAIL);
      f.box(0.21, 0.3, 0.02, s * x, y + 0.46, z + 0.075, 'gunmetal', DETAIL);
    }
  }
  // Below the skirt the rails stand on the landing sill and are braced back to the hull.
  for (const s of [-1, 1]) {
    f.box(0.36, 0.06, 0.42, s * x, 0.09, z, 'gunmetal');
    f.bar(V(s * x, 0.7, z - 0.1), V(s * 0.75, HULL.skirtY + 0.1, R - 0.05), 0.07, 0.07, 'paint');
  }
}

/** Frame on the pad that the basket settles into, with rubber bumpers and hazard edging. */
function landingSill(f: Fitter) {
  const { back, front, w } = CAGE;
  const y = 0.05;
  for (const s of [-1, 1]) f.box(0.14, 0.1, front - back + 0.3, s * (w / 2 - 0.05), y, CAGE_MID, 'gunmetal');
  for (const z of [back + 0.05, CAGE_MID, front - 0.05]) f.box(w, 0.09, 0.14, 0, y, z, 'gunmetal');
  for (const s of [-1, 1]) {
    for (const z of [back + 0.25, front - 0.25]) f.tube(V(s * 1.42, 0.08, z), V(s * 1.42, 0.155, z), 0.09, 0.075, 'rubber', 12, DETAIL);
  }
  f.box(w + 0.1, 0.03, 0.16, 0, 0.015, front + 0.16, 'hazard', DETAIL);
}

/**
 * Open cage in the ship's coordinates with its floor at y = 0: grated deck on a ladder frame, corner
 * posts, braced sides with handrails, a roof frame and the carriage that rides the rails.
 */
function basket(f: Fitter) {
  const { w, back, front, h } = CAGE;
  const x = w / 2;
  const t = 0.09;
  const roof = h - t / 2;
  const deep = front - back;

  // Deck.
  for (const z of [back + t / 2, front - t / 2]) f.box(w, 0.24, t, 0, -0.12, z, 'paint');
  for (const s of [-1, 1]) f.box(t, 0.24, deep, s * (x - t / 2), -0.12, CAGE_MID, 'paint');
  f.box(0.1, 0.16, deep, 0, -0.1, CAGE_MID, 'paint');
  const bays = 4;
  for (let i = 1; i < bays; i++) f.box(w, 0.12, 0.07, 0, -0.09, back + (deep * i) / bays, 'paint');
  for (let i = 0; i < bays; i++) {
    for (const s of [-1, 1]) {
      const at = move((s * x) / 2, -0.012, back + (deep * (i + 0.5)) / bays);
      f.fit(new THREE.PlaneGeometry(x - 0.1, deep / bays - 0.04).rotateX(-Math.PI / 2), 'mesh', {}, at);
      f.fit(new THREE.PlaneGeometry(x - 0.1, deep / bays - 0.04).rotateX(Math.PI / 2), 'mesh', {}, at);
    }
  }

  // Posts and roof.
  for (const s of [-1, 1]) {
    for (const z of [back + t / 2, front - t / 2]) f.box(t, h, t, s * (x - t / 2), h / 2, z, 'paint');
    f.box(t, t, deep, s * (x - t / 2), roof, CAGE_MID, 'paint');
  }
  for (const z of [back + t / 2, CAGE_MID - 0.42, CAGE_MID + 0.42, front - t / 2]) f.box(w, t, t, 0, roof, z, 'paint');

  for (const s of [-1, 1]) cageSide(f, s);

  // Hoist fittings in the middle of the roof, and the reels that let the ramp down.
  f.box(1.24, 0.1, 0.2, 0, roof + 0.02, CAGE_MID, 'gunmetal');
  f.box(0.3, 0.05, 0.84, 0, roof + 0.06, CAGE_MID, 'paint');
  const spool: Pt[] = [
    [0.04, -0.1],
    [0.12, -0.1],
    [0.12, -0.08],
    [0.07, -0.08],
    [0.07, 0.08],
    [0.12, 0.08],
    [0.12, 0.1],
    [0.03, 0.1],
  ];
  for (const s of [-1, 1]) {
    const reel = turned(spool, f.seg(18)).rotateZ(Math.PI / 2);
    f.fit(reel, 'steel', {}, move(s * (x - 0.12), roof + 0.02, front + 0.12));
  }

  // Carriage: a stiff back frame with shoes that wrap the rail heads.
  for (const s of [-1, 1]) {
    f.box(0.1, 1.5, 0.07, s * 0.42, 0.62, back + 0.01, 'paint');
    for (const y of [0.02, 1.2]) {
      f.box(0.32, 0.26, 0.1, s * 0.42, y, back - 0.05, 'composite');
      for (const e of [-1, 1]) f.box(0.05, 0.26, 0.15, s * 0.42 + e * 0.135, y, back - 0.12, 'composite');
    }
  }
  f.box(w - 0.1, 0.09, 0.06, 0, 1.33, back + 0.045, 'paint');
  f.box(0.8, 0.5, 0.05, 0, 0.3, back + 0.03, 'paint');
}

/** One side of the basket: handrail, cross-bracing, gussets and a mesh guard towards the hull. */
function cageSide(f: Fitter, s: number) {
  const { back, front } = CAGE;
  const x = s * (CAGE.w / 2 - 0.045);
  const z0 = back + 0.09;
  const z1 = front - 0.09;
  f.box(0.06, 0.06, z1 - z0, x, 1.12, (z0 + z1) / 2, 'paint');
  f.bar(V(x, 0.02, z0), V(x, 1.1, z1), 0.04, 0.05, 'paint');
  f.bar(V(x, 0.02, z1), V(x, 1.1, z0), 0.04, 0.05, 'paint');
  f.tube(V(x - s * 0.07, 1.24, z0 + 0.1), V(x - s * 0.07, 1.24, z1 - 0.1), 0.02, 0.02, 'yellow', 8);
  for (const z of [z0 + 0.14, (z0 + z1) / 2, z1 - 0.14]) f.box(0.05, 0.12, 0.03, x - s * 0.035, 1.19, z, 'yellow');
  const guard = 0.72;
  for (const flip of [-1, 1]) {
    f.fit(new THREE.PlaneGeometry(guard, 1.06).rotateY((flip * Math.PI) / 2), 'mesh', {}, move(x - s * 0.03, 0.55, z0 + guard / 2));
  }
  // Triangular gussets where the posts meet the deck.
  for (const [z, dir] of [
    [z0, 1],
    [z1, -1],
  ]) {
    const tri = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(0.34, 0), new THREE.Vector2(0, 0.34)]);
    const plate = new THREE.ExtrudeGeometry(tri, { depth: 0.02, bevelEnabled: false }).rotateY(-Math.PI / 2);
    if (dir < 0) plate.rotateY(Math.PI);
    f.fit(plate, 'paint', {}, move(x + s * 0.046, 0, z));
  }
}

/** Mesh gate hinged at the front of the deck; laid flat it is the ramp to the surface. Origin on the hinge. */
function gate(f: Fitter) {
  const w = CAGE.w - 0.16;
  const h = GATE_LENGTH;
  const t = 0.05;
  for (const s of [-1, 1]) f.box(0.08, h, t, s * (w / 2 - 0.04), h / 2, 0, 'paint');
  for (const x of [-w / 4, 0, w / 4]) f.box(0.05, h, t * 0.8, x, h / 2, 0, 'paint');
  for (const y of [0.05, h / 2, h - 0.05]) f.box(w, y === h / 2 ? 0.05 : 0.09, t, 0, y, 0, 'paint');
  for (let i = 0; i < 4; i++) {
    for (const y of [h * 0.26, h * 0.74]) {
      for (const flip of [0, Math.PI]) {
        f.fit(new THREE.PlaneGeometry(w / 4 - 0.03, h / 2 - 0.05).rotateY(flip), 'mesh', {}, move((i - 1.5) * (w / 4), y, 0));
      }
    }
  }
  f.box(w, 0.05, 0.012, 0, h - 0.06, -t / 2 - 0.007, 'hazard');
}

const GATE_LENGTH = 1.32;
const GATE_HINGE = V(0, -0.06, CAGE.front + 0.03);
/** Where the ramp cables leave their reels, relative to the basket. */
const GATE_REEL = V(0, CAGE.h - 0.02, CAGE.front + 0.18);
/** Hinge angle that lays the end of the ramp on the pad. */
const GATE_OPEN = Math.PI / 2 + Math.asin((CAGE.floor + GATE_HINGE.y - 0.03) / GATE_LENGTH);

// ---------------------------------------------------------------------------
// Fittings

/** Raceway, umbilical plate, vents, thruster quads, cargo-door outline, grab rails and stencils. */
function fittings(f: Fitter) {
  const back = Math.PI;
  f.fit(bend(slab(new Outline(0.46, 12.6, 0.1, 0, 9.2), 0, 0.13, 3, 2), back), 'gunmetal');
  for (let y = 3.6; y < 15.4; y += HULL.ring) {
    f.fit(bend(new THREE.BoxGeometry(0.6, 0.12, 0.05).translate(0, y, 0.12), back), 'steel', DETAIL);
  }
  f.fit(bend(slab(new Outline(0.3, 10.7, 0.08, 0, 25.6), 0, 0.09, 3, 2), back), 'paint');

  // Ground umbilical plate: two propellant couplings, power and purge connectors.
  const umbilical = back + 0.3;
  f.fit(bend(slab(new Outline(1.35, 1.15, 0.12, 0, 5), 0, 0.07, 3, 4), umbilical), 'gunmetal');
  for (const [x, y, r] of [
    [-0.34, 5.18, 0.2],
    [0.26, 5.18, 0.2],
    [-0.44, 4.68, 0.075],
    [-0.16, 4.68, 0.075],
    [0.12, 4.68, 0.075],
    [0.4, 4.68, 0.075],
  ]) {
    const coupling = turned([[r, 0], [r, 0.1], [r * 0.78, 0.12], [r * 0.78, 0.04], [0.001, 0.03]], f.seg(18)).rotateX(Math.PI / 2);
    f.fit(coupling, 'steel', DETAIL, onHull(umbilical + x / R, y, 0.07));
  }
  f.stencil('umbilical', 0.9, 0.34, umbilical, 4.18);

  // Tank vents.
  for (const [a, y] of [
    [95, 14.2],
    [265, 14.2],
    [100, 28.9],
    [260, 28.9],
  ]) {
    const vent = turned([[0.2, 0], [0.19, 0.05], [0.13, 0.06], [0.12, -0.02], [0.001, -0.02]], f.seg(20)).rotateX(Math.PI / 2);
    f.fit(vent, 'gunmetal', DETAIL, onHull(a * DEG, y, 0));
  }

  // Attitude-control quads, level with the windows.
  const quadY = (HULL.windowsY + HULL.noseY) / 2;
  for (const a of [68, 112, 248, 292]) {
    f.fit(bend(slab(new Outline(0.72, 0.72, 0.12, 0, quadY), 0, 0.07, 3, 2), a * DEG), 'paint', DETAIL);
    for (const [x, y] of [
      [-0.18, 0.18],
      [0.18, 0.18],
      [-0.18, -0.18],
      [0.18, -0.18],
    ]) {
      const nozzle = turned([[0.09, 0], [0.095, 0.035], [0.08, 0.035], [0.03, -0.05], [0.001, -0.05]], f.seg(14)).rotateX(Math.PI / 2);
      f.fit(nozzle, 'soot', DETAIL, onHull(a * DEG + x / R, quadY + y, 0.075));
    }
  }

  // Closed cargo door: only its parting line and a marker lamp show.
  const cargo = new Outline(3.3, 2.7, 0.3, 0, BAY_MID);
  const line = (o: Outline) => ({ pts: o.loop(5, 14), z: 0.008 });
  f.fit(bend(loft([line(cargo.grow(0.022)), line(cargo)]), 100 * DEG), 'rubber', DETAIL);
  f.glow(bend(slab(new Outline(0.06, 0.24, 0.02, -1.78, BAY_MID), 0, 0.03, 2, 1), 100 * DEG), 'lamp');

  // Lamp over the landing spot.
  f.fit(bend(slab(new Outline(0.92, 0.2, 0.05, 0, 7.2), 0, 0.1, 3, 3), 0.33), 'composite', DETAIL);
  f.glow(bend(new Outline(0.8, 0.1, 0.03, 0, 7.2).face(3, 3, 0.106), 0.33), 'lamp');

  // Grab rails either side of the bay and up the steel beside the track.
  const grab = (angle: number, y: number, h: number) => {
    const foot = (dy: number) => [polar(R, y + dy, angle), polar(R + 0.11, y + dy, angle)] as const;
    const [a0, a1] = foot(-h / 2);
    const [b0, b1] = foot(h / 2);
    f.tube(a0, a1, 0.018, 0.018, 'yellow', 6, DETAIL);
    f.tube(b0, b1, 0.018, 0.018, 'yellow', 6, DETAIL);
    f.tube(a1, b1, 0.02, 0.02, 'yellow', 7, DETAIL);
  };
  for (const s of [-1, 1]) {
    for (const y of [35.3, 36.7]) grab(s * 0.44, y, 0.7);
    for (const y of [2.6, 3.9]) grab(s * 0.215, y, 0.8);
  }

  f.stencil('scuff', 4.4, 1.1, 0, BAY.deck - 0.68);
  f.stencil('load', 1.05, 0.35, -0.36, 3.1);
  f.stencil('triangle', 0.4, 0.4, 0.36, 3.1);
  for (const a of [90, -90]) f.stencil('noStep', 0.72, 0.18, a * DEG, HULL.skirtY + 0.42);
  f.stencil('rescue', 0.7, 0.35, 0.56, 35.2);
  for (const a of [30, 90, -30, -90]) f.stencil('thrusters', 2.1, 0.39, a * DEG, HULL.portsY - 0.55);
}

/** Two equipment cases set down by the ramp. */
function cargoOnPad(f: Fitter) {
  const crate = (w: number, h: number, d: number, x: number, z: number, turn: number, finish: Finish) => {
    const at = new THREE.Matrix4().makeRotationY(turn).setPosition(x, 0, z);
    const body = new THREE.BoxGeometry(w, h, d).translate(0, h / 2 + 0.05, 0);
    f.fit(body, finish, {}, at);
    for (const sx of [-1, 1]) {
      f.fit(new THREE.BoxGeometry(0.06, h + 0.03, d + 0.03).translate(sx * w * 0.32, h / 2 + 0.05, 0), 'gunmetal', DETAIL, at);
      f.fit(new THREE.BoxGeometry(0.1, 0.07, d * 0.9).translate(sx * w * 0.36, 0.035, 0), 'rubber', DETAIL, at);
    }
    f.fit(new THREE.BoxGeometry(w + 0.012, 0.02, d + 0.012).translate(0, h * 0.72, 0), 'rubber', DETAIL, at);
    f.fit(new THREE.BoxGeometry(w * 0.3, 0.03, 0.04).translate(0, h * 0.5, d / 2 + 0.03), 'yellow', DETAIL, at);
  };
  crate(1.1, 0.62, 0.7, 2.75, 8.5, -0.35, 'paint');
  crate(0.72, 0.42, 0.5, 2.6, 9.55, 0.5, 'softgoods');
}

// ---------------------------------------------------------------------------
// Crew

/** Places an astronaut. The coloured suit stripes move to the hardware atlas, which saves a draw call. */
function crewMember(f: Fitter, kit: SuitMaterials, at: THREE.Vector3, turn: number) {
  const g = astronaut({ pose: 'stand', lowPower: f.low, kit });
  g.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || o.material !== kit.accent) return;
    toRect(o.geometry, finishRect('red'));
    o.material = f.m.hardware;
  });
  g.position.copy(at);
  g.rotation.y = turn;
  f.b.add(g);
}

// ---------------------------------------------------------------------------
// Elevator motion

const GATE_TIME = 5;
const GROUND_STOP = 26;
const BAY_STOP = 14;
const TRAVEL_TIME = 44;
const CYCLE = GROUND_STOP + BAY_STOP + TRAVEL_TIME * 2;

/** Distance fraction after a gentle start and stop at constant cruise speed. */
function cruise(k: number, ease = 0.1): number {
  const speed = 1 / (1 - ease);
  if (k < ease) return (speed * k * k) / (2 * ease);
  if (k > 1 - ease) return 1 - (speed * (1 - k) * (1 - k)) / (2 * ease);
  return speed * (k - ease / 2);
}

/** Height (0 pad, 1 bay) and ramp opening (0 latched, 1 down) at time `t`. Starts on the ground, ramp down. */
function elevatorState(t: number, out: { height: number; ramp: number }) {
  const s = (t + GATE_TIME) % CYCLE;
  out.ramp = 0;
  if (s < GROUND_STOP) {
    out.height = 0;
    out.ramp = THREE.MathUtils.smoothstep(Math.min(s, GROUND_STOP - s), 0, GATE_TIME);
  } else if (s < GROUND_STOP + TRAVEL_TIME) {
    out.height = cruise((s - GROUND_STOP) / TRAVEL_TIME);
  } else if (s < GROUND_STOP + TRAVEL_TIME + BAY_STOP) {
    out.height = 1;
  } else {
    out.height = 1 - cruise((s - GROUND_STOP - TRAVEL_TIME - BAY_STOP) / TRAVEL_TIME);
  }
}

// ---------------------------------------------------------------------------

/** Starship HLS on its sintered landing pad with the crew bay open and the elevator running. */
export function starship(ctx: ModelContext): BuiltModel {
  const b = new PartBuilder('starship');
  const pad = landingPad(b, 34, 0xffb347);
  const low = ctx.lowPower;
  const materials = starshipMaterials();
  const suit = suitMaterials();

  const ship = b.child('ship');
  ship.root.position.y = PAD_Y;
  // The crew-access side sits 48 degrees from the Sun, on the side the default views look from.
  ship.root.rotation.y = Math.atan2(ctx.sunLocal.x, ctx.sunLocal.z) - 48 * DEG;

  const f = new Fitter(ship, materials, low);
  steelBarrel(f);
  solarBand(f);
  whiteBand(f, 0, TAU, HULL.whiteY, HULL.portsY);
  thrusterRing(f);
  accessBay(f);
  windows(f);
  nose(f);
  engineBay(f);
  for (const a of LEG_ANGLES) leg(f, a);
  boomAndDoor(f);
  elevatorTrack(f);
  fittings(f);
  // Unloaded after the landing.
  const ashore = b.child('ashore');
  ashore.root.position.copy(ship.root.position);
  ashore.root.rotation.copy(ship.root.rotation);
  landingSill(f.on(ashore));
  cargoOnPad(f.on(ashore));
  crewMember(f.on(ashore.child('ship-crew')), suit, V(-0.55, 0, 10.1), 0.25);
  crewMember(f, suit, V(0.95, BAY.deck + 0.02, 3.55), -0.25);

  const lift = ship.child('lift');
  basket(f.on(lift));
  crewMember(f.on(lift.child('ship-crew')), suit, V(0.72, 0, 6.7), -0.35);
  const ramp = lift.child('ramp');
  ramp.root.position.copy(GATE_HINGE);
  gate(f.on(ramp));

  // Unit-length cables that are stretched and swung to follow the basket and the ramp.
  const hoist = ship.child('hoist');
  hoist.root.position.set(0, BOOM_Y - 0.3, CAGE_MID);
  for (const x of [-0.6, -0.44, 0.44, 0.6]) f.on(hoist).tube(V(x, -1, 0), V(x, 0, 0), 0.012, 0.012, 'steel', 5);
  const rampLines = lift.child('ramp-lines');
  rampLines.root.position.copy(GATE_REEL);
  for (const s of [-1, 1]) f.on(rampLines).tube(V(s * 1.38, -1, 0), V(s * 1.38, 0, 0), 0.007, 0.007, 'steel', 4, { cast: false });

  proxyCyl(b, 34, 1, 0);
  proxyCyl(ship, R + 0.5, HULL.tipY + 1.2 - HULL.skirtY, HULL.skirtY);
  proxyCyl(ship, 8.6, 7.5, 0);
  proxyBox(ship, 3.2, 38, 4.4, 0, 19, 6.4);
  proxyCyl(ship, 0.45, 1.9, 0, -0.55, 10.1);
  proxyCyl(ship, 0.45, 0.8, 0, 2.6, 9.55);

  const built = b.build();
  const state = { height: 0, ramp: 0 };
  let elevatorStart = 0;
  return {
    root: built.root,
    detail: built.detail,
    radius: 38,
    lander: {
      body: ship.root,
      nozzles: THRUSTER_ANGLES.map((a) => ({
        at: polar(R - 0.1, (HULL.portsY + HULL.bayY) / 2 - 0.3, a),
        radius: 0.42,
        axis: polar(THRUSTER_CANT, -1, a).normalize(),
      })),
      tint: EXHAUST.methalox,
      size: 2.2,
      unloaded: [ashore.root],
    },
    update(t) {
      pad.update(t);
      // In flight the elevator is stowed at the bay; its first trip down starts from there.
      if (!ashore.root.visible) elevatorStart = t - (GROUND_STOP + TRAVEL_TIME - GATE_TIME);
      elevatorState(t - elevatorStart, state);
      const y = CAGE.floor + state.height * (BAY.deck - CAGE.floor);
      lift.root.position.y = y;
      hoist.root.scale.y = hoist.root.position.y - (y + CAGE.h);

      const swing = state.ramp * GATE_OPEN;
      ramp.root.rotation.x = swing;
      const dy = GATE_HINGE.y + Math.cos(swing) * GATE_LENGTH - GATE_REEL.y;
      const dz = GATE_HINGE.z + Math.sin(swing) * GATE_LENGTH - GATE_REEL.z;
      rampLines.root.scale.y = Math.hypot(dy, dz);
      rampLines.root.rotation.x = -Math.atan2(dz, -dy);
    },
  };
}
