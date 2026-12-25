import type { Satellite, SelectedSatInfo } from '../types';
import type { CensusPick } from '../scene/census-layer';
import type { TelemetryObservation } from '../data/telemetry';
import type { SatellitePass } from '../passes/pass-types';
import { ViewMode } from '../types';
import { MOBILE_BREAKPOINT } from '../constants';

/** Roman's live numbers for the story's words (set by the app a few times a second). */
export interface RomanView {
  distKm: number;
  lightSec: number;
  l2Km: number | null;
  speedKmS: number;
  extrapolated: boolean;
  station: string | null;
  /** When Roman first reached the Moon's distance, Unix ms. */
  moonCrossing: number | null;
}

/** Where the front door leads: into a mission by way of the launch, the tracker, or the Roman story. */
/** /sky chooses one of Roman's pictures to fly through; /sky/orion is one. /found is the same with what people have found in them. */
export const voyageAt = (path: string) => { const m = path.match(/^\/(sky|found)(?:\/([a-z0-9]+))?\/?$/); return m ? { id: m[2] ?? 'pick', people: m[1] === 'found' } : null; };
const opened = typeof window !== 'undefined' ? voyageAt(location.pathname) : null;
export type DoorWay = 'launch' | 'tracker' | 'roman' | 'voyage' | 'catch';
declare global {
  interface Window {
    /** Set by index.html when the page opens on the front door: a choice made before the app was up, when, and who hears the next one. */
    __door?: { pick: DoorWay | null; at: number; on: ((way: DoorWay) => void) | null };
  }
}

export class SceneLabel {
  visible = $state(false);
  text = $state('');
  el = $state<HTMLDivElement | null>(null);
  drawPos: { x: number; y: number; z: number } | null = null;
  readonly color: string;
  readonly fontSize: number;
  readonly centered: boolean;

  constructor(color: string, fontSize = 12, centered = false) {
    this.color = color;
    this.fontSize = fontSize;
    this.centered = centered;
  }

  show(text: string, sx: number, sy: number, rotDeg?: number) {
    this.text = text;
    this.visible = true;
    if (this.el) {
      this.el.dataset.sx = String(sx);
      this.el.dataset.sy = String(sy);
      const extra = (this.centered ? ' translate(-50%, -50%)' : '')
                   + (rotDeg != null ? ` rotate(${rotDeg}deg)` : '');
      this.el.dataset.transformExtra = extra;
      this.el.style.transform = `translate(${sx}px,${sy}px)${extra}`;
    }
  }

  hide() {
    this.visible = false;
  }
}

class UIStore {
  // Satellite state
  hoveredSat = $state<Satellite | null>(null);
  fpsDisplay = $state(0);
  fpsColor = $state('#00ff00');
  satCount = $state(0);
  satStatusExtra = $state('');
  tleLoadState = $state<'fresh' | 'cached' | 'stale' | 'failed' | 'none'>('none');
  cursorLatLon = $state<{ lat: number; lon: number } | null>(null);

  // View
  viewMode = $state(ViewMode.VIEW_3D);
  orreryMode = $state(false);
  activePlanetId = $state<string | null>(null);
  /** Camera azimuth heading in radians (0 = north, CW = east). Updated each frame in sky view. */
  skyHeading = $state(0);

  // Toggles (persisted via localStorage)
  hideUnselected = $state(true);
  showOrbits = $state(true);
  showClouds = $state(true);
  showNightLights = $state(true);
  showSkybox = $state(true);
  showCountries = $state(false);
  showGrid = $state(false);
  showSkyGrid = $state(true);
  radarVfx = $state(true);
  radarShowCelestial = $state(false);

  // Sun/Moon az/el for radar display (null = below horizon)
  radarSunAzEl: { az: number; el: number } | null = null;
  radarMoonAzEl: { az: number; el: number } | null = null;

  // Marker group visibility (keyed by group id)
  markerVisibility = $state<Record<string, boolean>>({});

  // Sky reticle (projected beam position for HUD overlay)
  skyReticle = $state<{ x: number; y: number; radius: number; visible: boolean }>({ x: 0, y: 0, radius: 0, visible: false });
  // Sky rotator marker (projected rotator actual position for HUD overlay)
  skyRotator = $state<{ x: number; y: number; visible: boolean }>({ x: 0, y: 0, visible: false });

  // Camera lock
  lockTarget = $state<string>('Earth');

  // Window/modal visibility
  infoModalOpen = $state(false);
  settingsOpen = $state(false);
  observerWindowOpen = $state(false);
  timeWindowOpen = $state(false);
  // Rendering toggles: in the dock, not open by default. Command, Selection and Time are.
  viewWindowOpen = $state(false);
  commandPaletteOpen = $state(false);
  commandPaletteSatMode = $state(false);

  // Selection window
  selectionWindowOpen = $state(false);
  selectionWindowFocus = $state(0);
  lastAddedSatNoradId = $state<number | null>(null);
  singleSelectMode = $state(false);
  selectedSatData = $state<SelectedSatInfo[]>([]);
  hiddenSelectedSats = $state(new Set<number>());
  hiddenSelectedSatsVersion = $state(0);

  toggleSatVisibility(noradId: number) {
    const next = new Set(this.hiddenSelectedSats);
    if (next.has(noradId)) next.delete(noradId);
    else next.add(noradId);
    this.hiddenSelectedSats = next;
    this.hiddenSelectedSatsVersion++;
  }

  // Pass predictor
  selectedSatCount = $state(0);
  private _passesWindowOpen = $state(false);
  private _filterWasOpen = false;
  get passesWindowOpen() { return this._passesWindowOpen; }
  set passesWindowOpen(v: boolean) {
    this._passesWindowOpen = v;
    if (!v) {
      this._filterWasOpen = this.passFilterWindowOpen;
      this.passFilterWindowOpen = false;
    } else if (this._filterWasOpen) {
      this.passFilterWindowOpen = true;
    }
  }
  /** True when passes UI is visible (desktop window or mobile sheet). */
  get passesVisible(): boolean {
    return this._passesWindowOpen || this.activeMobileSheet === 'passes';
  }

  polarPlotOpen = $state(false);
  rotatorOpen = $state(false);
  dopplerWindowOpen = $state(false);
  dopplerWindowFocus = $state(0);
  // fork: spacecraft hardware + RF link budget.
  // Closed by default so the first paint is upstream's layout; both are one
  // Ctrl+K away, and the dock keeps them reachable.
  anatomyOpen = $state(false);
  anatomyFocus = $state(0);
  /**
   * The Roman story: a scroll from Earth out to the observatory and through
   * it, over the 3D scene. On by default; the app turns it off for share links.
   */
  romanStoryActive = $state(false);
  /**
   * Starship over the tracker: the front door (the stack on the pad, then its
   * launch), the flight that carries LOOKOUT-1 up from the Command window, or
   * the whole of Starship Evolution.
   */
  starship = $state<'pad' | 'launch' | 'free' | null>(typeof window !== 'undefined' && window.__door ? 'pad' : null);
  /** Flying through one of Roman's pictures (VoyageView.svelte): its id, or 'pick' while one is chosen. */
  voyage = $state<string | null>(opened?.id ?? null);
  /** In them, what people have found (src/voyage/found.ts), and not what NASA pointed out. */
  voyageFound = $state(opened?.people ?? false);
  /** How it was reached: straight from a link (nothing behind it has loaded yet), the choosing screen, or the tracker. */
  voyageFrom: 'link' | 'pick' | 'tracker' = opened ? 'link' : 'tracker';
  private voyageBack = '/?story=0';
  /** From the tracker (a dock button, a mission's window) into Roman's pictures. */
  openVoyage(id = 'pick') { if (!this.voyage) this.voyageBack = location.pathname + location.search; this.voyageFrom = 'tracker'; this.voyageFound = false; this.voyage = id; history.pushState({ ...history.state, voyage: true }, '', id === 'pick' ? '/sky' : `/sky/${id}`); }
  /** And back to whatever was there: a mission goes on where it was. */
  closeVoyage() {
    const own = this.voyageFrom === 'link'; this.voyage = null; this.voyageFound = false; this.voyageFrom = 'tracker'; history.replaceState(history.state, '', own ? '/?story=0' : this.voyageBack);
    this.releaseTracker(); if (own) { this.doorWay = 'tracker'; this.onDoor?.(); }
  }
  /** Something else has the whole screen: the globe rests. */
  get covered() { return !!this.starship || !!this.voyage; }
  /** The way chosen at the front door, until the app has acted on it. */
  doorWay: DoorWay | null = null;
  /** Go where `doorWay` says (set by the app, once it is up). */
  onDoor: (() => void) | null = null;
  /** The launch has started from the front door: get the mission ready behind it (set by the app). */
  onDoorLaunch: (() => void) | null = null;
  /** The launch from the front door is under way. */
  doorFlying = false;
  /** That launch was watched to the end, until the app has put it on the career. */
  doorFlown = false;
  /** Let the tracker start loading: it holds back while the front door brings its 3D in. */
  releaseTracker: () => void = () => {};
  trackerReleased: Promise<void> = new Promise((done) => { this.releaseTracker = done; });
  /** The story opened as this page's own (a link, or the front door), not over the tracker: Back leaves the page it is on. */
  romanStoryOwnPage = false;
  /** Where the story starts when it opens, in screens of scroll. */
  romanStoryStart = 0;
  /** How far the story has been scrolled, in screens (set by the story's page each frame). */
  romanStoryT = 0;
  /** Recording: the story is put at this `t` directly, with no easing and no scroll. */
  romanStoryDrive = $state<number | null>(null);
  /** Recording: draw whatever else the story draws (the science stage) for this frame, now. */
  onRecordFrame: (() => void) | null = null;
  /**
   * Where the camera is in the story, when that differs from the scroll: with
   * reduced motion the camera holds one shot per chapter (set by the story's page).
   */
  romanStoryCamT: number | null = null;
  /** Which stop of the light path the light has reached (set by the app). */
  romanStoryStop = $state(0);
  /** Open the story, at `t` screens in (set by the app). */
  onEnterStory: ((t?: number) => void) | null = null;
  /** Leave the story for the tracker: skipped, or scrolled past its end (set by the app). */
  onExitStory: ((why: 'skip' | 'end') => void) | null = null;
  /** A drag on the story's page: pixels moved, and whether it is still held (set by the app). */
  onStoryDrag: ((dx: number, dy: number, held: boolean) => void) | null = null;
  /** Roman's live numbers, while the story is open (set by the app). */
  romanView = $state<RomanView | null>(null);
  /** The orbital census window (desktop); on phones it is the 'census' sheet. */
  censusOpen = $state(false);
  /** Whether the census is showing, on either kind of screen. */
  get censusActive(): boolean { return this.isMobile ? this.activeMobileSheet === 'census' : this.censusOpen; }
  /** The census snapshot's state (set by the app). */
  censusState = $state<'idle' | 'loading' | 'ready' | 'failed'>('idle');
  /** Counts by type (rows) and regime (columns), total, working payloads, snapshot time (set by the app). */
  censusSummary = $state<{ table: number[][]; total: number; working: number; generatedAt: string } | null>(null);
  /** Show only this type / this regime (index), or everything. */
  censusType = $state<number | null>(null);
  censusRegime = $state<number | null>(null);
  /** The object tapped or clicked on the globe. */
  censusPick = $state<CensusPick | null>(null);
  /** Try loading the census again (set by the app). */
  onRetryCensus: (() => void) | null = null;
  /** Open the census on either kind of screen. */
  openCensus() {
    if (this.isMobile) this.openMobileSheet('census');
    else this.censusOpen = true;
  }

  /** The live telemetry window (desktop); on phones it is the 'telemetry' sheet. */
  telemetryOpen = $state(false);
  /** Whether the telemetry feed is showing, on either kind of screen. */
  get telemetryActive(): boolean { return this.isMobile ? this.activeMobileSheet === 'telemetry' : this.telemetryOpen; }
  /** The frame the globe draws: its pass, station and the moment it was heard. */
  telemetryFocus = $state<{ obs: TelemetryObservation; t: string } | null>(null);
  /** Turn the globe to the focused frame's station (set by the app). */
  onTelemetryFly: (() => void) | null = null;
  /** Open the telemetry feed on either kind of screen. */
  openTelemetry() {
    if (this.isMobile) this.openMobileSheet('telemetry');
    else this.telemetryOpen = true;
  }

  /** Whether the observatory's 3D model has loaded (set by the deep-space layer). */
  romanModel = $state<'loading' | 'ready' | 'failed'>('loading');
  /** Try loading the model again after a failure (set by the app). */
  onRetryRomanModel: (() => void) | null = null;
  /**
   * Where the story's words and controls sit on screen, in CSS pixels: names
   * on the model stay out of them (set by the story's page).
   */
  romanStoryAvoid: { x0: number; y0: number; x1: number; y1: number }[] | null = null;
  /** How many catalogued objects currently sit in each licensed Starlink shell. */
  shellCensus = $state<Record<string, number>>({});
  constellationOpen = $state(false);
  constellationFocus = $state(0);
  phasedArrayOpen = $state(false);
  phasedArrayFocus = $state(0);
  waveformOpen = $state(false);
  waveformFocus = $state(0);
  designerOpen = $state(false);
  designerFocus = $state(0);
  linkBudgetOpen = $state(false);
  linkBudgetFocus = $state(0);
  passes = $state<SatellitePass[]>([]);
  passesComputing = $state(false);
  passesProgress = $state(0);
  selectedPassIdx = $state(-1);
  livePassAzEl = $state<{ az: number; el: number } | null>(null);
  livePassMag = $state<number | null>(null);

  // Time window tab
  timeTab = $state<'datetime' | 'epoch'>('datetime');

  // Nearby passes tab
  passesTab = $state<'selected' | 'nearby'>('selected');
  nearbyPasses = $state<SatellitePass[]>([]);
  nearbyComputing = $state(false);
  nearbyProgress = $state(0);
  nearbyPhase = $state<'idle' | 'computing' | 'done'>('idle');
  // Computation timing (ms)
  passesComputeTime = $state(0);
  nearbyComputeTime = $state(0);
  nearbyFilteredCount = $state(0);
  nearbyTotalCount = $state(0);
  passListEpoch = $state(0);

  // Pass filters (persisted to localStorage)
  passMinEl = $state(0);         // degrees, sent to worker on change
  passMaxEl = $state(90);        // degrees, client-side
  passAzFrom = $state(0);       // degrees 0-360, supports wrap-around
  passAzTo = $state(360);       // degrees 0-360
  passVisibility = $state<'all' | 'observable' | 'visible'>('all');
  passMinDuration = $state(0);  // seconds within observable window
  passHiddenSats = $state(new Set<number>());
  // Horizon mask: min elevation at 8 azimuths (N/NE/E/SE/S/SW/W/NW)
  passHorizonMask = $state<{ az: number; minEl: number }[]>([]);
  passFreqMinMHz = $state(0);   // 0 = no filter
  passFreqMaxMHz = $state(0);   // 0 = no filter
  passFilterWindowOpen = $state(false);
  passFilterInteracting = $state(false); // true while pointer held on filter controls

  get activePassList(): SatellitePass[] {
    return this.passesTab === 'selected' ? this.passes : this.nearbyPasses;
  }

  // Hover tooltip — content set via store, position set via direct DOM
  satInfoVisible = $state(false);
  satInfoName = $state('');
  satInfoDetail = $state('');
  satInfoNameColor = $state('#ffff00');
  satInfoHint = $state('');

  // Scene labels (apsis, pass markers, range)
  labels = {
    peri:  new SceneLabel('var(--apsis-peri)'),
    apo:   new SceneLabel('var(--apsis-apo)'),
    aos:   new SceneLabel('var(--marker-aos)'),
    los:   new SceneLabel('var(--marker-los)'),
    tca:   new SceneLabel('var(--marker-tca)'),
    range: new SceneLabel('var(--marker-range)', 11, true),
  };

  // DOM refs — set by components, read by App for direct positioning
  satInfoEl: HTMLDivElement | null = null;

  // Data sources window
  dataSourcesOpen = $state(false);

  // Theme editor
  themeEditorOpen = $state(false);

  // Feedback window
  feedbackWindowOpen = $state(false);

  // SatNOGS database window
  satDatabaseOpen = $state(false);
  satDatabaseNoradId = $state<number | null>(null);

  // Doppler frequency prefill (set by SatDatabaseWindow, consumed by DopplerWindow)
  dopplerPrefillHz = $state(0);

  // Radar — packed [az, el, satIndex, flags] per blip, written by app.ts
  radarBlips = new Float32Array(25000 * 4);
  radarBlipCount = $state(0);

  // Earth-specific toggles visibility (hidden in orrery/planet mode)
  earthTogglesVisible = $state(true);
  // Satellite + observer toggles (visible in both 3D and sky view)
  satTogglesVisible = $state(true);
  nightToggleVisible = $state(true);

  // Chrome visibility (backtick toggle — hides all fixed HUD elements)
  chromeVisible = $state(true);

  // Mobile
  isMobile = $state(false);
  activeMobileSheet = $state<string | null>(null);
  private _mobileSheetStack: string[] = [];
  /** When true, sheet transitions should be instant (sheet-to-sheet swap) */
  skipSheetTransition = $state(false);

  updateMobileState() {
    this.isMobile = window.innerWidth < MOBILE_BREAKPOINT;
    if (!this.isMobile) { this.activeMobileSheet = null; this._mobileSheetStack = []; }
  }

  /** Nav tabs use this — clears stack, toggles sheet */
  switchMobileSheet(id: string) {
    const isSwap = this.activeMobileSheet !== null && this.activeMobileSheet !== id;
    this.skipSheetTransition = isSwap;
    this._mobileSheetStack = [];
    this.activeMobileSheet = this.activeMobileSheet === id ? null : id;
  }

  /** Programmatic opens — preserves stack for back navigation */
  openMobileSheet(id: string) {
    this.skipSheetTransition = this.activeMobileSheet !== null;
    if (this.activeMobileSheet && this.activeMobileSheet !== id) {
      this._mobileSheetStack.push(this.activeMobileSheet);
    }
    this.activeMobileSheet = id;
  }

  /** Whether closing the current sheet will navigate back (vs fully close) */
  get canGoBack() { return this._mobileSheetStack.length > 0; }

  /** Close/swipe-dismiss — pops stack (returns to previous sheet) */
  closeMobileSheet() {
    this.skipSheetTransition = this._mobileSheetStack.length > 0;
    this.activeMobileSheet = this._mobileSheetStack.pop() ?? null;
  }

  // Callbacks registered by App
  onToggleChange: ((key: string, value: boolean) => void) | null = null;
  onMarkerGroupChange: ((groupId: string, visible: boolean) => void) | null = null;
  onPlanetButtonClick: (() => void) | null = null;
  onNavigateTo: ((id: string) => void) | null = null;
  onDeselectAll: (() => void) | null = null;
  onDeselectSatellite: ((noradId: number) => void) | null = null;
  onToggleViewMode: (() => void) | null = null;
  onToggleSkyView: (() => void) | null = null;
  onResetCamera: (() => void) | null = null;
  getSatelliteList: (() => { noradId: number; name: string }[]) | null = null;
  getSatelliteByIndex: ((index: number) => { name: string; noradId: number } | null) | null = null;
  getSelectedSatelliteList: (() => { noradId: number; name: string }[]) | null = null;
  onSelectSatellite: ((noradId: number) => void) | null = null;
  onLockCameraToSat: ((noradId: number) => void) | null = null;
  /** Where a satellite is on screen in the 3D view, in CSS pixels, or null when it is hidden or behind the Earth (the career guide rings it). */
  satScreenPos: ((noradId: number) => { x: number; y: number } | null) | null = null;
  onRefreshTLE: (() => void) | null = null;
  onRequestPasses: (() => void) | null = null;
  onRequestNearbyPasses: (() => void) | null = null;
  onSelectSatFromNearbyPass: ((noradId: number) => void) | null = null;
  getSatTLE: ((noradId: number) => { line1?: string; line2?: string; omm?: Record<string, unknown> } | null) | null = null;
  onFiltersChanged: (() => void) | null = null;
  onFilterInteractionEnd: (() => void) | null = null;

  loadToggles() {
    const load = (key: string, defaultVal: boolean): boolean => {
      const saved = localStorage.getItem(key);
      return saved !== null ? (defaultVal ? saved !== 'false' : saved === 'true') : defaultVal;
    };
    this.hideUnselected = load('orbital_spotlight', false);
    this.showOrbits = load('orbital_orbits', false);
    this.showClouds = load('orbital_clouds', true);
    this.showNightLights = load('orbital_night', true);
    this.showSkybox = load('orbital_skybox', true);
    this.showCountries = load('orbital_countries', false);
    this.showGrid = load('orbital_grid', false);
    this.showSkyGrid = load('orbital_skygrid', true);
    this.radarVfx = load('orbital_radar_vfx', true);
    this.radarShowCelestial = load('orbital_radar_celestial', false);
    this.singleSelectMode = load('orbital_single_select', true);
    const savedTab = localStorage.getItem('orbital_passes_tab');
    if (savedTab === 'selected' || savedTab === 'nearby') this.passesTab = savedTab;
    const savedTimeTab = localStorage.getItem('orbital_time_tab');
    if (savedTimeTab === 'datetime' || savedTimeTab === 'epoch') this.timeTab = savedTimeTab;
  }

  setSingleSelectMode(value: boolean) {
    this.singleSelectMode = value;
    localStorage.setItem('orbital_single_select', String(value));
  }

  setTimeTab(tab: 'datetime' | 'epoch') {
    this.timeTab = tab;
    localStorage.setItem('orbital_time_tab', tab);
  }

  setPassesTab(tab: 'selected' | 'nearby') {
    this.passesTab = tab;
    localStorage.setItem('orbital_passes_tab', tab);
  }

  /** Initialize marker group visibility from config defaults + localStorage */
  loadMarkerGroups(groups: { id: string; defaultVisible: boolean }[]) {
    const vis: Record<string, boolean> = {};
    for (const g of groups) {
      const saved = localStorage.getItem(`orbital_markers_${g.id}`);
      vis[g.id] = saved !== null ? saved === 'true' : g.defaultVisible;
    }
    this.markerVisibility = vis;
  }

  setMarkerGroupVisible(groupId: string, visible: boolean) {
    this.markerVisibility = { ...this.markerVisibility, [groupId]: visible };
    localStorage.setItem(`orbital_markers_${groupId}`, String(visible));
    this.onMarkerGroupChange?.(groupId, visible);
  }

  loadPassFilters() {
    const num = (key: string, def: number): number => {
      const v = localStorage.getItem(key);
      return v !== null ? Number(v) : def;
    };
    this.passMinEl = num('orbital_pass_min_el', 0);
    this.passMaxEl = num('orbital_pass_max_el', 90);
    this.passAzFrom = num('orbital_pass_az_from', 0);
    this.passAzTo = num('orbital_pass_az_to', 360);
    this.passMinDuration = num('orbital_pass_min_dur', 0);
    const vis = localStorage.getItem('orbital_pass_visibility');
    if (vis === 'observable' || vis === 'visible') this.passVisibility = vis;
    this.passFreqMinMHz = num('orbital_pass_freq_min_mhz', 0);
    this.passFreqMaxMHz = num('orbital_pass_freq_max_mhz', 0);
    const mask = localStorage.getItem('orbital_pass_horizon_mask');
    if (mask) {
      try { this.passHorizonMask = JSON.parse(mask); } catch { /* use default */ }
    }
  }

  savePassFilter(key: string, value: string | number) {
    localStorage.setItem(`orbital_pass_${key}`, String(value));
  }

  setPassMinEl(v: number) {
    if (v === this.passMinEl) return;
    this.passMinEl = v;
    this.savePassFilter('min_el', v);
    this.onFiltersChanged?.();
  }

  setPassMaxEl(v: number) {
    if (v === this.passMaxEl) return;
    this.passMaxEl = v;
    this.savePassFilter('max_el', v);
    this.onFiltersChanged?.();
  }

  setPassAzRange(from: number, to: number) {
    if (from === this.passAzFrom && to === this.passAzTo) return;
    this.passAzFrom = from;
    this.passAzTo = to;
    this.savePassFilter('az_from', from);
    this.savePassFilter('az_to', to);
    this.onFiltersChanged?.();
  }

  setPassVisibility(v: 'all' | 'observable' | 'visible') {
    if (v === this.passVisibility) return;
    this.passVisibility = v;
    this.savePassFilter('visibility', v);
    this.onFiltersChanged?.();
  }

  setPassMinDuration(v: number) {
    if (v === this.passMinDuration) return;
    this.passMinDuration = v;
    this.savePassFilter('min_dur', v);
    this.onFiltersChanged?.();
  }

  setPassFreqRange(minMHz: number, maxMHz: number) {
    if (minMHz === this.passFreqMinMHz && maxMHz === this.passFreqMaxMHz) return;
    this.passFreqMinMHz = minMHz;
    this.passFreqMaxMHz = maxMHz;
    this.savePassFilter('freq_min_mhz', minMHz);
    this.savePassFilter('freq_max_mhz', maxMHz);
    this.onFiltersChanged?.();
  }

  setPassHorizonMask(mask: { az: number; minEl: number }[]) {
    const same = mask.length === this.passHorizonMask.length &&
      mask.every((m, i) => m.az === this.passHorizonMask[i].az && m.minEl === this.passHorizonMask[i].minEl);
    if (same) return;
    this.passHorizonMask = mask;
    localStorage.setItem('orbital_pass_horizon_mask', JSON.stringify(mask));
    this.onFiltersChanged?.();
  }

  get hasActivePassFilters(): boolean {
    return this.passMinEl > 0 || this.passMaxEl < 90 ||
      this.passAzFrom !== 0 || this.passAzTo !== 360 ||
      this.passVisibility !== 'all' || this.passMinDuration > 0 ||
      this.passHiddenSats.size > 0 || this.passHorizonMask.length > 0 ||
      this.passFreqMinMHz > 0 || this.passFreqMaxMHz > 0;
  }

  resetPassFilters() {
    this.passMinEl = 0; this.passMaxEl = 90;
    this.passAzFrom = 0; this.passAzTo = 360;
    this.passVisibility = 'all';
    this.passMinDuration = 0;
    this.passHiddenSats = new Set();
    this.passHorizonMask = [];
    this.passFreqMinMHz = 0; this.passFreqMaxMHz = 0;
    for (const k of ['min_el', 'max_el', 'az_from', 'az_to', 'visibility', 'min_dur', 'horizon_mask', 'freq_min_mhz', 'freq_max_mhz']) {
      localStorage.removeItem(`orbital_pass_${k}`);
    }
    this.onFiltersChanged?.();
  }

  setToggle(key: string, value: boolean) {
    try {
      switch (key) {
        case 'hideUnselected': this.hideUnselected = value; localStorage.setItem('orbital_spotlight', String(value)); break;
        case 'showOrbits': this.showOrbits = value; localStorage.setItem('orbital_orbits', String(value)); break;
        case 'showClouds': this.showClouds = value; localStorage.setItem('orbital_clouds', String(value)); break;
        case 'showNightLights': this.showNightLights = value; localStorage.setItem('orbital_night', String(value)); break;
        case 'showSkybox': this.showSkybox = value; localStorage.setItem('orbital_skybox', String(value)); break;
        case 'showCountries': this.showCountries = value; localStorage.setItem('orbital_countries', String(value)); break;
        case 'showGrid': this.showGrid = value; localStorage.setItem('orbital_grid', String(value)); break;
        case 'showSkyGrid': this.showSkyGrid = value; localStorage.setItem('orbital_skygrid', String(value)); break;
        case 'radarVfx': this.radarVfx = value; localStorage.setItem('orbital_radar_vfx', String(value)); break;
        case 'radarShowCelestial': this.radarShowCelestial = value; localStorage.setItem('orbital_radar_celestial', String(value)); break;
        case 'rotatorOpen': this.rotatorOpen = value; break; // persisted by DraggableWindow
      }
    } catch {
      // localStorage quota exceeded — toggle still applies in memory
    }
    this.onToggleChange?.(key, value);
  }
}

export const uiStore = new UIStore();
