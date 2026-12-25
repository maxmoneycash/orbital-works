import * as THREE from 'three';
import { matrixAt, PartBuilder } from '../build';
import { Beacon, mat } from '../materials';
import { hash3, makeNoise, smoothstep } from '../noise';
import { proxyBox, proxyCyl, TAU, trackRibbon, V } from './common';
import {
  addSoil,
  cableRest,
  groundCable,
  mergeAll,
  offsetPath,
  painted,
  PowerKit,
  samplePath,
  scatterStones,
  signGeometry,
  soilHeap,
  stakeGeometry,
  trenchSoil,
  type Surface,
  type XZ,
} from './parts-power';
import { BLANKET_TILE, solarCellBack, solarCellFront, type Label, type Swatch } from './tex-power';
import type { BuiltModel, ModelContext } from './types';

/**
 * Vertical solar farm and radioisotope station. The towers follow NASA's Vertical Solar Array
 * Technology designs: a 10 kW class unit (36 m² of blanket, 10 m of ground clearance, about 16 m tall)
 * and an XL class with 19 m blankets on a 30 m mast. They stand in a line square to the Sun, because at
 * 4.5 degrees one tower shades everything for 13 times its height behind it.
 */

interface TowerSpec {
  /** Position along the line of towers and toward the Sun, in metres. */
  along: number;
  sunward: number;
  /** Height of the lowest edge of the blankets. */
  clearance: number;
  /** Length of each hanging blanket. */
  drop: number;
  sections: number;
  mastR: number;
  legReach: number;
  guyed: boolean;
  label: Label;
}

const TOWERS: TowerSpec[] = [
  { along: -21, sunward: -1.5, clearance: 10, drop: 6, sections: 7, mastR: 0.19, legReach: 2.7, guyed: false, label: 'tower1' },
  { along: -10.5, sunward: 1.5, clearance: 10.6, drop: 19.2, sections: 10, mastR: 0.27, legReach: 3.9, guyed: true, label: 'tower2' },
  { along: 0.5, sunward: -2.2, clearance: 10.6, drop: 19.2, sections: 10, mastR: 0.27, legReach: 3.9, guyed: true, label: 'tower3' },
  { along: 11, sunward: 1, clearance: 10.6, drop: 19.2, sections: 10, mastR: 0.27, legReach: 3.9, guyed: true, label: 'tower4' },
  { along: 20.5, sunward: -2.5, clearance: 10, drop: 6, sections: 7, mastR: 0.19, legReach: 2.7, guyed: false, label: 'tower5' },
];

/** Every blanket is 1.5 m wide; two hang either side of the mast. */
const BLANKET_W = 1.5;
const BLANKET_GAP = 0.09;
/** Clear distance between the mast axis and the first blanket. */
const MAST_GAP = 0.46;
const FOLD_H = 0.96;
const HUB_Y = 1.2;

interface BlanketMaterials {
  front: THREE.Material;
  back: THREE.Material;
}

const settle = makeNoise(5021);

// ---------------------------------------------------------------------------
// Towers

/** One Z-fold blanket hanging from y = 0 down to -drop, cells facing +Z, centred on x. */
function blanket(k: PowerKit, m: BlanketMaterials, x: number, y: number, drop: number, id: number) {
  const folds = Math.round(drop / FOLD_H);
  const h = drop / folds;
  // The folds never pull out completely flat, so neighbouring panels catch the light differently.
  const zAt = (i: number) => (i % 2 === 0 ? -1 : 1) * (0.016 + 0.012 * hash3(i, id, 3));
  const hinges: THREE.BufferGeometry[] = [];
  for (let i = 0; i < folds; i++) {
    const z0 = zAt(i);
    const z1 = zAt(i + 1);
    const rx = Math.atan2(z0 - z1, h);
    for (const face of [1, -1]) {
      const geo = new THREE.PlaneGeometry(BLANKET_W, h - 0.004);
      if (face < 0) geo.rotateY(Math.PI);
      geo.translate(0, 0, face * 0.003);
      const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
      const du = Math.floor(hash3(i, id, 1) * 5) / 5;
      const dv = Math.floor(hash3(i, id, 2) * 10) / 10;
      for (let v = 0; v < uv.count; v++) {
        uv.setXY(v, (uv.getX(v) * BLANKET_W) / BLANKET_TILE + du, (uv.getY(v) * h) / BLANKET_TILE + dv);
      }
      // Shadows are drawn from faces turned away from the light, so only the backing needs to cast.
      k.mesh(geo, face > 0 ? m.front : m.back, x, y - (i + 0.5) * h, (z0 + z1) / 2, { rx, cast: face < 0 });
    }
    const batten = new THREE.BoxGeometry(BLANKET_W + 0.03, 0.026, 0.014);
    batten.translate(x, y - i * h, z0);
    hinges.push(batten);
  }
  k.put(mergeAll(hinges), 'hinge');
  for (const s of [-1, 1]) {
    const edge = x + s * (BLANKET_W / 2 + 0.022);
    k.rod('alu', V(edge, y, 0), V(edge, y - drop, 0), 0.006, { seg: 4, detail: true });
  }
}

/** Array head: spreader trusses, blanket canisters, blankets, tension bars and stays. Faces +Z. */
function arrayHead(k: PowerKit, m: BlanketMaterials, spec: TowerSpec, id: number) {
  const top = spec.clearance + spec.drop + 0.24;
  const tip = top + 1.9;
  const armEnd = MAST_GAP + BLANKET_W * 2 + BLANKET_GAP + 0.06;
  for (const s of [-1, 1]) {
    // Triangular spreader truss.
    const chords = [V(0, 0.3, 0.17), V(0, 0.3, -0.17), V(0, 0.04, 0)];
    for (const c of chords) k.rod('alu', V(s * 0.1, top + c.y, c.z), V(s * armEnd, top + 0.04 + (c.y - 0.04) * 0.45, c.z * 0.5), 0.02);
    const bays = k.low ? 4 : 7;
    for (let i = 0; i < bays; i++) {
      const node = (j: number, c: THREE.Vector3) => {
        const t = j / bays;
        return V(s * (0.1 + (armEnd - 0.1) * t), top + 0.04 + (c.y - 0.04) * (1 - 0.55 * t), c.z * (1 - 0.5 * t));
      };
      k.rod('alu', node(i, chords[2]), node(i + 1, chords[0]), 0.009, { seg: 4, detail: true });
      k.rod('alu', node(i, chords[2]), node(i + 1, chords[1]), 0.009, { seg: 4, detail: true });
      k.rod('alu', node(i + 1, chords[0]), node(i + 1, chords[1]), 0.009, { seg: 4, detail: true });
    }
    for (let j = 0; j < 2; j++) {
      const x = s * (MAST_GAP + BLANKET_W / 2 + j * (BLANKET_W + BLANKET_GAP));
      k.box('white', BLANKET_W + 0.02, 0.15, 0.2, x, top - 0.08, 0);
      k.cyl('dark', 0.05, 0.05, 0.12, x + s * 0.62, top - 0.08, -0.15, { rx: Math.PI / 2, seg: 10, detail: true });
      for (const e of [-0.5, 0.5]) k.box('alu', 0.05, 0.12, 0.06, x + e, top + 0.03, 0, { detail: true });
      blanket(k, m, x, top - 0.16, spec.drop, id * 4 + (s > 0 ? 2 : 0) + j);
      k.box('white', BLANKET_W + 0.02, 0.1, 0.16, x, top - 0.16 - spec.drop - 0.05, 0);
    }
    // Bottom tension bar, held to a collar on the mast.
    const low = top - spec.drop - 0.34;
    k.rod('alu', V(s * 0.12, low, 0), V(s * (armEnd - 0.04), low, 0), 0.022);
    k.rod('grey', V(s * (armEnd - 0.1), low, 0), V(s * 0.16, low - 2.1, 0), 0.01, { seg: 5, detail: true });
    // Stays from the mast tip carry the arm.
    k.rod('grey', V(0, tip, 0), V(s * armEnd, top + 0.17, 0), 0.012, { seg: 5 });
    k.rod('grey', V(0, tip, 0), V(s * (armEnd * 0.52), top + 0.24, 0), 0.01, { seg: 5, detail: true });
    // Harness from the canisters into the mast.
    k.hose('cableDark', [V(s * 1.9, top - 0.05, -0.16), V(s * 1.0, top - 0.16, -0.24), V(s * 0.4, top - 0.12, -0.24), V(s * 0.05, top - 0.7, -(spec.mastR * 0.42 + 0.02))], 0.014, { detail: true, seg: 5 });
  }
  k.box('alu', 0.34, 0.36, 0.42, 0, top + 0.14, 0, { bevel: 0.03 });
  k.cyl('alu', 0.03, 0.05, tip - top, 0, (tip + top) / 2 + 0.1, 0, { seg: 8 });
  // Whip antenna and sun sensor beside the tip light.
  k.box('white', 0.1, 0.08, 0.12, 0.0, tip + 0.12, 0, { detail: true });
  k.rod('dark', V(0.06, top + 0.3, -0.1), V(0.1, tip + 0.6, -0.12), 0.006, { seg: 4, detail: true });
}

/** Telescoping mast: nested tubes with a clamp ring at each joint and the head's harness clipped along it. */
function telescopingMast(k: PowerKit, spec: TowerSpec) {
  const top = spec.clearance + spec.drop + 0.3;
  const y0 = HUB_Y + 0.5;
  const rise = (top - y0) / spec.sections;
  const radius = (i: number) => spec.mastR * (1 - (0.58 * i) / (spec.sections - 1));
  const clips: THREE.Vector3[] = [];
  for (let i = 0; i < spec.sections; i++) {
    const r = radius(i);
    const y = y0 + i * rise;
    k.cyl('white', r, r, rise, 0, y + rise / 2, 0, { seg: 18 });
    if (i > 0) {
      k.cyl('dark', radius(i - 1) + 0.02, radius(i - 1) + 0.02, 0.13, 0, y, 0, { seg: 18 });
      k.cyl('alu', r + 0.03, r + 0.012, 0.05, 0, y + 0.09, 0, { seg: 18, detail: true });
      k.box('dark', 0.07, 0.09, 0.06, 0, y, -(radius(i - 1) + 0.045), { detail: true });
    }
    clips.push(V(0.02 * Math.sin(i * 2.1), y + 0.05, -(radius(Math.max(0, i - 1)) + 0.075)));
    clips.push(V(0.05 * Math.sin(i * 3.7), y + rise / 2, -(r + 0.07)));
  }
  clips.push(V(0, top - 0.2, -(radius(spec.sections - 1) + 0.09)));
  k.hose('cableDark', clips, 0.015, { detail: true, seg: 4, steps: clips.length * 2 });
}

/** Tripod base with rotary gimbal, plumbing actuators, batteries and levelling jacks. */
function towerBase(k: PowerKit, spec: TowerSpec, footAt: Surface, legAngle: number) {
  const big = spec.guyed;
  const r = big ? 0.95 : 0.72;
  // Triangular platform with clipped corners.
  const deck = new THREE.CylinderGeometry(r, r, 0.12, 6);
  k.put(deck, 'alu', 0, HUB_Y - 0.06, 0, { ry: legAngle });
  k.cyl('lightGrey', r * 0.99, r * 0.99, 0.04, 0, HUB_Y + 0.02, 0, { seg: 6, ry: legAngle });
  // Rotary gimbal: ring gear, bearing spool, slip-ring can and the drive motor.
  k.cyl('dark', spec.mastR + 0.2, spec.mastR + 0.24, 0.12, 0, HUB_Y + 0.12, 0, { seg: 28 });
  k.cyl('alu', spec.mastR + 0.1, spec.mastR + 0.1, 0.2, 0, HUB_Y + 0.28, 0, { seg: 24 });
  k.cyl('alu', spec.mastR + 0.16, spec.mastR + 0.16, 0.05, 0, HUB_Y + 0.4, 0, { seg: 24 });
  k.cyl('alu', spec.mastR + 0.04, spec.mastR + 0.04, 0.2, 0, HUB_Y + 0.5, 0, { seg: 24 });
  k.cyl('dark', 0.06, 0.06, 0.26, spec.mastR + 0.3, HUB_Y + 0.24, 0.12, { seg: 12 });
  k.cyl('dark', 0.2, 0.2, 0.48, 0, HUB_Y - 0.36, 0, { seg: 16 });

  // Batteries and power electronics hang under the deck, wrapped in blanket, with a white radiator plate.
  for (let i = 0; i < 3; i++) {
    const a = legAngle + Math.PI / 3 + (i / 3) * TAU;
    const side = k.at(Math.cos(a) * r * 0.72, HUB_Y, Math.sin(a) * r * 0.72, -a);
    side.box(i === 0 ? 'white' : 'foil', 0.36, 0.42, r * 0.95, 0.02, -0.325, 0, { bevel: 0.035 });
    side.box('white', 0.03, 0.34, r * 0.86, 0.23, -0.33, 0);
    side.fins('white', 10, r * 0.8, 0.045, 0.3, 0.24, -0.33, 0, { rx: Math.PI / 2, ry: Math.PI / 2 });
    if (i === 0) {
      side.label(spec.label, 0.42, 0.2, 0.255, -0.05, 0, { ry: Math.PI / 2 });
      side.box('white', 0.02, 0.22, 0.46, 0.24, -0.05, 0, { detail: true });
    }
  }

  // Truss legs folded down from the deck corners.
  for (let i = 0; i < 3; i++) {
    const a = legAngle + (i / 3) * TAU;
    const leg = k.at(0, 0, 0, -a);
    const R = spec.legReach;
    const ground = footAt(Math.cos(a) * R, Math.sin(a) * R);
    const node = V(R - 0.08, 0.56, 0);
    const up = [V(r - 0.06, HUB_Y - 0.03, 0.24), V(r - 0.06, HUB_Y - 0.03, -0.24)];
    // The lower chord runs in between the batteries to the slip-ring can.
    const lowRoot = V(0.16, HUB_Y - 0.5, 0);
    const tube = big ? 0.042 : 0.034;
    for (const u of up) k.at(0, 0, 0, -a).rod('white', u, node, tube, { seg: 9 });
    leg.rod('white', lowRoot, V(R - 0.12, 0.47, 0), tube * 0.9, { seg: 9 });
    const bays = big ? 4 : 3;
    for (let j = 1; j <= bays; j++) {
      const t = j / (bays + 1);
      const p0 = up[0].clone().lerp(node, t);
      const p1 = up[1].clone().lerp(node, t);
      const q = lowRoot.clone().lerp(V(R - 0.12, 0.47, 0), t);
      leg.rod('alu', p0, p1, 0.012, { seg: 5, detail: true });
      leg.rod('alu', p0, q, 0.012, { seg: 5, detail: true });
      leg.rod('alu', p1, q, 0.012, { seg: 5, detail: true });
    }
    for (const u of up) leg.cyl('dark', 0.05, 0.05, 0.1, u.x, u.y, u.z, { rx: Math.PI / 2, seg: 10, detail: true });
    leg.box('alu', 0.2, 0.2, 0.16, R - 0.04, 0.52, 0, { bevel: 0.02 });
    leg.jack(R + 0.06, 0, 0.62, ground, big ? 1.7 : 1.4);
  }
}

function solarTower(world: PowerKit, m: BlanketMaterials, spec: TowerSpec, at: XZ, id: number, facing: number, ground: Surface, soil: THREE.BufferGeometry[]) {
  const y0 = ground(at.x, at.z);
  const frame = world.standing(at.x, y0, at.z);
  const legAngle = 0.4 + id * 0.9;
  const footAt: Surface = (x, z) => ground(at.x + x, at.z + z) - y0;
  towerBase(frame, spec, footAt, legAngle);
  const head = world.standing(at.x, y0, at.z, facing);
  telescopingMast(head, spec);
  arrayHead(head, m, spec, id);

  for (let i = 0; i < 3; i++) {
    const a = legAngle + (i / 3) * TAU;
    soil.push(soilHeap(ground, at.x + Math.cos(a) * (spec.legReach + 0.06), at.z + Math.sin(a) * (spec.legReach + 0.06), spec.guyed ? 0.68 : 0.58, 0.08, id * 3 + i, spec.guyed ? 0.33 : 0.27));
    if (!spec.guyed) continue;
    // Guys leave the mast below the blankets and land between the legs on screw anchors.
    const g = a + Math.PI / 3;
    const foot = V(at.x + Math.cos(g) * 6.4, 0, at.z + Math.sin(g) * 6.4);
    foot.y = ground(foot.x, foot.z) + 0.12;
    const top = V(at.x + Math.cos(g) * 0.24, y0 + spec.clearance - 1.4, at.z + Math.sin(g) * 0.24);
    const dir = top.clone().sub(foot).normalize();
    world.rod('grey', top, foot, 0.012, { seg: 5, detail: true });
    world.rod('alu', foot.clone().addScaledVector(dir, 0.6), foot.clone().addScaledVector(dir, 0.9), 0.02, { detail: true });
    world.cyl('orange', 0.028, 0.028, 0.34, foot.x, foot.y - 0.12, foot.z, { seg: 8 });
    soil.push(soilHeap(ground, foot.x, foot.z, 0.4, 0.09, id * 7 + i));
  }
}

// ---------------------------------------------------------------------------
// Radioisotope units

/** MMRTG class generator, 0.64 m across the fin tips and 0.66 m tall, standing on its four-bolt adapter. */
function generatorGeometry(low: boolean): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, color: Swatch, x = 0, y = 0, z = 0) => {
    g.translate(x, y, z);
    parts.push(painted(g, color));
  };
  const seg = low ? 9 : 14;
  const profile: [number, number][] = [[0.0, 0.0], [0.15, 0.0], [0.158, 0.015], [0.158, 0.04], [0.132, 0.045], [0.132, 0.615], [0.158, 0.62], [0.158, 0.645], [0.145, 0.66], [0.06, 0.672], [0, 0.672]];
  add(new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), seg), 'lightGrey');
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU;
    // Fins taper slightly toward the tip and stop short of the end covers.
    const fin = new THREE.BoxGeometry(0.192, 0.54, 0.007, 1, 1, 1);
    const pos = fin.getAttribute('position') as THREE.BufferAttribute;
    for (let v = 0; v < pos.count; v++) if (pos.getX(v) > 0) pos.setY(v, pos.getY(v) * 0.88);
    fin.translate(0.224, 0.33, 0);
    fin.rotateY(-a);
    add(fin, 'white');
    if (low) continue;
    for (const s of [-1, 1]) {
      const tube = new THREE.CylinderGeometry(0.0065, 0.0065, 0.52, 5, 1, true);
      tube.translate(0.146, 0.33, s * 0.014);
      tube.rotateY(-a);
      add(tube, 'grey');
    }
  }
  for (const y of [0.075, 0.585]) {
    const ring = new THREE.TorusGeometry(0.147, 0.008, 4, seg);
    ring.rotateX(Math.PI / 2);
    add(ring, 'grey', 0, y, 0);
  }
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + Math.PI / 4;
    add(new THREE.CylinderGeometry(0.014, 0.02, 0.14, 6), 'darkGrey', Math.cos(a) * 0.125, -0.07, Math.sin(a) * 0.125);
  }
  add(new THREE.CylinderGeometry(0.03, 0.03, 0.05, 10), 'black', 0.07, 0.69, 0.02);
  add(new THREE.CylinderGeometry(0.018, 0.018, 0.045, 8), 'red', -0.05, 0.69, 0.05);
  return mergeAll(parts);
}

/** Pallet with three generators, a shunt / conditioning box and its own jacks. Long axis along X. */
function generatorPallet(k: PowerKit, footAt: Surface, units: THREE.Matrix4[], index: number) {
  const L = 1.35;
  const W = 0.5;
  const y = 0.44;
  for (const s of [-1, 1]) {
    k.box('alu', L * 2, 0.09, 0.06, 0, y, s * W, { bevel: 0.01 });
    k.box('alu', 0.06, 0.07, W * 2, s * (L - 0.03), y, 0);
    k.box('alu', 0.05, 0.07, W * 2, s * 0.42, y, 0);
  }
  k.box('lightGrey', L * 2 - 0.08, 0.025, W * 2 - 0.05, 0, y + 0.045, 0);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.jack(sx * (L - 0.16), sz * (W + 0.08), y + 0.05, footAt(sx * (L - 0.16), sz * (W + 0.08)), 0.95);
  for (let i = 0; i < 3; i++) {
    const x = -0.98 + i * 0.72;
    k.box('dark', 0.34, 0.02, 0.34, x, y + 0.066, 0, { detail: true });
    units.push(k.frame.clone().multiply(matrixAt(x, y + 0.216, 0, 0, i * 0.4 + index, 0)));
    k.hose('cableDark', [V(x + 0.07, y + 0.92, 0.02), V(x + 0.16, y + 1.0, 0.06), V(x + 0.36, y + 0.9, 0.12), V(x + 0.36, y + 0.4, 0.16), V(x + 0.36, y + 0.08, 0.18), V(Math.min(x + 0.8, 0.86), y + 0.08, 0.2)], 0.011, { detail: true, seg: 5 });
  }
  k.box('white', 0.34, 0.4, 0.66, 1.08, y + 0.26, 0, { bevel: 0.025 });
  k.fins('white', 12, 0.6, 0.05, 0.3, 1.08, y + 0.46, 0, { ry: Math.PI / 2 });
  k.label('rps', 0.44, 0.22, 1.256, y + 0.28, 0, { ry: Math.PI / 2 });
  for (const s of [-1, 1]) {
    k.box('white', 0.62, 0.2, 0.012, -0.62, y - 0.13, s * (W + 0.02), { detail: true });
    k.label('hotSurface', 0.24, 0.156, -0.78, y - 0.13, s * (W + 0.03), { ry: s > 0 ? 0 : Math.PI });
    k.label('trefoil', 0.16, 0.16, -0.5, y - 0.13, s * (W + 0.03), { ry: s > 0 ? 0 : Math.PI });
  }
}

// ---------------------------------------------------------------------------
// Power distribution yard

/** Distribution cabinet, battery modules and a spare cable reel. Local +Z faces the towers' cables. */
function distributionYard(k: PowerKit, footAt: Surface) {
  const y = 0.42;
  k.box('alu', 2.6, 0.08, 1.2, 0, y, 0);
  k.box('white', 2.4, 1.02, 0.92, 0, y + 0.56, 0, { bevel: 0.045 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.jack(sx * 1.22, sz * 0.66, y + 0.02, footAt(sx * 1.22, sz * 0.66), 1.05);
  for (const x of [-0.8, 0, 0.8]) k.box('grey', 0.012, 0.9, 0.016, x + 0.4, y + 0.55, 0.462, { detail: true });
  k.box('darkGrey', 0.98, 0.62, 0.03, -0.62, y + 0.5, 0.47);
  k.label('connectors', 0.94, 0.58, -0.62, y + 0.5, 0.488);
  k.label('highVoltage', 0.4, 0.26, 0.3, y + 0.78, 0.47);
  k.label('pdu', 0.9, 0.225, 0.72, y + 0.34, 0.47);
  k.label('ground', 0.18, 0.09, 1.02, y + 0.12, 0.47);
  // Tilted radiator lid on standoffs, fins toward the sky.
  k.box('white', 2.3, 0.035, 1.02, 0, y + 1.2, -0.02, { rx: -0.1 });
  k.fins('white', 30, 2.2, 0.07, 0.94, 0, y + 1.215, -0.02, { rx: -0.1 });
  for (const x of [-1, 1]) for (const z of [-0.36, 0.36]) k.rod('alu', V(x, y + 1.05, z), V(x, y + 1.2, z), 0.018, { detail: true });
  // Handrails, status lamp mast.
  for (const x of [-1.24, 1.24]) k.hose('yellow', [V(x, y + 0.3, 0.34), V(x + Math.sign(x) * 0.1, y + 0.34, 0.34), V(x + Math.sign(x) * 0.1, y + 0.84, 0.34), V(x, y + 0.88, 0.34)], 0.013, { detail: true });

  for (let i = 0; i < 3; i++) {
    const p = k.at(2.3 + i * 1.02, 0, -0.1 + 0.08 * Math.sin(i * 2), 0.04 * (i - 1));
    p.box('foil', 0.82, 0.66, 0.9, 0, 0.6, 0, { bevel: 0.05 });
    p.box('white', 0.7, 0.04, 0.78, 0, 0.955, 0);
    p.box('alu', 0.9, 0.07, 1.0, 0, 0.25, 0);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.box('alu', 0.07, 0.28, 0.07, sx * 0.38, 0.11, sz * 0.42);
    p.box('dark', 0.26, 0.2, 0.04, 0, 0.6, 0.46, { detail: true });
    p.hose('cableDark', [V(-0.1, 0.56, 0.47), V(-0.2, 0.3, 0.66), V(-0.5, 0.06, 0.7), V(-0.92, 0.3, 0.68), V(-1.02, 0.52, 0.5)], 0.02, { seg: 6 });
  }

  // Spare reel on an A-frame.
  const reel = k.at(-2.7, 0, 0.35, 0.5);
  reel.reel(0.62, 0.66, 0, 0.8, 0, 'cable', { fill: 0.78 });
  for (const s of [-1, 1]) {
    for (const x of [-0.5, 0.5]) reel.rod('alu', V(x, 0.0, s * 0.5), V(0, 0.8, s * 0.42), 0.026);
    reel.rod('alu', V(-0.6, 0.02, s * 0.5), V(0.6, 0.02, s * 0.5), 0.03);
  }
  for (const x of [-0.56, 0.56]) reel.rod('alu', V(x, 0.03, -0.5), V(x, 0.03, 0.5), 0.024);
}

// ---------------------------------------------------------------------------
// Site layout

/** Shared state of the site-layout functions. `at` maps (along the towers, toward the Sun) to local XZ. */
interface Station {
  b: PartBuilder;
  kit: PowerKit;
  ground: Surface;
  sun: XZ;
  /** Heading that turns +Z toward the Sun. */
  facing: number;
  at: (along: number, sunward: number) => XZ;
  /** Frame of the distribution yard, where every cable ends; its +Z faces the towers. */
  yard: PowerKit;
  /** Low earthworks and ground cables, merged once everything is laid. */
  soil: THREE.BufferGeometry[];
  cables: THREE.BufferGeometry[];
}

const YARD = { along: -6, sunward: 8.5 };
const TOWER_LINE_R = 0.026;
const RPS_LINE_R = 0.02;
const FEED_R = 0.045;

/** Position along the towers, position toward the Sun, and turn of each generator pallet. */
const PALLETS: [number, number, number][] = [
  [-12, 13.6, 0.3],
  [-16.4, 11.2, -0.15],
  [-20, 7.6, 0.2],
];

/** Height of the ground under a point of a level frame, relative to the frame's origin. */
const footing = (frame: PowerKit, ground: Surface): Surface => {
  const origin = frame.toBuilder(V(0, 0, 0));
  return (x, z) => {
    const p = frame.toBuilder(V(x, 0, z));
    return ground(p.x, p.z) - origin.y;
  };
};

const restAt = (ground: Surface, p: XZ, radius: number) => V(p.x, ground(p.x, p.z) + cableRest(radius), p.z);

/** Lays a cable from a piece of equipment to connector `i` of the distribution cabinet and returns its path. */
function layFeed(st: Station, i: number, way: XZ[], radius: number, trenched: boolean): XZ[] {
  const { kit, ground, yard } = st;
  const u = -0.62 + (i / 7 - 0.5) * 0.7;
  const step = trenched ? 0.42 : 0.24;
  const path = offsetPath(samplePath([...way, yard.toBuilder(V(u, 0, 1))], kit.low ? 0.6 : step), 0, 0.2, i + 2);
  const cover = (s: number) =>
    smoothstep(0.42, 0.62, settle(s * 5 + i * 3.7, i) * 0.5 + 0.5) * smoothstep(0, 0.1, s) * (1 - smoothstep(0.86, 0.96, s));
  st.cables.push(groundCable(ground, path, radius, (s) => smoothstep(0, 0.05, s) * 0.18 + (trenched ? 0.95 : 0.55) * cover(s), 5));
  if (trenched) st.soil.push(trenchSoil(ground, path, { half: 0.42, ridge: 0.1, backfill: cover }));
  const y = 0.42 + (i % 2 ? 0.36 : 0.62);
  yard.hose('cable', [V(u, 0.03, 1.0), V(u, 0.1, 0.78), V(u, y - 0.16, 0.66), V(u, y, 0.5)], radius, { seg: 5 });
  return path;
}

/** The five towers with their cables. Returns the lamp positions at the mast tips. */
function raiseTowers(st: Station): THREE.Vector3[] {
  const { b, kit, ground, sun, at } = st;
  const blankets: BlanketMaterials = {
    // Anti-reflection coated cover glass: a broad, weak highlight.
    front: new THREE.MeshPhysicalMaterial({ map: solarCellFront(), roughness: 0.66, metalness: 0, specularIntensity: 0.45 }),
    back: new THREE.MeshStandardMaterial({ map: solarCellBack(), roughness: 0.6, metalness: 0.1 }),
  };
  return TOWERS.map((spec, i) => {
    const p = at(spec.along, spec.sunward);
    const y = ground(p.x, p.z);
    solarTower(kit, blankets, spec, p, i, st.facing, ground, st.soil);
    proxyCyl(b, spec.guyed ? 3.8 : 3, spec.clearance + spec.drop + 2, y, p.x, p.z);

    const ahead = (d: number): XZ => ({ x: p.x + sun.x * d, z: p.z + sun.z * d });
    const toYard = (t: number, sunward: number) => at(spec.along + (YARD.along - spec.along) * t, sunward);
    const way = [ahead(0.9), ahead(1.9), toYard(0.25, 4.4 + i * 0.25), toYard(0.72, 5.4 + Math.abs(i - 1) * 0.28)];
    const path = layFeed(st, i, way, TOWER_LINE_R, spec.guyed);
    const [hub, bend] = [ahead(0.5), ahead(0.68)];
    const drop = [V(hub.x, y + HUB_Y - 0.5, hub.z), V(bend.x, y + 0.28, bend.z)];
    const landing = path.slice(0, 2).map((q) => restAt(ground, q, TOWER_LINE_R));
    kit.hose('cable', [...drop, ...landing], TOWER_LINE_R, { seg: 5 });
    return V(p.x, y + spec.clearance + spec.drop + 2.36, p.z);
  });
}

/** Three pallets of three radioisotope generators, each with a cable to the yard. */
function placeGenerators(st: Station) {
  const { b, kit, ground, at } = st;
  const units: THREE.Matrix4[] = [];
  PALLETS.forEach(([along, sunward, turn], i) => {
    const p = at(along, sunward);
    const y = ground(p.x, p.z);
    const pallet = kit.standing(p.x, y, p.z, st.facing - Math.PI / 2 + turn);
    generatorPallet(pallet, footing(pallet, ground), units, i);
    // The cable leaves on the sunny side and swings round the pallet in an easy loop.
    const loop = [V(1.5, 0, 0.3), V(2.15, 0, 0.7), V(2.3, 0, 1.45), V(1.6, 0, 2.2)].map((q) => pallet.toBuilder(q));
    const way = [...loop, at(along + 3.2, sunward - 1.4 - i * 0.3), at(-10.4 - i * 0.5, 7.2 - i * 0.5)];
    const path = layFeed(st, TOWERS.length + i, way, RPS_LINE_R, false);
    const drop = [V(1.26, 0.6, 0.18), V(1.38, 0.28, 0.24)].map((q) => pallet.toBuilder(q));
    const landing = path.slice(0, 2).map((q) => restAt(ground, q, RPS_LINE_R));
    kit.hose('cable', [...drop, ...landing], RPS_LINE_R, { seg: 5 });
    proxyBox(b, 3, 1.4, 3, p.x, y + 0.7, p.z);
  });
  kit.repeat(generatorGeometry(kit.low), units);
}

/** Trunk line toward the base: an open trench at the yard that is soon backfilled. */
function layTrunk(st: Station, base: XZ) {
  const { kit, ground, yard } = st;
  const len = Math.hypot(base.x, base.z) || 1;
  const from = yard.toBuilder(V(1.5, 0, -0.9));
  const toward = (d: number, dx = 0, dz = 0): XZ => ({ x: from.x + (base.x / len) * d + dx, z: from.z + (base.z / len) * d + dz });
  const run = samplePath([from, toward(9, 1.2, -0.8), toward(26)], 0.7);
  const covered = (s: number) => smoothstep(0.12, 0.3, s);
  st.soil.push(trenchSoil(ground, run, { half: 0.7, ridge: 0.13, backfill: covered }));
  st.cables.push(groundCable(ground, run, FEED_R, (s) => 1.3 * covered(s), 5));
  const drop = [V(1.0, 0.62, -0.5), V(1.25, 0.3, -0.74)].map((q) => yard.toBuilder(q));
  kit.hose('cable', [...drop, ...run.slice(0, 2).map((q) => restAt(ground, q, FEED_R))], FEED_R);
}

/** Loose oval of stakes and two warning boards around the generators. */
function markKeepClear(st: Station) {
  const { kit, ground, at } = st;
  const stakes: THREE.Matrix4[] = [];
  const signs: THREE.Matrix4[] = [];
  const count = 13;
  const [along, sunward] = [-16.2, 10.8];
  const centre = at(along, sunward);
  for (let i = 0; i < count; i++) {
    const a = (i / count) * TAU + 0.2 * (hash3(i, 1, 1) - 0.5);
    const p = at(along + Math.cos(a) * 8.2, sunward + Math.sin(a) * 5);
    const y = ground(p.x, p.z);
    const lean = (axis: number) => 0.1 * (hash3(i, axis, 1) - 0.5);
    if (i === 3 || i === 10) signs.push(matrixAt(p.x, y, p.z, 0.03, Math.atan2(p.x - centre.x, p.z - centre.z), -0.03));
    else stakes.push(matrixAt(p.x, y, p.z, lean(2), hash3(i, 3, 1) * TAU, lean(4)));
  }
  kit.repeat(stakeGeometry(), stakes);
  kit.repeat(signGeometry(), signs);
}

/** Gravel across the site, kept out from under the towers and the yard. */
function strewStones(st: Station) {
  const { b, kit, ground, at } = st;
  const yard = at(YARD.along, YARD.sunward);
  const occupied = [...TOWERS.map((s) => ({ ...at(s.along, s.sunward), r: s.legReach + 0.8 })), { ...yard, r: 4.5 }];
  scatterStones(b, ground, kit.low ? 35 : 70, 611, { min: 0.06, max: 0.4 }, (rand) => {
    const p = at((rand() * 2 - 1) * 24, (rand() * 2 - 1) * 20);
    return occupied.every((o) => Math.hypot(p.x - o.x, p.z - o.z) > o.r) ? p : null;
  });
}

/** The service rover's out-and-back run along the shaded side, clear of the guys. */
function serviceTracks(ctx: ModelContext, st: Station) {
  const path = (s: number) => {
    const a = s * TAU;
    return st.at(Math.cos(a) * 22 + Math.sin(a * 3) * 0.8, Math.sin(a) * 2.2 - 12 + Math.cos(a * 2) * 0.7);
  };
  return trackRibbon(ctx, path, { width: 2.3, samples: ctx.lowPower ? 70 : 150, lift: 0.03, opacity: 0.5 });
}

export function solarRtg(ctx: ModelContext): BuiltModel {
  const b = new PartBuilder('solar-rtg');
  const kit = new PowerKit(b, ctx.lowPower);
  const ground: Surface = (x, z) => ctx.groundLocal(x, z);
  const sunLen = Math.hypot(ctx.sunLocal.x, ctx.sunLocal.z) || 1;
  const sun = { x: ctx.sunLocal.x / sunLen, z: ctx.sunLocal.z / sunLen };
  const facing = Math.atan2(sun.x, sun.z);
  const at = (along: number, sunward: number): XZ => ({
    x: -sun.z * along + sun.x * sunward,
    z: sun.x * along + sun.z * sunward,
  });
  const centre = at(YARD.along, YARD.sunward);
  const yard = kit.standing(centre.x, ground(centre.x, centre.z), centre.z, facing + Math.PI);
  const st: Station = { b, kit, ground, sun, facing, at, yard, soil: [], cables: [] };

  distributionYard(yard, footing(yard, ground));
  proxyBox(b, 7.5, 1.7, 2, centre.x, ground(centre.x, centre.z) + 0.85, centre.z).rotation.y = facing;
  const tips = raiseTowers(st);
  placeGenerators(st);
  const habitat = ctx.assetPosition('mph');
  if (habitat) layTrunk(st, ctx.worldToLocal(habitat.x, habitat.z));
  kit.mesh(painted(mergeAll(st.cables), 'cable'), kit.mats.paint, 0, 0, 0, { detail: true });
  markKeepClear(st);
  strewStones(st);
  b.attach(serviceTracks(ctx, st));
  addSoil(b, st.soil, false);

  // The middle tower carries the beacon; the others have plain obstruction lamps.
  const beacon = new Beacon(0xff3b30, 2.4, 0, 0.5);
  beacon.object.position.copy(tips[2]);
  b.attach(beacon.object);
  const lampMat = mat.emissive(0xff3b30, 2);
  const lamps = tips.filter((_, i) => i !== 2).map((p) => new THREE.SphereGeometry(0.055, 10, 8).translate(p.x, p.y, p.z));
  b.add(new THREE.Mesh(mergeAll(lamps), lampMat), { cast: false });

  const built = b.build();
  return {
    root: built.root,
    detail: built.detail,
    radius: 26,
    update(t) {
      beacon.update(t);
      // Obstruction lamps flash together, a beat after the beacon.
      lampMat.emissiveIntensity = (t + 1.2) % 2.4 < 0.16 ? 5 : 0.4;
    },
  };
}
