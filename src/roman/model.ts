/**
 * Loading and indexing the Roman model for the explorer.
 *
 * The .glb comes out of scripts/roman (npm run roman:glb). Every mesh carries
 * `userData.subsystem` and `userData.part` extras; the parts that fold for
 * launch carry `deploy_axis` and `stowed_deg`, with their origin already on
 * the hinge. glTF is Y-up, so the observatory's long axis is +Y here, from the
 * launch adapter at y = 0 to the aperture cover's rim at y ≈ 12.70, and the
 * sun side (Blender −Y) is +Z.
 */
import * as THREE from 'three';
import { isLite } from '../lite';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';

export const MODEL_URL = `${import.meta.env.BASE_URL}models/roman.glb`;
export const LENGTH = 12.7;

export interface Deployable {
  node: THREE.Object3D;
  axis: 'x' | 'y' | 'z';
  /** Radians, from the deployed pose as built. */
  stowed: number;
  base: number;
}

export interface RomanModel {
  root: THREE.Object3D;
  meshes: THREE.Mesh[];
  bySubsystem: Map<string, THREE.Mesh[]>;
  byPart: Map<string, THREE.Mesh>;
  deployables: Deployable[];
  /** Parent pivot of the aperture cover; its origin is the cover's base. */
  dac: THREE.Object3D | null;
  detectors: THREE.Mesh[];
  /** Uniforms shared by every detector's sky projection. */
  sky: { map: { value: THREE.Texture | null }; vp: { value: THREE.Matrix4 }; gain: { value: number } };
}

export const subsystemOf = (o: THREE.Object3D | null): string | null => {
  for (let n = o; n; n = n.parent) if (typeof n.userData?.subsystem === 'string') return n.userData.subsystem;
  return null;
};
export const partOf = (o: THREE.Object3D | null): string | null => {
  for (let n = o; n; n = n.parent) if (typeof n.userData?.part === 'string') return n.userData.part;
  return null;
};

/* ------------------------------------------------------------ materials -- */

/**
 * The .glb carries flat PBR colours only — every texture in the Blender pass is
 * procedural, and glTF drops procedural textures — so each material is
 * re-authored here by name. Standard, not Physical: the anisotropic and
 * clearcoat variants compile to far heavier shaders that ANGLE-on-Metal builds
 * slowly and phones pay for every frame.
 */
/**
 * Near-black cells with rounded corners on a red-orange substrate, as NASA's
 * integration photos show the Solar Array Sun Shield — the grid of orange
 * lines is what makes it read as Roman's array rather than anyone's.
 */
function solarCells(): THREE.Texture {
  // 3,902 cells over six panels is ~650 each: 13 x 12 cells, repeated 2 x 2.
  // Thin warm gaps of substrate between near-black cells with a blue sheen:
  // at viewing distance the array reads as dark glass, not a grid.
  const S = 1024, cols = 13, rows = 12, gap = 5;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  g.fillStyle = '#5a2a16';
  g.fillRect(0, 0, S, S);
  const cw = (S - gap) / cols, ch = (S - gap) / rows;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const px = gap + x * cw, py = gap + y * ch;
      const grad = g.createLinearGradient(px, py, px + cw, py + ch);
      const v = 12 + ((x * 7 + y * 5) % 5);
      grad.addColorStop(0, `rgb(${v + 12},${v + 22},${v + 62})`);
      grad.addColorStop(1, `rgb(${v + 4},${v + 10},${v + 38})`);
      g.fillStyle = grad;
      g.beginPath();
      g.roundRect(px, py, cw - gap, ch - gap, 6);
      g.fill();
      // The cell's busbars: two faint silver lines.
      g.fillStyle = 'rgba(150,158,170,0.18)';
      g.fillRect(px + (cw - gap) * 0.33, py + 4, 1.5, ch - gap - 8);
      g.fillRect(px + (cw - gap) * 0.66, py + 4, 1.5, ch - gap - 8);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(2, 2);
  return t;
}

/** The crumpled-foil texture (scripts/roman/make_textures.py): normal x and y in R and G, roughness in B. */
let mliTex: THREE.Texture | null = null;
function mliTexture(): THREE.Texture {
  if (mliTex) return mliTex;
  mliTex = new THREE.TextureLoader().load(`${import.meta.env.BASE_URL}models/tex/mli.webp`);
  mliTex.wrapS = mliTex.wrapT = THREE.RepeatWrapping;
  mliTex.colorSpace = THREE.NoColorSpace;
  mliTex.anisotropy = 8;
  return mliTex;
}

interface BlanketOpts {
  /** Metres per tile of crumpled foil. */
  tile: number;
  /** How far the facets tip the surface. */
  crinkle: number;
  /** Metres between quilting seams. */
  seam: number;
  /** A lining of another colour on the faces that look inward (the barrel's black interior). */
  inner?: { color: number; rough: number; metal: number };
}

/**
 * Multi-layer insulation: crumpled foil, quilted in panels and taped at the
 * seams. The foil is mapped by position, three ways, at a fixed size in
 * metres, so a 4 m panel and a 10 cm bracket crinkle alike whatever their
 * UVs; each facet tips the surface and carries its own roughness, so the
 * Sun breaks into the glitter real blankets have. `uObjScale` (set per
 * mesh) turns the part's own units into metres.
 *
 * With `inner`, faces whose normal points at the part's own axis (judged in
 * its local space, so it still holds in the exploded view) take the lining's
 * colour instead: a cutaway can lift that off black while it is cut.
 */
function blanket(m: THREE.MeshStandardMaterial, o: BlanketOpts) {
  const inner = o.inner ? new THREE.Color(o.inner.color) : null;
  if (inner) { m.userData.inner = inner; m.userData.innerBase = inner.clone(); }
  const scale = new THREE.Vector3(1, 1, 1);
  m.userData.objScale = scale;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uMli = { value: mliTexture() };
    sh.uniforms.uObjScale = { value: scale };
    if (inner) sh.uniforms.uInner = { value: inner };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uObjScale;\nvarying vec3 vBPos;\nvarying vec3 vBNrm;\nvarying float vInner;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vBPos = transformed * uObjScale;
        vBNrm = objectNormal / uObjScale;
        vInner = dot(objectNormal.xz, transformed.xz) < 0.0 ? 1.0 : 0.0;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform mat3 normalMatrix;
        uniform sampler2D uMli;
        ${inner ? 'uniform vec3 uInner;' : ''}
        varying vec3 vBPos;
        varying vec3 vBNrm;
        varying float vInner;
        // A raised seam: the slope of a narrow ridge on each line of a grid.
        float seamSlope(float x, float pitch) {
          float s = (fract(x / pitch + 0.5) - 0.5) * pitch;
          const float w = 0.012;
          return s / w * exp(-s * s / (2.0 * w * w));
        }
        float seamOn(float x, float pitch) {
          float s = (fract(x / pitch + 0.5) - 0.5) * pitch;
          return exp(-s * s / (2.0 * 0.012 * 0.012));
        }`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          vec3 n0 = normalize(vBNrm);
          vec3 w = pow(abs(n0), vec3(4.0));
          w /= dot(w, vec3(1.0));
          vec3 p = vBPos / ${o.tile.toFixed(3)};
          vec4 tx = texture2D(uMli, p.zy), ty = texture2D(uMli, p.xz + 0.37), tz = texture2D(uMli, p.xy + 0.71);
          vec2 dx = tx.rg * 2.0 - 1.0, dy = ty.rg * 2.0 - 1.0, dz = tz.rg * 2.0 - 1.0;
          vec3 d = w.x * vec3(0.0, dx.y, dx.x) + w.y * vec3(dy.x, 0.0, dy.y) + w.z * vec3(dz.x, dz.y, 0.0);
          // Seams run along the face, not through it.
          const float P = ${o.seam.toFixed(3)};
          vec3 sl = vec3(seamSlope(vBPos.x, P), seamSlope(vBPos.y, P), seamSlope(vBPos.z, P)) * (1.0 - w);
          vec3 on = vec3(seamOn(vBPos.x, P), seamOn(vBPos.y, P), seamOn(vBPos.z, P)) * (1.0 - w);
          float seam = clamp(max(on.x, max(on.y, on.z)), 0.0, 1.0);
          vec3 nObj = normalize(n0 + d * ${o.crinkle.toFixed(3)} + sl * 0.1);
          normal = normalize(normalMatrix * nObj);
          #ifdef DOUBLE_SIDED
            normal *= faceDirection;
          #endif
          float r = w.x * tx.b + w.y * ty.b + w.z * tz.b;
          // Each facet's own roughness, as much as the foil is crinkled.
          roughnessFactor = clamp(roughnessFactor * mix(1.0, 0.45 + r * 1.6, ${Math.min(1, o.crinkle * 2.5).toFixed(3)}) + seam * 0.35, 0.04, 1.0);
          // Seam tape: a duller, slightly darker strip.
          diffuseColor.rgb *= 1.0 - seam * 0.35;
          metalnessFactor *= 1.0 - seam * 0.3;
          ${inner ? `if (vInner > 0.5) {
            diffuseColor.rgb = uInner;
            metalnessFactor = ${o.inner!.metal.toFixed(3)};
            roughnessFactor = ${o.inner!.rough.toFixed(3)};
            normal = normalize(vNormal) * faceDirection;
          }` : ''}
        }`);
  };
  m.customProgramCacheKey = () => `roman-blanket-${o.tile}-${o.crinkle}-${o.seam}-${o.inner?.color ?? 'none'}-${o.inner?.rough ?? ''}`;
  return m;
}

/**
 * Shader patches by material name. Material.clone() does not carry
 * onBeforeCompile across, and every mesh gets its own clone, so patches are
 * re-applied to each clone from here.
 */
const PATCHES = new Map<string, (m: THREE.MeshStandardMaterial) => void>();

function author(src: THREE.Material, sky: RomanModel['sky']): THREE.Material {
  const name = src.name;
  const std = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({ name, ...o });
  switch (name) {
    // Silver-grey, low-sheen crinkled MLI: the barrel, bus and instruments.
    // Roman's flight blankets are silver, not the gold of the Blender source:
    // nasa.gov/wp-content/uploads/2025/02/dac-group-photo.jpg (barrel, visor),
    // nasa.gov/missions/roman-space-telescope/nasa-installs-key-sunblock-shield-on-roman-space-telescope/
    // (bus, lower sun shade). Recorded in roman_dims.py CORRECTIONS.
    case 'MLI_Silver':
    case 'MLI_Gold':
      PATCHES.set(name, (m) => blanket(m, { tile: 1.6, crinkle: 0.3, seam: 1.15 }));
      return std({ color: 0xd2d4d8, metalness: 0.92, roughness: 0.3 });
    case 'MLI_Barrel':
      PATCHES.set(name, (m) => blanket(m, { tile: 1.1, crinkle: 0.13, seam: 1.7, inner: { color: 0x060607, rough: 0.92, metal: 0 } }));
      return std({ color: 0xc8cacd, metalness: 0.9, roughness: 0.32 });
    case 'Visor':
      PATCHES.set(name, (m) => blanket(m, { tile: 1.2, crinkle: 0.1, seam: 2.3, inner: { color: 0x040405, rough: 0.18, metal: 0.1 } }));
      return std({ color: 0xd6d8db, metalness: 0.88, roughness: 0.3 });
    case 'HGA_Carbon':
      return std({ color: 0x2b2d31, metalness: 0.2, roughness: 0.62 });
    case 'Filter':
      return std({ color: 0x33445a, metalness: 0.4, roughness: 0.06, envMapIntensity: 1.6 });
    case 'Mirror':
      return std({ color: 0xf3f1ea, metalness: 1, roughness: 0.035 });
    case 'SolarArray':
      // Cover glass over the cells: a clean specular sheen on dark blue.
      return std({ map: solarCells(), metalness: 0.35, roughness: 0.16, envMapIntensity: 1.7 });
    case 'Baffle_Black':
      return std({ color: 0x050506, metalness: 0, roughness: 0.95 });
    case 'Composite':
      // Carbon-fibre tube and panel: near-black with a resin sheen.
      return std({ color: 0x1d2024, metalness: 0.3, roughness: 0.38 });
    case 'Structure_White':
      return std({ color: 0xc2c4c7, metalness: 0, roughness: 0.55 });
    case 'Radiator':
      // White radiator paint: diffuse, bright, barely glossy.
      return std({ color: 0xe4e5e7, metalness: 0, roughness: 0.5 });
    case 'ULE_Glass':
      return std({ color: 0xb9c0c5, metalness: 0.05, roughness: 0.32 });
    case 'Detector': {
      const m = std({ color: 0x1b1330, metalness: 0.5, roughness: 0.24, emissive: 0xffffff, emissiveIntensity: 1 });
      // Paint the sky onto the chips as the focal-plane shot's camera saw it,
      // so the footprint drawn over the star field and the physical detectors
      // are the same pixels as the view pulls back.
      m.onBeforeCompile = (sh) => {
        sh.uniforms.uSky = sky.map;
        sh.uniforms.uSkyVP = sky.vp;
        sh.uniforms.uSkyGain = sky.gain;
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', '#include <common>\nuniform mat4 uSkyVP;\nvarying vec4 vSkyClip;\nvarying float vSkyTop;')
          .replace('#include <project_vertex>', '#include <project_vertex>\nvSkyClip = uSkyVP * modelMatrix * vec4(transformed, 1.0);\nvSkyTop = objectNormal.y > 0.5 ? 1.0 : 0.0;');
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', '#include <common>\nuniform sampler2D uSky;\nuniform float uSkyGain;\nvarying vec4 vSkyClip;\nvarying float vSkyTop;')
          .replace('#include <emissivemap_fragment>',
            'vec2 skyUv = vSkyClip.xy / vSkyClip.w * 0.5 + 0.5;\n' +
            '// Only the light-sensitive top face carries the image; the sides stay dark.\n' +
            'totalEmissiveRadiance = uSkyGain > 0.0 ? texture2D(uSky, skyUv).rgb * uSkyGain * vSkyTop : vec3(0.0);');
      };
      m.customProgramCacheKey = () => 'roman-detector-sky';
      return m;
    }
    default:
      return src;
  }
}

/* --------------------------------------------------------------- loading -- */

let cached: Promise<RomanModel> | null = null;

export function loadRomanModel(): Promise<RomanModel> {
  cached ??= Promise.all([
    import('three/examples/jsm/loaders/GLTFLoader.js'),
    import('three/examples/jsm/loaders/DRACOLoader.js'),
  ]).then(([{ GLTFLoader }, { DRACOLoader }]) => {
    // Draco quantises inside the codec and decodes back to each part's own
    // coordinates, so hinge pivots and the local-space shaders stay exact —
    // unlike meshopt quantisation, which rewrites node transforms.
    const draco = new DRACOLoader().setDecoderPath(`${import.meta.env.BASE_URL}draco/`);
    draco.setDecoderConfig({ type: 'wasm' });
    if (isLite) draco.setWorkerLimit(2);
    // The model itself is cached. Its decoder workers and blob URL are
    // needed only for this one load, including a failed attempt.
    return new GLTFLoader().setDRACOLoader(draco).loadAsync(MODEL_URL).finally(() => draco.dispose());
  }).then(index);
  cached.catch(() => { cached = null; });
  return cached;
}

function index(gltf: GLTF): RomanModel {
  const root = gltf.scene;
  root.updateMatrixWorld(true);

  const sky: RomanModel['sky'] = {
    map: { value: null }, vp: { value: new THREE.Matrix4() }, gain: { value: 0 },
  };
  const shared = new Map<string, THREE.Material>();
  const meshes: THREE.Mesh[] = [];
  const bySubsystem = new Map<string, THREE.Mesh[]>();
  const byPart = new Map<string, THREE.Mesh>();
  const deployables: Deployable[] = [];
  const detectors: THREE.Mesh[] = [];
  let dac: THREE.Object3D | null = null;

  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const src = mesh.material as THREE.Material;
    if (!shared.has(src.name)) shared.set(src.name, author(src, sky));
    const base = shared.get(src.name)!;
    // Detectors share one program and one set of uniforms; everything else
    // gets its own copy so selection can dim and cut parts independently.
    if (src.name === 'Detector') mesh.material = base;
    else {
      const m = base.clone() as THREE.MeshStandardMaterial;
      PATCHES.get(src.name)?.(m);
      // Blankets map their foil in metres: the part's own scale, as built.
      if (m.userData.objScale) mesh.getWorldScale(m.userData.objScale as THREE.Vector3);
      // The element wheel is a lightweight metal disc, not painted structure.
      if (mesh.userData.part === 'WFI.ElementWheel') { m.color.set(0x5b5e63); m.metalness = 0.8; m.roughness = 0.34; }
      mesh.material = m;
    }
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.userData.basePosition = mesh.position.clone();
    meshes.push(mesh);

    const sub = subsystemOf(mesh) ?? 'unknown';
    if (!bySubsystem.has(sub)) bySubsystem.set(sub, []);
    bySubsystem.get(sub)!.push(mesh);
    const part = partOf(mesh);
    if (part) byPart.set(part, mesh);
    if (part?.startsWith('WFI.H4RG')) detectors.push(mesh);
    if (sub === 'TEL.DeployableApertureCover' && !dac && mesh.parent) dac = mesh.parent;

    const ax = mesh.userData.deploy_axis as string | undefined;
    if (ax) {
      // Blender Z-up to glTF Y-up is a proper rotation: Z becomes Y, X stays.
      const axis = ax === 'Z' ? 'y' : ax === 'X' ? 'x' : 'z';
      deployables.push({
        node: mesh, axis, base: mesh.rotation[axis],
        stowed: THREE.MathUtils.degToRad(Number(mesh.userData.stowed_deg) || 0),
      });
    }
  });
  if (dac) (dac as THREE.Object3D).userData.basePosition = (dac as THREE.Object3D).position.clone();
  return { root, meshes, bySubsystem, byPart, deployables, dac, detectors, sky };
}

/** Exact world-space bounds of a set of meshes. */
export function boundsOf(meshes: THREE.Object3D[], out = new THREE.Box3()): THREE.Box3 {
  out.makeEmpty();
  const b = new THREE.Box3();
  for (const m of meshes) {
    m.updateWorldMatrix(true, false);
    out.union(b.setFromObject(m, true));
  }
  return out;
}
