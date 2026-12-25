import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { LAMP_GLSL, LAMP_UNIFORMS, lampLighting } from './materials';
import { hash3, mulberry32 } from './noise';
import type { CraterInfo, PathSegment, Site, Terrain } from './terrain';
import { GROUND_VERTEX_GLSL, SURFACE_GLSL } from './terrain/shading';
import { FINEST_QUAD } from './terrain/tiles';

/**
 * Rock populations, one candidate per grid cell. Small rocks are only drawn near the camera and big
 * ones far out, so the ground looks equally littered from any distance at a constant cost.
 */
const CLASSES = [
  { cell: 0.55, min: 0.014, max: 0.06, chance: 0.2, facets: 1 },
  { cell: 1.7, min: 0.045, max: 0.2, chance: 0.18, facets: 1 },
  { cell: 5.5, min: 0.14, max: 0.6, chance: 0.15, facets: 2 },
  { cell: 18, min: 0.45, max: 1.9, chance: 0.11, facets: 3 },
  { cell: 62, min: 1.2, max: 5, chance: 0.09, facets: 6 },
];
/** Cells drawn on each side of the camera. */
const REACH = 27;
const VARIANTS = 2;
const CAPACITY = 900;
/** Spatial hash for the crater rims that shed blocks. */
const BUCKET = 250;

const LIMIT = 3400;

/**
 * A fractured block: a sphere cut back to random planes, then dented. Normals follow the cutting
 * planes, so facets stay flat and only their edges are rounded.
 */
function rockGeometry(facets: number, seed: number): THREE.BufferGeometry {
  const rand = mulberry32(seed);
  const planes = Array.from({ length: 17 }, (_, i) => {
    // Evenly spread directions (golden spiral), jittered, so no side is left as a bare sphere.
    const y = 1 - (2 * (i + 0.5)) / 17;
    const a = i * 2.39996 + rand() * 1.1;
    const r = Math.sqrt(1 - y * y);
    const n = new THREE.Vector3(Math.cos(a) * r + (rand() - 0.5) * 0.5, y + (rand() - 0.5) * 0.5, Math.sin(a) * r + (rand() - 0.5) * 0.5);
    return { n: n.normalize(), d: 0.6 + rand() * 0.36 };
  });
  const base = new THREE.IcosahedronGeometry(1, facets);
  base.deleteAttribute('uv');
  base.deleteAttribute('normal');
  const geo = mergeVertices(base, 1e-4);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const normals = new Float32Array(pos.count * 3);
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    const cuts = planes.map((p) => (v.dot(p.n) > 0.05 ? p.d / v.dot(p.n) : Infinity));
    const near = Math.min(...cuts);
    n.set(0, 0, 0);
    planes.forEach((p, k) => n.addScaledVector(p.n, Math.exp(-(cuts[k] - near) * 26)));
    n.addScaledVector(v, 0.12).normalize();
    const pit = hash3(Math.round(v.x * 3.2), Math.round(v.y * 3.2), Math.round(v.z * 3.2) + seed);
    const grit = hash3(Math.round(v.x * 90), Math.round(v.y * 90), Math.round(v.z * 90) + seed);
    const r = near * (0.955 + 0.045 * pit + 0.03 * grit);
    pos.setXYZ(i, v.x * r, v.y * r, v.z * r);
    n.toArray(normals, i * 3);
  }
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  return geo;
}

const VERTEX_PARS = /* glsl */ `
attribute vec4 aPlace;
attribute vec4 aShape;
uniform float uSunTan;
uniform vec3 uEye;
uniform float uRatio;
uniform float uMapOffset;
${GROUND_VERTEX_GLSL}
vec3 rockVertex(vec3 p, out float shown) {
  float dist = length(vec3(aPlace.xy - uEye.xz, uEye.y));
  shown = 1.0 - smoothstep(0.78, 0.97, length(aPlace.xy - uEye.xz) / uRange);
  p *= aShape.xyz * shown;
  float c = cos(aPlace.z);
  float s = sin(aPlace.z);
  p.xz = mat2(c, -s, s, c) * p.xz;
  // Stand on the ground as drawn at this distance, not on the exact one.
  float level = max(0.0, ceil(log2(dist / (${FINEST_QUAD} * uRatio)))) + uMapOffset;
  float ground = groundHeight(aPlace.xy, int(min(level, float(LEVELS - 1))));
  return vec3(aPlace.x + p.x, ground + p.y + aPlace.w * shown, aPlace.y + p.z);
}`;

/** Instanced rocks that follow the camera, standing on the GPU height maps and lit like the soil. */
export class BoulderField {
  readonly group = new THREE.Group();
  private readonly classes: {
    spec: (typeof CLASSES)[number];
    meshes: { geo: THREE.InstancedBufferGeometry; place: THREE.InstancedBufferAttribute; shape: THREE.InstancedBufferAttribute }[];
    cx: number;
    cz: number;
  }[] = [];
  private readonly rims = new Map<number, CraterInfo[]>();
  private fraction = 1;
  private next = 0;

  constructor(
    terrain: Terrain,
    private readonly seed: number,
    private readonly sites: Site[],
    private readonly paths: PathSegment[],
    namedRims: CraterInfo[],
  ) {
    for (const c of [...terrain.listCraters(LIMIT, 7, 160).filter((k) => k.fresh > 0.66), ...namedRims]) this.indexRim(c);

    CLASSES.forEach((spec, i) => {
      const uniforms = { ...terrain.uniforms, uRange: { value: REACH * spec.cell } };
      const material = rockMaterial(uniforms, terrain.defines);
      const depth = rockDepthMaterial(uniforms, terrain.defines);
      const meshes = Array.from({ length: VARIANTS }, (_, v) => {
        const source = rockGeometry(spec.facets, 900 + i * 10 + v);
        const geo = new THREE.InstancedBufferGeometry();
        geo.setIndex(source.index);
        geo.setAttribute('position', source.getAttribute('position'));
        geo.setAttribute('normal', source.getAttribute('normal'));
        const place = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY * 4), 4).setUsage(THREE.DynamicDrawUsage);
        const shape = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY * 4), 4).setUsage(THREE.DynamicDrawUsage);
        geo.setAttribute('aPlace', place);
        geo.setAttribute('aShape', shape);
        geo.instanceCount = 0;
        const mesh = new THREE.Mesh(geo, material);
        mesh.customDepthMaterial = depth;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        mesh.name = `rocks-${i}-${v}`;
        this.group.add(mesh);
        return { geo, place, shape };
      });
      this.classes.push({ spec, meshes, cx: NaN, cz: NaN });
    });
  }

  /** Draw only a fraction of the rocks (quality tiers). */
  setFraction(f: number) {
    this.fraction = THREE.MathUtils.clamp(f, 0, 1);
    for (const c of this.classes) c.cx = NaN;
  }

  /** Only rocks big enough to register in a shadow map with this texel size cast into it. */
  setShadowTexel(texel: number) {
    this.group.children.forEach((mesh, i) => {
      const spec = CLASSES[Math.floor(i / VARIANTS)];
      mesh.castShadow = spec.max > texel * 3;
    });
  }

  get count() {
    let n = 0;
    for (const c of this.classes) for (const m of c.meshes) n += m.geo.instanceCount;
    return n;
  }

  /** Refills populations whose window has moved: at most one per frame, or all of them after a cut. */
  update(x: number, z: number, all = false): boolean {
    let changed = false;
    for (let i = 0; i < this.classes.length; i++) {
      const c = this.classes[(this.next + i) % this.classes.length];
      const cx = Math.round(x / c.spec.cell);
      const cz = Math.round(z / c.spec.cell);
      if (Math.abs(cx - c.cx) < 2 && Math.abs(cz - c.cz) < 2) continue;
      this.fill(c, cx, cz);
      changed = true;
      if (!all) {
        this.next = (this.next + i + 1) % this.classes.length;
        break;
      }
    }
    return changed;
  }

  private fill(c: (typeof this.classes)[number], cx: number, cz: number) {
    const { spec, meshes } = c;
    c.cx = cx;
    c.cz = cz;
    const salt = this.seed + Math.round(spec.cell * 10);
    const counts = meshes.map(() => 0);
    for (let j = -REACH; j <= REACH; j++) {
      for (let i = -REACH; i <= REACH; i++) {
        if (i * i + j * j > REACH * REACH) continue;
        const gx = cx + i;
        const gz = cz + j;
        const pick = hash3(gx, gz, salt) / this.fraction;
        if (pick > 1) continue;
        const x = (gx + hash3(gx, gz, salt + 1)) * spec.cell;
        const z = (gz + hash3(gx, gz, salt + 2)) * spec.cell;
        if (pick > this.density(x, z, spec.chance) || this.blocked(x, z, spec.max * 7)) continue;
        const u = hash3(gx, gz, salt + 3);
        // Steep power law: the biggest rocks of a class are rare.
        const size = Math.min(spec.max, spec.min * Math.pow(1 - u * 0.985, -0.45));
        const v = Math.floor(hash3(gx, gz, salt + 4) * VARIANTS);
        const n = counts[v];
        if (n >= CAPACITY) continue;
        counts[v]++;
        const a = hash3(gx, gz, salt + 5);
        const b = hash3(gx, gz, salt + 6);
        const tall = size * (0.5 + 0.3 * b);
        // Flattened, elongated and partly buried, as impact fragments are.
        meshes[v].place.setXYZW(n, x, z, a * Math.PI * 2, tall * (0.25 + 0.35 * a));
        meshes[v].shape.setXYZW(n, size * (0.85 + 0.45 * a), tall, size * (0.65 + 0.25 * b), 0.17 + 0.07 * b);
      }
    }
    meshes.forEach((m, v) => {
      m.geo.instanceCount = counts[v];
      for (const attr of [m.place, m.shape]) {
        attr.clearUpdateRanges();
        attr.addUpdateRange(0, counts[v] * 4);
        attr.needsUpdate = true;
      }
    });
  }

  private density(x: number, z: number, chance: number): number {
    // Loose clusters on the open plain.
    const patch = hash3(Math.floor(x / 23), Math.floor(z / 23), this.seed);
    let d = chance * (patch > 0.7 ? 1.5 : 0.28);
    const bucket = this.rims.get(rimKey(Math.floor(x / BUCKET), Math.floor(z / BUCKET)));
    if (bucket) {
      for (const c of bucket) {
        const q = Math.hypot(x - c.x, z - c.z) / c.radius;
        if (q < 2.3) d += chance * 5 * c.fresh * Math.exp(-(((q - 1) / (q < 1 ? 0.3 : 0.45)) ** 2));
      }
    }
    return Math.min(0.9, d);
  }

  /** Sites are cleared of rocks, and big blocks are kept well out of the way of the hardware. */
  private blocked(x: number, z: number, margin: number): boolean {
    if (Math.abs(x) > LIMIT * 2 || Math.abs(z) > LIMIT * 2) return true;
    for (const s of this.sites) {
      const r = s.flat * 1.15 + 1.5 + margin;
      if ((x - s.x) ** 2 + (z - s.z) ** 2 < r * r) return true;
    }
    for (const p of this.paths) {
      const ax = p.x2 - p.x1;
      const az = p.z2 - p.z1;
      const len = Math.hypot(ax, az);
      const t = ((x - p.x1) * ax + (z - p.z1) * az) / (len * len);
      if (t > 0 && t < 1 && Math.abs((x - p.x1) * az - (z - p.z1) * ax) / len < 7) return true;
    }
    return false;
  }

  private indexRim(c: CraterInfo) {
    const reach = c.radius * 2.3;
    for (let bz = Math.floor((c.z - reach) / BUCKET); bz <= Math.floor((c.z + reach) / BUCKET); bz++) {
      for (let bx = Math.floor((c.x - reach) / BUCKET); bx <= Math.floor((c.x + reach) / BUCKET); bx++) {
        const key = rimKey(bx, bz);
        const list = this.rims.get(key);
        if (list) list.push(c);
        else this.rims.set(key, [c]);
      }
    }
  }
}

const rimKey = (bx: number, bz: number) => (bx + 512) * 1024 + bz + 512;

function rockMaterial(uniforms: Record<string, THREE.IUniform>, defines: Record<string, number>) {
  const m = new THREE.MeshLambertMaterial();
  m.defines = { ...defines };
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, LAMP_UNIFORMS);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uRange;
varying float vSun;
varying vec4 vRock;
varying vec3 vRockN;
varying vec3 vWPos;
${VERTEX_PARS}
${SURFACE_GLSL}`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        `vec3 objectNormal = normalize(normal / aShape.xyz);
{
  float c = cos(aPlace.z);
  float s = sin(aPlace.z);
  objectNormal.xz = mat2(c, -s, s, c) * objectNormal.xz;
}
vRockN = objectNormal;`,
      )
      .replace(
        '#include <begin_vertex>',
        `float shown;
vec3 transformed = rockVertex(position, shown);
vRock = vec4(position * aShape.xyz * 1.7 + aPlace.x, aShape.w);
vWPos = transformed;
{
  // Coarse horizon, so a rock is not shaded by the hollow it sits in.
  vec2 texel = vec2(1.2, 0.0);
  vSun = sunAbove(surfaceAt(aPlace.xy, texel.xy, texel.yx).b, 0.004);
}`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform sampler2D uTile;
uniform vec3 uSunDirW;
varying float vSun;
varying vec4 vRock;
varying vec3 vRockN;
varying vec3 vWPos;
${LAMP_GLSL}`,
      )
      .replace(
        '#include <map_fragment>',
        `vec3 rkN = normalize(vRockN);
{
  vec3 w = pow(abs(rkN), vec3(4.0));
  w /= w.x + w.y + w.z;
  vec3 a = texture2D(uTile, vRock.zy).rgb;
  vec3 b = texture2D(uTile, vRock.xz).rgb;
  vec3 c = texture2D(uTile, vRock.xy).rgb;
  a.xy = a.xy * 2.0 - 1.0;
  b.xy = b.xy * 2.0 - 1.0;
  c.xy = c.xy * 2.0 - 1.0;
  rkN = normalize(rkN - 0.8 * (vec3(0.0, a.y, a.x) * w.x + vec3(b.x, 0.0, b.y) * w.y + vec3(c.x, c.y, 0.0) * w.z));
  float grain = a.z * w.x + b.z * w.y + c.z * w.z - 0.5;
  // Fines settle on upward faces.
  float albedo = mix(vRock.w, 0.145, smoothstep(0.45, 0.9, rkN.y) * 0.8);
  diffuseColor.rgb = albedo * (1.0 + grain * 1.2) * vec3(1.02, 1.0, 0.955);
}`,
      )
      .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(rkN, 0.0)).xyz);')
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
reflectedLight.directDiffuse *= vSun;
// Sunlit ground around a rock lights its back. In shade there is none, and it must not outshine the ground.
reflectedLight.indirectDiffuse *= clamp(1.35 - mix(0.6, 1.7, vSun) * dot(rkN.xz, normalize(uSunDirW.xz)), 0.35, mix(1.05, 2.6, vSun));
${lampLighting('vWPos')}`,
      );
  };
  return m;
}

function rockDepthMaterial(uniforms: Record<string, THREE.IUniform>, defines: Record<string, number>) {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  m.defines = { ...defines };
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float uRange;\n${VERTEX_PARS}`)
      .replace('#include <begin_vertex>', 'float shown;\nvec3 transformed = rockVertex(position, shown);');
  };
  return m;
}
