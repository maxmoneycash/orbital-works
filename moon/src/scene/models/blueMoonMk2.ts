import * as THREE from 'three';
import { PartBuilder } from '../build';
import { Beacon } from '../materials';
import { EXHAUST, landingPad, PAD_Y, proxyCyl, TAU, V } from './common';
import {
  along,
  boxUv,
  capsuleProfile,
  Decals,
  drapedShell,
  Hardware,
  onHull,
  openingOutline,
  openSkirt,
  plate,
  polar,
  radialFrame,
  ringAngles,
  roundedSlab,
  shifted,
  skin,
  TILE,
  turned,
  wrappedBox,
  type OpenSkirtSpec,
  type Profile,
} from './lander-parts';
import type { BuiltModel, ModelContext } from './types';

/**
 * Blue Moon MK2: crewed lander, 16 m tall. From the ground up: three engines under a blue base ring,
 * a white shielded crew cabin with hatch, porch and ladder, four gold LOX tanks in bronze-framed bays
 * behind flat radiators, an interstage truss and a gold liquid-hydrogen tank crowned by thruster pods.
 */

const BAY = ringAngles(4);
const LEG = ringAngles(4, TAU / 8);

const RING_TOP = 2.6;
const CABIN_TOP = 5.92;
const CABIN_R = 2.7;
const BAY_TOP = 9.02;
const TANK_BASE = 10.5;
const TANK_R = 2.55;
const DOME_Y = 13.2;
const DOME_H = 1.9;
const HATCH_Y = 4.12;
const SILL_Y = 3.02;
/** Hatch heading relative to the Sun, so light rakes across the cabin wall. */
const FRONT_FROM_SUN = 0.8;

const TANK_BAY: OpenSkirtSpec = {
  y0: CABIN_TOP,
  y1: BAY_TOP,
  radius: () => 2.62,
  count: 4,
  halfWidth: 1.16,
  openY0: CABIN_TOP + 0.05,
  openY1: BAY_TOP - 0.14,
  chamfer: 0.5,
  lip: 0.24,
  tile: TILE.foil,
  drape: { amp: 0.03, folds: 30, seed: 401 },
  cols: 8,
};

const CELLS = { cols: 8, rows: 6, from: '#1b2446', to: '#0a0f22', gap: '#8d9198', gapWidth: 0.035, buses: 2 };

interface Skins {
  white: THREE.Material;
  cloth: THREE.Material;
  gold: THREE.Material;
  bronze: THREE.Material;
  /** Lit port and work lights. */
  lamp: THREE.Material;
}

const ENGINE_EXITS = ringAngles(3).map((a) => polar(a, 0.6, 1.62));

export function blueMoonMk2(ctx: ModelContext): BuiltModel {
  const b = new PartBuilder('blue-moon-mk2');
  const pad = landingPad(b, 24, 0xffc98a);
  const L = b.child('lander');
  L.root.position.y = PAD_Y;
  L.root.rotation.y = Math.atan2(ctx.sunLocal.x, ctx.sunLocal.z) - FRONT_FROM_SUN;

  const hw = new Hardware(L, ctx.lowPower, 2001);
  const decals = new Decals(L);
  const skins: Skins = {
    white: skin.shield(),
    cloth: skin.blanket(),
    gold: skin.foil(0xcba862, { roughness: 0.4, normalScale: new THREE.Vector2(0.65, 0.65) }),
    bronze: skin.foil(0x8a5c3c),
    lamp: new THREE.MeshStandardMaterial({ color: 0x1a1712, emissive: 0xffdca8, emissiveIntensity: 1.7, roughness: 0.4 }),
  };
  buildBase(hw);
  buildCabin(hw, decals, skins);
  buildHatch(hw, decals, skins);
  buildPorch(hw);
  buildTankBay(hw, decals, skins);
  buildHydrogenTank(hw, decals, skins);
  buildThrusterPods(hw, skins);
  buildSolarArrays(hw);
  LEG.forEach((a, k) => buildLeg(hw, skins, a, k));

  const beacon = new Beacon(0xff5a4d, 2.4, 0, 0.3);
  beacon.object.position.set(0, 15.62, 0);
  L.attach(beacon.object);

  proxyCyl(b, 24, 0.5, 0);
  proxyCyl(L, 4.2, 5.8, 0.1);
  proxyCyl(L, 3, 10, 5.9);

  const built = b.build();
  return {
    root: built.root,
    detail: built.detail,
    radius: 28,
    lander: { body: L.root, nozzles: ENGINE_EXITS.map((at) => ({ at, radius: 0.47 })), tint: EXHAUST.hydrolox, size: 1.6 },
    update(t) {
      beacon.update(t);
      pad.update(t);
    },
  };
}

/** Engine cluster in its shroud, thrust-structure closeout and the blue base ring. */
function buildBase(hw: Hardware) {
  for (const at of ENGINE_EXITS) hw.engine(at, 0.47, 1.0, 2.9);
  const n = hw.seg(48);
  // Shroud, inside and out, then the flat closeout that carries the plume heat shield.
  hw.put(turned([[1.24, 1.96], [1.34, 2.36]], n), 'steel');
  hw.put(turned([[1.32, 2.36], [1.22, 1.96], [1.24, 1.96]], n), 'black');
  hw.put(turned([[0, 2.5], [1.32, 2.36]].reverse() as [number, number][], n), 'black');
  hw.put(turned([[1.3, 2.3], [2.5, 2.04]], n), 'darkSteel');
  hw.put(turned([[2.46, 2.04], [2.56, 2.04], [2.6, 2.34]], hw.seg(64)), 'white');
  hw.put(
    turned([[2.58, 2.33], [2.88, 2.33], [2.88, 2.4], [2.82, 2.42], [2.82, 2.52], [2.88, 2.54], [2.88, RING_TOP], [2.66, RING_TOP]], hw.seg(64)),
    'blue',
  );
  hw.bolts(
    ringAngles(hw.seg(48)).map((a) => onHull(a, 2.82, 2.47)),
    0.018,
    'silver',
  );
  // Work ports and purge fittings between the legs.
  for (const a of ringAngles(8, 0.2)) hw.box(0.3, 0.12, 0.05, 'white', onHull(a, 2.6, 2.2), { detail: true });
}

/** Pressurised cabin: shield panels over a puffy lower blanket, with external equipment. */
function buildCabin(hw: Hardware, decals: Decals, { white, cloth }: Skins) {
  const segs = hw.seg(76);
  const flat = { amp: 0, folds: 4, seed: 410 };
  hw.skinned(drapedShell([[CABIN_R, 3.3], [CABIN_R, CABIN_TOP]], TILE.shield, flat, segs, 3), white);
  hw.skinned(drapedShell([[2.68, RING_TOP], [2.76, 2.7], [2.77, 3.2], [2.7, 3.34]], TILE.blanket, { amp: 0.06, folds: 38, seed: 411 }, segs, 0.14), cloth);
  hw.put(turned([[CABIN_R + 0.01, 3.31], [CABIN_R + 0.03, 3.31], [CABIN_R + 0.03, 3.36], [CABIN_R + 0.01, 3.36]], segs), 'grey', undefined, { detail: true });
  hw.put(turned([[CABIN_R, CABIN_TOP - 0.05], [CABIN_R + 0.05, CABIN_TOP - 0.05], [CABIN_R + 0.05, CABIN_TOP + 0.02], [2.3, CABIN_TOP + 0.02]], segs), 'white');
  decals.wrapped('blueMoon', 2.1, 0, CABIN_R + 0.012, 5.62);

  // Handholds in pairs around the hatch bay and beside the umbilical plate.
  for (const [a, y] of [
    [-0.42, 4.2],
    [0.42, 4.2],
    [1.18, 4.5],
    [1.98, 4.5],
    [-1.25, 4.4],
  ]) {
    grabRail(hw, onHull(a, CABIN_R, y), 0.62);
  }
  umbilicalPlate(hw, decals, onHull(1.58, CABIN_R + 0.02, 4.3));

  // Flush service panels with quarter-turn fasteners.
  for (const [a, y, w, h] of [
    [2.75, 4.0, 0.9, 0.7],
    [3.5, 4.6, 0.7, 0.9],
    [-1.62, 4.0, 0.8, 0.8],
  ]) {
    const frame = onHull(a, CABIN_R - 0.02, y);
    hw.put(roundedSlab(w, h, 0.08, 0.06), 'white', frame);
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 0, 1]) hw.bolts([shifted(frame, sx * (w / 2 - 0.06), sy * (h / 2 - 0.06), 0.06)], 0.018, 'silver');
    }
  }

  // Communications disc on a stub boom.
  const root = polar(-1.42, CABIN_R, 5.62);
  const tip = polar(-1.42, CABIN_R + 0.42, 5.66);
  hw.member(root, tip, 0.04, 'white', { fitting: 'silver' });
  const aim = along(tip, tip.clone().add(polar(-1.0, 1, 0.35)));
  hw.put(turned([[0, 0.02], [0.3, 0.02], [0.34, 0.05], [0.34, 0.08], [0, 0.09]], hw.seg(28)), 'white', aim);
  for (const a of [0, Math.PI / 2]) hw.box(0.62, 0.012, 0.012, 'grey', shifted(aim, 0, 0.092, 0).multiply(new THREE.Matrix4().makeRotationY(a)), { detail: true });

  // Descent cameras under foil hoods, looking down past the ring.
  for (const a of [0.62, -0.62, 2.4, -2.4]) {
    const f = onHull(a, CABIN_R + 0.1, 5.3, 0.7);
    hw.box(0.2, 0.18, 0.28, 'white', f);
    hw.put(new THREE.CylinderGeometry(0.06, 0.06, 0.06, 14).rotateX(Math.PI / 2), 'black', shifted(f, 0, 0, 0.16), { detail: true });
    hw.put(new THREE.CircleGeometry(0.045, 14), 'lens', shifted(f, 0, 0, 0.192), { detail: true });
  }
}

/** Tubular handhold on two standoffs, `length` tall. */
function grabRail(hw: Hardware, frame: THREE.Matrix4, length: number) {
  const at = (y: number, z: number) => V(0, y, z).applyMatrix4(frame);
  const h = length / 2;
  hw.member(at(-h, 0.09), at(h, 0.09), 0.018, 'yellow', { detail: true });
  for (const s of [-1, 1]) hw.member(at(s * h * 0.92, 0), at(s * h * 0.92, 0.09), 0.022, 'silver', { detail: true });
}

/** Ground-service connector plate with capped fluid and power fittings. */
function umbilicalPlate(hw: Hardware, decals: Decals, frame: THREE.Matrix4) {
  hw.box(0.9, 0.6, 0.12, 'grey', frame);
  const caps: [number, number, number, 'silver' | 'copper' | 'blue' | 'red'][] = [
    [-0.28, 0.1, 0.09, 'silver'],
    [0, 0.1, 0.09, 'silver'],
    [0.28, 0.1, 0.07, 'copper'],
    [-0.28, -0.16, 0.05, 'blue'],
    [-0.12, -0.16, 0.05, 'red'],
  ];
  for (const [x, y, r, finish] of caps) {
    const cap = turned([[r * 1.25, 0], [r * 1.25, 0.03], [r, 0.03], [r, 0.11], [r * 0.8, 0.13], [0, 0.13]], hw.seg(16)).rotateX(Math.PI / 2);
    hw.put(cap, finish, shifted(frame, x, y, 0.06), { detail: true });
  }
  decals.flat('cryoO2', 0.3, shifted(frame, 0.2, -0.17, 0.066));
}

/** Rectangular frame `w` × `h` with a rounded opening `band` in from its edge; front face at z = `depth`. */
function hatchFrame(w: number, h: number, band: number, corner: number, depth: number): THREE.BufferGeometry {
  const outer = new THREE.Shape([V2(-w / 2, -h / 2), V2(w / 2, -h / 2), V2(w / 2, h / 2), V2(-w / 2, h / 2)]);
  const x = w / 2 - band;
  const y = h / 2 - band;
  const hole = new THREE.Path();
  hole.absarc(x - corner, y - corner, corner, 0, Math.PI / 2, false);
  hole.absarc(-x + corner, y - corner, corner, Math.PI / 2, Math.PI, false);
  hole.absarc(-x + corner, -y + corner, corner, Math.PI, Math.PI * 1.5, false);
  hole.absarc(x - corner, -y + corner, corner, Math.PI * 1.5, TAU, false);
  outer.holes.push(hole);
  return new THREE.ExtrudeGeometry(outer, { depth, bevelEnabled: true, bevelSize: 0.015, bevelThickness: 0.015, bevelSegments: 1, curveSegments: 6 });
}

const V2 = (x: number, y: number) => new THREE.Vector2(x, y);

/** Crew hatch: proud frame, rounded door with port, latch dogs, hinge arms and handles. */
function buildHatch(hw: Hardware, decals: Decals, { lamp }: Skins) {
  const frame = onHull(0, CABIN_R - 0.1, HATCH_Y);
  const fine = { detail: true };
  hw.put(hatchFrame(1.3, 2.06, 0.15, 0.24, 0.2), 'white', frame);
  hw.put(roundedSlab(0.99, 1.75, 0.23, 0.13), 'black', frame);
  hw.put(roundedSlab(0.93, 1.69, 0.21, 0.18, 0.02), 'white', frame);
  hw.put(roundedSlab(0.76, 1.5, 0.16, 0.012, 0.004), 'grey', shifted(frame, 0, 0, 0.18), fine);
  hw.put(roundedSlab(0.72, 1.46, 0.15, 0.02, 0.006), 'white', shifted(frame, 0, 0, 0.18), fine);

  // Port with its retaining ring.
  const port = shifted(frame, 0, 0.42, 0.2);
  const ring = turned([[0.13, 0], [0.13, 0.025], [0.085, 0.035], [0.085, 0.004]], hw.seg(24)).rotateX(Math.PI / 2);
  hw.put(ring, 'silver', port, fine);
  hw.skinned(new THREE.CircleGeometry(0.086, hw.seg(24)), lamp, shifted(port, 0, 0, 0.008), fine);
  hw.bolts(
    ringAngles(8).map((a) => shifted(port, Math.sin(a) * 0.112, Math.cos(a) * 0.112, 0.024)),
    0.009,
  );
  // Rotary handle, equalisation valve and pull bar.
  hw.put(new THREE.CylinderGeometry(0.06, 0.07, 0.05, hw.seg(18)).rotateX(Math.PI / 2), 'steel', shifted(frame, 0.12, 0.02, 0.215), fine);
  hw.box(0.3, 0.05, 0.035, 'silver', shifted(frame, 0.22, 0.02, 0.25), fine);
  hw.put(new THREE.CylinderGeometry(0.035, 0.035, 0.05, 12).rotateX(Math.PI / 2), 'silver', shifted(frame, 0, -0.38, 0.215), fine);
  decals.flat('rescue', 0.24, shifted(frame, -0.18, 0.02, 0.205));
  decals.flat('arrow', 0.12, shifted(frame, 0.2, -0.12, 0.205));

  // Latch dogs down both edges and hinge arms on the right.
  for (const s of [-1, 1]) {
    for (const y of [-0.62, -0.22, 0.22, 0.62]) {
      hw.box(0.12, 0.07, 0.05, 'silver', shifted(frame, s * 0.47, y, 0.22), fine);
      hw.bolts([shifted(frame, s * 0.44, y, 0.245)], 0.016);
    }
  }
  for (const y of [-0.42, 0.42]) {
    hw.box(0.3, 0.1, 0.05, 'steel', shifted(frame, 0.5, y, 0.24), fine);
    hw.member(V(0.6, y - 0.12, 0.24).applyMatrix4(frame), V(0.6, y + 0.12, 0.24).applyMatrix4(frame), 0.03, 'silver', fine);
  }
  for (const s of [-1, 1]) grabRail(hw, onHull(s * Math.asin(0.78 / CABIN_R), CABIN_R, HATCH_Y - 0.1), 1.3);
  // Rain-lip light bar above the frame.
  hw.box(0.72, 0.1, 0.16, 'white', shifted(frame, 0, 1.14, 0.18));
  hw.skinned(new THREE.PlaneGeometry(0.6, 0.06).rotateX(Math.PI / 2.6), lamp, shifted(frame, 0, 1.088, 0.235), fine);
}

/** Grated porch at the hatch sill, its hand loops and the ladder to the surface. */
function buildPorch(hw: Hardware) {
  const fine = { detail: true };
  const at = (x: number, y: number, z: number) => new THREE.Matrix4().makeTranslation(x, y, z);
  const back = CABIN_R + 0.1;
  const front = 3.62;
  const depth = front - back;
  const mid = (front + back) / 2;
  const w = 1.3;
  for (const s of [-1, 1]) hw.box(0.05, 0.1, depth, 'silver', at((s * w) / 2, SILL_Y - 0.05, mid));
  for (const z of [back, mid, front]) hw.box(w, 0.09, 0.05, 'silver', at(0, SILL_Y - 0.055, z));
  for (let i = 1; i < 16; i++) hw.box(0.012, 0.035, depth, 'steel', at(-w / 2 + (i * w) / 16, SILL_Y - 0.018, mid), fine);
  for (let i = 1; i < 7; i++) hw.box(w, 0.02, 0.01, 'steel', at(0, SILL_Y - 0.026, back + (i * depth) / 7), fine);
  for (const s of [-1, 1]) {
    const x = s * w * 0.5;
    hw.member(V(x, SILL_Y - 0.1, front - 0.05), V(x * 0.96, 2.44, 2.84), 0.03, 'silver', { fitting: 'steel' });
    // Hand loop: up from the porch edge, over, and back to the cabin wall.
    hw.cable(
      [V(x, SILL_Y, front - 0.04), V(x, SILL_Y + 0.8, front - 0.04), V(x, SILL_Y + 1.0, front - 0.16), V(x, SILL_Y + 1.02, mid), V(x, SILL_Y + 1.0, 2.62)],
      0.022,
      'yellow',
    );
    hw.member(V(x, SILL_Y, mid), V(x, SILL_Y + 1.02, mid), 0.018, 'silver', fine);
  }

  const top = SILL_Y - 0.02;
  const kick = 0.92;
  const rail = (s: number, f: number) => V(s * 0.34, top * (1 - f) - 0.02 * f, front + 0.05 + kick * f);
  for (const s of [-1, 1]) {
    const a = rail(s, 0);
    const b = rail(s, 1);
    const len = a.distanceTo(b);
    hw.box(0.05, len, 0.09, 'silver', along(a, b).multiply(new THREE.Matrix4().makeTranslation(0, len / 2, 0)));
    hw.box(0.12, 0.05, 0.2, 'dust', at(b.x, 0.0, b.z));
    // Spreader back to the base ring keeps the ladder off the hull.
    hw.member(rail(s, 0.42), V(s * 0.5, 2.36, 2.8), 0.02, 'silver', { fitting: 'steel' });
  }
  const rungs = Math.floor(top / 0.3);
  for (let i = 1; i <= rungs; i++) {
    const f = (i * 0.3) / top;
    hw.member(rail(-1, f), rail(1, f), 0.019, i > rungs - 2 ? 'dust' : 'steel', { sides: 8 });
  }
}

/** Four LOX tanks in bronze-framed bays, with radiators over the solid webs. */
function buildTankBay(hw: Hardware, decals: Decals, { gold, bronze }: Skins) {
  for (const geo of openSkirt(TANK_BAY)) hw.skinned(geo, bronze);
  const height = BAY_TOP - CABIN_TOP;
  hw.put(turned([[1.0, CABIN_TOP], [1.0, BAY_TOP]], hw.seg(24)), 'black');
  hw.put(turned([[2.6, BAY_TOP - 0.03], [0.9, BAY_TOP - 0.03]], hw.seg(48)), 'black');
  hw.put(turned([[2.6, CABIN_TOP + 0.03], [0.9, CABIN_TOP + 0.05]], hw.seg(48)), 'black');
  const web: [number, number][] = [
    [0.9, 0],
    [2.6, 0],
    [2.6, height],
    [0.9, height],
  ];
  for (const a of LEG) hw.put(plate(web, 0.06), 'black', radialFrame(a).multiply(new THREE.Matrix4().makeTranslation(0, CABIN_TOP, 0)));

  const capsule = capsuleProfile(0.93, 2.5, 0.62, 7);
  BAY.forEach((a, k) => {
    hw.skinned(drapedShell(capsule, TILE.foil, { amp: 0.02, folds: 24, seed: 430 + k }, hw.seg(40), 0.2), gold, onHull(a, 1.92, 7.44));
    const loop = openingOutline(TANK_BAY).map(([x, y]) => polar(a + x / 2.62, 2.64, y));
    loop.forEach((p, i) => hw.member(p, loop[(i + 1) % loop.length], 0.028, 'bronze', { detail: true, sides: 6 }));
    // Neck fitting and tie struts at the top; drain and valve at the bottom.
    hw.put(turned([[0.32, 0], [0.32, 0.07], [0.12, 0.1], [0.12, 0.3]], hw.seg(20)), 'silver', onHull(a, 1.92, 8.66));
    hw.box(0.7, 0.08, 0.2, 'silver', onHull(a, 2.3, CABIN_TOP + 0.09), { detail: true });
    hw.box(0.18, 0.18, 0.18, 'steel', onHull(a, 2.32, CABIN_TOP + 0.2), { detail: true });
    for (const s of [-1, 1]) {
      hw.member(polar(a + s * 0.06, 2.0, 8.7), polar(a + s * 0.36, 2.45, 8.92), 0.026, 'silver', { detail: true });
      hw.member(polar(a + s * 0.05, 2.0, 6.24), polar(a + s * 0.34, 2.48, 6.0), 0.03, 'silver', { detail: true });
      hw.cable([polar(a + s * 0.03, 2.34, 6.16), polar(a + s * 0.16, 2.5, 6.2), polar(a + s * 0.3, 2.45, 6.06)], 0.02, 'blue');
    }
  });

  LEG.forEach((a) => radiator(hw, a));
  decals.flat('cryoO2', 0.34, onHull(LEG[0] + 0.335, 2.67, 6.5));
}

/** Flat radiator panel hung off the bay web, with louvre slots, hinges and coolant hoses at its head. */
function radiator(hw: Hardware, a: number) {
  const w = 1.62;
  const h = 3.08;
  const frame = onHull(a, 2.86, CABIN_TOP + 0.02 + h / 2);
  hw.box(w, h, 0.05, 'darkSteel', shifted(frame, 0, 0, -0.045));
  for (const k of [-1, 0, 1]) {
    // Three panels separated by shadow gaps.
    hw.box(w - 0.03, h / 3 - 0.02, 0.05, 'grey', shifted(frame, 0, (k * h) / 3, 0));
    for (const x of k === 0 ? [0] : [-0.24, 0.24]) {
      for (const y of [-0.05, 0.05]) hw.box(0.2, 0.022, 0.02, 'darkSteel', shifted(frame, x, (k * h) / 3 + y, 0.03), { detail: true });
    }
    for (const sx of [-1, 1]) {
      hw.bolts([shifted(frame, sx * 0.74, (k * h) / 3 - 0.44, 0.025), shifted(frame, sx * 0.74, (k * h) / 3 + 0.44, 0.025)], 0.016);
      hw.member(V(sx * 0.6, (k * h) / 3, -0.06).applyMatrix4(frame), V(sx * 0.6, (k * h) / 3 - 0.06, -0.3).applyMatrix4(frame), 0.028, 'silver', {
        detail: true,
      });
    }
  }
  for (const x of [-0.09, 0, 0.09]) {
    hw.cable(
      [
        V(x, h / 2 - 0.02, -0.04).applyMatrix4(frame),
        V(x, h / 2 + 0.14, 0.02).applyMatrix4(frame),
        V(x, h / 2 + 0.2, -0.1).applyMatrix4(frame),
        V(x, h / 2 + 0.1, -0.26).applyMatrix4(frame),
      ],
      0.018,
      x === 0 ? 'silver' : 'black',
    );
  }
  hw.box(0.34, 0.1, 0.12, 'silver', shifted(frame, 0, h / 2 + 0.02, -0.06), { detail: true });
}

/** Interstage truss under bronze foil and the domed hydrogen tank in gold. */
function buildHydrogenTank(hw: Hardware, decals: Decals, { gold, bronze }: Skins) {
  const segs = hw.seg(76);
  const ring = (y: number, r: number, h: number, finish: 'bronze' | 'gold' | 'silver') =>
    hw.put(turned([[r - 0.08, y], [r, y], [r, y + h], [r - 0.08, y + h]], segs), finish);
  hw.skinned(drapedShell([[2.6, BAY_TOP], [2.5, 9.3], [2.5, TANK_BASE - 0.1], [2.54, TANK_BASE]], TILE.foil, { amp: 0.05, folds: 28, seed: 440 }, segs, 0.2), bronze);
  ring(BAY_TOP - 0.02, 2.72, 0.11, 'bronze');
  ring(TANK_BASE - 0.06, 2.64, 0.06, 'gold');
  ring(TANK_BASE + 0.12, 2.62, 0.05, 'gold');

  // V struts carrying the tank down to the bay corners.
  const nodes = 8;
  for (let i = 0; i < nodes; i++) {
    const a = (i / nodes) * TAU;
    const half = Math.PI / nodes;
    const head = polar(a + half, 2.6, TANK_BASE - 0.08);
    for (const s of [0, 1]) hw.member(polar(a + s * 2 * half, 2.64, BAY_TOP + 0.12), head, 0.036, 'gold', { sides: 6 });
    hw.box(0.2, 0.16, 0.08, 'gold', onHull(a + half, 2.62, TANK_BASE - 0.1));
    hw.box(0.24, 0.14, 0.09, 'gold', onHull(a, 2.66, BAY_TOP + 0.13));
  }

  const dome: [number, number][] = Array.from({ length: 11 }, (_, i) => {
    const t = (i / 10) * (Math.PI / 2);
    return [Math.max(0.001, Math.cos(t) * TANK_R), DOME_Y + Math.sin(t) * DOME_H];
  });
  const barrel: Profile = [
    [2.5, TANK_BASE],
    [TANK_R, TANK_BASE + 0.18],
    [TANK_R, DOME_Y],
  ];
  hw.skinned(drapedShell(barrel, TILE.foil, { amp: 0.045, folds: 26, seed: 441 }, segs, 0.16), gold);
  hw.skinned(drapedShell(dome, TILE.foil, { amp: 0.04, folds: 26, seed: 442 }, segs, 0.2), gold);
  ring(DOME_Y - 0.02, TANK_R + 0.022, 0.035, 'gold');
  // Vent and pressurisation boss on the crown.
  hw.put(turned([[0.5, 15.04], [0.5, 15.12], [0.2, 15.14], [0.2, 15.34], [0.0, 15.34]], hw.seg(24)), 'silver');

  decals.wrapped('flag', 1.35, 0.04, TANK_R + 0.06, 12.62);
  decals.wrapped('mark2', 1.35, 0.04, TANK_R + 0.06, 11.72);
  decals.wrapped('cryoH2', 0.42, -0.62, TANK_R + 0.05, 11.0);

  // Feed line down the flank with standoff clamps.
  const pipe = 2.25;
  hw.cable([polar(pipe, TANK_R, 11.0), polar(pipe, 2.72, 10.8), polar(pipe, 2.74, 9.9), polar(pipe, 2.74, 9.2), polar(pipe - 0.04, 2.5, 8.9)], 0.055, 'silver');
  for (const y of [10.5, 9.9, 9.3]) hw.box(0.2, 0.05, 0.16, 'steel', onHull(pipe, 2.7, y), { detail: true });
  for (const y of [9.2, 10.6, 12.1]) {
    const from = polar(1.05, 2.56, y);
    hw.member(from, polar(1.05, 2.98, y + 0.04), 0.035, 'silver', { fitting: 'steel' });
  }
}

/** Gold thruster pods on crossed beams above the dome, two of them with work lights. */
function buildThrusterPods(hw: Hardware, { gold, lamp }: Skins) {
  const r = 2.36;
  const y = 15.52;
  for (const a of [0, Math.PI / 2]) {
    const beam = wrappedBox(0.14, 2 * r, 0.14, 0.02);
    hw.skinned(boxUv(beam.rotateX(Math.PI / 2), 0.8), gold, new THREE.Matrix4().makeRotationY(a).setPosition(0, y, 0));
  }
  BAY.forEach((a, k) => {
    const pod = onHull(a, r, y);
    hw.skinned(boxUv(wrappedBox(0.36, 0.86, 0.36, 0.03), 0.8), gold, pod);
    for (const s of [-1, 1]) {
      hw.member(V(s * 0.12, -0.42, 0).applyMatrix4(pod), polar(a + s * 0.3, 2.34, DOME_Y + 0.78), 0.032, 'gold', { fitting: 'bronze' });
      for (const dy of [0.2, -0.16]) hw.nozzle(along(V(s * 0.16, dy, 0).applyMatrix4(pod), V(s, dy, 0.18).applyMatrix4(pod)), 0.085, 0.19);
    }
    hw.nozzle(along(V(0, 0.02, 0.16).applyMatrix4(pod), V(0, 0.02, 1).applyMatrix4(pod)), 0.085, 0.19);
    hw.nozzle(along(V(0, 0.4, 0).applyMatrix4(pod), V(0, 1.4, 0).applyMatrix4(pod)), 0.085, 0.19);
    hw.cable([V(0.1, -0.4, -0.1).applyMatrix4(pod), polar(a + 0.06, 2.2, 14.6), polar(a + 0.1, 1.9, 14.52), polar(a + 0.3, 0.9, 15.0), polar(a, 0.3, 15.12)], 0.022, 'black');
    if (k !== 0 && k !== 3) return;
    const light = onHull(a, r + 0.16, y - 0.56, 0.95);
    hw.box(0.34, 0.2, 0.1, 'darkSteel', light);
    hw.skinned(new THREE.PlaneGeometry(0.28, 0.14), lamp, shifted(light, 0, 0, 0.056));
  });
}

/** Two small two-segment arrays on masts beside the hydrogen tank, both facing the Sun. */
function buildSolarArrays(hw: Hardware) {
  const glass = skin.cells(CELLS);
  const w = 1.6;
  const h = 1.42;
  for (const side of [-1, 1]) {
    const a = FRONT_FROM_SUN + side * 1.68;
    const centre = polar(a, 3.62, 10.86);
    const face = new THREE.Matrix4().makeRotationY(FRONT_FROM_SUN).setPosition(centre);
    for (const s of [-1, 1]) {
      const seg = shifted(face, 0, s * (h / 2 + 0.02), 0);
      hw.box(w, h, 0.05, 'silver', shifted(seg, 0, 0, -0.03));
      hw.skinned(boxUv(plate(rectangle(w - 0.07, h - 0.07), 0.01), [w - 0.07, h - 0.07]), glass, shifted(seg, 0, 0, 0.004));
      for (const x of [-0.5, 0, 0.5]) hw.box(0.05, h, 0.05, 'steel', shifted(seg, x, 0, -0.08), { detail: true });
      hw.box(w, 0.05, 0.05, 'steel', shifted(seg, 0, s * 0.4, -0.08), { detail: true });
    }
    for (const x of [-0.6, 0.6]) hw.box(0.12, 0.1, 0.09, 'steel', shifted(face, x, 0, -0.04), { detail: true });
    // Mast behind the panel, held off the truss rings by two arms.
    const mast = (y: number) => V(0, y, -0.14).applyMatrix4(face);
    hw.member(mast(-1.62), mast(1.2), 0.05, 'silver', { sides: 10 });
    hw.member(mast(-1.55), polar(a, 2.7, BAY_TOP + 0.06), 0.04, 'silver', { fitting: 'steel' });
    hw.member(mast(-0.3), polar(a, 2.6, TANK_BASE + 0.14), 0.04, 'silver', { fitting: 'steel' });
    hw.put(new THREE.CylinderGeometry(0.11, 0.11, 0.24, hw.seg(18)), 'white', new THREE.Matrix4().setPosition(mast(-1.62)));
    hw.cable([mast(-1.5), polar(a + 0.06, 3.1, 9.1), polar(a + 0.08, 2.72, 9.12)], 0.02, 'black');
  }
}

const rectangle = (w: number, h: number): [number, number][] => [
  [-w / 2, -h / 2],
  [w / 2, -h / 2],
  [w / 2, h / 2],
  [-w / 2, h / 2],
];

/** Sleeve outline: cloth gathered by a tie every `pitch` metres. */
function sleeveProfile(length: number, r: number, pitch: number): Profile {
  const n = Math.max(1, Math.round(length / pitch));
  const step = length / n;
  const out: [number, number][] = [[r * 0.3, 0], [r * 0.85, 0.02]];
  for (let i = 0; i < n; i++) {
    out.push([r, i * step + 0.07], [r, (i + 1) * step - 0.07], [r * 0.9, (i + 1) * step]);
  }
  out.push([r * 0.3, length + 0.02]);
  return out;
}

/** Cloth-sleeved landing leg: fairing, jointed main strut, two ground struts and two knee braces. */
function buildLeg(hw: Hardware, { cloth }: Skins, a: number, k: number) {
  const sleeve = (from: THREE.Vector3, to: THREE.Vector3, r: number, pitch: number, seed: number) =>
    hw.skinned(drapedShell(sleeveProfile(from.distanceTo(to), r, pitch), TILE.blanket, { amp: r * 0.12, folds: 5, seed }, hw.seg(12), 0.6), cloth, along(from, to));

  const top = polar(a, 3.0, 5.02);
  const knee = polar(a, 4.3, 3.3);
  const foot = polar(a, 6.2, 0.2);
  const seed = 460 + k * 10;

  // Fairing over the upper joint, tapering back into the cabin wall.
  const side: [number, number][] = [
    [2.6, 4.55],
    [2.98, 4.86],
    [3.22, 5.06],
    [2.78, CABIN_TOP - 0.04],
    [2.6, CABIN_TOP - 0.04],
  ];
  const fairing = radialFrame(a).multiply(new THREE.Matrix4().makeTranslation(0, 0, 0.42));
  hw.put(plate(side, 0.84), 'white', fairing);
  for (const s of [-0.34, 0.34]) {
    hw.bolts(
      [0.12, 0.37, 0.62, 0.87].map((f) => along(polar(a, 3.22 - 0.44 * f, 5.06 + (CABIN_TOP - 5.1) * f).add(V(Math.cos(a) * s, 0, -Math.sin(a) * s)), polar(a, 9, 8.2)).multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2))),
      0.018,
      'silver',
    );
  }

  sleeve(top, knee, 0.115, 0.75, seed);
  sleeve(knee, foot, 0.15, 0.9, seed + 1);
  hw.skinned(drapedShell(capsuleProfile(0.21, 0.5, 0.2, 4), TILE.blanket, { amp: 0.02, folds: 5, seed: seed + 2 }, hw.seg(14), 0.14), cloth, along(knee, foot));

  for (const s of [-1, 1]) {
    const ring = polar(a + s * 0.42, 2.72, 2.3);
    sleeve(ring, knee.clone().lerp(foot, 0.9), 0.1, 0.9, seed + 4 + s);
    hw.clevis(ring, polar(a + s * 0.42, 1, -0.3).normalize(), 0.09, 'white');
    const upper = polar(a + s * 0.36, 2.9, 2.62);
    const near = knee.clone().lerp(upper, 0.05);
    sleeve(near, upper, 0.07, 0.6, seed + 7 + s);
    hw.clevis(upper, polar(a + s * 0.36, 1, 0.2).normalize(), 0.07, 'white');
    // Damper clamp halfway along the brace.
    const mid = near.clone().lerp(upper, 0.5);
    hw.box(0.16, 0.14, 0.16, 'steel', along(mid, upper), { detail: true });
  }
  hw.footpad(polar(a, 6.2, -0.012), 0.46);
  hw.member(foot, polar(a, 6.22, 0.1), 0.09, 'dust', { sides: 14 });
}
