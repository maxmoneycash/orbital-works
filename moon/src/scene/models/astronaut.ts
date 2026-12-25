import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { box, cyl } from '../materials';
import { makeNoise, smoothstep } from '../noise';
import { V } from './common';
import { dataTexture, normalMapFromHeights } from './tex-habitat';

export type AstronautPose = 'stand' | 'walk' | 'work' | 'sit';

export interface SuitMaterials {
  /** Fabric, hard shell, rubber and metal, all from one atlas so a whole crew merges into one draw. */
  suit: THREE.MeshStandardMaterial;
  visor: THREE.MeshStandardMaterial;
  /** Identification stripes in a custom colour; without it they use the atlas's red. */
  accent?: THREE.MeshStandardMaterial;
}

// ---------------------------------------------------------------------------
// Suit atlas

/** Vertical bands of the atlas. V runs from the bottom of a limb to its top. */
const CLEAN: Region = [0.52, 0.98];
const DUSTY: Region = [0.27, 0.48];
type Region = [v0: number, v1: number];

/** Solid swatches along the bottom of the atlas: colour (sRGB), roughness, metalness. */
const SWATCHES = {
  shell: [220, 220, 217, 0.5, 0],
  metal: [142, 143, 145, 0.45, 0.45],
  rubber: [44, 45, 48, 0.85, 0],
  glove: [150, 150, 148, 0.8, 0],
  screen: [16, 18, 22, 0.3, 0.2],
  sole: [104, 100, 93, 0.95, 0],
  blue: [44, 74, 140, 0.6, 0],
  red: [176, 42, 36, 0.7, 0],
} satisfies Record<string, [number, number, number, number, number]>;
type Swatch = keyof typeof SWATCHES;
const SWATCH_NAMES = Object.keys(SWATCHES) as Swatch[];

let atlas: { map: THREE.Texture; normalMap: THREE.Texture; ormMap: THREE.Texture } | null = null;

/** White outer-layer fabric with horizontal folds and seams, a dust-stained copy, and flat swatches. */
function suitAtlas() {
  if (atlas) return atlas;
  const S = 512;
  const noise = makeNoise(1961);
  const heights = new Float32Array(S * S);
  const map = new Uint8Array(S * S * 4);
  const orm = new Uint8Array(S * S * 4);
  const put = (i: number, r: number, g: number, b: number, rough: number, metal: number) => {
    map.set([r, g, b, 255], i);
    orm.set([255, rough * 255, metal * 255, 255], i);
  };
  for (let y = 0; y < S; y++) {
    const v = y / S;
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const i = y * S + x;
      if (v < 0.25) {
        const [r, g, b, rough, metal] = SWATCHES[SWATCH_NAMES[Math.min(7, Math.floor(u * 8))]];
        put(i * 4, r, g, b, rough, metal);
        continue;
      }
      // Sampled on a circle so the folds join up where the sleeve closes.
      const cx = Math.cos(u * Math.PI * 2);
      const cy = Math.sin(u * Math.PI * 2);
      const fold = 1 - Math.abs(noise(cx * 0.9 + v * 24, cy * 0.9 - v * 9));
      const soft = noise(cx * 1.6 + 9, cy * 1.6 + v * 11);
      const seam = Math.min(Math.abs(u - 0.25), Math.abs(u - 0.75)) * S;
      const stitch = Math.exp(-(seam * seam) / 5);
      heights[i] = fold * fold * 5 + soft * 2.2 - stitch * 2.4;
      const dust = v < 0.5 ? 0.85 - ((v - 0.25) / 0.25) * 0.62 + soft * 0.14 : 0.07 + soft * 0.05;
      const shade = 214 + fold * 10 - stitch * 34;
      const mix = (clean: number, dirty: number) => clean + (dirty - clean) * Math.min(1, Math.max(0, dust));
      put(i * 4, mix(shade, 138), mix(shade * 0.995, 131), mix(shade * 0.975, 120), 0.82, 0);
    }
  }
  atlas = {
    map: dataTexture(map, S, S, true),
    normalMap: normalMapFromHeights(heights, S, S, 0.5),
    ormMap: dataTexture(orm, S, S, false),
  };
  return atlas;
}

/**
 * Materials for one asset's crew. Pass the same kit to every astronaut of a model so a
 * PartBuilder can merge them together.
 */
export function suitMaterials(accent?: number): SuitMaterials {
  const { map, normalMap, ormMap } = suitAtlas();
  return {
    suit: new THREE.MeshStandardMaterial({
      map,
      normalMap,
      normalScale: new THREE.Vector2(0.65, 0.65),
      roughnessMap: ormMap,
      metalnessMap: ormMap,
      roughness: 1,
      metalness: 1,
    }),
    visor: new THREE.MeshStandardMaterial({ color: 0xb47a2c, metalness: 1, roughness: 0.07 }),
    accent: accent === undefined ? undefined : new THREE.MeshStandardMaterial({ color: accent, metalness: 0, roughness: 0.7 }),
  };
}

// ---------------------------------------------------------------------------
// Geometry helpers

/** Points every UV of a part at one swatch of the atlas. */
function swatch(mesh: THREE.Mesh, name: Swatch): THREE.Mesh {
  const uv = mesh.geometry.getAttribute('uv') as THREE.BufferAttribute;
  const u = (SWATCH_NAMES.indexOf(name) + 0.5) / 8;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, u, 0.12);
  return mesh;
}

/** Identification stripe: the kit's accent material, or the atlas's red. */
function stripe(kit: SuitMaterials, geometry: THREE.BufferGeometry): THREE.Mesh {
  return kit.accent ? new THREE.Mesh(geometry, kit.accent) : swatch(new THREE.Mesh(geometry, kit.suit), 'red');
}

/** How finely a figure is modelled. */
interface Cut {
  /** Sides of the legs, arms, trunk, fingers and hoses. */
  leg: number;
  arm: number;
  trunk: number;
  finger: number;
  hose: number;
  /** Rings along half a leg, an arm, the trunk, the seat, a finger, a hose and a boot. */
  legRings: number;
  armRings: number;
  trunkRings: number;
  seatRings: number;
  fingerRings: number;
  hoseRings: number;
  bootRings: number;
  /** Segments round the helmet and across the visor and its frame. */
  helmet: number;
  visor: number;
  frame: number;
  /** Rounding of the pack's corners. */
  corner: number;
  /** Separate fingers, sizing rings, helmet lamps, hoses and pack fittings. */
  fittings: boolean;
  /** Rounded cuffs, closed shoulders and a boot with a tread. */
  closeUp: boolean;
}

const CUTS = {
  low: { leg: 7, arm: 7, trunk: 10, finger: 5, hose: 4, legRings: 3, armRings: 6, trunkRings: 6, seatRings: 4, fingerRings: 3, hoseRings: 5, bootRings: 6, helmet: 10, visor: 8, frame: 7, corner: 1, fittings: false, closeUp: false },
  plain: { leg: 10, arm: 9, trunk: 14, finger: 5, hose: 4, legRings: 5, armRings: 10, trunkRings: 8, seatRings: 4, fingerRings: 3, hoseRings: 5, bootRings: 8, helmet: 14, visor: 13, frame: 9, corner: 2, fittings: true, closeUp: false },
  /** For figures that move and are filmed from close by. */
  fine: { leg: 18, arm: 14, trunk: 22, finger: 6, hose: 5, legRings: 9, armRings: 16, trunkRings: 11, seatRings: 7, fingerRings: 5, hoseRings: 10, bootRings: 12, helmet: 24, visor: 18, frame: 14, corner: 2, fittings: true, closeUp: true },
} satisfies Record<string, Cut>;

interface Section {
  at: THREE.Vector3;
  /** Half-widths: `[across, fore-aft]` for upright parts. */
  r: [number, number];
}

/** Smooth tube of elliptical cross-section through a chain of sections; the ends stay open. */
class Sleeve {
  private readonly curve: THREE.CatmullRomCurve3;
  private readonly start: THREE.Vector3;

  constructor(
    private readonly cut: Cut,
    private readonly sections: Section[],
    across: THREE.Vector3,
  ) {
    this.curve = new THREE.CatmullRomCurve3(sections.map((s) => s.at));
    this.start = across;
  }

  /** Half-widths at curve parameter `t`, eased between the neighbouring sections. */
  private radii(t: number): [number, number] {
    const f = Math.min(this.sections.length - 1.0001, t * (this.sections.length - 1));
    const i = Math.floor(f);
    const k = f - i;
    const e = k * k * (3 - 2 * k);
    const a = this.sections[i].r;
    const b = this.sections[i + 1].r;
    return [a[0] + (b[0] - a[0]) * e, a[1] + (b[1] - a[1]) * e];
  }

  /** Skin between `t0` and `t1`, `grow` metres outside the nominal surface: everywhere, or ring by ring. */
  geometry(rings: number, sides: number, region: Region, t0 = 0, t1 = 1, grow: number | number[] = 0): THREE.BufferGeometry {
    const pos: number[] = [];
    const uv: number[] = [];
    const index: number[] = [];
    const across = this.start.clone();
    const row = sides + 1;
    // Transport the frame from the start of the sleeve even when only a band of it is wanted.
    const lead = t0 > 0 ? 8 : 0;
    for (let i = -lead; i <= rings; i++) {
      const t = i < 0 ? t0 * (1 + i / lead) : t0 + ((t1 - t0) * i) / rings;
      const tangent = this.curve.getTangent(t);
      across.addScaledVector(tangent, -across.dot(tangent)).normalize();
      if (i < 0) continue;
      const p = this.curve.getPoint(t);
      const fore = tangent.clone().cross(across);
      const out = typeof grow === 'number' ? grow : grow[i];
      const [ra, rb] = this.radii(t);
      for (let k = 0; k <= sides; k++) {
        const a = (k / sides) * Math.PI * 2;
        const q = p
          .clone()
          .addScaledVector(across, Math.cos(a) * (ra + out))
          .addScaledVector(fore, Math.sin(a) * (rb + out));
        pos.push(q.x, q.y, q.z);
        uv.push(k / sides, region[1] + (region[0] - region[1]) * (i / rings));
        if (i < rings && k < sides) {
          const j = i * row + k;
          index.push(j, j + 1, j + row, j + 1, j + row + 1, j + row);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(index);
    geo.computeVertexNormals();
    if (this.cut.closeUp) this.closeSeam(geo, sides);
    return geo;
  }

  /** Shades the first and last column alike: the skin meets itself there, and light would show the join. */
  private closeSeam(geo: THREE.BufferGeometry, sides: number) {
    const normal = geo.getAttribute('normal');
    const sum = V(0, 0, 0);
    const other = V(0, 0, 0);
    for (let i = 0; i < normal.count; i += sides + 1) {
      sum.fromBufferAttribute(normal, i).add(other.fromBufferAttribute(normal, i + sides)).normalize();
      for (const k of [i, i + sides]) normal.setXYZ(k, sum.x, sum.y, sum.z);
    }
  }

  /** Cuff round the sleeve between `t0` and `t1`, `height` metres proud of it. */
  band(sides: number, t0: number, t1: number, height: number): THREE.BufferGeometry {
    if (!this.cut.closeUp) return this.geometry(1, sides, CLEAN, t0, t1, height);
    // Rounded edges: the outer rings dip under the skin.
    const profile = [-0.004, height, height, -0.004];
    return this.geometry(profile.length - 1, sides, CLEAN, t0, t1, profile);
  }
}

// ---------------------------------------------------------------------------
// Poses

export interface Foot {
  /** The point of the ground under the middle of the ankle. */
  at: [x: number, y: number, z: number];
  /** Heel lift in radians. */
  pitch?: number;
  yaw?: number;
  /** Upward bend of the toes against the rest of the boot. */
  toe?: number;
}

/** Everything that decides how a figure stands. Angles in radians, metres from the ground under it. */
export interface PoseSpec {
  hip: [y: number, z: number];
  /** Sideways shift of the hips towards the left foot (+X). */
  shift?: number;
  /** Turn and sideways tilt of the pelvis. */
  pelvis?: [yaw: number, roll: number];
  /** Forward bend of the upper body, and its own turn and sideways tilt. */
  lean: number;
  twist?: number;
  roll?: number;
  head: [pitch: number, yaw: number];
  /** Left (+X) then right (-X). */
  feet: [Foot, Foot];
  wrists: [[number, number, number], [number, number, number]];
}

export const POSES: Record<AstronautPose, PoseSpec> = {
  // A pressurised suit rests with the arms out in front and the elbows bent.
  stand: {
    hip: [0.9, 0],
    lean: 0.05,
    head: [0, 0.18],
    feet: [
      { at: [0.17, 0, 0.05], yaw: 0.22 },
      { at: [-0.16, 0, -0.05], yaw: -0.16 },
    ],
    wrists: [
      [0.39, 0.99, 0.25],
      [-0.36, 1.03, 0.3],
    ],
  },
  walk: {
    hip: [0.86, 0.02],
    lean: 0.16,
    head: [-0.08, 0],
    feet: [
      { at: [0.12, 0, 0.31] },
      { at: [-0.12, 0.05, -0.33], pitch: 0.55 },
    ],
    wrists: [
      [0.42, 0.95, 0.12],
      [-0.33, 1.07, 0.44],
    ],
  },
  work: {
    hip: [0.88, -0.04],
    lean: 0.2,
    head: [0.16, 0.06],
    feet: [
      { at: [0.19, 0, 0.14], yaw: 0.16 },
      { at: [-0.18, 0, -0.16], yaw: -0.22 },
    ],
    wrists: [
      [0.17, 1.4, 0.52],
      [-0.19, 1.27, 0.53],
    ],
  },
  sit: {
    hip: [0.15, 0],
    lean: -0.04,
    head: [0.04, 0],
    feet: [
      { at: [0.15, -0.4, 0.5], yaw: 0.08 },
      { at: [-0.15, -0.4, 0.46], yaw: -0.08 },
    ],
    wrists: [
      [0.29, 0.36, 0.38],
      [-0.29, 0.36, 0.38],
    ],
  },
};

const THIGH = 0.41;
const SHIN = 0.4;
const UPPER_ARM = 0.29;
const FOREARM = 0.27;
/** Middle of the ankle above the sole, in the frame of the boot. */
const ANKLE = V(0, 0.13, -0.03);
/** Where the boot bends when the heel lifts: under the ball of the foot, this far ahead of its origin. */
export const BALL = 0.1;

// ---------------------------------------------------------------------------
// Skeleton

const PELVIS = 0;
const TORSO = 1;
const HEAD = 2;
/** First bone of the left leg: thigh, knee, shin, foot, toes. The right leg follows. */
const LEG = 3;
const SHIN_BONE = 2;
const FOOT_BONE = 3;
const TOE_BONE = 4;
const LEG_BONES = 5;
/** First bone of the left arm: upper arm, elbow, forearm. The right arm follows. */
const ARM = LEG + LEG_BONES * 2;
const FORE_BONE = 2;
const ARM_BONES = 3;
const BONE_COUNT = ARM + ARM_BONES * 2;

const SIDES = [1, -1] as const;

/**
 * Places the bones for a pose, in the frame of the figure. Knees and elbows have a bone of their own
 * that turns half as far as the limb below, so a thick sleeve bends without collapsing.
 */
class Skeleton {
  readonly bones = Array.from({ length: BONE_COUNT }, () => new THREE.Matrix4());
  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly root = V(0, 0, 0);
  private readonly mid = V(0, 0, 0);
  private readonly end = V(0, 0, 0);
  private readonly pole = V(0, 0, 0);
  private readonly dir = V(0, 0, 0);
  private readonly lower = V(0, 0, 0);
  private readonly axes = [V(0, 0, 0), V(0, 0, 0), V(0, 0, 0)] as const;

  pose(spec: PoseSpec) {
    const [hipY, hipZ] = spec.hip;
    const [turn, tilt] = spec.pelvis ?? [0, 0];
    this.rotated(this.bones[PELVIS], 0, turn, tilt).setPosition(spec.shift ?? 0, hipY, hipZ);
    // The upper body turns on the waist bearing.
    this.root.set(0, 0.07, 0).applyMatrix4(this.bones[PELVIS]);
    const torso = this.rotated(this.bones[TORSO], spec.lean, spec.twist ?? 0, spec.roll ?? 0).setPosition(this.root);
    this.rotated(this.bones[HEAD], spec.head[0], spec.head[1], 0).setPosition(0, 0.69, 0.015).premultiply(torso);
    for (let i = 0; i < 2; i++) {
      this.leg(spec.feet[i], i);
      this.arm(spec.wrists[i], i);
    }
  }

  private leg(foot: Foot, i: number) {
    const first = LEG + i * LEG_BONES;
    const side = SIDES[i];
    const boot = this.rotated(this.bones[first + FOOT_BONE], foot.pitch ?? 0, foot.yaw ?? 0, 0).setPosition(...foot.at);
    this.bones[first + TOE_BONE].makeRotationX(foot.toe ?? 0).setPosition(0, 0, BALL).premultiply(boot);
    this.root.set(side * 0.1, -0.01, 0).applyMatrix4(this.bones[PELVIS]);
    this.end.copy(ANKLE).applyMatrix4(boot);
    this.pole.set(side * 0.12, 0, 1).transformDirection(this.bones[PELVIS]);
    this.limb(first, THIGH, SHIN);
  }

  private arm(wrist: PoseSpec['wrists'][number], i: number) {
    const side = SIDES[i];
    this.root.set(side * 0.255, 0.4, 0).applyMatrix4(this.bones[TORSO]);
    this.end.set(...wrist);
    this.pole.set(side * 0.75, -0.8, -0.35);
    this.limb(ARM + i * ARM_BONES, UPPER_ARM, FOREARM);
  }

  /** Two-bone limb from `root` to `end`, bent towards `pole`. Fills three bones from `first`. */
  private limb(first: number, upper: number, lower: number) {
    const { root, mid, end, pole, dir } = this;
    dir.copy(end).sub(root);
    const d = Math.min(dir.length(), (upper + lower) * 0.999);
    dir.normalize();
    pole.addScaledVector(dir, -pole.dot(dir)).normalize();
    const along = (upper * upper - lower * lower + d * d) / (2 * d);
    mid.copy(root).addScaledVector(dir, along).addScaledVector(pole, Math.sqrt(Math.max(0, upper * upper - along * along)));
    const thigh = dir.copy(mid).sub(root).normalize();
    const shin = this.lower.copy(end).sub(mid).normalize();
    this.aim(this.bones[first], root, thigh);
    this.aim(this.bones[first + 2], mid, shin);
    this.aim(this.bones[first + 1], mid, thigh.add(shin).normalize());
  }

  /** Bone at `at` whose +Y runs along `dir` and whose +Z leans towards the side the limb bends to. */
  private aim(out: THREE.Matrix4, at: THREE.Vector3, dir: THREE.Vector3) {
    const [x, y, z] = this.axes;
    y.copy(dir);
    z.copy(this.pole).addScaledVector(y, -this.pole.dot(y)).normalize();
    out.makeBasis(x.crossVectors(y, z), y, z).setPosition(at);
  }

  private rotated(out: THREE.Matrix4, pitch: number, yaw: number, roll: number) {
    return out.makeRotationFromEuler(this.euler.set(pitch, yaw, roll));
  }

  /** Where a bone starts. */
  origin(bone: number): THREE.Vector3 {
    return new THREE.Vector3().setFromMatrixPosition(this.bones[bone]);
  }
}

/** Shares of the bones that move a point of the figure. */
type Weights = [bone: number, share: number][];

/** What moves a part: one bone, or a mixture that depends on the place. */
type Skin = number | ((p: THREE.Vector3) => Weights);

interface Part {
  object: THREE.Object3D;
  skin: Skin;
}

/**
 * Skin of a limb from bone `first`: the sleeve follows the joint within `reach` metres of it, and its
 * upper end stays with the `trunk` bone it is sewn to.
 */
function limbSkin(rig: Skeleton, first: number, reach: number, trunk: number): (p: THREE.Vector3) => Weights {
  const toRoot = rig.bones[first].clone().invert();
  const toJoint = rig.bones[first + 1].clone().invert();
  const local = V(0, 0, 0);
  return (p) => {
    const sewn = 1 - smoothstep(-0.03, 0.06, local.copy(p).applyMatrix4(toRoot).y);
    const y = local.copy(p).applyMatrix4(toJoint).y;
    const bent = (1 - smoothstep(0, reach, Math.abs(y))) * (1 - sewn);
    return [
      [trunk, sewn],
      [first + 1, bent],
      [y < 0 ? first : first + 2, 1 - sewn - bent],
    ];
  };
}

// ---------------------------------------------------------------------------
// Body parts

/** Length of a boot's sole fore and aft of its middle, and where that is. */
const SOLE = { half: 0.19, middle: 0.035, width: 0.093, height: 0.05 };

/** Sole with a waist and a ribbed tread, as large as the plain one. */
function treadedSole(): THREE.BufferGeometry {
  const pos: number[] = [];
  const index: number[] = [];
  const { half, middle, width, height } = SOLE;
  const halfWidth = (z: number) => {
    const q = Math.min(1, Math.abs(z - middle) / half);
    return width * (1 - q ** 2.6) ** (1 / 2.6) * (1 - 0.14 * Math.exp(-(((z + 0.03) / 0.05) ** 2)));
  };
  /** Quads between successive pairs of points. */
  const strip = (pairs: [number, number, number][][]) => {
    pairs.forEach(([a, b], i) => {
      const k = pos.length / 3;
      pos.push(...a, ...b);
      if (i > 0) index.push(k - 2, k, k + 1, k - 2, k + 1, k - 1);
    });
  };
  const around = Array.from({ length: 41 }, (_, i) => (i / 40) * Math.PI * 2);
  /** Band round the edge from height `y0` to `y1`; it faces outwards when `y1` is the higher one. */
  const wall = (y0: number, y1: number) =>
    strip(
      around.map((a) => {
        const z = middle - half * Math.cos(a);
        const x = -Math.sign(Math.sin(a)) * halfWidth(z);
        return [
          [x, y0, z],
          [x, y1, z],
        ];
      }),
    );
  const across = (z: number, y: number): [number, number, number][] => [
    [halfWidth(z), y, z],
    [-halfWidth(z), y, z],
  ];
  const groove = 0.014;
  wall(0, height);
  wall(groove, 0);
  strip(Array.from({ length: 17 }, (_, i) => across(middle + half * Math.cos((i / 16) * Math.PI), height)));
  // Ribs and the grooves between them, each with its own corners so that the edges stay hard.
  const ribs = 19;
  const at = (i: number) => middle + half * ((2 * i) / ribs - 1);
  for (let i = 0; i < ribs; i++) {
    const [before, y] = i % 2 ? [0, groove] : [groove, 0];
    strip([across(at(i), y), across(at(i + 1), y)]);
    if (i > 0) strip([across(at(i), before), across(at(i), y)]);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo;
}

function boot(kit: SuitMaterials, cut: Cut): THREE.Group {
  const g = new THREE.Group();
  const upper = new Sleeve(
    cut,
    [
      { at: V(0, 0.08, -0.145), r: [0.002, 0.002] },
      ...(cut.closeUp ? [{ at: V(0, 0.084, -0.138), r: [0.036, 0.038] } satisfies Section] : []),
      { at: V(0, 0.095, -0.1), r: [0.066, 0.068] },
      { at: V(0, 0.1, 0), r: [0.077, 0.078] },
      { at: V(0, 0.082, 0.1), r: [0.08, 0.056] },
      { at: V(0, 0.07, 0.175), r: [0.07, 0.044] },
      ...(cut.closeUp ? [{ at: V(0, 0.064, 0.207), r: [0.042, 0.026] } satisfies Section] : []),
      { at: V(0, 0.062, 0.216), r: [0.002, 0.002] },
    ],
    V(1, 0, 0),
  );
  g.add(new THREE.Mesh(upper.geometry(cut.bootRings, cut.leg, [0.27, 0.36]), kit.suit));
  if (cut.closeUp) {
    g.add(swatch(new THREE.Mesh(treadedSole(), kit.suit), 'sole'));
  } else {
    const sole = swatch(cyl(0.09, 0.093, 0.05, kit.suit, cut.leg + 2), 'sole');
    sole.scale.z = 2.05;
    sole.position.set(0, 0.025, 0.035);
    g.add(sole);
  }
  return g;
}

/** The boot follows the foot, and its front the toes. */
function bootSkin(rig: Skeleton, first: number): (p: THREE.Vector3) => Weights {
  const inverse = rig.bones[first + FOOT_BONE].clone().invert();
  const local = V(0, 0, 0);
  return (p) => {
    const toe = smoothstep(BALL - 0.03, BALL + 0.03, local.copy(p).applyMatrix4(inverse).z);
    return [
      [first + FOOT_BONE, 1 - toe],
      [first + TOE_BONE, toe],
    ];
  };
}

function leg(kit: SuitMaterials, rig: Skeleton, i: number, cut: Cut): Part[] {
  const first = LEG + i * LEG_BONES;
  const shoe = boot(kit, cut);
  shoe.applyMatrix4(rig.bones[first + FOOT_BONE]);
  const hip = rig.origin(first);
  const knee = rig.origin(first + SHIN_BONE);
  const ankle = ANKLE.clone().applyMatrix4(rig.bones[first + FOOT_BONE]);
  const sleeve = new Sleeve(
    cut,
    [
      // Tucked up inside the briefs, so a swinging thigh never shows its open end.
      { at: hip.clone().lerp(knee, -0.2), r: [0.05, 0.056] },
      { at: hip.clone().lerp(knee, 0.06), r: [0.128, 0.142] },
      { at: hip.clone().lerp(knee, 0.5), r: [0.122, 0.13] },
      { at: knee, r: [0.106, 0.112] },
      { at: knee.clone().lerp(ankle, 0.5), r: [0.106, 0.112] },
      { at: ankle, r: [0.086, 0.09] },
    ],
    V(1, 0, 0),
  );
  // Fraction of the way from hip to ankle, past the tucked-in end.
  const along = (t: number) => (1 + 4 * t) / 5;
  const cuffs: THREE.Object3D[] = [
    // Sizing ring above the knee, boot cuff, and the identification stripe.
    swatch(new THREE.Mesh(sleeve.band(cut.leg, along(0.4), along(0.425), 0.008), kit.suit), 'metal'),
    swatch(new THREE.Mesh(sleeve.band(cut.leg, along(0.93), along(0.97), 0.01), kit.suit), 'glove'),
    stripe(kit, sleeve.band(cut.leg, along(0.27), along(0.32), 0.005)),
  ];
  const thigh = new THREE.Mesh(sleeve.geometry(cut.legRings, cut.leg, CLEAN, 0, along(0.5)), kit.suit);
  const shin = new THREE.Mesh(sleeve.geometry(cut.legRings, cut.leg, DUSTY, along(0.5), 1), kit.suit);
  const skin = limbSkin(rig, first, 0.17, PELVIS);
  return [...[thigh, shin, ...(cut.fittings ? cuffs : cuffs.slice(2))].map((object) => ({ object, skin })), { object: shoe, skin: bootSkin(rig, first) }];
}

/** Gloved hand at the wrist, half closed, reaching along `dir`. */
function hand(kit: SuitMaterials, wrist: THREE.Vector3, dir: THREE.Vector3, side: number, cut: Cut): THREE.Group {
  const g = new THREE.Group();
  const palm = new THREE.Mesh(new RoundedBoxGeometry(0.108, 0.11, 0.062, 1, 0.026), kit.suit);
  palm.position.y = 0.055;
  g.add(swatch(palm, 'shell'));
  const finger = (x: number, len: number, r: number) => {
    const s = new Sleeve(
      cut,
      [
        { at: V(x, 0.09, 0), r: [r, r] },
        { at: V(x, 0.09 + len * 0.55, 0.006), r: [r, r] },
        { at: V(x * 0.9, 0.09 + len * 0.8, 0.04), r: [r * 0.95, r * 0.95] },
        { at: V(x * 0.85, 0.09 + len * 0.72, 0.07), r: [r * 0.4, r * 0.4] },
      ],
      V(1, 0, 0),
    );
    g.add(swatch(new THREE.Mesh(s.geometry(cut.fingerRings, cut.finger, CLEAN), kit.suit), 'glove'));
  };
  if (cut.fittings) [0.041, 0.014, -0.014, -0.041].forEach((x, i) => finger(x, [0.075, 0.09, 0.086, 0.07][i], 0.0165));
  else finger(0, 0.09, 0.04);
  const thumb = new Sleeve(
    cut,
    [
      { at: V(-side * 0.035, 0.03, 0.01), r: [0.021, 0.021] },
      { at: V(-side * 0.07, 0.07, 0.03), r: [0.019, 0.019] },
      { at: V(-side * 0.056, 0.105, 0.052), r: [0.007, 0.007] },
    ],
    V(0, 0, 1),
  );
  g.add(swatch(new THREE.Mesh(thumb.geometry(cut.fingerRings - 1, cut.finger, CLEAN), kit.suit), 'glove'));
  // Palm faces inwards and down: the local -Z back of the hand turns away from the body.
  const y = dir.clone().normalize();
  const z = V(-side * 0.6, -0.8, 0.1);
  z.addScaledVector(y, -z.dot(y)).normalize();
  const x = y.clone().cross(z);
  g.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
  g.position.copy(wrist);
  return g;
}

function arm(kit: SuitMaterials, rig: Skeleton, wrist: THREE.Vector3, i: number, cut: Cut): Part[] {
  const side = SIDES[i];
  const first = ARM + i * ARM_BONES;
  const shoulder = rig.origin(first);
  const elbow = rig.origin(first + FORE_BONE);
  const root = shoulder.clone().add(V(-side * 0.07, 0.025, 0));
  const sleeve = new Sleeve(
    cut,
    [
      ...(cut.closeUp ? [{ at: root.clone().add(V(-side * 0.04, -0.03, 0)), r: [0.02, 0.02] } satisfies Section] : []),
      { at: root, r: [0.112, 0.112] },
      { at: shoulder.clone().lerp(elbow, 0.12), r: [0.112, 0.112] },
      { at: shoulder.clone().lerp(elbow, 0.62), r: [0.092, 0.092] },
      { at: elbow, r: [0.085, 0.085] },
      { at: elbow.clone().lerp(wrist, 0.5), r: [0.081, 0.081] },
      { at: wrist, r: [0.063, 0.063] },
    ],
    V(0, 0, 1),
  );
  // Fraction of the way from the shoulder to the wrist, past the end that closes the shoulder.
  const along = (t: number) => (cut.closeUp ? (1 + 5 * t) / 6 : t);
  const parts: THREE.Object3D[] = [
    new THREE.Mesh(sleeve.geometry(cut.armRings, cut.arm, CLEAN), kit.suit),
    stripe(kit, sleeve.band(cut.arm, along(0.4), along(0.46), 0.005)),
    swatch(new THREE.Mesh(sleeve.band(cut.arm, along(0.955), along(0.998), 0.011), kit.suit), 'metal'),
  ];
  if (cut.fittings) parts.push(swatch(new THREE.Mesh(sleeve.band(cut.arm, along(0.22), along(0.25), 0.007), kit.suit), 'metal'));
  const skin = limbSkin(rig, first, 0.13, TORSO);
  return [
    ...parts.map((object) => ({ object, skin })),
    { object: hand(kit, wrist, wrist.clone().sub(elbow), side, cut), skin: first + FORE_BONE },
  ];
}

/** Sphere patch centred on +Z, used for the visor and its frame. */
function visorPatch(material: THREE.Material, r: number, width: number, top: number, bottom: number, segments: number) {
  const rows = Math.ceil(segments * 0.6);
  const geo = new THREE.SphereGeometry(r, segments, rows, Math.PI / 2 - width / 2, width, top, bottom - top);
  return new THREE.Mesh(geo, material);
}

function helmet(kit: SuitMaterials, cut: Cut): THREE.Group {
  const g = new THREE.Group();
  const bubble = new THREE.Group();
  bubble.add(swatch(new THREE.Mesh(new THREE.SphereGeometry(0.17, cut.helmet, Math.ceil(cut.helmet * 0.57)), kit.suit), 'shell'));
  bubble.add(swatch(visorPatch(kit.suit, 0.174, 2.72, 0.7, 2.24, cut.frame), 'rubber'));
  bubble.add(visorPatch(kit.visor, 0.179, 2.5, 0.8, 2.12, cut.visor));
  bubble.scale.set(1, 1.1, 1.06);
  g.add(bubble);
  if (cut.fittings) {
    // Lamp housings either side of the visor.
    for (const s of [-1, 1]) {
      const lamp = swatch(box(0.035, 0.075, 0.07, kit.suit), 'shell');
      lamp.position.set(s * 0.178, 0.075, 0.03);
      const lens = swatch(box(0.026, 0.06, 0.01, kit.suit), 'screen');
      lens.position.set(s * 0.178, 0.075, 0.07);
      g.add(lamp, lens);
    }
  }
  return g;
}

/** Life-support pack under its fabric cover: tapered shell, service hatch, side pods and antenna. */
function backpack(kit: SuitMaterials, cut: Cut): THREE.Group {
  const g = new THREE.Group();
  const shell = new THREE.Mesh(new RoundedBoxGeometry(0.5, 0.7, 0.24, cut.corner, 0.07), kit.suit);
  const pos = shell.geometry.getAttribute('position');
  const uv = shell.geometry.getAttribute('uv');
  for (let i = 0; i < pos.count; i++) {
    // Narrower and shallower towards the top, so it does not read as a box.
    const t = pos.getY(i) / 0.7 + 0.5;
    pos.setXYZ(i, pos.getX(i) * (1.04 - 0.14 * t), pos.getY(i), pos.getZ(i) * (1.08 - 0.2 * t));
    uv.setXY(i, 0.5 + (pos.getX(i) + pos.getZ(i)) * 0.8, CLEAN[0] + (0.1 + 0.8 * t) * (CLEAN[1] - CLEAN[0]));
  }
  shell.geometry.computeVertexNormals();
  g.add(shell);
  const part = (name: Swatch, size: [number, number, number], at: [number, number, number]) => {
    const m = swatch(box(...size, kit.suit), name);
    m.position.set(...at);
    g.add(m);
  };
  part('glove', [0.34, 0.3, 0.02], [0, 0.08, -0.118]);
  part('shell', [0.32, 0.28, 0.03], [0, 0.08, -0.12]);
  part('metal', [0.2, 0.09, 0.03], [0, -0.22, -0.128]);
  const band = stripe(kit, new THREE.BoxGeometry(0.32, 0.03, 0.034));
  band.position.set(0, 0.16, -0.121);
  g.add(band);
  if (cut.fittings) {
    for (const s of [-1, 1]) part('shell', [0.05, 0.3, 0.13], [s * 0.255, -0.14, 0.01]);
    part('glove', [0.16, 0.05, 0.1], [-0.08, 0.36, -0.01]);
    const antenna = swatch(cyl(0.006, 0.009, 0.16, kit.suit, 5), 'rubber');
    antenna.position.set(0.15, 0.42, -0.02);
    g.add(antenna);
  }
  return g;
}

/** Everything above the waist bearing except the head and arms; origin at the bearing. */
function upperBody(kit: SuitMaterials, cut: Cut): THREE.Group {
  const g = new THREE.Group();
  const torso = new Sleeve(
    cut,
    [
      { at: V(0, 0.52, 0.01), r: [0.13, 0.13] },
      { at: V(0, 0.46, 0), r: [0.215, 0.165] },
      { at: V(0, 0.34, 0), r: [0.245, 0.19] },
      { at: V(0, 0.18, 0), r: [0.228, 0.185] },
      { at: V(0, 0.02, 0), r: [0.186, 0.166] },
    ],
    V(1, 0, 0),
  );
  g.add(new THREE.Mesh(torso.geometry(cut.trunkRings, cut.trunk, [0.8, 0.98]), kit.suit));
  const waist = swatch(cyl(0.195, 0.195, 0.035, kit.suit, cut.trunk, true), 'metal');
  waist.position.y = 0.03;
  waist.scale.z = 0.9;
  const neck = swatch(cyl(0.142, 0.15, 0.04, kit.suit, cut.trunk), 'metal');
  neck.position.set(0, 0.52, 0.01);
  g.add(waist, neck);

  const pack = backpack(kit, cut);
  pack.position.set(0, 0.32, -0.285);
  g.add(pack);

  // Chest-mounted display and control unit, with its umbilicals round to the pack.
  const dcu = swatch(new THREE.Mesh(new RoundedBoxGeometry(0.2, 0.14, 0.08, 1, 0.016), kit.suit), 'shell');
  dcu.position.set(0, 0.27, 0.2);
  const dial = swatch(box(0.15, 0.05, 0.01, kit.suit), 'screen');
  dial.position.set(0, 0.295, 0.242);
  g.add(dcu, dial);
  if (cut.fittings) {
    for (const s of [-1, 1]) {
      const hose = new Sleeve(
        cut,
        [
          { at: V(s * 0.08, 0.25, 0.2), r: [0.014, 0.014] },
          { at: V(s * 0.18, 0.19, 0.18), r: [0.014, 0.014] },
          { at: V(s * 0.265, 0.15, 0.02), r: [0.014, 0.014] },
          { at: V(s * 0.25, 0.14, -0.2), r: [0.014, 0.014] },
        ],
        V(0, 1, 0),
      );
      g.add(swatch(new THREE.Mesh(hose.geometry(cut.hoseRings, cut.hose, CLEAN), kit.suit), s > 0 ? 'blue' : 'red'));
    }
  }
  return g;
}

/** Every part of a figure in the pose of `rig`, and the bones that would move it. */
function figureParts(kit: SuitMaterials, rig: Skeleton, spec: PoseSpec, cut: Cut): Part[] {
  const body = upperBody(kit, cut);
  body.applyMatrix4(rig.bones[TORSO]);
  const head = helmet(kit, cut);
  head.applyMatrix4(rig.bones[HEAD]);

  // Brief section joining the waist bearing to both thighs.
  const brief = new Sleeve(
    cut,
    [
      { at: V(0, 0.1, 0), r: [0.184, 0.164] },
      { at: V(0, 0, 0), r: [0.215, 0.172] },
      { at: V(0, -0.09, 0), r: [0.16, 0.14] },
      { at: V(0, -0.13, 0), r: [0.03, 0.03] },
    ],
    V(1, 0, 0),
  );
  const seat = new THREE.Mesh(brief.geometry(cut.seatRings, cut.trunk, CLEAN), kit.suit);
  seat.applyMatrix4(rig.bones[PELVIS]);

  return [
    { object: body, skin: TORSO },
    { object: head, skin: HEAD },
    { object: seat, skin: PELVIS },
    ...SIDES.flatMap((_, i) => [...leg(kit, rig, i, cut), ...arm(kit, rig, V(...spec.wrists[i]), i, cut)]),
  ];
}

/**
 * EVA astronaut in a modern planetary suit: hard upper torso, gold visor, life-support pack and
 * bearing-jointed limbs. Faces +Z and stands about 1.9 m tall with the soles at y = 0.
 *
 * - `work` leans in with both hands about 1.3-1.4 m up and 0.6 m ahead, as at a panel.
 * - `sit` has its origin on the seat surface under the hips: the soles are 0.4 m below and 0.5 m
 *   ahead, and the pack needs 0.42 m of clearance behind the origin.
 *
 * Plain meshes on two materials, or three with an `accent` colour. Pass one `kit` to several astronauts so they merge together.
 */
export function astronaut(opts: {
  pose: AstronautPose | PoseSpec;
  accent?: number;
  lowPower: boolean;
  kit?: SuitMaterials;
}): THREE.Group {
  const kit = opts.kit ?? suitMaterials(opts.accent);
  const spec = typeof opts.pose === 'string' ? POSES[opts.pose] : opts.pose;
  const rig = new Skeleton();
  rig.pose(spec);
  const g = new THREE.Group();
  for (const part of figureParts(kit, rig, spec, opts.lowPower ? CUTS.low : CUTS.plain)) g.add(part.object);
  return g;
}

// ---------------------------------------------------------------------------
// Moving figures

/** Pose in which the skin is attached to the bones: every joint about halfway through its range. */
const BIND_POSE = POSES.stand;

/** Merged geometry of a figure for each material of its kit, shared by everyone who wears that kit's cut. */
const skins = new Map<string, THREE.BufferGeometry[]>();

/** Adds the bones and weights of every vertex, for a geometry already placed in the figure. */
function attachSkin(geo: THREE.BufferGeometry, skin: Skin) {
  const pos = geo.getAttribute('position');
  const bones = new Uint8Array(pos.count * 4);
  const shares = new Float32Array(pos.count * 4);
  const p = V(0, 0, 0);
  for (let i = 0; i < pos.count; i++) {
    const weights: Weights = typeof skin === 'number' ? [[skin, 1]] : skin(p.fromBufferAttribute(pos, i));
    weights.forEach(([bone, share], k) => {
      bones[i * 4 + k] = bone;
      shares[i * 4 + k] = share;
    });
  }
  geo.setAttribute('skinIndex', new THREE.BufferAttribute(bones, 4));
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(shares, 4));
}

function skinGeometries(kit: SuitMaterials, materials: THREE.Material[], low: boolean): THREE.BufferGeometry[] {
  const key = `${low}|${materials.length}`;
  const known = skins.get(key);
  if (known) return known;
  const rig = new Skeleton();
  rig.pose(BIND_POSE);
  const pieces = materials.map((): THREE.BufferGeometry[] => []);
  for (const { object, skin } of figureParts(kit, rig, BIND_POSE, low ? CUTS.low : CUTS.fine)) {
    object.updateMatrixWorld(true);
    object.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const geo = (o.geometry as THREE.BufferGeometry).applyMatrix4(o.matrixWorld);
      if (!geo.index) geo.setIndex(Array.from({ length: geo.getAttribute('position').count }, (_, i) => i));
      attachSkin(geo, skin);
      pieces[materials.indexOf(o.material as THREE.Material)].push(geo);
    });
  }
  const merged = pieces.map((list) => mergeGeometries(list));
  skins.set(key, merged);
  return merged;
}

/**
 * An astronaut who can take a new pose every frame: one skinned mesh per material over a shared
 * skeleton. Give moving figures a kit of their own, because one material on both plain and skinned
 * meshes makes the renderer switch programs back and forth.
 */
export class PosedAstronaut {
  readonly object = new THREE.Group();
  private readonly rig = new Skeleton();

  constructor(kit: SuitMaterials, lowPower: boolean) {
    const materials = [kit.suit, kit.visor, ...(kit.accent ? [kit.accent] : [])];
    this.rig.pose(BIND_POSE);
    // The bones live in the frame of the figure, outside the scene graph.
    const bones = this.rig.bones.map((matrix) => {
      const bone = new THREE.Bone();
      bone.matrixWorld = matrix;
      return bone;
    });
    const skeleton = new THREE.Skeleton(bones);
    const meshes = skinGeometries(kit, materials, lowPower).map((geo, i) => {
      const mesh = new THREE.SkinnedMesh(geo, materials[i]);
      mesh.bindMode = THREE.DetachedBindMode;
      mesh.bind(skeleton, new THREE.Matrix4());
      mesh.boundingSphere = new THREE.Sphere(V(0, 1, 0), 1.5);
      return mesh;
    });
    this.object.add(...meshes);
  }

  pose(spec: PoseSpec) {
    this.rig.pose(spec);
  }
}
