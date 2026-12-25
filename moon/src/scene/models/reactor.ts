import * as THREE from 'three';
import { matrixAt, PartBuilder } from '../build';
import { Beacon, mat } from '../materials';
import { fbm, makeNoise, mulberry32, smoothstep } from '../noise';
import { proxyBox, proxyCyl, TAU, trackRibbon, V } from './common';
import {
  addSoil,
  bagGeometry,
  cableRest,
  groundCable,
  mergeAll,
  offsetPath,
  painted,
  PowerKit,
  samplePath,
  scatterStones,
  signGeometry,
  soilGrid,
  soilHeap,
  stakeGeometry,
  trenchSoil,
  type Surface,
  type XZ,
} from './parts-power';
import { radiatorPanelTextures } from './tex-power';
import type { BuiltModel, ModelContext } from './types';

/**
 * LR-1: a 20 kWe fission power unit after NASA's 40 kWe deployable reference concept (reactor sled
 * 4.6 × 1.6 × 1.6 m on 0.6 m legs, white accordion radiator, separate control element), with Brayton
 * conversion and a crescent of piled regolith on the side facing the base. No final design is public.
 */

/** Angle in the ground plane (atan2(z, x)) measured the short way round from `a` to `b`. */
const angleDiff = (b: number, a: number) => Math.atan2(Math.sin(b - a), Math.cos(b - a));
const polar = (r: number, a: number): XZ => ({ x: Math.cos(a) * r, z: Math.sin(a) * r });

// ---------------------------------------------------------------------------
// Regolith berm

/** Natural slope of dumped regolith, tan(35 deg). */
const REPOSE = 0.7;
/** Radius over which the top of a heap is rounded off, and the depth over which two heaps blend. */
const CROWN = 0.55;
const SLUMP = 0.45;
/** Radius of the crest line around the sled. */
const CREST_R = 7;
/** Angular half-width of the crescent. */
const CREST_HALF = 1.22;

const lumps = makeNoise(4409);

interface Dump extends XZ {
  h: number;
}

/**
 * Berm height above the ground. The berm is what a loader leaves behind: overlapping conical dumps at
 * the angle of repose, a dressed inner face and a few bucket bites along the outside.
 */
function bermProfile(facing: number): Surface {
  const rand = mulberry32(8821);
  const dumps: Dump[] = [];
  const row = (radius: number, height: number, step: number, half: number) => {
    const n = Math.round((2 * half * radius) / step);
    for (let i = 0; i <= n; i++) {
      const u = (i / n) * 2 - 1;
      const p = polar(radius + (rand() - 0.5) * 0.7, facing + u * half + (rand() - 0.5) * 0.06);
      // The crescent tapers toward its horns.
      dumps.push({ ...p, h: height * (0.88 + rand() * 0.2) * (1 - 0.5 * Math.abs(u) ** 3) });
    }
  };
  row(CREST_R, 2.4, 1.35, CREST_HALF);
  row(CREST_R + 1.25, 1.95, 1.7, CREST_HALF * 0.94);
  row(CREST_R - 0.9, 1.9, 1.5, CREST_HALF * 0.96);
  const pile: Surface = (x, z) => {
    let h = 0;
    for (const d of dumps) {
      // Rounded cone: a dumped heap has no point, its top slumps over about half a metre.
      const cone = d.h - (Math.sqrt((x - d.x) ** 2 + (z - d.z) ** 2 + CROWN * CROWN) - CROWN) * REPOSE;
      // Smooth maximum: neighbouring heaps run into each other.
      const k = Math.max(0, SLUMP - Math.abs(h - cone)) / SLUMP;
      h = Math.max(h, cone) + (k * k * SLUMP) / 4;
    }
    // The face toward the sled was dressed back with the blade.
    return Math.min(h, (Math.hypot(x, z) - 4.1) * 0.92);
  };
  // Bucket bites on the outer slope, kept off the stretch where the cables cross.
  const bites = [-0.98, 0.42, 0.72].map((offset) => {
    const p = polar(CREST_R + 1.9 + rand() * 0.5, facing + offset);
    const r = 1.15 + rand() * 0.35;
    return { ...p, r, y: pile(p.x, p.z) + r - 0.34 };
  });

  return (x, z) => {
    let h = pile(x, z);
    if (h < 0.04) return Math.max(0, h);
    for (const b of bites) {
      const d2 = (x - b.x) ** 2 + (z - b.z) ** 2;
      if (d2 >= b.r * b.r) continue;
      const bowl = b.y - Math.sqrt(b.r * b.r - d2);
      const k = Math.max(0, 0.24 - Math.abs(h - bowl)) / 0.24;
      h = Math.min(h, bowl) - k * k * 0.06;
    }
    const rough = fbm(lumps, x * 0.75, z * 0.75, 3) * 0.13 + lumps(x * 2.6, z * 2.6) * 0.045;
    return Math.max(0, h + rough * smoothstep(0.02, 0.5, h));
  };
}

function bermSoil(ground: Surface, berm: Surface, facing: number, low: boolean): THREE.BufferGeometry {
  const rows = low ? 80 : 128;
  const cols = low ? 24 : 36;
  const half = CREST_HALF + 0.55;
  return soilGrid(rows, cols, false, (r, c) => {
    const a = facing + ((r / (rows - 1)) * 2 - 1) * half;
    const p = polar(3.9 + (c / (cols - 1)) * 7.6, a);
    const h = berm(p.x, p.z);
    // A thin, patchy apron of spilled fines hides where the pile ends and the terrain begins.
    const grain = 0.5 + 0.5 * fbm(lumps, p.x * 1.9 + 5, p.z * 1.9, 2);
    const edge = r === 0 || r === rows - 1 || c === 0 || c === cols - 1;
    return {
      ...p,
      y: ground(p.x, p.z) + h + (edge ? 0 : 0.012),
      alpha: edge ? 0 : smoothstep(0.0, 0.05 + 0.16 * grain, h),
      shade: 0.9 + 0.12 * fbm(lumps, p.x * 0.35, p.z * 0.35, 2) + 0.05 * smoothstep(0.4, 2, h),
    };
  });
}

// ---------------------------------------------------------------------------
// Reactor sled. Local +X points at the reactor end, +Z out of the sunlit radiator face.

const SLED_X = 2.3;
const SLED_Z = 0.8;
/** Underside and top of the box truss: 0.6 m legs, 1.6 m of structure. */
const TRUSS_Y0 = 0.6;
const TRUSS_Y1 = 2.2;
/** Height of the reactor and turbine axis. */
const AXIS_Y = 1.34;

function sledStructure(k: PowerKit, footAt: Surface) {
  const bays = [-SLED_X, -1.15, 0, 1.15, SLED_X];
  for (const z of [-SLED_Z, SLED_Z]) {
    for (const y of [TRUSS_Y0, TRUSS_Y1]) k.box('alu', SLED_X * 2 + 0.08, 0.075, 0.075, 0, y, z, { bevel: 0.012 });
    for (const x of bays) k.box('alu', 0.065, TRUSS_Y1 - TRUSS_Y0, 0.065, x, (TRUSS_Y0 + TRUSS_Y1) / 2, z);
    for (let i = 0; i < bays.length - 1; i++) {
      const up = i % 2 === 0;
      k.rod('alu', V(bays[i], up ? TRUSS_Y0 : TRUSS_Y1, z), V(bays[i + 1], up ? TRUSS_Y1 : TRUSS_Y0, z), 0.024);
    }
  }
  for (const x of bays) for (const y of [TRUSS_Y0, TRUSS_Y1]) k.box('alu', 0.065, 0.065, SLED_Z * 2, x, y, 0);
  // Gusset plates where the braces meet the longerons.
  for (const x of bays) {
    for (const z of [-SLED_Z - 0.042, SLED_Z + 0.042]) {
      for (const y of [TRUSS_Y0 + 0.05, TRUSS_Y1 - 0.05]) k.box('lightGrey', 0.24, 0.17, 0.012, x, y, z, { detail: true });
    }
  }
  // Belly pan with turned-up sides, the skid the rover carried it on.
  k.box('lightGrey', SLED_X * 2 + 0.3, 0.03, SLED_Z * 2 - 0.1, 0, TRUSS_Y0 - 0.06, 0);
  for (const s of [-1, 1]) {
    const wall = k.at(0, TRUSS_Y0 + 0.08, s * (SLED_Z + 0.13), 0, s * 0.5);
    wall.box('lightGrey', SLED_X * 2 + 0.3, 0.36, 0.025, 0, 0, 0);
    wall.box('lightGrey', SLED_X * 2 + 0.3, 0.035, 0.05, 0, 0.18, 0);
    for (let i = 0; i < 9; i++) wall.box('lightGrey', 0.03, 0.32, 0.03, -2.2 + i * 0.55, 0, s * 0.025, { detail: true });
  }
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const x = sx * (SLED_X + 0.16);
      const z = sz * (SLED_Z + 0.02);
      k.box('alu', 0.22, 0.11, 0.1, sx * (SLED_X + 0.06), 1.0, z);
      k.box('alu', 0.22, 0.11, 0.1, sx * (SLED_X + 0.06), 1.72, z);
      k.cyl('alu', 0.062, 0.062, 1.1, x, 1.36, z, { seg: 12 });
      k.jack(x, z, 0.82, footAt(x, z), 1.15);
    }
  }
  // Outriggers triple the footprint of the bare legs against tipping: 3.2 m foot to foot.
  for (const s of [-1, 1]) {
    const foot = V(0, footAt(0, s * 1.6) + 0.1, s * 1.6);
    k.rod('alu', V(-0.34, 1.62, s * (SLED_Z + 0.05)), foot, 0.036, { seg: 8 });
    k.rod('alu', V(0.34, 1.62, s * (SLED_Z + 0.05)), foot, 0.036, { seg: 8 });
    k.rod('steel', V(0, TRUSS_Y0 + 0.08, s * (SLED_Z + 0.04)), foot.clone().setY(foot.y + 0.16), 0.022);
    k.jack(0, s * 1.6, foot.y + 0.2, footAt(0, s * 1.6), 1.2);
  }
}

/** Ring of hexagon bolts around the X axis, heads showing on both sides of the flange. */
function boltCircle(count: number, radius: number, size: number): THREE.BufferGeometry {
  const heads: THREE.BufferGeometry[] = [];
  for (let i = 0; i < count; i++) {
    const a = (i / count) * TAU;
    const g = new THREE.CylinderGeometry(size, size, 0.075, 6);
    g.rotateZ(Math.PI / 2);
    g.translate(0, Math.sin(a) * radius, Math.cos(a) * radius);
    heads.push(g);
  }
  return mergeAll(heads);
}

function reactorVessel(k: PowerKit) {
  const across = { rz: -Math.PI / 2 };
  // Profiles are lathed about Y and laid along +X: height becomes x.
  const vessel: [number, number][] = [
    [0, 0],
    [0.6, 0],
    [0.64, 0.03],
    [0.64, 0.12],
    [0.57, 0.14],
    [0.57, 0.86],
    [0.62, 0.88],
    [0.62, 0.95],
    [0.53, 1.0],
    [0.42, 1.09],
    [0.24, 1.15],
    [0, 1.17],
  ];
  k.lathe('steel', vessel, 1.02, AXIS_Y, 0, { ...across, seg: 36 });
  // Insulation blankets strapped around the reflector drum.
  k.lathe('foil', [[0.585, 0], [0.6, 0.02], [0.6, 0.28], [0.585, 0.3]], 1.2, AXIS_Y, 0, { ...across, seg: 32 });
  k.lathe('foil', [[0.585, 0], [0.6, 0.02], [0.6, 0.28], [0.585, 0.3]], 1.54, AXIS_Y, 0, { ...across, seg: 32 });
  for (const x of [1.35, 1.52, 1.69]) k.torus('dark', 0.606, 0.012, x, AXIS_Y, 0, { ry: Math.PI / 2, seg: 32, detail: true });

  // Control-drum drives on the cold end, each with its harness back to a ring conduit.
  const drives = 8;
  for (let i = 0; i < drives; i++) {
    const a = (i / drives) * TAU + 0.2;
    const y = AXIS_Y + Math.sin(a) * 0.4;
    const z = Math.cos(a) * 0.4;
    k.cyl('lightGrey', 0.052, 0.052, 0.2, 2.13, y, z, { ...across, seg: 10 });
    k.cyl('dark', 0.036, 0.044, 0.07, 2.26, y, z, { ...across, seg: 10 });
    const out = V(2.2, AXIS_Y + Math.sin(a) * 0.56, Math.cos(a) * 0.56);
    k.hose('cableDark', [V(2.28, y, z), V(2.33, (y + out.y) / 2, (z + out.z) / 2), out, V(1.99, AXIS_Y + Math.sin(a) * 0.63, Math.cos(a) * 0.63)], 0.011, { detail: true, seg: 4 });
  }
  // Fill port at the centre of the head, inside its own bolted flange.
  k.cyl('steel', 0.13, 0.15, 0.06, 2.2, AXIS_Y, 0, { ...across, seg: 18 });
  k.cyl('dark', 0.055, 0.055, 0.1, 2.26, AXIS_Y, 0, { ...across, seg: 12 });
  k.put(boltCircle(k.low ? 6 : 10, 0.112, 0.012), 'dark', 2.23, AXIS_Y, 0, { detail: true });
  k.put(boltCircle(k.low ? 12 : 24, 0.59, 0.014), 'dark', 1.985, AXIS_Y, 0, { detail: true });
  k.torus('alu', 0.64, 0.018, 1.98, AXIS_Y, 0, { ry: Math.PI / 2, seg: 32, detail: true });

  // Shadow shield: a stepped plug of lithium hydride and tungsten between the core and everything else.
  k.lathe(
    'cream',
    [[0, 0], [0.66, 0], [0.7, 0.03], [0.7, 0.2], [0.735, 0.22], [0.735, 0.27], [0.7, 0.29], [0.68, 0.46], [0.645, 0.5], [0, 0.5]],
    0.48,
    AXIS_Y,
    0,
    { ...across, seg: 40 },
  );
  k.put(boltCircle(k.low ? 12 : 24, 0.717, 0.016), 'dark', 0.725, AXIS_Y, 0, { detail: true });

  // Saddles carry the vessel and shield on the lower longerons.
  for (const x of [0.73, 1.1, 1.95]) {
    k.box('alu', 0.07, 0.24, 1.1, x, TRUSS_Y0 + 0.12, 0);
    for (const s of [-1, 1]) k.rod('alu', V(x, TRUSS_Y0 + 0.06, s * 0.76), V(x, AXIS_Y - 0.12, s * 0.62), 0.028);
  }
}

/** Two counter-rotating turbo-alternators with their recuperator, gas cooler and ducting. */
function braytonUnit(k: PowerKit) {
  const lie = { rz: -Math.PI / 2 };
  k.cyl('foil', 0.44, 0.44, 0.24, 0.3, AXIS_Y, 0, { ...lie, seg: 28 });
  k.torus('steel', 0.44, 0.03, 0.18, AXIS_Y, 0, { ry: Math.PI / 2, seg: 28 });
  for (const s of [-1, 1]) {
    const z = s * 0.4;
    const y = AXIS_Y + 0.14;
    // Turbine scroll (insulated), alternator barrel with cooling ribs, compressor scroll.
    k.torus('foil', 0.13, 0.075, -0.2, y, z, { ry: Math.PI / 2, seg: 20 });
    k.cyl('steel', 0.09, 0.15, 0.16, -0.08, y, z, { ...lie, seg: 16 });
    k.cyl('lightGrey', 0.14, 0.14, 0.44, -0.5, y, z, { ...lie, seg: 18 });
    for (let i = 0; i < 8; i++) k.cyl('lightGrey', 0.168, 0.168, 0.014, -0.69 + i * 0.054, y, z, { ...lie, seg: 18, detail: true });
    k.torus('steel', 0.115, 0.06, -0.8, y, z, { ry: Math.PI / 2, seg: 20 });
    k.cyl('steel', 0.13, 0.05, 0.14, -0.9, y, z, { ...lie, seg: 16 });
    k.box('darkGrey', 0.2, 0.09, 0.14, -0.5, y + 0.18, z, { bevel: 0.012 });
    // Hot gas from the heat exchanger, exhaust to the recuperator, cool return along the floor.
    k.hose('foil', [V(0.22, AXIS_Y - 0.1, s * 0.22), V(0.02, AXIS_Y - 0.16, s * 0.42), V(-0.14, AXIS_Y - 0.06, s * 0.5), V(-0.2, y - 0.1, s * 0.5)], 0.062, { seg: 9 });
    k.hose('foil', [V(-0.24, y + 0.14, z), V(-0.3, y + 0.28, s * 0.32), V(-0.62, y + 0.34, s * 0.18), V(-1.0, AXIS_Y + 0.32, s * 0.16)], 0.055, { seg: 9 });
    k.hose('alu', [V(-0.95, y, z), V(-1.1, y - 0.05, s * 0.44), V(-1.24, AXIS_Y - 0.12, s * 0.34)], 0.045, { seg: 8 });
    // Stand from the floor pan up to the alternator barrel.
    k.box('alu', 0.05, 0.79, 0.34, -0.5, TRUSS_Y0 + 0.345, z, { detail: true });
  }
  // Recuperator core in its insulation blanket, and the gas cooler that hands heat to the radiator loop.
  k.box('foil', 0.72, 0.62, 0.62, -1.42, AXIS_Y + 0.04, 0, { bevel: 0.05 });
  for (const x of [-1.62, -1.24]) k.box('dark', 0.03, 0.645, 0.645, x, AXIS_Y + 0.04, 0, { detail: true });
  k.cyl('alu', 0.15, 0.15, 1.15, -1.2, TRUSS_Y1 - 0.24, 0.46, { ...lie, seg: 18 });
  for (const x of [-1.72, -1.2, -0.68]) k.torus('alu', 0.155, 0.02, x, TRUSS_Y1 - 0.24, 0.46, { ry: Math.PI / 2, seg: 20, detail: true });

  // Coolant pump packages and accumulators at the cold end.
  for (const s of [-1, 1]) {
    k.box('white', 0.4, 0.36, 0.56, -2.02, TRUSS_Y0 + 0.24, s * 0.36, { bevel: 0.03 });
    k.lathe('alu', [[0, -0.2], [0.09, -0.17], [0.13, -0.08], [0.13, 0.08], [0.09, 0.17], [0, 0.2]], -2.02, TRUSS_Y0 + 0.66, s * 0.36, { seg: 16 });
    k.hose('alu', [V(-2.02, TRUSS_Y0 + 0.85, s * 0.36), V(-2.05, 1.8, s * 0.3), V(-1.95, 2.05, s * 0.2), V(-1.72, 2.24, s * 0.12)], 0.028, { seg: 7 });
    k.hose('alu', [V(-1.78, TRUSS_Y1 - 0.24, 0.46), V(-1.98, TRUSS_Y1 - 0.3, 0.44 * s), V(-2.08, 1.5, s * 0.5), V(-2.04, TRUSS_Y0 + 0.44, s * 0.52)], 0.024, { seg: 6, detail: true });
  }
}

/** Accordion radiator, 3 m wide and 11 m tall: eleven white panels between two telescoping booms. */
const PANEL_W = 3;
const PANEL_RISE = 1;
const PANELS = 11;
const PANEL_Y0 = TRUSS_Y1 + 0.3;
const PANEL_TOP = PANEL_Y0 + PANELS * PANEL_RISE;
const BOOM_X = PANEL_W / 2 + 0.17;
/** Residual fold: each hinge line stands this far off the mean plane. */
const FOLD = 0.085;

/** White thermal paint over bonded heat pipes; one material serves both radiators. */
function radiatorPaint(): THREE.Material {
  const maps = radiatorPanelTextures();
  return mat.white({
    map: maps.map,
    normalMap: maps.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    color: 0xdedfda,
    roughness: 0.6,
    metalness: 0,
  });
}

function accordionRadiator(k: PowerKit, paint: THREE.Material) {
  const hinge = (i: number) => (i % 2 === 0 ? -FOLD : FOLD);
  const tilt = Math.atan2(FOLD * 2, PANEL_RISE);
  const slab = Math.hypot(FOLD * 2, PANEL_RISE) - 0.045;
  for (let i = 0; i < PANELS; i++) {
    const y = PANEL_Y0 + (i + 0.5) * PANEL_RISE;
    const rx = hinge(i + 1) > hinge(i) ? tilt : -tilt;
    for (const face of [-1, 1]) {
      const geo = new THREE.PlaneGeometry(PANEL_W, slab);
      if (face < 0) geo.rotateY(Math.PI);
      geo.translate(0, 0, face * 0.016);
      // Mirror alternate panels so the ageing marks never line up in a column.
      const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
      if (i % 3 === 1) for (let v = 0; v < uv.count; v++) uv.setX(v, 1 - uv.getX(v));
      k.mesh(geo, paint, 0, y, 0, { rx });
    }
    k.box('lightGrey', PANEL_W + 0.012, slab + 0.006, 0.03, 0, y, 0, { rx });
  }
  for (let i = 0; i <= PANELS; i++) {
    const y = PANEL_Y0 + i * PANEL_RISE;
    const z = hinge(i);
    k.cyl('alu', 0.021, 0.021, PANEL_W + 0.1, 0, y, z, { rz: Math.PI / 2, seg: 8 });
    for (const s of [-1, 1]) {
      // Hinge line runs in a slider on the boom; a flexible coolant jumper crosses the fold.
      if (i % 2 === 0) k.rod('alu', V(s * (PANEL_W / 2 + 0.03), y, z), V(s * BOOM_X, y, 0), 0.016, { detail: true });
      if (i > 0 && i < PANELS) {
        const x = s * (PANEL_W / 2 - 0.09);
        const bulge = z + Math.sign(z) * 0.1;
        k.hose('cableDark', [V(x, y - 0.13, z * 0.8), V(x, y - 0.05, bulge), V(x, y + 0.05, bulge), V(x, y + 0.13, z * 0.8)], 0.017, { detail: true, seg: 5, steps: 8 });
      }
    }
  }

  // Stowage tray, telescoping booms and the head beam that pulled the stack up.
  k.box('lightGrey', PANEL_W + 0.5, 0.05, 0.46, 0, TRUSS_Y1 + 0.075, 0);
  for (const s of [-1, 1]) {
    k.box('lightGrey', PANEL_W + 0.5, 0.16, 0.03, 0, TRUSS_Y1 + 0.16, s * 0.23);
    k.hose('alu', [V(-1.72, 2.24, s * 0.12), V(-1.66, 2.38, s * 0.14), V(-1.5, 2.46, -FOLD), V(-1.3, PANEL_Y0, -FOLD)], 0.026, { seg: 7 });
    const sections = 5;
    const foot = TRUSS_Y1 + 0.04;
    const rise = (PANEL_TOP + 0.12 - foot) / sections;
    for (let j = 0; j < sections; j++) {
      const r = 0.086 - j * 0.011;
      const y0 = foot + j * rise;
      k.cyl('white', r, r, rise, s * BOOM_X, y0 + rise / 2, 0, { seg: 14 });
      if (j > 0) k.cyl('dark', r + 0.024, r + 0.024, 0.11, s * BOOM_X, y0, 0, { seg: 14 });
    }
    k.box('alu', 0.24, 0.1, SLED_Z * 2, s * BOOM_X, TRUSS_Y1 + 0.09, 0);
    k.cyl('alu', 0.15, 0.17, 0.16, s * BOOM_X, foot + 0.18, 0, { seg: 16 });
    for (const z of [-SLED_Z, SLED_Z]) k.rod('alu', V(s * BOOM_X, TRUSS_Y1 + 0.12, z), V(s * BOOM_X, TRUSS_Y1 + 1.15, 0), 0.026, { seg: 8 });
    k.torus('alu', 0.1, 0.022, s * BOOM_X, TRUSS_Y1 + 1.15, 0, { rx: Math.PI / 2, seg: 16 });
  }
  const beamY = PANEL_TOP + 0.14;
  k.box('alu', BOOM_X * 2 + 0.3, 0.11, 0.13, 0, beamY, 0, { bevel: 0.015 });
  for (const x of [-1.1, 0, 1.1]) k.rod('alu', V(x, beamY, 0), V(x, PANEL_TOP, hinge(PANELS)), 0.018, { detail: true });
}

/** Four guys from the head beam to screw anchors, with the anchors given in the builder's frame. */
function guyWires(k: PowerKit, world: PowerKit, surface: Surface, heaps: THREE.BufferGeometry[]) {
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const top = k.toBuilder(V(sx * (BOOM_X + 0.1), PANEL_TOP + 0.12, 0));
      const foot = k.toBuilder(V(sx * 4.6, 0, sz * 6.4));
      foot.y = surface(foot.x, foot.z) + 0.12;
      world.rod('grey', top, foot, 0.012, { seg: 5, detail: true });
      world.torus('alu', 0.05, 0.014, foot.x, foot.y, foot.z, { seg: 12, detail: true });
      world.cyl('orange', 0.028, 0.028, 0.34, foot.x, foot.y - 0.12, foot.z, { seg: 8 });
      // Turnbuckle a metre up the wire.
      const dir = top.clone().sub(foot).normalize();
      world.rod('alu', foot.clone().addScaledVector(dir, 0.7), foot.clone().addScaledVector(dir, 1.0), 0.02, { detail: true });
      heaps.push(soilHeap(surface, foot.x, foot.z, 0.42, 0.1, sx * 3 + sz));
    }
  }
}

function sledLabels(k: PowerKit) {
  for (const s of [-1, 1]) {
    const ry = s > 0 ? 0 : Math.PI;
    const z = s * 0.262;
    k.label('lr1', 0.42, 0.14, s * 1.05, TRUSS_Y1 + 0.165, z, { ry });
    k.label('hazard', 0.84, 0.14, s * -0.2, TRUSS_Y1 + 0.165, z, { ry });
  }
  // Trefoil board hung on the reactor end of the truss.
  k.box('lightGrey', 0.014, 0.5, 0.5, SLED_X + 0.055, 1.86, 0.5, { detail: true });
  k.label('trefoil', 0.46, 0.46, SLED_X + 0.075, 1.86, 0.5, { ry: Math.PI / 2 });
  k.label('hotSurface', 0.36, 0.23, -2.02, TRUSS_Y0 + 0.28, 0.65);
  k.label('lift', 0.2, 0.1, 1.15, TRUSS_Y1 - 0.02, SLED_Z + 0.055);
}

// ---------------------------------------------------------------------------
// Control element: 2.8 × 1.6 × 1.2 m on its own sled. Local +X points away from the reactor.

function controlElement(k: PowerKit, paint: THREE.Material, footAt: Surface) {
  const L = 1.4;
  const W = 0.8;
  const y0 = 0.55;
  const h = 0.86;
  k.box('lightGrey', L * 2 + 0.1, 0.07, W * 2, 0, y0, 0);
  k.box('white', L * 2 - 0.5, h, W * 2 - 0.3, -0.12, y0 + 0.04 + h / 2, 0, { bevel: 0.04 });
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const x = sx * (L - 0.08);
      const z = sz * (W + 0.07);
      k.box('alu', 0.14, 0.1, 0.16, x, y0 + 0.02, sz * W);
      k.jack(x, z, y0 + 0.02, footAt(x, z), 1);
    }
  }
  // Close-out panels: seams, handrails and the shunt radiators that dump surplus power.
  for (const s of [-1, 1]) {
    const z = s * (W - 0.15);
    k.box('darkGrey', 1.3, 0.52, 0.03, -0.5, y0 + 0.48, z + s * 0.03);
    k.fins('darkGrey', 24, 1.24, 0.05, 0.46, -0.5, y0 + 0.48, z + s * 0.045, { rx: (s * Math.PI) / 2 });
    k.rod('yellow', V(0.62, y0 + 0.2, z + s * 0.09), V(0.62, y0 + 0.74, z + s * 0.09), 0.014, { detail: true });
    for (const y of [0.2, 0.74]) k.rod('yellow', V(0.62, y0 + y, z), V(0.62, y0 + y, z + s * 0.09), 0.012, { detail: true });
    k.label('control', 0.62, 0.155, 0.36, y0 + 0.82, z + s * 0.006, { ry: s > 0 ? 0 : Math.PI });
    k.label('highVoltage', 0.3, 0.195, 0.36, y0 + 0.58, z + s * 0.006, { ry: s > 0 ? 0 : Math.PI });
  }
  k.box('dark', 0.02, 0.5, 0.78, -1.28, y0 + 0.46, 0, { detail: true });
  k.label('connectors', 0.72, 0.46, -1.295, y0 + 0.46, 0, { ry: -Math.PI / 2 });

  // Rectifier boxes on the lid either side of the electronics radiator, 6.2 m tall when deployed.
  const lid = y0 + 0.04 + h;
  for (const x of [-1.02, 0.62]) {
    k.box('white', 0.42, 0.2, 0.9, x, lid + 0.11, 0, { bevel: 0.02 });
    k.fins('white', 12, 0.38, 0.05, 0.84, x, lid + 0.21, 0);
  }
  const panels = 5;
  const rise = 0.94;
  const zAt = (i: number) => (i % 2 === 0 ? -0.07 : 0.07);
  for (let i = 0; i < panels; i++) {
    const y = lid + 0.12 + (i + 0.5) * rise;
    const rx = Math.atan2(zAt(i + 1) - zAt(i), rise);
    for (const face of [-1, 1]) {
      const geo = new THREE.PlaneGeometry(1.1, rise - 0.03);
      if (face < 0) geo.rotateY(Math.PI);
      geo.translate(0, 0, face * 0.013);
      k.mesh(geo, paint, -0.2, y, 0, { rx });
    }
    k.box('lightGrey', 1.108, rise - 0.026, 0.024, -0.2, y, 0, { rx });
  }
  for (let i = 0; i <= panels; i++) k.cyl('alu', 0.016, 0.016, 1.18, -0.2, lid + 0.12 + i * rise, zAt(i), { rz: Math.PI / 2, seg: 6 });
  for (const s of [-1, 1]) {
    const x = -0.2 + s * 0.63;
    k.cyl('white', 0.034, 0.045, panels * rise + 0.2, x, lid + (panels * rise + 0.2) / 2, 0, { seg: 10 });
    for (let i = 2; i < panels; i += 2) k.rod('alu', V(x, lid + 0.12 + i * rise, 0), V(x - s * 0.05, lid + 0.12 + i * rise, zAt(i)), 0.011, { detail: true });
  }
  k.box('alu', 1.36, 0.06, 0.07, -0.2, lid + panels * rise + 0.2, 0);

  // Reel that paid out the line to the base, and a stub mast with the data link.
  k.reel(0.52, 0.9, 1.72, 0.98, 0, 'cable', { fill: 0.5 });
  for (const s of [-1, 1]) {
    k.rod('alu', V(L, y0 + 0.02, s * 0.62), V(1.72, 0.98, s * 0.55), 0.03);
    k.rod('alu', V(L - 0.2, y0 + 0.6, s * 0.6), V(1.72, 0.98, s * 0.55), 0.024);
  }
  k.cyl('alu', 0.02, 0.026, 1.1, 0.95, lid + 0.5, 0.5, { seg: 8 });
  k.lathe('white', [[0.02, 0], [0.1, 0.02], [0.17, 0.07], [0.2, 0.13]], 0.95, lid + 1.05, 0.5, { rx: 0.9, ry: 2.4, seg: 18 });
}

// ---------------------------------------------------------------------------
// Exclusion zone

function exclusionZone(kit: PowerKit, ground: Surface, radius: number, gate: number) {
  const stakes: THREE.Matrix4[] = [];
  const signs: THREE.Matrix4[] = [];
  const n = kit.low ? 18 : 26;
  const rand = mulberry32(5150);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + (rand() - 0.5) * 0.07;
    if (Math.abs(angleDiff(a, gate)) < 0.09) continue;
    const p = polar(radius + (rand() - 0.5) * 1.4, a);
    const y = ground(p.x, p.z);
    if (i % 5 === 2) signs.push(matrixAt(p.x, y, p.z, (rand() - 0.5) * 0.06, Math.PI / 2 - a + (rand() - 0.5) * 0.3, (rand() - 0.5) * 0.05));
    else stakes.push(matrixAt(p.x, y, p.z, (rand() - 0.5) * 0.12, rand() * TAU, (rand() - 0.5) * 0.12));
  }
  kit.repeat(stakeGeometry(), stakes);
  kit.repeat(signGeometry(), signs);
}

// ---------------------------------------------------------------------------
// Site work

/** What the site-work functions share: the kit, the ground, the berm and the direction to the base. */
interface Site {
  kit: PowerKit;
  ground: Surface;
  berm: Surface;
  /** Ground plus berm. */
  surface: Surface;
  toBase: number;
  /** Low earthworks and ground cables, merged once everything is laid. */
  soil: THREE.BufferGeometry[];
  cables: THREE.BufferGeometry[];
}

/** Distance of the control element from the reactor, just outside the marked line. */
const CONTROL_R = 31;
const LINE_R = 0.027;
const FEED_R = 0.045;

/** Point at the resting height of a ground cable. */
const restAt = (surface: Surface, p: XZ, radius: number) => V(p.x, surface(p.x, p.z) + cableRest(radius), p.z);

/** Three lines from the pump end of the sled over the berm to the control element. Returns their centre path. */
function layControlLines(site: Site, sled: PowerKit, control: PowerKit): XZ[] {
  const { kit, surface, ground, berm, toBase } = site;
  const way = [
    sled.toBuilder(V(-SLED_X - 0.5, 0, 0.3)),
    polar(CREST_R - 2.4, toBase + 0.55),
    polar(CREST_R, toBase + 0.2),
    polar(CREST_R + 5, toBase + 0.1),
    polar(17, toBase - 0.075),
    polar(22, toBase + 0.03),
    polar(26, toBase + 0.035),
    polar(CONTROL_R - 2.1, toBase),
  ];
  const link = samplePath(way, kit.low ? 0.6 : 0.36);
  // Fraction of the run at which the lines leave the berm and drop into the trench.
  const toe = 11.6 / CONTROL_R;
  const cover = (s: number) => smoothstep(0.35, 0.6, lumps(s * 6.5, 3.3) * 0.5 + 0.5);
  for (let i = 0; i < 3; i++) {
    const path = offsetPath(link, (i - 1) * 0.11, 0.09, i + 1);
    // Both ends lie loose on the surface, where the risers pick them up.
    const loose = (s: number) => smoothstep(0, 0.05, s) * (1 - smoothstep(0.93, 1, s));
    site.cables.push(groundCable(surface, path, LINE_R, (s) => loose(s) * (0.25 + (s > toe ? 0.9 * cover(s) : 0.35 * cover(s + i))), 5));
    const down = sled.toBuilder(V(-SLED_X - 0.02, 0.95, 0.1 + i * 0.12));
    const mid = sled.toBuilder(V(-SLED_X - 0.26, 0.42, 0.18 + i * 0.1));
    kit.hose('cable', [down, mid, restAt(surface, path[0], LINE_R), restAt(surface, path[1], LINE_R)], LINE_R);
    const riser = [V(-1.74, 0.1, (i - 1) * 0.13), V(-1.5, 0.6, (i - 1) * 0.17), V(-1.3, 0.9, (i - 1) * 0.2)];
    kit.hose('cable', [restAt(surface, path[path.length - 1], LINE_R), ...riser.map((p) => control.toBuilder(p))], LINE_R);
  }
  const inTrench = link.filter((p) => Math.hypot(p.x, p.z) > 10.6 && berm(p.x, p.z) < 0.02);
  site.soil.push(trenchSoil(ground, inTrench, { half: 0.62, ridge: 0.13, backfill: (s) => cover(toe + s * (1 - toe)) }));
  return link;
}

/** The 2.8 kV line from the control element to the habitat, buried except for a few short stretches. */
function layBaseFeed(site: Site, control: PowerKit, base: XZ) {
  const { kit, ground, toBase } = site;
  const distance = Math.hypot(base.x, base.z);
  const from = control.toBuilder(V(2.3, 0, 0));
  // The habitat's own feeder socket stands 17 m out from its centre.
  const k = 1 - 17.05 / distance;
  const to = { x: base.x * k, z: base.z * k };
  const side = { x: -Math.sin(toBase), z: Math.cos(toBase) };
  const way = Array.from({ length: 11 }, (_, i) => {
    const t = i / 10;
    const bow = Math.sin(t * Math.PI) * 13 + Math.sin(t * Math.PI * 3) * 4;
    return { x: from.x + (to.x - from.x) * t + side.x * bow, z: from.z + (to.z - from.z) * t + side.z * bow };
  });
  const run = samplePath(way, kit.low ? 2.6 : 1.6);
  const covered = (s: number) => smoothstep(0.3, 0.52, lumps(s * 11, 9.1) * 0.5 + 0.5 + 0.4 * smoothstep(0.25, 0.6, s));
  site.soil.push(trenchSoil(ground, run, { half: 0.72, ridge: 0.13, backfill: covered }));
  site.cables.push(groundCable(ground, run, FEED_R, (s) => smoothstep(0, 0.02, s) * Math.max(0.2, covered(s) * 1.1), 5));
  const drop = [V(1.78, 0.62, 0.1), V(2.0, 0.2, 0.06)].map((p) => control.toBuilder(p));
  kit.hose('cable', [...drop, restAt(ground, run[0], FEED_R), restAt(ground, run[1], FEED_R)], FEED_R);

  const markers: THREE.Matrix4[] = [];
  const every = Math.round(run.length / 9);
  for (let i = every; i < run.length - 4; i += every) {
    const x = run[i].x + side.x * 1.1;
    const z = run[i].z + side.z * 1.1;
    markers.push(matrixAt(x, ground(x, z), z, 0.04, -toBase, 0.03, 0.8));
  }
  kit.repeat(stakeGeometry(), markers, { detail: true });
}

/** Regolith bags hold the lines down over the crest and the outer slope of the berm. */
function weighDownLines(site: Site, link: XZ[]) {
  const { kit, surface, berm, toBase } = site;
  const rand = mulberry32(77);
  const up = V(0, 1, 0);
  const bags: THREE.Matrix4[] = [];
  const spacing = kit.low ? 0.45 : 0.8;
  let next = CREST_R - 0.5;
  for (const p of link) {
    const r = Math.hypot(p.x, p.z);
    if (r < next || berm(p.x, p.z) < 0.25) continue;
    next = r + spacing * (1 + rand());
    const e = 0.3;
    const slopeX = (surface(p.x + e, p.z) - surface(p.x - e, p.z)) / (2 * e);
    const slopeZ = (surface(p.x, p.z + e) - surface(p.x, p.z - e)) / (2 * e);
    const lean = new THREE.Quaternion().setFromUnitVectors(up, V(-slopeX, 1, -slopeZ).normalize());
    const turn = new THREE.Quaternion().setFromAxisAngle(up, Math.PI / 2 - toBase + (rand() - 0.5) * 0.7);
    bags.push(new THREE.Matrix4().compose(V(p.x, surface(p.x, p.z), p.z), lean.multiply(turn), V(1, 1, 1)));
  }
  kit.repeat(bagGeometry(), bags, { detail: true });
}

/** Out-and-back tracks of the rover that set the sled down, entering through the open side of the berm. */
function deliveryTracks(ctx: ModelContext, heading: number) {
  const path = (s: number) => {
    const t = s * TAU;
    const r = 13.2 - Math.cos(t) * 9.4;
    return polar(r, heading + Math.sin(t) * (0.9 / r) + 0.18 * Math.sin(r * 0.21));
  };
  return trackRibbon(ctx, path, { width: 2.3, samples: ctx.lowPower ? 60 : 120, lift: 0.03, opacity: 0.55 });
}

/** Soil pushed up around the six feet of the sled. */
function bankSledFeet(site: Site, sled: PowerKit) {
  const corner = { x: SLED_X + 0.16, z: SLED_Z + 0.02 };
  const feet = [-1, 1].flatMap((s) => [V(-corner.x, 0, s * corner.z), V(corner.x, 0, s * corner.z), V(0, 0, s * 1.6)]);
  feet.forEach((p, i) => {
    const foot = sled.toBuilder(p);
    site.soil.push(soilHeap(site.ground, foot.x, foot.z, 0.5, 0.055, i * 3, 0.2));
  });
}

export function reactor(ctx: ModelContext): BuiltModel {
  const b = new PartBuilder('reactor');
  const low = ctx.lowPower;
  const kit = new PowerKit(b, low);
  const ground: Surface = (x, z) => ctx.groundLocal(x, z);

  const habitat = ctx.assetPosition('mph');
  const base = habitat ? ctx.worldToLocal(habitat.x, habitat.z) : null;
  const toBase = base ? Math.atan2(base.z, base.x) : Math.PI / 2;
  const sun = Math.atan2(ctx.sunLocal.z, ctx.sunLocal.x);

  // The crescent shields the base side and stays open toward the Sun, where the sled was driven in.
  const facing = toBase + 0.12;
  const berm = bermProfile(facing);
  const surface: Surface = (x, z) => ground(x, z) + berm(x, z);
  const site: Site = { kit, ground, berm, surface, toBase, soil: [], cables: [] };

  // The radiator lies in the sled's long plane: 43 deg off the Sun keeps it inside its 45 deg design limit.
  const sled = kit.at(0, 0, 0, 0.75 - sun);
  sledStructure(sled, (x, z) => {
    const p = sled.toBuilder(V(x, 0, z));
    return ground(p.x, p.z);
  });
  reactorVessel(sled);
  braytonUnit(sled);
  const paint = radiatorPaint();
  accordionRadiator(sled, paint);
  sledLabels(sled);
  bankSledFeet(site, sled);
  guyWires(sled, kit, surface, site.soil);
  const beacon = new Beacon(0xffb03a, 2.6, 0, 0.45);
  beacon.object.position.set(0, PANEL_TOP + 0.36, 0);
  b.attach(beacon.object);
  kit.cyl('dark', 0.05, 0.06, 0.14, 0, PANEL_TOP + 0.25, 0, { seg: 10, detail: true });

  const cp = polar(CONTROL_R, toBase);
  const controlY = ground(cp.x, cp.z);
  const control = kit.standing(cp.x, controlY, cp.z, -toBase);
  controlElement(control, paint, (x, z) => {
    const p = control.toBuilder(V(x, 0, z));
    return ground(p.x, p.z) - controlY;
  });

  weighDownLines(site, layControlLines(site, sled, control));
  if (base) layBaseFeed(site, control, base);
  kit.mesh(painted(mergeAll(site.cables), 'cable'), kit.mats.paint, 0, 0, 0, { detail: true });

  exclusionZone(kit, ground, 24.5, toBase);
  scatterStones(b, surface, low ? 45 : 90, 311, { min: 0.07, max: 0.55 }, (rand) => {
    // Blocks roll to the foot of the pile; a few stay on the slope.
    const a = facing + (rand() * 2 - 1) * (CREST_HALF + 0.25);
    return polar(rand() < 0.62 ? 9.6 + rand() ** 1.6 * 3.4 : 4.6 + rand() * 5, a);
  });
  b.attach(deliveryTracks(ctx, facing + Math.PI - 0.25));
  addSoil(b, [bermSoil(ground, berm, facing, low)], true);
  addSoil(b, site.soil, false);

  proxyCyl(b, 3.4, PANEL_TOP + 0.4);
  const crest = polar(CREST_R, facing);
  proxyBox(b, 7, 2.4, 13, crest.x, 1.2, crest.z).rotation.y = -facing;
  proxyBox(b, 3.6, 6, 2, cp.x, controlY + 3, cp.z).rotation.y = -toBase;

  const built = b.build();
  return {
    root: built.root,
    detail: built.detail,
    radius: 13,
    update(t) {
      beacon.update(t);
    },
  };
}
