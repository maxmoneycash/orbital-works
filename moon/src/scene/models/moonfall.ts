import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PartBuilder } from '../build';
import { fbm, makeNoise } from '../noise';
import { TAU, V, proxyBox } from './common';
import {
  DecalSheet,
  bakeLamps,
  glowPart,
  groundLightTexture,
  blanketBox,
  blanketSphere,
  drum,
  dustRayTexture,
  footpad,
  hose,
  labelMaterial,
  labelPlate,
  lampLight,
  nozzle,
  polar,
  put,
  rod,
  softBox,
  surface,
  sweptSkin,
  type Blocked,
  type Label,
  type Lamp,
} from './tex-comms';
import type { BuiltModel, ModelContext } from './types';

/**
 * MoonFall scout team: three propulsive hoppers of about 2.0 m x 1.2 m each, after the full-size
 * mockup and artwork published in December 2026. An octahedral tube frame (triangular top ring, three
 * lower nodes) stands on three legs around a foil-wrapped propellant sphere, with six hydrazine
 * thrusters in pairs at the lower nodes and one fixed upright solar panel. Only one hopper flies at a time.
 */

const LUNAR_G = 1.62;

// ---------------------------------------------------------------------------
// Airframe (local frame: origin on the ground, solar panel facing +Z)

const LEG_ANGLES = [60, 180, 300];
const NODE_ANGLES = [0, 120, 240];
const TOP = LEG_ANGLES.map((a) => polar(a, 0.6, 1.14));
const LOW = NODE_ANGLES.map((a) => polar(a, 0.56, 0.42));
const FEET = LEG_ANGLES.map((a) => polar(a, 0.86, 0.075));
const TANK = { y: 0.8, r: 0.385 };
/** Height of the pivot used when a hopper leans in flight, close to its centre of mass. */
const CG_HEIGHT = 0.75;
/** Exhaust plane and position of the six thrusters. */
const THRUSTERS = NODE_ANGLES.flatMap((a) => [a - 24, a + 24]).map((a) => polar(a, 0.52, 0.25));

/** Inspection lamps on short stalks outside the top nodes, turned back onto the vehicle. */
const LAMPS: Lamp[] = LEG_ANGLES.map((a) => ({ at: polar(a, 0.79, 1.29), power: 0.38 }));

interface HopperKit {
  tube: THREE.Material;
  black: THREE.Material;
  silver: THREE.Material;
  gold: THREE.Material;
  sleeve: THREE.Material;
  white: THREE.Material;
  cells: THREE.Material;
  glowing: THREE.Material;
}

/** Tube between two frame nodes with a black sleeve fitting at each end. */
function member(b: PartBuilder, k: HopperKit, from: THREE.Vector3, to: THREE.Vector3, radius: number, tube: THREE.Material) {
  b.add(rod(from, to, radius, tube, 10));
  const len = from.distanceTo(to);
  const sleeve = Math.min(0.09, len * 0.2) / len;
  b.add(rod(from, from.clone().lerp(to, sleeve), radius * 1.24, k.black, 8));
  b.add(rod(to, to.clone().lerp(from, sleeve), radius * 1.24, k.black, 8));
}

function addFrame(b: PartBuilder, k: HopperKit, low: boolean) {
  for (let i = 0; i < 3; i++) {
    const top = TOP[i];
    const foot = FEET[i];
    // LEG_ANGLES[i] lies between lower nodes i and i + 1.
    const lowA = LOW[i];
    const lowB = LOW[(i + 1) % 3];
    member(b, k, top, TOP[(i + 1) % 3], 0.027, k.tube);
    member(b, k, top, lowA, 0.024, k.tube);
    member(b, k, top, lowB, 0.024, k.tube);
    member(b, k, top, foot, 0.024, k.tube);
    member(b, k, lowA, foot, 0.027, k.sleeve);
    member(b, k, lowB, foot, 0.027, k.sleeve);
    b.add(put(new THREE.Mesh(new THREE.SphereGeometry(0.047, 10, 8), k.black), top));
    b.add(put(new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), k.black), LOW[i]));

    b.add(put(footpad(0.15, 0.05, k.tube, low ? 12 : 22), V(foot.x, 0.028, foot.z)));
    b.add(drum(V(foot.x, 0.05, foot.z), V(0, 1, 0), 0.042, 0.06, k.black, 10, 0.034));
    for (let s = 0; s < 6; s++) {
      const rib = softBox(0.09, 0.018, 0.006, k.black, 0.002);
      const a = (s / 6) * TAU;
      b.add(put(rib, V(foot.x + Math.cos(a) * 0.076, 0.026, foot.z + Math.sin(a) * 0.076), 0, -a), { detail: true });
    }
  }
}

function addTanks(b: PartBuilder, k: HopperKit, low: boolean) {
  // Main propellant sphere under a loose silver blanket.
  b.add(put(blanketSphere(TANK.r, 0.022, k.silver, 24, low ? 7 : 12), V(0, TANK.y, 0)));
  // Girth ring that carries the sphere, hung from the lower nodes on V struts.
  const ring = new THREE.LatheGeometry(
    [
      [0.39, -0.035],
      [0.418, -0.03],
      [0.418, 0.03],
      [0.39, 0.035],
    ].map(([r, y]) => new THREE.Vector2(r, y)),
    low ? 20 : 40,
  );
  b.add(put(new THREE.Mesh(ring, k.white), V(0, TANK.y, 0)));
  for (const a of NODE_ANGLES) {
    b.add(put(softBox(0.11, 0.09, 0.03, k.black, 0.008), polar(a, 0.42, TANK.y), 0, THREE.MathUtils.degToRad(a)));
    for (const s of [-1, 1]) {
      b.add(rod(polar(a + s * 7, 0.425, TANK.y - 0.03), polar(a + s * 4, 0.52, 0.44), 0.011, k.tube, 6));
    }
  }
  // Three capsule tanks slung low, one behind each leg.
  for (const a of LEG_ANGLES) {
    const yaw = THREE.MathUtils.degToRad(a);
    const capsule = new THREE.CapsuleGeometry(0.115, 0.22, low ? 3 : 5, low ? 10 : 16);
    capsule.rotateZ(Math.PI / 2);
    b.add(put(new THREE.Mesh(capsule, k.gold), polar(a, 0.46, 0.565), 0, yaw));
    for (const s of [-1, 1]) {
      const end = polar(a, 0.46, 0.565).add(V(Math.cos(yaw), 0, -Math.sin(yaw)).multiplyScalar(s * 0.235));
      b.add(put(softBox(0.02, 0.09, 0.05, k.black, 0.005), end, 0, yaw));
      b.add(rod(end.clone().setY(0.53), end.clone().setY(0.42).multiplyScalar(0.98), 0.012, k.black, 6));
    }
  }
}

function addBelly(b: PartBuilder, k: HopperKit, low: boolean) {
  // Honeycomb deck: a hexagon whose corners reach toward the nodes and the thrusters.
  const deckEdge = (a: number) => 0.47 / Math.cos(((a + Math.PI / 6) % (Math.PI / 3)) - Math.PI / 6);
  const deck = new THREE.CylinderGeometry(0.53, 0.53, 0.024, 6);
  deck.rotateY(Math.PI / 6);
  b.add(put(new THREE.Mesh(deck, k.black), V(0, 0.425, 0)));
  // Gold blanket below it, drawn tight at the rim and creased toward each thruster.
  const noise = makeNoise(77);
  b.add(
    sweptSkin(
      (a, row, out) => {
        const r = deckEdge(a) * (0.02 + 0.99 * row);
        const sag = 0.075 * (1 - row ** 3);
        const folds = Math.abs(Math.sin(a * 6)) * 0.02 * row * (1 - row) * 4;
        const crumple = fbm(noise, Math.sin(a) * row * 4, Math.cos(a) * row * 4, 3) * 0.022 * (1 - row ** 6);
        out.set(Math.sin(a) * r, 0.412 - sag + folds + crumple, Math.cos(a) * r);
      },
      low ? 24 : 48,
      low ? 5 : 9,
      k.gold,
      { around: 5, up: 1 },
    ),
  );
}

function addThrusters(b: PartBuilder, k: HopperKit, low: boolean) {
  THRUSTERS.forEach((p, i) => {
    const node = LOW[Math.floor(i / 2)];
    const throat = p.clone().setY(0.375);
    b.add(put(nozzle(0.058, 0.014, 0.125, k.black, low ? 10 : 16), throat));
    b.add(drum(throat.clone().setY(0.4), V(0, 1, 0), 0.017, 0.06, k.tube, 8));
    b.add(drum(throat.clone().setY(0.385), V(0, 1, 0), 0.03, 0.012, k.tube, 10));
    // Valve body on an arm from the node.
    const inboard = throat.clone().setY(0.435).lerp(node, 0.35);
    b.add(drum(inboard, node.clone().sub(p).setY(0), 0.024, 0.07, k.white, 10));
    b.add(rod(throat.clone().setY(0.42), node, 0.012, k.black, 6));
    b.add(hose([throat.clone().setY(0.43), p.clone().multiplyScalar(0.8).setY(0.47), p.clone().multiplyScalar(0.5).setY(0.45)], 0.005, k.tube, 8, 5), {
      detail: true,
    });
  });
}

/** Fixed upright array outside the +Z face, leaning back a little toward the low Sun. */
function addSolarPanel(b: PartBuilder, k: HopperKit) {
  const w = 1.26;
  const h = 0.72;
  const lean = -0.17;
  const centre = V(0, 0.875, 0.56);
  const panel = new THREE.Group();
  panel.position.copy(centre);
  panel.rotation.x = lean;
  panel.add(softBox(w, h, 0.022, k.white, 0.004));
  // Three laydowns of cells with a gap between them.
  for (const x of [-1, 0, 1]) {
    const geo = new THREE.PlaneGeometry(w / 3 - 0.018, h - 0.03);
    const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 1.5, uv.getY(i) * 2.5);
    panel.add(put(new THREE.Mesh(geo, k.cells), V((x * w) / 3, 0, 0.0135)));
  }
  // The back sheet is subdivided so that lamplight can fall off across it.
  const sheet = new THREE.PlaneGeometry(w - 0.02, h - 0.02, 12, 7);
  sheet.rotateY(Math.PI);
  panel.add(put(new THREE.Mesh(sheet, k.white), V(0, 0, -0.0125)));
  // Stiffeners and harness on the back.
  for (const x of [-0.42, 0, 0.42]) panel.add(put(softBox(0.03, h * 0.94, 0.026, k.tube, 0.004), V(x, 0, -0.024)));
  for (const y of [-0.22, 0.22]) panel.add(put(softBox(w * 0.92, 0.024, 0.02, k.tube, 0.004), V(0, y, -0.02)));
  panel.updateMatrixWorld(true);
  const back = (x: number, y: number) => V(x, y, -0.035).applyMatrix4(panel.matrixWorld);
  b.add(panel);
  b.add(rod(back(-0.42, 0.22), TOP[2], 0.013, k.black, 6));
  b.add(rod(back(0.42, 0.22), TOP[0], 0.013, k.black, 6));
  for (const s of [-1, 1]) {
    b.add(rod(back(s * 0.42, -0.22), LOW[0].clone().setX(s * 0.03), 0.011, k.black, 6));
    b.add(rod(back(s * 0.42, 0.1), (s > 0 ? TOP[0] : TOP[2]).clone().lerp(s > 0 ? FEET[0] : FEET[2], 0.3), 0.009, k.black, 6));
  }
}

/** Electronics shelf, survive-the-night module, spectrometer and the reflector array. */
function addPayloads(b: PartBuilder, k: HopperKit) {
  // Avionics hung in the face at 120 degrees, with its radiator looking outward.
  const yaw = THREE.MathUtils.degToRad(120);
  const shelf = new THREE.Group();
  shelf.add(put(softBox(0.5, 0.018, 0.24, k.black, 0.004), V(0, 0.86, 0.5)));
  shelf.add(put(blanketBox(0.36, 0.17, 0.17, 0.012, k.silver, 5, 5), V(-0.02, 0.96, 0.49)));
  shelf.add(put(softBox(0.34, 0.2, 0.012, k.white, 0.004), V(-0.02, 0.965, 0.592)));
  shelf.rotation.y = yaw;
  b.add(shelf);
  const inFace = (x: number, y: number, z: number) => V(x, y, z).applyAxisAngle(V(0, 1, 0), yaw);
  b.add(rod(inFace(-0.24, 0.86, 0.5), TOP[0], 0.01, k.black, 6));
  b.add(rod(inFace(0.24, 0.86, 0.5), TOP[1], 0.01, k.black, 6));
  b.add(rod(inFace(-0.22, 0.86, 0.42), polar(113, 0.42, TANK.y), 0.009, k.black, 6));
  b.add(rod(inFace(0.22, 0.86, 0.42), polar(127, 0.42, TANK.y), 0.009, k.black, 6));

  // Night-survival module bolted outside the node at 120 degrees.
  const castle = new THREE.Group();
  castle.add(put(blanketBox(0.27, 0.27, 0.2, 0.014, k.gold, 9, 5), V(0, 0.43, 0.7)));
  castle.add(put(softBox(0.29, 0.02, 0.22, k.black, 0.004), V(0, 0.575, 0.7)));
  castle.add(put(softBox(0.15, 0.07, 0.12, k.black, 0.008), V(-0.03, 0.62, 0.69)));
  castle.add(drum(V(0.09, 0.66, 0.73), V(0, 1, 0), 0.005, 0.15, k.tube, 5));
  castle.rotation.y = yaw;
  b.add(castle);

  // Neutron spectrometer on the opposite node.
  const nss = new THREE.Group();
  nss.add(put(softBox(0.2, 0.22, 0.13, k.white, 0.012), V(0, 0.46, 0.655)));
  nss.add(put(softBox(0.16, 0.05, 0.02, k.black, 0.004), V(0, 0.5, 0.726)));
  nss.add(hose([V(0.07, 0.36, 0.66), V(0.1, 0.33, 0.6), V(0.05, 0.4, 0.5)], 0.008, k.black, 8));
  nss.rotation.y = THREE.MathUtils.degToRad(240);
  b.add(nss);

  // Laser retroreflector dome on the top ring.
  const rail = TOP[1].clone().lerp(TOP[2], 0.32);
  b.add(put(softBox(0.08, 0.012, 0.08, k.black, 0.003), V(rail.x, 1.175, rail.z)));
  b.add(put(new THREE.Mesh(new THREE.SphereGeometry(0.03, 12, 6, 0, TAU, 0, Math.PI / 2), k.gold), V(rail.x, 1.181, rail.z)));
}

/** Camera with a hooded lens at `p`, looking along `dir`. */
function addCamera(b: PartBuilder, k: HopperKit, p: THREE.Vector3, dir: THREE.Vector3) {
  const d = dir.clone().normalize();
  b.add(drum(p, d, 0.022, 0.075, k.white, 10), { detail: true });
  b.add(drum(p.clone().addScaledVector(d, 0.05), d, 0.02, 0.03, k.black, 10, 0.029), { detail: true });
}

function addSensors(b: PartBuilder, k: HopperKit) {
  for (let i = 0; i < 3; i++) {
    const a = LEG_ANGLES[i];
    const out = polar(a, 1, 0);
    const side = polar(a + 90, 1, 0);
    const leg = (t: number, off = 0.045) => TOP[i].clone().lerp(FEET[i], t).addScaledVector(out, off);
    // Pair of patch antennas on the upper leg.
    b.add(put(softBox(0.1, 0.24, 0.012, k.black, 0.004), leg(0.28), -0.23, THREE.MathUtils.degToRad(a)));
    for (const t of [0.225, 0.335]) b.add(drum(leg(t, 0.062), out.clone().setY(0.23), 0.052, 0.022, k.white, 16));
    // Two cameras lower down, one looking out and one at the footpad.
    b.add(rod(leg(0.5, 0.02).addScaledVector(side, -0.06), leg(0.5, 0.02).addScaledVector(side, 0.06), 0.012, k.black, 6), { detail: true });
    addCamera(b, k, leg(0.5, 0.045).addScaledVector(side, 0.06), out.clone().addScaledVector(side, 0.35).setY(-0.15));
    addCamera(b, k, leg(0.5, 0.03).addScaledVector(side, -0.065), out.clone().addScaledVector(side, -0.5).setY(-1.1));
  }
  // Navigation cameras and star tracker on the top ring.
  const mid = TOP[0].clone().lerp(TOP[1], 0.5);
  b.add(put(softBox(0.14, 0.05, 0.08, k.black, 0.008), V(mid.x, 1.19, mid.z), 0, THREE.MathUtils.degToRad(120)));
  addCamera(b, k, V(mid.x, 1.24, mid.z).addScaledVector(polar(30, 1, 0), 0.04), polar(100, 1, -0.2));
  addCamera(b, k, V(mid.x, 1.24, mid.z).addScaledVector(polar(210, 1, 0), 0.04), polar(140, 1, -0.2));
  const tracker = TOP[1].clone().lerp(TOP[2], 0.6);
  b.add(drum(V(tracker.x, 1.22, tracker.z), V(-0.4, 1, -0.2), 0.026, 0.09, k.black, 10, 0.04));
  // Upward S-band patch and a short whip.
  const patch = TOP[2].clone().lerp(TOP[0], 0.18);
  b.add(drum(V(patch.x, 1.185, patch.z), V(0, 1, 0), 0.05, 0.03, k.white, 16));
  b.add(drum(V(TOP[1].x, 1.32, TOP[1].z), V(0, 1, 0), 0.005, 0.32, k.black, 5, 0.0025));
}

/** Work lamps on their stalks, and a status light under each patch antenna. */
function addLights(b: PartBuilder, k: HopperKit) {
  LAMPS.forEach(({ at }, i) => {
    const aim = V(0, 0.75, 0).sub(at).normalize();
    const head = at.clone().addScaledVector(aim, -0.03);
    b.add(rod(TOP[i], head, 0.011, k.tube, 6));
    b.add(drum(head, aim, 0.024, 0.05, k.tube, 12, 0.032));
    const lens = drum(at.clone().addScaledVector(aim, -0.006), aim, 0.025, 0.006, k.glowing, 12);
    b.add(glowPart(lens, 'lamp'), { cast: false });
    const out = polar(LEG_ANGLES[i], 1, 0);
    const base = TOP[i].clone().lerp(FEET[i], 0.41).addScaledVector(out, 0.05);
    b.add(put(softBox(0.03, 0.045, 0.02, k.black, 0.004), base, -0.23, THREE.MathUtils.degToRad(LEG_ANGLES[i])));
    const bulb = put(new THREE.Mesh(new THREE.SphereGeometry(0.006, 6, 4), k.glowing), base.addScaledVector(out, 0.012));
    b.add(glowPart(bulb, 'status'), { cast: false });
  });
}

/** True when the tank or the deck stands between a lamp and a point on (or under) the vehicle. */
const lampBlocked: Blocked = (lamp, point) => {
  const dx = point.x - lamp.x;
  const dy = point.y - lamp.y;
  const dz = point.z - lamp.z;
  // Closest approach of the ray to the tank, whose radius is trimmed so its own skin is never hidden.
  const oy = lamp.y - TANK.y;
  const t = -(lamp.x * dx + oy * dy + lamp.z * dz) / (dx * dx + dy * dy + dz * dz);
  if (t > 0 && t < 1 && Math.hypot(lamp.x + dx * t, oy + dy * t, lamp.z + dz * t) < TANK.r - 0.03) return true;
  if (point.y > 0.41) return false;
  const atDeck = (0.425 - lamp.y) / dy;
  return Math.hypot(lamp.x + dx * atDeck, lamp.z + dz * atDeck) < 0.5;
};

/** Harness and propellant lines, tied to the frame. Only drawn up close. */
function addPlumbing(b: PartBuilder, k: HopperKit) {
  for (let i = 0; i < 3; i++) {
    const a = NODE_ANGLES[i];
    b.add(
      hose([V(0, 0.44, 0), polar(a + 12, 0.2, 0.455), polar(a + 9, 0.38, 0.45), polar(a, 0.5, 0.47)], 0.007, k.tube, 10),
      { detail: true },
    );
    const from = LOW[i];
    const to = TOP[i];
    const along = (t: number, off: number) => from.clone().lerp(to, t).multiplyScalar(1 - off);
    b.add(hose([along(0.05, 0.05), along(0.3, 0.075), along(0.55, 0.055), along(0.8, 0.07), along(0.97, 0.04)], 0.009, k.black, 14), {
      detail: true,
    });
    for (const t of [0.3, 0.55, 0.8]) {
      b.add(rod(from.clone().lerp(to, t - 0.02), from.clone().lerp(to, t + 0.02), 0.032, k.black, 8), { detail: true });
    }
  }
}

function hopperParts(low: boolean): PartBuilder {
  const kit: HopperKit = {
    tube: surface.aluminium(),
    black: surface.black(),
    silver: surface.silverFoil(),
    gold: surface.goldFoil(),
    sleeve: surface.wrapped(),
    white: surface.whitePaint(),
    cells: surface.cells(),
    glowing: surface.glowing(),
  };
  const b = new PartBuilder('hopper-parts');
  addFrame(b, kit, low);
  addTanks(b, kit, low);
  addBelly(b, kit, low);
  addThrusters(b, kit, low);
  addSolarPanel(b, kit);
  addPayloads(b, kit);
  addSensors(b, kit);
  addPlumbing(b, kit);
  addLights(b, kit);
  return b;
}

/** Tail number on the solar panel's back and a flag on the avionics radiator. */
function markings(label: Label, material: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const plate = labelPlate(label, 0.24, 0.12, material);
  plate.position.set(-0.21, 0.955, 0.528);
  plate.rotation.set(0.17, Math.PI, 0, 'YXZ');
  const flag = labelPlate('FLAG', 0.15, 0.075, material);
  flag.position.copy(polar(120, 0.601, 0.985)).add(polar(210, 0.04, 0));
  flag.rotation.y = THREE.MathUtils.degToRad(120);
  g.add(plate, flag);
  return g;
}

// ---------------------------------------------------------------------------
// Landing sites and flight

interface Site {
  x: number;
  z: number;
  heading: number;
  /** Pose of the hopper's local frame when standing here. */
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
}

/** Stands a hopper on its three feet at (x, z), facing `heading`. */
function standAt(ctx: ModelContext, x: number, z: number, heading: number): Site {
  const feet = LEG_ANGLES.map((a) => {
    const p = polar(a + THREE.MathUtils.radToDeg(heading), 0.86, 0);
    return V(x + p.x, ctx.groundLocal(x + p.x, z + p.z), z + p.z);
  });
  const up = feet[1].clone().sub(feet[0]).cross(feet[2].clone().sub(feet[0])).normalize();
  if (up.y < 0) up.negate();
  const quaternion = new THREE.Quaternion()
    .setFromUnitVectors(V(0, 1, 0), up)
    .multiply(new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), heading));
  return { x, z, heading, position: V(x, (feet[0].y + feet[1].y + feet[2].y) / 3, z), quaternion };
}

/** Angle between a standing hopper and the vertical, in radians. */
const siteTilt = (s: Site) => 2 * Math.acos(Math.min(1, Math.hypot(s.quaternion.w, s.quaternion.y)));

/**
 * Picks a landing point one hop from `from`: the flattest candidate that keeps to the same level and
 * stays clear of everything in `avoid`, which is how the real drones choose where to set down.
 */
function landingSite(ctx: ModelContext, from: Site, avoid: Site[], heading: number): Site {
  let best = from;
  let bestCost = Infinity;
  for (const range of [18, 21, 24]) {
    for (let a = 0; a < 360; a += 10) {
      const p = polar(a, range, 0);
      const site = standAt(ctx, from.x + p.x, from.z + p.z, heading);
      const clearance = Math.min(...avoid.map((s) => Math.hypot(s.x - site.x, s.z - site.z)));
      const cost = siteTilt(site) + Math.abs(site.position.y - from.position.y) * 0.06 + Math.max(0, 13 - clearance) * 0.1;
      if (cost < bestCost) {
        bestCost = cost;
        best = site;
      }
    }
  }
  return best;
}

/** Durations in seconds: each burn, the unpowered arc between them, and the wait before the next hop. */
const BURN = 2.4;
const COAST = 6.4;
const FLIGHT = BURN * 2 + COAST;
const PAUSE = 30;

/** One hop: a powered ascent, an unpowered lunar-gravity arc and a braking burn. */
interface Hop {
  from: Site;
  to: Site;
  dirX: number;
  dirZ: number;
  range: number;
  rise: number;
  /** Mean horizontal acceleration while burning; it ramps from zero so the legs lift clear first. */
  push: number;
  climb: number;
  brake: number;
  leanAxis: THREE.Vector3;
}

function planHop(from: Site, to: Site): Hop {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const range = Math.hypot(dx, dz);
  const rise = to.position.y - from.position.y;
  const cutoffSpeed = (LUNAR_G * COAST) / 2 + rise / (BURN + COAST);
  return {
    from,
    to,
    dirX: dx / range,
    dirZ: dz / range,
    range,
    rise,
    push: range / ((2 * BURN * BURN) / 3 + BURN * COAST),
    climb: cutoffSpeed / BURN,
    brake: (LUNAR_G * COAST - cutoffSpeed) / BURN,
    leanAxis: V(dz / range, 0, -dx / range),
  };
}

interface FlightState {
  along: number;
  height: number;
  lean: number;
  thrust: number;
}

/** Fills `out` with the vehicle state `s` seconds after ignition. */
function flightAt(hop: Hop, s: number, out: FlightState) {
  const { push, climb, brake, range, rise } = hop;
  const boostRange = (push * BURN * BURN) / 3;
  const boostLean = Math.atan2(2 * push, climb + LUNAR_G);
  const brakeLean = Math.atan2(2 * push, brake + LUNAR_G);
  if (s < BURN) {
    const u = s / BURN;
    out.along = boostRange * u ** 3;
    out.height = 0.5 * climb * s * s;
    out.lean = Math.atan2(2 * push * u, climb + LUNAR_G);
    out.thrust = Math.min(1, s / 0.15);
  } else if (s < BURN + COAST) {
    const c = s - BURN;
    const v = climb * BURN;
    out.along = boostRange + push * BURN * c;
    out.height = 0.5 * v * BURN + v * c - 0.5 * LUNAR_G * c * c;
    out.lean = THREE.MathUtils.lerp(boostLean, -brakeLean, THREE.MathUtils.smoothstep(c / COAST, 0.06, 0.9));
    out.thrust = 0;
  } else {
    const left = Math.max(0, FLIGHT - s);
    const u = left / BURN;
    out.along = range - boostRange * u ** 3;
    out.height = rise + 0.5 * brake * left * left;
    out.lean = -Math.atan2(2 * push * u, brake + LUNAR_G);
    out.thrust = left > 0 ? Math.min(1, (BURN - left) / 0.15) : 0;
  }
}

// ---------------------------------------------------------------------------
// Exhaust and dust

const PLUME_VERT = /* glsl */ `
uniform float uAltitude;
varying float vHeight;
varying float vGain;
varying float vAlong;
varying float vFacing;
void main() {
  vGain = uv.x;
  vAlong = uv.y;
  vHeight = position.y + uAltitude;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vec3 n = normalize(mat3(modelMatrix) * normal);
  vFacing = abs(dot(n, normalize(cameraPosition - wp.xyz)));
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const PLUME_FRAG = /* glsl */ `
uniform float uPower;
varying float vHeight;
varying float vGain;
varying float vAlong;
varying float vFacing;
void main() {
  float along = clamp(vAlong, 0.0, 1.0);
  // Thins out just above the ground, where the gas turns outward, so the cone never ends in a cut edge.
  float fade = pow(1.0 - along, 2.4) * smoothstep(0.0, 0.3, vHeight);
  float edge = pow(clamp(vFacing, 0.0, 1.0), 1.6);
  vec3 tint = mix(vec3(1.0, 0.62, 0.34), vec3(1.0, 0.86, 0.74), smoothstep(0.0, 0.5, along));
  gl_FragColor = vec4(tint * fade * edge * vGain * uPower, 1.0);
}`;

/**
 * Exhaust of the six thrusters: a short warm core at each exit inside a wide, nearly transparent fan.
 * The uv attribute carries (brightness, distance along the plume).
 */
function plumeMesh(low: boolean) {
  const cone = (at: THREE.Vector3, r0: number, r1: number, length: number, gain: number) => {
    const geo = new THREE.CylinderGeometry(r0, r1, length, low ? 10 : 16, 4, true);
    const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, gain, 1 - uv.getY(i));
    geo.translate(at.x, at.y - length / 2, at.z);
    return geo;
  };
  const cones = THRUSTERS.flatMap((p) => [
    cone(p.clone().setY(p.y + 0.02), 0.042, 0.5, 1.4, 0.018),
    cone(p.clone().setY(p.y + 0.05), 0.036, 0.07, 0.26, 0.5),
  ]);
  const material = new THREE.ShaderMaterial({
    vertexShader: PLUME_VERT,
    fragmentShader: PLUME_FRAG,
    uniforms: { uPower: { value: 0 }, uAltitude: { value: 0 } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(mergeGeometries(cones, false), material);
  for (const c of cones) c.dispose();
  mesh.userData.noPick = true;
  return { mesh, uniforms: material.uniforms as Record<'uPower' | 'uAltitude', { value: number }> };
}

/**
 * Regolith driven out by the plume. Without air it travels in straight, very low rays, so the sheet is
 * three shallow cones whose streaks slide outward. The normals point at the Sun: a thin dust sheet
 * scatters light from any side, and using a lit material keeps it dark in terrain shadow.
 */
function dustSheet(sun: THREE.Vector3, low: boolean) {
  const around = low ? 24 : 48;
  const rows = 8;
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const color: number[] = [];
  const index: number[] = [];
  for (const [rise, reach, density] of [
    [0.015, 15, 0.85],
    [0.06, 11, 0.55],
    [0.13, 7, 0.3],
  ]) {
    const base = pos.length / 3;
    for (let j = 0; j <= rows; j++) {
      const f = j / rows;
      const r = 0.08 + (reach - 0.08) * f ** 1.5;
      const alpha = density * THREE.MathUtils.smoothstep(r, 0.08, 0.7) * (1 - f) ** 1.3;
      for (let i = 0; i <= around; i++) {
        const a = (i / around) * TAU;
        pos.push(Math.sin(a) * r, 0.03 + r * rise, Math.cos(a) * r);
        nor.push(sun.x, sun.y, sun.z);
        uv.push(i / around + rise * 3, r / 6);
        color.push(1, 1, 1, alpha);
      }
    }
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < around; i++) {
        const a = base + j * (around + 1) + i;
        const b = a + around + 1;
        index.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(color, 4));
  geo.setIndex(index);
  const map = dustRayTexture().clone();
  map.needsUpdate = true;
  const material = new THREE.MeshStandardMaterial({
    map,
    color: 0x9b958b,
    vertexColors: true,
    roughness: 1,
    metalness: 0,
    envMapIntensity: 0,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, material);
  mesh.userData.decor = true;
  mesh.userData.noPick = true;
  mesh.renderOrder = 2;
  return { mesh, material, map };
}

// ---------------------------------------------------------------------------
// Site

/** Draws every hopper with one instanced call per material. */
class HopperFleet {
  private readonly meshes: THREE.InstancedMesh[] = [];

  constructor(b: PartBuilder, parts: PartBuilder, poses: THREE.Matrix4[], reach: number) {
    const { root, detail } = parts.build();
    const emit = (group: THREE.Object3D, isDetail: boolean) => {
      for (const o of group.children) {
        const m = o as THREE.Mesh;
        if (!m.isMesh) continue;
        const material = m.material as THREE.MeshStandardMaterial;
        bakeLamps(m.geometry, material, LAMPS, lampBlocked);
        const inst = b.instances(m.geometry, material, poses, { detail: isDetail, cast: m.userData.cast === true });
        // One hopper roams, so the culling sphere covers every place it can be.
        inst.boundingSphere = new THREE.Sphere(V(0, 0, 0), reach);
        this.meshes.push(inst);
      }
    };
    emit(root, false);
    for (const d of detail) emit(d, true);
  }

  setPose(index: number, pose: THREE.Matrix4) {
    for (const m of this.meshes) {
      m.setMatrixAt(index, pose);
      m.instanceMatrix.needsUpdate = true;
    }
  }
}

/** Half-width of the patch of ground that a hopper's own lamps light up. */
const GLOW_REACH = 4.5;
/** How many times brighter than the shadowed ground the best-lit soil gets. */
const GLOW_GAIN = 3.4;
/** Height of that patch above the soil, clear of the dips between its corners. */
const GLOW_LIFT = 0.015;

/**
 * Material for the lamplit ground round a hopper; the patch is drawn in the hopper's own frame.
 *
 * The patch brightens whatever is behind it, and up close a line of sight can cross it over open soil
 * yet end on the underside of a footpad. So the light is looked up where that line meets the ground.
 */
function groundGlow() {
  const up = V(0, 1, 0);
  const p = V(0, 0, 0);
  // Averaging a few nearby points softens the shadow of the deck, as lamps of real size would.
  const spread = [0, 1, 2, 3, 4].map((i) => (i ? polar(i * 90, 0.13, 0) : p.clone()));
  const map = groundLightTexture(256, (u, v) => {
    const x = (u * 2 - 1) * GLOW_REACH;
    const z = (v * 2 - 1) * GLOW_REACH;
    // The pads lie just under the patch and carry their own baked light.
    if (FEET.some((foot) => Math.hypot(foot.x - x, foot.z - z) < 0.17)) return 0;
    let sum = 0;
    for (const s of spread) {
      p.set(x + s.x, 0, z + s.z);
      sum += lampLight(LAMPS, lampBlocked, p, up);
    }
    return Math.min(1, (sum / spread.length) * 2.2);
  });
  const material = new THREE.MeshBasicMaterial({
    map,
    color: new THREE.Color().setScalar(GLOW_GAIN),
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.DstColorFactor,
    blendDst: THREE.OneFactor,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 siteTurn;\nvarying vec3 vEye;')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        // The eye as seen from this point, in the frame of the hopper.
        vEye = transpose(mat3(modelMatrix)) * (cameraPosition - (modelMatrix * vec4(transformed, 1.0)).xyz);
        vEye += 2.0 * cross(cross(vEye, siteTurn.xyz) + siteTurn.w * vEye, siteTurn.xyz);`,
      );
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vEye;').replace(
      '#include <map_fragment>',
      `vec2 past = vEye.xz * ${GLOW_LIFT} / max(vEye.y, 0.04 * length(vEye));
      diffuseColor *= texture2D(map, vMapUv - past / ${(GLOW_REACH * 2).toFixed(1)});`,
    );
  };
  return material;
}

/** Ground-hugging patch for `groundGlow` under each of the given sites. */
function glowPatch(ctx: ModelContext, sites: Site[], material: THREE.Material): THREE.Mesh {
  const parts = sites.map((site) => {
    const geo = new THREE.PlaneGeometry(GLOW_REACH * 2, GLOW_REACH * 2, 10, 10);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
    const turn = new Float32Array(pos.count * 4);
    const p = V(0, 0, 0);
    for (let i = 0; i < pos.count; i++) {
      site.quaternion.toArray(turn, i * 4);
      p.fromBufferAttribute(pos, i);
      uv.setXY(i, p.x / GLOW_REACH / 2 + 0.5, p.z / GLOW_REACH / 2 + 0.5);
      p.applyQuaternion(site.quaternion);
      const x = site.x + p.x;
      const z = site.z + p.z;
      pos.setXYZ(i, x, ctx.groundLocal(x, z) + GLOW_LIFT, z);
    }
    geo.setAttribute('siteTurn', new THREE.BufferAttribute(turn, 4));
    return geo;
  });
  const mesh = new THREE.Mesh(mergeGeometries(parts, false), material);
  mesh.userData.noPick = true;
  mesh.renderOrder = 2;
  return mesh;
}

function markSite(decals: DecalSheet, site: Site, sunAngle: number, flat: boolean) {
  decals.stamp('blast', site.x, site.z, 11, 11, site.heading * 2.7 + site.x, flat ? 2 : 16);
  for (const a of LEG_ANGLES) {
    const p = polar(a + THREE.MathUtils.radToDeg(site.heading), 0.86, 0);
    decals.stamp('dent', site.x + p.x, site.z + p.z, 0.5, 0.5, sunAngle - Math.PI / 2, 1);
  }
}

export function moonfall(ctx: ModelContext): BuiltModel {
  const low = ctx.lowPower;
  const b = new PartBuilder('moonfall');
  const sunAngle = Math.atan2(ctx.sunLocal.x, ctx.sunLocal.z);

  // The fixed panels want the Sun, but no two landings settle at quite the same heading.
  const scout = standAt(ctx, 0.9, 0.4, sunAngle - 0.3);
  const second = standAt(ctx, -6.2, -3.4, sunAngle + 0.42);
  const home = standAt(ctx, -3.6, 8.2, sunAngle + 0.1);
  const team = [scout, second, home];
  const far = landingSite(ctx, home, team, sunAngle - 0.18);
  const next = landingSite(ctx, home, [...team, far], sunAngle + 0.3);
  const route = [home, far, home, next];
  const hops = route.map((site, i) => planHop(site, route[(i + 1) % route.length]));

  const decals = new DecalSheet(ctx);
  for (const s of team) markSite(decals, s, sunAngle, true);
  for (const s of [far, next]) markSite(decals, s, sunAngle, false);
  b.attach(decals.build(), { cast: false });

  const poseOf = (s: Site) => new THREE.Matrix4().compose(s.position, s.quaternion, V(1, 1, 1));
  const fleet = new HopperFleet(b, hopperParts(low), [poseOf(scout), poseOf(second), poseOf(home)], 60);
  const FLYER = 2;

  const labels = labelMaterial();
  for (const [site, label] of [
    [scout, 'MF-1'],
    [second, 'MF-2'],
  ] as const) {
    const g = new THREE.Group().add(markings(label, labels));
    g.position.copy(site.position);
    g.quaternion.copy(site.quaternion);
    b.add(g, { cast: false });
    proxyBox(b, 2.2, 1.5, 2.2, site.x, site.position.y + 0.75, site.z);
  }
  const flyer = b.child('hopper-flyer');
  flyer.add(markings('MF-3', labels), { cast: false });
  proxyBox(flyer, 2.4, 1.6, 2.4);
  const plume = plumeMesh(low);
  flyer.attach(plume.mesh, { cast: false });

  const dust = dustSheet(ctx.sunLocal, low);
  b.attach(dust.mesh, { cast: false });

  // Lamplight on the ground: constant under the two parked hoppers, fading as the third climbs away.
  const glow = groundGlow();
  b.attach(glowPatch(ctx, [scout, second], glow), { cast: false });
  // Dimmed on its own as the hopper climbs. Copying a material leaves its shader edits behind.
  const flyerGlow = glow.clone();
  flyerGlow.onBeforeCompile = glow.onBeforeCompile;
  const glows = [home, far, next].map((site) => ({ site, mesh: b.attach(glowPatch(ctx, [site], flyerGlow), { cast: false }) }));

  const state: FlightState = { along: 0, height: 0, lean: 0, thrust: 0 };
  const pose = new THREE.Matrix4();
  const lean = new THREE.Quaternion();
  const cg = new THREE.Vector3();
  const one = V(1, 1, 1);
  const { position, quaternion } = flyer.root;
  let dustLevel = 0;
  // Which pause the parked hopper was last posed for: updates stop while the site is out of view, so
  // it can miss a whole flight.
  let restingAt = -1;

  /** Sets the flying hopper's pose for `s` seconds into `hop` (0 = still standing at the start). */
  const fly = (hop: Hop, s: number) => {
    flightAt(hop, s, state);
    quaternion.slerpQuaternions(hop.from.quaternion, hop.to.quaternion, THREE.MathUtils.smoothstep(s, 0.6, FLIGHT - 0.6));
    lean.setFromAxisAngle(hop.leanAxis, state.lean);
    // Lean about the centre of mass, not the footpads.
    cg.set(0, CG_HEIGHT, 0).applyQuaternion(quaternion);
    position.set(
      hop.from.x + hop.dirX * state.along + cg.x,
      hop.from.position.y + state.height + cg.y,
      hop.from.z + hop.dirZ * state.along + cg.z,
    );
    position.sub(cg.applyQuaternion(lean));
    quaternion.premultiply(lean);
    fleet.setPose(FLYER, pose.compose(position, quaternion, one));
  };

  const cycle = PAUSE + FLIGHT;
  const update = (t: number, dt: number) => {
    const tt = t + PAUSE * 0.6;
    const leg = Math.floor(tt / cycle);
    const hop = hops[leg % hops.length];
    const s = tt - leg * cycle - PAUSE;
    if (s >= 0) {
      fly(hop, s);
      restingAt = -1;
    } else if (restingAt !== leg) {
      fly(hop, 0);
      restingAt = leg;
    }
    // Hydrazine thrusters throttle by pulsing, which reads as a slight flutter.
    plume.uniforms.uPower.value = state.thrust * (0.88 + 0.12 * Math.sin(t * 57) * Math.sin(t * 23));

    const outbound = s < FLIGHT / 2;
    const site = outbound ? hop.from : hop.to;
    const altitude = position.y - site.position.y;
    plume.uniforms.uAltitude.value = altitude;
    flyerGlow.color.setScalar(GLOW_GAIN * Math.exp(-Math.max(0, altitude) * 1.1));
    // Not by `visible`: that belongs to whoever hides the lights of a hologram.
    for (const g of glows) g.mesh.geometry.setDrawRange(0, g.site === site ? Infinity : 0);
    const blown = state.thrust * Math.exp(-Math.max(0, altitude) / 3.5);
    // The sheet clears almost at once when the jets stop: nothing holds dust up in a vacuum.
    dustLevel += (blown - dustLevel) * Math.min(1, dt * (blown > dustLevel ? 9 : 2.6));
    dust.material.opacity = dustLevel * 0.75;
    if (dustLevel > 0.002) {
      dust.mesh.position.set(position.x, site.position.y, position.z);
      dust.map.offset.y = -((t * 2.6) % 1);
    }
  };
  update(0, 0);

  const built = b.build();
  return { root: built.root, detail: built.detail, radius: 9, update };
}
