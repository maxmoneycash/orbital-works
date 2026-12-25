import * as THREE from 'three';
import { PartBuilder } from '../build';
import { lightPool, proxyBox } from './common';
import type { Vec2, Vec3 } from './hardsurface';
import { bothSides, dustPart, roverMaterials, RoverKit, weather } from './tex-rovers';
import type { BuiltModel, ModelContext } from './types';
import {
  bakePart,
  DriveRoute,
  figureEight,
  SiteDriver,
  slatWheel,
  WheelRig,
  WheelSpray,
  wheelSpots,
  wheelTracks,
  type Steerable,
  type SuspensionLink,
} from './vehicle';

// Pressurised rover after the JAXA/Toyota Lunar Cruiser: 6.4 m long, 4.8 m over its equipment, 3.2 m
// track and a 3.81 m wheelbase on six wheels.

const RADIUS = 0.62;
const WHEEL_WIDTH = 0.5;
const HALF_TRACK = 1.6;
const AXLE = 1.905;
const WHEELS = wheelSpots(HALF_TRACK, [AXLE, 0, -AXLE], RADIUS);

const mirrored = ([x, y, z]: Vec3, s: number): Vec3 => [x * s, y, z];

/** Half cross-sections of the cabin behind the cockpit, rear to front: ridge, roof edge, chine, sill. */
const SECTIONS: { z: number; points: [Vec2, Vec2, Vec2, Vec2] }[] = [
  { z: -3.02, points: [[0.6, 3.36], [1.08, 3.24], [1.58, 2.56], [1.32, 2.24]] },
  { z: -2.86, points: [[0.68, 3.54], [1.24, 3.4], [1.78, 2.5], [1.44, 2.08]] },
  { z: -1.46, points: [[0.7, 3.66], [1.27, 3.52], [1.8, 2.5], [1.44, 2.08]] },
  { z: -1.16, points: [[0.7, 3.66], [1.23, 3.52], [1.77, 2.84], [1.42, 2.08]] },
  { z: 0.55, points: [[0.72, 3.82], [1.25, 3.66], [1.8, 2.8], [1.42, 2.08]] },
];

/** Cockpit corners on the left side. */
const NOSE = {
  roof: [0.6, 3.8, 1.7],
  shoulder: [1.16, 3.62, 1.5],
  windowTop: [0.95, 3.32, 2.62],
  windowSide: [1.64, 2.92, 1.88],
  windowBottom: [0.88, 2.42, 2.94],
  skirt: [1, 2.06, 2.88],
  sill: [1.4, 2.06, 1.9],
} satisfies Record<string, Vec3>;

/** Folded white pressure-shell panels, in the order they are plated from tail to nose. */
function cabinShell(k: RoverKit) {
  const at = (i: number, j: number, s: number): Vec3 => [SECTIONS[i].points[j][0] * s, SECTIONS[i].points[j][1], SECTIONS[i].z];
  const centre: Vec3 = [0, 2.8, 0];
  const panel = (corners: Vec3[]) => k.shell(corners, [corners.map((_, i) => i)], centre, 'white');
  const last = SECTIONS.length - 1;
  for (let i = 0; i < last; i++) {
    panel([at(i, 0, 1), at(i + 1, 0, 1), at(i + 1, 0, -1), at(i, 0, -1)]);
    bothSides((s) => {
      for (let j = 0; j < 3; j++) panel([at(i, j, s), at(i + 1, j, s), at(i + 1, j + 1, s), at(i, j + 1, s)]);
    });
  }
  panel([0, 1, 2, 3].map((j) => at(0, j, 1)).concat([3, 2, 1, 0].map((j) => at(0, j, -1))));

  const { roof, shoulder, windowTop, windowSide, windowBottom, skirt, sill } = NOSE;
  panel([at(last, 0, 1), at(last, 0, -1), mirrored(roof, -1), roof]);
  panel([roof, mirrored(roof, -1), mirrored(windowTop, -1), windowTop]);
  panel([windowBottom, mirrored(windowBottom, -1), mirrored(skirt, -1), skirt]);
  bothSides((s) => {
    const m = (p: Vec3) => mirrored(p, s);
    panel([at(last, 0, s), at(last, 1, s), m(shoulder), m(roof)]);
    panel([m(roof), m(shoulder), m(windowTop)]);
    panel([m(shoulder), m(windowSide), m(windowTop)]);
    panel([at(last, 1, s), m(windowSide), m(shoulder)]);
    panel([at(last, 1, s), at(last, 2, s), m(windowSide)]);
    panel([m(windowSide), m(windowBottom), m(skirt), m(sill)]);
    panel([m(windowSide), m(sill), at(last, 3, s), at(last, 2, s)]);
    // Joint strips and fasteners along the panel breaks.
    const flank: Vec3 = [s, 0.45, 0];
    k.seam([at(last, 1, s), at(last, 2, s)], flank);
    k.seam([at(last, 1, s), m(windowSide)], flank);
    k.seam([at(3, 1, s), at(3, 2, s)], flank);
    k.seam([at(2, 1, s), at(2, 2, s)], flank);
    for (let i = 1; i < last; i++) k.seam([at(i, 1, s), at(i + 1, 1, s)], [s * 0.5, 1, 0]);
    // Rolled edges where the folded panels meet, so every crease catches a line of light.
    const edge = (a: Vec3, b: Vec3) => k.tube([a, b], 0.016, 'white', { sides: 6 });
    for (let i = 0; i <= last; i++) {
      for (let j = 0; j < 3; j++) edge(at(i, j, s), at(i, j + 1, s));
      if (i < last) for (let j = 0; j < 3; j++) edge(at(i, j, s), at(i + 1, j, s));
    }
    edge(at(last, 0, s), m(roof));
    edge(m(roof), m(windowTop));
    edge(m(shoulder), m(windowTop));
    edge(at(last, 1, s), m(windowSide));
    edge(at(last, 2, s), m(windowSide));
    edge(m(windowSide), m(sill));
    edge(m(windowBottom), m(skirt));
    const bolt = (a: Vec3, b: Vec3, n: number, inset: number) =>
      k.bolts([a[0], a[1] - inset * 0.5, a[2] - inset], [b[0], b[1] + inset * 0.6, b[2] - inset], [s, 0.5, 0], n, 0.011);
    bolt(at(last, 1, s), at(last, 2, s), 6, 0.05);
    bolt(at(3, 1, s), at(3, 2, s), 5, -0.05);
    bolt(at(1, 1, s), at(1, 2, s), 6, -0.05);
    k.decal('flagDisc', 0.27, [at(last, 1, s), at(last, 2, s), m(windowSide)], [0.8, 0.85, 1]);
    k.decal('cruiser', 1.15, [at(3, 1, s), at(3, 2, s), at(last, 1, s)], [0.2, 0.42, 0.5]);
    k.decal('caution', 0.16, [at(1, 1, s), at(1, 2, s), at(2, 1, s)], [0.25, 0.55, 0.2]);
    // Access covers and a flank radiator on the two cabin modules.
    k.cover(0.62, 0.5, 0.02, 'white', [at(1, 1, s), at(1, 2, s), at(2, 1, s)], [0.12, 0.36, 0.42]);
    k.cover(0.5, 0.56, 0.02, 'white', [at(1, 1, s), at(1, 2, s), at(2, 1, s)], [0.3, 0.3, 0.12]);
    k.cover(0.3, 0.12, 0.05, 'grille', [at(1, 1, s), at(1, 2, s), at(2, 1, s)], [0.08, 0.62, 0.3]);
    k.cover(0.62, 0.34, 0.02, 'white', [at(3, 1, s), at(3, 2, s), at(last, 1, s)], [0.0, 0.68, 0.32]);
    // Air-side service port recessed into the flank.
    k.box(0.05, 0.16, 0.22, 'dark', [s * 1.7, 2.94, 0.32], { rot: [0, 0, s * 0.57] });
    k.turned(
      [
        [0.05, 0],
        [0.05, 0.05],
        [0.03, 0.05],
        [0.03, 0.03],
        [0, 0.03],
      ],
      'alloy',
      [s * 1.7, 2.95, 0.32],
      'x',
      { detail: true, seg: 14 },
    );
  });
}

/** Wrap-round windscreen with its frame, and the dim cockpit seen through it. */
function windscreen(k: RoverKit, glass: THREE.Material) {
  const { windowTop: t, windowSide: w, windowBottom: b } = NOSE;
  const inset = (p: Vec3): Vec3 => [p[0] * 0.985, p[1], p[2] - 0.035];
  const pane = (corners: Vec3[]) => {
    const b2 = new PartBuilder();
    new RoverKit(b2, k.materials, k.low).shell(corners, [corners.map((_, i) => i)], [0, 2.8, 0], 'lens');
    b2.build().root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) k.b.add(new THREE.Mesh((o as THREE.Mesh).geometry, glass), { cast: false });
    });
  };
  pane([inset(t), mirrored(inset(t), -1), mirrored(inset(b), -1), inset(b)]);
  bothSides((s) => {
    const m = (p: Vec3) => mirrored(p, s);
    pane([m(inset(t)), m(inset(w)), m(inset(b))]);
    k.beam([m(t), m(b)], 0.035, 0.06, 'copper', { up: [0, 0, 1], bevel: 0.01 });
    k.beam([m(t), m(w)], 0.06, 0.07, 'white', { up: [s * 0.6, 0, 1], bevel: 0.016 });
    k.beam([m(w), m(b)], 0.06, 0.07, 'white', { up: [s * 0.6, 0, 1], bevel: 0.016 });
    // Seats and occupants' consoles.
    k.box(0.5, 0.12, 0.5, 'fabric', [s * 0.5, 2.42, 1.45], { bevel: 0.03 });
    k.box(0.3, 0.17, 0.3, 'dark', [s * 0.5, 2.29, 1.45], { bevel: 0 });
    k.box(0.5, 0.72, 0.14, 'fabric', [s * 0.5, 2.8, 1.18], { rot: [-0.14, 0, 0], bevel: 0.04 });
    k.box(0.28, 0.2, 0.1, 'fabric', [s * 0.5, 3.24, 1.1], { rot: [-0.14, 0, 0], bevel: 0.03 });
    k.glow('display', 0.42, 0.2, [s * 0.5, 2.68, 2.24], [-0.5, Math.PI, 0]);
    k.tube([[s * 0.62, 2.46, 2.5], [s * 0.72, 2.8, 2.2], [s * 0.72, 3.3, 1.9]], 0.022, 'copper', { corner: 0.12 });
  });
  k.beam([[-0.95, t[1], t[2]], [0.95, t[1], t[2]]], 0.06, 0.07, 'white', { bevel: 0.016 });
  k.beam([[-0.88, b[1], b[2]], [0.88, b[1], b[2]]], 0.06, 0.07, 'white', { bevel: 0.016 });
  k.box(1.7, 0.1, 0.62, 'dark', [0, 2.5, 2.42], { rot: [0.18, 0, 0], bevel: 0.03 });
  k.box(1.9, 0.05, 2, 'dark', [0, 2.2, 1.7]);
  k.box(2.3, 1.3, 0.05, 'fabric', [0, 2.95, 0.62]);
  k.box(0.8, 1.15, 0.03, 'dark', [0, 2.86, 0.66], { bevel: 0.01 });
}

/** Round lamp: shell, bezel and four LED lenses, facing +Z. */
function quadLamp(k: RoverKit, at: Vec3, r: number, depth: number, shell: 'white' | 'alloy' | 'dark') {
  k.turned(
    [
      [0, -depth],
      [r * 0.5, -depth * 0.92],
      [r * 0.86, -depth * 0.55],
      [r, -0.05],
      [r, 0.02],
      [r * 0.9, 0.035],
      [r * 0.84, 0.02],
      [r * 0.82, -0.03],
    ],
    shell,
    at,
    'z',
    { seg: 28 },
  );
  k.turned(
    [
      [r * 0.82, -0.028],
      [0, -0.028],
    ],
    'lens',
    at,
    'z',
    { seg: 24 },
  );
  for (const [x, y] of [
    [-1, -1],
    [-1, 1],
    [1, -1],
    [1, 1],
  ]) {
    const c: Vec3 = [at[0] + x * r * 0.35, at[1] + y * r * 0.35, at[2] - 0.026];
    k.turned(
      [
        [r * 0.27, 0],
        [r * 0.27, 0.018],
        [r * 0.2, 0.012],
      ],
      'steel',
      c,
      'z',
      { seg: 14, detail: true },
    );
    const lens = new THREE.Mesh(new THREE.CircleGeometry(r * 0.2, k.seg(14)), k.materials.lamp);
    lens.position.set(c[0], c[1], c[2] + 0.01);
    k.b.add(lens, { cast: false });
  }
}

/** Brow lamps, sensor turret, cupolas, radiators and antennas. */
function roofEquipment(k: RoverKit) {
  bothSides((s) => {
    quadLamp(k, [s * 0.99, 3.6, 2.42], 0.17, 0.62, 'white');
    quadLamp(k, [s * 1.38, 3.36, 2.12], 0.17, 0.62, 'white');
    k.box(0.92, 0.03, 1.36, 'radiator', [s * 0.36, 3.73, -0.32], { rot: [-0.093, 0, 0], bevel: 0.006 });
    k.tube([[s * 1.02, 3.5, -2.7], [s * 1.02, 3.62, -2.7], [s * 1.04, 3.72, -1.6], [s * 1.04, 3.56, -1.6]], 0.016, 'alloy', { corner: 0.06 });
  });
  // Forward sensor turret.
  const turret: Vec3[] = [];
  bothSides((s) =>
    turret.push([s * 0.5, 3.6, 2.2], [s * 0.42, 4.02, 2.06], [s * 0.42, 4.08, 1.5], [s * 0.5, 3.74, 1.36]),
  );
  k.shell(turret, [[0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [0, 3, 2, 1], [4, 5, 6, 7]], [0, 3.8, 1.8], 'white');
  k.box(0.7, 0.2, 0.05, 'dark', [0, 3.83, 2.135], { rot: [-0.32, 0, 0], bevel: 0.012 });
  for (const x of [-0.2, 0, 0.2]) {
    k.turned(
      [
        [0.055, 0],
        [0.055, 0.03],
        [0.04, 0.03],
        [0.034, 0.012],
        [0, 0.012],
      ],
      'steel',
      [x, 3.825, 2.155],
      'z',
      { seg: 16, detail: true },
    );
  }
  radome(k, [0, 4.02, 1.78], 0.35, 0.3);
  // Docking camera above the windscreen.
  k.box(0.26, 0.22, 0.24, 'white', [0, 3.47, 2.56], { rot: [0.25, 0, 0], bevel: 0.03 });
  k.box(0.17, 0.14, 0.03, 'lens', [0, 3.455, 2.685], { rot: [0.25, 0, 0], bevel: 0.01 });
  radome(k, [0, 3.52, -2.2], 0.5, 0.42);
  // Omni posts and the gimballed high-gain dish.
  for (const [x, z, h] of [
    [0.92, -2.62, 0.62],
    [-0.86, -1.02, 0.24],
    [0.94, 0.7, 0.16],
  ]) {
    k.turned(
      [
        [0.085, -0.12],
        [0.085, 0.03],
        [0.055, 0.045],
        [0.055, h - 0.03],
        [0.04, h],
        [0, h],
      ],
      'white',
      [x, 3.56, z],
    );
  }
  highGain(k, [-0.82, 3.5, -2.45]);
}

/** Smooth antenna cover on a bolted flange. */
function radome(k: RoverKit, at: Vec3, r: number, h: number) {
  const dome: Vec2[] = Array.from({ length: 9 }, (_, i) => {
    const t = (i / 8) * (Math.PI / 2);
    return [r * Math.cos(t) ** 0.8, 0.06 + (h - 0.06) * Math.sin(t)];
  });
  k.turned([[r + 0.05, -0.1], [r + 0.05, 0.03], [r + 0.03, 0.045], [r, 0.045], [r, 0.06]], 'alloy', at, 'y', { seg: 32 });
  k.turned(dome, 'white', at, 'y', { seg: 32, smooth: true });
}

function highGain(k: RoverKit, [x, y, z]: Vec3) {
  k.tube([[x, y, z], [x, y + 0.72, z]], 0.035, 'white', { sides: 10 });
  k.box(0.13, 0.16, 0.13, 'dark', [x, y + 0.78, z], { bevel: 0.02 });
  const bowl = Array.from({ length: 9 }, (_, i): Vec2 => [0.02 + (i / 8) * 0.4, 0.13 * (i / 8) ** 2]);
  const geo = bakePart(k, (d) => {
    d.turned(bowl, 'white', [0, 0, 0], 'y', { seg: 32, smooth: true });
    d.turned([[0.42, 0.13], [0.426, 0.14], [0.42, 0.146]], 'alloy', [0, 0, 0], 'y', { seg: 32 });
    d.turned([...bowl].reverse().map(([r, h]): Vec2 => [r, h + 0.012]), 'white', [0, 0, 0], 'y', { seg: 32, smooth: true });
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      d.tube([[Math.sin(a) * 0.38, 0.13, Math.cos(a) * 0.38], [Math.sin(a) * 0.03, 0.36, Math.cos(a) * 0.03]], 0.007, 'alloy', { sides: 5 });
    }
    d.turned([[0.03, 0.32], [0.05, 0.34], [0.05, 0.38], [0, 0.38]], 'dark', [0, 0, 0], 'y', { seg: 12 });
    d.turned([[0.09, -0.08], [0.06, 0.005]], 'dark', [0, 0, 0], 'y', { seg: 12 });
  });
  // Aimed low over the horizon toward Earth.
  k.put(geo, k.materials.body, { at: [x, y + 0.86, z - 0.07], rot: [-1.2, 0.25, 0] });
}

/** Dark bumper module under the windscreen: grille bar, headlights, tow blocks, camera and skid plate. */
function bumper(k: RoverKit) {
  k.box(3.05, 0.5, 0.9, 'dark', [0, 1.8, 2.56], { bevel: 0.06, cell: 0.5 });
  k.box(1.9, 0.26, 0.06, 'steel', [0, 1.82, 3.02], { bevel: 0.02 });
  k.box(1.78, 0.17, 0.03, 'grille', [0, 1.82, 3.045], { bevel: 0.006 });
  k.beam([[-1.05, 2.07, 2.86], [1.05, 2.07, 2.86]], 0.36, 0.05, 'dark', { bevel: 0.02 });
  bothSides((s) => {
    quadLamp(k, [s * 1.25, 1.82, 3.08], 0.2, 0.4, 'alloy');
    k.box(0.5, 0.66, 0.4, 'dark', [s * 0.62, 1.24, 2.88], { bevel: 0.05 });
    k.box(0.34, 0.22, 0.03, 'steel', [s * 0.62, 1.06, 3.085], { bevel: 0.01 });
    k.bolts([s * 0.44, 1.48, 3.08], [s * 0.8, 1.48, 3.08], [0, 0, 1], 3, 0.014);
    k.box(0.46, 0.34, 0.5, 'alloy', [s * 1.16, 1.4, 2.72], { bevel: 0.05 });
    k.box(0.28, 0.2, 0.03, 'steel', [s * 1.16, 1.42, 2.975], { bevel: 0.012 });
    k.turned([[0.03, 0], [0.055, 0.01], [0.055, 0.03], [0.03, 0.04]], 'yellow', [s * 0.62, 1.32, 3.08], 'z', { seg: 14 });
  });
  k.box(0.74, 0.42, 0.24, 'steel', [0, 1.33, 2.78]);
  k.box(0.66, 0.17, 0.2, 'dark', [0, 1.17, 3.0], { bevel: 0.02 });
  for (const x of [-0.17, 0.17]) {
    k.turned([[0.055, 0], [0.055, 0.03], [0.04, 0.03], [0.034, 0.01], [0, 0.01]], 'alloy', [x, 1.17, 3.095], 'z', { seg: 16, detail: true });
  }
  k.beam([[-1, 0.86, 2.86], [1, 0.86, 2.86]], 0.42, 0.18, 'dark', { bevel: 0.06 });
  k.art('hazard', 0.42, [0, 0.86, 3.074]);
}

/** Side sponson: stowed solar belt in a bevelled case, with vents, hinge post and grab rail. */
function sponson(k: RoverKit, s: number) {
  const outer = 2.36;
  const rear = -2.92;
  const front = 1.38;
  const profile: Vec2[] = [
    [1.42, 1.66],
    [2.22, 1.66],
    [outer, 1.82],
    [outer, 2.24],
    [2.24, 2.38],
    [1.42, 2.38],
  ];
  const ends = [rear - 0.12, rear, front, front + 0.2];
  const v: Vec3[] = ends.flatMap((z, i) =>
    profile.map(([x, y]): Vec3 => {
      const cap = i === 0 || i === 3;
      return [s * (cap ? 1.42 + (x - 1.42) * 0.84 : x), cap ? 2.02 + (y - 2.02) * 0.72 : y, z];
    }),
  );
  const inside: Vec3 = [s * 1.9, 2.02, -0.8];
  const n = profile.length;
  for (let i = 0; i < 3; i++) {
    const faces = profile.map((_, j) => [i * n + j, i * n + ((j + 1) % n), (i + 1) * n + ((j + 1) % n), (i + 1) * n + j]);
    k.shell(v, faces, inside, i === 1 ? 'white' : 'alloy');
  }
  k.shell(v, [[0, 1, 2, 3, 4, 5], [18, 19, 20, 21, 22, 23]], inside, 'alloy');
  // Rolled edges along the case.
  for (let i = 1; i < 3; i++) for (let j = 1; j < 4; j++) k.tube([v[i * n + j], v[i * n + j + 1]], 0.013, 'alloy', { sides: 6 });
  for (let j = 1; j < 5; j++) k.tube([v[n + j], v[2 * n + j]], 0.013, 'white', { sides: 6 });
  // Folded array behind six framed panels.
  const bays = 6;
  const step = (front - rear - 0.24) / bays;
  for (let i = 0; i < bays; i++) {
    const z = rear + 0.12 + (i + 0.5) * step;
    k.box(0.02, 0.4, step - 0.03, 'dark', [s * (outer + 0.004), 2.03, z], { bevel: 0.006 });
    k.box(0.012, 0.35, step - 0.08, 'solar', [s * (outer + 0.02), 2.03, z], { bevel: 0.002 });
  }
  k.beam([[s * 1.62, 2.395, rear + 0.05], [s * 1.62, 2.395, front]], 0.3, 0.05, 'dark', { bevel: 0.016 });
  k.box(0.02, 0.2, 0.05, 'red', [s * 2.1, 2.02, front + 0.2], { rot: [0, Math.PI / 2, 0] });
  k.tube([[s * 2.24, 2.36, rear + 0.3], [s * 2.3, 2.46, rear + 0.3], [s * 2.3, 2.46, front - 0.3], [s * 2.24, 2.36, front - 0.3]], 0.016, 'alloy', { corner: 0.05 });
  // Hinge post the array swings out on.
  k.turned(
    [
      [0, -0.42],
      [0.075, -0.42],
      [0.075, -0.3],
      [0.05, -0.29],
      [0.05, -0.05],
      [0.08, -0.04],
      [0.08, 0.04],
      [0.05, 0.05],
      [0.05, 0.29],
      [0.075, 0.3],
      [0.075, 0.42],
      [0, 0.42],
    ],
    'alloy',
    [s * 1.72, 2.02, 1.74],
  );
  for (const y of [1.74, 2.3]) k.box(0.34, 0.06, 0.12, 'steel', [s * 1.56, y, 1.72]);
}

/** Chassis spine, wheel-arch valances with their lamps, and the fixed suspension brackets. */
function underbody(k: RoverKit) {
  k.box(2.1, 0.5, 5.3, 'dark', [0, 1.12, -0.12], { bevel: 0.06, cell: 0.6 });
  k.box(2.7, 0.5, 5.4, 'dark', [0, 1.8, -0.28], { bevel: 0.05, cell: 0.6 });
  // Axle subframes that carry the wishbones.
  for (const z of [AXLE, 0, -AXLE]) k.box(1.86, 0.44, 0.62, 'dark', [0, 0.68, z], { bevel: 0.05 });
  k.box(1.3, 0.12, 3.6, 'silverFoil', [0, 0.84, -0.3], { bevel: 0.04, cell: 0.3 });
  bothSides((s) => {
    k.box(0.72, 0.1, 5.3, 'dark', [s * 1.66, 1.6, -0.35], { bevel: 0.025, cell: 0.6 });
    for (const [z, half] of [
      [0.96, 0.42],
      [-0.96, 0.42],
    ]) {
      const wide = half;
      const slim = 0.2;
      const box: Vec3[] = [];
      for (const [y, w, x0, x1] of [
        [1.58, wide, 1.0, 1.98],
        [1.42, wide * 0.86, 1.0, 2.02],
        [1.08, slim, 1.0, 1.8],
      ]) {
        box.push([s * x0, y, z - w], [s * x1, y, z - w], [s * x1, y, z + w], [s * x0, y, z + w]);
      }
      const faces: number[][] = [[8, 9, 10, 11]];
      for (const r of [0, 4]) for (let i = 0; i < 4; i++) faces.push([r + i, r + ((i + 1) % 4), r + 4 + ((i + 1) % 4), r + 4 + i]);
      k.shell(box, faces, [s * 1.4, 1.4, z], 'dark');
      k.box(0.02, 0.18, 0.2, 'steel', [s * 1.96, 1.27, z], { rot: [0, 0, -s * 0.57], bevel: 0.006 });
    }
    // Scene light on the front valance, tucked under the sill.
    k.box(0.08, 0.1, 0.3, 'dark', [s * 2.02, 1.485, 0.96], { bevel: 0.012 });
    k.glow('lamp', 0.24, 0.05, [s * 2.068, 1.485, 0.96], [0, (s * Math.PI) / 2, 0]);
  });
}

/** Rear bulkhead: hatch, equipment lockers, railed step and lights. */
function tail(k: RoverKit) {
  const face = -3.03;
  k.box(1.02, 1.12, 0.06, 'dark', [0, 2.76, face], { bevel: 0.02 });
  k.box(0.9, 1, 0.07, 'white', [0, 2.76, face - 0.02], { bevel: 0.03 });
  k.turned([[0.13, 0], [0.13, 0.03], [0.1, 0.04], [0.09, 0.02], [0, 0.02]], 'lens', [0, 2.98, face - 0.05], 'z', { seg: 24 });
  k.turned([[0.16, -0.03], [0.16, 0.0], [0.13, 0.01]], 'alloy', [0, 2.98, face - 0.06], 'z', { seg: 24 });
  k.turned([[0.09, -0.03], [0.09, 0.02], [0, 0.02]], 'steel', [0.28, 2.6, face - 0.07], 'z', { seg: 16 });
  k.tube([[0.2, 2.6, face - 0.12], [0.36, 2.6, face - 0.12]], 0.014, 'yellow');
  bothSides((s) => {
    k.tube([[s * 0.58, 2.3, face - 0.02], [s * 0.6, 2.32, face - 0.12], [s * 0.6, 3.1, face - 0.12], [s * 0.58, 3.12, face - 0.02]], 0.017, 'yellow', { corner: 0.05 });
    k.box(0.56, 0.86, 0.16, 'alloy', [s * 1.06, 1.76, face - 0.02], { bevel: 0.03 });
    k.beam([[s * 0.84, 1.4, face - 0.105], [s * 1.28, 2.12, face - 0.105]], 0.05, 0.02, 'steel', { up: [0, 0, 1] });
    k.beam([[s * 1.28, 1.4, face - 0.105], [s * 0.84, 2.12, face - 0.105]], 0.05, 0.02, 'steel', { up: [0, 0, 1] });
    k.box(0.28, 0.13, 0.36, 'dark', [s * 1.06, 1.26, face + 0.14], { bevel: 0.02 });
    k.glow('marker', 0.2, 0.07, [s * 1.06, 1.25, face - 0.055], [0, Math.PI, 0]);
    // Step rails and the ladder to the ground.
    k.tube([[s * 0.44, 1.52, face], [s * 0.44, 2.34, face - 0.03], [s * 0.44, 2.36, face - 0.42], [s * 0.44, 1.5, face - 0.42]], 0.018, 'yellow', { corner: 0.08 });
    k.tube([[s * 0.24, 1.48, face - 0.42], [s * 0.24, 0.42, face - 0.6]], 0.02, 'alloy');
  });
  bothSides((s) => {
    // Umbilical ports, work lights and a camera on the bulkhead either side of the hatch.
    k.box(0.36, 0.44, 0.05, 'white', [s * 0.92, 2.72, face], { bevel: 0.016 });
    for (const y of [2.6, 2.74, 2.86]) k.turned([[0.042, 0], [0.042, 0.03], [0.028, 0.035], [0.024, 0.015], [0, 0.015]], y > 2.8 ? 'copper' : 'steel', [s * 0.86, y, face - 0.055], 'z', { seg: 14 });
    k.box(0.1, 0.3, 0.03, 'grille', [s * 1.0, 2.73, face - 0.03]);
    k.bolts([s * 0.77, 2.92, face - 0.026], [s * 1.07, 2.92, face - 0.026], [0, 0, -1], 4, 0.011);
    k.box(0.24, 0.1, 0.1, 'dark', [s * 0.82, 3.16, face - 0.02], { bevel: 0.02 });
    k.glow('lamp', 0.18, 0.05, [s * 0.82, 3.16, face - 0.085], [0, Math.PI, 0]);
    // Stowage racks over the sponson ends: wrapped cargo one side, a spare tread segment the other.
    k.box(0.62, 0.03, 0.4, 'grille', [s * 1.66, 2.42, -2.72]);
    k.tube([[s * 1.98, 2.42, -2.9], [s * 1.98, 2.66, -2.9], [s * 1.98, 2.66, -2.5], [s * 1.98, 2.42, -2.5]], 0.014, 'alloy', { corner: 0.05 });
    k.box(0.44, 0.24, 0.32, s > 0 ? 'goldFoil' : 'orange', [s * 1.72, 2.555, -2.7], { bevel: 0.03, cell: 0.12 });
    // Recessed service panel in the sponson's end cap, with a lamp cluster under it.
    k.box(0.5, 0.36, 0.04, 'dark', [s * 1.78, 2.04, -3.045], { bevel: 0.012 });
    k.box(0.42, 0.13, 0.03, 'grille', [s * 1.78, 2.12, -3.06], { bevel: 0.004 });
    for (const x of [1.66, 1.78, 1.9]) k.turned([[0.036, 0], [0.036, 0.022], [0.026, 0.024], [0, 0.012]], 'alloy', [s * x, 1.95, -3.083], 'z', { seg: 12 });
    k.glow('marker', 0.3, 0.04, [s * 1.78, 1.76, -3.062], [0, Math.PI, 0]);
    k.bolts([s * 1.5, 2.25, -3.045], [s * 2.06, 2.25, -3.045], [0, 0, -1], 5, 0.011);
    k.tube([[s * 1.34, 2.08, face + 0.02], [s * 1.36, 1.9, face - 0.06], [s * 1.3, 1.5, face - 0.03], [s * 1.2, 1.3, face + 0.1]], 0.018, 'rubber', { corner: 0.08 });
    // Mud guard behind the last wheel.
    k.box(0.52, 0.4, 0.025, 'dark', [s * HALF_TRACK, 1.42, -2.78], { rot: [0.35, 0, 0], bevel: 0.006 });
  });
  k.bolts([-0.44, 3.3, face - 0.03], [0.44, 3.3, face - 0.03], [0, 0, -1], 7, 0.011);
  k.art('plate', 0.14, [-0.28, 2.42, face - 0.058], [0, Math.PI, 0]);
  k.box(0.98, 0.04, 0.46, 'grille', [0, 1.5, face - 0.22]);
  for (let i = 0; i < 4; i++) k.tube([[-0.24, 1.25 - i * 0.26, face - 0.46 - i * 0.044], [0.24, 1.25 - i * 0.26, face - 0.46 - i * 0.044]], 0.016, 'alloy');
  k.box(0.72, 0.7, 0.1, 'dark', [0, 1.7, face + 0.04]);
  k.art('noStep', 0.26, [0, 2.24, face - 0.058], [0, Math.PI, 0]);
}

/** In-wheel motor and knuckle. */
function hubCarrier(kit: RoverKit): THREE.BufferGeometry {
  const geo = bakePart(kit, (k) => {
    k.turned(
      [
        [0, -0.36],
        [0.13, -0.36],
        [0.17, -0.33],
        [0.17, -0.22],
        [0.22, -0.2],
        [0.22, -0.06],
        [0, -0.06],
      ],
      'dark',
      [0, 0, 0],
      'x',
      { seg: 22 },
    );
    k.beam([[-0.33, -0.3, 0], [-0.33, 0.34, 0]], 0.1, 0.16, 'steel', { up: [0, 0, 1], bevel: 0.02 });
  });
  return dustPart(geo, (p) => ({ dust: 0.45 - p.y * 0.4, shade: 0.7 }));
}

/** Upper and lower wishbones plus a damper at every wheel. */
function suspensionLinks(): SuspensionLink[] {
  return WHEELS.flatMap(({ x, z }, wheel) => {
    const s = Math.sign(x);
    const inner = -s * 0.33;
    const arm = (y: number, dz: number, hubY: number, radius: number): SuspensionLink => ({
      wheel,
      chassis: [s * 0.86, y, z + dz],
      hub: [inner, hubY, 0],
      radius,
    });
    return [
      arm(0.5, 0.24, -0.26, 0.032),
      arm(0.5, -0.24, -0.26, 0.032),
      arm(1.0, 0.2, 0.3, 0.026),
      arm(1.0, -0.2, 0.3, 0.026),
      { wheel, chassis: [s * 1.1, 1.36, z], hub: [inner, -0.2, 0], radius: 0.05 },
    ];
  });
}

interface Cruiser extends Steerable {
  detail: THREE.Object3D[];
}

function buildCruiser(k: RoverKit): Cruiser {
  const glass = new THREE.MeshStandardMaterial({ color: 0x7d4d18, roughness: 0.08, metalness: 0.9, transparent: true, opacity: 0.78 });
  cabinShell(k);
  windscreen(k, glass);
  roofEquipment(k);
  bumper(k);
  bothSides((s) => sponson(k, s));
  underbody(k);
  tail(k);
  const rig = new WheelRig(k, {
    wheels: WHEELS,
    wheel: slatWheel(k, RADIUS, WHEEL_WIDTH),
    upright: hubCarrier(k),
    links: suspensionLinks(),
  });
  k.b.attach(rig.object);
  const pool = lightPool(0xfff1dc, 2.8, 4.6, 0.16);
  pool.position.set(0, 0.05, 7.4);
  k.b.attach(pool, { cast: false });
  proxyBox(k.b, 4.8, 4.1, 6.6, 0, 2.1, 0);

  const { root, detail } = k.b.build();
  weather(root, k.materials.body, { dustTop: 2.5, dust: 0.7, voxel: 0.085 });
  return {
    object: root,
    detail,
    wheels: WHEELS,
    wheelRadius: RADIUS,
    setPose: (roll, travel, front, rear) => rig.pose(roll, travel, front, rear),
  };
}

export function cruiser(ctx: ModelContext): BuiltModel {
  const b = new PartBuilder('lunar-cruiser');
  const vehicle = buildCruiser(new RoverKit(b.child('cruiser-vehicle'), roverMaterials(), ctx.lowPower));

  const route = new DriveRoute(figureEight(12.5, -0.35));
  const lanes = [HALF_TRACK, -HALF_TRACK].map((x) => ({ x, z: AXLE, width: WHEEL_WIDTH }));
  b.attach(wheelTracks(ctx, route, lanes));
  const spray = new WheelSpray(ctx.lowPower ? 80 : 240, 0.018);
  b.attach(spray.object);
  const driver = new SiteDriver(vehicle, ctx, route, {
    speed: 1,
    accel: 0.2,
    stops: [
      { at: 0, hold: 24 },
      { at: 0.5, hold: 14 },
    ],
  });

  const built = b.build();
  return {
    root: built.root,
    detail: [...vehicle.detail, ...built.detail],
    radius: 14,
    update(_t, dt) {
      driver.update(dt);
      spray.update(dt, vehicle, driver.speed);
    },
  };
}
