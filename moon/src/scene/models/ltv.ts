import * as THREE from 'three';
import { PartBuilder } from '../build';
import { astronaut, suitMaterials, type AstronautPose, type SuitMaterials } from './astronaut';
import { lightPool, proxyBox, proxyCyl, TAU, V } from './common';
import type { Vec3 } from './hardsurface';
import { applyFinish, bothSides, dustPart, LAMP_GLOW, roverMaterials, RoverKit, weather } from './tex-rovers';
import type { BuiltModel, ModelContext } from './types';
import {
  bakePart,
  cableWheel,
  DriveRoute,
  figureEight,
  SiteDriver,
  WheelRig,
  WheelSpray,
  wheelSpots,
  wheelTracks,
  wovenWheel,
  type DrivableVehicle,
} from './vehicle';

// ---------------------------------------------------------------------------
// Roofed crew vehicle, after Astrolab's CLV-1: 4.0 m long, 2.3 m wide, 2.6 m to the antenna tips

const RADIUS = 0.465;
const WHEEL_WIDTH = 0.3;
const HALF_TRACK = 1;
const AXLE = 1.48;
const WHEELS = wheelSpots(HALF_TRACK, [AXLE, -AXLE], RADIUS);
/** Steering axis, just inboard of the tyre. */
const STRUT_X = 0.74;
const SEAT = { x: 0.37, y: 0.98, z: -0.14 };

/** Seats a crew member, folding the visor and stripes into the vehicle's own material. */
function addCrew(k: RoverKit, suit: SuitMaterials, pose: AstronautPose, at: Vec3, yaw = 0) {
  const figure = astronaut({ pose, lowPower: k.low, kit: suit });
  figure.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || mesh.material === suit.suit) return;
    applyFinish(mesh.geometry, mesh.material === suit.visor ? 'gold' : 'orange');
    mesh.material = k.materials.body;
  });
  figure.position.set(...at);
  figure.rotation.y = yaw;
  k.b.add(figure);
}

function arcPoints(r: number, from: number, to: number, n: number, x = 0): Vec3[] {
  return Array.from({ length: n + 1 }, (_, i) => {
    const a = from + ((to - from) * i) / n;
    return [x, Math.cos(a) * r, Math.sin(a) * r];
  });
}

/** Steering knuckle with its hub motor, telescoping sleeve and close-fitting half fender. */
function crewUpright(kit: RoverKit): THREE.BufferGeometry {
  const inner = STRUT_X - HALF_TRACK;
  const geo = bakePart(kit, (k) => {
    k.turned(
      [
        [0, -0.33],
        [0.06, -0.33],
        [0.078, -0.312],
        [0.078, -0.2],
        [0.092, -0.19],
        [0.092, -0.12],
        [0.07, -0.1],
        [0.07, -0.02],
        [0, -0.02],
      ],
      'white',
      [0, 0, 0],
      'x',
      { seg: 20 },
    );
    k.turned(
      [
        [0.04, -0.1],
        [0.052, -0.09],
        [0.052, 0.34],
        [0.042, 0.35],
        [0.026, 0.35],
      ],
      'white',
      [inner, 0, 0],
    );
    k.box(0.09, 0.15, 0.2, 'alloy', [inner, 0, 0]);
    // Fork blades up to the fender crown.
    for (const z of [-0.075, 0.075]) k.beam([[inner + 0.02, 0.02, z], [inner + 0.03, 0.36, z * 0.8]], 0.026, 0.034, 'alloy');
    const outer = RADIUS + 0.03;
    const arc = arcPoints(outer, -1.42, 1.42, k.low ? 10 : 20);
    k.beam(arc, WHEEL_WIDTH + 0.05, 0.014, 'white', { up: [0, 1, 0], bevel: 0.005 });
    for (const x of [-1, 1]) {
      const lip = arcPoints(outer - 0.036, -1.42, 1.42, k.low ? 10 : 20, x * (WHEEL_WIDTH / 2 + 0.02));
      k.beam(lip, 0.012, 0.085, 'white', { bevel: 0.004 });
    }
    k.beam([[inner + 0.01, 0.34, 0], [inner + 0.03, outer + 0.018, 0], [0.02, outer + 0.018, 0]], 0.09, 0.022, 'alloy', { corner: 0.03, up: [0, 0, 1] });
  });
  return dustPart(geo, (p) => ({
    dust: 0.16 + 0.5 * Math.max(0, 1 - (p.y + 0.35) / 0.75) + (p.y > RADIUS ? 0.12 : 0),
    shade: Math.hypot(p.y, p.z) < RADIUS && p.x > inner + 0.05 && p.y > 0.1 ? 0.6 : 0.96,
  }));
}

/** Floor, sills, battery and the lattice nose with its light bar. */
function crewChassis(k: RoverKit) {
  k.box(1.5, 0.07, 2.02, 'dark', [0, 0.585, 0.06], { cell: 0.3 });
  k.box(1.08, 0.2, 1.75, 'silverFoil', [0, 0.45, 0], { cell: 0.25, bevel: 0.03 });
  bothSides((s) => {
    k.beam([[s * 0.8, 0.62, -1.02], [s * 0.8, 0.62, 1.1]], 0.12, 0.2, 'white', { bevel: 0.03 });
    k.bolts([s * 0.862, 0.66, -0.9], [s * 0.862, 0.66, 0.95], [s, 0, 0], 11);
    k.box(0.02, 0.035, 1.5, 'alloy', [s * 0.866, 0.56, 0], { detail: true });
    // Boarding step.
    k.box(0.14, 0.03, 0.46, 'grille', [s * 0.94, 0.42, 0.38]);
    for (const z of [0.2, 0.56]) k.beam([[s * 0.84, 0.56, z], [s * 0.9, 0.43, z]], 0.03, 0.02, 'alloy', { detail: true });
  });
  // Nose: an open tray above, a braced lattice below.
  k.box(1.44, 0.16, 0.42, 'white', [0, 0.9, 1.27], { bevel: 0.03, cell: 0.3 });
  k.box(1.2, 0.02, 0.26, 'dark', [0, 0.985, 1.25], { detail: true });
  k.box(1.4, 0.06, 0.1, 'white', [0, 0.57, 1.42], { bevel: 0.015 });
  k.box(1.32, 0.24, 0.02, 'dark', [0, 0.7, 1.3]);
  const bays = 5;
  for (let i = 0; i < bays; i++) {
    const x0 = -0.64 + (i * 1.28) / bays;
    const x1 = x0 + 1.28 / bays;
    const up = i % 2 === 0;
    k.beam([[x0, up ? 0.59 : 0.83, 1.44], [x1, up ? 0.83 : 0.59, 1.44]], 0.03, 0.034, 'white', { up: [0, 0, 1], bevel: 0.006 });
  }
  bothSides((s) => k.beam([[s * 0.68, 0.56, 1.42], [s * 0.7, 0.86, 1.44]], 0.05, 0.05, 'white', { up: [0, 0, 1] }));
  k.box(1.16, 0.05, 0.03, 'dark', [0, 0.915, 1.482]);
  k.b.add(lampBar(k, 1.08, 0.028, [0, 0.915, 1.512]), { cast: false });
  k.bolts([-0.66, 0.955, 1.482], [0.66, 0.955, 1.482], [0, 0, 1], 9);
  k.box(0.38, 0.14, 0.014, 'white', [0, 0.71, 1.466], { bevel: 0.004 });
  k.art('ltv1', 0.34, [0, 0.71, 1.479]);
  k.art('caution', 0.09, [0.645, 0.905, 1.486]);
}

function lampBar(k: RoverKit, w: number, h: number, at: Vec3, rx = 0): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), k.materials.lamp);
  mesh.position.set(...at);
  mesh.rotation.x = rx;
  return mesh;
}

/** Swept corner arms carrying the wheel struts outboard. */
function wheelArms(k: RoverKit) {
  bothSides((s) => {
    for (const e of [1, -1]) {
      const root: Vec3 = [s * 0.5, 0.84, e * 0.86];
      const tip: Vec3 = [s * STRUT_X, 1.03, e * AXLE];
      k.beam([root, tip], 0.17, 0.16, 'white', { taper: 0.72, bevel: 0.03 });
      // Pivot barrel, and the steering actuator over the strut.
      k.turned(
        [
          [0, -0.17],
          [0.07, -0.17],
          [0.09, -0.15],
          [0.09, 0.15],
          [0.07, 0.17],
          [0, 0.17],
        ],
        'white',
        [s * 0.6, 0.86, e * 0.95],
        'x',
      );
      k.turned(
        [
          [0, -0.12],
          [0.055, -0.12],
          [0.068, -0.1],
          [0.068, 0.07],
          [0.05, 0.09],
          [0.05, 0.13],
          [0.03, 0.15],
          [0, 0.15],
        ],
        'dark',
        [tip[0], tip[1], tip[2]],
      );
      k.turned(
        [
          [0.022, -0.34],
          [0.022, -0.1],
        ],
        'alloy',
        [tip[0], tip[1], tip[2]],
        'y',
        { seg: 12 },
      );
      k.tube(
        [
          [s * 0.6, 0.95, e * 1.05],
          [s * 0.64, 1.15, e * 1.2],
          [s * 0.72, 1.22, e * 1.4],
          [tip[0], 1.17, tip[2]],
        ],
        0.011,
        'rubber',
        { corner: 0.1, sides: 6, detail: true },
      );
      k.bolts([s * 0.5, 0.945, e * 0.98], [s * 0.66, 1.075, e * 1.36], [0, 1, 0], 4);
    }
  });
}

/** Bent corner posts, roof panel with its light and camera bar, and the antennas above it. */
function crewCab(k: RoverKit) {
  bothSides((s) => {
    k.beam([[s * 0.68, 0.94, 1.2], [s * 0.79, 1.5, 0.98], [s * 0.6, 2.24, 0.52]], 0.075, 0.1, 'white', { corner: 0.16, up: [0, 0, 1], bevel: 0.022 });
    k.beam([[s * 0.82, 0.6, -0.64], [s * 0.85, 1.6, -0.86], [s * 0.6, 2.24, -0.46]], 0.07, 0.2, 'white', { corner: 0.24, up: [0, 0, 1], bevel: 0.022 });
    // Yellow grab rails on the posts.
    k.tube([[s * 0.755, 1.2, 1.02], [s * 0.745, 1.22, 0.95], [s * 0.76, 1.5, 0.87], [s * 0.72, 1.72, 0.77], [s * 0.735, 1.74, 0.84]], 0.014, 'yellow', { corner: 0.04, sides: 7 });
    k.tube([[s * 0.86, 1.02, -0.6], [s * 0.88, 1.04, -0.52], [s * 0.88, 1.42, -0.6], [s * 0.86, 1.44, -0.7]], 0.014, 'yellow', { corner: 0.04, sides: 7 });
    k.art('flagStripes', 0.13, [s * 0.888, 1.62, -0.84], [0, (s * Math.PI) / 2, 0]);
    k.bolts([s * 0.74, 1.05, 1.21], [s * 0.8, 1.42, 1.07], [0, 0.2, 1], 4);
  });
  // Roof.
  k.box(1.3, 0.05, 1.12, 'white', [0, 2.265, 0.04], { bevel: 0.016, cell: 0.3 });
  k.box(1.1, 0.02, 0.9, 'dark', [0, 2.235, 0.02]);
  bothSides((s) => k.beam([[s * 0.63, 2.25, -0.54], [s * 0.63, 2.25, 0.62]], 0.06, 0.09, 'white', { bevel: 0.016 }));
  k.box(1.34, 0.13, 0.13, 'white', [0, 2.265, 0.66], { bevel: 0.03 });
  k.box(1.14, 0.06, 0.02, 'lens', [0, 2.265, 0.724]);
  for (const x of [-0.38, 0.38]) k.b.add(lampBar(k, 0.36, 0.026, [x, 2.265, 0.75]), { cast: false });
  for (const x of [-0.09, 0, 0.09]) {
    k.turned(
      [
        [0.018, 0],
        [0.018, 0.018],
        [0.012, 0.018],
        [0.01, 0.008],
        [0, 0.008],
      ],
      'steel',
      [x, 2.265, 0.732],
      'z',
      { seg: 12, detail: true },
    );
  }
  // Stowed radiator louvres on the roof, raked like the render.
  k.box(1.02, 0.13, 0.52, 'white', [0, 2.35, -0.22], { bevel: 0.02 });
  k.box(0.94, 0.012, 0.44, 'radiator', [0, 2.421, -0.22], { bevel: 0.003 });
  for (let i = 0; i < 3; i++) k.beam([[-0.34 + i * 0.34, 2.31, 0.045], [-0.34 + i * 0.34, 2.41, 0.045]], 0.012, 0.016, 'alloy', { up: [0, 0, 1], detail: true });
  k.beam([[-0.5, 2.29, 0.3], [0.5, 2.29, 0.3]], 0.05, 0.012, 'alloy', { detail: true });
  // Whips and a gimballed patch antenna at the back corners.
  for (const [x, z] of [
    [-0.58, 0.66],
    [0.58, 0.66],
    [0.58, -0.5],
  ]) {
    k.turned(
      [
        [0.022, 0],
        [0.018, 0.05],
        [0.008, 0.06],
        [0.006, 0.27],
        [0, 0.275],
      ],
      'dark',
      [x, 2.31, z],
      'y',
      { seg: 8 },
    );
  }
  k.turned(
    [
      [0.03, 0],
      [0.03, 0.09],
      [0.05, 0.1],
      [0.05, 0.14],
      [0, 0.14],
    ],
    'alloy',
    [-0.5, 2.29, -0.48],
    'y',
    { seg: 12 },
  );
  k.box(0.24, 0.24, 0.03, 'white', [-0.5, 2.48, -0.52], { rot: [-0.5, Math.PI + 0.5, 0], bevel: 0.01 });
}

/** Two open seats, footplate, hand controllers and the shared centre display. */
function crewCockpit(k: RoverKit) {
  const { y, z } = SEAT;
  bothSides((s) => {
    const x = s * SEAT.x;
    k.box(0.44, 0.045, 0.42, 'fabric', [x, y - 0.03, z + 0.03], { bevel: 0.018 });
    k.box(0.47, 0.03, 0.44, 'alloy', [x, y - 0.066, z + 0.03]);
    for (const [dx, dz] of [
      [-0.17, 0.2],
      [0.17, 0.2],
      [-0.17, -0.15],
      [0.17, -0.15],
    ]) {
      k.tube([[x + dx, y - 0.08, z + dz], [x + dx * 0.8, 0.62, z + dz * 1.3]], 0.016, 'alloy', { sides: 7 });
    }
    // Seat back: a braced frame that the life-support pack latches into.
    k.tube([[x - 0.19, y - 0.085, z - 0.1], [x - 0.27, y - 0.085, z - 0.45], [x - 0.27, 1.66, z - 0.52], [x + 0.27, 1.66, z - 0.52], [x + 0.27, y - 0.085, z - 0.45], [x + 0.19, y - 0.085, z - 0.1]], 0.018, 'alloy', { corner: 0.08, sides: 7 });
    k.box(0.46, 0.5, 0.02, 'grille', [x, 1.36, z - 0.49], { rot: [-0.08, 0, 0] });
    // Outboard armrest and hand controller under the glove.
    const hand = s * (SEAT.x + 0.3);
    k.tube([[hand, 0.66, z - 0.3], [hand, 1.2, z - 0.24], [hand, 1.24, z + 0.32]], 0.018, 'alloy', { corner: 0.1, sides: 7 });
    k.box(0.08, 0.05, 0.13, 'dark', [hand, 1.255, z + 0.36]);
    k.tube([[hand, 1.27, z + 0.38], [hand, 1.35, z + 0.4]], 0.014, 'rubber', { sides: 7 });
    // Lap strap.
    k.box(0.4, 0.035, 0.012, 'orange', [x, y + 0.02, z + 0.246], { detail: true });
    k.box(0.42, 0.02, 0.34, 'grille', [x, 0.635, 0.36]);
    k.box(0.42, 0.02, 0.2, 'grille', [x, 0.72, 0.6], { rot: [-0.7, 0, 0] });
  });
  // Centre console and display on its stalk.
  k.box(0.13, 0.4, 0.6, 'white', [0, 0.82, z + 0.12], { bevel: 0.025 });
  k.box(0.1, 0.02, 0.4, 'dark', [0, 1.026, z + 0.16], { detail: true });
  k.beam([[0, 0.62, 0.92], [0, 1.18, 0.86], [0, 1.4, 0.71]], 0.06, 0.05, 'white', { corner: 0.1, up: [0, 0, 1] });
  const tilt = 0.42;
  k.box(0.46, 0.3, 0.06, 'white', [0, 1.44, 0.7], { rot: [tilt, 0, 0], bevel: 0.016 });
  const face = 0.042;
  k.glow('display', 0.38, 0.2, [0, 1.445 + Math.sin(tilt) * face, 0.7 - Math.cos(tilt) * face], [-tilt, Math.PI, 0]);
  // Hand grips round the edge of the display, in the plane of its tilt.
  bothSides((s) => {
    k.tube([[s * 0.22, 1.33, 0.651], [s * 0.3, 1.33, 0.651], [s * 0.3, 1.55, 0.749], [s * 0.22, 1.55, 0.749]], 0.013, 'yellow', { corner: 0.04, sides: 7 });
  });
  k.tube([[-0.2, 1.565, 0.756], [-0.2, 1.62, 0.78], [0.2, 1.62, 0.78], [0.2, 1.565, 0.756]], 0.013, 'yellow', { corner: 0.03, sides: 7 });
  k.tube([[0.03, 1.36, 0.78], [0.12, 1.12, 0.88], [0.1, 0.92, 1.05], [0.16, 0.9, 1.12]], 0.01, 'rubber', { corner: 0.1, sides: 6, detail: true });
}

/** Cargo bed behind the cab: tool rack, sample boxes, a stowed manipulator and tie-downs. */
function cargoBed(k: RoverKit) {
  k.box(1.16, 0.04, 0.82, 'grille', [0, 0.84, -1.24]);
  bothSides((s) => {
    k.beam([[s * 0.58, 0.83, -0.8], [s * 0.58, 0.83, -1.68]], 0.05, 0.09, 'white', { bevel: 0.014 });
    k.beam([[s * 0.5, 0.62, -0.98], [s * 0.5, 0.8, -1.5]], 0.04, 0.05, 'alloy');
    k.tube([[s * 0.58, 0.88, -0.84], [s * 0.58, 1.16, -0.86], [s * 0.58, 1.16, -1.64], [s * 0.58, 0.88, -1.66]], 0.014, 'alloy', { corner: 0.06, sides: 7 });
    k.box(0.14, 0.05, 0.02, 'dark', [s * 0.44, 0.83, -1.69], { detail: true });
  });
  k.beam([[-0.6, 0.83, -1.66], [0.6, 0.83, -1.66]], 0.05, 0.09, 'white', { bevel: 0.014 });
  // Sample return box, equipment cases and a foil-wrapped instrument.
  k.box(0.46, 0.26, 0.34, 'white', [0.28, 1, -1.08], { bevel: 0.02 });
  k.box(0.47, 0.012, 0.35, 'dark', [0.28, 1.05, -1.08], { detail: true });
  bothSides((s) => k.box(0.03, 0.05, 0.014, 'alloy', [0.28 + s * 0.15, 1.05, -1.256], { detail: true }));
  k.art('plate', 0.1, [0.28, 0.96, -1.252], [0, Math.PI, 0]);
  k.box(0.4, 0.2, 0.3, 'orange', [0.3, 0.965, -1.47], { bevel: 0.024 });
  for (const x of [0.18, 0.42]) k.box(0.03, 0.206, 0.306, 'dark', [x, 0.965, -1.47], { detail: true });
  k.box(0.36, 0.34, 0.36, 'goldFoil', [-0.3, 1.035, -1.4], { bevel: 0.03, cell: 0.12 });
  k.turned(
    [
      [0.05, 0],
      [0.05, 0.03],
      [0.03, 0.04],
      [0.03, 0.1],
      [0, 0.1],
    ],
    'steel',
    [-0.3, 1.205, -1.4],
    'y',
    { seg: 12, detail: true },
  );
  // Long-handled tools clipped upright against the cab: scoop, rake and tongs.
  k.box(0.52, 0.05, 0.05, 'white', [-0.26, 1.3, -0.95]);
  for (const [i, x] of [-0.46, -0.34, -0.22, -0.1].entries()) {
    k.tube([[x, 0.88, -0.99], [x, 1.62 + (i % 2) * 0.09, -0.98]], 0.011, i % 2 ? 'alloy' : 'steel', { sides: 7 });
    k.box(0.026, 0.09, 0.026, 'yellow', [x, 1.5 + (i % 2) * 0.09, -0.98], { detail: true });
  }
  k.box(0.09, 0.11, 0.03, 'alloy', [-0.46, 1.66, -0.98], { rot: [0.3, 0, 0], detail: true });
  k.box(0.13, 0.03, 0.03, 'alloy', [-0.22, 1.63, -0.98], { detail: true });
  // Stowed six-axis arm along the right rail.
  const arm: Vec3[] = [
    [-0.5, 0.88, -1.6],
    [-0.5, 1.24, -1.6],
    [-0.5, 1.3, -0.98],
  ];
  k.tube(arm, 0.036, 'white', { corner: 0.05, sides: 10 });
  for (const p of arm) {
    k.turned(
      [
        [0, -0.06],
        [0.05, -0.06],
        [0.058, -0.045],
        [0.058, 0.045],
        [0.05, 0.06],
        [0, 0.06],
      ],
      'dark',
      p,
      'x',
      { seg: 14 },
    );
  }
  // Tail lamps' housing.
  k.box(1.02, 0.05, 0.03, 'dark', [0, 0.76, -1.665]);
  k.art('hazard', 0.24, [0, 0.834, -1.688], [0, Math.PI, 0]);
}

export interface CrewVehicle extends DrivableVehicle {
  /** Fine parts to hide at distance. */
  detail: THREE.Object3D[];
}

/** The vehicle itself; the site asset and `createLtvVehicle` share it. */
export function buildCrewVehicle(kit: RoverKit, suit: SuitMaterials): CrewVehicle {
  const k = kit;
  crewChassis(k);
  wheelArms(k);
  crewCab(k);
  crewCockpit(k);
  cargoBed(k);
  bothSides((s) => addCrew(k, suit, 'sit', [s * SEAT.x, SEAT.y, SEAT.z]));

  const brake = new THREE.MeshStandardMaterial({ color: 0x2a0806, roughness: 0.4, emissive: 0xff2a18, emissiveIntensity: 0.4 });
  for (const x of [-0.36, 0.36]) {
    const tail = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.03), brake);
    tail.position.set(x, 0.76, -1.695);
    tail.rotation.y = Math.PI;
    k.b.add(tail, { cast: false });
  }

  const wheel = cableWheel(k, RADIUS, WHEEL_WIDTH);
  const rig = new WheelRig(k, { wheels: WHEELS, wheel, upright: crewUpright(k) });
  k.b.attach(rig.object);

  const { root, detail } = k.b.build();
  weather(root, k.materials.body, { dustTop: 1.5, dust: 0.7, voxel: 0.05 });

  const { lamp } = k.materials;
  let lastRoll = 0;
  let lastStep = 0;
  let braking = 0;
  return {
    object: root,
    detail,
    wheels: WHEELS,
    wheelRadius: RADIUS,
    driverEye: V(SEAT.x, SEAT.y + 0.93, SEAT.z + 0.17),
    setPose(roll, travel, steerFront, steerRear) {
      rig.pose(roll, travel, steerFront, steerRear);
      // Brake lights: on while the wheels are losing speed.
      const step = Math.abs(roll[0] - lastRoll);
      braking += ((step < lastStep * 0.992 && lastStep > 1e-4 ? 1 : 0) - braking) * 0.2;
      brake.emissiveIntensity = 0.4 + braking * 3;
      lastRoll = roll[0];
      lastStep = step;
    },
    setHeadlights(on) {
      lamp.emissiveIntensity = on ? LAMP_GLOW : 0.05;
    },
  };
}

/**
 * Stand-alone crewed rover for the driving mode: two seated astronauts, animated wheels and lamps.
 * `setHeadlights` lights the lenses only; what they throw on the ground is up to the caller.
 */
export function createLtvVehicle(lowPower: boolean): DrivableVehicle {
  const kit = new RoverKit(new PartBuilder('ltv-vehicle'), roverMaterials(), lowPower);
  const vehicle = buildCrewVehicle(kit, suitMaterials());
  vehicle.object.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = mesh.userData.cast !== false;
    mesh.receiveShadow = true;
  });
  return vehicle;
}

// ---------------------------------------------------------------------------
// Open two-seater, after Lunar Outpost's Pegasus (no published size; scaled to its crew)

const OPEN = { radius: 0.45, width: 0.27, halfTrack: 0.98, front: 1.06, rear: -1.3, seatY: 0.86, seatZ: -0.05 };

function openWheelStation(k: RoverKit, s: number, e: number, wheel: THREE.BufferGeometry) {
  const { radius, width, halfTrack, front, rear } = OPEN;
  const x = s * halfTrack;
  const z = e > 0 ? front : rear;
  k.put(wheel.clone(), k.materials.body, { at: [x, radius - 0.02, z], rot: [0.4 * e + s, s < 0 ? Math.PI : 0, 0] });
  const hub = s * (halfTrack - width / 2 - 0.04);
  k.turned(
    [
      [0, -0.09],
      [0.08, -0.09],
      [0.1, -0.06],
      [0.1, 0.06],
      [0.07, 0.09],
      [0, 0.09],
    ],
    'dark',
    [hub, radius, z],
    'x',
  );
  k.beam([[hub, radius - 0.15, z], [hub, radius + 0.17, z]], 0.05, 0.08, 'alloy', { up: [0, 0, 1] });
  // Double wishbones, coil-over and track rod.
  for (const [chassis, knuckle] of [
    [0.44, radius - 0.13],
    [0.68, radius + 0.15],
  ]) {
    for (const dz of [-0.17, 0.17]) k.tube([[s * 0.4, chassis, z + dz], [hub, knuckle, z]], 0.017, 'alloy', { sides: 8 });
  }
  k.tube([[hub, radius - 0.08, z + 0.05], [s * 0.45, 0.84, z + 0.05]], 0.016, 'steel', { sides: 8 });
  k.tube([[hub - s * 0.05, radius - 0.02, z + 0.05], [s * 0.55, 0.7, z + 0.05]], 0.034, 'copper', { sides: 10 });
  k.tube([[s * 0.38, 0.56, z - 0.24], [hub, radius, z - 0.14]], 0.011, 'steel', { sides: 6, detail: true });
  // Angular fender with copper trim and a marker lamp.
  const R = radius + 0.06;
  const outline: Vec3[] = [-1.45, -0.85, -0.25, 0.35, 0.95, 1.45].map((a) => [x, radius + Math.cos(a) * R, z + Math.sin(a) * R]);
  k.beam(outline, width + 0.07, 0.014, 'alloy', { bevel: 0.004 });
  const rim = outline.map(([, y, dz]): Vec3 => [x + s * (width / 2 + 0.035), y - 0.012, dz]);
  k.beam(rim, 0.016, 0.055, 'copper', { bevel: 0.005 });
  k.beam([[hub, radius + 0.16, z], [hub + s * 0.02, radius + R + 0.004, z], [x, radius + R + 0.012, z]], 0.06, 0.018, 'steel', { up: [0, 0, 1] });
  k.box(width + 0.09, 0.05, 0.05, 'copper', [x, radius + 0.08, z + e * (R + 0.005)]);
  k.glow('amber', width * 0.7, 0.016, [x, radius + 0.085, z + e * (R + 0.044)], [0, e > 0 ? 0 : Math.PI, 0]);
}

/** Lattice seat with a high back, sized for a suited occupant. */
function latticeSeat(k: RoverKit, x: number) {
  const { seatY: y, seatZ: z } = OPEN;
  k.box(0.46, 0.05, 0.44, 'fabric', [x, y - 0.03, z + 0.02], { bevel: 0.02 });
  k.box(0.5, 0.03, 0.47, 'alloy', [x, y - 0.07, z + 0.02]);
  k.box(0.52, 0.86, 0.026, 'grille', [x, y + 0.46, z - 0.49], { rot: [-0.1, 0, 0] });
  k.tube([[x - 0.2, y - 0.09, z - 0.1], [x - 0.27, y - 0.09, z - 0.42], [x - 0.27, y + 0.95, z - 0.53], [x + 0.27, y + 0.95, z - 0.53], [x + 0.27, y - 0.09, z - 0.42], [x + 0.2, y - 0.09, z - 0.1]], 0.02, 'white', { corner: 0.1, sides: 7 });
  k.box(0.4, 0.12, 0.05, 'fabric', [x, y + 0.82, z - 0.5], { rot: [-0.1, 0, 0], bevel: 0.02 });
  // Harness hanging from the shoulder bar, buckled over the seat pan.
  bothSides((s) => k.beam([[x + s * 0.12, y + 0.78, z - 0.49], [x + s * 0.13, y + 0.2, z - 0.42], [x + s * 0.09, y + 0.004, z - 0.12]], 0.035, 0.006, 'dark', { corner: 0.08, detail: true }));
  // Pedestal down to the floor pan.
  k.box(0.34, 0.29, 0.32, 'dark', [x, y - 0.225, z + 0.02]);
}

function openNose(k: RoverKit) {
  // Wedge hood over a triangle-lattice grille.
  const v: Vec3[] = [];
  bothSides((s) => v.push([s * 0.5, 0.5, 1.3], [s * 0.52, 0.94, 1.4], [s * 0.78, 1, 0.96], [s * 0.7, 0.5, 0.86], [s * 0.7, 1.04, 0.72], [s * 0.7, 0.5, 0.72]));
  const faces = [
    [0, 1, 7, 6],
    [1, 2, 4, 10, 8, 7],
    [0, 3, 2, 1],
    [6, 7, 8, 9],
    [2, 3, 5, 4],
    [8, 10, 11, 9],
    [0, 6, 9, 11, 5, 3],
  ];
  k.shell(v, faces, [0, 0.75, 1], 'white');
  // Hood: work-surface pad, joint strips, lift handle and a docking target.
  k.box(0.94, 0.02, 0.44, 'dark', [0, 1.018, 1.02], { rot: [0.14, 0, 0], bevel: 0.006 });
  bothSides((s) => {
    k.beam([[s * 0.52, 0.945, 1.4], [s * 0.78, 1.004, 0.96], [s * 0.7, 1.044, 0.72]], 0.02, 0.02, 'alloy');
    k.bolts([s * 0.62, 1.0, 1.18], [s * 0.7, 1.032, 0.8], [0, 1, 0], 5);
    k.tube([[s * 0.3, 0.945, 1.32], [s * 0.3, 1.0, 1.32], [s * 0.12, 1.0, 1.32], [s * 0.12, 0.945, 1.32]], 0.009, 'yellow', { corner: 0.02, sides: 6 });
  });
  k.box(0.86, 0.34, 0.02, 'grille', [0, 0.71, 1.362], { rot: [-0.22, 0, 0] });
  k.beam([[-0.8, 1.012, 0.94], [-0.53, 0.955, 1.42], [0.53, 0.955, 1.42], [0.8, 1.012, 0.94]], 0.05, 0.05, 'white', { bevel: 0.01 });
  k.glow('lamp', 1, 0.022, [0, 0.96, 1.46]);
  bothSides((s) => k.beam([[s * 0.515, 0.92, 1.42], [s * 0.5, 0.48, 1.32]], 0.03, 0.03, 'copper', { up: [0, 0, 1] }));
  k.beam([[-0.62, 0.46, 1.36], [0.62, 0.46, 1.36]], 0.07, 0.07, 'steel', { bevel: 0.015 });
  k.glow('cool', 0.2, 0.03, [0, 0.46, 1.41]);
  k.art('ltv2', 0.3, [0, 0.885, 1.41], [-0.22, 0, 0]);
  k.bolts([-0.46, 0.52, 1.312], [0.46, 0.52, 1.312], [0, 0, 1], 7);
}

/** Tall equipment pod behind the seats: radiator sides, roof light bar, ribbed deployable dish. */
function equipmentPod(k: RoverKit) {
  const v: Vec3[] = [];
  bothSides((s) => v.push([s * 0.72, 0.8, -0.66], [s * 0.62, 2, -0.78], [s * 0.62, 2, -1.2], [s * 0.74, 1.3, -1.56], [s * 0.72, 0.8, -1.56]));
  const faces = [
    [0, 1, 6, 5],
    [1, 2, 7, 6],
    [2, 3, 8, 7],
    [3, 4, 9, 8],
    [0, 4, 3, 2, 1],
    [5, 6, 7, 8, 9],
    [0, 5, 9, 4],
  ];
  k.shell(v, faces, [0, 1.4, -1.1], 'white');
  // Rolled edges where the folded panels meet.
  bothSides((s) => {
    k.beam([[s * 0.72, 0.8, -0.66], [s * 0.62, 2, -0.78], [s * 0.62, 2, -1.2], [s * 0.74, 1.3, -1.56], [s * 0.72, 0.8, -1.56]], 0.03, 0.03, 'white', { bevel: 0.008 });
    k.art('flagStripes', 0.17, [s * 0.742, 1.02, -1.2], [0, (s * Math.PI) / 2, 0]);
    k.seam([[s * 0.722, 0.82, -0.9], [s * 0.722, 1.0, -0.9], [s * 0.722, 1.0, -1.54]], [s, 0, 0]);
    k.tube([[s * 0.74, 0.98, -0.62], [s * 0.86, 1.02, -0.62], [s * 0.88, 1.02, -1.5], [s * 0.76, 0.98, -1.5]], 0.015, 'copper', { corner: 0.05, sides: 8 });
  });
  k.box(1.12, 0.62, 0.014, 'radiator', [0, 1.655, -1.392], { rot: [0.474, 0, 0], bevel: 0.004 });
  k.beam([[-0.63, 2.02, -0.8], [0.63, 2.02, -0.8]], 0.07, 0.06, 'alloy', { bevel: 0.014 });
  k.glow('lamp', 1.1, 0.02, [0, 2.02, -0.75]);
  k.box(1.1, 0.4, 0.02, 'dark', [0, 1.05, -1.57]);
  for (const x of [-0.27, 0.27]) {
    k.box(0.48, 0.34, 0.02, 'white', [x, 1.05, -1.582], { bevel: 0.008 });
    k.tube([[x - 0.07, 1.13, -1.592], [x - 0.07, 1.13, -1.62], [x + 0.07, 1.13, -1.62], [x + 0.07, 1.13, -1.592]], 0.008, 'yellow', { corner: 0.015, sides: 6, detail: true });
  }
  for (const x of [-0.5, 0.5]) k.glow('marker', 0.1, 0.03, [x, 0.82, -1.578], [0, Math.PI, 0]);
  ribbedDish(k, [0.18, 1.99, -1.02]);
  k.tube([[-0.62, 1.98, -1], [-0.86, 1.98, -1], [-0.86, 2.2, -1]], 0.008, 'alloy', { corner: 0.03, sides: 6 });
}

/** Umbrella antenna: ribs with mesh gores between them, on a slim mast. */
function ribbedDish(k: RoverKit, base: Vec3) {
  const [x, y, z] = base;
  k.tube([[x, y, z], [x, y + 0.42, z]], 0.015, 'alloy', { sides: 8 });
  const dish = bakePart(k, (d) => {
    const bowl: [number, number][] = [];
    for (let i = 0; i <= 6; i++) bowl.push([0.03 + (i / 6) * 0.31, 0.12 * (i / 6) ** 2]);
    d.turned(bowl, 'fabric', [0, 0, 0], 'y', { seg: 14, smooth: true });
    d.turned([...bowl].reverse().map(([r, h]): [number, number] => [r, h + 0.004]), 'fabric', [0, 0, 0], 'y', { seg: 14, smooth: true });
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * TAU;
      d.tube([[Math.sin(a) * 0.03, 0, Math.cos(a) * 0.03], [Math.sin(a) * 0.19, 0.03, Math.cos(a) * 0.19], [Math.sin(a) * 0.345, 0.12, Math.cos(a) * 0.345]], 0.004, 'steel', { sides: 4 });
    }
    d.tube([[0, 0, 0], [0, 0.17, 0]], 0.008, 'dark', { sides: 6 });
    d.turned(
      [
        [0.02, 0.15],
        [0.028, 0.19],
        [0, 0.19],
      ],
      'white',
      [0, 0, 0],
      'y',
      { seg: 10 },
    );
  });
  k.put(dish, k.materials.body, { at: [x, y + 0.45, z], rot: [1.15, 0.5, 0] });
  k.box(0.06, 0.08, 0.06, 'dark', [x, y + 0.42, z]);
}

/** Parked two-seater with its solar wings out. Static, so its wheels merge into the body. */
function openVehicle(k: RoverKit) {
  const wheel = wovenWheel(k, OPEN.radius, OPEN.width);
  bothSides((s) => {
    openWheelStation(k, s, 1, wheel);
    openWheelStation(k, s, -1, wheel);
    latticeSeat(k, s * 0.36);
    // Body sides, sills and copper rails.
    k.beam([[s * 0.62, 0.5, -1.5], [s * 0.62, 0.5, 0.95]], 0.09, 0.14, 'alloy', { bevel: 0.02 });
    k.plate([[-0.75, 0.52], [0.72, 0.52], [0.72, 0.98], [0.34, 0.72], [-0.36, 0.7], [-0.68, 1.02], [-0.75, 1.02]], 0.02, 'alloy', { at: [s * 0.69, 0, 0], rot: [0, -Math.PI / 2, 0] });
    k.beam([[s * 0.705, 1.0, 0.72], [s * 0.705, 0.735, 0.34], [s * 0.705, 0.715, -0.36], [s * 0.705, 1.03, -0.68]], 0.022, 0.03, 'copper', { bevel: 0.006 });
    solarWing(k, s);
    // Side skin: battery hatch, vent, fasteners and step.
    k.box(0.02, 0.15, 0.5, 'white', [s * 0.7, 0.61, 0.02], { bevel: 0.006 });
    k.bolts([s * 0.712, 0.665, -0.2], [s * 0.712, 0.665, 0.24], [s, 0, 0], 5);
    k.box(0.018, 0.1, 0.2, 'grille', [s * 0.7, 0.76, 0.55], { bevel: 0.004 });
    k.bolts([s * 0.702, 0.55, -0.7], [s * 0.702, 0.55, 0.68], [s, 0, 0], 12);
    k.art('caution', 0.11, [s * 0.703, 0.84, -0.6], [0, (s * Math.PI) / 2, 0]);
    k.box(0.17, 0.025, 0.42, 'grille', [s * 0.725, 0.42, 0.05]);
    k.box(0.02, 0.36, 0.3, 'white', [s * 0.695, 1.32, -1.28], { rot: [0, 0, s * 0.085], bevel: 0.006 });
    k.bolts([s * 0.72, 1.16, -1.41], [s * 0.72, 1.16, -1.15], [s, 0, 0], 4);
  });
  wheel.dispose();
  k.box(1.28, 0.05, 2.4, 'dark', [0, 0.47, -0.3], { cell: 0.3 });
  k.box(0.8, 0.16, 1.5, 'silverFoil', [0, 0.38, -0.2], { bevel: 0.03, cell: 0.2 });
  for (const x of [-0.36, 0.36]) k.box(0.46, 0.02, 0.5, 'grille', [x, 0.51, 0.45]);
  openNose(k);
  equipmentPod(k);
  // Shared console between the seats and the dash displays.
  k.box(0.16, 0.36, 0.62, 'white', [0, 0.72, 0.12], { bevel: 0.03 });
  k.tube([[0, 0.9, 0.3], [0, 1.02, 0.34]], 0.016, 'rubber', { sides: 8 });
  k.box(0.05, 0.05, 0.1, 'dark', [0, 1.04, 0.35], { bevel: 0.012 });
  for (const x of [-0.36, 0.36]) {
    k.beam([[x, 1, 0.86], [x, 1.16, 0.76]], 0.04, 0.03, 'alloy', { up: [0, 0, 1] });
    k.box(0.3, 0.2, 0.035, 'white', [x, 1.22, 0.73], { rot: [0.5, 0, 0], bevel: 0.01 });
    k.glow('display', 0.25, 0.13, [x, 1.235, 0.703], [-0.5, Math.PI, 0]);
  }
}

function solarWing(k: RoverKit, s: number) {
  const tilt = s * 0.52;
  const reach = 0.86;
  const root: Vec3 = [s * 0.75, 1.28, -1.08];
  const mid: Vec3 = [root[0] + (s * Math.cos(tilt) * reach) / 2, root[1] + (Math.abs(Math.sin(tilt)) * reach) / 2, root[2]];
  k.box(reach, 0.024, 1.35, 'white', mid, { rot: [0, 0, tilt], bevel: 0.006 });
  const lift = 0.016;
  for (const face of [1, -1]) {
    for (const z of [-0.33, 0.33]) {
      const at: Vec3 = [mid[0] - Math.sin(tilt) * lift * face, mid[1] + Math.cos(tilt) * lift * face, mid[2] + z];
      k.box(reach - 0.05, 0.006, 0.62, 'solar', at, { rot: [0, 0, tilt], bevel: 0.001 });
    }
  }
  k.tube([[root[0], root[1], root[2] - 0.5], [root[0], root[1], root[2] + 0.5]], 0.018, 'alloy', { sides: 8 });
  for (const z of [-0.4, 0.4]) k.tube([[s * 0.73, 0.95, root[2] + z], [mid[0], mid[1] - 0.02, root[2] + z]], 0.01, 'alloy', { sides: 6 });
}

// ---------------------------------------------------------------------------
// Site

/** Where the open vehicle is parked, clear of the drive loop. */
const PARKED = { x: 0.6, z: -6.4, yaw: 0.62 };

export function ltv(ctx: ModelContext): BuiltModel {
  const b = new PartBuilder('ltv');
  const materials = roverMaterials();
  const suit = suitMaterials();

  const crewed = b.child('ltv-crewed');
  const vehicle = buildCrewVehicle(new RoverKit(crewed, materials, ctx.lowPower), suit);
  proxyBox(crewed, 2.4, 2.6, 4, 0, 1.3, 0);
  const pool = lightPool(0xfff1dc, 1.9, 3.4, 0.16);
  pool.position.set(0, 0.05, 5);
  vehicle.object.add(pool);

  const parked = b.child('ltv-parked');
  const kit = new RoverKit(parked, materials, ctx.lowPower);
  openVehicle(kit);
  proxyBox(parked, 3, 2.2, 3.4, 0, 1.1, -0.1);

  // One crew member unloading at the tailgate.
  addCrew(kit, suit, 'work', [0.12, 0, -2.2], 0);
  proxyCyl(parked, 0.5, 1.9, 0, 0.12, -2.2);
  parked.root.position.set(PARKED.x, ctx.groundLocal(PARKED.x, PARKED.z), PARKED.z);
  parked.root.rotation.y = PARKED.yaw;

  const route = new DriveRoute(figureEight(12.5, 0.28));
  const lanes = [HALF_TRACK, -HALF_TRACK].map((x) => ({ x, z: AXLE, width: WHEEL_WIDTH }));
  b.attach(wheelTracks(ctx, route, lanes));
  // The way the open vehicle came in.
  const arrival = new DriveRoute((s) => {
    const back = (1 - s) * 11;
    const yaw = PARKED.yaw - back * 0.03;
    return { x: PARKED.x - Math.sin(yaw) * back, z: PARKED.z - Math.cos(yaw) * back };
  }, false);
  b.attach(wheelTracks(ctx, arrival, [OPEN.halfTrack, -OPEN.halfTrack].map((x) => ({ x, z: OPEN.front, width: OPEN.width }))));
  const spray = new WheelSpray(ctx.lowPower ? 80 : 240, 0.014);
  b.attach(spray.object);

  const driver = new SiteDriver(vehicle, ctx, route, {
    speed: 1.9,
    accel: 0.45,
    stops: [
      { at: 0, hold: 16 },
      { at: 0.5, hold: 9 },
    ],
  });

  const built = b.build();
  weather(parked.root, materials.body, { dustTop: 1.4, dust: 0.75, voxel: 0.05 });
  return {
    root: built.root,
    detail: [...vehicle.detail, ...built.detail],
    radius: 13,
    update(_t, dt) {
      driver.update(dt);
      spray.update(dt, vehicle, driver.speed);
    },
  };
}
