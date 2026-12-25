import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { matrixAt, PartBuilder } from '../build';
import { Beacon, box, cyl, mat, strut } from '../materials';
import { fbm, hash3, makeNoise, mulberry32, smoothstep } from '../noise';
import { astronaut, suitMaterials } from './astronaut';
import { lightPool, proxyBox, proxyCyl, TAU, V } from './common';
import {
  blanketMaps,
  cabinGlowMap,
  finishUV,
  groundMarkMaps,
  hardwareMaps,
  heapedRegolithMaps,
  hullPanelMaps,
  PANELS,
  signUV,
  solarBlanketMap,
  type Finish,
  type PanelName,
  type Sign,
} from './tex-habitat';
import type { BuiltModel, ModelContext } from './types';
import { Walker, type Waypoint } from './walker';

/*
 * Multi-Purpose Habitat after the Thales Alenia Space concept for ASI: a 3 m x 6.5 m pressurised
 * module on eight airless wheels, with saddlebag equipment boxes, gull-wing radiators, two roll-out
 * solar blankets, and a hatch in the front bulkhead with a drop-down porch.
 *
 * Module frame: +X is the hatch end, +Z the sunlit flank, y = 0 the graded ground. The whole site is
 * turned so the Sun always stands at SUN_ANGLE in this frame, lighting both the front and that flank.
 */

/** Hull radius, height of its axis, and where the straight barrel starts and ends along X. */
const R = 1.5;
const HY = 2.35;
const BARREL = [-2.75, 2.45] as const;
/** Front face of the bulkhead that carries the hatch. */
const FRONT_X = 2.9;
const PORCH_Y = 1.36;
const PORCH_END = 4.4;
const WHEEL_R = 0.6;
const WHEEL_X = [-2.05, -0.78, 0.49, 1.76];
const WHEEL_Z = 1.5;
/** Horizontal angle of the Sun from +X towards +Z in the module frame. */
const SUN_ANGLE = THREE.MathUtils.degToRad(50);
/** Radius of the sandbag wall, and the arc (angles from +X towards +Z) that it covers. */
const WALL_R = 7.6;
const WALL_ARC = [THREE.MathUtils.degToRad(188), THREE.MathUtils.degToRad(306)] as const;

// ---------------------------------------------------------------------------
// Site frame

/** Turns the asset's context about the vertical so the Sun stands at SUN_ANGLE. */
function moduleFrame(ctx: ModelContext): { frame: ModelContext; yaw: number } {
  const yaw = SUN_ANGLE - Math.atan2(ctx.sunLocal.z, ctx.sunLocal.x);
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return {
    yaw,
    frame: {
      ...ctx,
      groundLocal: (x, z) => ctx.groundLocal(x * c + z * s, z * c - x * s),
      worldToLocal: (wx, wz) => {
        const p = ctx.worldToLocal(wx, wz);
        return { x: p.x * c - p.z * s, z: p.x * s + p.z * c };
      },
      sunLocal: ctx.sunLocal.clone().applyAxisAngle(V(0, 1, 0), -yaw),
    },
  };
}

// ---------------------------------------------------------------------------
// Materials and UV helpers

function createKit() {
  const panels = hullPanelMaps();
  const cloth = blanketMaps();
  const hardware = hardwareMaps();
  const heap = heapedRegolithMaps();
  const marks = groundMarkMaps();
  return {
    panel: new THREE.MeshStandardMaterial({
      map: panels.map,
      normalMap: panels.normalMap,
      roughnessMap: panels.ormMap,
      metalnessMap: panels.ormMap,
      roughness: 1,
      metalness: 1,
    }),
    blanket: new THREE.MeshStandardMaterial({ map: cloth.map, normalMap: cloth.normalMap, roughness: 0.78, metalness: 0 }),
    foil: mat.foil({ color: 0xa8825a, roughness: 0.48 }),
    hardware: new THREE.MeshStandardMaterial({
      map: hardware.map,
      roughnessMap: hardware.ormMap,
      metalnessMap: hardware.ormMap,
      roughness: 1,
      metalness: 1,
    }),
    solar: new THREE.MeshStandardMaterial({ map: solarBlanketMap(), roughness: 0.66, metalness: 0 }),
    glow: new THREE.MeshStandardMaterial({
      color: 0x0a0806,
      emissive: 0xffffff,
      emissiveMap: cabinGlowMap(),
      emissiveIntensity: 1.4,
      roughness: 0.06,
      envMapIntensity: 0.3,
    }),
    bag: new THREE.MeshStandardMaterial({
      map: cloth.map,
      normalMap: cloth.normalMap,
      normalScale: new THREE.Vector2(1.3, 1.3),
      color: 0x908e8a,
      roughness: 0.96,
    }),
    heap: mat.regolith({
      // Brings the texture's mid grey down to the albedo of the ground.
      color: 0xb8b8b8,
      map: heap.map,
      normalMap: heap.normalMap,
      normalScale: new THREE.Vector2(0.55, 0.55),
      vertexColors: true,
      transparent: true,
    }),
    marks: new THREE.MeshStandardMaterial({
      map: marks.map,
      normalMap: marks.normalMap,
      normalScale: new THREE.Vector2(0.45, 0.45),
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      roughness: 1,
      envMapIntensity: 0,
    }),
    suit: suitMaterials(),
  };
}
type Kit = ReturnType<typeof createKit>;

/** Everything a sub-assembly needs to add its parts. */
interface Site {
  b: PartBuilder;
  kit: Kit;
  ctx: ModelContext;
  low: boolean;
}

function mapUV(geo: THREE.BufferGeometry, fn: (u: number, v: number) => [number, number]) {
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, ...fn(uv.getX(i), uv.getY(i)));
  return geo;
}

/** Gives a hardware part one flat finish from the atlas. */
function finish(mesh: THREE.Mesh, name: Finish): THREE.Mesh {
  const at = finishUV(name);
  mapUV(mesh.geometry, () => at);
  return mesh;
}

/** Fits a part's 0..1 UVs into one quadrant of the hull-panel atlas. */
function panelled(geo: THREE.BufferGeometry, name: PanelName) {
  const [u0, v0] = PANELS[name];
  return mapUV(geo, (u, v) => [u0 + (0.01 + u * 0.98) * 0.5, v0 + (0.01 + v * 0.98) * 0.5]);
}

/** Projects UVs along each vertex's dominant axis, `tile` metres per repeat, so textures keep their scale. */
function metricUV(geo: THREE.BufferGeometry, tile: number) {
  const pos = geo.getAttribute('position');
  const nor = geo.getAttribute('normal');
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const [x, y, z] = [pos.getX(i), pos.getY(i), pos.getZ(i)];
    const [nx, ny, nz] = [Math.abs(nor.getX(i)), Math.abs(nor.getY(i)), Math.abs(nor.getZ(i))];
    if (nx >= ny && nx >= nz) uv.setXY(i, z / tile, y / tile);
    else if (ny >= nz) uv.setXY(i, x / tile, z / tile);
    else uv.setXY(i, x / tile, y / tile);
  }
  return geo;
}

/** Flat decal from the hardware atlas, facing +Z. */
function sign(kit: Kit, name: Sign, w: number, h: number) {
  const [u0, v0, u1, v1] = signUV(name);
  const geo = mapUV(new THREE.PlaneGeometry(w, h), (u, v) => [u0 + (u1 - u0) * u, v0 + (v1 - v0) * v]);
  return new THREE.Mesh(geo, kit.hardware);
}

function place<T extends THREE.Object3D>(o: T, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): T {
  o.position.set(x, y, z);
  o.rotation.set(rx, ry, rz);
  return o;
}

// ---------------------------------------------------------------------------
// Shape helpers

/** Point on a circle of radius `r` around the hull axis; angle 0 is the +Z flank, PI/2 the top. */
const around = (x: number, r: number, a: number) => V(x, HY + Math.sin(a) * r, Math.cos(a) * r);

/** Frustum between (x0, r0) and (x1, r1) around the hull axis. */
function frustum(kit: Kit, x0: number, r0: number, x1: number, r1: number, name: Finish, seg: number, y = HY) {
  const m = finish(cyl(r0, r1, x1 - x0, kit.hardware, seg, true), name);
  return place(m, (x0 + x1) / 2, y, 0, 0, 0, Math.PI / 2);
}

/** Turns a surface to face the other way, for the inside of a collar. */
function insideOut(geo: THREE.BufferGeometry) {
  if (!geo.index) geo.setIndex(Array.from({ length: geo.getAttribute('position').count }, (_, i) => i));
  const index = geo.index as THREE.BufferAttribute;
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i);
    index.setX(i, index.getX(i + 1));
    index.setX(i + 1, a);
  }
  const normal = geo.getAttribute('normal');
  for (let i = 0; i < normal.count; i++) normal.setXYZ(i, -normal.getX(i), -normal.getY(i), -normal.getZ(i));
}

/** Box fitting with a flat finish. */
function block(kit: Kit, name: Finish, w: number, h: number, d: number, x: number, y: number, z: number) {
  return place(finish(box(w, h, d, kit.hardware), name), x, y, z);
}

/** Straight round bar. */
function bar(kit: Kit, name: Finish, a: THREE.Vector3, c: THREE.Vector3, r: number, sides = 6) {
  return finish(strut(a, c, r, kit.hardware, sides), name);
}

/** Bent tube or cable through the given points. */
function tube(kit: Kit, name: Finish, pts: THREE.Vector3[], r: number, segs = pts.length * 4, sides = 6) {
  const geo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'centripetal'), segs, r, sides);
  return finish(new THREE.Mesh(geo, kit.hardware), name);
}

/** Cable laid through the given points that never dips below `radius` above the ground. */
function groundCable(s: Site, name: Finish, pts: THREE.Vector3[], r: number, segs: number, sides = 5) {
  const laid = new THREE.CatmullRomCurve3(pts, false, 'centripetal').getPoints(segs);
  for (const p of laid) p.y = Math.max(p.y, s.ctx.groundLocal(p.x, p.z) + r * 0.8);
  return tube(s.kit, name, laid, r, segs, sides);
}

/** Equipment box with softened edges. */
function pod(material: THREE.Material, w: number, h: number, d: number, radius: number, low: boolean) {
  return new THREE.Mesh(new RoundedBoxGeometry(w, h, d, low ? 1 : 2, radius), material);
}

/** EVA handrail: a tube on short stand-offs that point along `out`. */
function rail(s: Site, pts: THREE.Vector3[], out: THREE.Vector3) {
  const lift = out.clone().multiplyScalar(0.075);
  const raised = pts.map((p) => p.clone().add(lift));
  s.b.add(tube(s.kit, 'yellow', raised, 0.017, pts.length * 3, 5), { detail: true });
  for (const [i, p] of [pts[0], pts[pts.length - 1]].entries()) {
    s.b.add(bar(s.kit, 'alu', p, i ? raised[raised.length - 1] : raised[0], 0.014, 5), { detail: true });
  }
}

/** Rounded-rectangle outline centred on the origin. */
function roundedRect(w: number, h: number, r: number): THREE.Shape {
  const s = new THREE.Shape();
  const [x, y] = [w / 2, h / 2];
  s.moveTo(-x + r, -y);
  s.lineTo(x - r, -y);
  s.absarc(x - r, -y + r, r, -Math.PI / 2, 0, false);
  s.lineTo(x, y - r);
  s.absarc(x - r, y - r, r, 0, Math.PI / 2, false);
  s.lineTo(-x + r, y);
  s.absarc(-x + r, y - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(-x, -y + r);
  s.absarc(-x + r, -y + r, r, Math.PI, Math.PI * 1.5, false);
  return s;
}

/** Curved, slightly conical hull panel with turned-in edges, mapped onto one panel texture. */
function hullPanel(o: { x0: number; x1: number; r0: number; r1: number; a0: number; a1: number; segs: number; panel: PanelName }) {
  const pos: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  const point = (i: number, end: 0 | 1, inset = 0) =>
    around(end ? o.x1 : o.x0, (end ? o.r1 : o.r0) - inset, o.a0 + ((o.a1 - o.a0) * i) / o.segs);
  // On the far flank the angle runs downwards; keep the texture upright.
  const flip = Math.cos((o.a0 + o.a1) / 2) < -0.01;
  const vert = (p: THREE.Vector3, u: number, v: number) => {
    pos.push(p.x, p.y, p.z);
    uv.push(u, flip ? 1 - v : v);
    return pos.length / 3 - 1;
  };
  const quad = (a: number, b: number, c: number, d: number) => index.push(a, b, c, a, c, d);
  for (let i = 0; i <= o.segs; i++) {
    vert(point(i, 0), 0, i / o.segs);
    vert(point(i, 1), 1, i / o.segs);
    if (i > 0) quad(i * 2 - 2, i * 2 - 1, i * 2 + 1, i * 2);
  }
  const lip = 0.035;
  for (let i = 0; i < o.segs; i++) {
    const v = (i + 0.5) / o.segs;
    quad(vert(point(i, 1), 0.99, v), vert(point(i, 1, lip), 0.99, v), vert(point(i + 1, 1, lip), 0.99, v), vert(point(i + 1, 1), 0.99, v));
    quad(vert(point(i, 0, lip), 0.01, v), vert(point(i, 0), 0.01, v), vert(point(i + 1, 0), 0.01, v), vert(point(i + 1, 0, lip), 0.01, v));
  }
  for (const [i, v] of [
    [0, 0.01],
    [o.segs, 0.99],
  ]) {
    const [a, b, c, d] = [point(i, 0, lip), point(i, 1, lip), point(i, 1), point(i, 0)];
    if (i === 0) quad(vert(a, 0.5, v), vert(b, 0.5, v), vert(c, 0.5, v), vert(d, 0.5, v));
    else quad(vert(d, 0.5, v), vert(c, 0.5, v), vert(b, 0.5, v), vert(a, 0.5, v));
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return panelled(geo, o.panel);
}

// ---------------------------------------------------------------------------
// Pressure module

/** Foil-wrapped pressure shell under separate micrometeoroid panels, with a blanketed belly. */
function hull(s: Site) {
  const { b, kit, low } = s;
  const [xa, xb] = BARREL;
  const shell = cyl(R - 0.045, R - 0.045, xb - xa, kit.foil, low ? 24 : 40, true);
  mapUV(shell.geometry, (u, v) => [u * 14, v * 8]);
  b.add(place(shell, (xa + xb) / 2, HY, 0, 0, 0, Math.PI / 2));

  const bays = 5;
  const step = (xb - xa) / bays;
  const sector = Math.PI / 4;
  const gap = 0.012;
  for (let i = 0; i < bays; i++) {
    for (let k = 0; k < 8; k++) {
      if (k === 6) continue; // The keel sector carries a blanket instead.
      const mid = k * sector;
      const lower = k === 5 || k === 7;
      const crown = k === 2;
      const access = !lower && hash3(i, k, 12) > 0.68;
      const geo = hullPanel({
        x0: xa + i * step + gap,
        x1: xa + (i + 1) * step - gap,
        r0: R,
        r1: R,
        a0: mid - sector / 2 + gap / R,
        a1: mid + sector / 2 - gap / R,
        segs: low ? 3 : 5,
        panel: lower ? 'dusty' : access ? 'access' : 'plain',
      });
      if (crown) metricUV(geo, 0.8);
      b.add(new THREE.Mesh(geo, crown ? kit.blanket : kit.panel));
    }
  }
  const belly = new THREE.Mesh(
    new THREE.CylinderGeometry(R + 0.01, R + 0.01, xb - xa - 0.04, low ? 5 : 9, 1, true, Math.PI * 1.5 - 0.4, 0.8),
    kit.blanket,
  );
  mapUV(belly.geometry, (u, v) => [u * 1.2, v * 5]);
  b.add(place(belly, (xa + xb) / 2, HY, 0, 0, 0, Math.PI / 2));

  for (const x of [xa - 0.03, xb + 0.03]) {
    const ring = finish(new THREE.Mesh(new THREE.TorusGeometry(R, 0.035, 6, low ? 28 : 48), kit.hardware), 'alu');
    b.add(place(ring, x, HY, 0, 0, Math.PI / 2, 0));
  }
}

/** Rounded porthole set deep inside a flanged bezel, its glass lit from the cabin; `mirror` flips the view inside. */
function porthole(s: Site, x: number, angle: number, mirror = false) {
  const { b, kit, low } = s;
  const seg = low ? 14 : 24;
  const g = new THREE.Group();
  const bezel = new THREE.Mesh(
    new THREE.LatheGeometry(
      [
        [0.2, -0.02],
        [0.205, 0.09],
        [0.22, 0.115],
        [0.262, 0.115],
        [0.28, 0.095],
        [0.29, 0.012],
        [0.35, 0.012],
        [0.352, -0.03],
      ].map(([r, y]) => new THREE.Vector2(r, y)).reverse(),
      seg,
    ),
    kit.hardware,
  );
  g.add(finish(bezel, 'alu'));
  const glass = new THREE.Mesh(new THREE.CircleGeometry(0.205, seg), kit.glow);
  mapUV(glass.geometry, (u, v) => [(mirror ? 1 - u : u) * 0.5, v]);
  // The circle faces +Z; the porthole group's outward axis is +Y.
  const pane = new THREE.Group();
  pane.add(place(glass, 0, 0.012, 0, -Math.PI / 2, 0, 0));
  // Open debris cover, hinged at the top.
  const cover = finish(cyl(0.27, 0.27, 0.03, kit.hardware, seg), 'white');
  g.add(place(cover, 0, 0.28, -0.42, -1.25, 0, 0));
  // Hinge block between the hull and the cover's inner edge.
  g.add(block(kit, 'steel', 0.16, 0.18, 0.05, 0, -0.04, -0.505));
  const mounted = (part: THREE.Group) => {
    // On the far flank "up" runs the other way round the hull.
    if (Math.cos(angle) < 0) part.rotation.y = Math.PI;
    const mount = new THREE.Group();
    mount.add(part);
    mount.rotation.x = Math.PI / 2 - angle;
    mount.position.copy(around(x, R + 0.005, angle));
    return mount;
  };
  b.add(mounted(g));
  b.add(mounted(pane), { cast: false });
}

/** Flat front bulkhead: chamfered ring collar, gore panels, bolt circle, hatch and hand holds. */
function frontEnd(s: Site) {
  const { b, kit, low } = s;
  const seg = low ? 28 : 56;
  const x0 = BARREL[1];
  const profile: [number, number, Finish][] = [
    [x0 + 0.03, R, 'white'],
    [x0 + 0.1, R + 0.1, 'white'],
    [x0 + 0.42, R + 0.1, 'white'],
    [x0 + 0.5, R + 0.03, 'alu'],
    [x0 + 0.5, R - 0.1, 'white'],
    [FRONT_X - 0.02, R - 0.12, 'white'],
  ];
  for (let i = 0; i < profile.length - 1; i++) {
    const [xa, ra, name] = profile[i];
    const [xb, rb] = profile[i + 1];
    if (Math.abs(xa - xb) < 1e-6) {
      const face = finish(new THREE.Mesh(new THREE.RingGeometry(rb, ra, seg), kit.hardware), name);
      b.add(place(face, xa, HY, 0, 0, Math.PI / 2, 0));
    } else if (xb < xa) {
      const wall = frustum(kit, xb, rb, xa, ra, name, seg);
      insideOut(wall.geometry);
      b.add(wall);
    } else b.add(frustum(kit, xa, ra, xb, rb, name, seg));
  }

  const n = low ? 20 : 40;
  for (let i = 0; i < n; i++) {
    const a = ((i + 0.5) / n) * TAU;
    const p = around(x0 + 0.5, R - 0.035, a);
    b.add(place(finish(cyl(0.02, 0.022, 0.026, kit.hardware, 6), 'steel'), p.x + 0.008, p.y, p.z, 0, 0, Math.PI / 2), { detail: true });
  }

  // Gore panels, polar-mapped so the fastener rows follow the rim.
  const gores = 10;
  for (let i = 0; i < gores; i++) {
    const span = TAU / gores;
    const a0 = i * span + 0.008;
    const geo = new THREE.RingGeometry(0.42, R - 0.13, low ? 4 : 7, 1, a0, span - 0.016);
    const pos = geo.getAttribute('position');
    const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
    for (let k = 0; k < pos.count; k++) {
      let a = Math.atan2(pos.getY(k), pos.getX(k)) - a0;
      if (a < -0.1) a += TAU;
      uv.setXY(k, a / (span - 0.016), (Math.hypot(pos.getX(k), pos.getY(k)) - 0.42) / (R - 0.55));
    }
    b.add(place(new THREE.Mesh(panelled(geo, 'plain'), kit.panel), FRONT_X, HY, 0, 0, Math.PI / 2, 0));
  }
  const backing = finish(new THREE.Mesh(new THREE.CircleGeometry(R - 0.1, seg), kit.hardware), 'gunmetal');
  b.add(place(backing, FRONT_X - 0.02, HY, 0, 0, Math.PI / 2, 0));

  hatch(s);
  for (const z of [-1, 1]) {
    rail(s, [V(FRONT_X, HY - 0.72, z * 0.72), V(FRONT_X, HY - 0.1, z * 0.8), V(FRONT_X, HY + 0.5, z * 0.72)], V(1, 0, 0));
    // Work lamps above the porch.
    b.add(block(kit, 'gunmetal', 0.2, 0.1, 0.2, FRONT_X + 0.08, HY + 1.06, z * 0.5), { detail: true });
    const lens = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.065), kit.glow);
    mapUV(lens.geometry, () => [0.75, 0.5]);
    b.add(place(lens, FRONT_X + 0.182, HY + 1.055, z * 0.5, 0, Math.PI / 2, 0), { cast: false });
  }
  const label = sign(kit, 'rescue', 0.3, 0.15);
  b.add(place(label, FRONT_X + 0.012, HY - 0.05, 1.02, 0, Math.PI / 2, 0), { detail: true });
  const caution = sign(kit, 'hazard', 0.95, 0.09);
  b.add(place(caution, FRONT_X + 0.03, PORCH_Y + 0.02, 0, 0, Math.PI / 2, 0), { detail: true });
}

/** Tall EVA hatch: raised coaming, ribbed door on hinge arms, viewport and hand wheel. */
function hatch(s: Site) {
  const { b, kit, low } = s;
  const y = HY - 0.12;
  const curve = low ? 3 : 6;
  const outline = roundedRect(1.12, 1.72, 0.36);
  outline.holes.push(roundedRect(0.98, 1.58, 0.29));
  const coaming = new THREE.ExtrudeGeometry(outline, { depth: 0.1, bevelEnabled: true, bevelSize: 0.015, bevelThickness: 0.015, bevelSegments: 1, curveSegments: curve });
  b.add(place(finish(new THREE.Mesh(coaming, kit.hardware), 'alu'), FRONT_X - 0.01, y, 0, 0, Math.PI / 2, 0));
  const seal = finish(new THREE.Mesh(new THREE.ShapeGeometry(roundedRect(1.0, 1.6, 0.29), curve), kit.hardware), 'rubber');
  b.add(place(seal, FRONT_X + 0.03, y, 0, 0, Math.PI / 2, 0));
  const door = new THREE.ExtrudeGeometry(roundedRect(0.92, 1.52, 0.27), { depth: 0.05, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 1, curveSegments: curve });
  b.add(place(finish(new THREE.Mesh(door, kit.hardware), 'white'), FRONT_X + 0.035, y, 0, 0, Math.PI / 2, 0));

  const face = FRONT_X + 0.097;
  // Stiffening frame on the door skin.
  const rib = roundedRect(0.74, 1.3, 0.2);
  rib.holes.push(roundedRect(0.68, 1.24, 0.17));
  const ribGeo = new THREE.ExtrudeGeometry(rib, { depth: 0.022, bevelEnabled: false, curveSegments: curve });
  b.add(place(finish(new THREE.Mesh(ribGeo, kit.hardware), 'cream'), face, y, 0, 0, Math.PI / 2, 0), { detail: true });

  const rim = finish(new THREE.Mesh(new THREE.TorusGeometry(0.135, 0.028, 6, low ? 14 : 22), kit.hardware), 'alu');
  b.add(place(rim, face + 0.01, y + 0.36, 0, 0, Math.PI / 2, 0));
  const pane = new THREE.Mesh(new THREE.CircleGeometry(0.125, 18), kit.glow);
  mapUV(pane.geometry, (u, v) => [u * 0.5, v]);
  b.add(place(pane, face + 0.004, y + 0.36, 0, 0, Math.PI / 2, 0), { cast: false });

  const wheel = finish(new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.013, 5, 18), kit.hardware), 'yellow');
  b.add(place(wheel, face + 0.075, y - 0.14, 0, 0, Math.PI / 2, 0), { detail: true });
  b.add(bar(kit, 'steel', V(face, y - 0.14, 0), V(face + 0.08, y - 0.14, 0), 0.026, 8), { detail: true });
  for (const a of [0.5, 2.6, 4.7]) {
    b.add(bar(kit, 'steel', V(face + 0.075, y - 0.14, 0), V(face + 0.075, y - 0.14 + Math.sin(a) * 0.12, Math.cos(a) * 0.12), 0.009, 4), { detail: true });
  }
  for (const dy of [-0.48, 0.48]) {
    b.add(block(kit, 'steel', 0.05, 0.08, 0.42, face + 0.02, y + dy, -0.42), { detail: true });
    b.add(place(finish(cyl(0.045, 0.045, 0.16, kit.hardware, 10), 'gunmetal'), face, y + dy, -0.62), { detail: true });
  }
}

/** Conical aft closure ending in a docking port with guide petals for a pressurised rover. */
function rearEnd(s: Site) {
  const { b, kit, low } = s;
  const seg = low ? 20 : 36;
  const x1 = BARREL[0] - 0.05;
  const x0 = x1 - 0.42;
  for (let k = 0; k < 8; k++) {
    const mid = (k * Math.PI) / 4;
    const geo = hullPanel({ x0, x1, r0: 0.86, r1: R - 0.02, a0: mid - 0.385, a1: mid + 0.385, segs: low ? 3 : 4, panel: k === 5 || k === 6 || k === 7 ? 'dusty' : 'plain' });
    b.add(new THREE.Mesh(geo, kit.panel));
  }
  const lining = new THREE.Mesh(new THREE.CylinderGeometry(R - 0.07, 0.82, 0.42, seg, 1, true), kit.foil);
  mapUV(lining.geometry, (u, v) => [u * 12, v]);
  b.add(place(lining, (x0 + x1) / 2, HY, 0, 0, 0, -Math.PI / 2));

  b.add(frustum(kit, x0 - 0.3, 0.74, x0 + 0.02, 0.8, 'white', seg));
  for (const [x, r, t] of [
    [x0 - 0.02, 0.84, 0.045],
    [x0 - 0.3, 0.76, 0.05],
  ]) {
    const ring = finish(new THREE.Mesh(new THREE.TorusGeometry(r, t, 6, seg), kit.hardware), 'alu');
    b.add(place(ring, x, HY, 0, 0, Math.PI / 2, 0));
  }
  const cap = finish(new THREE.Mesh(new THREE.CircleGeometry(0.74, seg), kit.hardware), 'steel');
  b.add(place(cap, x0 - 0.24, HY, 0, 0, -Math.PI / 2, 0));
  const lid = finish(cyl(0.44, 0.5, 0.07, kit.hardware, seg), 'white');
  b.add(place(lid, x0 - 0.27, HY, 0, 0, 0, Math.PI / 2));
  const view = new THREE.Mesh(new THREE.CircleGeometry(0.11, 16), kit.glow);
  mapUV(view.geometry, (u, v) => [u * 0.5, v]);
  b.add(place(view, x0 - 0.312, HY + 0.08, 0, 0, -Math.PI / 2, 0), { cast: false });
  for (let i = 0; i < 3; i++) {
    const a = Math.PI / 2 + (i / 3) * TAU;
    const petal = block(kit, 'steel', 0.24, 0.035, 0.3, 0, 0, 0);
    const p = around(x0 - 0.38, 0.62, a);
    petal.position.copy(p);
    petal.rotation.set(Math.PI / 2 - a, 0, 0.32, 'XYZ');
    b.add(petal, { detail: true });
  }
}

// ---------------------------------------------------------------------------
// Equipment on the hull

/** Saddlebag boxes, tanks, windows and service gear hung on both flanks. */
function flanks(s: Site) {
  const { b, kit, low } = s;
  const addPod = (w: number, h: number, d: number, x: number, y: number, z: number, tilt = 0, face: PanelName = 'plain') => {
    const m = pod(kit.panel, w, h, d, 0.07, low);
    panelled(m.geometry, face);
    b.add(place(m, x, y, z, tilt, 0, 0));
    // Foil-wrapped root joining the box to the hull.
    const root = box(w * 0.84, h * 0.8, d + 0.3, kit.foil);
    metricUV(root.geometry, 0.6);
    const inward = V(0, Math.sin(tilt), -Math.cos(tilt)).multiplyScalar(Math.sign(z) * 0.2);
    b.add(place(root, x + inward.x, y + inward.y, z + inward.z, tilt, 0, 0));
  };

  for (const [x, a] of [
    [-0.15, 0.16],
    [0.89, 0.16],
    [0.37, Math.PI - 0.16],
  ])
    porthole(s, x, a, x > 0.5);

  // Sunlit flank: two big aft lockers, sloped avionics boxes and an open service locker forward.
  addPod(0.98, 1.02, 0.5, -2.18, 2.42, 1.7);
  addPod(0.86, 0.86, 0.46, -1.18, 2.36, 1.68);
  for (const x of [-0.42, 0.42]) addPod(0.78, 0.46, 0.34, x, 1.66, 1.5, 0.42, x < 0 ? 'access' : 'plain');
  serviceLocker(s, 1.92, 1.74, 1.62);

  // Shaded flank: propellant-style tanks in blankets, an avionics box and the umbilical plate.
  for (const [y, z] of [
    [2.72, -1.86],
    [1.98, -1.72],
  ]) {
    const tank = new THREE.Mesh(new THREE.CapsuleGeometry(0.33, 1.25, low ? 3 : 6, low ? 12 : 20), kit.blanket);
    mapUV(tank.geometry, (u, v) => [u * 2, v * 2]);
    b.add(place(tank, -1.62, y, z, 0, 0, Math.PI / 2));
    for (const dx of [-0.5, 0.5]) {
      const strap = finish(new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.018, 4, low ? 14 : 24), kit.hardware), 'alu');
      b.add(place(strap, -1.62 + dx, y, z, 0, Math.PI / 2, 0));
      b.add(bar(kit, 'alu', V(-1.62 + dx, y, z + 0.3), V(-1.62 + dx, y * 0.8 + HY * 0.2, -1.2), 0.035));
    }
  }
  addPod(1.0, 0.72, 0.4, 1.72, 2.55, -1.66, 0, 'access');
  const plate = sign(kit, 'connectors', 0.6, 0.4);
  b.add(place(plate, 1.72, 1.78, -1.565, 0, Math.PI, 0));
  b.add(block(kit, 'alu', 0.68, 0.48, 0.3, 1.72, 1.78, -1.41));

  const name = sign(kit, 'name', 0.62, 0.27);
  b.add(place(name, -1.18, 2.5, 1.918), { detail: true });
  const flag = sign(kit, 'flag', 0.42, 0.28);
  b.add(place(flag, -2.3, 2.62, 1.958), { detail: true });

  // Hand rails run the length of both flanks and up the shoulder beside the windows.
  for (const side of [0, 1]) {
    const a = side ? Math.PI - 0.62 : 0.62;
    const out = V(0, Math.sin(a), Math.cos(a));
    for (const [x0, x1] of [
      [-2.5, -1.0],
      [-0.55, 0.95],
      [1.2, 2.25],
    ])
      rail(s, [around(x0, R, a), around((x0 + x1) / 2, R, a), around(x1, R, a)], out);
  }

  // Wire harness along the sunlit flank, clamped to the hull.
  const run = [around(-0.72, R + 0.02, -0.12), around(-0.1, R + 0.03, -0.2), around(0.6, R + 0.03, -0.17), around(1.5, R + 0.02, -0.12)];
  b.add(tube(kit, 'cream', run, 0.022, 14), { detail: true });
  b.add(tube(kit, 'orange', run.map((p) => p.clone().add(V(0, -0.055, 0.008))), 0.014, 14), { detail: true });
}

/** Avionics locker with its door swung open, where one of the crew is working. */
function serviceLocker(s: Site, x: number, y: number, z: number) {
  const { b, kit } = s;
  const [w, h, d] = [0.84, 0.86, 0.46];
  const wall = 0.035;
  for (const sx of [-1, 1]) b.add(block(kit, 'white', wall, h, d, x + (sx * (w - wall)) / 2, y, z));
  for (const sy of [-1, 1]) b.add(block(kit, 'white', w, wall, d, x, y + (sy * (h - wall)) / 2, z));
  b.add(block(kit, 'gunmetal', w - 0.04, h - 0.04, 0.05, x, y, z - 0.12));
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 2; c++) {
      const unit = block(kit, (r + c) % 2 ? 'gunmetal' : 'cream', 0.34, 0.2, 0.16, x - 0.19 + c * 0.38, y + 0.26 - r * 0.25, z - 0.02);
      b.add(unit, { detail: true });
      b.add(block(kit, 'screen', 0.12, 0.05, 0.01, x - 0.24 + c * 0.38, y + 0.29 - r * 0.25, z + 0.065), { detail: true });
    }
  }
  b.add(tube(kit, 'blue', [V(x - 0.1, y + 0.1, z + 0.06), V(x, y - 0.12, z + 0.17), V(x + 0.12, y - 0.24, z + 0.07)], 0.012, 10), { detail: true });
  const door = new THREE.Mesh(panelled(new THREE.BoxGeometry(w, h, 0.03), 'access'), kit.panel);
  const hinge = new THREE.Group();
  hinge.add(place(door, w / 2, 0, 0.015));
  b.add(place(hinge, x + w / 2, y, z + d / 2, 0, -0.55, 0));
}

/** White radiator wings, two panels a side, propped above the shoulders on struts. */
function radiators(s: Site) {
  const { b, kit } = s;
  const span = 1.85;
  const tilt = THREE.MathUtils.degToRad(19);
  for (const side of [1, -1]) {
    const root = around(0, R, Math.PI / 2 - side * 0.68);
    const dir = V(0, Math.sin(tilt), side * Math.cos(tilt));
    for (const x of [-1.05, 0.45]) {
      const wing = new THREE.Group();
      const geo = panelled(new THREE.BoxGeometry(1.42, span, 0.028), 'radiator');
      wing.add(new THREE.Mesh(geo, kit.panel));
      for (const dx of [-0.72, 0.72]) wing.add(block(kit, 'alu', 0.03, span, 0.05, dx, 0, 0));
      wing.add(block(kit, 'alu', 1.47, 0.03, 0.05, 0, span / 2, 0));
      wing.add(finish(place(cyl(0.035, 0.035, 1.5, kit.hardware, 8), 0, -span / 2 - 0.02, 0, 0, 0, Math.PI / 2), 'steel'));
      // Local +Y runs out along the wing, local X stays along the hull.
      const y = dir.clone();
      const z = V(1, 0, 0).cross(y);
      wing.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(V(1, 0, 0), y, z));
      wing.position.copy(root).addScaledVector(dir, span / 2 + 0.08).add(V(x, 0.05, 0));
      b.add(wing);
      for (const dx of [-0.5, 0.5]) {
        const foot = around(x + dx, R - 0.02, Math.PI / 2 - side * 0.86);
        const knee = root.clone().addScaledVector(dir, 1.02).add(V(x + dx, 0.03, 0));
        b.add(bar(kit, 'alu', foot, knee, 0.02, 6));
      }
    }
  }
}

/** One roll-out blanket on its gimbal: canister, side booms, tip bar and a gently rippled membrane. */
function solarWing(s: Site, x: number, z: number, height: number) {
  const { b, kit, low } = s;
  const w = 1.2;
  const base = HY + Math.sqrt(R * R - z * z);
  const y0 = 4.42;
  const g = new THREE.Group();
  g.add(finish(place(cyl(0.05, 0.075, y0 - base, kit.hardware, 10), 0, (base + y0) / 2 - 0.02, 0), 'alu'));
  g.add(finish(place(cyl(0.12, 0.12, 0.16, kit.hardware, 12), 0, base + 0.1, 0), 'steel'));
  g.add(finish(place(cyl(0.12, 0.12, w + 0.2, kit.hardware, low ? 10 : 18), 0, y0, 0, 0, 0, Math.PI / 2), 'white'));
  for (const sx of [-1, 1]) {
    g.add(finish(place(cyl(0.135, 0.135, 0.05, kit.hardware, low ? 10 : 18), sx * (w / 2 + 0.1), y0, 0, 0, 0, Math.PI / 2), 'steel'));
    g.add(bar(kit, 'alu', V(sx * (w / 2 + 0.035), y0, 0), V(sx * (w / 2 + 0.035), y0 + height, 0), 0.022, 6));
  }
  g.add(block(kit, 'alu', w + 0.16, 0.07, 0.05, 0, y0 + height, 0));
  const rows = low ? 8 : 22;
  for (const face of [0, 1]) {
    const geo = new THREE.PlaneGeometry(w, height, 1, rows);
    mapUV(geo, (u, v) => [face * 0.5 + 0.004 + u * 0.492, v * Math.round(height)]);
    if (face) geo.rotateY(Math.PI);
    const pos = geo.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const v = pos.getY(i) / height;
      pos.setZ(i, Math.sin(v * 41) * 0.012 + Math.sin(v * 17 + 1) * 0.016 + (face ? -0.006 : 0.006));
    }
    geo.computeVertexNormals();
    g.add(place(new THREE.Mesh(geo, kit.solar), 0, y0 + height / 2, 0));
  }
  // Battens pick out the folds at a distance.
  for (let i = 1; i < 8; i++) g.add(block(kit, 'alu', w + 0.07, 0.014, 0.02, 0, y0 + (i * height) / 8, 0));
  b.add(place(g, x, 0, z, 0, Math.PI / 2 - SUN_ANGLE, 0));
}

/** Everything on top: solar wings, battery boxes, dish, whip antennas and the light mast. */
function topDeck(s: Site): { beacon: THREE.Vector3 } {
  const { b, kit, low, ctx } = s;
  // The two wings stand side by side as the Sun sees them, so neither shades the other.
  const gap = 0.86;
  const mid = -1.45;
  solarWing(s, mid - Math.sin(SUN_ANGLE) * gap, Math.cos(SUN_ANGLE) * gap, 7);
  solarWing(s, mid + Math.sin(SUN_ANGLE) * gap, -Math.cos(SUN_ANGLE) * gap, 7);

  for (const [i, x] of [0.35, 1.03, 1.71].entries()) {
    const body = pod(kit.blanket, 0.6, 0.4, 1.0, 0.03, low);
    metricUV(body.geometry, 0.8);
    b.add(place(body, x, HY + R + 0.24, 0));
    b.add(block(kit, 'cream', 0.62, 0.03, 1.02, x, HY + R + 0.45, 0));
    if (i) b.add(block(kit, 'gunmetal', 0.05, 0.3, 0.8, x - 0.34, HY + R + 0.24, 0));
    if (i !== 1) b.add(block(kit, 'steel', 0.2, 0.06, 0.12, x, HY + R + 0.49, 0.25), { detail: true });
  }
  for (const z of [-0.42, 0.42]) b.add(block(kit, 'alu', 2.2, 0.07, 0.06, 1.03, HY + R + 0.02, z));
  b.add(tube(kit, 'rubber', [V(0.05, HY + R + 0.2, 0.3), V(-0.12, HY + R + 0.16, 0.34), V(-0.42, HY + R + 0.03, 0.2), V(-0.7, HY + R + 0.06, -0.3)], 0.022, 12), { detail: true });

  earthDish(s, V(2.66, HY + R + 0.1, -0.42), ctx);
  for (const [x, z, h] of [
    [2.66, 0.55, 1.5],
    [2.3, -0.75, 1.1],
  ]) {
    const y = HY + Math.sqrt(R * R - z * z) + (x > 2.5 ? 0.1 : 0);
    b.add(finish(place(cyl(0.006, 0.013, h, kit.hardware, 5), x, y + h / 2, z), 'alu'), { detail: true });
    b.add(finish(place(cyl(0.03, 0.04, 0.12, kit.hardware, 8), x, y + 0.04, z), 'gunmetal'), { detail: true });
  }

  // Light mast at the aft end.
  const mast = V(-2.62, HY + R, 0);
  b.add(bar(kit, 'alu', mast, V(mast.x, mast.y + 1.1, 0), 0.028, 8));
  b.add(block(kit, 'gunmetal', 0.08, 0.08, 0.5, mast.x, mast.y + 0.92, 0), { detail: true });
  for (const z of [-0.2, 0.2]) {
    b.add(block(kit, 'gunmetal', 0.12, 0.12, 0.14, mast.x - 0.07, mast.y + 0.86, z), { detail: true });
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.045, 10), kit.glow);
    mapUV(lens.geometry, () => [0.75, 0.5]);
    b.add(place(lens, mast.x - 0.135, mast.y + 0.86, z, 0, -Math.PI / 2, 0), { cast: false });
  }
  return { beacon: V(mast.x, mast.y + 1.12, 0) };
}

/** Compass bearing of the Earth from the south-polar site, in degrees from world +Z towards +X. */
const EARTH_AZIMUTH = 196;

/** High-gain dish on a two-axis mount, trained on the Earth just above the horizon. */
function earthDish(s: Site, at: THREE.Vector3, ctx: ModelContext) {
  const { b, kit, low } = s;
  const az = THREE.MathUtils.degToRad(EARTH_AZIMUTH);
  const o = ctx.worldToLocal(0, 0);
  const e = ctx.worldToLocal(Math.sin(az), Math.cos(az));
  const aim = V(e.x - o.x, 0.1, e.z - o.z).normalize();
  const seg = low ? 16 : 28;
  const profile = (r: number, lift: number) => {
    const pts: THREE.Vector2[] = [];
    for (let i = 0; i <= 6; i++) pts.push(new THREE.Vector2((i / 6) * r, lift + 0.1 * (i / 6) ** 2));
    return pts;
  };
  const g = new THREE.Group();
  g.add(finish(new THREE.Mesh(new THREE.LatheGeometry(profile(0.36, 0.012).reverse(), seg), kit.hardware), 'cream'));
  g.add(finish(new THREE.Mesh(new THREE.LatheGeometry(profile(0.365, 0), seg), kit.hardware), 'alu'));
  g.add(finish(place(cyl(0.05, 0.07, 0.12, kit.hardware, 10), 0, -0.06, 0), 'steel'));
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * TAU;
    g.add(bar(kit, 'alu', V(Math.cos(a) * 0.3, 0.09, Math.sin(a) * 0.3), V(0, 0.3, 0), 0.007, 4));
  }
  g.add(finish(place(cyl(0.03, 0.045, 0.08, kit.hardware, 8), 0, 0.29, 0), 'gunmetal'));
  g.quaternion.setFromUnitVectors(V(0, 1, 0), aim);
  const head = at.clone().add(V(0, 0.55, 0));
  g.position.copy(head).addScaledVector(aim, 0.13);
  b.add(g);
  b.add(bar(kit, 'alu', at.clone().add(V(0, -0.12, 0)), head, 0.035, 8));
  b.add(finish(place(cyl(0.06, 0.06, 0.12, kit.hardware, 10), head.x, head.y, head.z), 'steel'));
}

// ---------------------------------------------------------------------------
// Running gear and porch

/** Tyre band of woven metal, one weave tile per segment, seen from outside and through the spokes. */
function wovenTread(kit: Kit, width: number, seg: number): THREE.Group {
  const [u0, v0, u1, v1] = signUV('weave');
  const g = new THREE.Group();
  for (const inner of [false, true]) {
    const r = inner ? WHEEL_R - 0.012 : WHEEL_R;
    const geo = new THREE.CylinderGeometry(r, r, width, seg, 1, true).toNonIndexed();
    const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) {
      const u = uv.getX(i) * seg - Math.floor(i / 6);
      uv.setXY(i, u0 + (u1 - u0) * u, v0 + (v1 - v0) * uv.getY(i));
    }
    const band = new THREE.Mesh(geo, kit.hardware);
    if (inner) insideOut(geo);
    g.add(place(band, 0, 0, 0, 0, 0, Math.PI / 2));
  }
  return g;
}

/** One airless wheel about the X axis of its own frame: woven tread, hoops, spokes, hub and cleats. */
function wheel(kit: Kit, low: boolean): THREE.Group {
  const g = new THREE.Group();
  const w = 0.42;
  const seg = low ? 18 : 30;
  g.add(wovenTread(kit, w, seg));
  for (const s of [-1, 1]) {
    const hoop = finish(new THREE.Mesh(new THREE.TorusGeometry(WHEEL_R - 0.018, 0.026, 4, seg), kit.hardware), 'dusty');
    g.add(place(hoop, (s * w) / 2, 0, 0, 0, Math.PI / 2, 0));
  }
  const spokes = low ? 6 : 8;
  for (let i = 0; i < spokes; i++) {
    const a = (i / spokes) * TAU;
    for (const s of [-1, 1]) {
      const inner = V(s * 0.07, Math.cos(a) * 0.17, Math.sin(a) * 0.17);
      const outer = V(s * (w / 2 - 0.02), Math.cos(a + 0.35) * (WHEEL_R - 0.02), Math.sin(a + 0.35) * (WHEEL_R - 0.02));
      g.add(bar(kit, 'alu', inner, outer, 0.02, 4));
    }
  }
  g.add(finish(place(cyl(0.19, 0.19, 0.2, kit.hardware, low ? 10 : 16), 0, 0, 0, 0, 0, Math.PI / 2), 'steel'));
  g.add(finish(place(cyl(0.11, 0.13, 0.32, kit.hardware, low ? 8 : 12), 0, 0, 0, 0, 0, Math.PI / 2), 'gunmetal'));
  const cleats = low ? 10 : 20;
  for (let i = 0; i < cleats; i++) {
    const a = (i / cleats) * TAU;
    const cleat = block(kit, 'dusty', w + 0.02, 0.028, 0.035, 0, Math.cos(a) * (WHEEL_R + 0.008), Math.sin(a) * (WHEEL_R + 0.008));
    cleat.rotation.x = a;
    g.add(cleat);
  }
  return g;
}

/** Ladder frame under the hull with a sprung swing arm to each of the eight wheels. */
function runningGear(s: Site) {
  const { b, kit, low } = s;
  const beamY = 0.93;
  const beamZ = 0.86;
  for (const side of [-1, 1]) {
    b.add(block(kit, 'steel', 5.0, 0.17, 0.12, -0.15, beamY, side * beamZ));
    WHEEL_X.forEach((x, i) => {
      const w = wheel(kit, low);
      w.rotation.set(hash3(i, side, 4) * TAU, Math.PI / 2, 0, 'YXZ');
      w.position.set(x, WHEEL_R - 0.035, side * WHEEL_Z);
      b.add(w);
      const hub = V(x, WHEEL_R - 0.035, side * (WHEEL_Z - 0.2));
      const pivot = V(x + 0.42, beamY - 0.02, side * (beamZ + 0.1));
      b.add(bar(kit, 'alu', pivot, hub, 0.055, 8));
      b.add(finish(place(cyl(0.085, 0.085, 0.18, kit.hardware, 10), pivot.x, pivot.y, pivot.z, Math.PI / 2, 0, 0), 'gunmetal'));
      b.add(finish(place(cyl(0.13, 0.13, 0.16, kit.hardware, 12), hub.x, hub.y, hub.z, Math.PI / 2, 0, 0), 'gunmetal'));
      const top = V(x + 0.02, beamY + 0.42, side * (beamZ + 0.18));
      b.add(bar(kit, 'steel', hub.clone().add(V(0.04, 0.08, -side * 0.06)), top, 0.028, 6), { detail: true });
      b.add(bar(kit, 'yellow', hub.clone().add(V(0.04, 0.12, -side * 0.06)).lerp(top, 0.25), top.clone().lerp(hub, 0.2), 0.045, 8), { detail: true });
      b.add(block(kit, 'steel', 0.12, 0.1, 0.26, top.x, top.y, top.z - side * 0.04));
    });
  }
  for (const x of [-2.4, -1.4, -0.15, 1.1, 2.1]) {
    b.add(block(kit, 'steel', 0.13, 0.12, beamZ * 2, x, beamY, 0));
    for (const side of [-1, 1]) {
      const a = Math.PI * 1.5 + side * 0.62;
      b.add(bar(kit, 'steel', V(x, beamY, side * beamZ), around(x, R, a), 0.045, 6));
    }
  }
}

/** Drop-down grated porch hung from the collar on two rods, with steps to the ground. */
function porch(s: Site) {
  const { b, kit, low } = s;
  const x0 = FRONT_X + 0.12;
  const half = 0.74;
  const y = PORCH_Y;
  for (const z of [-half, half]) b.add(block(kit, 'alu', PORCH_END - x0, 0.09, 0.045, (x0 + PORCH_END) / 2, y - 0.045, z));
  for (const x of [x0, PORCH_END]) b.add(block(kit, 'alu', 0.045, 0.09, half * 2 + 0.045, x, y - 0.045, 0));
  grating(s, x0, PORCH_END, y, half);
  b.add(bar(kit, 'steel', V(x0 - 0.02, y - 0.05, -half), V(x0 - 0.02, y - 0.05, half), 0.035, 8));

  for (const z of [-1, 1]) {
    const lug = V(FRONT_X + 0.02, HY + 0.62, z * 1.02);
    const foot = V(PORCH_END - 0.1, y, z * (half + 0.01));
    b.add(bar(kit, 'alu', lug, foot, 0.022, 8));
    b.add(block(kit, 'steel', 0.08, 0.12, 0.08, lug.x, lug.y, lug.z));
    b.add(block(kit, 'steel', 0.09, 0.09, 0.05, foot.x, foot.y, foot.z));
    // Guard rail, continuing down beside the steps.
    const guard = [
      V(x0 + 0.1, y + 0.02, z * half),
      V(x0 + 0.14, y + 0.78, z * half),
      V(x0 + 0.3, y + 0.96, z * half),
      V(PORCH_END - 0.1, y + 0.96, z * half),
      V(PORCH_END + 0.16, y + 0.82, z * half),
      V(PORCH_END + 1.12, 0.92, z * half),
      V(PORCH_END + 1.24, 0.72, z * half),
      V(PORCH_END + 1.24, 0.12, z * (half - 0.02)),
    ];
    b.add(tube(kit, 'yellow', guard, 0.021, low ? 18 : 30, 5));
    b.add(bar(kit, 'yellow', V(PORCH_END - 0.05, y, z * half), V(PORCH_END - 0.05, y + 0.95, z * half), 0.018, 6));
    b.add(block(kit, 'alu', 0.055, 0.02, 0.055, PORCH_END - 0.05, y + 0.01, z * half), { detail: true });
  }
  steps(s, PORCH_END + 0.03, y, half - 0.02);
}

/** Open bar grating: closely spaced bearing bars over a few cross rods. */
function grating(s: Site, x0: number, x1: number, y: number, half: number) {
  const { b, kit, low } = s;
  const n = low ? 14 : 30;
  for (let i = 1; i < n; i++) b.add(block(kit, 'dusty', x1 - x0, 0.035, 0.008, (x0 + x1) / 2, y - 0.02, -half + (i * half * 2) / n));
  const m = low ? 5 : 10;
  for (let i = 1; i < m; i++) b.add(block(kit, 'steel', 0.012, 0.014, half * 2, x0 + (i * (x1 - x0)) / m, y - 0.012, 0));
}

function steps(s: Site, x: number, top: number, half: number) {
  const { b, kit } = s;
  const count = 5;
  const rise = top / (count + 1);
  const run = 0.225;
  const footX = x + run * (count + 1) - 0.08;
  for (const z of [-half, half]) {
    b.add(bar(kit, 'alu', V(x, top - 0.05, z), V(footX, -0.02, z), 0.032, 6));
    b.add(finish(place(cyl(0.11, 0.13, 0.05, kit.hardware, 12), footX, 0.01, z), 'dusty'));
  }
  for (let i = 1; i <= count; i++) {
    const y = top - rise * i;
    const cx = x + run * i - 0.02;
    b.add(block(kit, 'dusty', 0.2, 0.025, half * 2, cx, y, 0));
    b.add(block(kit, 'yellow', 0.018, 0.034, half * 2, cx + 0.1, y, 0), { detail: true });
  }
}

// ---------------------------------------------------------------------------
// Ground works

/** Fades the wall and its bank out towards both ends of the arc. */
const wallTaper = (a: number) => smoothstep(WALL_ARC[0] - 0.02, WALL_ARC[0] + 0.85, a) * smoothstep(WALL_ARC[1] + 0.02, WALL_ARC[1] - 0.42, a);

/** Sandbag: a pillow with a flat belly and pinched, sewn ends. */
function sandbagGeometry(low: boolean): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(1, low ? 7 : 9, 5);
  const pos = geo.getAttribute('position');
  const soft = (v: number, p: number) => Math.sign(v) * Math.abs(v) ** p;
  geo.rotateZ(Math.PI / 2);
  for (let i = 0; i < pos.count; i++) {
    const x = soft(pos.getX(i), 0.5);
    const end = Math.max(0, Math.abs(x) - 0.72) / 0.28;
    const y = soft(pos.getY(i), 0.72) * (1 - 0.26 * end);
    const z = soft(pos.getZ(i), 0.6) * (1 - 0.12 * end);
    pos.setXYZ(i, x * 0.39, y * 0.132, z * 0.25);
  }
  geo.computeVertexNormals();
  return metricUV(geo, 0.9);
}

/** Curved wall of regolith-filled bags behind the module, laid in staggered courses. */
function sandbagWall(s: Site) {
  const { b, kit, ctx, low } = s;
  const rand = mulberry32(9107);
  const courses = low ? 5 : 7;
  const pitch = low ? 0.95 : 0.7;
  const scale = pitch / 0.7;
  const rise = 1.62 / courses;
  const matrices: THREE.Matrix4[] = [];
  const shades: number[] = [];
  for (let c = 0; c < courses; c++) {
    // Each course sits a little further back than the one below.
    const r = WALL_R + c * 0.035 * scale;
    const da = pitch / r;
    for (let a = WALL_ARC[0] + (c % 2) * da * 0.5; a < WALL_ARC[1]; a += da) {
      if (wallTaper(a) * courses < c + 0.35 + rand() * 0.5) continue;
      const rr = r + (rand() - 0.5) * 0.05;
      const x = Math.cos(a) * rr;
      const z = Math.sin(a) * rr;
      const y = ctx.groundLocal(x, z) + 0.05 + c * rise + (rand() - 0.5) * 0.02;
      const stretch = 0.92 + rand() * 0.18;
      matrices.push(
        matrixAt(x, y, z, (rand() - 0.5) * 0.24, Math.PI / 2 - a + (rand() - 0.5) * 0.22, (rand() - 0.5) * 0.12, scale * stretch, (rise / 0.21) * (0.96 + rand() * 0.14), scale * (0.94 + rand() * 0.14)),
      );
      shades.push(0.72 + rand() * 0.4);
    }
  }
  const bags = b.instances(sandbagGeometry(low), kit.bag, matrices);
  const tint = new THREE.Color();
  shades.forEach((v, i) => bags.setColorAt(i, tint.setRGB(v, v * 0.99, v * 0.975)));
}

/** Vertex-coloured ground patch: colour stays white and alpha feathers it into the terrain. */
function patchGeometry(pos: number[], uv: number[], alpha: number[], index: number[]) {
  const geo = new THREE.BufferGeometry();
  const colour = new Float32Array(alpha.length * 4).fill(1);
  alpha.forEach((v, i) => (colour[i * 4 + 3] = v));
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colour, 4));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo;
}

/** Distances from the wall line sampled across the bank, packed where the soil meets the bags. */
const BANK_ROWS = {
  low: [-1.2, -0.5, -0.15, 0.04, 0.26, 0.8, 1.5, 2.4, 3.4, 4.4, 5.2],
  high: [-1.5, -1, -0.6, -0.35, -0.15, 0.04, 0.15, 0.27, 0.5, 0.8, 1.15, 1.5, 1.9, 2.35, 2.8, 3.3, 3.9, 4.5, 5.2],
};

/**
 * Regolith bulldozed against the back of the sandbag wall. It falls away at the angle of repose,
 * spreads over the wall's ends and feathers out where it is only a dusting.
 */
function regolithBank(s: Site) {
  const { b, kit, ctx, low } = s;
  const noise = makeNoise(733);
  const segs = low ? 44 : 92;
  const across = low ? BANK_ROWS.low : BANK_ROWS.high;
  const rows = across.length - 1;
  const over = 0.42;
  const pos: number[] = [];
  const uv: number[] = [];
  const alpha: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const a = WALL_ARC[0] - over + (WALL_ARC[1] - WALL_ARC[0] + over * 2) * t;
    const taper = wallTaper(a);
    for (let k = 0; k <= rows; k++) {
      const d = across[k];
      const r = WALL_R + d;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const lump = fbm(noise, x * 0.42, z * 0.42, 4);
      const crest = 1.5 * taper * (1 + lump * 0.14);
      // Behind the wall: a flat crest, then a slope of about 33 degrees that eases out at the toe.
      const run = crest / 0.62 + 0.4;
      const out = Math.max(0, d - 0.35);
      const bank = crest * smoothstep(0.03, 0.27, d) * smoothstep(run * 1.25, 0, out);
      // In front: soil kicked against the lowest course.
      const skirt = 0.13 * Math.exp(-(((d + 0.12) / 0.4) ** 2)) * smoothstep(0, 0.3, taper);
      const h = Math.max(bank, skirt) + (bank + skirt) * lump * 0.16;
      const edge = Math.min(k, rows - k, 2) / 2;
      pos.push(x, ctx.groundLocal(x, z) + h - 0.012, z);
      uv.push(x / 2.4, z / 2.4);
      alpha.push(smoothstep(0.012, 0.11, h + lump * 0.03) * edge);
      if (i < segs && k < rows) {
        const p = i * (rows + 1) + k;
        const q = p + rows + 1;
        index.push(p, q, p + 1, q, q + 1, p + 1);
      }
    }
  }
  const mesh = new THREE.Mesh(patchGeometry(pos, uv, alpha, index), kit.heap);
  mesh.userData.noPick = true;
  b.attach(mesh, { cast: true });
}

/** Collects wheel tracks and boot prints into one draped mesh. */
class GroundMarks {
  private readonly pos: number[] = [];
  private readonly uv: number[] = [];
  private readonly alpha: number[] = [];
  private readonly index: number[] = [];

  constructor(private readonly ctx: ModelContext) {}

  private vertex(x: number, z: number, u: number, v: number, alpha: number) {
    this.pos.push(x, this.ctx.groundLocal(x, z) + 0.014, z);
    this.uv.push(u, v);
    this.alpha.push(alpha);
    return this.alpha.length - 1;
  }

  /** Continuous rut of the given width along a path, fading in and out over `fade` metres. */
  track(path: THREE.Vector3[], width: number, strength = 1, fade = 2.5) {
    const curve = new THREE.CatmullRomCurve3(path);
    const len = curve.getLength();
    const n = Math.max(6, Math.round(len / 0.45));
    for (let i = 0; i <= n; i++) {
      const p = curve.getPointAt(i / n);
      const t = curve.getTangentAt(i / n);
      const d = (i / n) * len;
      const a = strength * Math.min(1, d / fade, (len - d) / fade);
      const [sx, sz] = [(-t.z * width) / 2, (t.x * width) / 2];
      const v = d / (width * 1.6);
      const l = this.vertex(p.x - sx, p.z - sz, 0.004, v, a);
      const r = this.vertex(p.x + sx, p.z + sz, 0.496, v, a);
      if (i < n) this.index.push(l, r, l + 2, r, r + 2, l + 2);
    }
  }

  /** One boot print, toe pointing along `heading` (angle from +X towards +Z). */
  print(x: number, z: number, heading: number, alpha: number) {
    const [w, h] = [0.21, 0.4];
    const [fx, fz] = [Math.cos(heading), Math.sin(heading)];
    const corner = (across: number, along: number) =>
      this.vertex(x + fx * along * h - fz * across * w, z + fz * along * h + fx * across * w, across > 0 ? 0.996 : 0.504, along > 0 ? 0.985 : 0.015, alpha);
    const [a, b, c, d] = [corner(-0.5, -0.5), corner(0.5, -0.5), corner(0.5, 0.5), corner(-0.5, 0.5)];
    this.index.push(a, b, c, a, c, d);
  }

  /** Left-right trail of prints along a path. */
  walk(path: THREE.Vector3[], rand: () => number) {
    const curve = new THREE.CatmullRomCurve3(path);
    const len = curve.getLength();
    let foot = 1;
    for (let d = 0.2; d < len; d += 0.52 + rand() * 0.16) {
      const p = curve.getPointAt(d / len);
      const t = curve.getTangentAt(d / len);
      const heading = Math.atan2(t.z, t.x) + (rand() - 0.5) * 0.2 + foot * 0.12;
      const off = foot * (0.14 + rand() * 0.05);
      this.print(p.x - t.z * off, p.z + t.x * off, heading, 0.5 + rand() * 0.4);
      foot = -foot;
    }
  }

  mesh(material: THREE.Material): THREE.Mesh {
    const m = new THREE.Mesh(patchGeometry(this.pos, this.uv, this.alpha, this.index), material);
    m.userData.decor = true;
    m.userData.noPick = true;
    m.userData.cast = false;
    m.renderOrder = 1;
    return m;
  }
}

/** Points on the ground plane from flat `[x, z]` pairs. */
const route = (...pts: [number, number][]) => pts.map(([x, z]) => V(x, 0, z));

/** Tracks the module and a crew rover left on arrival, and the crew's foot traffic since. */
function groundMarks(s: Site, walking: Walker[]) {
  const { b, kit, ctx } = s;
  const rand = mulberry32(2207);
  const marks = new GroundMarks(ctx);
  // The module backed into place from the front.
  for (const z of [-WHEEL_Z, WHEEL_Z]) {
    marks.track(route([-2.5, z], [2, z], [8, z + 0.2], [13, z + 1.1], [18.5, z + 3.2]), 0.52);
  }
  for (const off of [-0.85, 0.85]) {
    marks.track(route([3.5 - off * 0.3, 17.5], [4.6 - off * 0.6, 12], [8.2 - off * 0.7, 8.1 - off * 0.6], [13, 7 - off], [18.5, 7.6 - off]), 0.26, 0.85);
  }
  const walks = [
    route([1.6, 3.7], [1.95, 2.75]),
    route([5.9, -0.2], [7.4, 1.3], [10, 3.2], [12.5, 6.0]),
    route([1.6, 3.2], [-0.4, 3.6]),
    route([-4.4, 3.0], [-5.0, 1.4], [-4.8, 0.2]),
    route([6.0, -0.5], [6.6, -2.6], [5.4, -4.4], [3.4, -4.2], [2.0, -2.9]),
  ];
  for (const w of walks) marks.walk(w, rand);
  // Those who walk now step into their own prints on every round.
  for (const w of walking) for (const { x, z, yaw } of w.prints()) marks.print(x, z, Math.PI / 2 - yaw, 0.6 + rand() * 0.35);
  // Trampled ground where people stop and turn round.
  for (const [x, z, r, n] of [
    [6.1, 0.1, 0.9, 16],
    [1.95, 3.0, 0.8, 14],
    [-1.4, 5.6, 1.1, 18],
    [-4.7, 3.9, 0.7, 8],
  ]) {
    for (let i = 0; i < n; i++) {
      const a = rand() * TAU;
      const d = Math.sqrt(rand()) * r;
      marks.print(x + Math.cos(a) * d, z + Math.sin(a) * d, rand() * TAU, 0.35 + rand() * 0.45);
    }
  }
  b.attach(marks.mesh(kit.marks));
}

// ---------------------------------------------------------------------------
// Work site

/** A-frame rack with geology tools and a coil of cable. */
function toolRack(s: Site, x: number, z: number, yaw: number) {
  const { b, kit } = s;
  const g = new THREE.Group();
  const w = 1.5;
  for (const sx of [-w / 2, w / 2]) {
    g.add(bar(kit, 'alu', V(sx, -0.02, 0.32), V(sx, 1.42, 0), 0.02));
    g.add(bar(kit, 'alu', V(sx, -0.02, -0.32), V(sx, 1.42, 0), 0.02));
    g.add(bar(kit, 'alu', V(sx, 0.45, 0.22), V(sx, 0.45, -0.22), 0.014));
  }
  g.add(bar(kit, 'alu', V(-w / 2 - 0.05, 1.42, 0), V(w / 2 + 0.05, 1.42, 0), 0.022));
  g.add(bar(kit, 'alu', V(-w / 2, 0.45, 0.22), V(w / 2, 0.45, 0.22), 0.016));
  const label = sign(kit, 'tag', 0.3, 0.2);
  g.add(place(label, -0.5, 1.27, 0.062, -0.22, 0, 0));
  g.add(place(block(kit, 'white', 0.34, 0.24, 0.02, 0, 0, 0), -0.5, 1.27, 0.045, -0.22, 0, 0));
  // Long-handled tools lean from the ground against the lower bar.
  const tools: [number, Finish, (at: THREE.Vector3) => THREE.Mesh][] = [
    [-0.2, 'cream', (p) => place(finish(box(0.2, 0.26, 0.02, kit.hardware), 'steel'), p.x, p.y + 0.1, p.z)],
    [0.06, 'alu', (p) => place(finish(box(0.26, 0.05, 0.03, kit.hardware), 'steel'), p.x, p.y + 0.04, p.z)],
    [0.3, 'cream', (p) => place(finish(cyl(0.045, 0.02, 0.2, kit.hardware, 8), 'gunmetal'), p.x, p.y + 0.09, p.z)],
  ];
  for (const [tx, name, head] of tools) {
    const foot = V(tx, 0.02, 0.42);
    g.add(bar(kit, name, foot, V(tx + 0.02, 1.3, 0.05), 0.013, 6));
    g.add(head(foot));
  }
  const coil = finish(new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.035, 6, 18), kit.hardware), 'orange');
  g.add(place(coil, 0.56, 1.16, 0.09, -0.2, 0, 0));
  g.add(place(block(kit, 'bag', 0.24, 0.3, 0.12, 0, 0, 0), 0.52, 0.6, 0.24));
  b.add(place(g, x, 0, z, 0, yaw, 0));
}

/** Folding bench with sample containers and a tray. */
function sampleBench(s: Site, x: number, z: number, yaw: number) {
  const { b, kit } = s;
  const g = new THREE.Group();
  g.add(block(kit, 'alu', 1.1, 0.03, 0.55, 0, 0.94, 0));
  for (const sx of [-0.48, 0.48]) {
    g.add(bar(kit, 'alu', V(sx, -0.02, 0.26), V(sx, 0.93, -0.2), 0.016));
    g.add(bar(kit, 'alu', V(sx, -0.02, -0.26), V(sx, 0.93, 0.2), 0.016));
  }
  g.add(bar(kit, 'alu', V(-0.48, 0.46, 0), V(0.48, 0.46, 0), 0.012));
  g.add(block(kit, 'white', 0.4, 0.2, 0.3, -0.3, 1.055, 0.02));
  g.add(block(kit, 'red', 0.41, 0.025, 0.31, -0.3, 1.1, 0.02));
  for (let i = 0; i < 4; i++) g.add(finish(place(cyl(0.035, 0.035, 0.15, kit.hardware, 10), 0.02 + i * 0.09, 1.03, -0.13), i === 2 ? 'gold' : 'alu'));
  g.add(block(kit, 'gunmetal', 0.34, 0.025, 0.2, 0.26, 0.97, 0.12));
  b.add(place(g, x, 0, z, 0, yaw, 0));
}

/** Skid of gas and water tanks that tops up the module through its aft panel. */
function tankSkid(s: Site, x: number, z: number, yaw: number) {
  const { b, kit, low } = s;
  const g = new THREE.Group();
  const [w, d] = [2.3, 1.15];
  for (const sz of [-d / 2, d / 2]) g.add(block(kit, 'steel', w + 0.2, 0.12, 0.1, 0, 0.05, sz));
  for (const sx of [-w / 2, 0, w / 2]) g.add(block(kit, 'steel', 0.09, 0.1, d, sx, 0.1, 0));
  // Deck plate that the tank legs and the bottles stand on.
  g.add(block(kit, 'steel', w, 0.04, d, 0, 0.155, 0));
  const seg = low ? 12 : 22;
  for (const sx of [-0.68, 0.2]) {
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.42, seg, low ? 8 : 14), kit.foil);
    mapUV(ball.geometry, (u, v) => [u * 4, v * 2]);
    g.add(place(ball, sx, 0.72, 0));
    const belt = finish(new THREE.Mesh(new THREE.TorusGeometry(0.43, 0.022, 4, seg), kit.hardware), 'alu');
    g.add(place(belt, sx, 0.72, 0, Math.PI / 2, 0, 0));
    for (let i = 0; i < 4; i++) {
      const a = (i + 0.5) * (Math.PI / 2);
      g.add(bar(kit, 'alu', V(sx + Math.cos(a) * 0.43, 0.72, Math.sin(a) * 0.43), V(sx + Math.cos(a) * 0.4, 0.14, Math.sin(a) * 0.5), 0.022));
    }
    g.add(finish(place(cyl(0.035, 0.05, 0.14, kit.hardware, 8), sx, 1.18, 0), 'steel'));
  }
  for (const sz of [-0.27, 0.27]) {
    const bottle = new THREE.Mesh(new THREE.CapsuleGeometry(0.21, 0.85, low ? 3 : 5, low ? 10 : 16), kit.blanket);
    mapUV(bottle.geometry, (u, v) => [u * 1.5, v * 1.5]);
    g.add(place(bottle, 0.93, 0.78, sz));
    g.add(finish(place(cyl(0.03, 0.04, 0.12, kit.hardware, 8), 0.93, 1.45, sz), 'steel'));
  }
  g.add(tube(kit, 'alu', [V(-0.68, 1.24, 0), V(-0.3, 1.36, 0), V(0.2, 1.24, 0), V(0.6, 1.5, 0.12), V(0.93, 1.5, 0.27)], 0.014, 18, 5));
  b.add(place(g, x, 0, z, 0, yaw, 0));
}

/** Logistics containers with latches, a carry handle and a stripe. */
function crates(s: Site) {
  const { b, kit, low } = s;
  for (const [x, z, w, h, d, yaw, y] of [
    [7.4, -3.2, 1.0, 0.62, 0.7, 0.35, 0],
    [7.5, -3.15, 0.7, 0.42, 0.55, 0.62, 0.63],
    [8.4, -2.5, 0.8, 0.5, 0.6, -0.3, 0],
  ]) {
    const g = new THREE.Group();
    const body = pod(kit.panel, w, h, d, 0.035, low);
    panelled(body.geometry, y ? 'plain' : 'dusty');
    g.add(place(body, 0, h / 2, 0));
    for (const dx of [-w * 0.3, w * 0.3]) g.add(block(kit, 'steel', 0.05, 0.11, 0.02, dx, h * 0.72, d / 2 + 0.008));
    g.add(block(kit, 'gunmetal', w + 0.006, 0.014, d + 0.006, 0, h * 0.72, 0));
    g.add(block(kit, 'orange', 0.05, h * 0.6, 0.008, -w * 0.12, h * 0.36, d / 2 + 0.003));
    b.add(place(g, x, y - 0.015, z, 0, yaw, 0));
  }
}

/** Feeder from the reactor: junction box at the edge of the site and cables on to the umbilical plate. */
function powerFeed(s: Site) {
  const { b, kit, ctx, low } = s;
  const reactor = ctx.assetPosition('lr-1');
  const to = reactor ? ctx.worldToLocal(reactor.x, reactor.z) : { x: 1, z: -0.8 };
  const angle = Math.atan2(to.z, to.x);
  const at = (r: number, side: number) => V(Math.cos(angle) * r - Math.sin(angle) * side, 0, Math.sin(angle) * r + Math.cos(angle) * side);
  const drape = (p: THREE.Vector3, lift: number) => p.setY(ctx.groundLocal(p.x, p.z) + lift);

  const g = new THREE.Group();
  const body = pod(kit.panel, 0.95, 0.85, 0.5, 0.035, low);
  panelled(body.geometry, 'dusty');
  g.add(place(body, 0, 0.72, 0));
  for (const x of [-0.38, 0.38]) for (const z of [-0.2, 0.2]) g.add(bar(kit, 'steel', V(x, -0.04, z * 1.3), V(x, 0.34, z), 0.026));
  g.add(place(sign(kit, 'hazard', 0.7, 0.08), 0, 0.98, 0.256));
  g.add(place(sign(kit, 'grille', 0.36, 0.27), 0.2, 0.68, 0.256));
  g.add(place(sign(kit, 'connectors', 0.3, 0.2), -0.26, 0.6, 0.256));
  const box0 = drape(at(12.4, 0), 0);
  b.add(place(g, box0.x, box0.y, box0.z, 0, Math.PI / 2 - angle + Math.PI, 0));
  proxyCyl(b, 0.55, 1.15, box0.y, box0.x, box0.z);

  // Three cables from the box to the module, then up to the umbilical plate on the shaded flank.
  const plate = V(1.72, 1.78, -1.6);
  (['orange', 'orange', 'rubber'] as Finish[]).forEach((name, i) => {
    const side = (i - 1) * 0.16;
    const lift = 0.022;
    const wander = Math.sin(i * 2.4) * 0.3;
    b.add(
      groundCable(
        s,
        name,
        [
          at(12.2, side).setY(0.62),
          drape(at(11.85, side), 0.2),
          drape(at(11.3, side + wander * 0.4), lift),
          drape(at(9.2, side + wander), lift),
          drape(at(7.2, side - wander * 0.6), lift),
          drape(V(3.1 + side, 0, -2.75 + wander * 0.3), lift),
          drape(V(2.05 + side * 0.7, 0, -2.35), lift),
          V(1.8 + side * 0.7, 0.75, -2.02),
          V(plate.x + side, plate.y, plate.z + 0.02),
        ],
        0.024,
        low ? 30 : 64,
      ),
    );
  });
  // Trunk out to the inline connector where the reactor's buried feed surfaces, 17 m from the module's centre.
  const trunk = [at(12.6, 0.1).setY(0.6), drape(at(13.0, 0.15), 0.1), drape(at(14.2, 0.32), 0.035), drape(at(15.7, 0.12), 0.035), drape(at(16.9, 0), 0.05)];
  b.add(groundCable(s, 'orange', trunk, 0.045, low ? 14 : 30, 6));
  const inlet = drape(at(16.76, 0), 0.07);
  const outlet = drape(at(17.36, 0), -0.07);
  b.add(bar(kit, 'gunmetal', inlet, outlet, 0.085, 10));
  for (const t of [0.12, 0.5]) b.add(bar(kit, 'yellow', inlet.clone().lerp(outlet, t), inlet.clone().lerp(outlet, t + 0.08), 0.097, 10), { detail: true });
}

/** Radius of the hull round each of the crew, elbows and pack included. */
const CREW_ROOM = 0.45;

/** By the tool rack, and at the service locker. */
const CREW = [{ x: -1.05, z: 5.75 }, { x: 1.85, z: 2.46 }] as const;

/** Rounds that two more of the crew walk without end, and how many seconds into them they are at first. */
const ROUNDS: { stops: Waypoint[]; start: number }[] = [
  {
    // From the porch to the tool rack, and back past the service locker.
    stops: [
      { x: 6.75, z: 0.35, pause: 4, face: -1.4 },
      { x: 7.2, z: 1.7 },
      { x: 5.8, z: 4.1 },
      { x: 2.8, z: 5.4 },
      { x: 0.35, z: 5.7, pause: 7 },
      { x: 1.5, z: 3.95 },
      { x: 3.2, z: 3.2 },
      { x: 5, z: 2.6 },
      { x: 6.3, z: 1.6 },
    ],
    start: 3.6,
  },
  {
    // From the sample bench to the tank skid, along the sunlit flank to look up at the windows, and back.
    stops: [
      { x: -2.35, z: 5.72, pause: 8, face: -0.15 },
      { x: -3.4, z: 5 },
      { x: -4.6, z: 3.95, pause: 6, face: -2.64 },
      { x: -2.6, z: 3.65 },
      { x: -0.35, z: 3.55, pause: 6, face: Math.PI },
      { x: -1.5, z: 4.35 },
    ],
    start: 17.6,
  },
];

/** Crew at work. The one at the service locker sways slightly; returns that sub-assembly. */
function crew(s: Site): PartBuilder {
  const { b, kit, low } = s;
  const person = (pose: 'stand' | 'work', x: number, y: number, z: number, yaw: number) =>
    place(astronaut({ pose, lowPower: low, kit: kit.suit }), x, y, z, 0, yaw, 0);
  const [watching, working] = CREW;
  b.add(person('stand', watching.x, 0, watching.z, 0.1));
  const worker = b.child('habitat-worker');
  worker.root.position.set(working.x, 0, working.z);
  worker.add(person('work', 0, 0, 0, Math.PI + 0.06));
  return worker;
}

/** The crew on their rounds. Each carries a hull along, so the rover meets them where they are. */
function walkers(s: Site): Walker[] {
  const { b, ctx, low } = s;
  const kit = suitMaterials();
  return ROUNDS.map(({ stops, start }, i) => {
    const walker = new Walker({ kit, lowPower: low, ground: ctx.groundLocal, route: stops, start });
    walker.object.name = `habitat-walker-${i + 1}`;
    b.attach(walker.object, { detail: true, cast: true });
    walker.object.add(proxyCyl(b, CREW_ROOM, 1.9));
    return walker;
  });
}

/**
 * Multi-Purpose Habitat site: the wheeled module parked against a sandbag and regolith shield, its
 * power feed, a small work area on the sunlit side, and four crew, two of them walking.
 */
export function habitat(ctx: ModelContext): BuiltModel {
  const { frame, yaw } = moduleFrame(ctx);
  const b = new PartBuilder('habitat');
  const s: Site = { b, kit: createKit(), ctx: frame, low: ctx.lowPower };

  hull(s);
  frontEnd(s);
  rearEnd(s);
  flanks(s);
  radiators(s);
  const { beacon: mastTop } = topDeck(s);
  runningGear(s);
  porch(s);

  sandbagWall(s);
  regolithBank(s);
  const walking = walkers(s);
  groundMarks(s, walking);
  toolRack(s, -0.9, 7.0, Math.PI);
  sampleBench(s, -2.5, 6.6, Math.PI - 0.3);
  tankSkid(s, -5.6, 2.9, 0.5);
  crates(s);
  powerFeed(s);
  const worker = crew(s);

  // Lamplight on the ground behind the module, which the Sun never reaches.
  const pool = lightPool(0xffe2b8, 1.7, 1.5, 0.2);
  pool.position.set(-4.7, 0.03, 0);
  b.attach(pool, { cast: false });

  const beacon = new Beacon(0xff3b3b, 2.4, 0, 0.34);
  beacon.object.position.copy(mastTop);
  b.attach(beacon.object);

  proxyBox(b, 7.2, 3.6, 4.2, 0.2, 2.2, 0);
  proxyBox(b, 2.6, 7.6, 2.4, -1.45, 8, 0);
  proxyCyl(b, 11, 0.5, -0.3);
  // Everything that stands around the module, so the rover cannot drive through the crew.
  for (const { x, z } of CREW) proxyCyl(b, CREW_ROOM, 1.9, 0, x, z);
  proxyBox(b, 2.7, 1.5, 1.6, PORCH_END, 0.75, 0);
  proxyBox(b, 2.6, 1.5, 1.2, -5.6, 0.75, 2.9).rotation.y = 0.5;
  proxyBox(b, 1.2, 1.1, 0.6, -2.5, 0.55, 6.6).rotation.y = Math.PI - 0.3;
  proxyBox(b, 1.6, 1.4, 0.7, -0.9, 0.7, 7);
  proxyCyl(b, 1, 1, 0, 7.7, -3);
  for (let i = 0; i < 12; i++) {
    const a = THREE.MathUtils.lerp(...WALL_ARC, (i + 0.5) / 12);
    proxyCyl(b, 0.65, 1.3, 0, Math.cos(a) * (WALL_R + 0.1), Math.sin(a) * (WALL_R + 0.1));
  }

  const built = b.build();
  const root = new THREE.Group();
  root.rotation.y = yaw;
  root.add(built.root);
  return {
    root,
    detail: built.detail,
    radius: 13,
    update(t) {
      beacon.update(t);
      worker.root.rotation.x = Math.sin(t * 0.7) * 0.016;
      worker.root.rotation.y = Math.sin(t * 0.43 + 1) * 0.03;
      for (const w of walking) w.update(t);
    },
  };
}
