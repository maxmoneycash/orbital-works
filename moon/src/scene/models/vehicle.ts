import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PartBuilder } from '../build';
import { hash3, periodicFbm, periodicNoise, smoothstep } from '../noise';
import type { Vec2, Vec3 } from './hardsurface';
import { bothSides, dustPart, type RoverKit } from './tex-rovers';
import type { ModelContext } from './types';

/** A wheeled vehicle that can be posed every frame, by its own site animation or by the player. */
export interface DrivableVehicle {
  /** Add to the scene; local +Z is forward, origin on the ground midway between the axles. */
  object: THREE.Group;
  /** Wheel hub centres in the object's frame at rest, front-left, front-right, rear-left, rear-right. */
  wheels: { x: number; y: number; z: number }[];
  wheelRadius: number;
  /** Per-frame pose: rolled angle and suspension travel (metres, + is compressed) for each wheel, steering angle in radians (+ steers left, i.e. toward +X), brake lights and headlights. Allocation free. */
  setPose(roll: number[], travel: number[], steerFront: number, steerRear: number): void;
  setHeadlights(on: boolean): void;
  /** Where the driver's eyes are, in the object's frame. */
  driverEye: THREE.Vector3;
}

export interface WheelSpot {
  x: number;
  y: number;
  z: number;
}

/** Hub centres in the order `DrivableVehicle` promises: front to rear, left then right. */
export function wheelSpots(halfTrack: number, axles: readonly number[], radius: number): WheelSpot[] {
  return axles.flatMap((z) => [
    { x: halfTrack, y: radius, z },
    { x: -halfTrack, y: radius, z },
  ]);
}

// ---------------------------------------------------------------------------
// Wheels and suspension

/** Runs a kit recipe in its own frame and returns the merged geometry, ready to be instanced. */
export function bakePart(kit: RoverKit, build: (k: RoverKit) => void): THREE.BufferGeometry {
  const b = new PartBuilder();
  build(kit.on(b));
  const geos: THREE.BufferGeometry[] = [];
  b.build().root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) geos.push((o as THREE.Mesh).geometry);
  });
  const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
  if (!merged) throw new Error('bakePart: nothing to merge');
  return merged;
}

/** Rod or arm between a fixed chassis pivot and a point that rides with a wheel's hub. */
export interface SuspensionLink {
  wheel: number;
  chassis: Vec3;
  /** Offset from the hub centre. Keep it on the steering axis so steering never stretches the link. */
  hub: Vec3;
  radius: number;
}

export interface WheelRigSpec {
  wheels: WheelSpot[];
  /** Rolling part: axle along X, outer face toward +X. */
  wheel: THREE.BufferGeometry;
  /** Steers and rides with the hub but does not roll: motor, knuckle, fender. Same frame as `wheel`. */
  upright?: THREE.BufferGeometry;
  links?: SuspensionLink[];
}

/** All wheels of one vehicle in up to three instanced draws: wheels, uprights and suspension links. */
export class WheelRig {
  readonly object = new THREE.Group();
  private readonly rolling: THREE.InstancedMesh;
  private readonly uprights: THREE.InstancedMesh | null;
  private readonly rods: THREE.InstancedMesh | null;
  private readonly spots: WheelSpot[];
  private readonly links: SuspensionLink[];
  private readonly matrix = new THREE.Matrix4();
  private readonly turn = new THREE.Quaternion();
  private readonly spin = new THREE.Quaternion();
  private readonly from = new THREE.Vector3();
  private readonly to = new THREE.Vector3();
  private readonly scale = new THREE.Vector3(1, 1, 1);
  private static readonly X = new THREE.Vector3(1, 0, 0);
  private static readonly Y = new THREE.Vector3(0, 1, 0);

  constructor(kit: RoverKit, spec: WheelRigSpec) {
    this.spots = spec.wheels;
    this.links = spec.links ?? [];
    const material = kit.materials.body;
    const instanced = (geo: THREE.BufferGeometry, count: number) => {
      const mesh = new THREE.InstancedMesh(geo, material, count);
      mesh.userData.cast = true;
      mesh.userData.noPick = true;
      this.object.add(mesh);
      return mesh;
    };
    this.rolling = instanced(spec.wheel, this.spots.length);
    this.uprights = spec.upright ? instanced(spec.upright, this.spots.length) : null;
    this.rods = this.links.length ? instanced(linkGeometry(kit), this.links.length) : null;
    this.pose([], [], 0, 0);
    for (const mesh of [this.rolling, this.uprights, this.rods]) {
      if (!mesh) continue;
      mesh.computeBoundingSphere();
      // Room for steering and suspension travel, which move instances after the bounds are taken.
      mesh.boundingSphere!.radius += 0.4;
    }
  }

  /** Allocation-free. Wheels ahead of the centre use `steerFront`, those behind it `steerRear`. */
  pose(roll: number[], travel: number[], steerFront: number, steerRear: number) {
    const { matrix, turn, spin, from, to, scale } = this;
    scale.setScalar(1);
    for (let i = 0; i < this.spots.length; i++) {
      const w = this.spots[i];
      const steer = w.z > 0.2 ? steerFront : w.z < -0.2 ? steerRear : 0;
      // The part's outer face points to +X; right-hand wheels are turned half way round.
      const flip = w.x < 0 ? Math.PI : 0;
      from.set(w.x, w.y + (travel[i] ?? 0), w.z);
      turn.setFromAxisAngle(WheelRig.Y, steer + flip);
      this.uprights?.setMatrixAt(i, matrix.compose(from, turn, scale));
      spin.setFromAxisAngle(WheelRig.X, (flip ? -1 : 1) * (roll[i] ?? 0));
      this.rolling.setMatrixAt(i, matrix.compose(from, turn.multiply(spin), scale));
    }
    if (this.rods) {
      for (let i = 0; i < this.links.length; i++) {
        const link = this.links[i];
        const w = this.spots[link.wheel];
        from.set(link.chassis[0], link.chassis[1], link.chassis[2]);
        to.set(w.x + link.hub[0], w.y + (travel[link.wheel] ?? 0) + link.hub[1], w.z + link.hub[2]).sub(from);
        const length = to.length();
        turn.setFromUnitVectors(WheelRig.Y, to.divideScalar(length));
        this.rods.setMatrixAt(i, matrix.compose(from, turn, scale.set(link.radius, length, link.radius)));
      }
      this.rods.instanceMatrix.needsUpdate = true;
    }
    this.rolling.instanceMatrix.needsUpdate = true;
    if (this.uprights) this.uprights.instanceMatrix.needsUpdate = true;
  }
}

/** Unit-length, unit-radius rod along +Y with a boss at each end. */
function linkGeometry(kit: RoverKit): THREE.BufferGeometry {
  const geo = bakePart(kit, (k) => {
    k.turned(
      [
        [0, -0.03],
        [1.6, -0.03],
        [1.6, 0.07],
        [1, 0.12],
        [1, 0.88],
        [1.6, 0.93],
        [1.6, 1.03],
        [0, 1.03],
      ],
      'alloy',
      [0, 0, 0],
      'y',
      { seg: 10 },
    );
  });
  return dustPart(geo, () => ({ dust: 0.32, shade: 0.86 }));
}

/** Dust and shading for a wheel: caked at the rim, cleaner toward the hub, darker deep inside. */
export function dustWheel(geo: THREE.BufferGeometry, radius: number, width: number, cake = 0.6): THREE.BufferGeometry {
  return dustPart(geo, (p) => {
    const r = Math.hypot(p.y, p.z) / radius;
    const depth = 1 - Math.min(1, Math.abs(p.x) / (width * 0.5));
    const outer = r > 0.955 ? 1 : 0;
    return {
      dust: cake * (0.25 + 0.6 * smoothstep(0.45, 1, r) + outer * 0.35) * (1 - depth * 0.7 * (1 - outer)),
      shade: outer ? 1 : 0.94 - depth * 0.45,
    };
  });
}

/** Radial rows of flat bars between two radii, on the plane x = `x`. */
function radialBars(k: RoverKit, count: number, r0: number, r1: number, x: number, w: number, thickness: number, name: 'alloy' | 'steel') {
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    const r = (r0 + r1) / 2;
    k.box(thickness, r1 - r0, w, name, [x, Math.cos(a) * r, Math.sin(a) * r], { rot: [a, 0, 0], bevel: 0 });
  }
}

/**
 * Compliant cable-spoked wheel, as on the FLEX and FLIP rovers: a smooth composite tread band hung from
 * crossed wires on a slotted aluminium rim, with an eleven-spoke centre.
 */
export function cableWheel(kit: RoverKit, radius: number, width: number): THREE.BufferGeometry {
  const R = radius;
  const w = width / 2;
  const rim = R * 0.7;
  const geo = bakePart(kit, (k) => {
    const seg = 56;
    // Tread band with rolled lips, then its dark lining.
    k.turned(
      [
        [R - 0.05, -w + 0.006],
        [R - 0.01, -w],
        [R, -w + 0.012],
        [R, w - 0.012],
        [R - 0.01, w],
        [R - 0.05, w - 0.006],
      ],
      'tread',
      [0, 0, 0],
      'x',
      { seg },
    );
    k.turned(
      [
        [R - 0.05, w - 0.006],
        [R - 0.03, w - 0.03],
        [R - 0.03, -w + 0.03],
        [R - 0.05, -w + 0.006],
      ],
      'rubber',
      [0, 0, 0],
      'x',
      { seg },
    );
    // Crossed cables.
    const wires = k.low ? 22 : 44;
    bothSides((s) => {
      for (let i = 0; i < wires; i++) {
        const a = (i / wires) * Math.PI * 2;
        const lean = (i % 2 ? 1 : -1) * 0.11;
        const r1 = R - 0.028;
        k.part(
          thinWire(
            [s * (rim * 0.17), Math.cos(a) * rim, Math.sin(a) * rim],
            [s * (w - 0.034 - (i % 2) * 0.03), Math.cos(a + lean) * r1, Math.sin(a + lean) * r1],
            0.0032,
          ),
          'alloy',
        );
      }
    });
    // Slotted rim: two hoops a side with short bars between them.
    bothSides((s) => {
      const x = s * rim * 0.17;
      for (const r of [rim, rim * 0.8]) {
        k.turned(
          [
            [r - 0.011, x - 0.006],
            [r + 0.011, x - 0.006],
            [r + 0.011, x + 0.006],
            [r - 0.011, x + 0.006],
            [r - 0.011, x - 0.006],
          ],
          'alloy',
          [0, 0, 0],
          'x',
          { seg: 40 },
        );
      }
      radialBars(k, k.low ? 18 : 36, rim * 0.8, rim, x, 0.013, 0.007, 'alloy');
    });
    // Barrel joining the two sides.
    k.turned(
      [
        [rim * 0.8, -rim * 0.17],
        [rim * 0.8, rim * 0.17],
      ],
      'dark',
      [0, 0, 0],
      'x',
      { seg: 40 },
    );
    // Machined centre: forked spokes on an intermediate ring.
    const face = rim * 0.17 + 0.008;
    radialBars(k, 11, rim * 0.5, rim * 0.8, face, 0.02, 0.012, 'alloy');
    radialBars(k, 11, rim * 0.2, rim * 0.5, face, 0.03, 0.014, 'alloy');
    k.turned(
      [
        [rim * 0.46, face - 0.008],
        [rim * 0.53, face - 0.008],
        [rim * 0.53, face + 0.008],
        [rim * 0.46, face + 0.008],
        [rim * 0.46, face - 0.008],
      ],
      'alloy',
      [0, 0, 0],
      'x',
      { seg: 33 },
    );
    k.turned(
      [
        [0.075, -0.03],
        [0.075, face],
        [0.05, face + 0.02],
        [0.034, face + 0.02],
        [0.034, face + 0.05],
        [0.014, face + 0.05],
        [0.014, face + 0.066],
        [0, face + 0.066],
      ],
      'steel',
      [0, 0, 0],
      'x',
      { seg: 16 },
    );
  });
  return dustWheel(geo, radius, width, 0.5);
}

/** Three-sided wire: the cheapest thing that still reads as a round cable. */
function thinWire(a: Vec3, b: Vec3, r: number): THREE.BufferGeometry {
  const p = new THREE.Vector3(...a);
  const q = new THREE.Vector3(...b);
  const len = p.distanceTo(q);
  const geo = new THREE.CylinderGeometry(r, r, len, 3, 1, true);
  geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), q.clone().sub(p).normalize()));
  geo.translate((p.x + q.x) / 2, (p.y + q.y) / 2, (p.z + q.z) / 2);
  return geo;
}

/** Depth of the woven tyre's crown below its cleats. */
const CLEAT_HEIGHT = 0.012;

/** Surface radius of the woven tyre at `x` metres from its middle; `w` is half its width. */
const wovenCrown = (R: number, w: number, x: number) => R - CLEAT_HEIGHT - (1 - (1 - Math.min(1, x / w) ** 2) ** 0.275) * R * 0.3;

/**
 * One chevron cleat on side `s` of a woven tyre, centred on angle `at`. It follows the crown and tapers
 * into it at both ends: a straight bar would leave a flat end face standing clear of the shoulder, and
 * a ring of those flashes in low sunlight.
 */
function wovenCleat(R: number, w: number, s: number, at: number): THREE.BufferGeometry {
  const slant = Math.tan(0.42);
  const pos: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  // Distance from the tyre's middle over its half-width, and the height of the top and foot of the bar.
  const stations = [
    [0.02, -0.004, -0.008],
    [0.1, CLEAT_HEIGHT, -0.003],
    [0.56, CLEAT_HEIGHT, -0.003],
    [0.68, -0.004, -0.008],
  ];
  stations.forEach(([t, top, foot], i) => {
    const x = t * w;
    const r = wovenCrown(R, w, x);
    for (const [side, height] of [
      [-0.011, foot],
      [-0.007, top],
      [0.007, top],
      [0.011, foot],
    ]) {
      const along = side - slant * (x - w * 0.34);
      const a = at + along / R;
      pos.push(s * x, Math.cos(a) * (r + height), Math.sin(a) * (r + height));
      // One point of the finish for the whole bar. Where a bar is thinner than a pixel, coordinates
      // that vary can run off its edge into the next colour of the atlas.
      uv.push(0, 0);
    }
    if (i === 0) return;
    for (let j = 0; j < 3; j++) {
      const a = (i - 1) * 4 + j;
      const quad = [a, a + 1, a + 5, a, a + 5, a + 4];
      index.push(...(s > 0 ? quad : quad.reverse()));
    }
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Dished disc between two [radius, x] rings, facing +X, with six rounded openings `depth` metres deep.
 * The first solid web between them is at the top.
 */
function openDisc(inner: Vec2, outer: Vec2, depth: number, segments: number): THREE.BufferGeometry[] {
  const [r0, x0] = inner;
  const [r1, x1] = outer;
  const ring = (r: number, n: number) => Array.from({ length: n }, (_, i) => new THREE.Vector2(Math.cos((i / n) * Math.PI * 2) * r, Math.sin((i / n) * Math.PI * 2) * r));
  const shape = new THREE.Shape(ring(r1, segments));
  const holes = Array.from({ length: 6 }, (_, i) => {
    const mid = (i / 6) * Math.PI * 2;
    return [
      [0.34, 0.1],
      [0.46, 0.27],
      [0.8, 0.3],
      [0.9, 0.2],
      [0.9, -0.2],
      [0.8, -0.3],
      [0.46, -0.27],
      [0.34, -0.1],
    ].map(([t, a]) => {
      const r = r0 + (r1 - r0) * t;
      return new THREE.Vector2(Math.cos(mid + a) * r, Math.sin(mid + a) * r);
    });
  });
  for (const outline of [ring(r0, Math.round(segments / 2)), ...holes]) shape.holes.push(new THREE.Path(outline));
  const face = new THREE.ShapeGeometry(shape);
  // Walls of the openings, so the disc reads as a casting and not as a sheet.
  const wall: number[] = [];
  const uv: number[] = [];
  for (const outline of holes) {
    outline.forEach((p, i) => {
      const q = outline[(i + 1) % outline.length];
      for (const [c, z] of [[p, 0], [q, -depth], [q, 0], [p, 0], [p, -depth], [q, -depth]] as const) {
        wall.push(c.x, c.y, z);
        uv.push(c.x + c.y, z);
      }
    });
  }
  const walls = new THREE.BufferGeometry();
  walls.setAttribute('position', new THREE.Float32BufferAttribute(wall, 3));
  walls.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  walls.setIndex(wall.slice(0, wall.length / 3).map((_, i) => i));
  walls.computeVertexNormals();
  return [face, walls].map((geo) => {
    const pos = geo.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const r = Math.hypot(pos.getX(i), pos.getY(i));
      pos.setZ(i, pos.getZ(i) + x0 + ((x1 - x0) * (r - r0)) / (r1 - r0));
    }
    return geo.rotateY(Math.PI / 2);
  });
}

/** Woven spring-wire tyre on a dished six-spoke alloy rim, with shallow chevron cleats. */
export function wovenWheel(kit: RoverKit, radius: number, width: number): THREE.BufferGeometry {
  const R = radius;
  const w = width / 2;
  const geo = bakePart(kit, (k) => {
    const section: Vec2[] = [];
    // Rounded carcass from inner bead to outer bead.
    for (let i = 0; i <= 12; i++) {
      const x = Math.sin(-Math.PI * 0.5 + (i / 12) * Math.PI) * w;
      section.push([wovenCrown(R, w, Math.abs(x)), x]);
    }
    // Laid in sectors so the wire mesh keeps its true size round the tyre.
    k.gored(section, 'weave', [0, 0, 0], k.low ? 8 : 12, [0, 0, -Math.PI / 2]);
    const cleats = k.low ? 18 : 36;
    for (let i = 0; i < cleats; i++) {
      const a = (i / cleats) * Math.PI * 2;
      // Matt, as anything that is pressed into the soil all day would be.
      bothSides((s) => k.part(wovenCleat(R, w, s, a + (s > 0 ? Math.PI / cleats : 0)), 'rubber'));
    }
    // Dished rim.
    const rim = R * 0.68;
    k.turned(
      [
        [rim * 0.86, -w * 0.9],
        [rim, -w * 0.94],
        [rim * 1.05, -w * 0.8],
      ],
      'dark',
      [0, 0, 0],
      'x',
      { seg: 40 },
    );
    k.turned(
      [
        [rim * 1.05, w * 0.72],
        [rim * 1.04, w * 0.96],
        [rim * 0.93, w * 0.96],
        [rim * 0.9, w * 0.3],
        [rim * 0.92, -w * 0.85],
      ],
      'alloy',
      [0, 0, 0],
      'x',
      { seg: 40 },
    );
    for (const geo of openDisc([rim * 0.36, w * 0.18], [rim * 0.9, w * 0.3], 0.035, k.seg(40))) k.part(geo, 'alloy');
    // Motor housing seen through the openings; as a cone it turns the glare of the Sun away from them.
    k.turned([[rim * 0.92, -w * 0.8], [rim * 0.3, w * 0.12]], 'steel', [0, 0, 0], 'x', { seg: 24 });
    k.turned(
      [
        [rim * 0.36, w * 0.18],
        [rim * 0.32, w * 0.62],
        [rim * 0.2, w * 0.74],
        [0, w * 0.74],
      ],
      'alloy',
      [0, 0, 0],
      'x',
      { seg: 40 },
    );
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const mid = rim * 0.62;
      k.box(w * 0.34, rim * 0.62, rim * 0.2, 'alloy', [w * 0.44, Math.cos(a) * mid, Math.sin(a) * mid], { rot: [a, 0, 0.12], bevel: 0.012 });
    }
  });
  return dustWheel(geo, radius, width, 0.26);
}

/** Heavy metal wheel with a segmented slat tread, ridged sidewalls and a deep six-pocket centre. */
export function slatWheel(kit: RoverKit, radius: number, width: number): THREE.BufferGeometry {
  const R = radius;
  const w = width / 2;
  const geo = bakePart(kit, (k) => {
    const carcass = R - 0.03;
    k.turned(
      [
        [R * 0.62, -w * 0.8],
        [R * 0.86, -w * 0.98],
        [carcass, -w * 0.92],
        [carcass, w * 0.92],
        [R * 0.93, w * 0.985],
        [R * 0.885, w * 0.985],
        [R * 0.875, w * 0.93],
        [R * 0.83, w * 0.93],
        [R * 0.82, w * 0.985],
        [R * 0.775, w * 0.985],
        [R * 0.765, w * 0.93],
        [R * 0.715, w * 0.93],
        [R * 0.7, w * 1.01],
        [R * 0.655, w * 1.01],
        [R * 0.62, w * 0.8],
        [R * 0.6, w * 0.38],
        [R * 0.24, w * 0.3],
        [R * 0.21, w * 0.66],
        [R * 0.13, w * 0.76],
        [R * 0.12, w * 0.9],
        [0, w * 0.9],
      ],
      'dark',
      [0, 0, 0],
      'x',
      { seg: 48 },
    );
    k.turned(
      [
        [0, -w * 0.4],
        [R * 0.62, -w * 0.4],
        [R * 0.62, -w * 0.8],
      ],
      'dark',
      [0, 0, 0],
      'x',
      { seg: 32 },
    );
    // Two staggered rows of tread slats with a drainage gap between them.
    const slats = k.low ? 20 : 38;
    for (let i = 0; i < slats; i++) {
      const a = (i / slats) * Math.PI * 2;
      const run = ((Math.PI * 2 * R) / slats) * 0.66;
      bothSides((s) => {
        const at = a + (s > 0 ? Math.PI / slats : 0);
        k.box(w * 0.9, 0.034, run, 'steel', [s * w * 0.5, Math.cos(at) * (R - 0.017), Math.sin(at) * (R - 0.017)], { rot: [at, 0, 0], bevel: 0.007 });
      });
    }
    // Pockets and ribs of the centre casting.
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      k.box(w * 0.3, R * 0.34, R * 0.075, 'steel', [w * 0.5, Math.cos(a) * R * 0.42, Math.sin(a) * R * 0.42], { rot: [a, 0, 0.1], bevel: 0.01 });
      const b = a + Math.PI / 6;
      k.box(0.01, R * 0.2, R * 0.2, 'rubber', [w * 0.38, Math.cos(b) * R * 0.45, Math.sin(b) * R * 0.45], { rot: [b, 0, 0.08], bevel: 0.003 });
      k.turned(
        [
          [0.014, 0],
          [0.012, 0.018],
          [0, 0.018],
        ],
        'alloy',
        [w * 0.76, Math.cos(b) * R * 0.17, Math.sin(b) * R * 0.17],
        'x',
        { seg: 6 },
      );
    }
  });
  return dustWheel(geo, radius, width, 0.55);
}

// ---------------------------------------------------------------------------
// Driving

export interface RoutePoint {
  x: number;
  z: number;
  /** Rotation about +Y: 0 faces +Z, positive turns left. */
  heading: number;
  /** Turn rate per metre travelled, positive to the left. */
  curvature: number;
}

/** Drive line resampled by distance. `path(s)` gives the local XZ centre line for s in 0..1, normally a closed loop. */
export class DriveRoute {
  readonly length: number;
  private readonly table: Float32Array;
  private readonly step: number;

  constructor(
    path: (s: number) => { x: number; z: number },
    readonly closed = true,
    private readonly samples = 320,
  ) {
    const fine = samples * 6;
    const pts = Array.from({ length: fine + 1 }, (_, i) => path(closed ? (i % fine) / fine : i / fine));
    const run = [0];
    for (let i = 1; i <= fine; i++) run.push(run[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
    this.length = run[fine];
    this.step = this.length / samples;
    // x, z, heading (unwrapped) per sample, plus one closing sample.
    this.table = new Float32Array((samples + 1) * 3);
    let j = 1;
    for (let i = 0; i <= samples; i++) {
      const d = i * this.step;
      while (j < fine && run[j] < d) j++;
      const k = (d - run[j - 1]) / Math.max(1e-9, run[j] - run[j - 1]);
      this.table[i * 3] = pts[j - 1].x + (pts[j].x - pts[j - 1].x) * k;
      this.table[i * 3 + 1] = pts[j - 1].z + (pts[j].z - pts[j - 1].z) * k;
    }
    let last = 0;
    for (let i = 0; i <= samples; i++) {
      const a = (closed ? (i - 1 + samples) % samples : Math.max(0, i - 1)) * 3;
      const b = (closed ? (i + 1) % samples : Math.min(samples, i + 1)) * 3;
      let h = Math.atan2(this.table[b] - this.table[a], this.table[b + 1] - this.table[a + 1]);
      if (i > 0) h = last + Math.atan2(Math.sin(h - last), Math.cos(h - last));
      this.table[i * 3 + 2] = last = h;
    }
  }

  /** Pose at `distance` metres along the line, written to `out`. */
  at(distance: number, out: RoutePoint): RoutePoint {
    const d = this.closed ? ((distance % this.length) + this.length) % this.length : Math.max(0, Math.min(this.length, distance));
    const f = d / this.step;
    const i = Math.min(this.samples - 1, Math.floor(f));
    const k = f - i;
    const t = this.table;
    const a = i * 3;
    out.x = t[a] + (t[a + 3] - t[a]) * k;
    out.z = t[a + 1] + (t[a + 4] - t[a + 1]) * k;
    out.heading = t[a + 2] + (t[a + 5] - t[a + 2]) * k;
    // Averaged over neighbouring steps so the steering never twitches.
    const n = this.samples;
    const before = this.turnBetween((i - 3 + n) % n);
    const after = this.turnBetween((i + 3) % n);
    out.curvature = (before + this.turnBetween(i) + after) / (3 * this.step);
    return out;
  }

  private turnBetween(i: number): number {
    return this.table[i * 3 + 5] - this.table[i * 3 + 2];
  }
}

/** Figure-of-eight through the middle of the site: the crossing is where the vehicle waits. */
export function figureEight(halfWidth: number, tilt: number): (s: number) => { x: number; z: number } {
  const c = Math.cos(tilt);
  const n = Math.sin(tilt);
  return (s) => {
    const t = s * Math.PI * 2 + Math.PI / 2;
    const d = 1 + Math.sin(t) ** 2;
    const u = (halfWidth * Math.cos(t)) / d;
    const v = (halfWidth * Math.sin(t) * Math.cos(t) * 1.25) / d;
    return { x: u * c - v * n, z: u * n + v * c };
  };
}

export interface DriveStop {
  /** Position on the loop, 0..1. */
  at: number;
  /** Seconds parked there. */
  hold: number;
}

/** Anything `SiteDriver` can steer: the LTV, or a rover with more axles. */
export type Steerable = Pick<DrivableVehicle, 'object' | 'wheels' | 'wheelRadius' | 'setPose'>;

/** Drives a vehicle round a loop with stops: eased speed, wheel roll, steering and suspension from the ground. */
export class SiteDriver {
  /** Current speed in m/s. */
  speed = 0;
  private distance: number;
  private hold: number;
  private next = 0;
  private readonly point: RoutePoint = { x: 0, z: 0, heading: 0, curvature: 0 };
  private readonly roll: number[];
  private readonly travel: number[];
  private readonly ground: number[];
  private readonly stops: { at: number; hold: number }[];
  private readonly halfBase: number;
  private readonly halfTrack: number;

  constructor(
    private readonly vehicle: Steerable,
    private readonly ctx: Pick<ModelContext, 'groundLocal'>,
    private readonly route: DriveRoute,
    private readonly opts: { speed: number; accel: number; stops: DriveStop[] },
  ) {
    this.stops = opts.stops.map((s) => ({ at: s.at * route.length, hold: s.hold })).sort((a, b) => a.at - b.at);
    this.distance = this.stops[0].at;
    this.hold = this.stops[0].hold;
    this.next = this.stops.length > 1 ? 1 : 0;
    const n = vehicle.wheels.length;
    this.roll = new Array<number>(n).fill(0);
    this.travel = new Array<number>(n).fill(0);
    this.ground = new Array<number>(n).fill(0);
    this.halfBase = Math.max(...vehicle.wheels.map((w) => w.z));
    this.halfTrack = Math.max(...vehicle.wheels.map((w) => w.x));
    vehicle.object.rotation.order = 'YXZ';
    this.update(0);
  }

  update(dt: number) {
    if (this.hold > 0) {
      this.hold -= dt;
      this.speed = 0;
    } else {
      this.advance(dt);
    }
    this.place();
  }

  private advance(dt: number) {
    const { route, opts } = this;
    const stop = this.stops[this.next];
    const remaining = (stop.at - this.distance + route.length * 2) % route.length || route.length;
    // Brake so the vehicle settles exactly on its stop.
    const limit = Math.min(opts.speed, Math.sqrt(2 * opts.accel * remaining) * 0.9 + 0.02);
    this.speed = Math.min(limit, this.speed + opts.accel * dt);
    const step = Math.min(remaining, this.speed * dt);
    this.distance = (this.distance + step) % route.length;
    const { wheels, wheelRadius } = this.vehicle;
    for (let i = 0; i < wheels.length; i++) this.roll[i] += (step * (1 - this.point.curvature * wheels[i].x)) / wheelRadius;
    if (remaining - step < 0.004) {
      this.hold = stop.hold;
      this.next = (this.next + 1) % this.stops.length;
    }
  }

  private place() {
    const { object, wheels } = this.vehicle;
    const p = this.route.at(this.distance, this.point);
    const s = Math.sin(p.heading);
    const c = Math.cos(p.heading);
    let mean = 0;
    let pitch = 0;
    let bank = 0;
    for (let i = 0; i < wheels.length; i++) {
      const w = wheels[i];
      // Unevenness the terrain grid is too coarse to carry: a centimetre or so, fixed to the ground.
      const x = p.x + w.x * c + w.z * s;
      const z = p.z - w.x * s + w.z * c;
      const rough = Math.sin(x * 2.3 + z * 1.1) * 0.007 + Math.sin(z * 3.7 - x * 1.9) * 0.005;
      const g = this.ctx.groundLocal(x, z) + rough;
      this.ground[i] = g;
      mean += g;
      pitch += g * Math.sign(Math.abs(w.z) < 0.2 ? 0 : w.z);
      bank += g * Math.sign(w.x);
    }
    const n = wheels.length;
    const axled = wheels.reduce((k, w) => k + (Math.abs(w.z) < 0.2 ? 0 : 1), 0);
    mean /= n;
    pitch /= axled * this.halfBase;
    bank /= n * this.halfTrack;
    // Tyres sink a little so contact always reads.
    object.position.set(p.x, mean - 0.018, p.z);
    object.rotation.set(-Math.atan(pitch), p.heading, Math.atan(bank));
    for (let i = 0; i < n; i++) {
      this.travel[i] = this.ground[i] - (mean + pitch * wheels[i].z + bank * wheels[i].x);
    }
    const steer = Math.atan(p.curvature * this.halfBase);
    this.vehicle.setPose(this.roll, this.travel, steer, -steer);
  }
}

// ---------------------------------------------------------------------------
// Tracks

let trackMaps: { map: THREE.Texture; normal: THREE.Texture } | null = null;
/** Share of the ribbon's width that the tyre itself pressed down; the rest is pushed-up edge. */
const FOOTPRINT = 0.74;
/** Slope per texel of height difference. */
const TRACK_RELIEF = 0.24;
/** Metres of track per texture repeat. */
const TRACK_REPEAT = 0.72;

/** Cross-section and cleat relief of a wheel track, plus a barely darker floor and paler edges. */
function wheelTrackMaps() {
  if (trackMaps) return trackMaps;
  const W = 96;
  const H = 192;
  const heights = new Float32Array(W * H);
  const color = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const v = y / H;
      const clod = periodicFbm((x / W) * 6, v * 12, 12, 4, 58);
      const slump = periodicNoise((x / W) * 2, v * 9, 9, 23);
      const across = Math.abs((x + 0.5) / W - 0.5) * 2;
      const e = across + clod * 0.1 + slump * 0.09;
      // The wall slopes in gently: with the Sun 4.5 degrees up, a few degrees of tilt doubles its brightness.
      const inside = 1 - smoothstep(FOOTPRINT - 0.34, FOOTPRINT + 0.12, e);
      const crumbled = smoothstep(-0.2, 0.35, slump + clod * 0.8);
      const edge = Math.exp(-(((e - FOOTPRINT - 0.08) / 0.13) ** 2)) * crumbled;
      const cleat = Math.max(0, Math.sin((v * 16 + across * 0.9) * Math.PI * 2)) * smoothstep(-0.25, 0.3, clod + slump * 0.6 + 0.12);
      heights[y * W + x] = -inside * 1.5 + edge * 0.35 + inside * cleat * 0.42 + clod * 1.1;
      const tone = 0.98 - inside * 0.12 + edge * 0.03 + clod * 0.07;
      const alpha = (1 - smoothstep(0.62, 0.98, e)) * 0.85;
      const g = Math.max(0, Math.min(255, tone * 168));
      color.set([g, g * 0.982, g * 0.95, alpha * 255], (y * W + x) * 4);
    }
  }
  const normal = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dx = heights[y * W + Math.min(W - 1, x + 1)] - heights[y * W + Math.max(0, x - 1)];
      const dy = heights[((y + 1) % H) * W + x] - heights[((y - 1 + H) % H) * W + x];
      const nx = -dx * TRACK_RELIEF;
      const ny = -dy * TRACK_RELIEF;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + 1);
      normal.set([(nx * inv * 0.5 + 0.5) * 255, (ny * inv * 0.5 + 0.5) * 255, (inv * 0.5 + 0.5) * 255, 255], (y * W + x) * 4);
    }
  }
  const texture = (data: Uint8Array, srgb: boolean) => {
    const t = new THREE.DataTexture(data, W, H);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    t.needsUpdate = true;
    return t;
  };
  trackMaps = { map: texture(color, true), normal: texture(normal, false) };
  return trackMaps;
}

/** Path of one wheel in the site frame: offset (x, z) from the vehicle's centre as it drives the route. */
export interface TrackLane {
  x: number;
  z: number;
  width: number;
}

/**
 * Wheel tracks pressed into the regolith along a route: one narrow ribbon per lane, following the path
 * that wheel really takes through the turns. Draped on the ground and drawn as a single mesh. The
 * tracks of an open route fade in from its start and run right up to the vehicle parked at its end.
 */
export function wheelTracks(ctx: Pick<ModelContext, 'groundLocal' | 'lowPower'>, route: DriveRoute, lanes: TrackLane[]): THREE.Mesh {
  const steps = Math.round(route.length / (ctx.lowPower ? 0.5 : 0.28));
  const pos: number[] = [];
  const uv: number[] = [];
  const color: number[] = [];
  const index: number[] = [];
  const p: RoutePoint = { x: 0, z: 0, heading: 0, curvature: 0 };
  const wheelAt = (lane: TrackLane, i: number) => {
    route.at((i / steps) * route.length, p);
    const s = Math.sin(p.heading);
    const c = Math.cos(p.heading);
    return { x: p.x + lane.x * c + lane.z * s, z: p.z - lane.x * s + lane.z * c };
  };
  for (const lane of lanes) {
    const half = lane.width / FOOTPRINT / 2;
    let run = 0;
    let previous = wheelAt(lane, 0);
    const base = pos.length / 3;
    for (let i = 0; i <= steps; i++) {
      const here = wheelAt(lane, i);
      const a = wheelAt(lane, i - 1);
      const b = wheelAt(lane, i + 1);
      const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      const tx = (b.x - a.x) / len;
      const tz = (b.z - a.z) / len;
      run += Math.hypot(here.x - previous.x, here.z - previous.z);
      previous = here;
      const ends = route.closed ? 1 : smoothstep(0, 0.5, i / steps);
      // Firmer and softer ground take the print differently.
      const print = 0.4 + 0.6 * smoothstep(-0.35, 0.35, periodicNoise(here.x * 0.55 + 50, here.z * 0.55 + 50, 97, 17));
      for (const side of [1, -1]) {
        const x = here.x + tz * half * side;
        const z = here.z - tx * half * side;
        pos.push(x, ctx.groundLocal(x, z) + 0.012, z);
        uv.push(side > 0 ? 0 : 1, run / TRACK_REPEAT);
        color.push(1, 1, 1, ends * print);
      }
      if (i < steps) {
        const k = base + i * 2;
        index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(color, 4));
  geo.setIndex(index);
  geo.computeVertexNormals();
  const { map, normal } = wheelTrackMaps();
  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({
      map,
      normalMap: normal,
      roughness: 1,
      metalness: 0,
      envMapIntensity: 0,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    }),
  );
  mesh.userData.decor = true;
  mesh.userData.noPick = true;
  mesh.userData.cast = false;
  mesh.renderOrder = 2;
  return mesh;
}

// ---------------------------------------------------------------------------
// Dust

/** Lunar gravity, m/s2. */
const GRAVITY = 1.62;
/** Numbers kept per grain: birth place, launch velocity, birth time, size. */
const GRAIN_STRIDE = 8;

/**
 * Regolith flicked up by the wheels. With no air to hang in, every grain flies its own parabola and
 * drops at once, so the spray is a fan of small lit clods and never a cloud.
 */
export class WheelSpray {
  readonly object: THREE.InstancedMesh;
  private readonly grains: Float32Array;
  private readonly matrix = new THREE.Matrix4();
  private next = 0;
  private due = 0;
  private time = 0;
  /** Time after which every grain has landed and nothing needs updating. */
  private settled = 0;

  constructor(
    private readonly count: number,
    private readonly size: number,
  ) {
    this.grains = new Float32Array(count * GRAIN_STRIDE);
    this.object = new THREE.InstancedMesh(
      new THREE.TetrahedronGeometry(1),
      new THREE.MeshStandardMaterial({ color: 0x8d8982, roughness: 1, metalness: 0, envMapIntensity: 0.4 }),
      count,
    );
    this.object.frustumCulled = false;
    this.object.count = 0;
    this.object.userData.decor = true;
    this.object.userData.noPick = true;
    this.object.userData.cast = false;
  }

  /** Emits behind the rear wheels of `vehicle`, which must share this object's parent frame. */
  update(dt: number, vehicle: Steerable, speed: number) {
    this.time += dt;
    if (speed > 0.15 && dt > 0) this.emit(dt, vehicle, speed);
    // Not by `visible`, which belongs to whoever hides the decor of a hologram.
    const flying = this.time < this.settled;
    this.object.count = flying ? this.count : 0;
    if (flying) this.fly();
  }

  private emit(dt: number, vehicle: Steerable, speed: number) {
    const { grains, count } = this;
    const { position, rotation } = vehicle.object;
    const s = Math.sin(rotation.y);
    const c = Math.cos(rotation.y);
    this.due += dt * speed * 90;
    for (; this.due >= 1; this.due -= 1) {
      const i = this.next;
      this.next = (i + 1) % count;
      const tick = Math.floor(this.time * 60);
      const a = hash3(i, tick, 3);
      const b = hash3(i, tick, 11);
      const w = vehicle.wheels[vehicle.wheels.length - 1 - (i % 2)];
      const x = w.x + (a - 0.5) * 0.26;
      const z = w.z - vehicle.wheelRadius * (0.45 + b * 0.2);
      const back = -speed * (0.2 + b * 0.55);
      const out = (hash3(i, tick, 29) - 0.5) * 0.24 * speed;
      const up = speed * (0.2 + a * a * 0.6);
      const k = i * GRAIN_STRIDE;
      grains[k] = position.x + x * c + z * s;
      grains[k + 1] = position.y + 0.04 + b * 0.05;
      grains[k + 2] = position.z - x * s + z * c;
      grains[k + 3] = s * back + c * out;
      grains[k + 4] = up;
      grains[k + 5] = c * back - s * out;
      grains[k + 6] = this.time;
      grains[k + 7] = this.size * (0.35 + b * b);
      this.settled = Math.max(this.settled, this.time + (2 * up) / GRAVITY + 0.2);
    }
  }

  private fly() {
    const { grains, matrix } = this;
    for (let i = 0; i < this.count; i++) {
      const k = i * GRAIN_STRIDE;
      const age = this.time - grains[k + 6];
      const landed = grains[k + 7] === 0 || age * GRAVITY > 2 * grains[k + 4] + 0.1;
      const r = landed ? 0 : grains[k + 7];
      matrix.makeScale(r, r, r);
      matrix.setPosition(
        grains[k] + grains[k + 3] * age,
        grains[k + 1] + (grains[k + 4] - (GRAVITY / 2) * age) * age,
        grains[k + 2] + grains[k + 5] * age,
      );
      this.object.setMatrixAt(i, matrix);
    }
    this.object.instanceMatrix.needsUpdate = true;
  }
}
