import * as THREE from 'three';
import { PartBuilder } from '../build';
import { Beacon } from '../materials';
import { mulberry32 } from '../noise';
import { EXHAUST, landingPad, PAD_Y, proxyCyl, TAU, V } from './common';
import {
  along,
  boxUv,
  capsuleProfile,
  Decals,
  drapedShell,
  Hardware,
  onHull,
  plate,
  polar,
  polygonSlab,
  ringAngles,
  shifted,
  skin,
  TILE,
  turned,
  wrappedBox,
} from './lander-parts';
import type { BuiltModel, ModelContext } from './types';

/**
 * IM-4: a Nova-C class lander, 4.3 m tall on six tripod legs, modelled on the flight hardware
 * photographed before the first mission. Its hexagonal carbon body carries body-mounted solar panels
 * on the two sunward faces and ESA's PROSPECT drill on the poleward one.
 */

const FACES = ringAngles(6);
const CORNERS = ringAngles(6, TAU / 12);
/** Named faces, by index. */
const FACE = { solarA: 0, solarB: 1, drill: 2, radiator: 3, science: 4, tank: 5 } as const;

const BODY_R = 0.905;
const APOTHEM = BODY_R * Math.cos(Math.PI / 6);
const FACE_W = BODY_R;
const BASE_Y = 1.0;
const TOP_Y = 3.86;
/** Local bearing of the Sun: midway between the two solar faces. */
const SUN = TAU / 12;

/** Height of the roof array at the body axis, and its tilt toward the Sun in radians. */
const ARRAY_Y = 4.11;
const ARRAY_TILT = 0.13;

const DRILL_R = 1.24;
const DRILL_Y = [0.46, 2.18] as const;
/** Seconds for one drill cycle: down, dwell, retract, pause. */
const DRILL_CYCLE = 48;
const DRILL_STROKE = 0.95;

const CELLS = { cols: 4, rows: 13, from: '#171922', to: '#08090d', gap: '#8f3a22', gapWidth: 0.045, buses: 2 };

interface Skins {
  carbon: THREE.Material;
  white: THREE.Material;
  cells: THREE.Material;
  copper: THREE.Material;
  silver: THREE.Material;
}

const ENGINE_EXIT = V(0, 0.3, 0);

export function im4(ctx: ModelContext): BuiltModel {
  const b = new PartBuilder('im4-drill');
  const pad = landingPad(b, 9, 0xffc98a);
  const L = b.child('lander');
  L.root.position.y = PAD_Y;
  L.root.rotation.y = Math.atan2(ctx.sunLocal.x, ctx.sunLocal.z) - SUN;

  const hw = new Hardware(L, ctx.lowPower, 3001);
  const decals = new Decals(L);
  const skins: Skins = {
    carbon: skin.carbon(),
    white: skin.shield(),
    cells: skin.cells(CELLS),
    copper: skin.foil(0xb8672c, { roughness: 0.36 }),
    silver: skin.foil(0xa9acb0, { roughness: 0.42 }),
  };
  buildBody(hw, skins);
  buildBase(hw, skins);
  CORNERS.forEach((a) => buildLeg(hw, a));
  buildSolarFaces(hw, decals, skins);
  buildTankFace(hw, decals, skins);
  buildScienceFaces(hw, decals, skins);
  buildTopDeck(hw, skins);
  const drill = buildDrill(hw, L, decals, skins);

  const beacon = new Beacon(0x3ddc97, 1.8, 0.4, 0.3);
  beacon.object.position.copy(polar(CORNERS[3], 0.98, 3.98));
  hw.member(polar(CORNERS[3], 0.98, TOP_Y), polar(CORNERS[3], 0.98, 3.965), 0.014, 'silver', { sides: 8 });
  L.attach(beacon.object);

  proxyCyl(b, 9, 0.5, 0);
  proxyCyl(L, 1.6, 4.3, 0);

  const built = b.build();
  return {
    root: built.root,
    detail: built.detail,
    radius: 9,
    lander: { body: L.root, nozzles: [{ at: ENGINE_EXIT, radius: 0.26 }], tint: EXHAUST.methalox, size: 0.8 },
    update(t) {
      beacon.update(t);
      pad.update(t + 1.1);
      const depth = drillDepth((t % DRILL_CYCLE) / DRILL_CYCLE);
      drill.position.y = -depth * DRILL_STROKE;
      // The stem turns with the feed, so it unwinds on the way out and rests at the top.
      drill.rotation.y = -depth * 160;
    },
  };
}

/** Feed profile 0 → 1 → 0 with rests at both ends. */
function drillDepth(f: number): number {
  if (f < 0.5) return THREE.MathUtils.smoothstep(f, 0.04, 0.5);
  return 1 - THREE.MathUtils.smoothstep(f, 0.62, 0.92);
}

/** Point on the tangent plane of face `a`: `x` metres to the right, `z` metres proud of the skin. */
const onFace = (a: number, x: number, y: number, z = 0) => V(x, 0, z).applyMatrix4(onHull(a, APOTHEM, y));

/** Hexagonal shell: carbon below, painted panels above, bolted longerons on every corner. */
function buildBody(hw: Hardware, { carbon, white }: Skins) {
  const corner = TAU / 12;
  hw.put(polygonSlab(BODY_R - 0.035, 6, TOP_Y - BASE_Y - 0.02, corner), 'black', new THREE.Matrix4().makeTranslation(0, TOP_Y - 0.01, 0));
  // Height at which carbon gives way to white panels, face by face.
  const split = [2.5, 2.5, 2.9, 1.95, 2.5, 2.95];
  FACES.forEach((a, k) => {
    const w = FACE_W - 0.05;
    const lower = split[k] - BASE_Y - 0.02;
    const upper = TOP_Y - split[k] - 0.02;
    hw.skinned(boxUv(wrappedBox(w, lower, 0.03, 0.01), TILE.carbon), carbon, onHull(a, APOTHEM - 0.015, BASE_Y + lower / 2 + 0.01));
    hw.skinned(boxUv(wrappedBox(w, upper, 0.03, 0.01), [2, 1]), white, onHull(a, APOTHEM - 0.015, split[k] + upper / 2 + 0.01));
    hw.box(w, 0.025, 0.02, 'steel', onHull(a, APOTHEM + 0.008, split[k]), { detail: true });
  });
  for (const a of CORNERS) {
    const post = onHull(a, BODY_R - 0.02, (BASE_Y + TOP_Y) / 2);
    hw.box(0.07, TOP_Y - BASE_Y, 0.05, 'carbon', post);
    const n = 13;
    hw.bolts(
      Array.from({ length: n }, (_, i) => shifted(post, 0, ((i + 0.5) / n - 0.5) * (TOP_Y - BASE_Y), 0.025)),
      0.012,
      'silver',
    );
  }
}

/** Base plate, engine and the silver blanket around the thrust section. */
function buildBase(hw: Hardware, { silver }: Skins) {
  const corner = TAU / 12;
  hw.put(polygonSlab(BODY_R + 0.03, 6, 0.06, corner), 'darkSteel', new THREE.Matrix4().makeTranslation(0, BASE_Y + 0.02, 0));
  hw.skinned(
    drapedShell([[0.34, 0.7], [0.5, 0.74], [0.62, 0.86], [0.66, BASE_Y - 0.03]], TILE.foil, { amp: 0.05, folds: 11, seed: 501 }, hw.seg(36), 0.07),
    silver,
  );
  hw.put(turned([[0.14, 0.8], [0.35, 0.71]], hw.seg(24)), 'black');
  hw.engine(ENGINE_EXIT, 0.26, 0.6, 1.1);
  // Landing radar and hazard camera boxes hung below the plate.
  for (const [a, r] of [
    [0.3, 0.74],
    [2.6, 0.74],
  ]) {
    hw.box(0.16, 0.14, 0.12, 'white', onHull(a, r, 0.88));
    hw.put(new THREE.CircleGeometry(0.04, 14), 'lens', onHull(a, r + 0.062, 0.88), { detail: true });
  }
}

/** Tripod leg: long strut to the corner post, two struts to the base plate and a copper-wrapped V brace. */
function buildLeg(hw: Hardware, a: number) {
  const ankle = polar(a, 2.24, 0.13);
  const hip = polar(a, BODY_R + 0.05, 1.62);
  const strut = (from: THREE.Vector3, to: THREE.Vector3, r: number) => {
    const at = (f: number) => from.clone().lerp(to, f);
    hw.member(at(0.09), at(0.9), r, 'silver', { sides: 10 });
    hw.member(from, at(0.1), r * 0.72, 'black', { sides: 8 });
    hw.member(at(0.89), to, r * 0.72, 'black', { sides: 8 });
    for (const f of [0.09, 0.88]) hw.member(at(f), at(f + 0.022), r * 1.28, 'steel', { sides: 10, detail: true });
  };
  strut(hip, ankle, 0.028);
  hw.clevis(hip, polar(a, 1, 0), 0.034, 'steel');
  for (const s of [-1, 1]) {
    const face = a + s * (TAU / 12);
    const base = onFace(face, -s * 0.24, BASE_Y - 0.01, 0.05);
    strut(base, ankle, 0.025);
    hw.clevis(base, polar(face, 1, 0), 0.03, 'steel');
    hw.member(hip.clone().add(V(0, -0.03, 0)), onFace(face, -s * 0.16, BASE_Y + 0.05, 0.05), 0.022, 'copper', { fitting: 'black' });
  }
  hw.footpad(polar(a, 2.24, -0.01), 0.18, 'silver');
  hw.put(new THREE.SphereGeometry(0.048, hw.seg(12), hw.seg(8)), 'black', new THREE.Matrix4().setPosition(ankle));
}

/** Tall body-mounted panels: near-black cells under a thin red-brown grid. */
function buildSolarFaces(hw: Hardware, decals: Decals, { cells }: Skins) {
  const w = 0.76;
  const h = 2.36;
  for (const k of [FACE.solarA, FACE.solarB]) {
    const frame = onHull(FACES[k], APOTHEM + 0.075, 2.58);
    hw.box(w + 0.03, h + 0.03, 0.03, 'darkSteel', shifted(frame, 0, 0, -0.017));
    hw.skinned(boxUv(wrappedBox(w, h, 0.012, 0.004), [w, h]), cells, frame);
    for (const x of [-1, 1]) {
      for (const y of [-1.02, -0.5, 0.05, 0.6, 1.1]) {
        hw.box(0.05, 0.04, 0.06, 'silver', shifted(frame, x * (w / 2 + 0.02), y, -0.04), { detail: true });
      }
    }
  }
  decals.flat('im4', 0.34, onHull(FACES[FACE.solarA], APOTHEM + 0.006, 1.22));
  decals.flat('novaC', 0.34, onHull(FACES[FACE.solarB], APOTHEM + 0.006, 1.22));
}

/** Propellant pod in copper foil, the gold lower panel, high-gain dish and optics above. */
function buildTankFace(hw: Hardware, decals: Decals, { copper, silver }: Skins) {
  const a = FACES[FACE.tank];
  const fine = { detail: true };
  const lying = new THREE.Matrix4().makeRotationZ(Math.PI / 2);
  const pod = drapedShell(capsuleProfile(0.35, 0.98, 0.3, 6), TILE.foil, { amp: 0.045, folds: 13, seed: 520 }, hw.seg(36), 0.07);
  // Projected coordinates: lathe ones would pinch the creases together at both ends of the pod.
  hw.skinned(boxUv(pod, 0.9), copper, onHull(a, APOTHEM + 0.12, 2.52).multiply(lying));
  for (const s of [-1, 1]) {
    for (const dy of [-0.2, 0.2]) {
      hw.member(onFace(a, s * 0.42, 2.52 + dy, 0.12), onFace(a, s * 0.4, 2.52 + dy * 1.8, 0), 0.018, 'silver', fine);
    }
  }
  // Matte gold access panel in a carbon surround.
  const door: [number, number][] = [
    [-0.36, -0.5],
    [0.36, -0.5],
    [0.36, 0.28],
    [0.2, 0.46],
    [-0.2, 0.46],
    [-0.36, 0.28],
  ];
  const panel = onHull(a, APOTHEM + 0.022, 1.56);
  hw.put(plate(door, 0.02), 'gold', panel);
  hw.bolts(
    door.flatMap(([x, y], i) => {
      const [nx, ny] = door[(i + 1) % door.length];
      return [0, 1 / 3, 2 / 3].map((f) => shifted(panel, (x + (nx - x) * f) * 0.94, (y + (ny - y) * f) * 0.94, 0));
    }),
    0.009,
  );
  decals.flat('flag', 0.3, onHull(a, APOTHEM + 0.025, 1.68));
  decals.flat('dataPlate', 0.13, onHull(a, APOTHEM + 0.025, 1.26));

  // Dish on a two-axis mount, tipped toward the horizon.
  const hinge = onFace(a, -0.18, 3.42, 0.14);
  hw.box(0.12, 0.16, 0.12, 'darkSteel', onHull(a, APOTHEM + 0.06, 3.42).multiply(new THREE.Matrix4().makeTranslation(-0.18, 0, 0)));
  const aim = along(hinge, hinge.clone().add(polar(a + 0.35, 1, 0.3)));
  hw.put(turned([[0.02, 0.03], [0.12, 0.045], [0.2, 0.085], [0.215, 0.1], [0.19, 0.09], [0.11, 0.058], [0, 0.045]], hw.seg(28)), 'white', aim);
  hw.member(V(0, 0.04, 0).applyMatrix4(aim), V(0, 0.17, 0).applyMatrix4(aim), 0.01, 'black', fine);
  for (const q of ringAngles(3)) hw.member(polar(q, 0.18, 0.085).applyMatrix4(aim), V(0, 0.17, 0).applyMatrix4(aim), 0.004, 'silver', fine);

  // Navigation cameras and an avionics box under silver film.
  hw.skinned(boxUv(wrappedBox(0.24, 0.2, 0.16, 0.02), 0.5), silver, onHull(a, APOTHEM + 0.08, 3.32).multiply(new THREE.Matrix4().makeTranslation(0.26, 0, 0)));
  for (const x of [0.2, 0.31]) {
    const eye = shifted(onHull(a, APOTHEM + 0.16, 3.32), x, 0, 0);
    hw.put(new THREE.CylinderGeometry(0.036, 0.036, 0.06, 14).rotateX(Math.PI / 2), 'black', shifted(eye, 0, 0, 0.03), fine);
    hw.put(new THREE.CircleGeometry(0.028, 14), 'lens', shifted(eye, 0, 0, 0.062), fine);
  }
  harness(hw, a, 0.4, 2.95, 3.75);
}

/** Cable loom clipped up a face at offset `x`, sagging outward between its clips. */
function harness(hw: Hardware, a: number, x: number, y0: number, y1: number) {
  const n = 5;
  for (const [dx, finish] of [
    [0, 'white'],
    [0.022, 'silver'],
    [-0.02, 'black'],
  ] as const) {
    const pts = Array.from({ length: n }, (_, i) => onFace(a, x + dx + (i % 2 ? 0.02 : -0.012), y0 + ((y1 - y0) * i) / (n - 1), 0.02 + (i % 2) * 0.03));
    hw.cable(pts, 0.009, finish);
  }
  for (let i = 0; i < n; i += 2) hw.box(0.08, 0.02, 0.04, 'steel', onHull(a, APOTHEM + 0.02, y0 + ((y1 - y0) * i) / (n - 1)).multiply(new THREE.Matrix4().makeTranslation(x, 0, 0)), { detail: true });
}

/** Radiator face and science face: biology payload, thermal camera, seismometer and magnetometer boom. */
function buildScienceFaces(hw: Hardware, decals: Decals, { copper, silver }: Skins) {
  const fine = { detail: true };
  const rad = FACES[FACE.radiator];
  const box = (a: number, x: number, y: number, w: number, h: number, d: number) => onHull(a, APOTHEM + d / 2 + 0.01, y).multiply(new THREE.Matrix4().makeTranslation(x, 0, 0)).multiply(new THREE.Matrix4().makeScale(w, h, d));

  hw.skinned(boxUv(wrappedBox(0.42, 0.52, 0.2, 0.05), 0.7), copper, onHull(rad, APOTHEM + 0.11, 1.62).multiply(new THREE.Matrix4().makeTranslation(0.12, 0, 0)));
  hw.skinned(boxUv(wrappedBox(0.26, 0.24, 0.18, 0.05), 0.7), copper, onHull(rad, APOTHEM + 0.1, 2.12).multiply(new THREE.Matrix4().makeTranslation(-0.2, 0, 0)));
  hw.box(0.7, 1.1, 0.03, 'white', onHull(rad, APOTHEM + 0.03, 2.98));
  for (let i = 0; i < 7; i++) hw.box(0.66, 0.008, 0.012, 'grey', onHull(rad, APOTHEM + 0.048, 2.56 + i * 0.14), fine);
  hw.bolts(
    [-0.32, 0.32].flatMap((x) => [2.48, 2.8, 3.16, 3.48].map((y) => shifted(onHull(rad, APOTHEM + 0.045, y), x, 0, 0))),
    0.012,
  );
  decals.flat('noStep', 0.18, shifted(onHull(rad, APOTHEM + 0.046, 3.45), 0.1, 0, 0));
  harness(hw, rad, -0.38, 1.3, 2.4);

  const sci = FACES[FACE.science];
  // Biology experiment: white box with a sealed door and heater wiring.
  hw.box(1, 1, 1, 'white', box(sci, -0.12, 1.85, 0.44, 0.4, 0.22));
  hw.box(1, 1, 1, 'grey', box(sci, -0.12, 1.85, 0.34, 0.3, 0.235), fine);
  hw.box(0.1, 0.025, 0.02, 'silver', shifted(onHull(sci, APOTHEM + 0.26, 1.85), 0.0, 0, 0), fine);
  decals.flat('barcode', 0.12, shifted(onHull(sci, APOTHEM + 0.247, 1.77), -0.18, 0, 0));
  // Thermal camera on its pan head, looking at the ground beyond the feet.
  hw.skinned(boxUv(wrappedBox(0.26, 0.3, 0.2, 0.03), 0.5), silver, onHull(sci, APOTHEM + 0.12, 2.72).multiply(new THREE.Matrix4().makeTranslation(0.16, 0, 0)));
  const eye = shifted(onHull(sci, APOTHEM + 0.24, 2.68, 0.25), 0.16, 0, 0);
  hw.put(turned([[0.075, 0], [0.075, 0.08], [0.06, 0.09], [0.06, 0.02], [0, 0.02]], hw.seg(20)).rotateX(Math.PI / 2), 'black', eye, fine);
  hw.put(new THREE.CircleGeometry(0.058, 18), 'lens', shifted(eye, 0, 0, 0.03), fine);
  harness(hw, sci, 0.36, 1.2, 2.5);
  harness(hw, sci, -0.34, 2.2, 3.7);

  // Magnetometer on a slender boom, clear of the body's own field.
  const shoulder = polar(CORNERS[4], BODY_R + 0.02, 3.2);
  const tip = polar(CORNERS[4], BODY_R + 1.05, 3.42);
  hw.member(shoulder, tip, 0.014, 'carbon', { fitting: 'silver' });
  hw.box(0.1, 0.07, 0.07, 'gold', onHull(CORNERS[4], BODY_R + 1.08, 3.425));
  hw.member(polar(CORNERS[4], BODY_R + 0.02, 2.9), shoulder.clone().lerp(tip, 0.4), 0.009, 'silver', fine);

  // Seismometer on the surface at the foot of the lander, with its flat cable.
  const spot = polar(sci, 1.95, 0);
  hw.put(turned([[0.13, -0.02], [0.13, 0.05], [0.11, 0.11], [0.05, 0.15], [0, 0.15]], hw.seg(20)), 'gold', new THREE.Matrix4().setPosition(spot));
  hw.cable([onFace(sci, 0.05, 1.0, 0.05), polar(sci + 0.03, 1.1, 0.4), polar(sci + 0.05, 1.24, 0.06), polar(sci + 0.05, 1.36, 0.015), polar(sci, 1.52, 0.014), polar(sci - 0.03, 1.68, 0.014), polar(sci, 1.84, 0.02)], 0.01, 'kapton');
}

/** Tilted hexagonal array over the avionics deck, thruster blocks, blankets and antennas. */
function buildTopDeck(hw: Hardware, { cells, silver }: Skins) {
  const fine = { detail: true };
  const corner = TAU / 12;
  hw.put(polygonSlab(BODY_R + 0.02, 6, 0.04, corner), 'white', new THREE.Matrix4().makeTranslation(0, TOP_Y + 0.02, 0));

  const axis = V(Math.cos(SUN), 0, -Math.sin(SUN));
  const tilt = new THREE.Matrix4().makeRotationAxis(axis, ARRAY_TILT).setPosition(0, ARRAY_Y, 0);
  hw.put(polygonSlab(0.95, 6, 0.03, corner), 'darkSteel', tilt);
  hw.skinned(boxUv(polygonSlab(0.92, 6, 0.012, corner), [0.76, 2.36]), cells, shifted(tilt, 0, 0.013, 0));
  for (const a of CORNERS) {
    const head = polar(a, 0.8, -0.03).applyMatrix4(tilt);
    hw.member(polar(a, 0.8, TOP_Y), head, 0.018, 'silver', { sides: 8 });
  }

  // Crumpled blankets and loom loops spilling out between deck and array.
  const rand = mulberry32(77);
  FACES.forEach((a, k) => {
    const w = 0.42 + rand() * 0.24;
    // Room under the array, which dips toward the Sun.
    const room = ARRAY_Y - TOP_Y - 0.07 - Math.sin(ARRAY_TILT) * Math.cos(a - SUN) * BODY_R;
    const h = Math.min(room, 0.13 + rand() * 0.06);
    hw.skinned(boxUv(wrappedBox(w, h, 0.16, 0.035), 0.6), silver, onHull(a + (rand() - 0.5) * 0.3, APOTHEM - 0.06, TOP_Y + 0.02 + h / 2));
    const from = onFace(a, -0.3, TOP_Y - 0.12, 0.02);
    const to = onFace(a, 0.3, TOP_Y - 0.16, 0.02);
    for (let i = 0; i < 3; i++) {
      const sag = from.clone().lerp(to, 0.3 + rand() * 0.4).add(polar(a, 0.06 + rand() * 0.06, (rand() - 0.6) * 0.16));
      hw.cable([from, sag, to], 0.008, (['white', 'silver', 'black'] as const)[(i + k) % 3]);
    }
  });

  // Four attitude thruster blocks on the corners that carry no instruments.
  for (const k of [0, 2, 3, 5]) {
    const block = onHull(CORNERS[k], BODY_R + 0.06, 3.62);
    hw.box(0.13, 0.16, 0.12, 'silver', block);
    for (const s of [-1, 1]) hw.nozzle(along(V(s * 0.05, 0, 0.02).applyMatrix4(block), V(s, 0, 0.6).applyMatrix4(block)), 0.032, 0.08);
    hw.nozzle(along(V(0, -0.07, 0.02).applyMatrix4(block), V(0, -1, 0.2).applyMatrix4(block)), 0.032, 0.08);
  }
  // Helical and patch antennas on outriggers.
  for (const [k, reach] of [
    [1, 0.42],
    [5, 0.34],
  ]) {
    const a = CORNERS[k];
    const root = polar(a, BODY_R, TOP_Y - 0.03);
    const end = polar(a, BODY_R + reach, TOP_Y + 0.1);
    hw.member(root, end, 0.014, 'silver', { fitting: 'steel' });
    hw.put(turned([[0.02, 0], [0.055, 0.02], [0.075, 0.12], [0.06, 0.115], [0, 0.03]], hw.seg(18)), 'silver', along(end, end.clone().add(polar(a, 0.5, 1))), fine);
  }
  hw.put(new THREE.SphereGeometry(0.05, 14, 7, 0, TAU, 0, Math.PI / 2), 'gold', new THREE.Matrix4().setPosition(polar(CORNERS[4], 0.86, TOP_Y + 0.02)), fine);
}

/** PROSPECT: carbon drill box on a swivel, analysis package beside it and an auger that works the soil. */
function buildDrill(hw: Hardware, lander: PartBuilder, decals: Decals, { carbon }: Skins): THREE.Object3D {
  const a = FACES[FACE.drill];
  const fine = { detail: true };
  const [y0, y1] = DRILL_Y;
  const mid = (y0 + y1) / 2;
  const box = onHull(a, DRILL_R, mid);
  hw.skinned(boxUv(dSection(0.257, 0.228, y1 - y0), TILE.carbon), carbon, box);

  // End plates with their bolt circles, side rails and hold-down brackets.
  for (const s of [-1, 1]) {
    const plateFrame = shifted(box, 0, s * ((y1 - y0) / 2), 0);
    hw.put(dSection(0.285, 0.25, 0.022), 'silver', plateFrame);
    hw.box(0.02, y1 - y0 - 0.06, 0.03, 'silver', shifted(box, s * 0.132, 0, -0.06), fine);
    hw.bolts(
      Array.from({ length: 12 }, (_, i) => shifted(box, s * 0.143, (i / 11 - 0.5) * 1.6, -0.06).multiply(new THREE.Matrix4().makeRotationY((s * Math.PI) / 2))),
      0.007,
    );
  }
  for (const dy of [-0.62, -0.1, 0.55]) hw.put(dSection(0.27, 0.24, 0.03), 'steel', shifted(box, 0, dy, 0), fine);

  // Positioner: a turntable on the body and a clevis arm to the box.
  const back = DRILL_R - 0.114;
  for (const y of [1.18, 1.72]) {
    hw.box(0.26, 0.12, 0.05, 'silver', onHull(a, APOTHEM + 0.03, y));
    for (const s of [-1, 1]) hw.box(0.03, 0.09, back - APOTHEM - 0.02, 'silver', shifted(onHull(a, (APOTHEM + back) / 2 + 0.01, y), s * 0.07, 0, 0));
  }
  hw.put(new THREE.CylinderGeometry(0.075, 0.075, 0.72, hw.seg(20)), 'steel', onHull(a, APOTHEM + 0.15, 1.45));
  hw.put(new THREE.CylinderGeometry(0.095, 0.095, 0.07, hw.seg(20)), 'copper', onHull(a, APOTHEM + 0.15, 1.3), fine);
  // Orange loom looping between body and box.
  for (const [dx, reach, finish] of [
    [0, 0.2, 'kapton'],
    [0.03, 0.24, 'kapton'],
    [0.06, 0.17, 'silver'],
  ] as const) {
    hw.cable(
      [
        onFace(a, 0.24 + dx, 2.3, 0.02),
        onFace(a, 0.27 + dx, 2.36 + dx, reach),
        onFace(a, 0.24 + dx * 0.5, 2.05, reach + 0.12),
        onFace(a, 0.16, 1.86, back - APOTHEM + 0.03),
      ],
      0.012,
      finish,
    );
  }
  decals.flat('hazard', 0.2, onHull(a, DRILL_R + 0.116, y0 + 0.12));

  // Analysis package with its copper sample inlet.
  const lab = shifted(onHull(a, APOTHEM + 0.09, 2.62), -0.12, 0, 0);
  hw.box(0.374, 0.277, 0.135, 'grey', lab);
  hw.put(turned([[0.05, 0], [0.05, 0.1], [0.075, 0.13], [0.065, 0.13], [0.04, 0.1]], hw.seg(20)), 'copper', shifted(lab, 0.08, 0.135, 0), fine);
  hw.bolts(
    [-0.15, 0.15].flatMap((x) => [-0.1, 0.1].map((y) => shifted(lab, x, y, 0.068))),
    0.009,
  );

  // Collar around the stem, and the ring of cuttings it lifts out of the hole.
  const stem = polar(a, DRILL_R, 0);
  hw.put(turned([[0.04, -0.06], [0.07, -0.06], [0.07, -0.02], [0.09, -0.02], [0.09, 0]], hw.seg(20)), 'kapton', new THREE.Matrix4().setPosition(stem.x, y0, stem.z), fine);
  cuttings(hw, stem);
  return buildAuger(hw, lander, stem);
}

/** Upright D-shaped column `w` wide and `d` deep, `h` tall, centred on the origin with its round side toward +Z. */
function dSection(w: number, d: number, h: number): THREE.BufferGeometry {
  const r = w / 2;
  const back = -d / 2;
  const s = new THREE.Shape();
  // Drawn in XY with −Y as outward, because the extrusion is stood up afterwards.
  s.moveTo(-r, -back);
  s.lineTo(-r, -(d / 2 - r));
  s.absarc(0, -(d / 2 - r), r, Math.PI, TAU, false);
  s.lineTo(r, -back);
  s.closePath();
  return new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false, curveSegments: 14 }).rotateX(-Math.PI / 2).translate(0, -h / 2, 0);
}

/** Low irregular heap of drilled-out regolith. */
function cuttings(hw: Hardware, at: THREE.Vector3) {
  const rand = mulberry32(91);
  hw.put(turned([[0.2, -0.01], [0.13, 0.022], [0.075, 0.05], [0.045, 0.045], [0.04, -0.01]], hw.seg(22)), 'dust', new THREE.Matrix4().setPosition(at));
  for (let i = 0; i < 26; i++) {
    const q = rand() * TAU;
    const r = 0.08 + rand() * 0.2;
    const size = 0.008 + rand() * 0.018;
    const clod = new THREE.DodecahedronGeometry(size, 0).scale(1, 0.7, 1.2);
    hw.put(clod, 'dust', new THREE.Matrix4().makeRotationY(q * 3).setPosition(at.x + Math.sin(q) * r, Math.max(0.004, 0.05 - r * 0.24), at.z + Math.cos(q) * r), {
      detail: true,
    });
  }
}

/** Auger stem with a spiral flight; the returned object is moved and turned by the animation. */
function buildAuger(hw: Hardware, lander: PartBuilder, at: THREE.Vector3): THREE.Object3D {
  const auger = lander.child('auger');
  // Rest pose: bit just above the soil, tail well inside the box.
  auger.root.position.set(at.x, 0, at.z);
  const parts = hw.on(auger);
  const length = 1.3;
  const tip = 0.2;
  parts.put(new THREE.CylinderGeometry(0.02, 0.02, length, parts.seg(14)).translate(0, tip + length / 2, 0), 'steel');
  parts.put(turned([[0, tip - 0.07], [0.036, tip - 0.02], [0.036, tip + 0.03], [0.02, tip + 0.05]], parts.seg(14)), 'silver');
  const turns = 22;
  const spiral = Array.from({ length: turns * 8 + 1 }, (_, i) => {
    const q = (i / 8) * TAU;
    return V(Math.sin(q) * 0.03, tip + 0.04 + (i / (turns * 8)) * (length - 0.1), Math.cos(q) * 0.03);
  });
  parts.put(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(spiral), turns * 10, 0.007, 4), 'silver');
  return auger.root;
}
