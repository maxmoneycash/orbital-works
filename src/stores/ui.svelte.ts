import { preferences, savedNumber } from '../data/preferences';
import type { Satellite, SelectedSatInfo } from '../types';
import type { CensusPick } from '../scene/census-layer';
import type { TelemetryObservation } from '../data/telemetry';
import type { SatellitePass } from '../passes/pass-types';
import { normalizePassFilters } from '../passes/pass-filters';
import { ViewMode } from '../types';
import { MOBILE_BREAKPOINT } from '../constants';
import { epochToUnix } from '../astro/epoch';
import { spotOf } from '../world/stops';

type SatelliteChoice = Readonly<Pick<Satellite, 'noradId' | 'name'>>;

// The same command opens a floating window or its phone sheet. Only two
// of the desktop layout keys differ from the corresponding sheet IDs.
const trackerWindows = {
  timeWindowOpen: 'time', viewWindowOpen: 'view', settingsOpen: 'settings',
  selectionWindowOpen: 'selection', passesWindowOpen: 'passes', observerWindowOpen: 'observer',
  polarPlotOpen: 'polar-plot', rotatorOpen: 'rotator', dataSourcesOpen: 'sources',
  feedbackWindowOpen: 'feedback', themeEditorOpen: 'theme-editor', satDatabaseOpen: 'sat-database',
  censusOpen: 'census', telemetryOpen: 'telemetry', designerOpen: 'designer',
  constellationOpen: 'constellation', phasedArrayOpen: 'phased-array', waveformOpen: 'waveform',
} as const;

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

/** /sky/orion is the inside of one of NASA's pictures. /found/orion is the same with what people have found in it. */
const opened = (() => { if (typeof window === 'undefined') return null; const at = spotOf(location.pathname, location.search); return at.stop === 'deep' && at.at ? { id: at.at, people: !!at.people } : null; })();
/** What can be pressed before the app is up (index.html): Starship's two buttons, and the places along the strip. */
export type DoorWay = 'launch' | 'catch' | 'pad' | 'earth' | 'moon' | 'roman' | 'deep';
declare global {
  interface Window {
    /** Set by index.html: a choice made before the app was up, when, and who hears the next one. */
    __door?: { pick: DoorWay | null; at: number; on: ((way: DoorWay) => void) | null; holding?: () => boolean };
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
  lockedSatNoradId = $state<number | null>(null);

  // Window/modal visibility
  infoModalOpen = $state(false);
  settingsOpen = $state(false);
  observerWindowOpen = $state(false);
  observerWindowFocus = $state(0);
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
  // Reuse App's catalogue and selection snapshots. Search only depends on
  // membership and names, not the telemetry in selectedSatData on each frame.
  satelliteList = $state.raw<readonly SatelliteChoice[]>([]);
  private selection = $state.raw<ReadonlySet<SatelliteChoice>>(new Set());

  get selectedSatellites() { return this.selection; }
  set selectedSatellites(sats: ReadonlySet<SatelliteChoice>) {
    this.selection = sats;
    // Orbit changes can replace the object without removing its NORAD ID.
    // Drop the mask only when the satellite leaves the selection entirely.
    if (!this.hiddenSelectedSats.size) return;
    const selected = this.selectionColors;
    const kept = new Set([...this.hiddenSelectedSats].filter(id => selected.has(id)));
    if (kept.size !== this.hiddenSelectedSats.size) this.setHiddenSelectedSats(kept);
  }

  satelliteMatches(query: string, limit: number, excludeSelected = false) {
    const q = query.trim().toLowerCase();
    const matches: SatelliteChoice[] = [];
    const selected = excludeSelected ? this.selectionColors : null;
    // Prefer an exact NORAD ID over an earlier name or longer number
    // containing those digits. A pasted #ID targets only that satellite.
    const id = /^#?\d+$/.test(q) ? Number(q.replace(/^#/, '')) : null;
    if (id !== null) {
      const exact = selected?.has(id) ? null : this.satelliteList.find(sat => sat.noradId === id);
      if (exact) matches.push(exact);
      if (q.startsWith('#') || matches.length >= limit) return matches;
    }
    for (const sat of this.satelliteList) {
      if (sat.noradId === id || selected?.has(sat.noradId)) continue;
      if (q && !sat.name.toLowerCase().includes(q) && !String(sat.noradId).includes(q)) continue;
      matches.push(sat);
      if (matches.length >= limit) break;
    }
    return matches;
  }

  hiddenSelectedSats = $state(new Set<number>());
  hiddenSelectedSatsVersion = $state(0);

  toggleSatVisibility(noradId: number) {
    const next = new Set(this.hiddenSelectedSats);
    if (next.has(noradId)) next.delete(noradId);
    else next.add(noradId);
    this.setHiddenSelectedSats(next);
  }

  setHiddenSelectedSats(next: Set<number>) {
    this.hiddenSelectedSats = next;
    this.hiddenSelectedSatsVersion++;
    if (this.lockedSatNoradId !== null && next.has(this.lockedSatNoradId)) this.onReleaseSatLock?.();
  }

  // Pass predictor
  selectedSatCount = $state(0);
  private _passesWindowOpen = $state(false);
  passesWindowFocus = $state(0);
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
    return (!this.isMobile && this._passesWindowOpen) || this.activeMobileSheet === 'passes' ||
      this.activeMobileSheet === 'pass-filters';
  }

  get polarPlotVisible() {
    return this.isMobile ? this.activeMobileSheet === 'polar-plot' : this.polarPlotOpen;
  }

  get dopplerVisible() {
    return this.isMobile ? this.activeMobileSheet === 'doppler' : this.dopplerWindowOpen;
  }

  get nearbyForecastVisible() {
    return this.passesTab === 'nearby' && (this.passesVisible || this.polarPlotVisible || this.dopplerVisible);
  }

  /** The shortcut inside Satellites is specifically for the current selection. */
  toggleSelectionPasses() {
    const close = this.passesWindowOpen && this.passesTab === 'selected';
    this.setPassesTab('selected');
    if (this.isMobile) {
      this.openMobileSheet('passes');
      return; // Selection changes already refresh the forecast.
    }
    this.passesWindowOpen = !close;
    if (this.passesWindowOpen) {
      this.requestWindowFocus('passes');
      this.passesWindowFocus++;
      this.onRequestPasses?.();
    }
  }

  polarPlotOpen = $state(false);
  polarPlotFocus = $state(0);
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
   * Starship's frame: the launch pad (the stack waiting, then its launch), the
   * flight that carries LOOKOUT-1 up from the Command window, or the whole of
   * Starship Evolution. The pad is brought in, and let go, by the world store.
   */
  starship = $state<'pad' | 'launch' | 'free' | null>(null);
  /** Inside one of NASA's pictures (VoyageView.svelte): its id. */
  voyage = $state<string | null>(opened?.id ?? null);
  /** In them, what people have found (src/voyage/found.ts), and not what NASA pointed out. */
  voyageFound = $state(opened?.people ?? false);
  /** One of the scenes that are not the tracker's own has the screen (set by the world store). */
  over = $state(false);
  /** Something else has the whole screen: the globe rests. */
  get covered() { return this.over || this.starship === 'launch' || this.starship === 'free'; }
  /** The launch has started from the pad: get the mission ready behind it (set by the app). */
  onLaunch: (() => void) | null = null;
  /** And it has reached orbit, watched to the end or skipped (set by the app). */
  onOrbit: ((watched: boolean) => void) | null = null;
  /** How far that has got, for an app that comes up in the middle of it. */
  flight: 'up' | 'orbit' | 'watched' | null = null;
  /** Let the tracker start loading: it holds back while the front door brings its 3D in. */
  releaseTracker: () => void = () => {};
  trackerReleased: Promise<void> = new Promise((done) => { this.releaseTracker = done; });
  /** Only what is needed to draw with: Starship is about to need it, and the globe not yet. */
  wakeRenderer: () => void = () => {};
  rendererWanted: Promise<void> = new Promise((done) => { this.wakeRenderer = done; });
  /** Where the story starts when it opens, in screens of scroll. */
  romanStoryStart = $state(0);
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

  /** The camera needs the trajectory even when the model is available. */
  romanPath = $state<'loading' | 'ready' | 'failed'>('loading');
  /** Whether the observatory's 3D model has loaded (set by the deep-space layer). */
  romanModel = $state<'idle' | 'loading' | 'ready' | 'failed'>('idle');
  /** Retry only the missing parts of the view. */
  onRetryRoman: (() => void) | null = null;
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
  // Worker batches replace the whole list. Keep the thousands of sky
  // points traversed by the horizon heatmap out of Svelte's deep proxies.
  passes = $state.raw<SatellitePass[]>([]);
  passesComputing = $state(false);
  passesFailed = $state(false);
  passesProgress = $state(0);
  livePass = $state.raw<{ az: number; el: number; rangeKm: number; mag: number | null; eclipsed: boolean } | null>(null);
  polarTrack = $state.raw<{ source: SatellitePass; skyPath: SatellitePass['skyPath'] } | null>(null);

  // Time window tab
  timeTab = $state<'datetime' | 'epoch'>('datetime');

  // Nearby passes tab
  passesTab = $state<'selected' | 'nearby'>('selected');
  nearbyPasses = $state.raw<SatellitePass[]>([]);
  nearbyComputing = $state(false);
  nearbyProgress = $state(0);
  nearbyPhase = $state<'idle' | 'computing' | 'done' | 'failed'>('idle');
  // Computation timing (ms)
  passesComputeTime = $state(0);
  nearbyComputeTime = $state(0);
  nearbyFilteredCount = $state(0);
  nearbyTotalCount = $state(0);
  passListEpoch = $state(0);

  // Pass filters (persisted to localStorage)
  passMinEl = $state(0);         // degrees, sent to worker on change
  passMaxEl = $state(90);        // upper limit of the viewing window, degrees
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

  // The Nearby worker numbers the catalogue. Once a satellite is selected,
  // its dot and both charts should match its color on the globe.
  private selectionColors = $derived.by(() => {
    const colors = new Map<number, number>();
    for (const sat of this.selectedSatellites) colors.set(sat.noradId, colors.size);
    return colors;
  });

  passColorIndex(pass: SatellitePass) {
    return this.selectionColors.get(pass.satNoradId) ?? pass.satColorIndex;
  }

  // A worker can insert earlier passes or refine the rise time on a new
  // scan. Keep the satellite and its time window instead of a row number.
  // Unix seconds also match a December forecast to a January recalculation.
  private passChoice = $state.raw<{ noradId: number; rise: number; set: number } | null>(null);
  private passIndex = $derived.by(() => {
    const choice = this.passChoice;
    if (!choice || this.passHiddenSats.has(choice.noradId)) return -1;
    return this.activePassList.findIndex(pass => pass.satNoradId === choice.noradId &&
      epochToUnix(pass.aosEpoch) < choice.set && epochToUnix(pass.losEpoch) > choice.rise);
  });

  get selectedPassIdx() { return this.passIndex; }
  set selectedPassIdx(index: number) {
    const pass = this.activePassList[index];
    this.passChoice = pass ? {
      noradId: pass.satNoradId,
      rise: epochToUnix(pass.aosEpoch),
      set: epochToUnix(pass.losEpoch),
    } : null;
    this.clearPolarTrack();
  }

  clearPolarTrack() {
    this.polarTrack = null;
    this.livePass = null;
  }

  forgetRemovedPass(catalogue: ReadonlyMap<number, unknown>) {
    if (this.passChoice && !catalogue.has(this.passChoice.noradId)) this.selectedPassIdx = -1;
  }

  get selectedPass(): SatellitePass | null {
    return this.activePassList[this.passIndex] ?? null;
  }

  // A partial result can temporarily omit the chosen orbit. Opening Doppler
  // in that gap must not replace the choice with the first satellite to reply.
  get passChoicePending(): boolean {
    return this.passChoice !== null && !this.passHiddenSats.has(this.passChoice.noradId) &&
      this.passIndex < 0 && (this.passesTab === 'selected' ? this.passesComputing : this.nearbyComputing);
  }

  // A real deselection ends the choice. A viewing or frequency filter does not.
  forgetDeselectedPass(selected: readonly { noradId: number }[]) {
    const choice = this.passChoice;
    if (this.passesTab === 'selected' && choice && !selected.some(s => s.noradId === choice.noradId)) {
      this.selectedPassIdx = -1;
    }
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
  trackerDrawn = $state(false);
  // Keep a separate reading position for each visit, even when two sheets
  // lead to one another. Switching tabs starts a new navigation stack.
  mobileSheetPosition = { expanded: false, scrollTop: 0 };
  private _mobileSheetStack: { id: string; position: { expanded: boolean; scrollTop: number } }[] = [];
  /** When true, sheet transitions should be instant (sheet-to-sheet swap) */
  skipSheetTransition = $state(false);

  // Only the visible panel owns the camera offset during a sheet swap.
  private mobileSheetSize = $state.raw({ id: '', height: 0, side: 0 });
  measureMobileSheet(id: string, height: number, side = 0) {
    if (height > 0 && id !== this.activeMobileSheet) return;
    if (!height && id !== this.mobileSheetSize.id) return;
    this.mobileSheetSize = { id, height: side ? 0 : height, side };
  }

  get mobileSheetHeight() {
    if (!this.isMobile || !this.activeMobileSheet) return 0;
    const { id, height } = this.mobileSheetSize;
    return id === this.activeMobileSheet ? height : 0;
  }

  get mobileSheetWidth() {
    if (!this.isMobile || !this.activeMobileSheet) return 0;
    const { id, side } = this.mobileSheetSize;
    return id === this.activeMobileSheet ? side : 0;
  }

  /** Keep the strip until the sheet mounts and its Close button is reachable.
   * The first tracker frame can be drawn behind a departing picture. */
  get mobileSheetVisible() {
    return this.trackerDrawn && !this.covered && !!(this.mobileSheetHeight || this.mobileSheetWidth);
  }

  get mobileFreeFraction() {
    if (!this.isMobile) return 1;
    const h = Math.max(1, window.innerHeight);
    const free = 1 - (this.mobileSheetHeight || 66) / h;
    // The flight cameras size a shot in units of viewport height. On a
    // short phone the space beside Command can be narrower than it is tall.
    return Math.max(0, this.mobileSheetWidth ? Math.min(free, (window.innerWidth - this.mobileSheetWidth) / h) : free);
  }

  toggleSpacecraftTool(tool: 'anatomy' | 'designer') {
    if (this.isMobile) {
      if (this.activeMobileSheet === tool) this.closeMobileSheet();
      else this.openMobileSheet(tool);
    } else {
      const key = tool === 'anatomy' ? 'anatomyOpen' : 'designerOpen';
      this[key] = !this[key];
      if (tool === 'anatomy') this.anatomyFocus++;
      else this.designerFocus++;
    }
  }

  updateMobileState(keepCommand = false) {
    // Most phones cross 768px on rotation. Keep the mounted sheet (including
    // focus and its Back stack) on short touch screens in either orientation.
    const wasMobile = this.isMobile;
    this.isMobile = window.innerWidth < MOBILE_BREAKPOINT ||
      (window.innerHeight <= 500 && window.matchMedia('(pointer: coarse)').matches);
    // The editors keep the craft and part selection mounted across a change
    // of shell. A flight in progress has first claim on the phone sheet.
    if (!wasMobile && this.isMobile && !keepCommand && !this.activeMobileSheet) {
      if (this.designerOpen) {
        this.designerOpen = false;
        this.openMobileSheet('designer');
      } else if (this.anatomyOpen) {
        this.anatomyOpen = false;
        this.openMobileSheet('anatomy');
      }
    }
    if (!this.isMobile) {
      if (this.activeMobileSheet === 'designer') this.designerOpen = true;
      if (this.activeMobileSheet === 'anatomy') this.anatomyOpen = true;
      this.activeMobileSheet = null;
      this._mobileSheetStack = [];
      this.mobileSheetPosition = { expanded: false, scrollTop: 0 };
    }
  }

  // An explicit request can outlive a dynamic import. The destination
  // takes focus only if the user is still on the invoking control.
  windowOpener: { id: string; element: Element | null } | null = null;
  requestWindowFocus(id: string) {
    this.windowOpener = { id, element: globalThis.document?.activeElement ?? null };
  }

  toggleTrackerWindow(key: keyof typeof trackerWindows) {
    const id = trackerWindows[key];
    if (this.isMobile) {
      if (this.activeMobileSheet === id) this.closeMobileSheet();
      else {
        this.requestWindowFocus(id);
        this.openMobileSheet(id);
      }
    } else {
      if (!this[key]) this.requestWindowFocus(id === 'time' ? 'time-control' : id === 'sources' ? 'data-sources' : id);
      this[key] = !this[key];
    }
  }

  /** Nav tabs use this — clears stack, toggles sheet */
  switchMobileSheet(id: string) {
    if (this.windowOpener?.id !== id || this.activeMobileSheet === id) this.windowOpener = null;
    const isSwap = this.activeMobileSheet !== null && this.activeMobileSheet !== id;
    this.skipSheetTransition = isSwap;
    this._mobileSheetStack = [];
    this.mobileSheetPosition = { expanded: false, scrollTop: 0 };
    this.activeMobileSheet = this.activeMobileSheet === id ? null : id;
  }

  /** Programmatic opens — preserves stack for back navigation */
  openMobileSheet(id: string) {
    if (this.windowOpener?.id !== id) this.windowOpener = null;
    this.skipSheetTransition = this.activeMobileSheet !== null;
    if (this.activeMobileSheet && this.activeMobileSheet !== id) {
      this._mobileSheetStack.push({ id: this.activeMobileSheet, position: this.mobileSheetPosition });
      this.mobileSheetPosition = { expanded: false, scrollTop: 0 };
    }
    this.activeMobileSheet = id;
  }

  /** Whether closing the current sheet will navigate back (vs fully close) */
  get canGoBack() { return this._mobileSheetStack.length > 0; }

  /** Close/swipe-dismiss — pops stack (returns to previous sheet) */
  closeMobileSheet() {
    this.windowOpener = null;
    this.skipSheetTransition = this._mobileSheetStack.length > 0;
    const previous = this._mobileSheetStack.pop();
    this.mobileSheetPosition = previous?.position ?? { expanded: false, scrollTop: 0 };
    this.activeMobileSheet = previous?.id ?? null;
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
  getSatelliteByIndex: ((index: number) => { name: string; noradId: number } | null) | null = null;
  onSelectSatellite: ((noradId: number) => void) | null = null;
  onLockCameraToSat: ((noradId: number) => void) | null = null;
  onReleaseSatLock: (() => void) | null = null;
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
      const saved = preferences.getItem(key);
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
    const savedTab = preferences.getItem('orbital_passes_tab');
    if (savedTab === 'selected' || savedTab === 'nearby') this.passesTab = savedTab;
    const savedTimeTab = preferences.getItem('orbital_time_tab');
    if (savedTimeTab === 'datetime' || savedTimeTab === 'epoch') this.timeTab = savedTimeTab;
  }

  setSingleSelectMode(value: boolean) {
    this.singleSelectMode = value;
    preferences.setItem('orbital_single_select', String(value));
  }

  setTimeTab(tab: 'datetime' | 'epoch') {
    this.timeTab = tab;
    preferences.setItem('orbital_time_tab', tab);
  }

  setPassesTab(tab: 'selected' | 'nearby') {
    if (this.passesTab !== tab) this.selectedPassIdx = -1;
    this.passesTab = tab;
    preferences.setItem('orbital_passes_tab', tab);
  }

  /** Initialize marker group visibility from config defaults + localStorage */
  loadMarkerGroups(groups: { id: string; defaultVisible: boolean }[]) {
    const vis: Record<string, boolean> = {};
    for (const g of groups) {
      const saved = preferences.getItem(`orbital_markers_${g.id}`);
      vis[g.id] = saved === 'true' ? true : saved === 'false' ? false : g.defaultVisible;
    }
    this.markerVisibility = vis;
  }

  setMarkerGroupVisible(groupId: string, visible: boolean) {
    this.markerVisibility = { ...this.markerVisibility, [groupId]: visible };
    preferences.setItem(`orbital_markers_${groupId}`, String(visible));
    this.onMarkerGroupChange?.(groupId, visible);
  }

  loadPassFilters() {
    const num = (key: string, def: number) => savedNumber(key) ?? def;
    this.passMinEl = num('orbital_pass_min_el', 0);
    this.passMaxEl = num('orbital_pass_max_el', 90);
    this.passAzFrom = num('orbital_pass_az_from', 0);
    this.passAzTo = num('orbital_pass_az_to', 360);
    this.passMinDuration = num('orbital_pass_min_dur', 0);
    const vis = preferences.getItem('orbital_pass_visibility');
    if (vis === 'observable' || vis === 'visible') this.passVisibility = vis;
    this.passFreqMinMHz = num('orbital_pass_freq_min_mhz', 0);
    this.passFreqMaxMHz = num('orbital_pass_freq_max_mhz', 0);
    const mask = preferences.getItem('orbital_pass_horizon_mask');
    let points: unknown = [];
    try { if (mask) points = JSON.parse(mask); } catch { /* use default */ }
    Object.assign(this, normalizePassFilters(this, points));
  }

  savePassFilter(key: string, value: string | number) {
    preferences.setItem(`orbital_pass_${key}`, String(value));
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
    preferences.setItem('orbital_pass_horizon_mask', JSON.stringify(mask));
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
      preferences.removeItem(`orbital_pass_${k}`);
    }
    this.onFiltersChanged?.();
  }

  setToggle(key: string, value: boolean) {
    switch (key) {
      case 'hideUnselected': this.hideUnselected = value; preferences.setItem('orbital_spotlight', String(value)); break;
      case 'showOrbits': this.showOrbits = value; preferences.setItem('orbital_orbits', String(value)); break;
      case 'showClouds': this.showClouds = value; preferences.setItem('orbital_clouds', String(value)); break;
      case 'showNightLights': this.showNightLights = value; preferences.setItem('orbital_night', String(value)); break;
      case 'showSkybox': this.showSkybox = value; preferences.setItem('orbital_skybox', String(value)); break;
      case 'showCountries': this.showCountries = value; preferences.setItem('orbital_countries', String(value)); break;
      case 'showGrid': this.showGrid = value; preferences.setItem('orbital_grid', String(value)); break;
      case 'showSkyGrid': this.showSkyGrid = value; preferences.setItem('orbital_skygrid', String(value)); break;
      case 'radarVfx': this.radarVfx = value; preferences.setItem('orbital_radar_vfx', String(value)); break;
      case 'radarShowCelestial': this.radarShowCelestial = value; preferences.setItem('orbital_radar_celestial', String(value)); break;
      case 'rotatorOpen': this.rotatorOpen = value; break; // persisted by DraggableWindow
    }
    this.onToggleChange?.(key, value);
  }
}

export const uiStore = new UIStore();
