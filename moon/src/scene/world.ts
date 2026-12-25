import * as THREE from 'three';
import type { MoonAsset, MoonBaseData } from '../data/types';
import { AssetManager } from './assets';
import { makeSlicer, nextTask, type ProgressFn } from './async';
import { CameraRig, traceGround } from './camera';
import { LabelLayer } from './labels';
import { SITES } from './models';
import { PostChain, VEIL_LAYER } from './post';
import { QualityManager, type QualityProfile } from './quality';
import { dirFromAzEl, Sky } from './sky';
import { BoulderField } from './surface';
import { Terrain, type CraterInfo, type PathSegment, type Site } from './terrain';

export interface WorldOptions {
  mobile: boolean;
  /** True while the scene is only there to be looked at (driving, framing a photo): clicks and hovering do nothing. */
  isForLooking?(): boolean;
  onHover(id: string | null): void;
  onSelect(id: string): void;
  /** A click that met no asset. Returns true if it was of use all the same, for closing something. */
  onEmptyClick(): boolean;
  /** Before anything is placed for a frame. What moves the camera's subject belongs here. */
  beforeFrame?(dt: number): void;
  /** After the frame is drawn. */
  onFrame(dt: number): void;
  onQuality?(profile: QualityProfile): void;
}

export interface RenderStats {
  calls: number;
  triangles: number;
  frameMs: number;
  tier: string;
  pixelRatio: number;
  boulders: number;
}

/** Exposure in full sun, and once the eye has adapted to looking into a shadowed crater. */
const EXPOSURE = { sun: 1.12, shade: 2.4 };
const EARTHSHINE_COLOR = 0xa6bdf0;
const EARTHSHINE_INTENSITY = 0.16;
/** Only light well above any sunlit white surface blooms: lamps, windows, plumes and the Sun. */
const BLOOM_THRESHOLD = 2.6;
/** Distance from the shadow centre to the light's camera. */
const SHADOW_DISTANCE = 2400;
const PROBES = 12;
/**
 * A camera that covers more than this (m) in a sixtieth of a second, plus a share of its distance to the pivot, has
 * cut to another place: refresh every ground map at once. No flight is that fast.
 */
const CUT = { distance: 60, share: 0.25 };
/** How far (px) from the middle of an asset a click or tap still means it. */
const REACH = { mouse: 14, touch: 22 };
/** Ground this much nearer than an asset hides it: a share of its distance, so far views may be less exact. */
const HIDDEN_BY = 0.05;
/** A press that moves further (px) or lasts longer (ms) is not a click. */
const CLICK = { slop: 6, ms: 600 };
/** What a double click multiplies the viewing distance by. */
const DOUBLE_CLICK_ZOOM = 0.45;
/** Full frame rate lasts this long (ms) after something has happened. After that, frames come this far apart (ms). */
const AWAKE_MS = 12_000;
const CALM_FRAME_MS = 30;
/** Everything a visitor can do that may set something in motion. */
const SIGNS_OF_LIFE = ['pointerdown', 'pointermove', 'pointerup', 'wheel', 'keydown', 'keyup'];

/**
 * Image-based lighting for the hardware: black sky, a small blue Earth, and a ground
 * hemisphere that is brighter down-sun (regolith backscatter) with a sunlit band at the horizon,
 * so polished steel has something real to reflect.
 */
function buildEnvironment(renderer: THREE.WebGLRenderer, sunDir: THREE.Vector3, earthDir: THREE.Vector3) {
  const env = new THREE.Scene();
  env.background = new THREE.Color(0x010102);

  const dome = new THREE.SphereGeometry(50, 48, 32);
  const pos = dome.getAttribute('position') as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const sunFlat = new THREE.Vector2(sunDir.x, sunDir.z).normalize();
  const d = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    d.fromBufferAttribute(pos, i).normalize();
    let r = 0;
    let g = 0;
    let b = 0;
    if (d.y < 0.03) {
      const flat = Math.hypot(d.x, d.z) || 1;
      // +1 looking down-sun (bright backscatter), -1 looking toward the Sun (shadowed faces).
      const downSun = -(d.x * sunFlat.x + d.z * sunFlat.y) / flat;
      const horizon = Math.exp(-((d.y + 0.04) ** 2) / 0.012);
      const lum = 0.05 + 0.07 * Math.max(0, downSun) + 0.02 * Math.max(0, -downSun) + horizon * (0.1 + 0.12 * Math.max(0, downSun));
      r = lum;
      g = lum * 0.97;
      b = lum * 0.92;
    }
    colors[i * 3] = r;
    colors[i * 3 + 1] = g;
    colors[i * 3 + 2] = b;
  }
  dome.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  env.add(new THREE.Mesh(dome, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));

  // No Sun here: the directional light already provides its reflection, with shadows.
  const earth = new THREE.Mesh(new THREE.CircleGeometry(0.98, 24), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  earth.material.color.setRGB(1.1, 1.4, 2.0);
  earth.position.copy(earthDir).multiplyScalar(40);
  earth.lookAt(0, 0, 0);
  env.add(earth);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const tex = pmrem.fromScene(env, 0.02).texture;
  pmrem.dispose();
  dome.dispose();
  return tex;
}

/** Minimum spanning tree over nearby assets: the routes crews and rovers would wear into the regolith. */
function basePaths(assets: MoonAsset[], maxLength: number): PathSegment[] {
  const out: PathSegment[] = [];
  if (assets.length < 2) return out;
  const inTree = new Set<number>([0]);
  while (inTree.size < assets.length) {
    let best: { i: number; j: number; d: number } | null = null;
    for (const i of inTree) {
      for (let j = 0; j < assets.length; j++) {
        if (inTree.has(j)) continue;
        const d = Math.hypot(assets[i].position.x - assets[j].position.x, assets[i].position.z - assets[j].position.z);
        if (!best || d < best.d) best = { i, j, d };
      }
    }
    if (!best) break;
    inTree.add(best.j);
    if (best.d <= maxLength) {
      const a = assets[best.i].position;
      const b = assets[best.j].position;
      out.push({ x1: a.x, z1: a.z, x2: b.x, z2: b.z });
    }
  }
  return out;
}

export class World {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly sunDir: THREE.Vector3;
  readonly earthDir: THREE.Vector3;
  readonly quality: QualityManager;
  sky!: Sky;
  terrain!: Terrain;
  assets!: AssetManager;
  rig!: CameraRig;
  labels!: LabelLayer;
  boulders!: BoulderField;
  /**
   * When set, a click on the canvas is first offered to this handler with the terrain point
   * under the pointer (used by the measure tool). Returning true consumes the click. The point is reused.
   */
  groundClick: ((point: THREE.Vector3) => boolean) | null = null;
  /**
   * When set, a moving mouse reports the terrain point under it here instead of hovering assets, or null over
   * the sky and outside the canvas. At most once per frame, and never while the view is dragged. The point is reused.
   */
  groundHover: ((point: THREE.Vector3 | null) => void) | null = null;
  /** Draw at half the rate while nothing happens. On for touch devices, where it saves battery and heat. */
  savesPower = window.matchMedia('(pointer: coarse)').matches;
  private sun!: THREE.DirectionalLight;
  private post!: PostChain;
  private lastCamera = new THREE.Vector3(Infinity, 0, 0);
  private lastFrame = performance.now();
  private time = 0;
  private running = false;
  private awakeUntil = 0;
  private calm = false;
  /** Where the mouse is in the window, and whether what it points at has to be found out again. */
  private readonly mouse = { x: 0, y: 0, inside: false, stale: false };
  private sceneMoved = false;
  private raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  /** The asset nearest to the point being picked, and its gap to it on screen (px). */
  private readonly nearest = { id: null as string | null, gap: 0, focus: new THREE.Vector3() };
  private readonly spot = new THREE.Vector3();
  private readonly ground = new THREE.Vector3();
  private hoverId: string | null = null;
  /** Mouse clicks in a row that did nothing. */
  private idleClicks = 0;
  /** Screen box of the canvas. */
  private left = 0;
  private top = 0;
  private width = 1;
  private height = 1;
  private frameMs = 16;
  private shadowRight = new THREE.Vector3();
  private shadowUp = new THREE.Vector3();
  private shadowCenter = new THREE.Vector3();
  private shadowDrawn = new THREE.Vector3(Infinity, 0, 0);
  private shadowHalf = 0;
  private readonly lit: number[] = new Array(PROBES).fill(1);
  private probe = 0;
  private exposure = Math.log(EXPOSURE.sun);
  private shadowSkipped = false;

  /**
   * Creates the renderer synchronously (throws if WebGL is unavailable), then builds terrain,
   * boulders and assets in time slices, reporting progress in [0, 1].
   */
  static async create(
    container: HTMLElement,
    data: MoonBaseData,
    opts: WorldOptions,
    onProgress: ProgressFn = () => {},
  ): Promise<World> {
    const world = new World(container, data, opts);
    await world.init(onProgress);
    return world;
  }

  private constructor(
    private container: HTMLElement,
    private data: MoonBaseData,
    private opts: WorldOptions,
  ) {
    const env = data.environment;
    this.sunDir = dirFromAzEl(env.sunAzimuthDeg, env.sunElevationDeg);
    this.earthDir = dirFromAzEl(env.earthAzimuthDeg, env.earthElevationDeg);
    this.quality = new QualityManager(opts.mobile, (p) => this.applyQuality(p));

    // Anti-aliasing happens on the HDR render target (MSAA), not the default framebuffer.
    const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    renderer.setPixelRatio(this.quality.profile.pixelRatio);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = EXPOSURE.sun;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.shadowMap.autoUpdate = false;
    renderer.setClearColor(0x010104, 1);
    renderer.info.autoReset = false;
    // Reading the compiler's log makes the page wait for it.
    renderer.debug.checkShaderErrors = import.meta.env.DEV;
    renderer.domElement.className = 'scene-canvas';
    container.appendChild(renderer.domElement);
    this.renderer = renderer;
  }

  private async init(progress: ProgressFn) {
    const { data, opts, renderer } = this;
    const tick = makeSlicer(10);
    await nextTask();

    progress(0.02, 'Surveying the south pole');
    const sites: Site[] = data.assets.map((a) => {
      const { flat, blend, pad = 0 } = SITES[a.model];
      return { x: a.position.x, z: a.position.z, flat, blend, pad };
    });
    const paths = basePaths(data.assets, 700);
    this.terrain = new Terrain(renderer, {
      seed: data.terrain.seed,
      features: data.terrain.features,
      sites,
      paths,
      mapSize: opts.mobile ? 512 : 1024,
      sunDirection: this.sunDir,
      earthDirection: this.earthDir,
      earthIrradiance: new THREE.Color(EARTHSHINE_COLOR).multiplyScalar(EARTHSHINE_INTENSITY),
    });
    // The ground goes first, so that light painted on it (src/drive/headlights.ts) can come before
    // everything that stands there.
    this.terrain.mesh.renderOrder = -2;
    this.scene.add(this.terrain.mesh);
    await tick();

    progress(0.15, 'Scattering boulders');
    const namedRims: CraterInfo[] = [];
    for (const f of data.terrain.features) if (f.type === 'crater') namedRims.push({ x: f.x, z: f.z, radius: f.radius, fresh: 0.5 });
    this.boulders = new BoulderField(this.terrain, data.terrain.seed + 17, sites, paths, namedRims);
    this.scene.add(this.boulders.group);
    await tick();

    progress(0.25, 'Lighting the south pole');
    this.sky = new Sky(this.sunDir, this.earthDir, renderer.getPixelRatio());
    this.scene.add(this.sky.group);
    await tick();

    this.sun = new THREE.DirectionalLight(0xfffaf4, 5.2);
    this.sun.castShadow = true;
    this.sun.shadow.camera.near = SHADOW_DISTANCE - 1600;
    this.sun.shadow.camera.far = SHADOW_DISTANCE + 1600;
    // Two centimetres, expressed in the depth range: enough against acne, too little to detach a shadow.
    this.sun.shadow.bias = -0.02 / 3200;
    // The Moon has no sky glow. Fill light is sunlight bounced off the surrounding regolith
    // (neutral, mostly from below and the sides) plus faint blue earthshine from Earth's direction.
    const fill = [new THREE.AmbientLight(0x98958f, 0.42), new THREE.HemisphereLight(0x040405, 0x88847c, 0.54)];
    const earthshine = new THREE.DirectionalLight(EARTHSHINE_COLOR, EARTHSHINE_INTENSITY);
    earthshine.position.copy(this.earthDir).multiplyScalar(1000);
    const lights = [this.sun, ...fill, earthshine];
    for (const light of lights) light.layers.enable(VEIL_LAYER);
    this.scene.add(...lights, this.sun.target);

    const environment = buildEnvironment(renderer, this.sunDir, this.earthDir);
    await tick();

    progress(0.35, 'Deploying base assets');
    this.assets = await AssetManager.create(data.assets, this.terrain, this.sunDir, opts.mobile, environment, tick, (f) =>
      progress(0.35 + f * 0.45),
    );
    this.scene.add(this.assets.group);

    this.rig = new CameraRig(renderer.domElement, this.terrain, this.sunDir);
    this.labels = new LabelLayer(this.container);

    this.post = new PostChain(BLOOM_THRESHOLD);

    this.bindPointer();
    window.addEventListener('resize', () => this.resize());
    this.watchDensity();
    this.applyQuality(this.quality.profile);
    progress(0.85, 'Warming up the renderer');
  }

  /** Moving to another monitor can change the pixel density without changing the window size. */
  private watchDensity() {
    const same = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    same.addEventListener(
      'change',
      () => {
        this.resize();
        this.watchDensity();
      },
      { once: true },
    );
  }

  private applyQuality(p: QualityProfile) {
    if (!this.post) return;
    this.renderer.setPixelRatio(p.pixelRatio);
    const shadow = this.sun.shadow;
    if (shadow.mapSize.x !== p.shadowMapSize) {
      shadow.mapSize.set(p.shadowMapSize, p.shadowMapSize);
      shadow.map?.dispose();
      shadow.map = null;
    }
    this.post.bloomEnabled = p.bloom;
    this.terrain.detail = p.terrainDetail;
    this.terrain.stripsPerFrame = p.tier === 'performance' ? 1 : 2;
    this.boulders.setFraction(p.boulders);
    this.assets.detailScale = p.detailScale;
    this.resize();
    this.opts.onQuality?.(p);
  }

  private bindPointer() {
    const el = this.renderer.domElement;
    const { mouse } = this;
    const down = { x: 0, y: 0, t: -Infinity };
    el.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      mouse.x = e.clientX;
      mouse.y = e.clientY;
      mouse.inside = mouse.stale = true;
    });
    el.addEventListener('pointerleave', () => {
      mouse.inside = false;
      this.setHover(null);
      this.groundHover?.(null);
    });
    el.addEventListener('pointerdown', (e) => {
      down.x = e.clientX;
      down.y = e.clientY;
      // A second finger makes it a pinch, whichever finger leaves first, and a second tap may be a zoom.
      down.t = e.isPrimary && !this.rig.isInteracting ? performance.now() : -Infinity;
    });
    el.addEventListener('pointercancel', () => (down.t = -Infinity));
    el.addEventListener('pointerup', (e) => {
      if (!e.isPrimary || e.button !== 0) return;
      const held = performance.now() - down.t;
      down.t = -Infinity;
      if (held > CLICK.ms || Math.hypot(e.clientX - down.x, e.clientY - down.y) > CLICK.slop) return;
      const touch = e.pointerType !== 'mouse';
      const idle = this.click(e.clientX, e.clientY, touch ? REACH.touch : REACH.mouse);
      this.idleClicks = idle && !touch ? this.idleClicks + 1 : 0;
      if (idle && touch) this.rig.expectSecondTap(e.clientX, e.clientY);
    });
    el.addEventListener('dblclick', (e) => {
      if (this.idleClicks < 2) return;
      this.toNdc(e.clientX, e.clientY);
      this.rig.zoomAt(DOUBLE_CLICK_ZOOM, this.ndc.x, this.ndc.y);
    });
    for (const type of SIGNS_OF_LIFE) window.addEventListener(type, () => this.wake(), { capture: true, passive: true });
  }

  /** Acts on a click at a point of the window. Returns true if it met bare ground and nothing came of it. */
  private click(x: number, y: number, reach: number): boolean {
    if (this.opts.isForLooking?.()) return false;
    const ground = this.groundAt(x, y);
    if (this.groundClick && (!ground || this.groundClick(ground))) return false;
    const id = this.pickAt(x, y, reach);
    if (id) {
      this.opts.onSelect(id);
      return false;
    }
    return !this.opts.onEmptyClick() && ground !== null;
  }

  /**
   * The asset meant by a point of the window: the one right under it, or else the one whose middle is nearest,
   * within `reach` pixels, unless a hill is in front of it.
   */
  pickAt(x: number, y: number, reach = REACH.mouse): string | null {
    const { nearest } = this;
    this.aim(x, y);
    const exact = this.pickExact();
    if (exact) return exact;
    nearest.id = null;
    nearest.gap = reach;
    this.assets.eachVisible(this.compare);
    return nearest.id && !this.isBehindHill(nearest.focus) ? nearest.id : null;
  }

  /** The asset that is aimed at, unless ground well in front of it is what shows there. */
  private pickExact(): string | null {
    const { raycaster, assets } = this;
    raycaster.far = Infinity;
    if (!assets.pick(raycaster)) return null;
    const { origin, direction } = raycaster.ray;
    const hit = traceGround(this.terrain, origin, direction, 2 * this.rig.controls.maxDistance);
    if (hit >= 0) raycaster.far = hit / (1 - HIDDEN_BY);
    return assets.pick(raycaster);
  }

  private readonly compare = (id: string, focus: THREE.Vector3) => {
    const { nearest } = this;
    const p = this.spot.copy(focus).project(this.rig.camera);
    if (p.z > 1) return;
    const gap = Math.hypot((p.x - this.ndc.x) * this.width, (p.y - this.ndc.y) * this.height) / 2;
    if (gap >= nearest.gap) return;
    nearest.id = id;
    nearest.gap = gap;
    nearest.focus.copy(focus);
  };

  private isBehindHill(point: THREE.Vector3): boolean {
    const eye = this.rig.camera.position;
    const distance = eye.distanceTo(point);
    const hit = traceGround(this.terrain, eye, this.spot.copy(point).sub(eye).divideScalar(distance), distance);
    return hit >= 0 && hit < distance * (1 - HIDDEN_BY);
  }

  /** Where the ground is under a point of the window, or null for the sky and the far horizon. The vector is reused. */
  private groundAt(x: number, y: number): THREE.Vector3 | null {
    this.aim(x, y);
    const p = this.terrain.raycast(this.raycaster.ray, this.ground);
    return p && Math.abs(p.x) < 8900 && Math.abs(p.z) < 8900 ? p : null;
  }

  private toNdc(x: number, y: number) {
    this.ndc.set(((x - this.left) / this.width) * 2 - 1, 1 - ((y - this.top) / this.height) * 2);
  }

  private aim(x: number, y: number) {
    this.toNdc(x, y);
    this.raycaster.setFromCamera(this.ndc, this.rig.camera);
  }

  /** Finds out what the mouse points at: after it has moved, and once whatever moved under it has come to rest. */
  private updateHover() {
    const { rig, mouse, assets } = this;
    const looking = this.opts.isForLooking?.();
    if (rig.isMoving || assets.busy || looking) {
      this.sceneMoved = true;
    } else if (this.sceneMoved) {
      this.sceneMoved = false;
      mouse.stale = true;
    }
    if (this.hoverId && (looking || assets.stateOf(this.hoverId) === 'hidden')) mouse.stale = true;
    if (!mouse.stale || !mouse.inside || rig.isInteracting) return;
    mouse.stale = false;
    this.setHover(looking || this.groundHover ? null : this.pickAt(mouse.x, mouse.y));
    this.groundHover?.(looking ? null : this.groundAt(mouse.x, mouse.y));
  }

  /** Reports every finding, new or not: the interface may have moved the highlight elsewhere in the meantime. */
  private setHover(id: string | null) {
    if (id !== this.hoverId) this.renderer.domElement.style.cursor = id ? 'pointer' : '';
    this.hoverId = id;
    this.opts.onHover(id);
  }

  resize() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    const { left, top } = this.container.getBoundingClientRect();
    this.left = left;
    this.top = top;
    const isSameWindow = w === this.width && h === this.height;
    this.width = w;
    this.height = h;
    const profile = this.quality.profile;
    const pr = profile.pixelRatio;
    if (pr !== this.renderer.getPixelRatio()) {
      this.renderer.setPixelRatio(pr);
      this.opts.onQuality?.(profile);
    }
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = `${w}px`;
    this.renderer.domElement.style.height = `${h}px`;
    // Auto changes its mind in the middle of a flight, where a pause would show.
    const reuse = isSameWindow && this.quality.setting === 'auto';
    this.post.setSize(Math.floor(w * pr), Math.floor(h * pr), pr, profile.msaa, reuse);
    this.rig.resize(w, h);
    this.sky.setPixelRatio(pr);
    // Resizing empties the canvas, so the next frame has to be drawn, and it costs time of its own.
    this.quality.resetWindow();
    this.wake();
  }

  /**
   * Something happens or is about to: full frame rate for the next 12 s. Input wakes the scene by itself; call this
   * for anything else that sets something in motion.
   */
  wake() {
    this.awakeUntil = performance.now() + AWAKE_MS;
  }

  /** True once nothing has happened for a while. Whatever still moves by itself counts as something. */
  private isCalm(now: number): boolean {
    if (!this.savesPower || now < this.awakeUntil) return false;
    if (!this.rig.isMoving && !this.assets.busy) return true;
    this.wake();
    return false;
  }

  get size() {
    return { width: this.width, height: this.height };
  }

  get isRunning() {
    return this.running;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.lastFrame = performance.now();
    this.quality.resetWindow();
    this.wake();
    this.renderer.setAnimationLoop(() => this.tick());
  }

  /** Pauses rendering and animation, at any moment, while something covers the scene. What was moving goes on after `start`. */
  stop() {
    if (!this.running) return;
    this.running = false;
    this.renderer.setAnimationLoop(null);
  }

  /**
   * Compiles every shader (in parallel where the browser supports it) and renders one frame, so
   * the cost is paid under the intro or the loader instead of on the first visible frame.
   * @param everything draw what this view does not show as well, which nobody may see
   */
  async warmUp(everything = false) {
    const { renderer } = this;
    const extras = new THREE.Scene();
    extras.add(...this.terrain.bakeMeshes);
    // Programs depend on the kind of target they draw to, so bind the HDR one while compiling.
    renderer.setRenderTarget(this.post.target);
    const compiled = [renderer.compileAsync(extras, this.rig.camera), renderer.compileAsync(this.scene, this.rig.camera)];
    renderer.setRenderTarget(null);
    try {
      await Promise.all(compiled);
    } catch (err) {
      console.warn('Shader pre-compilation skipped', err);
    }
    this.assets.showAllOnce = everything;
    this.frame(0);
  }

  /**
   * A picture of this moment, as fine as the screen itself or as `maxPixels` allows, however coarsely the scene is
   * being drawn. The scene is back to normal before anything else can run.
   */
  snapshot(maxPixels: number): Promise<Blob> {
    const { pixelRatio, msaa } = this.quality.profile;
    const finest = Math.min(window.devicePixelRatio, Math.sqrt(maxPixels / (this.width * this.height)));
    this.setDensity(Math.max(pixelRatio, finest), Math.max(2, msaa));
    this.frame(0);
    // The browser takes its copy of the canvas right here; only the encoding happens later.
    const picture = new Promise<Blob>((resolve, reject) => {
      this.renderer.domElement.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The picture could not be encoded'))));
    });
    this.setDensity(pixelRatio, msaa);
    this.frame(0);
    this.quality.resetWindow();
    return picture;
  }

  /** Changes how finely the scene is drawn, which empties the canvas: draw a frame right after it. */
  private setDensity(pixelRatio: number, samples: number) {
    this.renderer.setPixelRatio(pixelRatio);
    this.post.setSize(Math.floor(this.width * pixelRatio), Math.floor(this.height * pixelRatio), pixelRatio, samples);
    this.sky.setPixelRatio(pixelRatio);
  }

  stats(): RenderStats {
    const p = this.quality.profile;
    return {
      calls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
      frameMs: Math.round(this.frameMs * 10) / 10,
      tier: `${this.quality.setting === 'auto' ? 'auto:' : ''}${p.tier}`,
      pixelRatio: Math.round(p.pixelRatio * 100) / 100,
      boulders: this.boulders.count,
    };
  }

  /**
   * Fits the shadow frustum around the orbit target. The extent moves in power-of-two steps and
   * the centre is snapped to whole shadow texels, so shadow edges stay put while the camera pans.
   */
  private updateShadow() {
    const rig = this.rig;
    const wanted = THREE.MathUtils.clamp(rig.distance * 0.6, 24, 1024);
    const half = Math.pow(2, Math.ceil(Math.log2(wanted)));
    const light = this.sun;
    const sc = light.shadow.camera;
    if (sc.right !== half) {
      sc.left = -half;
      sc.right = half;
      sc.top = half;
      sc.bottom = -half;
      sc.updateProjectionMatrix();
    }
    const texel = (2 * half) / light.shadow.mapSize.x;
    // Basis of the light's view, matching Object3D.lookAt with a +Y up vector.
    const right = this.shadowRight.set(0, 1, 0).cross(this.sunDir).normalize();
    const up = this.shadowUp.copy(this.sunDir).cross(right).normalize();
    const target = rig.controls.target;
    const x = target.dot(right);
    const y = target.dot(up);
    const center = this.shadowCenter
      .copy(target)
      .addScaledVector(right, Math.round(x / texel) * texel - x)
      .addScaledVector(up, Math.round(y / texel) * texel - y);
    light.target.position.copy(center);
    light.position.copy(center).addScaledVector(this.sunDir, SHADOW_DISTANCE);
    light.shadow.normalBias = Math.max(0.015, texel * 1.4);
    this.boulders.setShadowTexel(texel);
    // Redrawn on every other frame while the view is still: enough for turning dishes and wheels.
    const still = center.distanceToSquared(this.shadowDrawn) < 1e-6 && half === this.shadowHalf;
    this.shadowSkipped = still && !this.assets.busy && !this.shadowSkipped;
    this.renderer.shadowMap.needsUpdate = !this.shadowSkipped;
    this.shadowDrawn.copy(center);
    this.shadowHalf = half;
  }

  /**
   * Eye adaptation. Rather than reading the picture back from the GPU, asks how much of the ground
   * being looked at is in sunlight: one probe per frame, spiralling around the orbit target.
   */
  private adapt(dt: number) {
    const { target } = this.rig.controls;
    const i = this.probe++ % PROBES;
    const r = Math.max(8, this.rig.distance * 0.32) * Math.sqrt(i / PROBES);
    const x = target.x + Math.cos(i * 2.4) * r;
    const z = target.z + Math.sin(i * 2.4) * r;
    this.lit[i] = this.terrain.sunVisibility(x, this.terrain.heightAt(x, z, 0.5) + 1.2, z);
    let lit = 0;
    for (const share of this.lit) lit += share / PROBES;
    const wanted = Math.log(EXPOSURE.shade) + (Math.log(EXPOSURE.sun) - Math.log(EXPOSURE.shade)) * THREE.MathUtils.smoothstep(lit, 0, 0.45);
    // Eyes adapt to light quickly and to darkness slowly.
    this.exposure += (wanted - this.exposure) * Math.min(1, dt * (wanted < this.exposure ? 3 : 1.3));
    this.renderer.toneMappingExposure = Math.exp(this.exposure);
    this.assets.overlayGain = EXPOSURE.sun / this.renderer.toneMappingExposure;
  }

  /** One turn of the animation loop, which may leave the last picture up. */
  private tick() {
    const now = performance.now();
    const elapsed = now - this.lastFrame;
    const calm = this.isCalm(now);
    if (calm && elapsed < CALM_FRAME_MS) return;
    this.lastFrame = now;
    this.frameMs += (elapsed - this.frameMs) * 0.1;
    // Frames that are held back on purpose say nothing about what the device can do.
    if (calm !== this.calm) this.quality.resetWindow();
    this.calm = calm;
    if (!calm) this.quality.sample(elapsed);
    if (!this.quality.probing) this.frame(Math.min(0.1, elapsed / 1000));
  }

  /** Moves everything on by `dt` seconds and draws it. With 0 it draws the same moment again. */
  private frame(dt: number) {
    this.time += dt;
    const t = this.time;
    const rig = this.rig;
    this.opts.beforeFrame?.(dt);
    rig.update(dt);
    const cam = rig.camera;
    cam.updateMatrixWorld();
    this.sky.update(cam, dt);

    this.assets.beamWidth = THREE.MathUtils.clamp(rig.distance / 140, 1, 16);
    this.assets.update(t, dt, cam);
    const cut = cam.position.distanceTo(this.lastCamera) > (CUT.distance + rig.distance * CUT.share) * Math.max(1, dt * 60);
    if (this.lastCamera.equals(cam.position) && !this.assets.busy) this.post.trim();
    this.lastCamera.copy(cam.position);
    this.renderer.info.reset();
    this.terrain.update(cam, dt, cut);
    this.boulders.update(cam.position.x, cam.position.z, cut);
    this.updateShadow();
    this.adapt(dt);

    this.updateHover();
    this.post.render(this.renderer, this.scene, cam, this.assets.isDusty);
    this.labels.update(cam, this.width, this.height);
    this.opts.onFrame(dt);
  }
}
