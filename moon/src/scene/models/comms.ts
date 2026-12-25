import * as THREE from 'three';
import { data } from '../../data';
import { PartBuilder } from '../build';
import { Beacon } from '../materials';
import { dirFromAzEl } from '../sky';
import { V, proxyBox, proxyCyl } from './common';
import {
  DecalSheet,
  blanketBox,
  drum,
  footpad,
  hose,
  labelMaterial,
  labelPlate,
  polar,
  put,
  rod,
  softBox,
  surface,
} from './tex-comms';
import type { BuiltModel, ModelContext } from './types';

export { moonfall } from './moonfall';

/**
 * Surface communications station: a guyed 17 m deployable lattice mast with the cellular and
 * navigation antennas, a 3.2 m direct-to-Earth dish, two 1 m relay terminals, a radio vault with
 * vertical radiators and its own solar array. Sizes follow NASA's published surface-relay studies
 * (10-15 m masts, 1 m relay dishes, insulated electronics vaults of about 1.8 x 1.2 m).
 */

const { degToRad, radToDeg } = THREE.MathUtils;

interface Kit {
  frame: THREE.Material;
  black: THREE.Material;
  white: THREE.Material;
  reflector: THREE.Material;
  silver: THREE.Material;
  gold: THREE.Material;
  radiator: THREE.Material;
  cells: THREE.Material;
  label: THREE.Material;
}

interface Place {
  x: number;
  z: number;
}

const MAST_TOP = 17;
const SITE = {
  dish: { x: -3.6, z: -5.8 },
  vault: { x: 2.4, z: 3.7 },
  array: { x: -7, z: 7.4 },
  battery: { x: -4.4, z: 9.2 },
  relayFixed: { x: -6.4, z: -0.6 },
  relaySteered: { x: 3.4, z: 7.9 },
  reel: { x: -1.1, z: 6.6 },
} satisfies Record<string, Place>;

/** Bakes a finished subassembly into `b` at a fixed pose, so it costs no draw calls of its own. */
function mount(b: PartBuilder, parts: PartBuilder, at: THREE.Vector3, rx = 0, ry = 0) {
  const { root, detail } = parts.build();
  put(root, at, rx, ry).updateMatrixWorld(true);
  const bake = (group: THREE.Object3D, isDetail: boolean) => {
    for (const o of group.children) {
      if ((o as THREE.Mesh).isMesh) b.add(o, { detail: isDetail, cast: o.userData.cast === true });
    }
  };
  bake(root, false);
  for (const d of detail) bake(d, true);
}

// ---------------------------------------------------------------------------
// Mast

const MAST_FACES = [0, 120, 240];
/** Compass angles of the guy planes, clear of the Earth-pointing beam. */
const GUY_ANGLES = [60, 180, 300];
const GUY_RADIUS = 8.6;
const MAST_RADIUS = 0.33;

/** Triangular lattice: three longerons, a batten frame per bay and crossed diagonal cables. */
function addLattice(b: PartBuilder, k: Kit, y0: number, y1: number, low: boolean) {
  const bays = Math.round((y1 - y0) / (low ? 1.1 : 0.55));
  for (let c = 0; c < 3; c++) {
    const a0 = GUY_ANGLES[c];
    const a1 = GUY_ANGLES[(c + 1) % 3];
    b.add(rod(polar(a0, MAST_RADIUS, y0), polar(a0, MAST_RADIUS, y1), 0.021, k.frame, low ? 5 : 8));
    for (let i = 0; i <= bays; i++) {
      const y = y0 + ((y1 - y0) * i) / bays;
      b.add(rod(polar(a0, MAST_RADIUS, y), polar(a1, MAST_RADIUS, y), 0.011, k.frame, 5));
      b.add(put(softBox(0.055, 0.05, 0.055, k.black, 0.01), polar(a0, MAST_RADIUS, y), 0, degToRad(a0)), { detail: true });
      if (i === bays) continue;
      const up = y + (y1 - y0) / bays;
      b.add(rod(polar(a0, MAST_RADIUS, y), polar(a1, MAST_RADIUS, up), 0.006, k.frame, 4), { cast: false });
      b.add(rod(polar(a1, MAST_RADIUS, y), polar(a0, MAST_RADIUS, up), 0.006, k.frame, 4), { cast: false });
    }
  }
}

/** Deployment canister the mast unfurled from, standing on three braced legs with levelling pads. */
function addMastBase(b: PartBuilder, k: Kit, low: boolean) {
  const seg = low ? 14 : 28;
  b.add(drum(V(0, 1.28, 0), V(0, 1, 0), 0.43, 1.3, k.white, seg));
  for (const [y, h] of [
    [0.62, 0.07],
    [1.28, 0.05],
    [1.95, 0.09],
  ]) {
    b.add(drum(V(0, y, 0), V(0, 1, 0), 0.475, h, k.frame, seg));
  }
  b.add(drum(V(0, 0.5, 0), V(0, 1, 0), 0.34, 0.2, k.black, seg));
  for (const a of MAST_FACES) {
    const out = polar(a, 1, 0);
    const foot = polar(a, 1.62, 0);
    const pad = V(foot.x, 0.035, foot.z);
    b.add(rod(polar(a, 0.44, 1.93), V(foot.x, 0.34, foot.z), 0.035, k.frame, 10));
    b.add(rod(polar(a, 0.44, 0.62), V(foot.x, 0.34, foot.z), 0.028, k.frame, 10));
    for (const s of [-1, 1]) b.add(rod(polar(a + s * 58, 0.45, 0.62), polar(a, 1.1, 0.47), 0.018, k.frame, 8));
    b.add(rod(V(foot.x, 0.04, foot.z), V(foot.x, 0.46, foot.z), 0.022, k.black, 10));
    b.add(drum(V(foot.x, 0.34, foot.z), V(0, 1, 0), 0.05, 0.1, k.frame, 10));
    b.add(put(footpad(0.21, 0.055, k.frame, low ? 12 : 22), pad));
    // Deployment motor and its harness between the legs.
    const motor = polar(a + 60, 0.475, 1.72);
    b.add(drum(motor, V(0, 1, 0), 0.055, 0.24, k.black, 12));
    b.add(put(softBox(0.12, 0.09, 0.1, k.frame, 0.01), motor.clone().setY(1.57), 0, degToRad(a + 60)));
    b.add(drum(polar(a, 0.445, 1.6), out, 0.035, 0.05, k.black, 10), { detail: true });
  }
  b.add(put(softBox(0.34, 0.42, 0.14, k.white, 0.02), polar(200, 0.5, 1.15), 0, degToRad(200)));
  b.add(put(labelPlate('HOT', 0.16, 0.08, k.label), polar(200, 0.5725, 1.25), 0, degToRad(200)));
  b.add(put(labelPlate('FLAG', 0.36, 0.18, k.label), polar(150, 0.4345, 1.62), 0, degToRad(150)));
  b.add(put(labelPlate('MAST', 0.26, 0.13, k.label), polar(150, 0.4345, 1.4), 0, degToRad(150)));
}

/** Guy lines from two collars down to one screw anchor per direction. */
function addGuys(b: PartBuilder, k: Kit, ctx: ModelContext) {
  for (const y of [8.9, 15.3]) {
    b.add(drum(V(0, y, 0), V(0, 1, 0), 0.1, 0.12, k.black, 10));
    for (const a of GUY_ANGLES) b.add(put(softBox(0.06, 0.12, 0.34, k.frame, 0.01), polar(a, 0.22, y), 0, degToRad(a)));
  }
  for (const a of GUY_ANGLES) {
    const at = polar(a, GUY_RADIUS, 0);
    const ground = ctx.groundLocal(at.x, at.z);
    const out = polar(a, 1, 0);
    // Helical anchor driven in at an angle, leaning away from the mast, with a bearing plate.
    const eye = V(at.x, ground + 0.24, at.z).addScaledVector(out, 0.12);
    b.add(rod(eye, eye.clone().addScaledVector(out, -0.16).setY(ground - 0.12), 0.024, k.frame, 8));
    b.add(put(softBox(0.3, 0.02, 0.24, k.frame, 0.005), V(at.x, ground + 0.025, at.z).addScaledVector(out, 0.02), 0.1, degToRad(a)));
    const ring = new THREE.TorusGeometry(0.04, 0.01, 6, 14);
    b.add(put(new THREE.Mesh(ring, k.black), eye.clone().setY(eye.y + 0.03), 0, degToRad(a + 90)), { detail: true });
    for (const y of [8.9, 15.3]) {
      const top = polar(a, 0.4, y);
      const line = top.clone().sub(eye).normalize();
      const point = (d: number) => eye.clone().addScaledVector(line, d);
      b.add(rod(point(0.62), top, 0.008, k.frame, 4), { cast: false });
      b.add(rod(eye, point(0.3), 0.007, k.frame, 4));
      // Turnbuckle, then a white marker sleeve so nobody walks into the line.
      b.add(rod(point(0.28), point(0.64), 0.021, k.black, 8));
      b.add(rod(point(1.1), point(2.3), 0.02, k.white, 8));
    }
  }
}

/** Mast head: three cellular sector panels, radio heads, UHF whips and the navigation beacon. */
function addMastHead(b: PartBuilder, k: Kit, low: boolean) {
  const y = MAST_TOP;
  b.add(drum(V(0, y, 0), V(0, 1, 0), 0.45, 0.05, k.frame, 3));
  b.add(drum(V(0, y + 0.75, 0), V(0, 1, 0), 0.05, 1.5, k.frame, 10));
  for (const a of MAST_FACES) {
    const out = polar(a, 1, 0);
    const yaw = degToRad(a);
    const centre = polar(a, 0.66, y + 0.55);
    b.add(put(softBox(0.3, 1.42, 0.11, k.white, 0.045), centre, 0.06, yaw));
    b.add(put(softBox(0.2, 1.3, 0.05, k.frame, 0.01), polar(a, 0.585, y + 0.55), 0.06, yaw));
    for (const h of [0.12, 1.0]) {
      b.add(rod(V(0, y + h, 0), polar(a, 0.6, y + h), 0.018, k.frame, 8));
      b.add(rod(V(0, y + h + 0.24, 0), polar(a, 0.57, y + h), 0.01, k.frame, 6));
    }
    // Remote radio head with cooling fins, clamped to the mast below the panel.
    const radio = polar(a, 0.42, y - 0.75);
    b.add(put(softBox(0.3, 0.46, 0.13, k.white, 0.015), radio, 0, yaw));
    for (let i = 0; i < 7; i++) {
      const fin = softBox(0.008, 0.42, 0.045, k.frame, 0.002);
      b.add(put(fin, radio.clone().addScaledVector(out, 0.085).add(polar(a + 90, (i - 3) * 0.042, 0)), 0, yaw), { detail: true });
    }
    for (const s of [-0.08, 0.08]) {
      const side = polar(a + 90, s, 0);
      b.add(hose([radio.clone().add(side).setY(y - 0.5), polar(a, 0.5, y - 0.2).add(side), polar(a, 0.6, y - 0.13).add(side)], 0.012, k.black, 8), { detail: true });
    }
    b.add(drum(polar(a + 60, 0.48, y + 0.95), V(0, 1, 0), 0.012, 1.7, k.white, 6, 0.006));
    b.add(rod(polar(a + 60, 0.2, y + 0.01), polar(a + 60, 0.48, y + 0.12), 0.012, k.frame, 6));
  }
  // Navigation-signal antenna under its radome, with a small optical beacon above.
  b.add(drum(V(0, y + 1.5, 0), V(0, 1, 0), 0.19, 0.04, k.frame, low ? 12 : 20));
  b.add(drum(V(0, y + 1.82, 0), V(0, 1, 0), 0.105, 0.6, k.white, low ? 12 : 20, 0.095));
  b.add(put(new THREE.Mesh(new THREE.SphereGeometry(0.095, low ? 12 : 20, 6, 0, Math.PI * 2, 0, Math.PI / 2), k.white), V(0, y + 2.12, 0)));
  // Pan-tilt survey camera on an arm.
  const arm = polar(330, 0.52, y + 0.2);
  b.add(rod(polar(330, 0.3, y), arm, 0.012, k.frame, 6));
  b.add(put(softBox(0.13, 0.12, 0.18, k.white, 0.015), arm.clone().setY(y + 0.29), 0.1, degToRad(330)));
  b.add(drum(polar(330, 0.635, y + 0.28), polar(330, 1, -0.1), 0.035, 0.07, k.black, 12));
}

function addMast(b: PartBuilder, k: Kit, ctx: ModelContext) {
  const low = ctx.lowPower;
  addMastBase(b, k, low);
  addLattice(b, k, 1.99, MAST_TOP, low);
  addGuys(b, k, ctx);
  addMastHead(b, k, low);
  // Feeder cables climb one longeron, tied at every fourth bay.
  for (const o of [-0.03, 0, 0.03]) {
    const at = polar(60, MAST_RADIUS - 0.045, 0).add(polar(150, o, 0));
    b.add(rod(at.clone().setY(1.95), at.clone().setY(MAST_TOP - 0.6), 0.013, k.black, 5));
  }
}

// ---------------------------------------------------------------------------
// Dishes

/** Parabolic reflector opening toward +Z with separate front and back skins and a rolled rim. */
function reflector(radius: number, depth: number, material: THREE.Material, segments: number) {
  const wall = 0.018 + radius * 0.006;
  const curve = (r: number) => depth * (r / radius) ** 2;
  const profile: THREE.Vector2[] = [];
  const n = 12;
  // Convex back from the hub to the rim, then the concave front back to the hub.
  for (let i = 0; i <= n; i++) profile.push(new THREE.Vector2(Math.max(0.001, (i / n) * radius), curve((i / n) * radius) - wall));
  profile.push(new THREE.Vector2(radius + wall, depth - wall * 0.2), new THREE.Vector2(radius + wall, depth + wall * 0.6));
  for (let i = n; i >= 0; i--) profile.push(new THREE.Vector2(Math.max(0.001, (i / n) * radius), curve((i / n) * radius)));
  const geo = new THREE.LatheGeometry(profile, segments);
  // Petal seams on both skins: v follows the radius, not the profile index.
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - Math.min(0.99, Math.hypot(pos.getX(i), pos.getZ(i)) / (radius + wall)));
  geo.rotateX(Math.PI / 2);
  return new THREE.Mesh(geo, material);
}

/** Dish assembly in its elevation frame: axis through the origin, boresight along +Z. */
function addDishHead(b: PartBuilder, k: Kit, radius: number, depth: number, vertex: number, ribs: number, segments: number) {
  const zAt = (r: number) => vertex + depth * (r / radius) ** 2;
  const at = (a: number, r: number, z: number) => V(Math.cos(a) * r, Math.sin(a) * r, z);
  const s = radius / 1.6;
  b.add(put(reflector(radius, depth, k.reflector, segments), V(0, 0, vertex)));
  // Hub, back ring and tapered ribs.
  b.add(drum(V(0, 0, vertex * 0.5), V(0, 0, 1), 0.2 * s, vertex, k.white, 20, 0.3 * s));
  const ringR = radius * 0.58;
  const ringZ = zAt(ringR) - 0.17 * s;
  b.add(put(new THREE.Mesh(new THREE.TorusGeometry(ringR, 0.02 * s, 6, segments), k.frame), V(0, 0, ringZ)));
  for (let i = 0; i < ribs; i++) {
    const a = (i / ribs) * Math.PI * 2;
    b.add(rod(at(a, 0.24 * s, vertex * 0.45), at(a, ringR, ringZ), 0.014 * s, k.frame, 6));
    b.add(rod(at(a, ringR, ringZ), at(a, radius * 0.93, zAt(radius * 0.93) - 0.03), 0.012 * s, k.frame, 6));
    b.add(rod(at(a, ringR, ringZ), at(a, ringR, zAt(ringR) - 0.01), 0.01 * s, k.frame, 5));
  }
  // Cassegrain feed: horn at the vertex, subreflector on a quadripod.
  const focus = vertex + (radius * radius) / (4 * depth);
  const sub = focus - 0.16 * s;
  b.add(drum(V(0, 0, vertex + 0.17 * s), V(0, 0, 1), 0.1 * s, 0.34 * s, k.white, 16, 0.065 * s));
  b.add(drum(V(0, 0, vertex + 0.36 * s), V(0, 0, 1), 0.065 * s, 0.05 * s, k.black, 16, 0.085 * s));
  b.add(drum(V(0, 0, sub), V(0, 0, 1), 0.045 * s, 0.07 * s, k.white, 18, 0.17 * s));
  b.add(drum(V(0, 0, sub + 0.075 * s), V(0, 0, 1), 0.172 * s, 0.08 * s, k.white, 18, 0.09 * s));
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    b.add(rod(at(a, radius * 0.72, zAt(radius * 0.72)), at(a, 0.14 * s, sub + 0.06 * s), 0.013 * s, k.white, 7));
  }
}

/** 3.2 m Ka-band terminal on a tripod pedestal, locked on Earth. */
function addEarthTerminal(b: PartBuilder, k: Kit, earth: THREE.Vector3, low: boolean) {
  const g = new PartBuilder();
  const seg = low ? 16 : 28;

  for (const a of [0, 120, 240]) {
    const foot = polar(a, 1.45, 0);
    const next = polar(a + 120, 1.45, 0);
    g.add(rod(V(foot.x, 0.16, foot.z), polar(a, 0.16, 1.62), 0.045, k.frame, 10));
    g.add(rod(V(foot.x, 0.18, foot.z), polar(a, 0.15, 0.62), 0.03, k.frame, 8));
    g.add(rod(V(foot.x, 0.17, foot.z), V(next.x, 0.17, next.z), 0.024, k.frame, 8));
    g.add(rod(V(foot.x, 0.03, foot.z), V(foot.x, 0.3, foot.z), 0.024, k.black, 8));
    g.add(put(footpad(0.24, 0.055, k.frame, low ? 12 : 22), V(foot.x, 0.035, foot.z)));
  }
  g.add(drum(V(0, 1.12, 0), V(0, 1, 0), 0.15, 1.2, k.white, seg));
  g.add(drum(V(0, 1.72, 0), V(0, 1, 0), 0.24, 0.07, k.frame, seg));
  g.add(drum(V(0, 1.87, 0), V(0, 1, 0), 0.3, 0.24, k.white, seg));
  g.add(drum(V(0, 2.015, 0), V(0, 1, 0), 0.33, 0.05, k.frame, seg));
  // Yoke with elevation drives.
  const AXIS = 2.72;
  g.add(put(softBox(0.98, 0.09, 0.46, k.white, 0.02), V(0, 2.08, -0.02)));
  for (const s of [-1, 1]) {
    g.add(put(softBox(0.09, 0.74, 0.34, k.white, 0.025), V(s * 0.44, 2.45, -0.02)));
    g.add(drum(V(s * 0.44, AXIS, 0), V(1, 0, 0), 0.17, 0.12, k.frame, seg));
    g.add(drum(V(s * 0.55, AXIS, 0), V(1, 0, 0), 0.1, 0.14, k.black, 16));
  }
  g.add(put(softBox(0.2, 0.3, 0.16, k.black, 0.02), V(0.3, 1.86, -0.27)));

  const tilt = new PartBuilder();
  tilt.add(drum(V(0, 0, 0), V(1, 0, 0), 0.075, 0.8, k.frame, 14));
  addDishHead(tilt, k, 1.6, 0.52, 0.36, low ? 8 : 16, low ? 32 : 64);
  // Amplifier box behind the axis balances the reflector.
  tilt.add(put(softBox(0.56, 0.44, 0.34, k.white, 0.025), V(0, 0.02, -0.42)));
  tilt.add(put(softBox(0.2, 0.2, 0.3, k.frame, 0.02), V(0, 0, -0.14)));
  for (let i = 0; i < 9; i++) tilt.add(put(softBox(0.01, 0.38, 0.07, k.frame, 0.003), V((i - 4) * 0.058, 0.02, -0.62)), { detail: true });
  tilt.add(hose([V(0.2, -0.18, -0.45), V(0.24, -0.5, -0.4), V(0.22, -0.72, -0.22), V(0.2, -0.86, -0.16)], 0.02, k.black, 12));
  mount(g, tilt, V(0, AXIS, 0), -Math.asin(earth.y));

  g.add(put(blanketBox(0.78, 0.5, 0.52, 0.02, k.gold, 31), V(-1.35, 0.5, -0.9), 0, 0.5));
  for (const [dx, dz] of [
    [-0.3, 0.12],
    [0.3, 0.12],
    [0, -0.18],
  ]) {
    g.add(rod(V(-1.35 + dx, 0, -0.9 + dz), V(-1.35 + dx, 0.3, -0.9 + dz), 0.02, k.frame, 8));
  }
  g.add(put(softBox(0.8, 0.02, 0.54, k.radiator, 0.004), V(-1.35, 0.785, -0.9), 0, 0.5));
  g.add(put(labelPlate('DTE', 0.3, 0.15, k.label), V(-1.35, 0.56, -0.9).add(V(-Math.sin(0.5), 0, -Math.cos(0.5)).multiplyScalar(0.29)), 0, 0.5 + Math.PI));
  g.add(hose([V(-1.05, 0.4, -0.7), V(-0.7, 0.05, -0.5), V(-0.3, 0.25, -0.25), V(-0.1, 0.9, -0.17), V(0.02, 1.7, -0.25)], 0.022, k.black, 16));
  mount(b, g, V(SITE.dish.x, 0, SITE.dish.z), 0, Math.atan2(earth.x, earth.z));
}

/** Height at which a relay terminal's head turns on its post. */
const RELAY_HEAD_Y = 1.9;

/** Tripod post and radio box of a 1 m relay terminal. */
function addRelayPost(b: PartBuilder, k: Kit, at: Place) {
  for (const a of [30, 150, 270]) {
    const foot = polar(a, 0.72, 0);
    b.add(rod(V(at.x + foot.x, 0.05, at.z + foot.z), polar(a, 0.05, 1.05).add(V(at.x, 0, at.z)), 0.022, k.frame, 8));
    b.add(rod(V(at.x + foot.x, 0.07, at.z + foot.z), V(at.x, 0.3, at.z), 0.015, k.frame, 6));
    b.add(put(footpad(0.13, 0.045, k.frame, 16), V(at.x + foot.x, 0.025, at.z + foot.z)));
  }
  b.add(rod(V(at.x, 0.28, at.z), V(at.x, 1.85, at.z), 0.05, k.white, 14));
  b.add(drum(V(at.x, 1.06, at.z), V(0, 1, 0), 0.075, 0.1, k.black, 14));
  b.add(put(softBox(0.26, 0.34, 0.14, k.white, 0.015), V(at.x + 0.12, 1.36, at.z)));
  b.add(put(labelPlate('RELAY', 0.18, 0.09, k.label), V(at.x + 0.12, 1.43, at.z + 0.0725)));
}

/** Turning head of a relay terminal: yoke and dish, with the azimuth axis at the origin. */
function addRelayHead(head: PartBuilder, k: Kit, elevation: number, low: boolean) {
  head.add(drum(V(0, 0.02, 0), V(0, 1, 0), 0.1, 0.14, k.black, 16));
  head.add(put(softBox(0.36, 0.05, 0.2, k.frame, 0.01), V(0, 0.115, 0)));
  for (const s of [-1, 1]) head.add(put(softBox(0.04, 0.28, 0.13, k.frame, 0.01), V(s * 0.15, 0.24, 0)));
  const tilt = new PartBuilder();
  addDishHead(tilt, k, 0.52, 0.17, 0.13, 8, low ? 20 : 36);
  tilt.add(drum(V(0, 0, 0), V(1, 0, 0), 0.05, 0.38, k.black, 14));
  tilt.add(put(softBox(0.16, 0.14, 0.12, k.white, 0.01), V(0, 0, -0.1)));
  mount(head, tilt, V(0, 0.32, 0), -elevation);
}

// ---------------------------------------------------------------------------
// Electronics and power

const PLUG_Y = 0.6;
const plugX = (i: number) => -0.68 + i * 0.112;

/** Site position of plug `i` on the vault's connector panel, `out` metres in front of it. */
function vaultPlug(i: number, sunAngle: number, out: number): THREE.Vector3 {
  return V(plugX(i), PLUG_Y, -0.64 - out)
    .applyAxisAngle(V(0, 1, 0), sunAngle - Math.PI / 2)
    .add(V(SITE.vault.x, 0, SITE.vault.z));
}

/** Insulated radio vault on legs, with two vertical radiators kept edge-on to the Sun. */
function addVault(b: PartBuilder, k: Kit, sunAngle: number, low: boolean) {
  const g = new THREE.Group();
  g.position.set(SITE.vault.x, 0, SITE.vault.z);
  g.rotation.y = sunAngle - Math.PI / 2;
  g.add(put(softBox(2.05, 0.06, 1.34, k.frame, 0.01), V(0, 0.36, 0)));
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const foot = V(sx * 1.02, 0.03, sz * 0.74);
      g.add(rod(foot, V(sx * 0.92, 0.36, sz * 0.58), 0.026, k.frame, 8));
      g.add(rod(foot, V(sx * 0.5, 0.35, sz * 0.58), 0.016, k.frame, 6));
      g.add(put(footpad(0.13, 0.045, k.frame, 16), V(foot.x, 0.025, foot.z)));
    }
  }
  g.add(put(blanketBox(1.86, 0.62, 1.16, 0.035, k.silver, 41, low ? 5 : 9), V(0, 0.71, 0)));
  // Taped edges and lifting points.
  for (const sz of [-1, 1]) {
    g.add(put(softBox(1.88, 0.03, 0.03, k.black, 0.006), V(0, 1.02, sz * 0.575)));
    for (const sx of [-1, 1]) g.add(put(softBox(0.03, 0.62, 0.03, k.black, 0.006), V(sx * 0.925, 0.71, sz * 0.575)));
  }
  for (const sx of [-1, 1]) g.add(put(softBox(0.03, 0.03, 1.16, k.black, 0.006), V(sx * 0.925, 1.02, 0)));
  // Radiators: two leaves with a coolant header and stand-offs.
  for (const sx of [-1, 1]) {
    g.add(put(softBox(0.9, 1.02, 0.026, k.radiator, 0.006), V(sx * 0.47, 1.66, 0.16)));
    g.add(put(softBox(0.94, 0.03, 0.045, k.frame, 0.006), V(sx * 0.47, 2.185, 0.16)));
    g.add(put(softBox(0.94, 0.03, 0.045, k.frame, 0.006), V(sx * 0.47, 1.135, 0.16)));
    for (const x of [0.08, 0.86]) {
      g.add(rod(V(sx * x, 1.03, 0.16), V(sx * x, 2.17, 0.13), 0.013, k.frame, 6));
      g.add(rod(V(sx * x, 1.03, -0.38), V(sx * x, 1.8, 0.13), 0.011, k.frame, 6));
    }
  }
  g.add(hose([V(-0.8, 1.02, 0.4), V(-0.82, 1.14, 0.34), V(-0.8, 1.17, 0.22), V(-0.7, 1.14, 0.18)], 0.016, k.frame, 10));
  // Connector panel facing away from the radiators; the ground cables plug in here.
  g.add(put(softBox(0.76, 0.36, 0.03, k.white, 0.006), V(-0.4, 0.68, -0.605)));
  for (let i = 0; i < 6; i++) g.add(drum(V(plugX(i), PLUG_Y, -0.635), V(0, 0, 1), 0.026, 0.06, k.black, 10));
  g.add(put(labelPlate('RADIO', 0.3, 0.15, k.label), V(-0.22, 0.77, -0.622), 0, Math.PI));
  g.add(put(labelPlate('RF', 0.24, 0.12, k.label), V(-0.58, 0.77, -0.622), 0, Math.PI));
  g.add(put(labelPlate('FLAG', 0.36, 0.18, k.label), V(0.55, 0.72, -0.63), 0, Math.PI));
  // Patch antenna and retroreflector on the lid.
  g.add(drum(V(0.72, 1.06, -0.42), V(0, 1, 0), 0.08, 0.06, k.white, 16));
  g.add(put(new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), k.gold), V(0.45, 1.04, -0.42)));
  b.add(g);
}

/** Four cell blankets hung between booms on a guyed post, turned to the Sun. */
function addSolarArray(b: PartBuilder, k: Kit, sunAngle: number) {
  const g = new THREE.Group();
  g.position.set(SITE.array.x, 0, SITE.array.z);
  g.rotation.y = sunAngle;
  const top = 4.35;
  const bottom = 1.05;
  g.add(rod(V(0, 0.25, 0), V(0, top + 0.12, 0), 0.05, k.frame, 14, 0.04));
  for (const a of [0, 120, 240]) {
    const foot = polar(a, 1.05, 0);
    g.add(rod(V(foot.x, 0.05, foot.z), V(0, 0.98, 0), 0.026, k.frame, 8));
    g.add(rod(V(foot.x, 0.07, foot.z), V(0, 0.34, 0), 0.018, k.frame, 8));
    g.add(put(footpad(0.16, 0.05, k.frame, 18), V(foot.x, 0.03, foot.z)));
  }
  g.add(drum(V(0, 0.98, 0), V(0, 1, 0), 0.09, 0.16, k.black, 14));
  for (const y of [top, bottom]) {
    g.add(put(softBox(3.0, 0.05, 0.05, k.frame, 0.008), V(0, y, 0.09)));
    g.add(put(softBox(0.14, 0.1, 0.16, k.black, 0.01), V(0, y, 0.03)));
  }
  for (const x of [-1.14, -0.42, 0.42, 1.14]) {
    const w = 0.64;
    const h = top - bottom - 0.16;
    const y = (top + bottom) / 2;
    const face = new THREE.PlaneGeometry(w - 0.03, h - 0.03);
    const uv = face.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 2.25, uv.getY(i) * 11.25);
    g.add(put(new THREE.Mesh(face, k.cells), V(x, y, 0.106)));
    g.add(put(softBox(w, h, 0.014, k.white, 0.003), V(x, y, 0.095)));
    for (let i = 0; i <= 6; i++) g.add(put(softBox(w, 0.018, 0.018, k.frame, 0.003), V(x, bottom + 0.08 + (h * i) / 6, 0.078)));
    for (const s of [-1, 1]) {
      g.add(rod(V(x + s * 0.27, top, 0.09), V(x + s * 0.27, top - 0.09, 0.09), 0.006, k.black, 5));
      g.add(rod(V(x + s * 0.27, bottom, 0.09), V(x + s * 0.27, bottom + 0.09, 0.09), 0.006, k.black, 5));
    }
  }
  for (const s of [-1, 1]) {
    g.add(rod(V(s * 1.45, top, 0.08), V(0, top - 0.95, -0.02), 0.012, k.frame, 6));
    g.add(rod(V(s * 1.45, bottom, 0.08), V(0, bottom + 0.95, -0.02), 0.012, k.frame, 6));
  }
  b.add(g);
}

function addBattery(b: PartBuilder, k: Kit, sunAngle: number) {
  const g = new THREE.Group();
  g.position.set(SITE.battery.x, 0, SITE.battery.z);
  g.rotation.y = sunAngle + 0.35;
  g.add(put(blanketBox(1.06, 0.46, 0.7, 0.025, k.silver, 57, 6), V(0, 0.41, 0)));
  g.add(put(softBox(1.14, 0.05, 0.78, k.frame, 0.01), V(0, 0.155, 0)));
  for (const sx of [-1, 1]) {
    g.add(put(softBox(0.1, 0.14, 0.86, k.frame, 0.01), V(sx * 0.42, 0.06, 0)));
    g.add(put(softBox(0.03, 0.03, 0.72, k.black, 0.006), V(sx * 0.525, 0.64, 0)));
    g.add(rod(V(sx * 0.3, 0.68, 0.3), V(sx * 0.3, 0.68, -0.3), 0.012, k.frame, 8));
  }
  g.add(put(softBox(1.0, 0.02, 0.66, k.radiator, 0.004), V(0, 0.665, 0)));
  g.add(put(labelPlate('BATT', 0.28, 0.14, k.label), V(-0.26, 0.45, 0.39)));
  g.add(put(labelPlate('POWER', 0.28, 0.14, k.label), V(0.26, 0.45, 0.39)));
  b.add(g);
}

/** Empty cable drum left standing beside the run. */
function addCableReel(b: PartBuilder, k: Kit, low: boolean) {
  const g = new THREE.Group();
  g.position.set(SITE.reel.x, 0.375, SITE.reel.z);
  g.rotation.set(0, 0.7, 0.03);
  const x = V(1, 0, 0);
  for (const s of [-1, 1]) {
    g.add(drum(V(s * 0.2, 0, 0), x, 0.39, 0.024, k.frame, low ? 16 : 32));
    g.add(drum(V(s * 0.216, 0, 0), x, 0.09, 0.03, k.black, 14));
    // Lightening holes, drawn as dark discs just proud of the flange.
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      g.add(drum(V(s * 0.202, Math.cos(a) * 0.25, Math.sin(a) * 0.25), x, 0.062, 0.03, k.black, 12));
    }
  }
  g.add(drum(V(0, 0, 0), x, 0.2, 0.39, k.white, 20));
  for (let i = 0; i < 8; i++) {
    g.add(put(new THREE.Mesh(new THREE.TorusGeometry(0.215, 0.017, 5, 20), k.black), V(-0.15 + i * 0.036, 0, 0), 0, Math.PI / 2));
  }
  b.add(g);
}

/** Cables between the units: plugged in at both ends, lying on the regolith with a little slack. */
function addCables(b: PartBuilder, k: Kit, ctx: ModelContext, sunAngle: number) {
  const lay = (from: THREE.Vector3, path: [number, number][], to: THREE.Vector3, radius: number, material: THREE.Material) => {
    const curve = new THREE.SplineCurve(path.map(([x, z]) => new THREE.Vector2(x, z)));
    const n = Math.max(6, Math.round(curve.getLength() / 0.45));
    const phase = from.x * 3 + to.z;
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= n; i++) {
      const p = curve.getPointAt(i / n);
      const d = curve.getTangentAt(i / n);
      const slack = (Math.sin(i * 0.9 + phase) * 0.05 + Math.sin(i * 0.37 + phase * 2) * 0.09) * Math.min(1, i / 3, (n - i) / 3);
      const x = p.x - d.y * slack;
      const z = p.y + d.x * slack;
      // The cable beds into the soil here and there.
      pts.push(V(x, ctx.groundLocal(x, z) + radius * (0.55 + 0.35 * Math.sin(i * 1.7 + phase)), z));
    }
    const droop = (end: THREE.Vector3, ground: THREE.Vector3) => end.clone().lerp(ground, 0.45).setY(end.y * 0.42);
    b.add(hose([from, droop(from, pts[0]), ...pts, droop(to, pts[n]), to], radius, material, (n + 4) * 3, 6));
  };
  const plug = (i: number) => vaultPlug(i, sunAngle, 0);
  const foot = (i: number): [number, number] => {
    const p = vaultPlug(i, sunAngle, 0.3);
    return [p.x, p.z];
  };
  const { array, battery, dish, relayFixed, relaySteered } = SITE;
  const at = (p: Place, dx: number, y: number, dz: number) => V(p.x + dx, y, p.z + dz);

  lay(at(array, 0.06, 0.95, 0.02), [[array.x + 0.25, array.z + 0.35], [array.x + 1.0, array.z + 1.4], [battery.x - 0.95, battery.z + 0.1]], at(battery, -0.45, 0.32, 0), 0.016, k.white);
  lay(at(battery, 0.4, 0.3, -0.25), [[battery.x + 0.85, battery.z - 0.6], [-1.9, 7.2], [-0.1, 4.9], [0.7, 3.1], foot(0)], plug(0), 0.016, k.white);
  lay(plug(1), [foot(1), [1.0, 2.1], [0.5, 1.2], [0.24, 0.55]], V(0.16, 0.45, 0.2), 0.015, k.black);
  lay(plug(2), [foot(2), [0.8, 1.9], [0.0, 1.2], [-0.2, 0.55]], V(-0.14, 0.45, 0.2), 0.012, k.black);
  lay(plug(3), [foot(3), [2.0, 0.9], [2.0, -1.8], [0.4, -4.0], [-1.6, -4.9], [dish.x + 1.5, dish.z + 0.75]], at(dish, 1.4, 0.38, 0.55), 0.014, k.black);
  lay(plug(4), [foot(4), [2.4, 0.8], [2.35, -2.0], [0.6, -4.35], [-1.5, -5.2], [dish.x + 1.6, dish.z + 0.55]], at(dish, 1.5, 0.38, 0.4), 0.016, k.white);
  lay(plug(5), [foot(5), [2.3, 2.3], [3.6, 2.4], [4.3, 4.2], [3.9, 6.4], [relaySteered.x + 0.16, relaySteered.z - 0.3]], at(relaySteered, 0.12, 1.22, 0), 0.011, k.black);
  lay(V(-0.2, 0.45, 0.1), [[-0.5, 0.35], [-1.9, 0.75], [-4.2, 0.35], [relayFixed.x + 0.35, relayFixed.z + 0.1]], at(relayFixed, 0.12, 1.22, 0), 0.011, k.black);
}

/** Two transit cases left by the installation crew. */
const CASES = [
  { x: 0.7, z: 7.5, yaw: 0.5, w: 0.95, h: 0.42 },
  { x: 1.5, z: 6.75, yaw: 1.25, w: 0.7, h: 0.36 },
];

function addTransitCases(b: PartBuilder, k: Kit) {
  for (const { x, z, yaw, w, h } of CASES) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = yaw;
    g.add(put(softBox(w, h, 0.5, k.white, 0.035), V(0, h / 2 - 0.015, 0)));
    g.add(put(softBox(w + 0.02, 0.022, 0.52, k.black, 0.006), V(0, h * 0.68, 0)));
    for (const s of [-1, 1]) {
      g.add(put(softBox(0.05, h * 0.96, 0.52, k.frame, 0.008), V(s * w * 0.36, h / 2 - 0.012, 0)));
      g.add(put(softBox(0.05, 0.07, 0.02, k.black, 0.004), V(s * w * 0.18, h * 0.66, 0.262)));
    }
    b.add(g);
  }
}

/** Where the support pads press into the soil, with the width of each dent. */
function padPositions(sunAngle: number, earthAngle: number): (Place & { size: number })[] {
  const ring = (at: Place, start: number, radius: number, size: number) =>
    MAST_FACES.map((a) => {
      const p = polar(start + a, radius, 0);
      return { x: at.x + p.x, z: at.z + p.z, size };
    });
  const vault = [-1, 1].flatMap((sx) =>
    [-1, 1].map((sz) => {
      const p = V(sx * 1.02, 0, sz * 0.74).applyAxisAngle(V(0, 1, 0), sunAngle - Math.PI / 2);
      return { x: SITE.vault.x + p.x, z: SITE.vault.z + p.z, size: 0.44 };
    }),
  );
  return [
    ...ring({ x: 0, z: 0 }, 0, 1.62, 0.7),
    ...ring(SITE.dish, radToDeg(earthAngle), 1.45, 0.8),
    ...ring(SITE.array, radToDeg(sunAngle), 1.05, 0.54),
    ...ring(SITE.relayFixed, 30, 0.72, 0.44),
    ...ring(SITE.relaySteered, 30, 0.72, 0.44),
    ...vault,
  ];
}

/** Rover ruts, boot prints and trampled soil from the installation work. */
function groundMarks(ctx: ModelContext, sunAngle: number, earthAngle: number): THREE.Mesh {
  const p = (x: number, z: number) => new THREE.Vector2(x, z);
  const d = new DecalSheet(ctx);
  d.stamp('worked', 0, 0, 7, 7, 0.4, 2)
    .stamp('worked', SITE.dish.x, SITE.dish.z, 6, 6, 1.9, 2)
    .stamp('worked', SITE.vault.x, SITE.vault.z, 5.5, 5, 2.6, 2)
    .stamp('worked', SITE.array.x + 0.4, SITE.array.z + 0.6, 5.5, 5, 0.9, 2)
    .stamp('worked', SITE.relaySteered.x, SITE.relaySteered.z, 3.2, 3.2, 0.2, 1)
    .stamp('worked', SITE.relayFixed.x, SITE.relayFixed.z, 3.2, 3.2, 4.2, 1);
  for (const a of GUY_ANGLES) {
    const at = polar(a, GUY_RADIUS, 0);
    d.stamp('worked', at.x, at.z, 1.8, 1.8, a, 1);
  }
  for (const foot of padPositions(sunAngle, earthAngle)) d.stamp('dent', foot.x, foot.z, foot.size, foot.size, sunAngle - Math.PI / 2, 1);
  d.track([p(3.2, -17), p(4.4, -9), p(5.2, -3.4), p(5.6, 0.2), p(7.4, 1.2), p(9.0, -1.2), p(8.6, -6), p(6.6, -12), p(5.6, -17)], 2.0);
  d.walk([p(5.0, 0.6), p(3.9, 1.9), p(2.0, 2.4), p(0.6, 1.9), p(-1.7, 1.6), p(-2.2, -0.8), p(-2.0, -3.4), p(-2.2, -4.6)], 3);
  d.walk([p(4.6, 1.2), p(4.4, 4.0), p(3.9, 6.2), p(2.2, 7.9), p(-0.4, 7.7), p(-3.0, 8.2), p(-5.0, 7.7)], 9);
  d.walk([p(5.1, -0.2), p(2.3, -2.7), p(-0.6, -4.0), p(-1.4, -6.9), p(-3.4, -8.5), p(-5.7, -7.3)], 14);
  d.walk([p(-1.8, 1.8), p(-3.6, 1.2), p(-5.4, 0.5), p(-7.4, 2.2), p(-7.6, 4.4), p(-6.4, 5.9)], 21);
  return d.build();
}

// ---------------------------------------------------------------------------

/** Earth's direction in the asset's local frame. */
function earthLocal(ctx: ModelContext): THREE.Vector3 {
  const { earthAzimuthDeg, earthElevationDeg } = data.environment;
  const dir = dirFromAzEl(earthAzimuthDeg, earthElevationDeg);
  const origin = ctx.worldToLocal(0, 0);
  const ahead = ctx.worldToLocal(dir.x, dir.z);
  return V(ahead.x - origin.x, dir.y, ahead.z - origin.z).normalize();
}

/** Azimuths of the relay satellites the steered terminal hands over between, in degrees. */
const RELAY_AZIMUTHS = [35, 128, 262, 170];
const DWELL = 26;
const SLEW = 9;

/** Terminal heading at time `t`: long dwells joined by slow, eased slews. */
function relayHeading(t: number): number {
  const step = Math.floor(t / DWELL);
  const n = RELAY_AZIMUTHS.length;
  const from = RELAY_AZIMUTHS[step % n];
  const to = RELAY_AZIMUTHS[(step + 1) % n];
  const k = THREE.MathUtils.smoothstep(t - step * DWELL, DWELL - SLEW, DWELL);
  // While dwelling it still follows the relay's slow drift.
  return degToRad(THREE.MathUtils.lerp(from, to, k) + (t - step * DWELL) * 0.06 * (1 - k));
}

export function comms(ctx: ModelContext): BuiltModel {
  const low = ctx.lowPower;
  const b = new PartBuilder('comms');
  const kit: Kit = {
    frame: surface.aluminium(),
    black: surface.black(),
    white: surface.whitePaint(),
    reflector: surface.reflector(),
    silver: surface.silverFoil(),
    gold: surface.goldFoil(),
    radiator: surface.radiator(),
    cells: surface.cells(),
    label: labelMaterial(),
  };
  const sunAngle = Math.atan2(ctx.sunLocal.x, ctx.sunLocal.z);
  const earth = earthLocal(ctx);

  addMast(b, kit, ctx);
  addEarthTerminal(b, kit, earth, low);
  addRelayPost(b, kit, SITE.relayFixed);
  const parked = new PartBuilder();
  addRelayHead(parked, kit, degToRad(38), low);
  mount(b, parked, V(SITE.relayFixed.x, RELAY_HEAD_Y, SITE.relayFixed.z), 0, sunAngle - Math.PI / 3);
  addRelayPost(b, kit, SITE.relaySteered);
  const steered = b.child('relay-head');
  steered.root.position.set(SITE.relaySteered.x, RELAY_HEAD_Y, SITE.relaySteered.z);
  addRelayHead(steered, kit, degToRad(52), low);
  addVault(b, kit, sunAngle, low);
  addSolarArray(b, kit, sunAngle);
  addBattery(b, kit, sunAngle);
  addCableReel(b, kit, low);
  addTransitCases(b, kit);
  addCables(b, kit, ctx, sunAngle);
  b.attach(groundMarks(ctx, sunAngle, Math.atan2(earth.x, earth.z)), { cast: false });

  const beacon = new Beacon(0xff4a34, 2.4, 0, 0.3);
  beacon.object.position.set(0, MAST_TOP + 2.26, 0);
  b.attach(beacon.object);

  proxyCyl(b, 11, 0.5, -0.2);
  // The gear between the guy wires, which the rover must not drive through.
  proxyBox(b, 2.1, 2.2, 1.4, SITE.vault.x, 1.1, SITE.vault.z).rotation.y = sunAngle - Math.PI / 2;
  proxyBox(b, 3, 4.5, 1.6, SITE.array.x, 2.25, SITE.array.z).rotation.y = sunAngle;
  for (const { x, z } of [SITE.relayFixed, SITE.relaySteered]) proxyCyl(b, 0.8, 2.6, 0, x, z);
  proxyCyl(b, 0.7, 0.8, 0, SITE.battery.x, SITE.battery.z);
  proxyCyl(b, 0.5, 0.8, 0, SITE.reel.x, SITE.reel.z);
  // Taller than the cases are, because the rover climbs over anything lower.
  for (const { x, z, w } of CASES) proxyCyl(b, w / 2 + 0.08, 0.8, 0, x, z);
  for (const a of GUY_ANGLES) {
    const { x, z } = polar(a, GUY_RADIUS - 0.5, 0);
    proxyCyl(b, 0.8, 1.4, 0, x, z);
  }
  proxyCyl(b, 1.4, MAST_TOP + 2.5);
  proxyBox(b, 3.6, 4.6, 3.6, SITE.dish.x, 2.3, SITE.dish.z);

  const update = (t: number) => {
    beacon.update(t);
    steered.root.rotation.y = relayHeading(t);
  };
  update(0);

  const built = b.build();
  return { root: built.root, detail: built.detail, radius: 11, update };
}
