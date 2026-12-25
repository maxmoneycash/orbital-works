import * as THREE from 'three';
import { PartBuilder } from '../build';
import { EXHAUST, landingPad, PAD_Y, proxyBox, proxyCyl, TAU, V } from './common';
import type { Vec2, Vec3 } from './hardsurface';
import { bothSides, dustPart, roverMaterials, RoverKit, weather } from './tex-rovers';
import type { BuiltModel, ModelContext } from './types';
import {
  bakePart,
  cableWheel,
  DriveRoute,
  SiteDriver,
  WheelRig,
  WheelSpray,
  wheelSpots,
  wheelTracks,
  type Steerable,
  type SuspensionLink,
} from './vehicle';

// Griffin-1 (4.5 m across, 2 m tall) and the FLIP rover it carries.

/** Octagon circumradius, wall base and deck height of the lander body. */
const BODY = { r: 2.34, base: 0.86, deck: 1.72, tall: 2.34 };
const SIDES = 8;
const APOTHEM = BODY.r * Math.cos(Math.PI / SIDES);
const SIDE = 2 * BODY.r * Math.sin(Math.PI / SIDES);
const FOOT_RADIUS = 2.65;

const polar = (a: number, r: number, y: number): Vec3 => [Math.sin(a) * r, y, Math.cos(a) * r];
/** Direction of the outward normal of side `i`. */
const sideAngle = (i: number) => ((i + 0.5) / SIDES) * TAU;
const cornerAngle = (i: number) => (i / SIDES) * TAU;

/** Crinkled blanket walls, framed corners, deck and belly. */
function landerBody(k: RoverKit) {
  const { r, base, deck } = BODY;
  const low: Vec3[] = [];
  const high: Vec3[] = [];
  for (let i = 0; i < SIDES; i++) {
    low.push(polar(cornerAngle(i), r, base));
    high.push(polar(cornerAngle(i), r, deck));
  }
  for (let i = 0; i < SIDES; i++) {
    const j = (i + 1) % SIDES;
    k.shell([low[i], low[j], high[j], high[i]], [[0, 1, 2, 3]], [0, 1.3, 0], 'silverFoil');
    k.beam([polar(cornerAngle(i), r + 0.005, base - 0.02), polar(cornerAngle(i), r + 0.005, deck + 0.02)], 0.05, 0.05, 'alloy');
    for (const y of [base, deck]) k.beam([polar(cornerAngle(i), r, y), polar(cornerAngle(j), r, y)], 0.05, 0.06, 'alloy', { bevel: 0.01 });
    // Blanket tape line and its snap fasteners.
    const a = sideAngle(i);
    const n: Vec3 = [Math.sin(a), 0, Math.cos(a)];
    const out = 1.004;
    const mix = (t: number, y: number): Vec3 => [
      (low[i][0] + (low[j][0] - low[i][0]) * t) * out,
      y,
      (low[i][2] + (low[j][2] - low[i][2]) * t) * out,
    ];
    k.seam([mix(0.5, base + 0.05), mix(0.5, deck - 0.05)], n, 'alloy');
    k.bolts(mix(0.08, deck - 0.09), mix(0.92, deck - 0.09), n, 9, 0.012, 'alloy');
  }
  k.shell(high, [[0, 1, 2, 3, 4, 5, 6, 7]], [0, 0, 0], 'dark');
  k.shell(low, [[0, 1, 2, 3, 4, 5, 6, 7]], [0, 2, 0], 'blackFoil');
}

/** Solar wall over side `i`: four cell strings on a white substrate, standing proud of the blanket. */
function solarWall(k: RoverKit, i: number, top: number) {
  const a = sideAngle(i);
  const h = top - BODY.base + 0.02;
  const mid = BODY.base + h / 2 - 0.01;
  k.box(SIDE - 0.06, h, 0.03, 'white', polar(a, APOTHEM + 0.03, mid), { rot: [0, a, 0], bevel: 0.006 });
  const rows = Math.round(h / 0.45);
  const w = (SIDE - 0.14) / 3;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < 3; col++) {
      const u = (col - 1) * (w + 0.012);
      const p = polar(a, APOTHEM + 0.056, BODY.base + 0.03 + ((row + 0.5) * (h - 0.06)) / rows);
      k.box(w, (h - 0.06) / rows - 0.012, 0.008, 'solar', [p[0] + Math.cos(a) * u, p[1], p[2] - Math.sin(a) * u], { rot: [0, a, 0], bevel: 0.0015 });
    }
  }
  if (top <= BODY.deck + 0.1) return;
  // Stays that hold the tall panels up from the deck.
  for (const u of [-0.55, 0.55]) {
    const foot = polar(a, APOTHEM - 0.5, BODY.deck);
    const head = polar(a, APOTHEM + 0.01, top - 0.12);
    const shift = (p: Vec3): Vec3 => [p[0] + Math.cos(a) * u, p[1], p[2] - Math.sin(a) * u];
    k.tube([shift(foot), shift(head)], 0.016, 'alloy');
  }
}

/** Canted crushable leg with its fairing, side braces and dished pad. */
function landingLeg(k: RoverKit, a: number) {
  const foot = polar(a, FOOT_RADIUS, PAD_Y + 0.17);
  const hip = polar(a, 1.86, BODY.base + 0.18);
  const along = (t: number): Vec3 => [hip[0] + (foot[0] - hip[0]) * t, hip[1] + (foot[1] - hip[1]) * t, hip[2] + (foot[2] - hip[2]) * t];
  k.tube([hip, along(0.62)], 0.085, 'alloy', { sides: 14 });
  k.tube([along(0.6), along(0.66)], 0.1, 'dark', { sides: 14 });
  k.tube([along(0.55), foot], 0.058, 'steel', { sides: 12 });
  // Ball joint between the slanted strut and the level pad.
  k.turned([[0, -0.075], [0.053, -0.053], [0.075, 0], [0.053, 0.053], [0, 0.075]], 'dark', foot, 'y', { seg: 14, smooth: true });
  for (const d of [-0.3, 0.3]) k.tube([polar(a + d, 1.95, BODY.base - 0.01), along(0.63)], 0.026, 'alloy');
  k.turned(
    [
      [0, -0.02],
      [0.24, -0.02],
      [0.31, 0.02],
      [0.31, 0.045],
      [0.22, 0.04],
      [0.1, 0.065],
      [0.075, 0.13],
      [0, 0.15],
    ],
    'alloy',
    [foot[0], PAD_Y, foot[2]],
    'y',
    { seg: 28 },
  );
}

/** Exit of main engine `i`: one in the middle, six around it. */
const engineAt = (i: number): Vec3 => polar((i / 6) * TAU, i === 0 ? 0 : 0.68, 0.27);

/** Seven main engines in a hexagonal cluster under a heat-shielded thrust plate. */
function engineBay(k: RoverKit) {
  k.turned([[0, 0.7], [1.15, 0.7], [1.2, 0.74], [1.2, 0.87]], 'goldFoil', [0, 0, 0], 'y', { seg: 24 });
  const bell: Vec2[] = Array.from({ length: 9 }, (_, i) => {
    const t = i / 8;
    return [0.175 - 0.125 * t ** 1.7, 0.27 + 0.36 * t];
  });
  for (let i = 0; i < 7; i++) {
    const [x, , z] = engineAt(i);
    k.turned(bell, 'steel', [x, 0, z], 'y', { seg: 20, smooth: true });
    k.turned([...bell].reverse().map(([r, y]): Vec2 => [r - 0.008, y]), 'dark', [x, 0, z], 'y', { seg: 20, smooth: true });
    k.turned([[0.167, 0.27], [0.181, 0.265], [0.183, 0.285], [0.175, 0.29]], 'steel', [x, 0, z], 'y', { seg: 20 });
    k.turned([[0.05, 0.62], [0.085, 0.63], [0.085, 0.74]], 'copper', [x, 0, z], 'y', { seg: 14 });
  }
}

/** Propellant tanks standing through the deck, helium bottles and avionics. */
function deckEquipment(k: RoverKit) {
  const { deck } = BODY;
  const dome: Vec2[] = Array.from({ length: 8 }, (_, i) => {
    const t = (i / 7) * (Math.PI / 2);
    return [0.6 * Math.cos(t), 0.5 * Math.sin(t)];
  });
  for (let i = 0; i < 4; i++) {
    const [x, , z] = polar((i + 0.5) * (TAU / 4), 1.12, 0);
    k.gored(dome, 'goldFoil', [x, deck + 0.02, z], 8, [0, i, 0]);
    k.turned([[0.61, 0], [0.66, 0.01], [0.66, 0.05], [0.6, 0.06]], 'alloy', [x, deck, z], 'y', { seg: 28 });
    k.turned([[0.05, 0.49], [0.05, 0.56], [0.03, 0.57], [0.03, 0.62], [0, 0.62]], 'steel', [x, deck + 0.02, z], 'y', { seg: 12 });
  }
  const bottle: Vec2[] = [[0, -0.5], [0.12, -0.48], [0.19, -0.4], [0.21, -0.3], [0.21, 0.3], [0.19, 0.4], [0.12, 0.48], [0, 0.5]];
  bothSides((s) => k.gored(bottle, 'silverFoil', [0, deck + 0.24, s * 0.26], 5, [0, 0, Math.PI / 2]));
  // Avionics, star tracker, landing lidar and a laser retroreflector.
  k.box(0.34, 0.22, 0.26, 'blackFoil', [1.72, deck + 0.105, 0.1], { bevel: 0.02 });
  k.box(0.3, 0.16, 0.3, 'white', [-1.74, deck + 0.075, -0.08], { bevel: 0.016 });
  k.turned([[0.05, 0], [0.08, 0.18], [0.07, 0.18], [0.045, 0.03], [0, 0.03]], 'dark', [-1.74, deck + 0.15, -0.08], 'y', { seg: 16 });
  k.turned([[0.055, 0], [0.055, 0.03], [0.03, 0.055], [0, 0.06]], 'gold', [0.1, deck - 0.005, -1.86], 'y', { seg: 14 });
}

/** Three-thruster attitude pod on a tripod above a deck corner. */
function thrusterPod(k: RoverKit, a: number) {
  const top = BODY.deck + 0.72;
  const c = polar(a, 1.92, top);
  for (const [d, r] of [
    [-0.16, 2.08],
    [0.16, 2.08],
    [0, 1.52],
  ]) {
    k.tube([polar(a + d, r, BODY.deck), [c[0], c[1] - 0.06, c[2]]], 0.014, 'dark');
  }
  k.box(0.2, 0.15, 0.17, 'steel', c, { rot: [0, a, 0], bevel: 0.014 });
  const nozzle: Vec2[] = [[0.055, 0.2], [0.04, 0.13], [0.018, 0.08], [0.03, 0.07], [0.03, 0]];
  const inner: Vec2[] = [[0.016, 0.08], [0.05, 0.198]];
  const aim: Vec3[] = [
    [0, a, 0],
    [Math.PI / 2, a, 0],
    [0, a, -Math.PI / 2],
  ];
  const seat: Vec3[] = [
    [c[0], c[1] + 0.07, c[2]],
    [c[0] + Math.sin(a) * 0.08, c[1], c[2] + Math.cos(a) * 0.08],
    [c[0] + Math.cos(a) * 0.09, c[1], c[2] - Math.sin(a) * 0.09],
  ];
  aim.forEach((rot, i) => {
    const horn = bakePart(k, (h) => {
      h.turned([...nozzle].reverse(), 'steel', [0, 0, 0], 'y', { seg: 12 });
      h.turned([...inner].reverse(), 'dark', [0, 0, 0], 'y', { seg: 12 });
    });
    const turn = new THREE.Euler(...rot, 'YXZ');
    const e = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromEuler(turn));
    k.put(horn, k.materials.body, { at: seat[i], rot: [e.x, e.y, e.z] });
  });
  k.tube([[c[0], c[1] - 0.05, c[2]], polar(a, 1.7, BODY.deck + 0.3), polar(a - 0.1, 1.6, BODY.deck + 0.02)], 0.008, 'gold', { corner: 0.1, sides: 5, detail: true });
}

/** Pair of lattice egress ramps, each a folded U-channel with rungs, from the deck edge to the ground. */
function egressRamps(k: RoverKit, a: number, gauge: number) {
  const top = APOTHEM - 0.1;
  const foot = 4.7;
  const span = foot - top;
  const drop = BODY.deck + 0.05 - (PAD_Y + 0.03);
  const length = Math.hypot(span, drop);
  const pitch = Math.atan2(drop, span);
  const ramp = bakePart(k, (r) => {
    const half = 0.23;
    const bays = 14;
    bothSides((s) => {
      r.beam([[s * half, 0, 0], [s * half, 0, length]], 0.02, 0.035, 'alloy', { bevel: 0.004 });
      r.beam([[s * half, 0.17, 0.1], [s * half, 0.17, length - 0.22], [s * half, 0.01, length]], 0.02, 0.026, 'alloy', { bevel: 0.004 });
      for (let i = 0; i < bays; i++) {
        const z0 = 0.1 + ((length - 0.34) * i) / bays;
        const z1 = 0.1 + ((length - 0.34) * (i + 1)) / bays;
        r.beam([[s * half, i % 2 ? 0.165 : 0.01, z0], [s * half, i % 2 ? 0.01 : 0.165, z1]], 0.01, 0.014, 'alloy', { bevel: 0.002 });
      }
    });
    const rungs = r.low ? 14 : 28;
    for (let i = 0; i <= rungs; i++) r.box(half * 2, 0.018, 0.03, 'alloy', [0, 0.006, 0.03 + ((length - 0.06) * i) / rungs], { bevel: 0.003 });
    r.box(half * 2 + 0.06, 0.016, 0.16, 'steel', [0, -0.006, length - 0.03], { rot: [-pitch, 0, 0], bevel: 0.004 });
  });
  bothSides((s) => {
    const p = polar(a, top, BODY.deck + 0.05);
    const at: Vec3 = [p[0] + (Math.cos(a) * s * gauge) / 2, p[1], p[2] - (Math.sin(a) * s * gauge) / 2];
    const e = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, a, 0, 'YXZ')));
    k.put(ramp.clone(), k.materials.body, { at, rot: [e.x, e.y, e.z] });
    // Empty carry rails across the deck, and the prop under mid-span.
    const inner = polar(a, 0.1, BODY.deck + 0.09);
    const shift = (q: Vec3, d: number): Vec3 => [q[0] + Math.cos(a) * d, q[1], q[2] - Math.sin(a) * d];
    k.beam([shift(inner, (s * gauge) / 2), shift(polar(a, top + 0.05, BODY.deck + 0.09), (s * gauge) / 2)], 0.14, 0.05, 'alloy');
    k.tube([shift(polar(a, APOTHEM, BODY.base + 0.1), (s * gauge) / 2), shift(polar(a, top + span * 0.36, BODY.deck - drop * 0.36 + 0.02), (s * gauge) / 2)], 0.018, 'alloy');
  });
  ramp.dispose();
}

function lander(k: RoverKit, sunSide: number, rampSide: number) {
  landerBody(k);
  for (const d of [-1, 0, 1]) solarWall(k, (sunSide + d + SIDES) % SIDES, d === 1 ? BODY.deck : BODY.tall);
  engineBay(k);
  deckEquipment(k);
  for (let i = 0; i < 4; i++) {
    landingLeg(k, cornerAngle(i * 2 + 1));
    thrusterPod(k, cornerAngle(i * 2));
  }
  egressRamps(k, sideAngle(rampSide), 1.4);
  const plain = sideAngle((rampSide + 1) % SIDES);
  k.art('griffin', 1, polar(plain, APOTHEM + 0.02, 1.34), [0, plain, 0]);
  const flag = sideAngle((rampSide + 7) % SIDES);
  k.art('flagStripes', 0.42, polar(flag, APOTHEM + 0.02, 1.36), [0, flag, 0]);
}

// ---------------------------------------------------------------------------
// FLIP

const FLIP = { radius: 0.465, width: 0.29, halfTrack: 0.7, axle: 0.625 };
const FLIP_WHEELS = wheelSpots(FLIP.halfTrack, [FLIP.axle, -FLIP.axle], FLIP.radius);

interface Rover extends Steerable {
  detail: THREE.Object3D[];
}

function flipRover(k: RoverKit): Rover {
  // Blanketed body between the wheels, and the deck over them.
  k.box(0.94, 0.52, 1.06, 'blackFoil', [0, 0.56, 0], { bevel: 0.03, cell: 0.2 });
  k.box(0.5, 0.05, 1.34, 'dark', [0, 0.3, 0]);
  k.box(1.22, 0.035, 1.36, 'dark', [0, 0.965, 0], { bevel: 0.01, cell: 0.3 });
  k.box(1.24, 0.012, 1.38, 'blackFoil', [0, 0.986, 0], { bevel: 0.004, cell: 0.3 });
  // Tall fin: solar cells to one side, blanket to the other.
  k.box(0.09, 0.58, 1.3, 'blackFoil', [0.02, 1.28, 0], { bevel: 0.012, cell: 0.2 });
  for (const z of [-0.325, 0.325]) k.box(0.01, 0.52, 0.6, 'solar', [0.071, 1.285, z], { bevel: 0.002 });
  for (const z of [-0.65, 0.65]) k.beam([[0.02, 0.98, z], [0.02, 1.58, z]], 0.11, 0.03, 'dark', { up: [0, 0, 1] });
  bothSides((s) => k.tube([[0.02 + s * 0.05, 1.22, s * 0.5], [s * 0.42, 0.99, s * 0.5]], 0.012, 'alloy'));
  // Sensor head with its camera pair and two patch stubs.
  k.box(0.2, 0.13, 0.3, 'blackFoil', [0.02, 1.62, 0], { bevel: 0.012 });
  for (const z of [-0.08, 0.08]) {
    k.turned([[0.028, 0], [0.028, 0.02], [0.02, 0.02], [0.016, 0.006], [0, 0.006]], 'steel', [0.12, 1.62, z], 'x', { seg: 14 });
    k.turned([[0.015, 0], [0.015, 0.085], [0, 0.085]], 'gold', [0.02, 1.685, z * 1.4], 'y', { seg: 10 });
  }
  for (const [x, z] of [
    [0.44, 0.62],
    [-0.44, -0.62],
  ]) {
    k.tube([[x, 0.98, z], [x, 1.28, z]], 0.007, 'alloy', { sides: 6 });
    k.turned([[0.03, 0], [0.012, 0.06], [0, 0.06]], 'white', [x, 1.28, z], 'y', { seg: 12 });
  }
  bothSides((s) => {
    const face = s * 0.476;
    // Instrument drawer and lettering between the wheels.
    k.box(0.05, 0.1, 0.26, 'alloy', [face, 0.76, 0], { bevel: 0.008 });
    k.turned([[0.016, 0], [0.016, 0.02], [0, 0.02]], 'steel', [s * 0.5, 0.76, 0], 'x', { seg: 10, detail: true });
    k.art('flip', 0.24, [face + s * 0.012, 0.62, 0], [0, (s * Math.PI) / 2, 0]);
    k.art('flagStripes', 0.1, [face + s * 0.012, 0.53, 0], [0, (s * Math.PI) / 2, 0]);
    k.box(0.16, 0.1, 0.12, 'goldFoil', [s * 0.36, 1.04, -s * 0.42], { bevel: 0.01 });
    k.tube([[s * 0.3, 0.99, 0.28], [s * 0.46, 1.03, 0.2], [s * 0.5, 0.9, 0.08], [s * 0.49, 0.8, 0.04]], 0.009, 'copper', { corner: 0.06, sides: 6, detail: true });
  });
  for (const e of [1, -1]) {
    const yaw = e > 0 ? 0 : Math.PI;
    for (const x of [-0.2, 0.2]) k.glow('cool', 0.045, 0.045, [x, 0.72, e * 0.535], [0, yaw, 0]);
    k.box(0.12, 0.08, 0.02, 'lens', [0, 0.72, e * 0.535], { bevel: 0.006 });
  }

  const upright = dustPart(
    bakePart(k, (u) => {
      u.turned([[0, -0.26], [0.055, -0.26], [0.065, -0.24], [0.065, -0.12], [0.085, -0.11], [0.085, -0.02], [0, -0.02]], 'alloy', [0, 0, 0], 'x', { seg: 18 });
    }),
    () => ({ dust: 0.3, shade: 0.75 }),
  );
  const links = FLIP_WHEELS.flatMap(({ x, z }, wheel): SuspensionLink[] => {
    const s = Math.sign(x);
    const hub: Vec3 = [-s * 0.2, 0, 0];
    return [
      { wheel, chassis: [s * 0.4, 0.4, z * 0.45], hub, radius: 0.024 },
      { wheel, chassis: [s * 0.42, 0.74, z * 0.5], hub, radius: 0.016 },
    ];
  });
  const rig = new WheelRig(k, { wheels: FLIP_WHEELS, wheel: cableWheel(k, FLIP.radius, FLIP.width), upright, links });
  k.b.attach(rig.object);
  proxyBox(k.b, 1.8, 1.7, 2.2, 0, 0.85, 0);

  const { root, detail } = k.b.build();
  weather(root, k.materials.body, { dustTop: 1, dust: 0.6, voxel: 0.04 });
  return {
    object: root,
    detail,
    wheels: FLIP_WHEELS,
    wheelRadius: FLIP.radius,
    setPose: (roll, travel, front, rear) => rig.pose(roll, travel, front, rear),
  };
}

// ---------------------------------------------------------------------------
// Site

const PAD_RADIUS = 11;

export function griffin(ctx: ModelContext): BuiltModel {
  const b = new PartBuilder('griffin-1');
  const pad = landingPad(b, PAD_RADIUS, 0xffb45a);
  const materials = roverMaterials();

  // Solar walls face the Sun; the ramps come down where its light rakes across them.
  const sun = Math.atan2(ctx.sunLocal.x, ctx.sunLocal.z);
  const sunSide = ((Math.round((sun / TAU) * SIDES - 0.5) % SIDES) + SIDES) % SIDES;
  const rampSide = (sunSide + 6) % SIDES;
  const body = b.child('griffin-lander');
  const kit = new RoverKit(body, materials, ctx.lowPower);
  lander(kit, sunSide, rampSide);
  proxyCyl(body, 2.6, 2.7);

  const rover = b.child('griffin-flip');
  const flip = flipRover(new RoverKit(rover, materials, ctx.lowPower));
  const out = sideAngle(rampSide);
  // Loop laid out beyond the ramp feet and inside the pad's edge lights.
  const route = new DriveRoute((s) => {
    const t = s * TAU + Math.PI;
    const away = 7.65 + Math.cos(t) * 1.9;
    const across = Math.sin(t) * 3.6;
    return { x: Math.sin(out) * away + Math.cos(out) * across, z: Math.cos(out) * away - Math.sin(out) * across };
  });
  const onPad = {
    lowPower: ctx.lowPower,
    groundLocal: (x: number, z: number) => (Math.hypot(x, z) < PAD_RADIUS ? PAD_Y : ctx.groundLocal(x, z)),
  };
  const tracks = b.attach(wheelTracks(onPad, route, [FLIP.halfTrack, -FLIP.halfTrack].map((x) => ({ x, z: FLIP.axle, width: FLIP.width }))));
  const spray = new WheelSpray(ctx.lowPower ? 50 : 140, 0.01);
  b.attach(spray.object);
  const driver = new SiteDriver(flip, onPad, route, {
    speed: 0.55,
    accel: 0.12,
    stops: [
      { at: 0.1, hold: 26 },
      { at: 0.62, hold: 14 },
    ],
  });

  const built = b.build();
  weather(body.root, materials.body, { dustTop: 1.1, dust: 0.5, voxel: 0.06 });
  return {
    root: built.root,
    detail: [...flip.detail, ...built.detail],
    radius: 12,
    lander: {
      body: body.root,
      nozzles: Array.from({ length: 7 }, (_, i) => ({ at: V(...engineAt(i)), radius: 0.175 })),
      tint: EXHAUST.storable,
      size: 0.95,
      unloaded: [rover.root, tracks, spray.object],
    },
    update(t, dt) {
      pad.update(t);
      driver.update(dt);
      spray.update(dt, flip, driver.speed);
    },
  };
}
