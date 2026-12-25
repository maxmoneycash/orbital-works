import * as THREE from 'three';
import type { MoonAsset } from '../data/types';
import { phaseColor } from '../data';
import type { ProgressFn, Slicer } from './async';
import { CLEARING, Touchdown } from './landing';
import {
  HOLOGRAM_GLSL,
  hologramMaterial,
  hologramUniforms,
  LAMP_GLSL,
  LAMP_UNIFORMS,
  lampLighting,
  type HologramUniforms,
} from './materials';
import { buildModel, SITES, type BuiltModel, type ModelContext } from './models';
import { SiteMarker } from './marker';
import { paintStarshipTextures } from './models/tex-starship';
import type { Terrain } from './terrain';
import { REGOLITH_GLSL } from './terrain/shading';
import { SUN_GATE_GLSL, type SunGateUniforms } from './terrain/sun-gate';
import { paintPadTexture } from './textures';

export type VisualState = 'hidden' | 'ghost' | 'solid';

/** How a solid asset gets here. */
type Arrival =
  /** It is simply there. */
  | 'none'
  /** Its hologram stands, if holograms are on, until the build begins. */
  | 'waiting'
  /** Built up from the ground. */
  | 'building'
  /** Flown in: the way down, the touchdown and the last of the dust. */
  | 'landing';

interface TintedMaterial {
  m: THREE.MeshStandardMaterial;
  emissive: THREE.Color;
  intensity: number;
  /** True when the material has no emissive of its own, so the highlight needs intensity ≥ 1 to show. */
  dark: boolean;
}

/** A material that a hologram replaces, and what it is like when it draws no hologram itself. */
interface Skin {
  m: THREE.MeshStandardMaterial;
  side: THREE.Side;
  transparent: boolean;
  forceSinglePass: boolean;
}

/** Something that only makes sense on or around the real hardware. */
interface Decor {
  object: THREE.Object3D;
  /** Marks and pads on the ground; the rest are lights, which come on once the asset is finished. */
  ground: boolean;
  /** Belongs to a landing vehicle, or to what it unloads, and is not there before. */
  aboard: boolean;
  cargo: boolean;
}

/** Shared by every lit material of one asset. */
interface AssetUniforms extends SunGateUniforms, HologramUniforms {
  uSunDirW: { value: THREE.Vector3 };
  /** Darkens assets that do not match the current search. */
  uAssetDim: { value: number };
  /** World height up to which the asset has been assembled. */
  uAssetBuild: { value: number };
}

interface Entry {
  data: MoonAsset;
  root: THREE.Group;
  model: BuiltModel;
  meshes: THREE.Mesh[];
  pickables: THREE.Mesh[];
  original: Map<THREE.Mesh, THREE.Material | THREE.Material[]>;
  casts: Map<THREE.Mesh, boolean>;
  /** Parts with holes in their texture, and the plainer shadow that they cast while they are being built. */
  cutouts: Map<THREE.Mesh, BuildShadow>;
  /** Height of the finished hardware above the origin of the site. */
  top: number;
  skins: Skin[];
  decor: Decor[];
  /** Materials of the ground decor, which fades in, and their opacity. */
  marks: { m: THREE.Material; opacity: number; cargo: boolean }[];
  stdMats: TintedMaterial[];
  uniforms: AssetUniforms;
  /** The same for what a lander unloads, which is built up on its own after the landing. */
  cargo: AssetUniforms;
  ghost: THREE.ShaderMaterial;
  marker: SiteMarker;
  touchdown: Touchdown | null;
  /** Somebody is flying it (src/land). */
  piloted: boolean;
  state: VisualState;
  arrival: Arrival;
  /** Seconds since it came, touched down or its build began; negative while that is still to come. */
  clock: number;
  /** The arrival began after the last frame, so it can still be staged. */
  fresh: boolean;
  /** The arrival is timed for a camera on its way. */
  staged: boolean;
  /** A hologram stood here before the asset did. */
  projected: boolean;
  /** How far the ground decor has faded in. */
  laid: number;
  highlight: number;
  tinted: boolean;
  dimmed: boolean;
  detailShown: boolean;
  bounds: THREE.Sphere;
}

const HIGHLIGHT = new THREE.Color(0x4fd1ff);
/** Fine detail is hidden beyond this multiple of an asset's focus distance (times the quality scale). */
const DETAIL_RANGE = 6;
const DIM_LEVEL = 0.22;

const BEAM_VERT = /* glsl */ `
varying float vY;
void main() {
  vY = uv.y;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const BEAM_FRAG = /* glsl */ `
uniform float uTime;
uniform float uOpacity;
varying float vY;
void main() {
  float a = (1.0 - vY) * (0.55 + 0.25 * sin(uTime * 3.0 - vY * 20.0));
  gl_FragColor = vec4(vec3(0.31, 0.82, 1.0), a * uOpacity);
}`;

/** Specular highlights beyond this are glare, not information: they shimmer and drown the bloom pass. */
const SPECULAR_CAP = 7;

const BUILD_SECONDS = 1.6;
/** How long pads, tracks and other marks on the ground take to appear. */
const LAY_SECONDS = 0.6;
/** Seconds between the camera at rest and touchdown. From a camera that is there already, the approach begins above the picture. */
const SETTLE_SECONDS = 3;
const APPROACH_SECONDS = 5.5;
/** A build that waits for the camera begins when this much of the flight is done. */
const BUILD_AT = 0.8;
/** Seconds after touchdown at which a lander switches its own lights on, and at which it unloads. */
const STANDS = 0.6;
const UNLOADS = 1.2;
/** Cargo, crew and rovers beside a lander are lower than this (m). */
const CARGO_TOP = 3;
/** How long a newcomer is pointed out, and how long after its arrival that starts. */
const NEWCOMER_SECONDS = 3;
const NEWCOMER_AFTER = 0.3;
/** Height of the build in an asset that is complete. */
const COMPLETE = 1e6;

/**
 * Per-asset light and state for every lit material: sunlight stops where the terrain's shadow does,
 * `uAssetDim` darkens assets that do not match the current search, and `uAssetBuild` is the height up
 * to which the asset has been built. Above it, materials that define PROJECTED draw the hologram that
 * stood there before and all others draw nothing. The rover's headlights come last. Materials that
 * define REGOLITH scatter light like the terrain, so pads and spoil sit in the ground instead of on it.
 * The patch source is identical for every material, so compiled programs are still shared.
 */
function patchAssetMaterial(m: THREE.Material, uniforms: AssetUniforms) {
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, LAMP_UNIFORMS);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uAssetDim;
uniform float uAssetBuild;
${SUN_GATE_GLSL}
${LAMP_GLSL}
#ifdef PROJECTED
${HOLOGRAM_GLSL}
#endif
#ifdef REGOLITH
${REGOLITH_GLSL}
#endif`,
      )
      .replace(
        '#include <map_fragment>',
        `// World position of the fragment, recovered from the view-space one.
vec3 assetP = ((vec4(-vViewPosition, 1.0) - viewMatrix[3]) * viewMatrix).xyz;
#ifndef PROJECTED
if (assetP.y > uAssetBuild) discard;
#endif
#include <map_fragment>`,
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
{
  float assetSun = sunGate(assetP);
  reflectedLight.directDiffuse *= assetSun;
  reflectedLight.directSpecular *= assetSun;
#ifdef REGOLITH
  vec3 soilN = inverseTransformDirection(normal, viewMatrix);
  reflectedLight.directDiffuse *= soilGain(soilN, normalize(cameraPosition - assetP));
  reflectedLight.indirectDiffuse *= groundBounce(soilN);
  reflectedLight.indirectSpecular = vec3(0.0);
#else
  // Ground bounce and reflections of the sunlit plain fade too, but never to nothing.
  reflectedLight.indirectDiffuse *= mix(0.55, 1.0, assetSun);
  reflectedLight.indirectSpecular *= mix(0.4, 1.0, assetSun);
#endif
  ${lampLighting('assetP')}
#ifdef REGOLITH
  reflectedLight.directDiffuse *= REGOLITH;
  reflectedLight.directSpecular = vec3(0.0);
#else
  reflectedLight.directSpecular = min(reflectedLight.directSpecular, vec3(${SPECULAR_CAP.toFixed(1)}));
#endif
}`,
      )
      .replace(
        '#include <opaque_fragment>',
        `outgoingLight *= uAssetDim;
bool assetUnfinished = uAssetBuild < ${(COMPLETE / 2).toFixed(1)};
#ifndef REGOLITH
if (assetUnfinished) {
  // The edge of the build glows on what stands up. Decks and pads lie in it as a whole and would flash.
  float level = abs(dot(nonPerturbedNormal, viewMatrix[1].xyz));
  outgoingLight += vec3(0.5, 2.6, 4.2) * uAssetDim * exp(-max(uAssetBuild - assetP.y, 0.0) * 6.0) * (1.0 - smoothstep(0.6, 0.95, level));
}
#endif
#include <opaque_fragment>
#ifdef PROJECTED
if (assetUnfinished) {
  vec3 holoN = normalize(vNormal);
  float holoRange = length(vViewPosition);
  vec4 projection = hologram(holoN, dot(holoN, viewMatrix[1].xyz), vViewPosition / holoRange, holoRange, assetP.y);
  if (assetP.y > uAssetBuild) {
    if (projection.a <= 0.0) discard;
    gl_FragColor = projection;
  }
#ifndef DOUBLE_SIDED
  // The hologram shows both sides of every face; the real one has only its outside.
  else if (!gl_FrontFacing) discard;
#endif
}
#endif`,
      );
  };
}

/**
 * Shadow of an asset under construction: whatever is not there yet is pressed flat at the height of the
 * build, where the low Sun hardly sees it. Used all the time, so an arrival changes no material.
 */
class BuildShadow extends THREE.ShaderMaterial {
  constructor(uAssetBuild: { value: number }) {
    super({
      vertexShader: /* glsl */ `
uniform float uAssetBuild;
#include <skinning_pars_vertex>
void main() {
  #include <skinbase_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  vec4 p = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    p = instanceMatrix * p;
  #endif
  p = modelMatrix * p;
  p.y = min(p.y, uAssetBuild);
  gl_Position = projectionMatrix * viewMatrix * p;
}`,
      fragmentShader: 'void main() { gl_FragColor = vec4(1.0); }',
      uniforms: { uAssetBuild },
      // The side the renderer lets a closed hull cast its shadow with.
      side: THREE.BackSide,
    });
  }

  // The renderer hands over the texture and the alpha test of the part that casts, which would mean a
  // program for each kind.
  get map() {
    return null;
  }
  set map(_: THREE.Texture | null) {}
  get alphaTest() {
    return 0;
  }
  set alphaTest(_: number) {}
}

function isDecorMaterial(m: THREE.Material): boolean {
  return m.type === 'MeshBasicMaterial' || m.type === 'ShaderMaterial';
}

/** Marks on the ground are lit or painted on; what adds light or glows by itself is a lamp. */
const isGroundMark = (m: THREE.Material) =>
  m.type === 'MeshStandardMaterial' || (m.type === 'MeshBasicMaterial' && m.transparent && m.blending === THREE.NormalBlending);

/** Meshes of one kind can share a program. */
const kindOf = (m: THREE.Mesh) =>
  (m as THREE.SkinnedMesh).isSkinnedMesh ? 'skinned' : (m as THREE.InstancedMesh).isInstancedMesh ? 'instanced' : 'plain';

/** World height of the highest of these meshes. */
function topOf(meshes: THREE.Mesh[]): number {
  const box = new THREE.Box3();
  // Walking figures are never the highest part, and measuring one means posing all its vertices.
  for (const m of meshes) if (!(m as THREE.SkinnedMesh).isSkinnedMesh) box.expandByObject(m);
  return box.max.y;
}

/** One mesh of each kind that is never drawn, so that `World.warmUp` compiles this material for all of them. */
function standIns(material: THREE.Material): THREE.Object3D[] {
  const geometry = new THREE.PlaneGeometry();
  const all = [
    new THREE.Mesh(geometry, material),
    new THREE.InstancedMesh(geometry, material, 1),
    new THREE.SkinnedMesh(geometry, material),
  ];
  for (const m of all) m.visible = false;
  return all;
}

const isInside = (o: THREE.Object3D, groups: readonly THREE.Object3D[]) => {
  for (let at: THREE.Object3D | null = o; at; at = at.parent) if (groups.includes(at)) return true;
  return false;
};

/** Banked and trenched soil exists once somebody has moved it, so a hologram leaves it out. */
const UNSEEN = new THREE.MeshBasicMaterial({ visible: false });
const isSoil = (m: THREE.Material | THREE.Material[]) => !Array.isArray(m) && m.defines?.REGOLITH !== undefined;

export class AssetManager {
  readonly group = new THREE.Group();
  private entries = new Map<string, Entry>();
  private hovered: string | null = null;
  private selected: string | null = null;
  private beam: THREE.Mesh;
  private beamMat: THREE.ShaderMaterial;
  private time = 0;
  private frustum = new THREE.Frustum();
  private projView = new THREE.Matrix4();
  private pickList: THREE.Object3D[] = [];
  private pickDirty = true;
  private readonly focus = new THREE.Vector3();
  /** The next frame draws every part of every asset, however far away or out of view. */
  showAllOnce = false;
  /** Parts that this frame draws although they are out of view. */
  private forced: THREE.Object3D[] = [];
  /** The one asset that has just arrived on its own. It is pointed out for 3 s once it is there. */
  newcomer: string | null = null;
  /** Photo mode holds the moment: landings and builds stand still while true. */
  held = false;
  /** Scaled with camera distance so the selection beam stays visible from orbit. */
  beamWidth = 1;
  /** Dims overlays as the eye adapts to the dark, so they keep the same brightness on screen. */
  overlayGain = 1;
  /** Quality multiplier on the detail cut-off distance. */
  detailScale = 1;

  /** Builds every model, yielding between assets so the boot stays responsive. */
  static async create(
    assets: MoonAsset[],
    terrain: Terrain,
    sunDir: THREE.Vector3,
    lowPower: boolean,
    environment: THREE.Texture,
    tick: Slicer,
    onProgress?: ProgressFn,
  ): Promise<AssetManager> {
    const mgr = new AssetManager(terrain, environment);
    const positions = new Map(assets.map((a) => [a.id, a.position]));
    await paintPadTexture(tick);
    await paintStarshipTextures(lowPower, tick);
    for (let i = 0; i < assets.length; i++) {
      mgr.add(assets[i], sunDir, positions, lowPower);
      onProgress?.((i + 1) / assets.length);
      await tick();
    }
    return mgr;
  }

  private constructor(
    private terrain: Terrain,
    /** What metal and glass reflect. */
    readonly environment: THREE.Texture,
  ) {
    this.beamMat = new THREE.ShaderMaterial({
      vertexShader: BEAM_VERT,
      fragmentShader: BEAM_FRAG,
      uniforms: { uTime: { value: 0 }, uOpacity: { value: 0 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const beamGeo = new THREE.CylinderGeometry(0.7, 1.4, 1, 16, 1, true);
    beamGeo.translate(0, 0.5, 0);
    this.beam = new THREE.Mesh(beamGeo, this.beamMat);
    this.beam.visible = false;
    this.beam.renderOrder = 5;
    this.group.add(
      this.beam,
      ...standIns(new BuildShadow({ value: COMPLETE })),
      ...standIns(hologramMaterial(hologramUniforms(0xffffff))),
    );
  }

  private add(
    a: MoonAsset,
    sunDir: THREE.Vector3,
    positions: Map<string, { x: number; z: number }>,
    lowPower: boolean,
  ) {
    const ox = a.position.x;
    const oz = a.position.z;
    const oy = this.terrain.heightAt(ox, oz);
    const th = THREE.MathUtils.degToRad(a.rotationDeg);
    const c = Math.cos(th);
    const s = Math.sin(th);
    const ctx: ModelContext = {
      groundLocal: (lx, lz) => this.terrain.heightAt(ox + lx * c + lz * s, oz - lx * s + lz * c) - oy,
      worldToLocal: (x, z) => {
        const dx = x - ox;
        const dz = z - oz;
        return { x: dx * c - dz * s, z: dx * s + dz * c };
      },
      assetPosition: (id) => positions.get(id),
      sunLocal: sunDir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), -th),
      lowPower,
    };
    const model = buildModel(a.model, ctx);
    const root = new THREE.Group();
    root.name = a.id;
    root.position.set(ox, oy, oz);
    root.rotation.y = th;
    root.add(model.root);
    this.group.add(root);

    const uniforms: AssetUniforms = {
      ...this.terrain.gates.allocate(),
      ...hologramUniforms(phaseColor(Math.min(...a.phases))),
      uSunDirW: { value: sunDir },
      uAssetDim: { value: 1 },
      uAssetBuild: { value: COMPLETE },
    };
    // Ground decor fades in as a whole instead of growing out of the ground.
    const groundUniforms: AssetUniforms = { ...uniforms, uAssetBuild: { value: COMPLETE } };
    const cargoUniforms: AssetUniforms = { ...uniforms, uAssetBuild: { value: COMPLETE }, uHoloOpacity: { value: 0 } };

    this.terrain.gates.bake(uniforms, ox, oz, Math.max(SITES[a.model].blend, model.radius * 1.3), oy);

    const meshes: THREE.Mesh[] = [];
    const proxies: THREE.Mesh[] = [];
    const fallbackPick: THREE.Mesh[] = [];
    const decor: Decor[] = [];
    const marks: Entry['marks'] = [];
    const skins: Skin[] = [];
    const original = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
    const casts = new Map<THREE.Mesh, boolean>();
    const cutouts = new Map<THREE.Mesh, BuildShadow>();
    const seen = new Set<THREE.Material>();
    const stdMats: TintedMaterial[] = [];
    const shadows = new Map<string, BuildShadow>();
    const perKind = new Map<string, THREE.Material>();
    const vehicle = model.lander ? [model.lander.body] : [];
    const unloaded = model.lander?.unloaded ?? [];
    model.root.traverse((o) => {
      o.userData.assetId = a.id;
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        if (m.userData.pickProxy) {
          proxies.push(m);
          return;
        }
        const cargo = isInside(m, unloaded);
        const own = cargo ? cargoUniforms : uniforms;
        const kind = `${kindOf(m)}${cargo ? ' cargo' : ''}`;
        if (!Array.isArray(m.material)) {
          // Cargo is built on its own, and a material that serves two kinds of mesh would have to look
          // for its program again at every change from one to the other.
          const key = `${m.material.uuid} ${kind}`;
          const spare = perKind.get(key) ?? (seen.has(m.material) ? m.material.clone() : m.material);
          spare.defines = m.material.defines;
          perKind.set(key, spare);
          m.material = spare;
        }
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        const isDecor = m.userData.decor === true || mats.some(isDecorMaterial);
        const cast = !isDecor && m.userData.cast !== false;
        m.castShadow = cast;
        m.receiveShadow = !isDecor || m.userData.decor === true;
        casts.set(m, cast);
        if (isDecor) {
          decor.push({ object: m, ground: mats.every(isGroundMark), aboard: isInside(m, vehicle), cargo });
        } else {
          meshes.push(m);
          original.set(m, m.material);
          if (!m.userData.noPick) fallbackPick.push(m);
          // While the asset is built every part is drawn as a see-through one; decals still go on last.
          if (mats.some((x) => x.transparent)) m.renderOrder ||= 0.5;
          const shadow = shadows.get(kind) ?? new BuildShadow(own.uAssetBuild);
          shadows.set(kind, shadow);
          if (mats.some((x) => x.alphaTest > 0)) cutouts.set(m, shadow);
          else m.customDepthMaterial = shadow;
        }
        for (const mm of mats) {
          if (seen.has(mm)) continue;
          seen.add(mm);
          if (isDecor && mm.transparent && isGroundMark(mm)) marks.push({ m: mm, opacity: mm.opacity, cargo });
          const sm = mm as THREE.MeshStandardMaterial;
          if (!sm.isMeshStandardMaterial) continue;
          // Per material rather than on the scene, so each one's own envMapIntensity counts.
          sm.envMap ??= this.environment;
          patchAssetMaterial(sm, isDecor ? groundUniforms : own);
          if (!isDecor && !isSoil(sm)) {
            sm.defines = { ...sm.defines, PROJECTED: '' };
            // What the renderer would choose by itself, kept while a build shows both sides.
            if (sm.side === THREE.FrontSide) sm.shadowSide ??= THREE.BackSide;
            skins.push({ m: sm, side: sm.side, transparent: sm.transparent, forceSinglePass: sm.forceSinglePass });
          }
          if (!isDecor) {
            stdMats.push({
              m: sm,
              emissive: sm.emissive.clone(),
              intensity: sm.emissiveIntensity,
              dark: sm.emissive.r + sm.emissive.g + sm.emissive.b < 1e-4,
            });
          }
        }
      } else if ((o as THREE.Sprite).isSprite || (o as THREE.Line).isLine) {
        decor.push({ object: o, ground: false, aboard: isInside(o, vehicle), cargo: isInside(o, unloaded) });
      }
    });

    const touchdown = model.lander
      ? new Touchdown(model.lander, { groundLocal: ctx.groundLocal, lowPower }, (m) => patchAssetMaterial(m, uniforms))
      : null;
    if (touchdown) root.add(touchdown.object);
    root.updateMatrixWorld(true);

    const marker = new SiteMarker(this.terrain, ox, oz, model.radius + 3);
    this.group.add(marker.mesh);

    this.entries.set(a.id, {
      data: a,
      root,
      model,
      meshes,
      // Low-poly proxies keep hover raycasts off the merged high-poly geometry.
      pickables: proxies.length ? proxies : fallbackPick,
      original,
      casts,
      cutouts,
      // Outlying signs and cables may stand on much higher ground, but the label never does.
      top: Math.min(topOf(meshes) - oy, a.labelHeight),
      skins,
      decor,
      marks,
      stdMats,
      uniforms,
      cargo: cargoUniforms,
      ghost: hologramMaterial(uniforms),
      marker,
      touchdown,
      piloted: false,
      state: 'solid',
      arrival: 'none',
      clock: 1e6,
      fresh: false,
      staged: false,
      projected: false,
      laid: 1,
      highlight: 0,
      tinted: false,
      dimmed: false,
      detailShown: true,
      bounds: new THREE.Sphere(
        new THREE.Vector3(ox, oy + a.labelHeight * 0.4, oz),
        Math.max(model.radius * 2, a.labelHeight) + 60,
      ),
    });
    this.pickDirty = true;
  }

  /**
   * Shows an asset. `animate`: it is built up from the ground in 1.6 s (landers too), after `wait`
   * seconds in which its hologram stands.
   */
  setState(id: string, state: VisualState, animate = true, wait = 0) {
    const e = this.entries.get(id);
    if (!e || e.state === state) return;
    e.projected = e.state === 'ghost';
    e.state = state;
    this.pickDirty = true;
    this.finishArrival(e);
    e.clock = animate ? -wait : 0;
    if (state === 'solid' && animate) {
      e.arrival = 'waiting';
      e.fresh = true;
    }
    this.dress(e);
    if (state === 'hidden') e.marker.mesh.visible = false;
  }

  /**
   * Makes the most of an arrival that began in this same tick, for a camera that needs `cameraSeconds`
   * to get there. A lander flies in and touches down `settle` seconds after that; anything else stands as
   * a hologram until 80 % of the flight and is then built. Does nothing for an asset that was there before.
   */
  stage(id: string, cameraSeconds: number, settle = cameraSeconds > 0 ? SETTLE_SECONDS : APPROACH_SECONDS) {
    const e = this.entries.get(id);
    if (!e?.fresh) return;
    if (e.touchdown) {
      this.land(id, -(cameraSeconds + settle));
      this.lay(e, 0);
    } else {
      e.clock = -BUILD_AT * cameraSeconds;
    }
    e.staged = true;
  }

  /** The visitor took the camera: what was timed for its flight begins now. Landers come down as they were. */
  hurry() {
    for (const e of this.entries.values()) if (e.arrival === 'waiting' && e.staged) e.clock = 0;
  }

  /**
   * Ends every arrival at once and points nothing out: driving starts on a base that is simply there. The one of
   * `spared` goes on.
   */
  finish(spared?: string) {
    this.newcomer = null;
    for (const [id, e] of this.entries) {
      if (e.arrival === 'none' || id === spared) continue;
      this.finishArrival(e);
      e.clock = Math.max(0, e.clock);
      this.dress(e);
    }
  }

  hasLanding(id: string): boolean {
    return this.entries.get(id)?.touchdown != null;
  }

  /** Sets a lander `seconds` after its touchdown (negative: still coming down) and lets it carry on. */
  land(id: string, seconds: number) {
    const e = this.entries.get(id);
    if (!e?.touchdown || e.state !== 'solid') return;
    this.finishArrival(e);
    e.arrival = 'landing';
    e.clock = seconds;
    e.touchdown.pose(seconds, e.dimmed);
    this.dress(e);
  }

  /**
   * Hands a lander to whoever flies it (src/land), with nothing ashore yet; or takes it back, standing on its pad
   * as if it had never been away.
   */
  pilot(id: string, on: boolean): { touchdown: Touchdown; root: THREE.Group } | null {
    const e = this.entries.get(id);
    if (!e?.touchdown || (on && e.state !== 'solid')) return null;
    this.finishArrival(e);
    e.piloted = on;
    e.clock = 1e6;
    if (!on) e.touchdown.settle();
    this.dress(e);
    return { touchdown: e.touchdown, root: e.root };
  }

  /** True while anything is being built or flown in. */
  get busy(): boolean {
    for (const e of this.entries.values()) if (e.arrival !== 'none' || e.piloted) return true;
    return false;
  }

  /** Dust is flying somewhere. */
  get isDusty(): boolean {
    if (this.forced.length) return true;
    for (const { touchdown } of this.entries.values()) if (touchdown?.isDusty) return true;
    return false;
  }

  /** Seconds since this asset came, touched down or its build began; Infinity while it is not there. */
  arrivedAgo(id: string): number {
    const e = this.entries.get(id);
    return e?.state === 'solid' && e.clock >= 0 ? e.clock : Infinity;
  }

  /** Leaves an asset as it is when nothing is happening to it. */
  private finishArrival(e: Entry) {
    e.arrival = 'none';
    e.fresh = e.staged = false;
    e.uniforms.uAssetBuild.value = e.cargo.uAssetBuild.value = COMPLETE;
    e.touchdown?.pose(CLEARING);
    this.lay(e, 1);
  }

  /** Fades the marks on the ground in; those of the cargo come with it. */
  private lay(e: Entry, amount: number) {
    e.laid = amount;
    const cargo = e.arrival === 'landing' ? THREE.MathUtils.clamp((e.clock - UNLOADS) / LAY_SECONDS, 0, 1) : amount;
    for (const mark of e.marks) mark.m.opacity = mark.opacity * (mark.cargo ? cargo : amount);
  }

  /** Height of the build after a share of its time: from just below the ground to where its glow leaves `top`. */
  private buildHeight(e: Entry, done: number, top: number): number {
    return e.root.position.y - 0.4 + (top + 1.2) * THREE.MathUtils.smoothstep(done, 0, 1);
  }

  /** Gives every part the look and the shadow that go with the state of the asset. */
  private dress(e: Entry) {
    const waiting = e.arrival === 'waiting';
    const building = e.arrival === 'building';
    const projection = e.state === 'ghost' || waiting;
    e.root.visible = e.state !== 'hidden' && (!waiting || e.projected);
    for (const m of e.meshes) {
      const own = e.original.get(m)!;
      m.material = !projection ? own : isSoil(own) ? UNSEEN : e.ghost;
      m.castShadow = !projection && e.casts.get(m)!;
    }
    for (const [m, shadow] of e.cutouts) m.customDepthMaterial = building ? shadow : undefined;
    // Drawn like the hologram, with blending and both sides, so that one can turn into the other.
    for (const s of e.skins) {
      s.m.transparent = building || s.transparent;
      s.m.side = building ? THREE.DoubleSide : s.side;
      s.m.forceSinglePass = building || s.forceSinglePass;
    }
    this.showDecor(e);
  }

  /** Lights, tracks and other decor only make sense on a real, undimmed asset. */
  private showDecor(e: Entry) {
    const here = e.state === 'solid' && e.arrival !== 'waiting';
    const flying = e.piloted || (e.arrival === 'landing' && e.clock < STANDS);
    const loaded = e.piloted || (e.arrival === 'landing' && e.clock < UNLOADS);
    for (const o of e.model.lander?.unloaded ?? []) o.visible = !loaded;
    for (const { object, ground, aboard, cargo } of e.decor) {
      const absent = (aboard && flying) || (cargo && loaded) || (!ground && e.arrival === 'building');
      object.visible = here && !e.dimmed && !absent;
    }
  }

  /** Dims an asset that does not match the current search, without hiding it. */
  setDimmed(id: string, dimmed: boolean) {
    const e = this.entries.get(id);
    if (!e || e.dimmed === dimmed) return;
    e.dimmed = dimmed;
    this.showDecor(e);
  }

  stateOf(id: string): VisualState {
    return this.entries.get(id)?.state ?? 'hidden';
  }

  isDimmed(id: string): boolean {
    return this.entries.get(id)?.dimmed ?? false;
  }

  setHovered(id: string | null) {
    this.hovered = id;
  }

  /** @param id of an asset; a crater that is open is none */
  setSelected(id: string | null) {
    this.selected = id !== null && this.entries.has(id) ? id : null;
  }

  /** Point the camera should orbit when focusing an asset. */
  focusPoint(id: string): THREE.Vector3 {
    return this.above(this.entries.get(id)!, 0.3, 18, new THREE.Vector3());
  }

  labelAnchor(id: string, out: THREE.Vector3): THREE.Vector3 {
    return this.above(this.entries.get(id)!, 1, Infinity, out);
  }

  /** Calls back with every asset that is shown and not dimmed, and its focus point; the vector is reused. */
  eachVisible(fn: (id: string, focus: THREE.Vector3) => void) {
    for (const [id, e] of this.entries) {
      if (e.state !== 'hidden' && !e.dimmed) fn(id, this.above(e, 0.3, 18, this.focus));
    }
  }

  /** A point over the asset, at a share of its height but no more than `most` metres; it follows a landing vehicle. */
  private above(e: Entry, share: number, most: number, out: THREE.Vector3): THREE.Vector3 {
    const lift = Math.min(most, e.data.labelHeight * share) + (e.touchdown?.altitude ?? 0);
    return out.copy(e.root.position).setY(e.root.position.y + lift);
  }

  pickables(): THREE.Object3D[] {
    if (this.pickDirty) {
      this.pickDirty = false;
      this.pickList.length = 0;
      for (const e of this.entries.values()) {
        if (e.state !== 'hidden') for (const m of e.pickables) this.pickList.push(m);
      }
    }
    return this.pickList;
  }

  pick(raycaster: THREE.Raycaster): string | null {
    const hits = raycaster.intersectObjects(this.pickables(), false);
    for (const h of hits) {
      const id = h.object.userData.assetId as string | undefined;
      if (id) return id;
    }
    return null;
  }

  update(t: number, dt: number, camera: THREE.Camera) {
    const showAll = this.showAllOnce;
    this.showAllOnce = false;
    if (this.forced.length) this.releaseParts();
    if (showAll) this.forceParts();
    this.time = t;
    this.projView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projView);

    for (const e of this.entries.values()) {
      if (e.state === 'hidden') continue;

      // Detail tier: fine parts only exist near the camera.
      const dist = camera.position.distanceTo(e.root.position);
      const showDetail = showAll || dist < e.data.focusDistance * DETAIL_RANGE * this.detailScale;
      if (showDetail !== e.detailShown) {
        e.detailShown = showDetail;
        if (e.model.detail) for (const d of e.model.detail) d.visible = showDetail;
      }

      // Off-screen assets keep their pose; nothing animates where nobody is looking.
      const onScreen = e.model.alwaysUpdate || this.frustum.intersectsSphere(e.bounds);
      if (onScreen) e.model.update(t, dt);
      if (e.state === 'solid') this.advance(e, this.held ? 0 : dt);

      const dimTarget = e.dimmed ? DIM_LEVEL : 1;
      const dim = e.uniforms.uAssetDim;
      if (dim.value !== dimTarget) {
        dim.value += (dimTarget - dim.value) * Math.min(1, dt * 8);
        if (Math.abs(dim.value - dimTarget) < 0.005) dim.value = dimTarget;
      }

      const isSel = this.selected === e.data.id;
      const isHov = this.hovered === e.data.id;
      // The ring says what is selected; the hardware itself keeps its true colours.
      const target = isSel ? (e.state === 'ghost' || e.arrival === 'waiting' ? 0.3 : 0) : isHov ? 0.75 : 0;
      e.highlight += (target - e.highlight) * Math.min(1, dt * 10);
      if (e.state === 'solid') {
        // Only touch emissive while a highlight is showing, so model-driven glows keep animating.
        if (e.highlight > 0.01) {
          e.tinted = true;
          for (const s of e.stdMats) {
            s.m.emissive.copy(s.emissive).lerp(HIGHLIGHT, e.highlight * 0.12 * this.overlayGain);
            if (s.dark) s.m.emissiveIntensity = 1;
          }
        } else if (e.tinted) {
          e.tinted = false;
          for (const s of e.stdMats) {
            s.m.emissive.copy(s.emissive);
            if (s.dark) s.m.emissiveIntensity = s.intensity;
          }
        }
      }
      const u = e.uniforms;
      u.uHoloTime.value = t;
      u.uHoloGain.value = this.overlayGain;
      u.uHoloOpacity.value = e.state === 'ghost' || e.projected ? (0.75 + e.highlight * 0.25) * (e.dimmed ? 0.3 : 1) : 0;
      e.cargo.uHoloOpacity.value = e.arrival === 'building' ? u.uHoloOpacity.value : 0;

      const near = camera.position.distanceTo(e.root.position) < e.data.focusDistance * 3;
      e.marker.update(t, dt, isSel ? 1 : isHov ? 0.6 : 0, near, this.overlayGain);
    }

    this.pointOut(camera);
    if (showAll) this.showPointers();
  }

  /**
   * The frames that are drawn under the loader have every part in them, wherever the camera looks. One that is
   * seen for the first time during an arrival would need a program of its own, and its textures would be late.
   */
  private forceParts() {
    this.group.traverse((o) => {
      if (o.frustumCulled) this.forced.push(o);
      o.frustumCulled = false;
    });
  }

  /** The rings and the beam belong to that frame too: they are first needed at the very moment of a touchdown. */
  private showPointers() {
    this.beam.visible = true;
    for (const { marker } of this.entries.values()) marker.mesh.visible = true;
  }

  private releaseParts() {
    for (const o of this.forced) o.frustumCulled = true;
    this.forced.length = 0;
    for (const e of this.entries.values()) e.touchdown?.pose(CLEARING);
  }

  /** Moves an arrival on, and from one stage to the next. */
  private advance(e: Entry, dt: number) {
    const before = e.clock;
    e.clock += dt;
    e.fresh = false;
    if (e.arrival === 'none') return;
    if (e.arrival === 'waiting') {
      if (e.clock < 0) return;
      e.arrival = 'building';
      this.lay(e, 0);
      this.dress(e);
      e.marker.flash();
    }
    this.lay(e, Math.min(1, e.laid + dt / LAY_SECONDS));
    if (e.arrival === 'building') {
      const height = this.buildHeight(e, e.clock / BUILD_SECONDS, e.top);
      e.uniforms.uAssetBuild.value = e.cargo.uAssetBuild.value = height;
      if (e.clock < BUILD_SECONDS) return;
    } else {
      e.touchdown!.pose(e.clock, e.dimmed);
      e.cargo.uAssetBuild.value = this.buildHeight(e, (e.clock - UNLOADS) / BUILD_SECONDS, CARGO_TOP);
      if (e.staged && before < 0 && e.clock >= 0) e.marker.flash();
      if (before < UNLOADS) this.showDecor(e);
      if (e.clock < CLEARING) return;
    }
    this.finishArrival(e);
    this.dress(e);
  }

  /** The beam over the selected asset or, for a moment, over one that has just arrived. */
  private pointOut(camera: THREE.Camera) {
    const arrived = this.entries.get(this.newcomer ?? '');
    if (arrived?.state !== 'solid' || arrived.clock > NEWCOMER_SECONDS) this.newcomer = null;

    const e = this.entries.get(this.selected ?? this.newcomer ?? '');
    const shown = !e || e.state === 'hidden' ? 0 : this.selected ? 1 : this.welcome(e);
    this.beam.visible = shown > 0;
    if (!e || !this.beam.visible) return;
    this.beam.position.copy(e.root.position);
    this.beam.scale.set(this.beamWidth, 120 + this.beamWidth * 40, this.beamWidth);
    this.beamMat.uniforms.uTime.value = this.time;
    // A map pin for the wide views: it would only be in the way up close.
    const range = camera.position.distanceTo(e.root.position) / e.data.focusDistance;
    this.beamMat.uniforms.uOpacity.value = 0.5 * shown * this.overlayGain * THREE.MathUtils.smoothstep(range, 3, 9);
  }

  /**
   * How strongly a newcomer is pointed out, from 0 to 1. Not at once, so that dragging the thumb across several
   * arrivals sets off no row of flashes, and not in a photo, where it would never end.
   */
  private welcome(e: Entry): number {
    if (this.held || e.dimmed) return 0;
    return THREE.MathUtils.clamp(Math.min((e.clock - NEWCOMER_AFTER) / 0.2, (NEWCOMER_SECONDS - e.clock) / 0.8), 0, 1);
  }
}
