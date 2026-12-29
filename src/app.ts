import * as THREE from 'three';
import { flushSync } from 'svelte';
import type { Satellite } from './types';
import { boardMission, flyMission } from './front-door';
import { worldStore } from './stores/world.svelte';
import { VisibleFrames } from './world/visible-frames';
import { whenVisible } from './world/visible-time';
import { Arc, glide, settle, turnTo } from './world/arc';
import { Line } from './world/line';
import { Out } from './world/out';
import { Lead } from './world/lead';
import { line as pictures } from './world/stops';
import { ROMAN_AT } from './world/ways';
import { STARBASE, StarbaseMark } from './scene/starbase';
import { Coast, Pole } from './scene/ground-photos';
import { isLite } from './lite';
import { TargetLock, ViewMode } from './types';
import { defaultConfig } from './config';
import { DRAW_SCALE, EARTH_RADIUS_KM, EARTH_RADIUS_EQ_KM, MOON_RADIUS_KM, DEG2RAD, RAD2DEG, MAP_W, MAP_H, MOBILE_BREAKPOINT } from './constants';
import { classifyShell } from './data/constellation';
import { TimeSystem } from './simulation/time-system';
import { Earth } from './scene/earth';
import { trackerTexture } from './scene/tracker-texture';
import { CloudLayer } from './scene/cloud-layer';
import { MoonScene } from './scene/moon-scene';
import { SunScene } from './scene/sun-scene';
import { DeepSpaceLayer, TRACKER_VIEW } from './scene/deep-space';
import { RomanStory, stageCover } from './scene/roman-story';
import { MODEL_SCALE } from './scene/roman-orbit';
import { CensusLayer } from './scene/census-layer';
import { TelemetryLayer } from './scene/telemetry-layer';
import { GameLinksLayer } from './scene/game-links';
import { CommandEncounters } from './scene/command-encounters';
import { RomanMissionLayer, ROMAN_SHOTS, type MissionFrame, type RomanShot } from './scene/roman-mission';
import { romanStore } from './stores/roman.svelte';
import { gameStore, GAME_NORADS, LOOKOUT_NORAD, OBJECT_NORAD } from './stores/game.svelte';
import { careerStore } from './stores/career.svelte';
import { welcomePhone } from './ui/command-panel.svelte';
import { SatelliteManager } from './scene/satellite-manager';
import { OrbitRenderer } from './scene/orbit-renderer';
import { satColorGl } from './constants';
import { FootprintRenderer, type FootprintEntry } from './scene/footprint-renderer';
import { BeamConeRenderer } from './scene/beam-cone-renderer';
import { SkyGridRenderer } from './scene/sky-grid-renderer';
import { SkyHud } from './scene/sky-hud';
import { MarkerManager, createDiamondTexture } from './scene/marker-manager';
import { PostProcessing } from './scene/post-processing';
import { getMinZoom, BODIES, PLANETS, type PlanetDef } from './bodies';
import { type GraphicsSettings, DEFAULT_PRESET, getPresetSettings } from './graphics';
import { type SimulationSettings, DEFAULT_SIM_PRESET, getSimPresetSettings } from './simulation';
import { Atmosphere } from './scene/atmosphere';
import { MapRenderer } from './scene/map-renderer';
import { CameraController } from './interaction/camera-controller';
import { InputHandler } from './interaction/input-handler';
import { OrreryController } from './scene/orrery-controller';
import { getMapCoordinates, latLonToSurface, observerFrame, observerFrameInto } from './astro/coordinates';
import { calculateSunPosition } from './astro/sun';
import { evictExpiredTLECaches } from './data/tle-loader';
import { SourceLoader } from './data/source-loader';
import { refreshSelection } from './data/selection';
import { cleanupLocalStorage } from './data/cache-db';
import { getSatellitesByFreqRange } from './data/satnogs';
import { loadStdmag, loadSatnogs, applyStdmag, onCatalogRefresh } from './data/catalog';
import { sourcesStore } from './stores/sources.svelte';
import { timeStore } from './stores/time.svelte';
import { uiStore } from './stores/ui.svelte';
import { beamStore } from './stores/beam.svelte';
import { Tracker } from './tracker/tracker';
import { settingsStore } from './stores/settings.svelte';
import { observerStore } from './stores/observer.svelte';
import { themeStore } from './stores/theme.svelte';
import { UIUpdater } from './ui/ui-updater';
import { GeoOverlay } from './scene/geo-overlay';
import { nearbyCandidates } from './passes/pass-filters';
import { PassForecasts } from './passes/pass-forecasts';
import { passEpoch } from './passes/pass-time';
import { getAzEl, renderToEci } from './astro/az-el';
import { propagate } from 'satellite.js';
import { getCurrentRealTimeEpoch, epochToUnix, epochToGmst, normalizeEpoch, unixToEpoch } from './astro/epoch';
import { sunDirectionECI } from './astro/sun-core';
import { earthShadowFactor, isSolarEclipsed, solarEclipsePossible } from './astro/eclipse';
import { moonPositionECI } from './astro/moon-observer';
import { computePhaseAngle, observerEci, slantRange, estimateVisualMagnitude } from './astro/magnitude';
import { palette } from './ui/shared/theme';
import { chart } from './ui/shared/touch-metrics';
import { soundStore } from './stores/sound.svelte';
import { feedbackStore } from './stores/feedback.svelte';
import { rotatorStore } from './stores/rotator.svelte';
import { rigStore } from './stores/rig.svelte';
import { FeedbackEvent } from './feedback/types';

const EARTH_R = EARTH_RADIUS_KM / DRAW_SCALE, MOON_R = MOON_RADIUS_KM / DRAW_SCALE;
/** As far out as the globe is drawn: from here on it is a dot, and NASA's pictures begin. */
const FAR = 1000;
/** Down onto something, faster and faster; and off again at that speed, to a soft stop. */
const DIVE = (t: number) => Math.pow(t, 2.1);
/** Still going, while something is waited for. */
const DRIFT = (t: number) => 1 - Math.pow(1 - t, 1.6);
const LEAVE = (t: number) => 1 - Math.pow(1 - t, 2.2);

const NONE: ReadonlySet<string> = new Set();

export class App {
  private renderer!: THREE.WebGLRenderer;
  private scene3d!: THREE.Scene;
  private camera3d!: THREE.PerspectiveCamera;
  private scene2d!: THREE.Scene;
  private camera2d!: THREE.OrthographicCamera;

  private timeSystem = new TimeSystem();
  private earth!: Earth;
  private cloudLayer!: CloudLayer;
  private moonScene!: MoonScene;
  private sunScene!: SunScene;
  private deepSpace!: DeepSpaceLayer;
  private census!: CensusLayer;
  private telemetry!: TelemetryLayer;
  private gameLinks = new GameLinksLayer();
  /** Command's close shots: the camera flies in on the hardware for a few seconds. */
  private encounter!: CommandEncounters;
  private encounterSun = new THREE.Vector3();
  /** The flagship's flight, shown on Roman, and how far out the camera was before it. */
  private romanMission!: RomanMissionLayer;
  private romanMissionOn = false;
  private romanLook = false;
  private romanCameraDistance = 12;
  private gameV = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  /** Command, the game: its satellites are catalogue entries, its places are markers. */
  private gameSats: Satellite[] = [];
  private gameSatsRev = -1;
  private gameMarkersRev = -1;
  private commandFocus = 0;
  private censusWasOn = false;
  private censusHoverAt = 0;
  /** The lock last frame, to convert the camera's angle on entering or leaving Roman's inertial frame. */
  private prevLock = TargetLock.EARTH;
  private liveCssClock = 0;
  private romanViewClock = 0;
  /** The scroll story: its camera and states, and the last pose it set. */
  private story!: RomanStory;
  private storyPose: { target: THREE.Vector3; dist: number; dir: THREE.Vector3 } | null = null;
  private bloomDefault = -1;
  private romanMoonCrossing: number | null = null;
  /**
   * Where the Roman lock looks: far out, between Earth and Roman so both are
   * in frame; close in, Roman itself.
   */
  private romanTarget(dist: number) {
    const r = this.deepSpace.roman!.draw;
    const k = THREE.MathUtils.clamp((dist - 20) / (r.length() * 0.9), 0, 1);
    return this._romanLook.copy(r).multiplyScalar(1 - 0.5 * k * k);
  }
  private _romanLook = new THREE.Vector3();
  /** The camera on its way from one place to another (src/world/arc.ts); `to` moves with what it is going to. */
  private trip: { arc: Arc; t: number; dur: number; lastFrame?: number; priorFrame?: number; ease: (t: number) => number; from: THREE.Vector3; to: () => THREE.Vector3; x: [number, number]; y: [number, number]; k: [number, number]; floor: [number, number]; soon: number; then?: () => void; done: () => void } | null = null;
  /** NASA's pictures along the line past Roman, drawn here in place of the globe. */
  private line: Line | null = null;
  private out: Out | null = null;
  private starbase!: StarbaseMark;
  /** What is under the two ways down, photographed. */
  private coast!: Coast;
  private pole!: Pole;
  /** On the way off the pad or down to it. */
  private overPad = false;
  /** All of the globe has loaded. */
  private loaded = false;
  private allLoaded!: () => void;
  private stars: Promise<THREE.Texture> | null = null;
  /** The sky as it hangs over the globe: the map is of the galaxy, the globe's axes are the Earth's. */
  private readonly skyTurn = new THREE.Quaternion();
  /** How it was turned when deep space took over, so that it can be given back the same. */
  private farPose = { x: 0.785, y: 0.42 };

  private satManager!: SatelliteManager;
  private orbitRenderer!: OrbitRenderer;
  private footprintRenderer!: FootprintRenderer;
  private beamConeRenderer!: BeamConeRenderer;
  private skyGridRenderer!: SkyGridRenderer;
  private skyHud!: SkyHud;
  private markerManager!: MarkerManager;
  private postProcessing!: PostProcessing;
  private atmosphere!: Atmosphere;
  private gfx: GraphicsSettings = getPresetSettings(DEFAULT_PRESET);
  private sim: SimulationSettings = getSimPresetSettings(DEFAULT_SIM_PRESET);
  private bloomEnabled = true;
  private atmosphereGlowEnabled = true;
  private lastSphereDetail = 0;
  private starTex!: THREE.Texture;
  private skyGround!: THREE.Mesh; // flat ground disc with projected Earth texture
  private _skyFrame = {
    origin: new THREE.Vector3(), up: new THREE.Vector3(),
    north: new THREE.Vector3(), east: new THREE.Vector3(),
  };

  private orreryCtrl!: OrreryController;

  private satellites: Satellite[] = [];
  private satByNorad = new Map<number, Satellite>();
  private hoveredSat: Satellite | null = null;
  private _hoverSettleFrames = 0;
  private _lastHoverCamX = 0;
  private _lastHoverCamY = 0;
  private _lastHoverCamZ = 0;
  private selectedSats = new Set<Satellite>();
  private selectedSatsVersion = 0;
  private tracker = new Tracker();

  // ── Selection helpers (centralized mutation) ──

  /** Add a satellite to selection, respecting single-select mode. */
  private selectSat(sat: Satellite) {
    const changed = !this.selectedSats.has(sat) || (uiStore.singleSelectMode && this.selectedSats.size > 1);
    if (uiStore.singleSelectMode) {
      // Properly clean up each deselected satellite (release locks, hidden state)
      for (const prev of this.selectedSats) {
        if (prev === sat) continue;
        if (this.lockedSat === prev) this.exitSatLock();
      }
      this.selectedSats.clear();
      if (uiStore.hiddenSelectedSats.size > 0) {
        uiStore.setHiddenSelectedSats(new Set());
      }
    } else if (uiStore.hiddenSelectedSats.has(sat.noradId)) uiStore.toggleSatVisibility(sat.noradId);
    this.selectedSats.add(sat);
    if (changed) this.selectionChanged();
    uiStore.lastAddedSatNoradId = sat.noradId;
    feedbackStore.fire(FeedbackEvent.SatelliteSelected);
  }

  /** Toggle a satellite's selection state. */
  private toggleSat(sat: Satellite) {
    if (this.selectedSats.has(sat)) this.deselectSat(sat);
    else this.selectSat(sat);
  }

  /** Remove a satellite from selection. */
  private deselectSat(sat: Satellite) {
    if (!this.selectedSats.has(sat)) return;
    this.selectedSats.delete(sat);
    this.selectionChanged();
    if (this.lockedSat === sat) {
      this.exitSatLock();
    }
    if (uiStore.hiddenSelectedSats.has(sat.noradId)) {
      const next = new Set(uiStore.hiddenSelectedSats);
      next.delete(sat.noradId);
      uiStore.setHiddenSelectedSats(next);
    }
    feedbackStore.fire(FeedbackEvent.SatelliteDeselected);
  }

  /** Clear entire selection. */
  private clearSelection() {
    const hadSats = this.selectedSats.size > 0;
    // Match deselecting the locked satellite individually. The orrery
    // already uses the inertial frame and supplies its own camera target.
    if (this.activeLock === TargetLock.SAT && !this.orreryCtrl.isOrreryMode) this.exitSatLock();
    else this.lockedSat = null;
    this.selectedSats.clear();
    this.selectionChanged();
    if (uiStore.hiddenSelectedSats.size) uiStore.setHiddenSelectedSats(new Set());
    if (hadSats) feedbackStore.fire(FeedbackEvent.SatelliteDeselected);
  }

  private selectionChanged() {
    this.selectedSatsVersion++;
    this.forecasts.selectionChanged([...this.selectedSats]);
  }
  private activeLock = TargetLock.EARTH;
  private lockedSat: Satellite | null = null;
  private acquiredSatId: number | null = null;
  private viewMode = ViewMode.VIEW_3D;
  private hideUnselected = false;
  private unselectedFade = 1.0;
  private fadingInSats = new Set<Satellite>();
  private prevSelectedSats = new Set<Satellite>();
  private prevSelVersion = -1;
  private cfg = { ...defaultConfig };
  private forecasts = new PassForecasts(uiStore, () =>
    rotatorStore.status === 'connected' || rotatorStore.status === 'connecting');
  private lastPassSatsVersion = -1;
  private overlayEl!: HTMLElement;

  // Reusable temp objects (avoid per-frame allocations)
  private raycaster = new THREE.Raycaster();
  private tmpVec3 = new THREE.Vector3();
  private tmpSphere = new THREE.Sphere();
  private static readonly Y_AXIS = new THREE.Vector3(0, 1, 0);
  private static readonly Z_AXIS = new THREE.Vector3(0, 0, 1);

  // Camera state (3D orbital + 2D orthographic)
  private camera!: CameraController;

  // 2D map renderer
  private mapRenderer!: MapRenderer;
  // 3D apsis sprites
  private periSprite3d!: THREE.Sprite;
  private apoSprite3d!: THREE.Sprite;

  // Input handler (mouse/touch/keyboard events)
  private input!: InputHandler;

  // Geographic overlays (country outlines + lat/lon grid)
  private geoOverlay!: GeoOverlay;

  // UI updater (selection window, hover tooltip, apsis labels)
  private uiUpdater = new UIUpdater();

  // FPS tracking
  private fpsFrames = 0;
  private fpsTime = 0;
  private fpsDisplay = 0;
  private clock = new THREE.Clock();

  // UI elements
  private loadingScreen: HTMLElement | null = null;
  private loadingBar!: HTMLElement;
  private loadingMsg!: HTMLElement;

  async init() {
    this.loadingScreen = document.getElementById('loading-screen')!;
    this.loadingBar = document.getElementById('loading-bar')!;
    this.loadingMsg = document.getElementById('loading-msg')!;

    // The scene that was asked for has the screen, the network and the GPU first: it lets this go once it is up.
    const ready = new Promise<void>((done) => { this.allLoaded = done; });
    if (uiStore.covered) await Promise.race([uiStore.trackerReleased, uiStore.rendererWanted]);
    if (document.hidden && !this.stepping) await whenVisible(document);

    this.setLoading(0.1, 'Creating renderer...');

    // Renderer — insert canvas before the Svelte UI overlay
    this.renderer = new THREE.WebGLRenderer();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    // 3x phones draw at 2x: the difference is invisible, the fill cost is not.
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.autoClear = false;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    document.getElementById('svelte-ui')!.before(this.renderer.domElement);
    // Three restores the context and its own state. The streamed planet maps,
    // closed picture bitmaps and ship reflections have to be made again.
    this.renderer.domElement.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      worldStore.graphicsLost = true;
      this.moonScene?.releaseMaps();
      this.deepSpace?.orbit.releaseTargets();
      this.postProcessing?.releaseTargets();
      this.out?.releaseMaps();
      this.line?.releasePictures();
      this._lead?.clearLight();
    });
    this.renderer.domElement.addEventListener('webglcontextrestored', () => {
      worldStore.graphicsLost = false;
      this.clock.getDelta();
      this.out?.restoreMaps();
      if (this.line?.on) this.line.restorePictures();
    });

    // Cameras
    this.camera3d = new THREE.PerspectiveCamera(settingsStore.fov, window.innerWidth / window.innerHeight, 0.01, 10000);
    this.scene3d = new THREE.Scene();
    this.scene3d.background = new THREE.Color(palette.bg);

    // Post-processing (bloom + tone mapping)
    this.postProcessing = new PostProcessing(this.renderer, this.scene3d, this.camera3d);
    this.postProcessing.setPixelRatio(Math.min(window.devicePixelRatio, 2));

    const aspect = window.innerWidth / window.innerHeight;
    const halfH = MAP_H / 2;
    const halfW = halfH * aspect;
    this.camera2d = new THREE.OrthographicCamera(-halfW, halfW, halfH, -halfH, -10, 10);
    this.camera2d.position.set(0, 0, 5);
    this.camera2d.lookAt(0, 0, 0);
    this.camera = new CameraController(this.camera3d, this.camera2d);

    // A launch or a direct visit to the gallery can keep the tracker (and
    // its input handler) asleep for the whole flight. Fit the shared canvas
    // from its first frame, including a phone rotation during that wait.
    window.addEventListener('resize', () => {
      const w = window.innerWidth, h = window.innerHeight;
      if (!w || !h || worldStore.startupFailed) return;
      this.renderer.setSize(w, h);
      this.camera3d.aspect = w / h;
      this.camera3d.updateProjectionMatrix();
      this.postProcessing.setSize(w, h);
      this.camera.updateCamera2dProjection();
    });

    // On mobile, zoom in so the earth fills the screen nicely
    if (window.innerWidth < MOBILE_BREAKPOINT) {
      const earthR = EARTH_RADIUS_KM / DRAW_SCALE;
      const fovRad = settingsStore.fov * DEG2RAD;
      const aspect = window.innerWidth / window.innerHeight;
      // Use horizontal half-FOV (narrower on portrait) to fit the earth's width
      const hFov = 2 * Math.atan(Math.tan(fovRad / 2) * aspect);
      // Distance where earth fills 65% of viewport width
      const dist = earthR / Math.sin(hFov / 2) / 0.65;
      this.camera.snapDistance(dist);
    }

    this.scene2d = new THREE.Scene();
    this.scene2d.background = new THREE.Color(palette.bg);

    // From here on there is something to draw with: NASA's pictures can be up before the globe is.
    this.mcChannel.port1.onmessage = () => this.animate();
    this.clock.start();
    worldStore.wantLine = () => {
      // Back out through the picture being folded, even if the next
      // destination is another collection or Earth.
      const visit = worldStore.scene === 'place' ? worldStore.at : worldStore.galleryGoal;
      const first = worldStore.scene === 'out' ? undefined : visit?.at ?? visit?.near ?? worldStore.near;
      const found = visit ? !!visit.people : !worldStore.riding && worldStore.people;
      if (!this.line) worldStore.line = this.line = this.makeLine(first, found);
      else this.line.restorePictures(first, found);
    };
    worldStore.wantOut = () => { if (!this.out) worldStore.out = this.out = this.makeOut(); };
    worldStore.attach({
      ready,
      put: (where) => this.put(where),
      fly: (to) => this.fly(to),
      prepare: (where) => this.prepare(where),
      halt: () => this.stopTravel(),
    });
    this.animate();
    // She is about to fly past the planets: the globe can wait until somebody wants it.
    if (worldStore.toFly) { this.loadingScreen.style.visibility = 'hidden'; worldStore.wantOut(); await uiStore.trackerReleased; }
    // Back out of a direct picture wakes this renderer during the fold,
    // before the scene switches to the gallery. Only leaving needs Earth.
    if (worldStore.scene === 'line' || worldStore.scene === 'place') {
      this.loadingScreen.style.visibility = 'hidden';
      worldStore.wantLine();
      await uiStore.trackerReleased;
    }

    if (document.hidden && !this.stepping) await whenVisible(document);
    cleanupLocalStorage();
    // Use the configured detail for the very first set of meshes.
    settingsStore.load();

    // The brightness catalogue is optional. Backfill whichever arrives last,
    // the magnitude data or the orbital elements, without blocking the controls.
    onCatalogRefresh(name => {
      const affected = name === 'stdmag' ? applyStdmag(this.satellites)
        : uiStore.passFreqMinMHz > 0 || uiStore.passFreqMaxMHz > 0;
      if (affected && (this.selectedSats.size || uiStore.nearbyPhase !== 'idle')) {
        uiStore.onFiltersChanged?.();
      }
    });
    void loadStdmag();
    void loadSatnogs();

    // Start texture downloads first (network I/O, non-blocking)
    const texturesDone = this.loadTextures();

    // Parse cached TLE data while textures download (CPU-bound but hidden behind network wait)
    sourcesStore.load();
    void evictExpiredTLECaches(sourcesStore.enabledSources);
    this.watchSourceRecovery();
    const tleFetchDone = this.sourceLoader.load();

    await texturesDone;

    // Orrery controller (after scene + camera + textures are ready)
    this.orreryCtrl = new OrreryController(this.scene3d, this.camera3d, this.camera, {
      setEarthVisible: (v) => this.setEarthVisible(v),
      clearSatSelection: () => { this.clearSelection(); this.hoveredSat = null; },
      setViewMode3D: () => {
        // Restore the orbital lens and remove the horizon before framing the planets.
        if (this.viewMode === ViewMode.VIEW_SKY) return this.exitSkyView();
        this.viewMode = ViewMode.VIEW_3D;
        uiStore.viewMode = ViewMode.VIEW_3D;
      },
      setActiveLock: (lock) => { this.activeLock = lock; },
      onMoonClicked: () => {
        this.activeLock = TargetLock.MOON;
        this.camera.snapTarget3d(this.moonScene.drawPos);
        this.camera.snapDistance(3.0);
      },
    });

    this.setLoading(0.9, 'Wiring controls...');
    this.wireStores();
    this.input = new InputHandler(this.renderer.domElement, this.camera, {
      getViewMode: () => this.viewMode,
      getOrreryMode: () => this.orreryCtrl.isOrreryMode,
      getActiveLock: () => this.activeLock,
      // Close enough to Roman to look into the barrel, about 5 m out at its scale.
      getMinZoom: () => (this.activeLock === TargetLock.ROMAN ? 0.1 : getMinZoom(this.activeLock)),
      clearTargetLock: () => {
        // A pan takes over at the current point, without flying back to Earth.
        if (this.lockedSat) {
          this.hold(TargetLock.NONE);
          this.acquiredSatId = uiStore.lockedSatNoradId = null;
        }
        this.lockedSat = null;
        this.activeLock = TargetLock.NONE;
      },
      // A press that ended a close shot was for that, not for what lay under it.
      onSelect: (e) => { if (!this.encounter.swallowing) this.handleClick(e); },
      onDoubleClick3D: () => { if (!this.encounter.swallowing) this.handleDoubleClickLock(); },
      onDoubleClick2D: () => {
        if (this.hitTestObserver()) { this.enterSkyView(); return; }
        if (this.hoveredSat) { this.handleDoubleClickLock(); return; }
        if (this.selectedSats.size > 0) this.clearSelection();
        if (this.lockedSat) this.exitSatLock();
        this.activeLock = TargetLock.EARTH;
      },
      onDoubleClickSky: () => this.skyHud.handleDoubleClick(this.hoveredSat),
      onOrreryClick: () => this.orreryCtrl.handleClick(this.raycaster, this.input.mouseNDC),
      onToggleViewMode: () => uiStore.onToggleViewMode?.(),
      onToggleSkyView: () => this.toggleSkyView(),
      onSkyClick: (ndcX, ndcY) => this.skyHud.handleClick(ndcX, ndcY),
      onSkyDrag: (dx, dy) => this.skyHud.handleDrag(dx, dy),
      onZoom: (delta) => this.zoomed(delta),
      tryStartObserverDrag: start => !this.encounter.swallowing && this.tryStartObserverDrag(start),
      onObserverDrag: () => this.handleObserverDrag(),
      tryStartOrbitScrub: () => !this.encounter.swallowing && this.tryStartOrbitScrub(),
      onOrbitScrub: () => this.handleOrbitScrub(),
    });

    this.setLoading(1.0, 'Ready!');
    // A provider can take two timeouts to answer. Let the globe, controls and
    // travel start independently. Apply even a cached result only after the
    // scene is wired. SourceLoader returns null for a superseded request.
    this.loaded = true;
    await Promise.all([
      tleFetchDone.then(results => { if (results) this.applySources(results); }),
      this.warm().then(() => {
        this.allLoaded();
        if (this.stepping) this.exposeRecorder();
      }),
    ]);
  }

  private readonly stepping = new URLSearchParams(location.search).has('record');

  /**
   * window.__rec, for rendering video: hold() stops the frame loop; frame(t,
   * dt) puts the story at `t` screens, advances everything by `dt` seconds,
   * draws one frame, and resolves once the page has painted it.
   */
  private exposeRecorder() {
    document.documentElement.classList.add('recording');
    let simTime = 0;
    (window as unknown as { __rec: unknown }).__rec = {
      hold: (on = true) => {
        const was = this.held;
        this.held = on;
        if (was && !on) { this.clock.getDelta(); this.animate(); }
      },
      // Everything is drawn here, synchronously, with no wait on the page's
      // own frames: a recording tab in the background (where the browser
      // throttles animation frames) renders as fast as one in front.
      frame: (t: number | null, dt = 1 / 60) => {
        if (t != null) { uiStore.romanStoryDrive = t; uiStore.romanStoryT = t; }
        simTime += dt;
        // The words and the story's state, applied now.
        flushSync();
        flushSync();
        // CSS animations follow the recording's clock, not the wall's.
        for (const a of document.getAnimations()) { a.pause(); a.currentTime = simTime * 1000; }
        this.forcedDt = dt;
        this.animate();
        uiStore.onRecordFrame?.();
        flushSync();
      },
      release: () => { uiStore.romanStoryDrive = null; },
      /** Whether the observatory's model is in, so recording can start. */
      ready: () => !!this.deepSpace.orbit.model,
      /** The recording's clock, in seconds: a resumed recording picks up where it was. */
      setTime: (s: number) => { simTime = s; },
      /** End the story the way a reader does, scrolling past its end, and hand over to the tracker. */
      exit: () => { uiStore.romanStoryDrive = null; uiStore.onExitStory?.('end'); },
    };
  }

  /**
   * Development: window.__roman.go('storm') flies a good pilot to that moment
   * of the mission and leaves it there; go('storm', { pilot: 'careless', seed: 4 })
   * another one. shot('light') holds a camera, shot(null) lets go. Pausing the
   * clock freezes the picture.
   */
  private exposeRomanMission() {
    if (!import.meta.env.DEV) return;
    (window as unknown as { __roman: unknown }).__roman = {
      shots: ROMAN_SHOTS,
      moments: ['start', 'array', 'antenna', 'visor', 'burn', 'day9', 'storm', 'dish', 'published', 'arrive', 'settle', 'field', 'aim', 'light', 'home', 'won', 'lost'],
      shot: (name: RomanShot | null) => { this.romanMission.pinned = name; },
      go: async (moment: string, opts: { pilot?: 'good' | 'okay' | 'careless' | 'lazy' | 'absent'; seed?: number } = {}) => {
        const [{ fly }] = await Promise.all([import('./game/roman-pilot'), romanStore.load()]);
        if (gameStore.phase !== 'off') gameStore.close();
        gameStore.open('roman-l2');
        const sim = romanStore.newSim(opts.seed ?? 3)!;
        const moving = (id: string) => () => sim.deploy?.id === id && sim.deploy.moving && sim.parts[sim.deploy.id] > 0.35;
        const until: Record<string, () => boolean> = {
          start: () => true, array: moving('array'), antenna: moving('antenna'), visor: moving('visor'),
          burn: () => !!sim.burn && sim.burn.done > sim.burn.dv * 0.3, day9: () => sim.day >= 9, storm: () => !!sim.safe,
          dish: () => !!sim.safe?.dish, published: () => sim.t >= sim.sky.published, arrive: () => sim.arriving,
          settle: () => !!sim.insertion?.on && sim.insertion.done > 4, field: () => sim.atL2, aim: () => !!sim.field && sim.slew > 0.5,
          light: () => sim.shooting && sim.expose > 0.6, home: () => sim.shooting && sim.home > 0.4, won: () => false, lost: () => false,
        };
        let seed = 41;
        fly(sim, opts.pilot ?? (moment === 'lost' ? 'lazy' : 'good'), () => ((seed = (seed * 16807) % 2147483647) / 2147483647), until[moment] ?? (() => true));
        gameStore.flyRoman(sim);
        return { moment, day: sim.day, outcome: sim.outcome, years: sim.score };
      },
    };
    // /command?roman=storm opens the page at that moment, for a phone with no console.
    const at = new URLSearchParams(location.search).get('roman');
    if (at != null) history.replaceState(history.state, '', '/command');
    if (at != null) setTimeout(() => (window as unknown as { __roman: { go: (m: string) => void } }).__roman.go(at || 'start'), 2500);
  }

  /** The mission's camera and clock, for this frame. */
  private missionFrame(dt: number, epoch: number): MissionFrame {
    const busy = uiStore.romanStoryActive || uiStore.covered || uiStore.censusActive || this.orreryCtrl.isOrreryMode || this.activeLock === TargetLock.PLANET;
    return {
      dt, t: epochToUnix(epoch), camera: this.camera3d, target: this.camera.target3d, crossing: romanStore.crossing, focus: romanStore.focus,
      allowed: this.viewMode === ViewMode.VIEW_3D && !busy, locked: this.activeLock === TargetLock.ROMAN,
      free: uiStore.mobileFreeFraction,
    };
  }

  /** The flagship begins and ends: its path on the globe, and the camera taken and given back. */
  private syncRomanMission() {
    this.deepSpace.setPath(romanStore.path);
    if (romanStore.active === this.romanMissionOn) return;
    this.romanMissionOn = romanStore.active;
    // Its name leads to the story, which would take a flight off the screen by accident.
    this.deepSpace.setPickable(!this.romanMissionOn);
    if (this.romanMissionOn) {
      this.deepSpace.loadModel();
      if (this.lockedSat) this.exitSatLock();
      if (uiStore.censusActive) { if (uiStore.isMobile) uiStore.openMobileSheet('command'); else uiStore.censusOpen = false; }
      if (this.orreryCtrl.isOrreryMode) { this.orreryCtrl.exitOrrery(); this.orreryCtrl.navigateToEarth(); }
      if (this.viewMode === ViewMode.VIEW_SKY) this.exitSkyView();
      if (this.viewMode === ViewMode.VIEW_2D) { this.viewMode = ViewMode.VIEW_3D; uiStore.viewMode = ViewMode.VIEW_3D; }
      this.romanCameraDistance = this.activeLock === TargetLock.EARTH ? THREE.MathUtils.clamp(this.camera.targetDistance, 6, 40) : 12;
      return;
    }
    this.romanMission.stop();
    // Back over the globe, as far out as it was. A story opened since has the camera, and a lock chosen since is the player's.
    if (uiStore.romanStoryActive || this.activeLock !== TargetLock.ROMAN) return;
    this.stopTravel();
    this.activeLock = TargetLock.EARTH;
    this.camera.setTargetDistance(this.romanCameraDistance);
  }

  private setLoading(progress: number, msg: string) {
    this.loadingBar.style.width = `${progress * 100}%`;
    this.loadingMsg.textContent = msg;
  }

  private liteMode = isLite;

  /** The sky: a map of the galaxy, turned to where the galaxy is over the Earth. */
  private loadStars() {
    // North of the galaxy is at the foot of the picture. Its middle and its pole, in the Earth's own axes (J2000): x, z, -y.
    const mid = new THREE.Vector3(-0.0548756, -0.4838350, 0.8734371), pole = new THREE.Vector3(-0.8676661, 0.4559838, 0.1980764);
    this.skyTurn.setFromRotationMatrix(new THREE.Matrix4().makeBasis(mid, pole, new THREE.Vector3().crossVectors(mid, pole)));
    const small = '/textures/stars.lite.webp';
    return (this.stars ??= trackerTexture(this.liteMode ? small : '/textures/stars.webp', 'sky', this.liteMode ? undefined : small)
      .then((texture) => {
        texture.flipY = false;
        texture.mapping = THREE.EquirectangularReflectionMapping;
        texture.colorSpace = THREE.SRGBColorSpace;
        return texture;
      }));
  }

  // ── From place to place (src/stores/world.svelte.ts says where, and in what order) ──
  private makeLine(first: string | undefined, found: boolean) {
    return new Line(this.renderer, this.loadStars(), this.liteMode, worldStore.still, {
      onMove: (s) => { const l = pictures(uiStore.voyageFound || worldStore.people).length - 1; worldStore.k = 4 + (s < 0 ? s * 0.6 : Math.min(l, s)); },      // (from 3.4, where the flight out to them ends)
      onNear: (id) => worldStore.passing(id),
    }, this.lead, () => (this.out ? { view: this.out.cam.quaternion, sky: this.skyTurn } : null),
      first, found);
  }
  /** Starship, for as long as she is in front of the camera: the same one all the way out. */
  private get lead() { return (this._lead ??= new Lead(this.renderer)); }
  private _lead: Lead | null = null;
  private makeOut() {
    const out = new Out(this.renderer, this.loadStars(), this.lead, this.skyTurn, this.liteMode, worldStore.still, {
      onMove: (k) => { worldStore.k = k; },
      onPass: (id) => {
        worldStore.pass(id);
        // Give Beta Carinae the last flyby to load before the camera arrives.
        if (id === 'neptune' && worldStore.riding) worldStore.wantLine?.();
      },
    });
    out.homeward = () => {
      const { x, y } = this.farPose, a = x + (epochToGmst(timeStore.epoch) + this.cfg.earthRotationOffset) * DEG2RAD, d = new THREE.Vector3(Math.sin(a) * Math.cos(y), Math.sin(y), Math.cos(a) * Math.cos(y));
      return { p: d.clone().multiplyScalar(FAR * DRAW_SCALE), q: new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(d, new THREE.Vector3(), new THREE.Vector3(0, 1, 0))), fov: settingsStore.fov };
    };
    return out;
  }
  /** The camera's angles over a point of the Earth, in the frame that turns with it. */
  private over(lat: number, lon: number): [number, number] {
    const e = latLonToSurface(lat, lon, 0, 0);
    return [Math.atan2(e.x, e.z), Math.asin(e.y / e.length())];
  }
  /** The angle round a body from which it is seen lit, its night side showing at one edge; from `from` if that will do. In the turning frame. */
  private lit(from: number | null) {
    const epoch = this.timeSystem.currentEpoch, sun = calculateSunPosition(epoch), turn = (epochToGmst(epoch) + this.cfg.earthRotationOffset) * DEG2RAD, x = Math.atan2(sun.x, sun.z) - turn;
    const off = from == null ? -0.95 : Math.atan2(Math.sin(from - x), Math.cos(from - x));
    return x + THREE.MathUtils.clamp(off, -1.0, 1.0);
  }
  /** Out of whatever view of the globe is up, back to the plain one. */
  private plain() {
    if (this.lockedSat) this.exitSatLock();
    if (this.viewMode === ViewMode.VIEW_SKY) this.exitSkyView();
    if (this.viewMode === ViewMode.VIEW_2D) { this.viewMode = ViewMode.VIEW_3D; uiStore.viewMode = ViewMode.VIEW_3D; }
    if (this.orreryCtrl.isOrreryMode || this.activeLock === TargetLock.PLANET) { this.orreryCtrl.exitOrrery(); this.orreryCtrl.navigateToEarth(); }
    if (uiStore.censusOpen) uiStore.censusOpen = false;
    this.camera.stopInertia();
  }
  /** Hold the camera to another body, the view staying as it is: some turn with the Earth, some stand still against the stars. */
  private hold(lock: TargetLock) {
    const still = (l: TargetLock) => l === TargetLock.ROMAN || l === TargetLock.SAT || l === TargetLock.PLANET, turn = (epochToGmst(timeStore.epoch) + this.cfg.earthRotationOffset) * DEG2RAD;
    if (still(this.activeLock) !== still(lock)) this.camera.setAngleX(this.camera.angleX + (still(lock) ? turn : -turn));
    this.activeLock = this.prevLock = lock;
  }
  private get moonAt() { return this.moonScene.drawPos; }
  /** Which way the Moon's south pole is from its middle: it leans, so as always to have one side to the Earth. */
  private get southward() { const m = this.moonScene.mesh.matrix.elements; return this._south.set(-m[4], -m[5], -m[6]).normalize(); }
  private _south = new THREE.Vector3();
  /** The angles from right over it, a little short of straight down, in the frame that turns with the Earth. */
  private overPole(): [number, number] { const { x, y } = RomanStory.anglesOf(this.southward); return [x - (epochToGmst(timeStore.epoch) + this.cfg.earthRotationOffset) * DEG2RAD, y + 0.02]; }
  /** The photographs of the ground there, on their way; it is waited for them, but not long. */
  private async prepare(where: 'pad' | 'pole') {
    if (where === 'pole') this.moonScene.loadDetail(true);
    const p = where === 'pad' ? this.coast : this.pole;
    p.load();
    for (let n = 0; !p.ready && n < 40; n++) await new Promise((next) => setTimeout(next, 60));
  }
  /** What is seen of them from here. */
  private photograph(sun: THREE.Vector3, turn: number) {
    const eye = this.camera3d.position, km = this.overPad ? (eye.length() - EARTH_R) * DRAW_SCALE : 1e9, off = this._off.copy(eye).sub(this.moonAt), high = off.length();
    this.coast.group.rotation.y = turn; this.coast.update(km, sun, 1 - THREE.MathUtils.smoothstep(km, 260, 1500)); this.cloudLayer.setFade(this.overPad ? THREE.MathUtils.smoothstep(km, 400, 1700) : 1);
    this.pole.update(high < 2 && off.dot(this.southward) > high * 0.8 ? (high - MOON_R) * DRAW_SCALE : 1e9, sun, 1);
  }
  private _off = new THREE.Vector3();
  private get travelWidth() { return Math.min(1, (innerWidth / innerHeight) * 1.25); }
  /** A failed direct landing and a flight from Earth share the same view. */
  private moonView() {
    const turn = (epochToGmst(timeStore.epoch) + this.cfg.earthRotationOffset) * DEG2RAD;
    const x = this.lit(Math.atan2(-this.moonAt.x, -this.moonAt.z) - turn);
    return { x, y: -0.42, distance: MOON_R + 1.35 / this.travelWidth };
  }
  /** The camera at once to where another scene hands over. */
  private put(where: 'pad' | 'moon' | 'pole' | 'far' | 'orbit') {
    this.stopTravel(); this.plain(); this.catchUp(); this.timeSystem.currentEpoch = timeStore.epoch;
    // Continue can return to a paused mission with no new focus event.
    // Only request its pullback once the handoff has actually happened.
    this.fromPad = where === 'orbit' && !gameStore.isFlagship;
    if (where === 'moon' || where === 'pole') {
      this.moonScene.update(timeStore.epoch); this.hold(TargetLock.MOON); this.camera.snapTarget3d(this.moonAt);
      if (where === 'moon') {
        const { x, y, distance } = this.moonView();
        this.camera.snapAngles(x, y); this.camera.snapDistance(distance);
        return;
      }
      this.camera.snapAngles(...this.overPole()); this.camera.snapDistance(MOON_R + 0.022);
      return;
    }
    this.hold(TargetLock.EARTH); this.camera.snapTarget3dXYZ(0, 0, 0);
    if (where === 'far') { this.camera.snapAngles(this.farPose.x, this.farPose.y); this.camera.snapDistance(FAR); return; }
    const [x, y] = this.over(STARBASE.lat, STARBASE.lon); this.camera.snapAngles(where === 'orbit' ? x + 0.12 : x, where === 'orbit' ? y - 0.05 : y); this.camera.snapDistance(EARTH_R + (where === 'orbit' ? 0.9 : 0.014)); this.overPad = where === 'pad';
  }
  private async loadRomanPath() {
    uiStore.romanPath = 'loading';
    try {
      await this.deepSpace.load();
      this.romanMoonCrossing = this.deepSpace.moonCrossing;
      uiStore.romanPath = 'ready';
    } catch (e) {
      uiStore.romanPath = 'failed';
      console.warn('[deep-space] ephemeris failed to load', e);
    }
  }
  /** The route is waiting for the current leg. When another view takes the
   * camera, release that wait without starting the leg's follow-up drift. */
  private stopTravel() {
    const trip = this.trip;
    this.trip = null;
    trip?.done();
  }
  /**
   * Fly there. Down onto the pad or the Moon's pole it speeds up all the way, and says it is there while it is still moving: the scene that takes over
   * comes up in the same movement, and slows down in it.
   */
  private async fly(to: 'earth' | 'moon' | 'roman' | 'coast' | 'pad' | 'pole' | 'far'): Promise<void> {
    this.fromPad = false;
    // Direct mission and design links start in their own view. Returning
    // from a flight still needs the approach, even on the first visit.
    if (to === 'earth' && !this.landedOnce && worldStore.start.stop === 'earth') {
      // A fast import may have removed the design parameter already.
      if (gameStore.phase !== 'off' || new URLSearchParams(location.search).has('d') ||
          uiStore.designerOpen || uiStore.activeMobileSheet === 'designer') {
        this.landedOnce = true;
        worldStore.k = 1;
        return;
      }
      this.camera.snapAngles(this.lit(this.camera.angleX), this.camera.angleY);
    }
    // Only the 3D view computes Roman's position. Leave the map or orrery
    // before waiting for it, even on a cold tracker.
    this.plain();
    // Use the flight to load the model. Only its position is needed to set off.
    if (to === 'roman') {
      this.deepSpace.loadModel();
      for (let n = 0; !this.deepSpace.roman && n < 200; n++) {
        if (uiStore.romanPath === 'failed') return;
        await new Promise((next) => setTimeout(next, 60));
        if (worldStore.stop !== 'roman') return;
      }
      if (!this.deepSpace.roman) return;
    }
    this.landedOnce = true; this.stopTravel();
    const wide = this.travelWidth, low = this.camera.distance - this.floor < 0.2, zero = new THREE.Vector3(), from = this.activeLock, f0 = this.floor;
    if (to === 'coast') { const [x, y] = this.over(STARBASE.lat, STARBASE.lon); void this.prepare('pad'); this.hold(TargetLock.EARTH); return this.travel(() => zero, EARTH_R + 1.7 / wide, x, y, 0.6, { f0, f1: EARTH_R, soon: 0.82, then: () => void this.travel(() => zero, EARTH_R + 0.95 / wide, x, y, 0.5, { f0: EARTH_R, f1: EARTH_R, ease: DRIFT, dur: 16 }) }); }
    if (to === 'pad') { const [x, y] = this.over(STARBASE.lat, STARBASE.lon); this.hold(TargetLock.EARTH); this.overPad = true; void this.prepare('pad'); return this.travel(() => zero, EARTH_R + 0.008, x, y, 0, { ease: DIVE, dur: 2.8, f0, f1: EARTH_R, soon: 0.8 }); }
    if (to === 'pole') { this.hold(TargetLock.MOON); const [x, y] = this.overPole(); return this.travel(() => this.moonAt, MOON_R + 0.012, x, y, 2, { ease: DIVE, dur: 2.3, f0, f1: MOON_R, soon: 0.8 }); }
    if (to === 'moon') {
      void this.prepare('pole'); this.hold(TargetLock.MOON);
      const { x, y, distance } = this.moonView();
      return this.travel(() => this.moonAt, distance, x, y, 2, { f0, f1: MOON_R, ease: low ? LEAVE : glide, soon: 0.86, then: () => void this.travel(() => this.moonAt, MOON_R + 0.95 / wide, x + 0.10, -0.72, 2, { f0: MOON_R, f1: MOON_R, ease: DRIFT, dur: 18 }) });
    }
    if (to === 'far') { const same = from === TargetLock.EARTH; this.hold(TargetLock.EARTH); return this.travel(() => zero, FAR, same ? this.camera.angleX + 0.5 : this.camera.angleX, 0.42, 3.4, { f0, f1: EARTH_R, ease: low ? LEAVE : glide }).then(() => { this.farPose = { x: this.camera.angleX, y: this.camera.angleY }; this.line?.meet(this.camera3d.quaternion, this.skyTurn); }); }
    if (to === 'roman') { this.hold(TargetLock.ROMAN); const p = this.romanShot(), { x, y } = RomanStory.anglesOf(p.dir); return this.travel(() => this.romanShot().target, p.dist, x, y, 3, { f0, f1: 0, ease: low ? LEAVE : settle }); }
    const here = from === TargetLock.EARTH && this.camera.distance < 40; this.hold(TargetLock.EARTH);
    return this.travel(() => zero, 11 / wide, here || low ? this.camera.angleX : this.lit(null), 0.36, 1, { f0, f1: EARTH_R, ease: low || this.camera.distance > 500 ? LEAVE : settle });
  }
  private landedOnce = false;
  private warming = false;
  /** The globe drawn once while something else has the screen, so that its first frame is not made in the middle of flying to it. */
  private async warm() {
    if (!uiStore.covered) return;
    if (worldStore.stop === 'pad') this.coast.load();
    try { await Promise.race([this.renderer.compileAsync(this.scene3d, this.camera3d), new Promise((next) => setTimeout(next, 6000))]); } catch { /* compiled when it is drawn, then */ }
    if (document.hidden && !this.stepping) await whenVisible(document);
    if (!uiStore.covered) return;
    this.warming = this.held = true; try { this.forcedDt = 1 / 60; this.animate(); } finally { this.warming = this.held = false; }
  }
  /** Starship has just brought a mission up: the globe comes in from close over where it is. */
  private fromPad = false;
  /** Below this there is ground: height over it is what a zoom goes by, close in. */
  private get floor() { return this.activeLock === TargetLock.MOON ? MOON_R : this.activeLock === TargetLock.EARTH ? EARTH_R : 0; }
  /** Where Roman is looked at from: as its story does when it gets there, so that the one goes on from the other. */
  private romanShot() { const p = this.story.pose(ROMAN_AT); return { ...p, dist: p.dist * (innerWidth < innerHeight ? 1.25 : 1) }; }
  private travel(to: () => THREE.Vector3, d: number, x: number, y: number, k: number, o: { f0: number; f1: number; ease?: (t: number) => number; dur?: number; /** How much of the way counts as there: what comes next may begin. */ soon?: number; /** And what the camera does once it has got to the end, if nothing has. */ then?: () => void }): Promise<void> {
    const c = this.camera, from = c.target3d.clone(), arc = new Arc(Math.max(0.004, c.distance - o.f0), Math.max(0.004, d - o.f1), from.distanceTo(to())), was = worldStore.k;
    const dur = worldStore.still ? 0.01 : o.dur ?? THREE.MathUtils.clamp(1.1 + arc.length * 0.27, 1.4, 4.4);
    c.stopInertia();
    return new Promise((done) => { this.trip = { arc, t: 0, dur, ease: o.ease ?? glide, from, to, x: [c.angleX, turnTo(c.angleX, x)], y: [c.angleY, y], k: [was, k], floor: [o.f0, o.f1], soon: o.soon ?? 1, then: o.then, done: () => done() }; });
  }
  /** One frame of a flight. */
  private advance(dt: number) {
    const T = this.trip!, c = this.camera;
    // Limit an isolated stall. Look back two draws so alternating cheap and
    // expensive frames keep pace with the visible clock, down to 2 fps.
    const cadence = Math.max(T.lastFrame ?? 0, T.priorFrame ?? 0);
    const limit = THREE.MathUtils.clamp(cadence * 1.5, 0.05, 0.5);
    T.priorFrame = T.lastFrame;
    T.lastFrame = dt;
    T.t = Math.min(1, T.t + Math.min(dt, limit) / T.dur);
    const e = T.ease(T.t), a = T.arc.across(e), dive = T.ease === DIVE, turned = dive ? glide(Math.min(1, T.t * 1.35)) : e;
    c.snapTarget3d(this.tmpVec3.copy(T.from).lerp(T.to(), a)); c.snapDistance(THREE.MathUtils.lerp(T.floor[0], T.floor[1], T.arc.across(e)) + T.arc.distance(e));
    c.snapAngles(THREE.MathUtils.lerp(T.x[0], T.x[1], turned), THREE.MathUtils.lerp(T.y[0], T.y[1], turned)); worldStore.k = THREE.MathUtils.lerp(T.k[0], T.k[1], e);
    // (A dive hands over before its end, at full speed.)
    if (T.t >= T.soon) T.done();
    if (T.t >= 1) { this.trip = null; if (T.floor[1] !== EARTH_R || !(dive || T.then)) this.overPad = false; T.done(); T.then?.(); }
  }
  /** The zoom has been moved by hand: past the ends of what there is to zoom, something else begins. */
  private zoomed(delta: number) {
    if (this.trip || worldStore.going || worldStore.scene !== 'space' || this.orreryCtrl.isOrreryMode || uiStore.romanStoryActive || this.romanMissionOn) return;
    const c = this.camera, d = c.targetDistance, L = this.activeLock;
    if (delta < 0) {
      this.pushed = 0;
      // Away from the Moon or Roman the Earth comes back into the middle; far enough out, it is a dot, and the pictures are next.
      if (L === TargetLock.MOON && d > 40) { this.activeLock = this.prevLock = TargetLock.EARTH; worldStore.at = { stop: 'earth' }; worldStore.stop = 'earth'; }
      if (d > FAR * 0.8) { c.setTargetDistance(FAR * 0.8); worldStore.go({ stop: 'deep', near: worldStore.near }); }
      return;
    }
    if (d > getMinZoom(L) * 1.004) { this.pushed = 0; return; }
    // Up against the ground: over the pad, or over the Moon, on through.
    this.pushed += Math.min(1, delta); if (this.pushed < 3) return; this.pushed = 0;
    if (L === TargetLock.MOON) worldStore.go({ stop: 'moon' });
    else if (L === TargetLock.EARTH) { const [x, y] = this.over(STARBASE.lat, STARBASE.lon); if (Math.hypot(Math.atan2(Math.sin(c.angleX - x), Math.cos(c.angleX - x)) * Math.cos(y), c.angleY - y) < 0.30) worldStore.go({ stop: 'pad' }); }
  }
  private pushed = 0;
  /** Where the view is along the line of places, when it is moved by hand. */
  private mark() {
    if (this.trip || worldStore.going || worldStore.scene !== 'space') return; const d = this.camera.distance;
    const k = this.activeLock === TargetLock.MOON ? 2 : this.activeLock === TargetLock.ROMAN ? 3 : d < 40 ? 1 : 1 + (3 * Math.log(d / 40)) / Math.log(FAR / 40);
    if (Math.abs(k - worldStore.k) > 0.004) worldStore.k = k;
  }

  private async loadTextures() {
    const lite = this.liteMode;
    const map = (path: string, kind: 'earth' | 'blank') => {
      const small = '/textures/' + path + '.lite.webp';
      const backup = kind === 'blank' ? undefined : '/textures/' + kind + '/thumb.lite.webp';
      return lite ? trackerTexture(small, kind, backup) : trackerTexture('/textures/' + path + '.webp', kind, small);
    };
    const textures = [
      map('earth/color', 'earth'),
      map('earth/night', 'blank'),
      trackerTexture('/textures/ui/sat_sprites.png', 'sprite', '/textures/ui/sat_icon.png'),
      map('earth/clouds', 'blank'),
      ...(lite ? [] : [
        trackerTexture('/textures/earth/normal.webp', 'normal'),
        trackerTexture('/textures/earth/displacement.webp', 'blank'),
      ]),
    ];
    // Even the preview can stall. Keep it off Earth's critical path, but
    // start detail immediately for a handoff from the lunar base.
    const detail = settingsStore.graphics.sphereDetail;
    this.moonScene = new MoonScene(lite, detail);
    if (worldStore.scene === 'base') this.moonScene.loadDetail();
    let loaded = 0;
    const total = textures.length;
    this.setLoading(0.1, 'Loading textures (0/' + total + ')...');
    const [starTex, ...results] = await Promise.all([this.loadStars(), ...textures.map(async (request) => {
      const texture = await request;
      loaded++;
      this.setLoading(0.1 + (loaded / total) * 0.35, 'Loading textures (' + loaded + '/' + total + ')...');
      return texture;
    })]);
    const [dayTex, nightTex, satTex, cloudTex, earthNormal, earthDisp] = results;
    for (const tex of [dayTex, nightTex, cloudTex, earthNormal, earthDisp]) {
      if (!tex) continue;
      tex.flipY = false;
      tex.colorSpace = THREE.NoColorSpace;
    }
    cloudTex.generateMipmaps = false;
    cloudTex.minFilter = THREE.LinearFilter;

    this.starTex = starTex;
    this.scene3d.background = starTex;
    { const e = new THREE.Euler().setFromQuaternion(this.skyTurn.clone().invert()); this.scene3d.backgroundRotation.set(-e.x, -e.y, -e.z); }

    // Pre-upload the tracker textures to GPU behind the loading screen
    for (const tex of results) {
      if (document.hidden && !this.stepping) await whenVisible(document);
      this.renderer.initTexture(tex);
      // Behind another scene, one at a time: together they would hold its picture still.
      if (uiStore.covered || this.line?.on || this.out?.on) await new Promise((next) => setTimeout(next, 50));
    }

    if (document.hidden && !this.stepping) await whenVisible(document);
    this.setLoading(0.5, 'Building scene...');

    // Earth
    this.earth = new Earth(dayTex, nightTex, earthNormal ?? null, earthDisp ?? null, cloudTex, detail);
    this.scene3d.add(this.earth.mesh);

    // Sky-view ground disc: flat plane with projected Earth texture for realistic ground
    this.skyGround = new THREE.Mesh(
      new THREE.CircleGeometry(5, 64),
      new THREE.ShaderMaterial({
        uniforms: {
          dayTexture: { value: dayTex },
          gmstRad: { value: 0 },
        },
        vertexShader: `
          varying vec3 vWorldPos;
          void main() {
            vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform sampler2D dayTexture;
          uniform float gmstRad;
          varying vec3 vWorldPos;
          const float PI = 3.14159265;
          void main() {
            vec3 dir = normalize(vWorldPos);
            // ECI to ECEF: rotate around Y by -gmstRad
            float c = cos(gmstRad), s = sin(gmstRad);
            vec3 ecef = vec3(c * dir.x - s * dir.z, dir.y, s * dir.x + c * dir.z);
            // Match Earth UV: theta = atan(-z, x), phi = acos(y)
            float phi = acos(clamp(ecef.y, -1.0, 1.0));
            float theta = atan(-ecef.z, ecef.x);
            vec2 uv = vec2(theta / (2.0 * PI) + 0.5, phi / PI);
            gl_FragColor = texture2D(dayTexture, uv);
          }
        `,
      }),
    );
    this.skyGround.visible = false;
    this.scene3d.add(this.skyGround);

    // Atmosphere (Fresnel rim glow, rendered before clouds)
    this.atmosphere = new Atmosphere(detail, this.moonScene.mesh.geometry);
    this.scene3d.add(this.atmosphere.mesh);

    // Clouds
    this.cloudLayer = new CloudLayer(cloudTex);
    this.scene3d.add(this.cloudLayer.mesh);

    // Moon
    this.scene3d.add(this.moonScene.mesh);
    this.scene3d.add((this.coast = new Coast(this.liteMode, this.renderer)).group);
    this.moonScene.mesh.add((this.pole = new Pole(this.liteMode, this.renderer)).group);

    // Sun
    this.sunScene = new SunScene();
    this.scene3d.add(this.sunScene.disc);

    // Satellites — sprite atlas: each sprite is 256px wide, atlas width = N * 256
    const spriteCount = Math.max(1, Math.round(satTex.image.width / 256));
    this.satManager = new SatelliteManager(satTex, spriteCount);
    this.scene3d.add(this.satManager.points);

    // Orbits + Footprint
    this.orbitRenderer = new OrbitRenderer(this.scene3d);
    this.footprintRenderer = new FootprintRenderer(this.scene3d);
    this.beamConeRenderer = new BeamConeRenderer(this.scene3d);
    this.skyGridRenderer = new SkyGridRenderer(this.scene3d, document.getElementById('svelte-ui')!);
    this.skyHud = new SkyHud(this.camera3d, this.camera);

    // Markers
    const overlay = this.overlayEl = document.getElementById('svelte-ui')!;
    this.markerManager = new MarkerManager(this.scene3d, this.cfg.markerGroups, overlay);

    // Deep space: Roman's trajectory to L2, its neighbours there, its downlink.
    this.deepSpace = new DeepSpaceLayer(this.camera3d, overlay, this.renderer);
    this.deepSpace.onLoadModel = () => { if (!uiStore.isMobile) this.postProcessing.prepareAO(); };
    this.scene3d.add(this.deepSpace.group);
    this.deepSpace.onPickRoman = () => worldStore.go({ stop: 'roman' });
    // The launch pad, where it stands.
    this.starbase = new StarbaseMark(overlay, () => worldStore.go({ stop: 'pad' }));

    // The orbital census: everything in orbit, around the globe.
    this.census = new CensusLayer(overlay);
    this.scene3d.add(this.census.group);
    uiStore.onRetryCensus = () => this.loadCensus();

    // Live telemetry: the focused frame's station, satellite and downlink.
    this.telemetry = new TelemetryLayer(overlay);
    this.scene3d.add(this.telemetry.group);
    // Command: contact links, pictures, burns and dazzles on the globe.
    this.scene3d.add(this.gameLinks.group);
    this.encounter = new CommandEncounters(Layer => new Layer(this.renderer, this.scene3d, timeStore, this.liteMode));
    this.romanMission = new RomanMissionLayer(this.deepSpace, this.renderer.domElement);
    this.exposeRomanMission();
    if (import.meta.env.DEV) {
      const { EncounterLayer } = await import('./scene/encounter');
      const layer = this.encounter.attach(EncounterLayer);
      // window.__encounter.play('arrival'), or play('dazzle', { at: 3, standIn: true }) to hold one second of it.
      (window as unknown as { __encounter: unknown }).__encounter = {
        names: EncounterLayer.names,
        play: (name: string, opts?: { at?: number; standIn?: boolean }) =>
          layer.play(name, gameStore.phase === 'ops' || gameStore.phase === 'over' ? gameStore.sim : null, epochToUnix(timeStore.epoch), opts),
        end: () => layer.director.interrupt(),
      };
    }
    uiStore.onTelemetryFly = () => {
      const f = uiStore.telemetryFocus;
      if (!f || this.viewMode !== ViewMode.VIEW_3D) return;
      if (this.lockedSat) this.exitSatLock();
      const e = latLonToSurface(f.obs.station.lat, f.obs.station.lon, 0, 0);
      const r = e.length();
      this.camera.setTargetAngles(Math.atan2(e.x, e.z), THREE.MathUtils.clamp(Math.asin(e.y / r), -1.2, 1.2));
      this.camera.setTargetDistance(THREE.MathUtils.clamp(this.camera.distance, 6.5, 11));
    };
    this.hookCensusInput();
    this.story = new RomanStory(this.deepSpace);
    // Direct links can begin decoding alongside the trajectory, before takeoff.
    if (worldStore.stop === 'roman') this.deepSpace.loadModel();
    void this.loadRomanPath();

    // Geographic overlays (country outlines + lat/lon grid)
    this.geoOverlay = new GeoOverlay(this.scene3d, this.scene2d);
    this.geoOverlay.setCountriesUrl(this.liteMode ? '/data/countries-110m.lite.json' : '/data/countries-110m.json');

    this.mapRenderer = new MapRenderer(this.scene2d, {
      dayTex, nightTex, satTex, spriteCount,
      markerGroups: this.cfg.markerGroups,
      overlay,
      cfg: this.cfg,
    });

    // 3D apsis sprites (diamond icons at periapsis/apoapsis)
    const diamondTex = createDiamondTexture();
    const apsisOpts = { map: diamondTex, depthTest: false, transparent: true, alphaTest: 0.1, sizeAttenuation: false, toneMapped: false } as const;
    const periMat = new THREE.SpriteMaterial({ ...apsisOpts, color: 0x87ceeb });
    this.periSprite3d = new THREE.Sprite(periMat);
    this.periSprite3d.scale.set(0.012, 0.012, 1);
    this.periSprite3d.renderOrder = 999;
    this.periSprite3d.visible = false;
    this.scene3d.add(this.periSprite3d);

    const apoMat = new THREE.SpriteMaterial({ ...apsisOpts, color: 0xffa500 });
    this.apoSprite3d = new THREE.Sprite(apoMat);
    this.apoSprite3d.scale.set(0.012, 0.012, 1);
    this.apoSprite3d.renderOrder = 999;
    this.apoSprite3d.visible = false;
    this.scene3d.add(this.apoSprite3d);
  }

  private sourceLoader = new SourceLoader(sourcesStore);
  private sourceChangeTimer?: ReturnType<typeof setTimeout>;
  private reconnectPending = false;
  private appliedSources?: Map<string, Satellite[]>;

  private watchSourceRecovery() {
    // Listen before the maps finish. A reconnect can precede the controls
    // or arrive while a disconnected request is still reading its fallback.
    window.addEventListener('online', () => {
      this.reconnectPending = true;
      this.recoverSources();
    });
    document.addEventListener('visibilitychange', () => this.recoverSources());
  }

  private recoverSources() {
    if (!this.reconnectPending || !this.loaded || document.hidden || navigator.onLine === false ||
        sourcesStore.loading || this.sourceChangeTimer) return;
    this.reconnectPending = false;
    void loadStdmag();
    void loadSatnogs();
    sourcesStore.sampleAge();
    const ids = new Set<string>();
    for (const src of sourcesStore.enabledSources) {
      if (src.type === 'text') continue;
      const state = sourcesStore.loadStates.get(src.id);
      if (state && (state.status === 'error' || state.partial || sourcesStore.staleReason(state))) ids.add(src.id);
    }
    if (ids.size) void this.loadSources(ids);
  }

  async loadSources(refresh: boolean | ReadonlySet<string> = false) {
    if (refresh === true) this.reconnectPending = false;
    const results = await this.sourceLoader.load(refresh);
    if (results) this.applySources(results);
  }

  private applySources(results: Map<string, Satellite[]>) {
    // The loader keeps the same arrays for a failed refresh. Updating the
    // warning needs no orbit rebuild, camera change or new pass prediction.
    const previous = this.appliedSources;
    if (!previous || previous.size !== results.size ||
        [...results].some(([id, sats]) => previous.get(id) !== sats)) {
      this.mergeAndApply(results);
      this.appliedSources = results;
    }
    this.recoverSources();
  }

  private mergeAndApply(results: Map<string, Satellite[]>) {
    const byNorad = new Map<number, Satellite>();
    let total = 0;

    for (const sats of results.values()) {
      for (const sat of sats) {
        total++;
        const existing = byNorad.get(sat.noradId);
        if (!existing || epochToUnix(sat.epochDays) > epochToUnix(existing.epochDays)) {
          byNorad.set(sat.noradId, sat);
        }
      }
    }

    // The game's satellites stay in the catalogue whatever sources are loaded.
    for (const s of this.gameSats) byNorad.set(s.noradId, s);
    const deduped = Array.from(byNorad.values());
    applyStdmag(deduped);
    const dupsRemoved = total - (deduped.length - this.gameSats.length);

    this.selectedSats = refreshSelection(this.selectedSats, byNorad);
    this.selectedSatsVersion++;
    this.hoveredSat = null;

    this.satellites = deduped;
    uiStore.satelliteList = this.satellites;
    this.satByNorad = byNorad;
    uiStore.forgetRemovedPass(byNorad);
    if (this.lockedSat) {
      const next = byNorad.get(this.lockedSat.noradId);
      if (next) this.lockedSat = next;
      else this.exitSatLock();
    }
    this.tracker.replaceSatellites(byNorad);
    this.orbitRenderer.precomputeOrbits(this.satellites, this.timeSystem.currentEpoch);

    // A catalogue replacement can change the orbit under the same NORAD ID.
    // The selection version above starts a fresh selected scan on the next frame.
    this.forecasts.clearSelected();
    this.refreshNearbyPasses();

    sourcesStore.totalSats = deduped.length;
    sourcesStore.dupsRemoved = dupsRemoved;
    uiStore.satCount = deduped.length;

    // Census the catalogue against the licensed Starlink shells. Done once per
    // load rather than per frame — semi-major axis only changes when the TLEs do.
    {
      const census: Record<string, number> = {};
      for (const s of deduped) {
        const id = classifyShell(s.inclination * 180 / Math.PI, s.semiMajorAxis - EARTH_RADIUS_EQ_KM);
        if (id) census[id] = (census[id] || 0) + 1;
      }
      uiStore.shellCensus = census;
    }
    uiStore.satStatusExtra = dupsRemoved > 0 ? `${dupsRemoved} dups` : '';

    if (deduped.length > 0) feedbackStore.fire(FeedbackEvent.TLELoaded);
  }


  private setEarthVisible(visible: boolean) {
    this.earth.mesh.visible = visible;
    this.atmosphere.mesh.visible = visible;
    this.cloudLayer.mesh.visible = visible;
    this.moonScene.mesh.visible = visible;
    this.sunScene.setVisible(visible);
    this.satManager.setVisible(visible);
    this.orbitRenderer.clear();
    this.footprintRenderer.clear();
    this.markerManager.hide();
  }

  /** Set visibility for sky view — hide ground objects, keep sky objects.
   *  A flat ground disc with projected Earth texture replaces the sphere for realistic horizon. */
  private setSkyViewVisible(sky: boolean) {
    this.earth.mesh.visible = !sky;
    this.atmosphere.mesh.visible = !sky;
    this.cloudLayer.mesh.visible = !sky;
    this.geoOverlay.set3dVisible(!sky);
    this.skyGround.visible = sky;
    if (sky) {
      // Ground-only renderers: clear when entering sky view
      this.footprintRenderer.clear();
      this.beamConeRenderer.hide();
      this.markerManager.hide();
      // Orbits stay — they're visible arcs across the sky
    }
    // Moon, sun, sats, orbits stay visible — they're in the sky
  }

  private enterSkyView() {
    if (!observerStore.isSet) return;
    if (this.viewMode === ViewMode.VIEW_SKY) return;
    if (this.orreryCtrl.isOrreryMode) return;
    this.input.interrupt();
    this.hoveredSat = null;
    const gmstDeg = this.timeSystem.getGmstDeg();
    const frame = observerFrame(observerStore.location.lat, observerStore.location.lon, gmstDeg, this.cfg.earthRotationOffset);
    if (this.lockedSat) this.exitSatLock();
    this.camera.enterSkyView(frame.origin, frame.up, frame.north, frame.east);
    this.viewMode = ViewMode.VIEW_SKY;
    uiStore.viewMode = ViewMode.VIEW_SKY;
    this.setSkyViewVisible(true);
    this.skyGridRenderer.setVisible(uiStore.showSkyGrid);
    this.skyGridRenderer.update(frame.origin, frame.up, frame.north, frame.east);
    this.activeLock = TargetLock.NONE;
  }

  private exitSkyView() {
    if (this.viewMode !== ViewMode.VIEW_SKY) return;
    this.input.interrupt();
    this.hoveredSat = null;
    this.camera.exitSkyView();
    this.viewMode = ViewMode.VIEW_3D;
    uiStore.viewMode = ViewMode.VIEW_3D;
    this.setSkyViewVisible(false);
    this.skyGridRenderer.setVisible(false);
    this.activeLock = TargetLock.EARTH;
  }

  private toggleSkyView() {
    if (this.viewMode === ViewMode.VIEW_SKY) this.exitSkyView();
    else this.enterSkyView();
    feedbackStore.fire(FeedbackEvent.ViewModeSwitch);
  }

  /** Wire Svelte stores <-> App communication */
  private wireStores() {
    const earthDrawR = EARTH_RADIUS_KM / DRAW_SCALE;

    // --- Load persisted settings from localStorage ---
    themeStore.load();
    this.skyGridRenderer.refreshColors();
    themeStore.onThemeChange = () => {
      if (!uiStore.showSkybox) this.scene3d.background = new THREE.Color(palette.bg);
      this.scene2d.background = new THREE.Color(palette.bg);
      this.skyGridRenderer.refreshColors();
    };
    uiStore.loadToggles();
    beamStore.load();
    feedbackStore.load();
    feedbackStore.installGlobalListeners();
    soundStore.install();
    rotatorStore.load();
    rigStore.load();
    beamStore.onTrackingUpdate = (state) => rotatorStore.handleTrackingUpdate(state);
    rotatorStore.onSwitchSatellite = (noradId, satName) => {
      uiStore.onSelectSatellite?.(noradId);
      beamStore.lockToSatellite(noradId, satName);
    };
    uiStore.loadPassFilters();
    uiStore.loadMarkerGroups(this.cfg.markerGroups);

    // Apply initial toggle values
    this.hideUnselected = uiStore.hideUnselected;
    this.orbitRenderer.showNormalOrbits = uiStore.showOrbits;
    this.cfg.showClouds = uiStore.showClouds;
    this.cfg.showNightLights = uiStore.showNightLights;
    this.moonScene.setShowNight(uiStore.showNightLights);
    if (!uiStore.showSkybox) this.scene3d.background = new THREE.Color(palette.bg);
    this.geoOverlay.setCountriesVisible(uiStore.showCountries);
    this.geoOverlay.setGridVisible(uiStore.showGrid);

    // Apply initial marker visibility
    for (const g of this.cfg.markerGroups) {
      this.markerManager.setGroupVisible(g.id, uiStore.markerVisibility[g.id] ?? g.defaultVisible);
    }

    // Apply initial graphics
    this.applyGraphics(settingsStore.graphics);

    // Apply initial simulation
    this.applySimulation(settingsStore.simulation);

    // Apply initial FPS limit
    this.fpsLimit = settingsStore.fpsLimit;

    // --- Register callbacks from Svelte -> App ---

    // Toggle changes from Svelte checkboxes
    uiStore.onToggleChange = (key: string, value: boolean) => {
      switch (key) {
        case 'hideUnselected': this.hideUnselected = value; break;
        case 'showOrbits': this.orbitRenderer.showNormalOrbits = value; break;
        case 'showClouds': this.cfg.showClouds = value; break;
        case 'showNightLights':
          this.cfg.showNightLights = value;
          this.moonScene.setShowNight(value);
          break;
        case 'showSkybox':
          this.scene3d.background = value ? this.starTex : new THREE.Color(palette.bg);
          break;
        case 'showCountries':
          this.geoOverlay.setCountriesVisible(value);
          break;
        case 'showGrid':
          this.geoOverlay.setGridVisible(value);
          break;
        case 'showSkyGrid':
          if (this.viewMode === ViewMode.VIEW_SKY) this.skyGridRenderer.setVisible(value);
          break;
      }
      // ToggleChanged feedback handled by global DOM listener in feedbackStore
    };

    // Marker group visibility
    uiStore.onMarkerGroupChange = (groupId: string, visible: boolean) => {
      this.markerManager.setGroupVisible(groupId, visible);
    };

    // Graphics settings changed from SettingsWindow
    settingsStore.onGraphicsChange = (g: GraphicsSettings) => {
      this.applyGraphics(g);
    };

    // Simulation settings changed from SettingsWindow
    settingsStore.onSimulationChange = (s: SimulationSettings) => {
      this.applySimulation(s);
    };

    // FPS limit changed from SettingsWindow
    settingsStore.onFpsLimitChange = (limit: number) => {
      this.fpsLimit = limit;
    };

    // FOV changed from SettingsWindow
    settingsStore.onFovChange = (fov: number) => {
      this.camera3d.fov = fov;
      this.camera3d.updateProjectionMatrix();
    };

    // Multi-source loading (debounced: rapid toggles coalesce into one loadSources call)
    sourcesStore.onSourcesChange = (editedId) => {
      this.sourceLoader.invalidate(editedId);
      clearTimeout(this.sourceChangeTimer);
      this.sourceChangeTimer = setTimeout(() => { this.sourceChangeTimer = undefined; this.loadSources(); }, 150);
    };

    // Planet button clicked
    uiStore.onPlanetButtonClick = () => {
      if (this.orreryCtrl.currentPromotedPlanet) {
        this.orreryCtrl.unpromoteToOrrery();
      } else if (this.orreryCtrl.isOrreryMode) {
        this.orreryCtrl.exitOrrery();
        this.orreryCtrl.navigateToEarth();
      } else {
        this.orreryCtrl.enterOrrery();
      }
      feedbackStore.fire(FeedbackEvent.PlanetClick);
    };

    // Command palette: navigate to body by id
    uiStore.onNavigateTo = (id: string) => {
      if (this.lockedSat) this.exitSatLock();
      if (id === 'earth') {
        if (this.orreryCtrl.isOrreryMode) this.orreryCtrl.navigateToEarth();
        else { this.activeLock = TargetLock.EARTH; this.camera.setTarget3dXYZ(0, 0, 0); }
      } else if (id === 'moon') {
        if (this.orreryCtrl.isOrreryMode) this.orreryCtrl.navigateToEarth();
        this.activeLock = TargetLock.MOON;
      } else if (id === 'solar-system') {
        if (!this.orreryCtrl.isOrreryMode) this.orreryCtrl.enterOrrery();
      } else {
        // Planet — enter orrery if not in it, then promote
        const planet = PLANETS.find(p => p.id === id);
        if (!planet) return;
        if (!this.orreryCtrl.isOrreryMode) this.orreryCtrl.enterOrrery();
        // Wait a frame for orrery to initialize
        requestAnimationFrame(() => this.orreryCtrl.promoteToPlanetView(planet));
      }
    };

    // Command palette: deselect all satellites
    uiStore.onDeselectAll = () => {
      this.clearSelection();
    };

    // Command palette: deselect satellite by NORAD ID
    uiStore.onDeselectSatellite = (noradId: number) => {
      const sat = this.satByNorad.get(noradId);
      if (sat) this.deselectSat(sat);
    };

    // Command palette: toggle 2D/3D
    uiStore.onToggleViewMode = () => {
      if (this.viewMode === ViewMode.VIEW_SKY) return;
      if (this.orreryCtrl.isOrreryMode) return;
      this.input.interrupt();
      this.hoveredSat = null;
      this.viewMode = this.viewMode === ViewMode.VIEW_3D ? ViewMode.VIEW_2D : ViewMode.VIEW_3D;
      uiStore.viewMode = this.viewMode;
      feedbackStore.fire(FeedbackEvent.ViewModeSwitch);
    };

    // Sky view toggle
    uiStore.onToggleSkyView = () => this.toggleSkyView();
    // The Roman story. It opens on arrival (not on a share link) and hands
    // the camera back where it leaves it.
    uiStore.onEnterStory = (t = 0) => {
      uiStore.romanStoryStart = t;
      if (uiStore.romanStoryActive) return;
      this.deepSpace.loadModel();
      this.plain();
      this.storyPose = null;
      this.stopTravel();
      if (romanStore.active) { romanStore.stepAside(); this.romanMission.hush(); this.deepSpace.setPath(romanStore.path); }
      uiStore.romanStoryActive = true;
    };
    uiStore.onExitStory = (why) => {
      if (!uiStore.romanStoryActive) return;
      // Closing an in-app story restores the exact Earth or Roman visit.
      // The popstate trip below closes the story as part of the flight.
      if (why === 'skip' && !worldStore.going && (worldStore.backTo('/roman') || worldStore.backTo('/earth'))) return;
      // Read to the end: a step of the career.
      if (why === 'end') careerStore.mark('roman');
      uiStore.romanStoryActive = false;
      romanStore.stepBack();
      this.deepSpace.setPath(romanStore.path);
      welcomePhone();
      uiStore.romanView = null;
      if (this.bloomDefault >= 0) this.postProcessing.bloomStrength = this.bloomDefault;
      this.postProcessing.setAO(false);
      this.renderer.toneMappingExposure = 1.0;
      this.camera.setViewOffset(0, 0);
      const p = this.storyPose;
      if (!p) {
        // Close still works before the first frame or without a path.
        // During Back/Forward the incoming visit already owns the URL.
        if (!worldStore.going) worldStore.settle({ stop: this.activeLock === TargetLock.ROMAN ? 'roman' : 'earth' });
        return;
      }
      const { x, y } = RomanStory.anglesOf(p.dir);
      const earthRot = (epochToGmst(timeStore.epoch) + this.cfg.earthRotationOffset) * DEG2RAD;
      this.camera.snapTarget3d(p.target);
      this.camera.snapDistance(p.dist);
      if (uiStore.romanStoryT > 3.3) {
        // With Roman: hold the camera on it, in its inertial frame; at the
        // story's end, head home to the tracker.
        this.activeLock = this.prevLock = TargetLock.ROMAN;
        this.camera.snapAngles(x, y);
        if (!worldStore.going) { worldStore.settle({ stop: 'roman' }); void this.fly('roman'); }
      } else {
        // Still by Earth: the Earth lock turns with the globe.
        this.activeLock = this.prevLock = TargetLock.EARTH;
        this.camera.snapAngles(x - earthRot, y);
        if (!worldStore.going) worldStore.settle({ stop: 'earth' });
      }
    };
    uiStore.onRetryRoman = () => {
      if (worldStore.stop !== 'roman' || worldStore.going) return;
      this.deepSpace.loadModel(true);
      if (uiStore.romanPath !== 'failed') return;
      void this.loadRomanPath();
      if (!uiStore.romanStoryActive) worldStore.go({ stop: 'roman' }, false);
    };
    uiStore.onStoryDrag = (dx, dy, held) => {
      this.story.dragging = held;
      this.story.yaw -= dx * 0.005;
      this.story.pitch = THREE.MathUtils.clamp(this.story.pitch + dy * 0.004, -0.6, 0.6);
    };
    careerStore.start();
    uiStore.onLaunch = () => { this.catchUp(); boardMission(); };
    uiStore.onOrbit = (watched) => { this.catchUp(); if (watched) careerStore.mark('starship'); flyMission(); };
    worldStore.trackerReady(welcomePhone);
    // The launch began, or was over, while this loaded.
    if (uiStore.flight === 'up') uiStore.onLaunch(); else if (uiStore.flight) uiStore.onOrbit(uiStore.flight === 'watched');
    uiStore.onResetCamera = () => {
      if (this.lockedSat) this.exitSatLock();
      else this.activeLock = TargetLock.NONE;
      this.camera.resetView(worldStore.still);
    };

    uiStore.getSatelliteByIndex = (i: number) => {
      const s = this.satellites[i];
      return s ? { name: s.name, noradId: s.noradId } : null;
    };

    // Command palette: select satellite by NORAD ID (adds to selection)
    uiStore.onSelectSatellite = (noradId: number) => {
      const sat = this.satByNorad.get(noradId);
      if (sat) this.selectSat(sat);
    };

    uiStore.satScreenPos = (noradId: number) => {
      const sat = this.satByNorad.get(noradId);
      if (!sat || this.viewMode !== ViewMode.VIEW_3D || this.orreryCtrl.isOrreryMode || !this.canPickSatellite(sat)) return null;
      const w = sat.currentPos.clone().divideScalar(DRAW_SCALE);
      // Behind the Earth's disc: not on screen.
      const toCam = this.camera3d.position.clone().sub(w), d = toCam.length(), dir = toCam.divideScalar(d);
      const tca = -w.dot(dir), r = EARTH_RADIUS_KM / DRAW_SCALE;
      if (tca > 0 && tca < d && w.lengthSq() - tca * tca < r * r) return null;
      const v = w.project(this.camera3d);
      if (v.z > 1) return null;
      const rect = this.renderer.domElement.getBoundingClientRect();
      return { x: rect.left + (v.x + 1) / 2 * rect.width, y: rect.top + (1 - v.y) / 2 * rect.height };
    };

    // Lock camera to satellite (same as double-click)
    uiStore.onLockCameraToSat = (noradId: number) => {
      const sat = this.satByNorad.get(noradId);
      if (!sat) return;
      if (!this.selectedSats.has(sat)) this.selectSat(sat);
      // In sky view, beam-lock instead of camera-lock
      if (this.viewMode === ViewMode.VIEW_SKY) {
        beamStore.lockToSatellite(noradId, sat.name);
        return;
      }
      if (uiStore.hiddenSelectedSats.has(noradId)) uiStore.toggleSatVisibility(noradId);
      if (this.trip && worldStore.stop === 'earth') {
        // Keep the intended framing, but let the satellite own the target
        // and angles immediately, even on the first frame off the pad.
        const d = this.trip.floor[1] + this.trip.arc.distance(1);
        this.stopTravel();
        this.overPad = false;
        if (worldStore.still) this.camera.snapDistance(d);
        else this.camera.setTargetDistance(d);
      }
      this.hold(TargetLock.SAT);
      this.lockedSat = sat;
      uiStore.lockedSatNoradId = noradId;
    };
    uiStore.onReleaseSatLock = () => {
      if (this.activeLock === TargetLock.SAT) this.exitSatLock();
    };

    // Doppler: get TLE lines by NORAD ID
    uiStore.getSatTLE = (noradId: number) => {
      const sat = this.satByNorad.get(noradId);
      if (!sat || (!sat.tleLine1 && !sat.omm)) return null;
      return { line1: sat.tleLine1, line2: sat.tleLine2, omm: sat.omm };
    };

    // TLE refresh/retry
    uiStore.onRefreshTLE = () => {
      clearTimeout(this.sourceChangeTimer);
      this.sourceChangeTimer = undefined;
      return this.loadSources(true);
    };

    // Pass predictor
    observerStore.load();
    this.forecasts.selected.onResult = (passes) => {
      uiStore.passes = passes;
      uiStore.passesComputing = false;
      uiStore.passesProgress = 0;
      uiStore.passesComputeTime = performance.now() - this.passStartTime;
      feedbackStore.fire(FeedbackEvent.PassPredictionDone);
    };
    this.forecasts.selected.onError = () => {
      this.forecasts.selectedClock.clear();
      uiStore.passes = [];
      uiStore.passesComputing = false;
      uiStore.passesFailed = true;
    };
    this.forecasts.selected.onProgress = (pct) => {
      uiStore.passesProgress = pct;
    };
    uiStore.onRequestPasses = () => {
      // Reopening Passes can share a running scan. Selection, observer,
      // filter and element changes cancel it before another request.
      if (this.forecasts.selected.isComputing() && this.forecasts.selectedClock.covers(timeStore.epoch)) return;
      this.requestPasses();
    };

    // Nearby pass predictor
    this.forecasts.nearby.onPartial = (passes) => {
      uiStore.nearbyPasses = passes;
    };
    this.forecasts.nearby.onResult = (passes) => {
      uiStore.nearbyPasses = passes;
      uiStore.nearbyComputing = false;
      uiStore.nearbyPhase = 'done';
      uiStore.nearbyProgress = 0;
      uiStore.nearbyComputeTime = performance.now() - this.nearbyStartTime;
      feedbackStore.fire(FeedbackEvent.PassPredictionDone);
    };
    this.forecasts.nearby.onError = () => {
      this.forecasts.nearbyClock.clear();
      uiStore.nearbyPasses = [];
      uiStore.nearbyComputing = false;
      uiStore.nearbyPhase = 'failed';
    };
    this.forecasts.nearby.onProgress = (pct) => {
      uiStore.nearbyProgress = pct;
    };
    uiStore.onRequestNearbyPasses = () => this.requestNearbyPasses();
    uiStore.onSelectSatFromNearbyPass = uiStore.onSelectSatellite;

    const locationChanged = this.forecasts.watchInputs(observerStore.location, () => {
      this.requestPasses();
      this.refreshNearbyPasses();
    });
    observerStore.onLocationChange = (location) => {
      this.updateObserverMarker();
      locationChanged(location);
    };
    this.updateObserverMarker();

    this.orreryCtrl.updatePlanetPickerUI();
  }

  private applyGraphics(s: GraphicsSettings) {
    this.gfx = s;
    this.bloomEnabled = s.bloom;
    this.earth.setNightEmission(s.bloom ? 1.5 : 1.0);
    this.sunScene.setBloomEnabled(s.bloom);
    this.atmosphere.setBloomEnabled(s.bloom);
    this.cloudLayer.setBloomEnabled(s.bloom);
    this.postProcessing.setAntiAliasing(s.antiAliasing);
    this.atmosphereGlowEnabled = s.atmosphereGlow;
    this.earth.setShowRimScatter(s.atmosphereGlow);
    this.earth.setShowCloudShadows(s.cloudShadows);
    this.earth.setShowGlare(s.oceanSpecular);
    this.earth.setBumpEnabled(s.bumpMapping);
    this.moonScene.setBumpEnabled(s.bumpMapping);
    this.earth.setAOEnabled(s.curvatureAO);
    this.moonScene.setAOEnabled(s.curvatureAO);
    const mult = s.surfaceRelief / 10;
    this.earth.setDisplacementScale(0.007 * mult);
    this.moonScene.setDisplacementScale(0.006 * mult);
    const maxDisp = 0.007 * mult;
    const earthDrawR = EARTH_RADIUS_KM / DRAW_SCALE;
    const atmoGap = 80.0 / DRAW_SCALE;
    const atmoScale = maxDisp > atmoGap ? (earthDrawR + maxDisp) / (earthDrawR + atmoGap) : 1.0;
    this.atmosphere.setScale(atmoScale);
    if (s.sphereDetail !== this.lastSphereDetail) {
      this.lastSphereDetail = s.sphereDetail;
      this.earth.setSphereDetail(s.sphereDetail);
      this.moonScene.setSphereDetail(s.sphereDetail);
      this.atmosphere.setSphereDetail(s.sphereDetail, this.moonScene.mesh.geometry);
    }
  }

  private applySimulation(s: SimulationSettings) {
    this.sim = s;
    this.cfg.orbitsToDraw = s.orbitsToDraw;
    this.orbitRenderer.setOrbitMode(s.orbitMode);
    this.orbitRenderer.setOrbitSegments(s.orbitSegments);
    this.orbitRenderer.setJ2Enabled(s.j2Precession);
    this.orbitRenderer.setDragEnabled(s.atmosphericDrag);
    this.maxBatch = s.updateQuality;
  }

  private passFilterParams() {
    return {
      maxElevation: uiStore.passMaxEl < 90 ? uiStore.passMaxEl : undefined,
      visibility: uiStore.passVisibility !== 'all' ? uiStore.passVisibility : undefined,
      azFrom: uiStore.passAzFrom !== 0 ? uiStore.passAzFrom : undefined,
      azTo: uiStore.passAzTo !== 360 ? uiStore.passAzTo : undefined,
      horizonMask: uiStore.passHorizonMask.length > 0 ? uiStore.passHorizonMask.map(m => ({ az: m.az, minEl: m.minEl })) : undefined,
      minDuration: uiStore.passMinDuration > 0 ? uiStore.passMinDuration : undefined,
    };
  }

  private passStartTime = 0;
  private nearbyStartTime = 0;

  private updatePassForecasts() {
    const { epoch, paused, multiplier, warping, scrubActive } = timeStore;
    const speed = paused ? 0 : multiplier;
    const settled = !warping && !scrubActive;
    if (this.lastPassSatsVersion !== this.selectedSatsVersion ||
        (settled && this.forecasts.selectedClock.due(epoch, speed, uiStore.passesComputing))) {
      this.requestPasses();
    }
    if (settled && this.forecasts.nearbyClock.due(epoch, speed, uiStore.nearbyComputing)) {
      this.refreshNearbyPasses();
    }
  }

  private requestPasses() {
    if (this.forecasts.moving) return;
    this.lastPassSatsVersion = this.selectedSatsVersion;
    uiStore.passesFailed = false;
    uiStore.passesProgress = 0;
    if (!observerStore.isSet || this.selectedSats.size === 0) {
      uiStore.forgetDeselectedPass([]);
      this.forecasts.clearSelected();
      return;
    }
    this.passStartTime = performance.now();
    let sats: { noradId: number; name: string; line1?: string; line2?: string; omm?: Record<string, unknown>; colorIndex: number; stdMag: number | null }[] = [];
    let idx = 0;
    for (const sat of this.selectedSats) {
      sats.push({ noradId: sat.noradId, name: sat.name, line1: sat.tleLine1, line2: sat.tleLine2, omm: sat.omm, colorIndex: idx, stdMag: sat.stdMag });
      idx++;
    }
    uiStore.forgetDeselectedPass(sats);
    if (uiStore.passFreqMinMHz > 0 || uiStore.passFreqMaxMHz > 0) {
      const freqSet = getSatellitesByFreqRange(
        (uiStore.passFreqMinMHz || 0) * 1e6,
        (uiStore.passFreqMaxMHz || 50000) * 1e6,
      );
      sats = sats.filter(s => freqSet.has(s.noradId));
    }
    if (!this.forecasts.selectedClock.covers(timeStore.epoch)) uiStore.passes = [];
    uiStore.passesComputing = true;
    this.forecasts.selected.compute({
      type: 'compute',
      satellites: sats,
      observerLat: observerStore.location.lat,
      observerLon: observerStore.location.lon,
      observerAlt: observerStore.location.alt,
      startEpoch: this.forecasts.selectedClock.begin(timeStore.epoch),
      durationDays: this.forecasts.selectedClock.days,
      minElevation: uiStore.passMinEl,
      ...this.passFilterParams(),
    });
  }

  // A filter, observer or catalogue change invalidates both tabs. Defer
  // the full nearby scan until its results are actually on screen.
  private refreshNearbyPasses() {
    this.forecasts.clearNearby();
    if (uiStore.nearbyForecastVisible) {
      this.requestNearbyPasses();
    }
  }

  private requestNearbyPasses() {
    if (this.forecasts.moving) return;
    if (!this.forecasts.nearbyClock.covers(timeStore.epoch)) uiStore.nearbyPasses = [];
    this.forecasts.nearbyClock.clear();
    if (!observerStore.isSet || this.satellites.length === 0) {
      this.forecasts.nearby.dispose();
      uiStore.nearbyPasses = [];
      uiStore.nearbyComputing = false;
      uiStore.nearbyPhase = 'done';
      return;
    }
    this.nearbyStartTime = performance.now();

    const filtered = nearbyCandidates(this.satellites, observerStore.location);
    uiStore.nearbyFilteredCount = filtered.length;
    uiStore.nearbyTotalCount = this.satellites.length;

    if (filtered.length === 0) {
      this.forecasts.nearby.dispose();
      uiStore.nearbyPasses = [];
      uiStore.nearbyComputing = false;
      uiStore.nearbyPhase = 'done';
      return;
    }

    let sats = filtered.map((sat, idx) => ({
      noradId: sat.noradId, name: sat.name, line1: sat.tleLine1, line2: sat.tleLine2, omm: sat.omm, colorIndex: idx, stdMag: sat.stdMag,
    }));

    if (uiStore.passFreqMinMHz > 0 || uiStore.passFreqMaxMHz > 0) {
      const freqSet = getSatellitesByFreqRange(
        (uiStore.passFreqMinMHz || 0) * 1e6,
        (uiStore.passFreqMaxMHz || 50000) * 1e6,
      );
      sats = sats.filter(s => freqSet.has(s.noradId));
    }

    // Keep old results visible until new ones arrive
    uiStore.nearbyComputing = true;
    uiStore.nearbyProgress = 0;
    uiStore.nearbyPhase = 'computing';

    this.forecasts.nearby.compute({
      type: 'compute',
      satellites: sats,
      observerLat: observerStore.location.lat,
      observerLon: observerStore.location.lon,
      observerAlt: observerStore.location.alt,
      startEpoch: this.forecasts.nearbyClock.begin(timeStore.epoch),
      durationDays: this.forecasts.nearbyClock.days,
      minElevation: uiStore.passMinEl,
      stepMinutes: 3,
      ...this.passFilterParams(),
    });
  }

  private updateObserverMarker() {
    if (!observerStore.isSet || !observerStore.chosen) {
      this.markerManager.updateGroupMarkers('observer', []);
      this.mapRenderer.updateGroupMarkers('observer', [], '#ff8800', this.overlayEl);
      return;
    }
    const loc = observerStore.location;
    const name = observerStore.displayName;
    const markers = [{ name, lat: loc.lat, lon: loc.lon }];
    this.markerManager.updateGroupMarkers('observer', markers);
    this.mapRenderer.updateGroupMarkers('observer', markers, '#ff8800', this.overlayEl);
  }

  private getObserverScreenPos(pointerX: number): { x: number; y: number } | null {
    if (!observerStore.isSet || !observerStore.chosen || !uiStore.markerVisibility.observer) return null;
    const loc = observerStore.location;
    if (this.viewMode === ViewMode.VIEW_3D) {
      // Use the pin that was actually rendered. A marker behind Earth
      // must not capture a gesture on the near side of the globe.
      const pos = this.markerManager.visiblePosition('observer');
      if (!pos) return null;
      const projected = this.tmpVec3.copy(pos).project(this.camera3d);
      return {
        x: (projected.x * 0.5 + 0.5) * window.innerWidth,
        y: (-projected.y * 0.5 + 0.5) * window.innerHeight,
      };
    } else if (this.viewMode === ViewMode.VIEW_2D) {
      const mapX = (loc.lon / 360.0) * MAP_W;
      const mapY = (loc.lat / 180.0) * MAP_H;
      const cam = this.camera2d;
      const span = cam.right - cam.left;
      const pointer = cam.left + pointerX / window.innerWidth * span;
      const copy = Math.round((pointer - mapX) / MAP_W);
      return {
        x: (mapX + copy * MAP_W - cam.left) / span * window.innerWidth,
        y: ((mapY - cam.top) / (cam.bottom - cam.top)) * window.innerHeight,
      };
    }
    return null;
  }

  private hitTestObserver(pointer = this.input.mousePos): boolean {
    const sp = this.getObserverScreenPos(pointer.x);
    if (!sp) return false;
    const dx = Math.abs(pointer.x - sp.x);
    const dy = sp.y - pointer.y; // positive = mouse above tip
    const hr = chart.hitRadius;
    return dx < hr && dy > -(hr * 0.5) && dy < (hr * 1.75);
  }

  /** Use the same projection for the HUD and a drop between animation frames. */
  private cursorSurface(earthRotRad: number) {
    if (this.viewMode === ViewMode.VIEW_3D) {
      this.raycaster.setFromCamera(this.input.mouseNDC, this.camera3d);
      this.tmpSphere.set(this.tmpVec3.set(0, 0, 0), EARTH_R);
      if (!this.raycaster.ray.intersectSphere(this.tmpSphere, this.tmpVec3)) return null;
      this.tmpVec3.applyAxisAngle(App.Y_AXIS, -earthRotRad);
      return {
        lat: Math.asin(this.tmpVec3.y / this.tmpVec3.length()) * RAD2DEG,
        lon: Math.atan2(-this.tmpVec3.z, this.tmpVec3.x) * RAD2DEG,
      };
    }
    if (this.viewMode !== ViewMode.VIEW_2D) return null;
    const { left, right, top, bottom } = this.camera2d;
    const { x, y } = this.input.mouseNDC;
    const wy = bottom + (y + 1) / 2 * (top - bottom);
    if (Math.abs(wy) > MAP_H / 2) return null;
    const wx = left + (x + 1) / 2 * (right - left);
    const lon = (wx / MAP_W) * 360;
    return { lat: (wy / MAP_H) * 180, lon: lon - 360 * Math.round(lon / 360) };
  }

  private tryStartObserverDrag(start?: THREE.Vector2): boolean {
    if (!this.hitTestObserver(start)) return false;
    void observerStore.prepareElevation();
    return true;
  }

  private handleObserverDrag() {
    const ll = this.cursorSurface((this.timeSystem.getGmstDeg() + this.cfg.earthRotationOffset) * DEG2RAD);
    if (!ll) return;
    observerStore.setFromSurface(ll.lat, ll.lon);
    feedbackStore.fire(FeedbackEvent.ObserverDrag);
  }

  /** Transition from SAT lock (ECI frame) back to Earth co-rotation without visual jump. */
  private exitSatLock() {
    const earthRotRad = (epochToGmst(timeStore.epoch) + this.cfg.earthRotationOffset) * DEG2RAD;
    this.camera.setAngleX(this.camera.angleX - earthRotRad);
    const minimum = getMinZoom(TargetLock.EARTH);
    if (this.camera.targetDistance < minimum) this.camera.setTargetDistance(minimum);
    if (worldStore.still) {
      this.camera.snapTarget3dXYZ(0, 0, 0);
      this.camera.target2d.set(0, 0);
      this.camera.setTarget2dXY(0, 0);
      this.camera.snapDistance(this.camera.targetDistance);
    }
    this.activeLock = TargetLock.EARTH;
    this.lockedSat = null;
    this.acquiredSatId = uiStore.lockedSatNoradId = null;
  }

  // Orbit scrub state
  private scrubStartCamAngleX = 0;
  private scrubBaseEpoch = 0;
  private scrubInitDM = 0;    // initial M offset from M0 (shortest path, clamped once at start)
  private scrubAccumM = 0;    // accumulated mean anomaly delta since first hit (continuous)
  private scrubLastM = 0;     // last raw M for wrap detection
  private scrubSat: Satellite | null = null;

  private tryStartOrbitScrub(): boolean {
    if (this.viewMode !== ViewMode.VIEW_3D) return false;
    this.raycaster.setFromCamera(this.input.mouseNDC, this.camera3d);
    this.scrubSat = this.orbitRenderer.scrubTarget(this.selectedSats);
    if (!this.scrubSat) return false;
    const hit = this.orbitRenderer.scrubOrbitFromRay(
      this.raycaster, this.camera3d, this.input.mousePos, timeStore.epoch, 40, this.scrubSat,
    );
    if (!hit) return false;

    timeStore.cancelMotion();
    this.scrubStartCamAngleX = this.camera.angleX;
    this.scrubBaseEpoch = timeStore.epoch;
    this.scrubLastM = hit.M;
    this.scrubAccumM = 0;

    // Compute M0 (mean anomaly at base epoch) and initial offset to click point
    const sat = this.scrubSat;
    const TWO_PI = 2 * Math.PI;
    const deltaSec = epochToUnix(timeStore.epoch) - epochToUnix(sat.epochDays);
    let M0 = (sat.meanAnomaly + sat.meanMotion * deltaSec) % TWO_PI;
    if (M0 < 0) M0 += TWO_PI;
    let initDM = hit.M - M0;
    if (initDM > Math.PI) initDM -= TWO_PI;
    if (initDM < -Math.PI) initDM += TWO_PI;
    this.scrubInitDM = initDM;

    this.handleOrbitScrub();
    return true;
  }

  private handleOrbitScrub() {
    if (!this.scrubSat) return;
    this.raycaster.setFromCamera(this.input.mouseNDC, this.camera3d);
    const hit = this.orbitRenderer.scrubOrbitFromRay(
      this.raycaster, this.camera3d, this.input.mousePos, this.scrubBaseEpoch, 200, this.scrubSat,
    );
    if (!hit) return;

    // Track cumulative mean anomaly delta (detect wraps at M = 0/2π boundary)
    const TWO_PI = 2 * Math.PI;
    let dM = hit.M - this.scrubLastM;
    if (dM > Math.PI) dM -= TWO_PI;
    if (dM < -Math.PI) dM += TWO_PI;
    this.scrubAccumM += dM;
    this.scrubLastM = hit.M;

    // Total mean anomaly offset from M0 = initial offset + accumulated delta
    const totalDM = this.scrubInitDM + this.scrubAccumM;
    const epochDeltaDays = totalDM / this.scrubSat.meanMotion / 86400;
    timeStore.epoch = normalizeEpoch(this.scrubBaseEpoch, epochDeltaDays);
    timeStore.paused = true;

    // Compensate camera for Earth rotation using continuous rate
    const earthRotDelta = epochDeltaDays * 360.98564736629 * DEG2RAD;
    this.camera.setAngleX(this.scrubStartCamAngleX - earthRotDelta);
    this.renderer.domElement.style.cursor = 'grabbing';
    feedbackStore.fire(FeedbackEvent.OrbitScrub);
  }

  private canPickSatellite(sat: Satellite, hidden = uiStore.hiddenSelectedSats) {
    return !sat.decayed && sat.currentPos.lengthSq() > 0 && !hidden.has(sat.noradId)
      && (!this.hideUnselected || !this.selectedSats.size || this.selectedSats.has(sat));
  }

  private activeSatellite() {
    if (this.hoveredSat) return this.hoveredSat;
    for (const sat of this.selectedSats) if (this.canPickSatellite(sat)) return sat;
    return null;
  }

  /** Handle click/tap satellite selection */
  private handleClick(e: Touch | MouseEvent) {
    // Use the same completed tap for census dots. A raw pointerup can be
    // the stationary finger of a pinch or the end of a cancelled gesture.
    if (this.census.group.visible) {
      const pick = this.pickCensus(e, 'pointerType' in e && e.pointerType === 'mouse' ? 10 : 22);
      uiStore.censusPick = pick;
      this.census.marked = pick?.index ?? null;
      return;
    }
    // Even a stationary pointer can now be over a different satellite
    // after changing the view, map scale or time. Ignore hover hysteresis.
    this.hoveredSat = null;
    if (this.viewMode === ViewMode.VIEW_SKY) {
      this.detectHoverSky();
    } else if (this.viewMode === ViewMode.VIEW_3D) {
      this.detectHover3D();
    } else {
      this.hoveredSat = this.mapRenderer.detectHover(this.input.mousePos, this.camera2d, this.satellites, this.timeSystem.getGmstDeg(), this.cfg, this.hideUnselected, this.selectedSats, this.input.touchCount);
    }
    if (this.hoveredSat) this.toggleSat(this.hoveredSat);
  }

  private fpsLimit = -1; // -1 = vsync (rAF), 0 = unlocked, >0 = FPS cap
  private maxBatch = 16;
  private passListFrame = 0;
  private mcChannel = new MessageChannel();
  private lastFrameTime = 0;
  private frames = new VisibleFrames(document);
  private readonly resumeFrame = () => {
    sourcesStore.sampleAge();
    this.animate();
  };

  /** Nothing has been drawn since the page loaded, or Starship has the screen: the clock stands still. */
  private covered = true;
  /** The clock was showing the present when it last ran. */
  private wasNow = true;
  /** The clock stood still behind Starship, or while this loaded: bring it to now, unless it was set to another time or a mission has it. */
  private catchUp() {
    if (this.wasNow && gameStore.phase === 'off' && !timeStore.warping && !timeStore.paused && timeStore.multiplier === 1) timeStore.epoch = getCurrentRealTimeEpoch();
  }
  /**
   * Recording: with `?record` in the URL the page can be held, and then
   * stepped one frame at a time at a fixed time step (window.__rec), so a
   * video renders smoothly however long each frame takes to capture.
   */
  private held = false;
  private forcedDt: number | null = null;

  private scheduleNextFrame() {
    if (this.held) return;
    if (uiStore.covered || worldStore.graphicsLost) {
      // Starship, or one of Roman's pictures, has the screen: leave it the GPU and look back now and then.
      setTimeout(() => this.animate(), 120);
    } else if (this.fpsLimit === 0) {
      this.mcChannel.port2.postMessage(null);
    } else if (this.fpsLimit < 0) {
      requestAnimationFrame(() => this.animate());
    } else {
      const remaining = this.lastFrameTime + (1000 / this.fpsLimit) - performance.now();
      if (remaining > 4) {
        setTimeout(() => this.animate(), remaining - 1);
      } else {
        this.mcChannel.port2.postMessage(null);
      }
    }
  }

  /**
   * Put the game's satellites in the catalogue, replacing the last copies.
   * Each orbit change brings a new element set; selection and the camera lock
   * carry over to the new copy, and a satellite seen for the first time is
   * selected, so its card, its orbit and its passes show at once.
   */
  private setGameSatellites(list: Satellite[]) {
    const old = new Map(this.gameSats.map((s) => [s.noradId, s]));
    this.satellites = this.satellites.filter((s) => !GAME_NORADS.has(s.noradId)).concat(list);
    uiStore.satelliteList = this.satellites;
    for (const id of GAME_NORADS) this.satByNorad.delete(id);
    for (const s of list) this.satByNorad.set(s.noradId, s);
    uiStore.forgetRemovedPass(this.satByNorad);
    this.tracker.replaceSatellites(this.satByNorad);
    let changed = false;
    for (const prev of old.values()) {
      const next = list.find((s) => s.noradId === prev.noradId);
      if (this.selectedSats.has(prev)) changed = true;
      if (this.lockedSat === prev) { if (next) this.lockedSat = next; else this.exitSatLock(); }
      if (this.hoveredSat === prev) this.hoveredSat = null;
    }
    if (changed) this.selectedSats = refreshSelection(this.selectedSats, this.satByNorad);
    for (const s of list) if (!old.has(s.noradId)) { this.selectedSats.add(s); uiStore.lastAddedSatNoradId = s.noradId; changed = true; }
    if (changed) this.selectedSatsVersion++;
    this.gameSats = list;
    this.orbitRenderer.precomputeOrbits(this.satellites, this.timeSystem.currentEpoch);
    sourcesStore.totalSats = this.satellites.length;
    uiStore.satCount = this.satellites.length;
    // A burn can change the orbit without changing its catalogue number.
    // Remove old tracks now, even when the Nearby tab is in the background.
    if (changed) {
      this.forecasts.selected.dispose();
      uiStore.passes = uiStore.passes.filter(pass => !GAME_NORADS.has(pass.satNoradId));
    }
    this.refreshNearbyPasses();
  }

  private animate() {
    if (worldStore.startupFailed || (this.held && this.forcedDt === null)) return;
    // Only a connected rotator or an explicitly stepped frame needs the
    // tracker to stay active in the background.
    if (this.forcedDt === null && rotatorStore.status !== 'connected' && this.frames.park(this.resumeFrame)) return;
    // Gate: skip if fired too early (MessageChannel precision phase)
    if (this.fpsLimit > 0) {
      const target = this.lastFrameTime + (1000 / this.fpsLimit);
      if (performance.now() < target) {
        this.scheduleNextFrame();
        return;
      }
      const interval = 1000 / this.fpsLimit;
      this.lastFrameTime += interval;
      if (performance.now() - this.lastFrameTime > interval) this.lastFrameTime = performance.now();
    } else {
      this.lastFrameTime = performance.now();
    }
    this.scheduleNextFrame();

    const fixedStep = this.forcedDt !== null;
    const elapsed = this.forcedDt ?? this.clock.getDelta();
    const visible = this.frames.take();
    const flightSeconds = this.forcedDt ?? visible;
    const dt = rotatorStore.status === 'connected' ? elapsed : flightSeconds;
    this.forcedDt = null;
    // The GL context can be gone one frame before the DOM event arrives.
    if (worldStore.graphicsLost || this.renderer.getContext().isContextLost()) return;
    if (uiStore.covered && !this.warming) { this.covered = true; return; }
    // Out among NASA's pictures the globe is not there to be drawn.
    if (this.out?.on) { this.covered = true; this.out.frame(flightSeconds); return; }
    if (this.line?.on) { this.covered = true; this.line.frame(flightSeconds); return; }
    if (!this.loaded) return;
    // A covered tracker already catches up below. In an ordinary tab,
    // satellite positions advance by wall time, even across a sleeping tab.
    const orbitSeconds = this.covered ? dt : elapsed;
    const liveEarth = this.wasNow && !fixedStep && !this.covered && worldStore.stop === 'earth'
      && gameStore.phase === 'off' && !uiStore.romanStoryActive && !timeStore.scrubActive;
    if (this.covered) { this.covered = false; this.catchUp(); }

    if (timeStore.warping) {
      timeStore.tickWarp();
      this.timeSystem.currentEpoch = timeStore.epoch;
      this.timeSystem.timeMultiplier = 1;
      this.timeSystem.paused = false;
    } else {
      this.timeSystem.timeMultiplier = timeStore.multiplier;
      this.timeSystem.paused = timeStore.paused;
      this.timeSystem.currentEpoch = timeStore.epoch;
      this.timeSystem.update(orbitSeconds, liveEarth);
      timeStore.syncFromEngine(
        this.timeSystem.currentEpoch,
        this.timeSystem.timeMultiplier,
        this.timeSystem.paused
      );
    }
    this.wasNow = timeStore.isRealtime;

    // FPS counter
    this.fpsFrames++;
    this.fpsTime += dt;
    if (this.fpsTime >= 0.5) {
      sourcesStore.sampleAge();
      this.fpsDisplay = Math.round(this.fpsFrames / this.fpsTime);
      this.fpsFrames = 0;
      this.fpsTime = 0;
      uiStore.fpsDisplay = this.fpsDisplay;
      uiStore.fpsColor = this.fpsDisplay >= 30
        ? '#00ff00'
        : `rgb(255,${Math.round(255 * Math.max(0, this.fpsDisplay / 30))},0)`;
    }

    const epoch = this.timeSystem.currentEpoch;
    const gmstDeg = this.timeSystem.getGmstDeg();

    // A burn replaces the satellite object. Publish it before selection,
    // propagation and camera tracking so all three see the same position.
    const commandOn = gameStore.phase !== 'off' && !uiStore.romanStoryActive;
    if (commandOn) gameStore.tick(epochToUnix(epoch));
    if (gameStore.satsRev !== this.gameSatsRev) {
      this.gameSatsRev = gameStore.satsRev;
      this.setGameSatellites(gameStore.satellites);
    }

    // Unselected fade
    const shouldHide = this.hideUnselected && this.selectedSats.size > 0;
    if (shouldHide) {
      this.unselectedFade -= 3.0 * dt;
      if (this.unselectedFade < 0) this.unselectedFade = 0;
      this.fadingInSats.clear();
    } else {
      if (this.prevSelectedSats.size > 0 && this.selectedSats.size === 0 && this.unselectedFade < 1.0) {
        this.fadingInSats = new Set(this.prevSelectedSats);
      }
      this.unselectedFade += 3.0 * dt;
      if (this.unselectedFade > 1) {
        this.unselectedFade = 1;
        this.fadingInSats.clear();
      }
    }
    if (this.prevSelVersion !== this.selectedSatsVersion) {
      this.prevSelectedSats = new Set(this.selectedSats);
      uiStore.selectedSatellites = this.prevSelectedSats;
      this.prevSelVersion = this.selectedSatsVersion;
    }

    // The camera and the rendered point need the same sample, including
    // after a time jump. Selected objects bypass the background batching.
    this.satManager.propagatePositions(
      this.satellites, epoch, this.hoveredSat, this.selectedSats,
      this.timeSystem.timeMultiplier, dt, this.maxBatch, timeStore.warping || this.input.isDraggingOrbit
    );

    // Earth rotation (needed for target lock + camera update)
    const earthRotRad = (gmstDeg + this.cfg.earthRotationOffset) * DEG2RAD;
    const isSkyView = this.viewMode === ViewMode.VIEW_SKY;

    // Target lock follows the current epoch on both cameras, even when
    // the clock jumps while the 2D map is open.
    if (!this.orreryCtrl.isOrreryMode && (this.viewMode !== ViewMode.VIEW_2D || this.activeLock === TargetLock.MOON)) {
      this.moonScene.update(epoch);
    }
    if (this.activeLock === TargetLock.EARTH) {
      // The hidden projection must finish the same return from Follow.
      this.camera.setTarget2dXY(0, 0);
      this.camera.setTarget3dXYZ(0, 0, 0);
    } else if (this.activeLock === TargetLock.MOON) {
      this.camera.setTarget3d(this.moonScene.drawPos);
      if (this.viewMode === ViewMode.VIEW_2D) {
        const mc = getMapCoordinates(this.moonScene.drawPos, gmstDeg, this.cfg.earthRotationOffset);
        this.camera.followMapPoint(mc.x, -mc.y, this.prevLock !== TargetLock.MOON, worldStore.still);
      } else if (this.viewMode === ViewMode.VIEW_3D) {
        this.moonScene.loadDetail(this.prevLock !== TargetLock.MOON);
      }
    } else if (this.activeLock === TargetLock.SUN) {
      if (this.viewMode === ViewMode.VIEW_3D) {
        this.camera.setTarget3d(this.sunScene.disc.position);
      }
    } else if (this.activeLock === TargetLock.PLANET && this.orreryCtrl.currentPromotedPlanet) {
      const pos = this.orreryCtrl.getPromotedBodyPosition();
      if (pos) this.camera.setTarget3d(pos);
    } else if (this.activeLock === TargetLock.SAT && this.lockedSat) {
      const sat = this.lockedSat;
      if (sat.decayed || !sat.currentPos.lengthSq()) {
        this.exitSatLock();
      } else {
        const acquire = this.acquiredSatId !== sat.noradId;
        this.acquiredSatId = sat.noradId;
        this.camera.followSatellite(this.tmpVec3.copy(sat.currentPos).divideScalar(DRAW_SCALE), acquire, worldStore.still);
        const mc = getMapCoordinates(sat.currentPos, gmstDeg, this.cfg.earthRotationOffset, this.lockMapPoint);
        this.camera.followMapPoint(mc.x, -mc.y, acquire, worldStore.still);
      }
    } else if (this.activeLock === TargetLock.ROMAN && this.deepSpace.roman) {
      if (worldStore.stop === 'roman' && this.camera.targetDistance < 6) this.camera.setTarget3d(this.romanShot().target); else this.camera.setTarget3d(this.romanTarget(this.camera.targetDistance));
    }

    if (this.trip) this.advance(flightSeconds); else this.mark();

    // Expose lock target to UI
    const lockLabels: Record<number, string> = {
      [TargetLock.NONE]: 'None',
      [TargetLock.EARTH]: 'Earth',
      [TargetLock.MOON]: 'Moon',
      [TargetLock.SUN]: 'Sun',
      [TargetLock.PLANET]: this.orreryCtrl.currentPromotedPlanet?.body.name ?? 'Planet',
      [TargetLock.SAT]: this.lockedSat?.name ?? 'Satellite',
      [TargetLock.ROMAN]: 'Roman',
    };
    uiStore.lockTarget = lockLabels[this.activeLock] ?? 'Earth';
    uiStore.lockedSatNoradId = this.activeLock === TargetLock.SAT ? this.lockedSat?.noradId ?? null : null;

    if (uiStore.isMobile) {
      // Frame the active target beside or above the tools. The story has
      // its own framing even if a panel is still open beneath it.
      if (uiStore.romanStoryActive || worldStore.stop === 'roman') this.camera.setViewOffset(0, window.innerHeight * 0.16);
      else if (worldStore.stop === 'earth') this.camera.setViewOffset(uiStore.mobileSheetWidth / 2, uiStore.mobileSheetHeight / 2);
      else this.camera.setViewOffset(0, 0);
    } else {
      // On a wide screen the story's words sit left: frame the scene right of
      // centre. The census window sits right: frame it left of centre.
      this.camera.setViewOffset(uiStore.romanStoryActive || worldStore.stop === 'roman' ? -window.innerWidth * 0.11 : this.census.group.visible ? 175 : 0, 0);
    }

    // Update sky-view camera origin + ground disc + grid
    if (this.camera.isSkyView && observerStore.isSet) {
      observerFrameInto(observerStore.location.lat, observerStore.location.lon, gmstDeg, this.cfg.earthRotationOffset, this._skyFrame);
      const f = this._skyFrame;
      this.camera.updateSkyOrigin(f.origin, f.up, f.north, f.east);
      // Position ground disc at observer, facing up
      this.skyGround.position.copy(f.origin);
      this.skyGround.quaternion.setFromUnitVectors(App.Z_AXIS, f.up);
      (this.skyGround.material as THREE.ShaderMaterial).uniforms.gmstRad.value = earthRotRad;
      this.skyGridRenderer.update(f.origin, f.up, f.north, f.east);
    }

    // Smooth camera lerp + update camera transforms
    const isOrreryOrPlanet = this.activeLock === TargetLock.PLANET || this.activeLock === TargetLock.SAT
      || this.activeLock === TargetLock.ROMAN || this.orreryCtrl.isOrreryMode;
    // Roman's lock holds the camera still against the stars, not against the
    // turning Earth; convert its angle across the switch so the view doesn't jump.
    if ((this.activeLock === TargetLock.ROMAN) !== (this.prevLock === TargetLock.ROMAN)) {
      const other = this.activeLock === TargetLock.ROMAN ? this.prevLock : this.activeLock;
      const otherInertial = other === TargetLock.PLANET || other === TargetLock.SAT || this.orreryCtrl.isOrreryMode;
      if (!otherInertial) this.camera.setAngleX(this.camera.angleX + (this.activeLock === TargetLock.ROMAN ? earthRotRad : -earthRotRad));
    }
    this.prevLock = this.activeLock;
    // Close to Roman the model is a fraction of a draw unit across: bring the
    // near plane in with the camera, and put it back on the way out.
    if (!this.camera.isSkyView) {
      const d = uiStore.romanStoryActive ? this.storyPose?.dist ?? 10 : this.activeLock === TargetLock.ROMAN ? this.camera.distance : 10;
      const near = THREE.MathUtils.clamp(Math.min(d * 0.02, (this.camera.distance - this.floor) * 0.2), 0.0005, 0.01);
      if (Math.abs(this.camera3d.near - near) > near * 0.05) { this.camera3d.near = near; this.camera3d.updateProjectionMatrix(); }
    }
    // The flagship steers the tracker's own camera, until it is touched.
    if (this.romanMissionOn) {
      const at = this.romanMission.steer(romanStore.sim, this.missionFrame(dt, epoch));
      if (at) {
        if (at.take && this.activeLock !== TargetLock.ROMAN) { if (this.lockedSat) this.exitSatLock(); this.stopTravel(); this.activeLock = this.prevLock = TargetLock.ROMAN; }
        const { x, y } = RomanStory.anglesOf(at.dir);
        this.camera.stopInertia();
        this.camera.snapTarget3d(at.target);
        this.camera.snapDistance(at.dist);
        this.camera.snapAngles(x, y);
      }
    }
    this.camera.updateFrame(dt, earthRotRad, isOrreryOrPlanet || this.activeLock === TargetLock.ROMAN);
    // The story's camera, over the controller's.
    if (uiStore.romanStoryActive && this.viewMode === ViewMode.VIEW_3D) {
      this.storyPose = this.story.apply(this.camera3d, uiStore.romanStoryCamT ?? uiStore.romanStoryT, dt) ?? this.storyPose;
    }
    // A close shot's camera, over the controller's.
    if (this.encounter.active) {
      this.encounter.frame({
        dt, unix: epochToUnix(epoch), gmstDeg, offsetDeg: this.cfg.earthRotationOffset, camera: this.camera3d,
        sun: this.encounterSun.copy(calculateSunPosition(epoch)),
        // What the open sheet and the nav leave of the screen (see the view offset above).
        free: uiStore.mobileFreeFraction,
      });
    }
    this.camera3d.updateMatrixWorld();

    // Project sky grid labels + HUD markers after camera update
    if (isSkyView) {
      this.skyGridRenderer.projectLabels(this.camera3d);
      this.skyHud.updateFrame();
    } else {
      this.skyHud.clearHud();
    }

    // A visibility change invalidates a stationary hover too.
    if (this.hoveredSat && !this.canPickSatellite(this.hoveredSat)) this.hoveredSat = null;
    const cp = this.camera3d.position;
    const cameraMoved = cp.x !== this._lastHoverCamX || cp.y !== this._lastHoverCamY || cp.z !== this._lastHoverCamZ;
    const hoverDirty = this.input.consumeHoverDirty();
    if (cameraMoved) {
      this._lastHoverCamX = cp.x;
      this._lastHoverCamY = cp.y;
      this._lastHoverCamZ = cp.z;
    }
    if (this.viewMode === ViewMode.VIEW_SKY) {
      // Sky view: recompute hover on mouse move OR camera move (sky rotates under cursor)
      if (hoverDirty || cameraMoved) {
        this.detectHoverSky();
        this.renderer.domElement.style.cursor = this.hoveredSat ? 'pointer' : 'crosshair';
      }
    } else if (this.input.isDraggingOrbit || this.encounter.active) {
      this.hoveredSat = null;
    } else if (this.input.isOverUI) {
      this.hoveredSat = null;
      this.renderer.domElement.style.cursor = '';
    } else if (this.orreryCtrl.isOrreryMode) {
      if (hoverDirty) {
        const hovered = this.orreryCtrl.updateHover(this.raycaster, this.input.mouseNDC);
        this.renderer.domElement.style.cursor = hovered ? 'pointer' : '';
      }
    } else if (hoverDirty && this.activeLock !== TargetLock.PLANET && this.activeLock !== TargetLock.MOON) {
      if (this.viewMode === ViewMode.VIEW_3D) {
        this.detectHover3D();
      } else {
        this.hoveredSat = this.mapRenderer.detectHover(this.input.mousePos, this.camera2d, this.satellites, this.timeSystem.getGmstDeg(), this.cfg, this.hideUnselected, this.selectedSats, this.input.touchCount);
      }
    }

    // Track hover settle time (for delaying expensive hover effects like footprints)
    if (hoverDirty) this._hoverSettleFrames = 0;
    else this._hoverSettleFrames = Math.min(this._hoverSettleFrames + 1, 10);

    // Drag cursors (observer / orbit scrub)
    if (this.input.isDraggingObserver || this.input.isDraggingOrbit) {
      this.renderer.domElement.style.cursor = 'grabbing';
    } else if (!this.hoveredSat && !this.orreryCtrl.isOrreryMode && !this.input.isOverUI && !this.encounter.active) {
      if (this.hitTestObserver()) {
        this.renderer.domElement.style.cursor = 'grab';
      } else if (this.viewMode === ViewMode.VIEW_3D && this.selectedSats.size > 0) {
        const firstSel = this.orbitRenderer.scrubTarget(this.selectedSats);
        if (firstSel) {
          this.raycaster.setFromCamera(this.input.mouseNDC, this.camera3d);
          const near = this.orbitRenderer.scrubOrbitFromRay(this.raycaster, this.camera3d, this.input.mousePos, timeStore.epoch, 40, firstSel);
          this.renderer.domElement.style.cursor = near ? 'grab' : '';
        } else {
          this.renderer.domElement.style.cursor = '';
        }
      } else {
        this.renderer.domElement.style.cursor = '';
      }
    }

    const earthMode = this.activeLock !== TargetLock.PLANET && this.activeLock !== TargetLock.MOON && !this.orreryCtrl.isOrreryMode;

    uiStore.cursorLatLon = earthMode && !isSkyView && !this.input.isOverUI
      ? this.cursorSurface(earthRotRad) : null;

    // Tracking: lock aim (every frame), radar blips + sky path (throttled)
    if (observerStore.isSet && (uiStore.rotatorOpen || beamStore.locked || isSkyView)) {
      const obs = observerStore.location;
      this.tracker.update(this.satellites, this.selectedSats, epoch, gmstDeg, obs.lat, obs.lon, obs.alt, this.timeSystem.timeMultiplier, rotatorStore.autoTrack ? rotatorStore.trackingLeadSec : 0);
    }

    // The orbital census: it opens and closes on the store, and draws in 3D.
    const wantCensus = uiStore.censusActive && !uiStore.romanStoryActive;
    if (wantCensus !== this.censusWasOn) {
      this.censusWasOn = wantCensus;
      if (wantCensus) this.enterCensus(); else this.leaveCensus();
    }
    const censusOn = wantCensus && this.viewMode === ViewMode.VIEW_3D && earthMode;
    this.census.group.visible = censusOn && !!this.census.data;
    if (censusOn) {
      this.census.setFilter(uiStore.censusType == null ? null : [uiStore.censusType], uiStore.censusRegime == null ? null : [uiStore.censusRegime]);
      if (uiStore.censusPick == null) this.census.marked = null;
    }
    this.census.update(epochToUnix(epoch) * 1000, this.camera3d, window.innerWidth, window.innerHeight);
    this.telemetry.update(uiStore.telemetryFocus,
      uiStore.telemetryActive && !uiStore.romanStoryActive && this.viewMode === ViewMode.VIEW_3D && earthMode && !this.census.group.visible && !this.encounter.near,
      gmstDeg, this.cfg.earthRotationOffset, this.camera3d);

    this.syncRomanMission();
    {
      const flying = commandOn && !uiStore.covered && (gameStore.phase === 'ops' || gameStore.phase === 'over');
      soundStore.frame(flying ? gameStore.sim : null, flying && gameStore.isFlagship ? romanStore.sim : null, timeStore.warping);
    }
    if (gameStore.markersRev !== this.gameMarkersRev) {
      this.gameMarkersRev = gameStore.markersRev;
      for (const [id, markers] of Object.entries(gameStore.markers)) {
        this.markerManager.updateGroupMarkers(id, markers);
        const group = this.cfg.markerGroups.find(g => g.id === id);
        if (group) this.mapRenderer.updateGroupMarkers(id, markers, group.color, this.overlayEl);
        this.markerManager.setGroupVisible(id, markers.length > 0 && (uiStore.markerVisibility[id] ?? true));
      }
    }
    // Render coordinates back to the inertial frame; zero until its first position.
    const lookoutAt = this.satByNorad.get(LOOKOUT_NORAD)?.currentPos;
    {
      const sim = gameStore.phase === 'ops' || gameStore.phase === 'over' ? gameStore.sim : null;
      const at = (norad: number | undefined, i: number) => {
        const p = norad == null ? null : this.satByNorad.get(norad)?.currentPos;
        return p && p.lengthSq() > 0 ? this.gameV[i].copy(p).divideScalar(DRAW_SCALE) : null;
      };
      const globeUp = this.viewMode === ViewMode.VIEW_3D && earthMode && !this.census.group.visible;
      // Close shots: only over the open globe, never under a story, Starship or a flight elsewhere.
      this.encounter.observe(sim, gameStore.phase === 'off' || gameStore.phase === 'choose' ? null : gameStore.scenario,
        globeUp && !uiStore.romanStoryActive && !uiStore.covered && !uiStore.censusActive && !this.trip && this.activeLock !== TargetLock.ROMAN && this.activeLock !== TargetLock.SUN);
      // A jump that rested on a picture waits for its close shot to end.
      gameStore.jumpHeld = this.encounter.holdsJump;
      this.gameLinks.update(sim, commandOn && globeUp && !this.encounter.near,
        at(LOOKOUT_NORAD, 0), sim?.inspectorActive ? at(OBJECT_NORAD, 1) : null, at(sim?.target?.norad, 2),
        gmstDeg, this.cfg.earthRotationOffset, this.camera3d);
    }
    if (commandOn && lookoutAt && lookoutAt.lengthSq() > 0 && (this.fromPad || gameStore.focus !== this.commandFocus) && worldStore.stop === 'earth' && !this.trip) {
      // Turn the globe to the satellite, so what just happened is in view; from
      // far out, come in to the distance the tracker arrives at after the story.
      this.commandFocus = gameStore.focus;
      const fromPad = this.fromPad;
      this.fromPad = false;
      // At launch, a camera riding a satellite that is not the game's lets go of it.
      let launched = false;
      if (gameStore.releaseCamera) {
        gameStore.releaseCamera = false;
        launched = true;
        if (this.lockedSat && !GAME_NORADS.has(this.lockedSat.noradId)) this.exitSatLock();
        // Close enough to see a contact's link and a picture's flash; the player can zoom out again.
        if (this.activeLock !== TargetLock.SAT && !uiStore.isMobile && this.camera.distance > 8.5) { this.activeLock = TargetLock.EARTH; this.camera.setTargetDistance(8); }
      }
      if (!launched && this.activeLock !== TargetLock.SAT && this.camera.distance > 14) { this.activeLock = TargetLock.EARTH; this.camera.setTargetDistance(12); }
      const sp = { x: lookoutAt.x, y: -lookoutAt.z, z: lookoutAt.y }, r = Math.hypot(sp.x, sp.y, sp.z);
      if (this.activeLock !== TargetLock.SAT) {
        const lat = Math.asin(sp.z / r) * RAD2DEG, lon = Math.atan2(sp.y, sp.x) * RAD2DEG - gmstDeg - this.cfg.earthRotationOffset;
        const e = latLonToSurface(lat, lon, 0, 0), er = e.length();
        const ax = Math.atan2(e.x, e.z), ay = THREE.MathUtils.clamp(Math.asin(e.y / er), -1.2, 1.2);
        // Out of the launch: from right over it, back to where the whole of the globe can be seen.
        if (fromPad) {
          this.camera.snapAngles(ax + 0.14, ay - 0.10);
          this.camera.snapDistance(EARTH_R + 0.9);
          void this.travel(() => new THREE.Vector3(), 9 / this.travelWidth, ax, ay, 1, { f0: EARTH_R, f1: EARTH_R, dur: 4.6 });
        } else this.camera.setTargetAngles(ax, ay);
      }
    }

    if (this.viewMode === ViewMode.VIEW_3D || isSkyView) {
      // Update 3D scene (sky view shares the 3D scene but hides ground objects)
      if (!this.orreryCtrl.isOrreryMode && !isSkyView) {
        this.earth.update(epoch, gmstDeg, this.cfg.earthRotationOffset, this.cfg.showNightLights, this.cfg.showClouds, this.camera3d.position);
        if (earthMode) this.cloudLayer.update(epoch, gmstDeg, this.cfg.earthRotationOffset, this.cfg.showClouds, this.cfg.showNightLights);
      }
      // The sun is visible in both orbital and sky view.
      if (!this.orreryCtrl.isOrreryMode) {
        this.sunScene.update(epoch, !isSkyView && this.camera3d.position.length() > 60);
      }

      // Deep space: out beyond the Moon, so not in sky view or the orrery.
      const deepOn = !isSkyView && !this.orreryCtrl.isOrreryMode && this.activeLock !== TargetLock.PLANET && !this.census.group.visible && !this.encounter.near;
      this.deepSpace.setVisible(deepOn);
      if (!deepOn && this.romanLook) { this.romanLook = false; this.postProcessing.bloomStrength = this.bloomDefault; this.renderer.toneMappingExposure = 1.0; this.postProcessing.setAO(false); }
      if (deepOn) {
        const storyOn = uiStore.romanStoryActive;
        const t = uiStore.romanStoryT;
        const missionView = !storyOn && this.romanMissionOn ? this.romanMission.view(romanStore.sim, this.missionFrame(dt, epoch)) : null;
        // Close to the Moon or to Roman the lines drawn through space, and what is written on them, are in the way.
        const near = storyOn || missionView ? 0 : this.activeLock === TargetLock.MOON ? THREE.MathUtils.smoothstep(9 - this.camera.distance, 0, 5) : this.activeLock === TargetLock.ROMAN ? THREE.MathUtils.smoothstep(8 - this.camera.distance, 0, 6) : 0;
        const storyView = storyOn ? this.story.view(t) : missionView ?? (near > 0 ? { ...TRACKER_VIEW, tracks: 1 - near, beam: 1 - near, labels: near > 0.3 ? NONE : TRACKER_VIEW.labels, marks: near < 0.3 } : TRACKER_VIEW);
        // LOOKOUT-1's own mission: Roman's downlink is not part of it, and its label lands on the targets.
        this.deepSpace.quiet = commandOn && !gameStore.isFlagship;
        this.deepSpace.update(epochToUnix(epoch) * 1000, gmstDeg * DEG2RAD, dt, window.innerWidth, window.innerHeight, storyView);
        // Contact shade on the hardware, close in, on screens with room for it;
        // not through the x-ray, which draws its own edges.
        const inClose = (!!missionView && this.romanMission.near) || (!storyOn && worldStore.stop === 'roman' && this.activeLock === TargetLock.ROMAN && this.camera.distance < 3);
        // The normal pass also occludes the marker while the model is missing.
        const ao = this.deepSpace.orbit.holder.visible && (storyOn ? t > 3.3 : inClose) && !uiStore.isMobile && (storyView.model?.xray ?? 0) < 0.02;
        this.postProcessing.setAO(ao, 0.6 * MODEL_SCALE);
        if ((this.liveCssClock += dt) > 1) {
          this.liveCssClock = 0;
          const css = getComputedStyle(document.documentElement).getPropertyValue('--live').trim();
          if (css) { this.deepSpace.setLive(css); this.telemetry.setColor(css); }
        }
        if (!storyOn && inClose !== this.romanLook) {
          // In close on the mission, exposed for the hardware as the story is.
          this.romanLook = inClose;
          if (this.bloomDefault < 0) this.bloomDefault = this.postProcessing.bloomStrength;
          this.postProcessing.bloomStrength = inClose ? this.bloomDefault * 0.45 : this.bloomDefault;
          this.renderer.toneMappingExposure = inClose ? 1.2 : 1.0;
        }
        if (storyOn) {
          this.romanLook = false;
          // Close to the observatory, bloom gentler: silver would bloom out.
          if (this.bloomDefault < 0) this.bloomDefault = this.postProcessing.bloomStrength;
          this.postProcessing.bloomStrength = t > 3.3 ? this.bloomDefault * 0.45 : this.bloomDefault;
          // Out at the observatory there is no Earth in shot: expose for the hardware.
          this.renderer.toneMappingExposure = t > 3.3 ? 1.3 : 1.0;
          const i = this.story.stopIndex(t);
          if (uiStore.romanStoryStop !== i) uiStore.romanStoryStop = i;
          const r = this.deepSpace.roman;
          if (r && (this.romanViewClock += dt) > 0.25) {
            this.romanViewClock = 0;
            uiStore.romanView = {
              distKm: r.distKm, lightSec: r.lightSec, l2Km: r.l2Km, speedKmS: r.speedKmS, extrapolated: r.extrapolated,
              station: r.contact?.st.short ?? null, moonCrossing: this.romanMoonCrossing,
            };
          }
        }
      } else if (uiStore.romanView) {
        uiStore.romanView = null;
      }

      this.starbase.update(!isSkyView && earthMode && worldStore.stop === 'earth' && !worldStore.going && !uiStore.romanStoryActive && !this.encounter.near && !this.census.group.visible && this.camera.distance < 40,
        gmstDeg, this.cfg.earthRotationOffset, this.camera3d, window.innerWidth, window.innerHeight);
      /** A close shot has the camera: the tracker's own marks stand aside. */
      const closeUp = this.encounter.near || (this.romanMissionOn && !uiStore.romanStoryActive && this.romanMission.near);
      // Geographic overlays rotate with Earth (hidden in sky view via setSkyViewVisible)
      if (!isSkyView) {
        this.geoOverlay.setRotation(earthRotRad);
        this.geoOverlay.set3dVisible(earthMode && !closeUp);
      }

      // Sun direction in ECI/world space
      const sunEciDir = this.tmpVec3.copy(calculateSunPosition(epoch)).normalize();
      if (!isSkyView && !this.orreryCtrl.isOrreryMode) this.photograph(sunEciDir, earthRotRad);
      this.atmosphere.update(sunEciDir);
      this.moonScene.updateSunDir(sunEciDir);
      this.atmosphere.setVisible(this.atmosphereGlowEnabled && !isSkyView && this.activeLock !== TargetLock.PLANET && !this.orreryCtrl.isOrreryMode);

      // Orrery mode (includes promoted planet if any)
      this.orreryCtrl.updateFrame({
        dt,
        sunEciDir,
        showNightLights: this.cfg.showNightLights,
        gfx: this.gfx,
        timeMultiplier: this.timeSystem.timeMultiplier,
      });

      // The story keeps the sky clear for Roman; the census draws every object itself.
      this.satManager.setVisible((earthMode || isSkyView) && !uiStore.romanStoryActive && !this.census.group.visible && !closeUp);
      uiStore.earthTogglesVisible = earthMode && !isSkyView;
      uiStore.satTogglesVisible = earthMode || isSkyView;
      // Hide 2D marker labels in 3D mode
      this.mapRenderer.hideMarkerLabels();
      const showNight = earthMode || this.activeLock === TargetLock.MOON || this.activeLock === TargetLock.PLANET;
      uiStore.nightToggleVisible = showNight && !isSkyView;
      if ((earthMode || isSkyView) && !closeUp) {
        // Observer position in render coords for magnitude-based icon brightness
        let obsRenderPos: { x: number; y: number; z: number } | null = null;
        if (observerStore.isSet) {
          const oe = observerEci(observerStore.location.lat, observerStore.location.lon, observerStore.location.alt, gmstDeg * DEG2RAD);
          obsRenderPos = { x: oe.x, y: oe.z, z: -oe.y }; // ECI → render coords
        }
        this.satManager.update(
          this.satellites, this.camera3d.position,
          this.hoveredSat, this.selectedSats, this.selectedSatsVersion,
          this.unselectedFade, this.hideUnselected,
          { normal: this.cfg.satNormal, highlighted: this.cfg.satHighlighted, selected: this.cfg.satSelected },
          this.bloomEnabled, this.fadingInSats, sunEciDir, obsRenderPos, dt,
          isSkyView ? this.camera.skyUp : null,
        );

        // Orbits — visible in both 3D and sky view
        this.orbitRenderer.update(
          this.satellites, epoch, this.hoveredSat, this.selectedSats,
          this.selectedSatsVersion, this.unselectedFade, this.sim.orbitsToDraw,
          { orbitNormal: this.cfg.orbitNormal, orbitHighlighted: this.cfg.orbitHighlighted },
          this.camera3d.position, gmstDeg, this.cfg.earthRotationOffset, this.satManager.decayVersion,
        );
        // In sky view, hide ground-reference lines (nadir from Earth center, observer-to-sat)
        if (isSkyView) this.orbitRenderer.hideGroundLines();

        if (!isSkyView) {
          // Footprints for all selected sats + hovered (per-sat orbit color)
          const fpEntries: FootprintEntry[] = [];
          {
            const hiddenIds = uiStore.hiddenSelectedSats;
            let fpIdx = 0;
            for (const sat of this.selectedSats) {
              if (!sat.decayed && sat.currentPos.lengthSq() > 0 && !hiddenIds.has(sat.noradId)) {
                fpEntries.push({
                  position: sat.currentPos,
                  color: satColorGl(fpIdx) as [number, number, number],
                });
              }
              fpIdx++;
            }
            if (this.hoveredSat && !this.selectedSats.has(this.hoveredSat) && this._hoverSettleFrames >= 6) {
              const rc = satColorGl(this.selectedSats.size);
              fpEntries.push({
                position: (this.hoveredSat as Satellite).currentPos,
                color: rc as [number, number, number],
              });
            }
          }
          if (this.trip && this.camera.distance - this.floor < 3) this.footprintRenderer.clear(); else this.footprintRenderer.update(fpEntries);

          // Beam cone — always visible when rotator connected, otherwise optional
          const rotConnected = rotatorStore.status === 'connected';
          const rotHasPos = rotConnected && rotatorStore.actualAz !== null && rotatorStore.actualEl !== null;
          const showCone = rotHasPos || beamStore.coneVisible;

          if (observerStore.isSet && showCone) {
            const obs = observerStore.location;

            let coneAz: number, coneEl: number;
            if (rotHasPos) {
              coneAz = rotatorStore.actualAz!;
              coneEl = rotatorStore.actualEl!;
              const hasTarget = rotatorStore.targetAz !== null && rotatorStore.targetEl !== null;
              if (hasTarget) {
                const errAz = Math.abs(coneAz - rotatorStore.targetAz!);
                const errEl = Math.abs(coneEl - rotatorStore.targetEl!);
                const onTarget = errAz < 0.5 && errEl < 0.5;
                // Green when on target, amber when slewing
                this.beamConeRenderer.setColor(
                  onTarget ? 0.27 : 1.0,
                  onTarget ? 1.0  : 0.8,
                  onTarget ? 0.27 : 0.2,
                );
              } else {
                // Connected but idle — dim neutral
                this.beamConeRenderer.setColor(0.6, 0.6, 0.6);
              }
            } else {
              coneAz = beamStore.aimAz;
              coneEl = beamStore.aimEl;
              this.beamConeRenderer.setColor(1.0, 0.8, 0.2);
            }

            this.beamConeRenderer.update(
              obs.lat, obs.lon, gmstDeg, this.cfg.earthRotationOffset,
              coneAz, coneEl, beamStore.beamWidth, true,
              beamStore.locked ? beamStore.trackRange : null,
            );
          } else {
            this.beamConeRenderer.hide();
          }

          if (uiStore.romanStoryActive) this.markerManager.hide();
          else this.markerManager.update(gmstDeg, this.cfg.earthRotationOffset, this.camera3d, this.camera.distance);
        } else {
          this.markerManager.hide();
        }
      } else {
        this.markerManager.hide();
        if (closeUp) {
          // In close, the tracker's lines and labels stand aside for the hardware.
          this.orbitRenderer.clear();
          this.footprintRenderer.clear();
          this.beamConeRenderer.hide();
          uiStore.labels.aos.drawPos = uiStore.labels.los.drawPos = uiStore.labels.tca.drawPos = null;
        }
      }

      // Toggle bloom per-body (e.g. off for moon/planets)
      const activePlanet = this.orreryCtrl.currentActivePlanet;
      const bloomForBody = this.activeLock === TargetLock.PLANET
        ? (activePlanet?.bloom !== false)
        : (BODIES[this.activeLock]?.bloom !== false);
      this.postProcessing.setBloomEnabled(this.bloomEnabled && bloomForBody && !this.orreryCtrl.isOrreryMode);
      // Under a fully drawn science stage the scene is not seen: skip its frame.
      if (!(uiStore.romanStoryActive && stageCover(uiStore.romanStoryT) >= 0.999)) this.postProcessing.render();
    } else {
      // Update 2D map
      uiStore.earthTogglesVisible = uiStore.satTogglesVisible = uiStore.nightToggleVisible = true;
      this.mapRenderer.update({
        epoch, gmstDeg, cfg: this.cfg, satellites: this.satellites,
        hoveredSat: this.hoveredSat, selectedSats: this.selectedSats,
        unselectedFade: this.unselectedFade, fadingInSats: this.fadingInSats,
        cam2dZoom: this.camera.zoom2d, camera2d: this.camera2d,
      });
      this.markerManager.hide();
      this.orbitRenderer.clear();
      this.footprintRenderer.clear();
      this.beamConeRenderer.hide();
      this.periSprite3d.visible = false;
      this.apoSprite3d.visible = false;

      // 2D map: direct render, no tone mapping needed
      this.renderer.toneMapping = THREE.NoToneMapping;
      this.renderer.clear();
      this.renderer.render(this.scene2d, this.camera2d);
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    }

    // Reveal the globe with its first frame, including after a slow shader
    // compile. A timer can expose a blank canvas or cover a finished one.
    if (this.loadingScreen) {
      this.loadingScreen.style.display = 'none';
      this.loadingScreen = null;
      uiStore.trackerDrawn = true;
    }

    // Keep reactive sat count in sync for UI components (view-independent)
    uiStore.selectedSatCount = this.selectedSats.size;

    this.updatePassForecasts();

    // Throttle pass-list epoch updates using updateQuality setting
    if (this.passListFrame++ % Math.max(1, this.maxBatch) === 0) {
      uiStore.passListEpoch = epoch;
    }

    // Pass predictor: compute sky path on-demand + live az/el for polar plot
    if (uiStore.polarPlotVisible && uiStore.selectedPass) {
      const pass = uiStore.selectedPass;
      // Keep a single enriched track for the plot. Never overwrite the
      // worker samples used for the horizon heatmap and visibility filter.
      if (uiStore.polarTrack?.source !== pass) {
        const sat = this.satByNorad.get(pass.satNoradId);
        if (sat) {
          const pathStep = (pass.losEpoch - pass.aosEpoch) / 99;
          if (pathStep > 0) {
            const path: { az: number; el: number; t: number; shadowFactor?: number; mag?: number; rangeKm?: number }[] = [];
            const obs = observerStore.location;
            // Sun/Moon barely move during a pass — compute once at midpoint
            const midEpoch = (pass.aosEpoch + pass.losEpoch) / 2;
            const sunDir = sunDirectionECI(midEpoch);
            const moonEci = moonPositionECI(midEpoch);
            const checkSolarEcl = solarEclipsePossible(moonEci, sunDir);
            const useSamples = pass.skyPath.length >= 100;
            for (let k = 0; k < (useSamples ? pass.skyPath.length : 100); k++) {
              const pt = useSamples ? pass.skyPath[k].t : pass.aosEpoch + k * pathStep;
              const date = new Date(epochToUnix(pt) * 1000);
              const result = propagate(sat.satrec, date);
              if (result) {
                const eci = result.position;
                const g = epochToGmst(pt) * (Math.PI / 180);
                const ae = getAzEl(eci.x, eci.y, eci.z, g, obs.lat, obs.lon, obs.alt);
                // Shadow factor (Earth + Moon shadow)
                let sf = earthShadowFactor(eci.x, eci.y, eci.z, sunDir);
                if (sf >= 1.0 && checkSolarEcl && isSolarEclipsed(eci.x, eci.y, eci.z, moonEci, sunDir)) sf = 0.0;
                // Per-point slant range + magnitude
                const obsPos = observerEci(obs.lat, obs.lon, obs.alt, g);
                const rangeKm = slantRange(eci, obsPos);
                let mag: number | undefined;
                if (sf > 0 && sat.stdMag !== null) {
                  const phase = computePhaseAngle(eci, sunDir, obsPos);
                  mag = estimateVisualMagnitude(sat.stdMag, rangeKm, phase, ae.el);
                }
                path.push({ az: ae.az, el: ae.el, t: pt, shadowFactor: sf, mag, rangeKm });
              }
            }
            uiStore.polarTrack = { source: pass, skyPath: path };
          }
        }
      }
      const plotEpoch = passEpoch(epoch, pass.aosEpoch);
      const active = plotEpoch >= pass.aosEpoch && plotEpoch <= pass.losEpoch;
      const sat = active && this.satByNorad.get(pass.satNoradId);
      const result = sat && propagate(sat.satrec, new Date(epochToUnix(epoch) * 1000));
      if (sat && result) {
        const eci = result.position;
        const gmstRad = gmstDeg * DEG2RAD;
        const obs = observerStore.location;
        const ae = getAzEl(eci.x, eci.y, eci.z, gmstRad, obs.lat, obs.lon, obs.alt);
        const obsPos = observerEci(obs.lat, obs.lon, obs.alt, gmstRad);
        const rangeKm = slantRange(eci, obsPos);
        const sunDir = sunDirectionECI(epoch);
        const sf = earthShadowFactor(eci.x, eci.y, eci.z, sunDir);
        const moon = moonPositionECI(epoch);
        const eclipsed = sf <= 0 || (sf >= 1 && solarEclipsePossible(moon, sunDir) &&
          isSolarEclipsed(eci.x, eci.y, eci.z, moon, sunDir));
        const mag = eclipsed || sat.stdMag === null ? null :
          estimateVisualMagnitude(sat.stdMag, rangeKm, computePhaseAngle(eci, sunDir, obsPos), ae.el);
        uiStore.livePass = { ...ae, rangeKm, mag, eclipsed };
      } else {
        uiStore.livePass = null;
      }
    } else if (uiStore.polarTrack || uiStore.livePass) {
      uiStore.clearPolarTrack();
    }

    this.uiUpdater.update({
      activeSat: this.encounter.near || (this.romanMissionOn && this.romanMission.near) ? null : this.activeSatellite(),
      hoveredSat: this.hoveredSat,
      selectedSats: this.selectedSats,
      gmstDeg,
      cfg: this.cfg,
      viewMode: this.viewMode,
      camera3d: this.camera3d,
      camera2d: this.camera2d,
      pointerX: this.input.mousePos.x,
      currentEpoch: this.timeSystem.currentEpoch,
      periSprite3d: this.periSprite3d,
      apoSprite3d: this.apoSprite3d,
      moonDrawPos: this.moonScene.drawPos,
    });
  }

  private lockMapPoint = { x: 0, y: 0 };
  private handleDoubleClickLock() {
    // Double-click on a hovered satellite → lock camera to it
    if (this.hoveredSat) {
      uiStore.onLockCameraToSat?.(this.hoveredSat.noradId);
      feedbackStore.fire(FeedbackEvent.CameraLockSat);
      return;
    }

    // Double-click on observer marker → enter sky view
    if (this.hitTestObserver()) {
      this.enterSkyView();
      return;
    }

    this.raycaster.setFromCamera(this.input.mouseNDC, this.camera3d);
    const earthR = EARTH_RADIUS_KM / DRAW_SCALE;
    const moonR = MOON_RADIUS_KM / DRAW_SCALE;
    this.tmpSphere.set(this.moonScene.drawPos, moonR);
    const moonHit = this.raycaster.ray.intersectsSphere(this.tmpSphere);
    this.tmpSphere.set(this.tmpVec3.set(0, 0, 0), earthR);
    const earthHit = this.raycaster.ray.intersectsSphere(this.tmpSphere);
    this.tmpSphere.set(this.sunScene.disc.position, 6);
    const sunHit = this.raycaster.ray.intersectsSphere(this.tmpSphere);
    if (this.lockedSat && (sunHit || earthHit || moonHit)) this.exitSatLock();
    if (sunHit && !earthHit && !moonHit) { this.activeLock = TargetLock.SUN; feedbackStore.fire(FeedbackEvent.CameraLockSat); }
    else if (moonHit && !earthHit) { this.activeLock = TargetLock.MOON; feedbackStore.fire(FeedbackEvent.CameraLockSat); }
    else if (earthHit) { this.activeLock = TargetLock.EARTH; this.lockedSat = null; }
    else if (this.selectedSats.size > 0) { this.clearSelection(); }
  }

  /** Sky-view hover: screen-space approach — project each satellite to screen
   *  and check pixel distance to mouse. Guarantees hover matches visual dot position. */
  private detectHoverSky() {
    const touchScale = this.input.isTouchActive ? 2.0 : 1.0;
    const hitPx = 16 * touchScale; // pixel radius for hit detection
    const retainPx = 24 * touchScale; // larger radius for hysteresis
    const camPos = this.camera3d.position;
    const up = this.camera.skyUp;
    const mousePos = this.input.mousePos; // screen pixels
    const halfW = window.innerWidth * 0.5;
    const halfH = window.innerHeight * 0.5;

    // Hysteresis: keep current hover if still within retention zone
    const hidden = uiStore.hiddenSelectedSats;
    if (this.hoveredSat && this.canPickSatellite(this.hoveredSat, hidden)) {
      this.tmpVec3.copy(this.hoveredSat.currentPos).divideScalar(DRAW_SCALE);
      // Check above horizon
      this.tmpVec3.sub(camPos);
      const aboveHorizon = this.tmpVec3.dot(up) >= 0;
      this.tmpVec3.add(camPos);
      if (aboveHorizon) {
        this.tmpVec3.project(this.camera3d);
        if (this.tmpVec3.z < 1) {
          const sx = (this.tmpVec3.x + 1) * halfW;
          const sy = (-this.tmpVec3.y + 1) * halfH;
          const dx = sx - mousePos.x;
          const dy = sy - mousePos.y;
          if (dx * dx + dy * dy < retainPx * retainPx) return;
        }
      }
    }

    this.hoveredSat = null;
    let closestDist2 = hitPx * hitPx;
    for (const sat of this.satellites) {
      if (!this.canPickSatellite(sat, hidden)) continue;

      this.tmpVec3.copy(sat.currentPos).divideScalar(DRAW_SCALE);
      // Skip satellites below horizon
      this.tmpVec3.sub(camPos);
      if (this.tmpVec3.dot(up) < 0) continue;
      this.tmpVec3.add(camPos);

      // Project to screen
      this.tmpVec3.project(this.camera3d);
      if (this.tmpVec3.z > 1) continue; // behind camera or beyond far plane

      const sx = (this.tmpVec3.x + 1) * halfW;
      const sy = (-this.tmpVec3.y + 1) * halfH;
      const dx = sx - mousePos.x;
      const dy = sy - mousePos.y;
      const dist2 = dx * dx + dy * dy;
      if (dist2 < closestDist2) {
        closestDist2 = dist2;
        this.hoveredSat = sat;
      }
    }
  }

  private loadCensus() {
    if (uiStore.censusState === 'loading') return;
    uiStore.censusState = 'loading';
    this.census.load().then(() => {
      const d = this.census.data!;
      uiStore.censusSummary = { table: this.census.table(), total: d.count, working: this.census.working, generatedAt: d.generatedAt };
      uiStore.censusState = 'ready';
    }, (e) => { console.warn('[census] unavailable', e); uiStore.censusState = 'failed'; });
  }

  private enterCensus() {
    if (uiStore.censusState === 'idle' || uiStore.censusState === 'failed') this.loadCensus();
    if (this.lockedSat) this.exitSatLock();
    if (this.viewMode === ViewMode.VIEW_SKY) this.exitSkyView();
    if (this.viewMode === ViewMode.VIEW_2D) { this.viewMode = ViewMode.VIEW_3D; uiStore.viewMode = ViewMode.VIEW_3D; }
    this.stopTravel();
    this.overPad = false;
    this.activeLock = this.prevLock = TargetLock.EARTH;
    // Pull back until the geostationary belt fits: above the sheet, on a phone.
    const R = (EARTH_RADIUS_KM + 37000) / DRAW_SCALE;
    const vf = (this.camera3d.fov * Math.PI) / 180;
    const w = window.innerWidth, h = window.innerHeight;
    const usable = uiStore.isMobile ? Math.max(0.4, (h - (h * 0.35 + 66)) / h) : 1;
    const vHalf = Math.atan(Math.tan(vf / 2) * usable);
    const hHalf = Math.atan(Math.tan(vf / 2) * (w / h));
    this.camera.setTargetDistance((R / Math.tan(Math.min(vHalf, hHalf))) * 1.05);
  }

  private leaveCensus() {
    uiStore.censusPick = null;
    uiStore.censusType = null;
    uiStore.censusRegime = null;
    this.census.marked = null;
    this.census.setHover(null);
    if (this.activeLock === TargetLock.EARTH) this.camera.setTargetDistance(12);
  }

  private pickCensus(e: Touch | MouseEvent, reach: number) {
    const r = this.renderer.domElement.getBoundingClientRect();
    return this.census.pick(e.clientX - r.left, e.clientY - r.top, reach, epochToUnix(timeStore.epoch) * 1000, this.camera3d, r.width, r.height);
  }

  private hookCensusInput() {
    const el = this.renderer.domElement;
    el.addEventListener('pointermove', (e) => {
      if (!this.census.group.visible || e.pointerType !== 'mouse' || e.buttons) { this.census.setHover(null); return; }
      const now = performance.now();
      if (now - this.censusHoverAt < 80) return;
      this.censusHoverAt = now;
      const p = this.pickCensus(e, 8);
      this.census.setHover(p);
      el.style.cursor = p ? 'pointer' : '';
    });
    el.addEventListener('pointerleave', () => this.census.setHover(null));
  }

  private detectHover3D() {
    if (this.census.group.visible) { this.hoveredSat = null; return; }
    this.raycaster.setFromCamera(this.input.mouseNDC, this.camera3d);
    const touchScale = this.input.isTouchActive ? 2.0 : 1.0;
    const earthR = EARTH_RADIUS_KM / DRAW_SCALE;
    const camPos = this.camera3d.position;

    // Compute distance from camera to Earth surface along the ray
    // If ray hits Earth, any satellite beyond that distance is behind Earth
    const rd = this.raycaster.ray.direction;
    const oc = camPos; // ray origin
    const b = 2 * (oc.x * rd.x + oc.y * rd.y + oc.z * rd.z);
    const c = oc.x * oc.x + oc.y * oc.y + oc.z * oc.z - earthR * earthR;
    const disc = b * b - 4 * c;
    const earthHitDist = disc > 0 ? (-b - Math.sqrt(disc)) / 2 : Infinity;

    // Hysteresis: keep current hover with a larger retention radius to prevent blinking
    const hidden = uiStore.hiddenSelectedSats;
    if (this.hoveredSat && this.canPickSatellite(this.hoveredSat, hidden)) {
      this.tmpVec3.copy(this.hoveredSat.currentPos).divideScalar(DRAW_SCALE);
      const distToCam = camPos.distanceTo(this.tmpVec3);
      if (distToCam <= earthHitDist) {
        const retainRadius = 0.022 * distToCam * touchScale;
        this.tmpSphere.set(this.tmpVec3, retainRadius);
        if (this.raycaster.ray.intersectsSphere(this.tmpSphere)) {
          return; // still within retention zone, keep current hover
        }
      }
    }

    this.hoveredSat = null;
    let closestRayDist = 9999;
    for (const sat of this.satellites) {
      if (!this.canPickSatellite(sat, hidden)) continue;

      this.tmpVec3.copy(sat.currentPos).divideScalar(DRAW_SCALE);
      const distToCam = camPos.distanceTo(this.tmpVec3);

      // Skip satellites behind Earth's surface
      if (distToCam > earthHitDist) continue;

      const hitRadius = 0.015 * distToCam * touchScale;
      this.tmpSphere.set(this.tmpVec3, hitRadius);
      if (this.raycaster.ray.intersectsSphere(this.tmpSphere)) {
        const rayDist = this.raycaster.ray.distanceToPoint(this.tmpVec3);
        if (rayDist < closestRayDist) {
          closestRayDist = rayDist;
          this.hoveredSat = sat;
        }
      }
    }
  }

}
