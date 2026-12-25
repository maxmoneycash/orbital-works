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
  shifted,
  skin,
  TILE,
  turned,
  wrappedBox,
  type OpenSkirtSpec,
} from './lander-parts';
import type { BuiltModel, ModelContext } from './types';

/**
 * Blue Moon MK1 "Endurance": single-engine cargo lander, 8.05 m tall. From the ground up: base ring,
 * amber aft shell with four gold LOX capsules in open bays, joint ring, foil-wrapped hydrogen tank
 * with strapped-on pressurant bottles, and a white octagonal forward ring with a flat cargo deck.
 * Proportions follow the NASA-hosted renders and the vacuum-chamber photographs.
 */

const BAY = ringAngles(4);
const LEG = ringAngles(4, TAU / 8);

const BASE_Y = [0.85, 1.15] as const;
const JOINT_Y = [3.85, 3.97] as const;
const RING_Y = [7.1, 7.95] as const;
const TANK_R = 1.82;
/** Circumradius of the forward octagon (4.1 m across the flats). */
const RING_R = 2.2;
const RING_FLAT = RING_R * Math.cos(Math.PI / 8);

const AFT_SHELL: OpenSkirtSpec = {
  y0: BASE_Y[1],
  y1: JOINT_Y[0],
  radius: (y) => 1.6 + 0.24 * Math.min(1, Math.max(0, (y - 1.2) / 1.6)),
  count: 4,
  halfWidth: 0.93,
  openY0: 1.32,
  openY1: 3.72,
  chamfer: 0.42,
  lip: 0.16,
  tile: TILE.foil,
  drape: { amp: 0.035, folds: 24, seed: 301 },
  cols: 8,
};

const CELLS = { cols: 6, rows: 4, from: '#1c2440', to: '#0a0e1e', gap: '#7a4a26', gapWidth: 0.05, buses: 2 };

const ENGINE_EXIT = V(0, 0.62, 0);

export function blueMoonMk1(ctx: ModelContext): BuiltModel {
  const b = new PartBuilder('blue-moon-mk1');
  const pad = landingPad(b, 9, 0xffc98a);
  const L = b.child('lander');
  L.root.position.y = PAD_Y;
  // The flag and avionics side stands about 50° off the Sun, so light rakes across the foil.
  L.root.rotation.y = Math.atan2(ctx.sunLocal.x, ctx.sunLocal.z) - 0.87;

  const hw = new Hardware(L, ctx.lowPower, 1001);
  const decals = new Decals(L);
  const foils: Foils = { amber: skin.foil(0x9c5a2c), gold: skin.foil(0xc9a258, { roughness: 0.4 }) };
  buildAftModule(hw, decals, foils);
  buildTankModule(hw, decals, foils);
  buildForwardRing(hw, decals, foils);
  buildDeck(hw);
  LEG.forEach((a) => buildLeg(hw, a));
  buildSolarPanels(hw);

  const beacon = new Beacon(0x3ddc97, 1.8, 0, 0.35);
  beacon.object.position.copy(polar(Math.PI, 1.2, 8.12));
  hw.member(polar(Math.PI, 1.2, RING_Y[1] - 0.09), polar(Math.PI, 1.2, 8.1), 0.016, 'silver', { sides: 8 });
  L.attach(beacon.object);

  proxyCyl(b, 9, 0.5, 0);
  proxyCyl(L, 2.4, 7.9, 0.1);

  const built = b.build();
  return {
    root: built.root,
    detail: built.detail,
    radius: 10,
    lander: { body: L.root, nozzles: [{ at: ENGINE_EXIT, radius: 0.47 }], tint: EXHAUST.hydrolox, size: 1 },
    update(t) {
      beacon.update(t);
      pad.update(t + 0.6);
    },
  };
}

interface Foils {
  amber: THREE.Material;
  gold: THREE.Material;
}

/** Base ring, engine, open tank bays and everything plumbed between them. */
function buildAftModule(hw: Hardware, decals: Decals, { amber, gold }: Foils) {
  for (const geo of openSkirt(AFT_SHELL)) hw.skinned(geo, amber);

  // Machined base ring, its inner cone and the heat shield the engine pokes through.
  const [y0, y1] = BASE_Y;
  hw.put(
    turned(
      [
        [1.42, y0],
        [1.55, y0],
        [1.55, y0 + 0.05],
        [1.5, y0 + 0.08],
        [1.5, y1 - 0.08],
        [1.58, y1 - 0.05],
        [1.62, y1],
      ],
      hw.seg(64),
    ),
    'silver',
  );
  hw.put(turned([[1.62, y1], [0.5, y1 + 0.02]], hw.seg(48)), 'black');
  hw.put(turned([[0.5, y0 + 0.06], [1.44, y0 + 0.02], [1.42, y0]], hw.seg(48)), 'grey');
  hw.engine(ENGINE_EXIT, 0.47, 1.0, JOINT_Y[0]);

  // Structural core and shear webs behind the bays: nothing should be see-through beside a tank.
  hw.put(turned([[0.5, y1], [0.5, JOINT_Y[0]]], hw.seg(20)), 'black');
  hw.put(turned([[0.4, JOINT_Y[0] - 0.02], [1.8, JOINT_Y[0] - 0.02]], hw.seg(32)), 'black', new THREE.Matrix4(), { cast: false });
  const web: [number, number][] = [
    [0.4, BASE_Y[1]],
    [1.57, BASE_Y[1]],
    [1.81, 2.8],
    [1.81, JOINT_Y[0]],
    [0.4, JOINT_Y[0]],
  ];
  for (const a of LEG) hw.put(plate(web, 0.05), 'black', radialFrame(a));

  const capsule = capsuleProfile(0.78, 2.14, 0.56, 7);
  BAY.forEach((a, k) => {
    const frame = onHull(a, 1.4, 2.52);
    const drape = { amp: 0.022, folds: 22, seed: 320 + k };
    hw.skinned(drapedShell(capsule, TILE.foil, drape, hw.seg(40), 0.18), gold, frame);
    trimBay(hw, a);
    plumbBay(hw, a);
    decals.flat(k % 2 ? 'cryoO2' : 'dataPlate', 0.24, onHull(a + 0.72, AFT_SHELL.radius(2.2) + 0.045, 2.2));
  });

  // Avionics boxes under foil on two of the webs, and SCALPSS cameras looking at the plume footprint.
  for (const a of [LEG[0], LEG[2]]) {
    for (const [dy, w, h] of [
      [2.95, 0.44, 0.52],
      [2.36, 0.4, 0.38],
    ]) {
      hw.skinned(boxUv(wrappedBox(w, h, 0.2), TILE.foil), amber, onHull(a + 0.07, AFT_SHELL.radius(dy) + 0.08, dy));
    }
  }
  for (const a of LEG) scalpssCamera(hw, a + 0.42);
}

/** Copper-coloured edge trim around one bay opening. */
function trimBay(hw: Hardware, a: number) {
  const loop = openingOutline(AFT_SHELL).map(([x, y]) => {
    const r = AFT_SHELL.radius(y);
    return polar(a + x / r, r + 0.005, y);
  });
  loop.forEach((p, i) => hw.member(p, loop[(i + 1) % loop.length], 0.022, 'bronze', { detail: true, sides: 6 }));
}

/** Tank struts, valve block and blue-sleeved feed lines at the foot of one bay. */
function plumbBay(hw: Hardware, a: number) {
  const side = V(Math.cos(a), 0, -Math.sin(a));
  const foot = polar(a, 1.4, 1.46);
  for (const s of [-1, 1]) {
    hw.member(foot.clone().addScaledVector(side, s * 0.1), polar(a + s * 0.42, 1.5, 1.2), 0.026, 'silver', { detail: true });
    hw.member(polar(a, 1.4, 3.58).addScaledVector(side, s * 0.1), polar(a + s * 0.35, 1.5, 3.84), 0.022, 'silver', { detail: true });
  }
  hw.box(0.5, 0.09, 0.14, 'silver', onHull(a, 1.62, 1.22), { detail: true });
  hw.box(0.16, 0.16, 0.16, 'steel', onHull(a, 1.66, 1.33), { detail: true });
  hw.put(turned([[0.045, 0], [0.045, 0.12], [0.07, 0.12], [0.07, 0.17]], 10), 'kapton', onHull(a - 0.09, 1.68, 1.28), { detail: true });
  hw.cable([polar(a, 1.6, 1.36), polar(a + 0.1, 1.72, 1.36), polar(a + 0.24, 1.7, 1.26), polar(a + 0.34, 1.6, 1.12)], 0.016, 'blue');
  hw.cable([polar(a, 1.62, 1.3), polar(a - 0.14, 1.74, 1.3), polar(a - 0.3, 1.68, 1.16), polar(a - 0.4, 1.56, 1.06)], 0.013, 'blue');
}

/** Stereo plume camera: housing, hood and lens on a bracket under the base ring, aimed inward and down. */
function scalpssCamera(hw: Hardware, a: number) {
  const frame = onHull(a, 1.68, 1.0, 1.15);
  const fine = { detail: true };
  hw.box(0.14, 0.16, 0.22, 'white', frame, fine);
  hw.put(new THREE.CylinderGeometry(0.05, 0.05, 0.08, 12).rotateX(Math.PI / 2), 'black', shifted(frame, 0, 0, 0.14), fine);
  hw.put(new THREE.CircleGeometry(0.04, 12), 'lens', shifted(frame, 0, 0, 0.182), fine);
  hw.member(polar(a, 1.5, 1.0), polar(a, 1.66, 1.03), 0.022, 'silver', fine);
}

/** Foil-wrapped hydrogen tank with its joint ring, bottles, avionics radiator and markings. */
function buildTankModule(hw: Hardware, decals: Decals, { amber, gold }: Foils) {
  const [j0, j1] = JOINT_Y;
  hw.put(
    turned(
      [
        [1.78, j0 - 0.02],
        [1.89, j0 - 0.02],
        [1.89, j0 + 0.03],
        [1.85, j0 + 0.03],
        [1.85, j1 - 0.03],
        [1.89, j1 - 0.03],
        [1.89, j1 + 0.02],
        [1.76, j1 + 0.02],
      ],
      hw.seg(64),
    ),
    'silver',
  );
  hw.bolts(
    ringAngles(hw.seg(56)).map((a) => onHull(a, 1.85, (j0 + j1) / 2)),
    0.016,
  );

  const segs = hw.seg(72);
  const lower = { amp: 0.075, folds: 17, seed: 340 };
  const upper = { amp: 0.06, folds: 19, seed: 341 };
  hw.skinned(drapedShell([[1.8, j1], [TANK_R, 4.25], [TANK_R - 0.02, 5.02]], TILE.foil, lower, segs, 0.13), amber);
  hw.skinned(drapedShell([[TANK_R, 4.98], [TANK_R, 6.72]], TILE.foil, { amp: 0.026, folds: 26, seed: 342 }, segs, 0.16), gold);
  hw.skinned(drapedShell([[TANK_R - 0.02, 6.68], [TANK_R, 6.85], [1.95, RING_Y[0] + 0.02]], TILE.foil, upper, segs, 0.11), amber);
  for (const y of [5.0, 6.7]) {
    hw.put(turned([[TANK_R + 0.006, y - 0.018], [TANK_R + 0.024, y - 0.018], [TANK_R + 0.024, y + 0.018], [TANK_R + 0.006, y + 0.018]], segs), 'bronze');
  }

  decals.wrapped('flag', 1.3, 0.02, TANK_R + 0.05, 6.2);
  decals.wrapped('endurance', 1.95, 0.02, TANK_R + 0.05, 5.52);

  [-LEG[0], LEG[2] + 0.12, LEG[1] - 0.1].forEach((a, k) => pressurantBottle(hw, a, amber, 360 + k));
  avionicsRadiator(hw, decals, LEG[0]);
  avionicsRadiator(hw, decals, LEG[2] + 0.62);

  // Vertical cable tray with clamps, from the forward ring down to the joint ring.
  const tray = -0.42;
  hw.skinned(boxUv(wrappedBox(0.14, 3.0, 0.07), 0.6), amber, onHull(tray, TANK_R + 0.06, 5.5), { detail: true });
  for (let y = 4.2; y < 7; y += 0.4) hw.box(0.2, 0.03, 0.1, 'steel', onHull(tray, TANK_R + 0.06, y), { detail: true });
}

/** Helium bottle in foil: clamped at the forward ring, standing on a white tripod and a post. */
function pressurantBottle(hw: Hardware, a: number, foil: THREE.Material, seed: number) {
  const r = TANK_R + 0.4;
  const centreY = 6.02;
  hw.skinned(
    drapedShell(capsuleProfile(0.33, 2.0, 0.3, 6), TILE.foil, { amp: 0.022, folds: 12, seed }, hw.seg(24), 0.17),
    foil,
    onHull(a, r, centreY),
  );
  const base = polar(a, r, centreY - 1.02);
  hw.put(turned([[0, -0.03], [0.09, -0.03], [0.09, 0.06], [0.05, 0.09]], 12), 'silver', new THREE.Matrix4().setPosition(base));
  for (const s of [-1, 1]) {
    hw.member(base, polar(a + s * 0.3, TANK_R + 0.03, centreY - 1.22), 0.026, 'white', { fitting: 'silver' });
    hw.member(polar(a + s * 0.05, r - 0.05, centreY + 0.62), polar(a + s * 0.17, TANK_R, centreY + 0.7), 0.02, 'silver', { detail: true });
  }
  hw.member(base, polar(a, 1.9, JOINT_Y[1]), 0.034, 'bronze', { fitting: 'silver' });
  hw.clevis(polar(a, 1.9, JOINT_Y[1]), V(0, 1, 0), 0.035);
  hw.cable(
    [polar(a, r, centreY + 1.0), polar(a, r + 0.02, centreY + 1.09), polar(a + 0.06, r - 0.1, centreY + 1.14), polar(a + 0.1, 1.98, 7.14)],
    0.014,
    'silver',
  );
}

/** Tall grey avionics box whose outer face is a radiator, on standoff struts. */
function avionicsRadiator(hw: Hardware, decals: Decals, a: number) {
  const r = TANK_R + 0.34;
  const frame = onHull(a, r, 5.9);
  hw.box(0.6, 2.6, 0.2, 'grey', frame);
  hw.box(0.5, 2.46, 0.03, 'white', shifted(frame, 0, 0, 0.105));
  for (let i = 0; i < 4; i++) {
    const y = -0.93 + i * 0.62;
    hw.box(0.5, 0.012, 0.012, 'grey', shifted(frame, 0, y + 0.31, 0.124), { detail: true });
    for (const s of [-1, 1]) {
      hw.bolts([shifted(frame, s * 0.22, y - 0.24, 0.12), shifted(frame, s * 0.22, y + 0.24, 0.12)], 0.011);
    }
  }
  for (const s of [-1, 1]) {
    for (const y of [-0.95, 0, 0.95]) {
      const root = V(s * 0.2, y, -0.1).applyMatrix4(frame);
      hw.member(root, V(s * 0.24, y - 0.1, -0.36).applyMatrix4(frame), 0.022, 'silver', { detail: true });
    }
    hw.member(V(s * 0.2, -1.3, -0.02).applyMatrix4(frame), polar(a + s * 0.09, 1.88, JOINT_Y[1]), 0.024, 'silver', { fitting: 'steel' });
  }
  for (const s of [-1, 0, 1]) {
    hw.cable(
      [
        V(s * 0.08, -1.3, 0).applyMatrix4(frame),
        V(s * 0.09, -1.5, 0.02).applyMatrix4(frame),
        V(s * 0.12 + 0.1, -1.75, -0.14).applyMatrix4(frame),
        polar(a + 0.12 + s * 0.02, 1.9, JOINT_Y[1] + 0.02),
      ],
      0.013,
      s === 0 ? 'kapton' : 'black',
    );
  }
  decals.flat('barcode', 0.16, shifted(frame, 0.12, -1.1, 0.13));
  decals.flat('noStep', 0.2, shifted(frame, -0.1, 1.08, 0.13));
}

/** White octagonal ring: eight closeout panels between machined posts, rails and corner thrusters. */
function buildForwardRing(hw: Hardware, decals: Decals, { gold }: Foils) {
  const [y0, y1] = RING_Y;
  const mid = (y0 + y1) / 2;
  const h = y1 - y0;
  const white = skin.shield();
  const faceWidth = 2 * RING_R * Math.sin(Math.PI / 8);
  ringAngles(8).forEach((a, k) => {
    // Slide each panel to the middle of one printed shield panel, so no seam crosses it.
    const u = k % 2 ? 1 : 3;
    const panel = boxUv(wrappedBox(faceWidth - 0.13, h - 0.13, 0.05).translate(u, 0.5, 0), TILE.shield).translate(-u, -0.5, 0);
    hw.skinned(panel, white, onHull(a, RING_FLAT - 0.03, mid));
    // Backing structure visible in the gaps around each panel.
    hw.box(faceWidth, h - 0.02, 0.05, 'darkSteel', onHull(a, RING_FLAT - 0.07, mid));
    hw.box(faceWidth, 0.06, 0.09, 'silver', onHull(a, RING_FLAT - 0.02, y0 + 0.03));
    hw.box(faceWidth, 0.05, 0.09, 'silver', onHull(a, RING_FLAT - 0.02, y1 - 0.025));
    const face = onHull(a, RING_FLAT, mid);
    hw.bolts(
      [-0.42, -0.14, 0.14, 0.42].flatMap((x) => [
        shifted(face, x * faceWidth, h / 2 - 0.1, 0.0),
        shifted(face, x * faceWidth, 0.1 - h / 2, 0.0),
      ]),
      0.012,
    );
    // Harness clipped along the lower edge, dipping between the clamps.
    const run = [-0.5, -0.3, -0.1, 0.1, 0.3, 0.5].map((x, i) => V(x * faceWidth, 0.1 - h / 2 - (i % 2) * 0.03, 0.05).applyMatrix4(face));
    hw.cable(run, 0.014, k % 2 ? 'black' : 'silver');
  });
  ringAngles(8, Math.PI / 8).forEach((a, k) => {
    hw.box(0.13, h, 0.1, 'silver', onHull(a, RING_R - 0.06, mid));
    cornerThrusters(hw, a, gold);
    if (k % 2 === 0) decals.flat('keepClear', 0.3, shifted(onHull(a + 0.2, RING_FLAT, mid), 0, 0.26, 0.012));
  });
  // Sloped closeout between the tank blanket and the ring, so there is no gap seen from below.
  hw.put(turned([[1.86, y0 - 0.02], [RING_FLAT - 0.03, y0 + 0.01]], hw.seg(48)), 'darkSteel');
}

/** Gold thruster pair on a small truss at one corner of the ring. */
function cornerThrusters(hw: Hardware, a: number, foil: THREE.Material) {
  const fine = { detail: true };
  const y = 7.66;
  const pod = onHull(a, RING_R + 0.2, y);
  hw.skinned(boxUv(wrappedBox(0.18, 0.21, 0.16), 0.5), foil, pod);
  hw.box(0.2, 0.05, 0.18, 'silver', shifted(pod, 0, -0.12, 0), fine);
  for (const s of [-1, 1]) {
    const tip = V(s * 0.05, -0.08, -0.05).applyMatrix4(pod);
    hw.member(tip, onHullPoint(a, s * 0.08, y - 0.34, RING_R - 0.02), 0.011, 'silver', fine);
    hw.member(tip, onHullPoint(a, s * 0.08, y + 0.18, RING_R - 0.02), 0.011, 'silver', fine);
    const from = V(s * 0.08, 0, 0.02).applyMatrix4(pod);
    hw.nozzle(along(from, V(s * 0.6, 0.0, 0.25).applyMatrix4(pod)), 0.045, 0.1);
  }
  hw.nozzle(along(V(0, 0.09, 0).applyMatrix4(pod), V(0, 0.6, 0.12).applyMatrix4(pod)), 0.045, 0.1);
  hw.cable([V(0, -0.12, 0).applyMatrix4(pod), onHullPoint(a, 0.02, y - 0.22, RING_R + 0.09), onHullPoint(a, 0, y - 0.34, RING_R)], 0.012, 'black');
}

/** Point `x` metres along the tangent at angle `a`. */
const onHullPoint = (a: number, x: number, y: number, r: number) => V(x, 0, 0).applyMatrix4(onHull(a, r, y));

/** Flat cargo deck: isogrid plate, payload adapter ring, antennas, star trackers and the retroreflector. */
function buildDeck(hw: Hardware) {
  const y = RING_Y[1] - 0.09;
  const fine = { detail: true };
  const toOctagon = new THREE.Matrix4().makeRotationY(Math.PI / 8);
  hw.put(turned([[RING_R - 0.05, y - 0.06], [RING_R - 0.05, y], [0, y]], 8), 'white', toOctagon);
  for (const r of [1.72, 1.2]) {
    hw.put(turned([[r + 0.02, y], [r + 0.02, y + 0.025], [r - 0.02, y + 0.025], [r - 0.02, y]], hw.seg(48)), 'grey', new THREE.Matrix4(), fine);
  }
  for (const a of ringAngles(16)) {
    hw.box(0.03, 0.03, 0.86, 'grey', new THREE.Matrix4().makeRotationY(a).multiply(new THREE.Matrix4().makeTranslation(0, y + 0.01, 1.5)), fine);
  }
  // Payload adapter: a bolted ring this flight leaves empty.
  hw.put(
    turned([[0.82, y], [0.82, y + 0.05], [0.74, y + 0.06], [0.74, y + 0.16], [0.79, y + 0.17], [0.79, y + 0.2], [0.66, y + 0.2], [0.66, y]], hw.seg(48)),
    'silver',
  );
  hw.bolts(
    ringAngles(24).map((a) => new THREE.Matrix4().makeRotationY(a).multiply(new THREE.Matrix4().makeTranslation(0, y + 0.2, 0.725)).multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2))),
    0.014,
  );

  const at = (a: number, r: number, h: number) => onHull(a, r, y + h);
  // Laser retroreflector: a small gold dome studded with corner cubes.
  hw.put(new THREE.CylinderGeometry(0.17, 0.18, 0.03, 20), 'silver', at(0.5, 1.45, 0.02), fine);
  hw.put(new THREE.SphereGeometry(0.12, 18, 8, 0, TAU, 0, Math.PI / 2), 'gold', at(0.5, 1.45, 0.035), fine);
  for (const q of ringAngles(6)) {
    const cube = new THREE.CylinderGeometry(0.022, 0.022, 0.02, 8);
    const p = polar(q, 0.085, 0.09);
    hw.put(cube, 'lens', at(0.5, 1.45, 0.035).multiply(along(p, p.clone().multiplyScalar(2))), fine);
  }
  // Star trackers with baffles, on a shared bracket.
  hw.box(0.42, 0.12, 0.26, 'white', at(-0.75, 1.42, 0.08), fine);
  for (const s of [-1, 1]) {
    const eye = at(-0.75 + s * 0.09, 1.42, 0.14).multiply(new THREE.Matrix4().makeRotationZ(-s * 0.45));
    hw.put(turned([[0.045, 0], [0.045, 0.06], [0.085, 0.24], [0.08, 0.24], [0.04, 0.06]], hw.seg(16)), 'black', eye, fine);
  }
  // S-band patch antennas and an avionics box with its harness.
  for (const a of [1.6, 2.9]) {
    hw.member(polar(a, 1.6, y), polar(a, 1.6, y + 0.18), 0.02, 'silver', fine);
    hw.put(new THREE.CylinderGeometry(0.1, 0.1, 0.03, 20), 'white', at(a, 1.6, 0.19), fine);
  }
  hw.box(0.5, 0.2, 0.36, 'silver', at(2.3, 1.4, 0.1), fine);
  hw.box(0.3, 0.14, 0.24, 'black', at(-2.2, 1.42, 0.07), fine);
  const deckPoint = (a: number, r: number) => polar(a, r, y + 0.02);
  hw.cable([deckPoint(2.14, 1.3), deckPoint(1.9, 1.15), deckPoint(1.2, 1.05), deckPoint(0.6, 1.2), deckPoint(0.5, 1.32)], 0.014, 'black');
  hw.cable([deckPoint(2.46, 1.3), deckPoint(3.0, 1.05), deckPoint(3.7, 1.1), deckPoint(4.05, 1.32)], 0.014, 'kapton');
  hw.cable([deckPoint(-0.75, 1.28), deckPoint(-1.1, 1.05), deckPoint(-1.8, 1.05), deckPoint(-2.2, 1.28)], 0.014, 'black');

  // Steerable high-gain dish on the ring's shaded flank.
  const root = polar(-1.18, RING_FLAT, 7.35);
  const hinge = polar(-1.18, RING_FLAT + 0.34, 7.42);
  hw.member(root, hinge, 0.03, 'silver', { fitting: 'steel' });
  const aim = along(hinge, hinge.clone().add(polar(-1.18, 1, 0.55)));
  hw.box(0.12, 0.1, 0.12, 'darkSteel', aim, fine);
  hw.put(
    turned([[0.02, 0.06], [0.14, 0.075], [0.25, 0.13], [0.27, 0.15], [0.24, 0.135], [0.13, 0.09], [0.0, 0.075]], hw.seg(28)),
    'white',
    aim,
  );
  hw.member(V(0, 0.07, 0).applyMatrix4(aim), V(0, 0.22, 0).applyMatrix4(aim), 0.012, 'black', fine);
}

/** Telescoping leg between two bays, braced to the aft shell and the base ring. */
function buildLeg(hw: Hardware, a: number) {
  const top = polar(a, 1.92, 3.74);
  const foot = polar(a, 2.9, 0.1);
  const at = (y: number) => top.clone().lerp(foot, (top.y - y) / (top.y - foot.y));
  const knee = at(2.2);
  hw.member(top, knee, 0.058, 'carbon', { sides: 12, fitting: 'silver' });
  hw.member(at(2.32), at(0.62), 0.082, 'silver', { sides: 14 });
  hw.member(at(0.66), at(0.16), 0.05, 'steel', { sides: 12 });
  const dir = foot.clone().sub(top).normalize();
  for (const y of [2.32, 2.16, 0.74, 0.62]) {
    hw.member(at(y), at(y).addScaledVector(dir, 0.06), 0.1, 'steel', { sides: 14, detail: true });
  }
  for (let y = 3.3; y > 2.5; y -= 0.22) hw.member(at(y), at(y).addScaledVector(dir, 0.03), 0.062, 'silver', { sides: 12, detail: true });
  hw.clevis(top, polar(a, 1, 0), 0.075);
  hw.footpad(polar(a, 2.9, -0.012), 0.32);
  for (const s of [-1, 1]) {
    const shell = polar(a + s * 0.36, 1.63, 1.3);
    hw.member(at(2.12), shell, 0.034, 'carbon', { fitting: 'silver' });
    hw.clevis(shell, polar(a + s * 0.36, 1, 0), 0.04);
    const ring = polar(a + s * 0.44, 1.56, 0.96);
    hw.member(at(0.7), ring, 0.034, 'bronze', { fitting: 'silver' });
    hw.clevis(ring, polar(a + s * 0.44, 1, 0), 0.04);
  }
}

/** Two tapered solar panels standing off opposite flanks. */
function buildSolarPanels(hw: Hardware) {
  const outline: [number, number][] = [
    [-0.8, 1.1],
    [-0.8, -0.35],
    [-0.45, -1.1],
    [0.45, -1.1],
    [0.8, -0.35],
    [0.8, 1.1],
  ];
  const cells = outline.map(([x, y]): [number, number] => [x * 0.955, y * 0.965]);
  const glass = skin.cells(CELLS);
  for (const a of [Math.PI / 2 + 0.05, -Math.PI / 2 - 0.05]) {
    const frame = onHull(a, 2.62, 5.12, 0.04);
    hw.put(plate(outline, 0.05), 'grey', frame);
    hw.skinned(boxUv(plate(cells, 0.012), [1.06, 0.72]), glass, shifted(frame, 0, 0, 0.022));
    // Kapton hinge lines between the cell strings.
    for (const y of [0.72, 0.36, 0, -0.36, -0.72]) {
      const w = y > -0.35 ? 1.52 : 1.52 - ((-0.35 - y) / 0.75) * 0.7;
      hw.box(w, 0.018, 0.012, 'kapton', shifted(frame, 0, y, 0.026), { detail: true });
    }
    hw.box(0.03, 2.1, 0.012, 'kapton', shifted(frame, 0, 0, 0.028), { detail: true });
    // Back structure: ladder frame and four standoffs to the tank rings.
    for (const x of [-0.7, 0.7]) hw.box(0.05, 1.5, 0.08, 'silver', shifted(frame, x, 0.33, -0.09));
    for (const y of [1.0, 0.6, 0.2, -0.3, -0.75]) {
      const w = y > -0.35 ? 1.4 : 1.1;
      hw.box(w, 0.04, 0.05, 'silver', shifted(frame, 0, y, -0.075), { detail: true });
    }
    for (const x of [-0.42, 0.42]) {
      const tangent = x / TANK_R;
      const upper = V(x, 0.9, -0.1).applyMatrix4(frame);
      const lower = V(x, -0.75, -0.08).applyMatrix4(frame);
      hw.member(upper, polar(a + tangent, TANK_R + 0.02, 6.4), 0.03, 'silver', { fitting: 'steel' });
      hw.member(lower, polar(a + tangent, 1.88, JOINT_Y[1]), 0.03, 'silver', { fitting: 'steel' });
      hw.member(upper, polar(a + tangent * 0.6, TANK_R + 0.02, 5.05), 0.022, 'silver', { detail: true });
    }
    hw.cable(
      [V(0.2, -0.9, -0.06).applyMatrix4(frame), V(0.25, -1.1, -0.2).applyMatrix4(frame), polar(a + 0.1, 2.0, 3.98), polar(a + 0.12, 1.9, 3.92)],
      0.018,
      'black',
    );
  }
}
