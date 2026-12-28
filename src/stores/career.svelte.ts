/**
 * The career: the tracker taught as a game. Each step is something the
 * tracker already does (find a satellite, predict a pass, design one with the
 * AI, fly the Roman story, run a mission); doing it, in the tracker's own
 * windows, completes the step and earns XP. Nothing here draws anything: the
 * Command window lists the steps, and each step's "Show" opens the window
 * that does it.
 *
 * Progress lives in this browser (localStorage), like the tracker's own
 * window layout and settings.
 */
import { worldStore } from './world.svelte';
import { uiStore } from './ui.svelte';
import { timeStore } from './time.svelte';
import { observerStore } from './observer.svelte';
import { beamStore } from './beam.svelte';
import { sourcesStore } from './sources.svelte';
import { gameStore, SCENARIOS, MISSIONS, medalFor } from './game.svelte';
import { programStore } from './program.svelte';
import { DAILY_PAY } from '../game/program';
import { epochToUnix } from '../astro/epoch';
import type { Scenario } from '../game/sim';
import { ViewMode } from '../types';

export interface Step {
  id: string;
  chapter: number;
  title: string;
  hint: string;
  xp: number;
  /** Open whatever does it. */
  show?: () => void;
  /** Whether it is done, read from the tracker's state; steps without one are marked by the code that does them. */
  check?: () => boolean;
  /** The mission it is for: it waits until that is open. */
  mission?: Scenario;
  /** The control to press next for it, on screen now, for the guide's ring (an element, or a spot on the globe); null when there is nothing to point at (yet). */
  point?: () => Element | Spot | null;
  /** What the ring's chip says, when the step's title would not tell the player what to do there. */
  cue?: string;
}

/** A place on screen to ring that is not an element: a satellite on the globe. */
export interface Spot { x: number; y: number; w: number; h: number }

export const CHAPTERS = ['Spotter', 'Tracker', 'Operator', 'Engineer', 'Commander'] as const;

const ISS = 25544;
/** Greenwich, where the observer starts until someone sets it. */
const DEFAULT_OBSERVER = { lat: 51.4769, lon: -0.0005 };

/** Open a tool: its window on wide screens, its sheet on phones. */
function open(flag: 'dataSourcesOpen' | 'passFilterWindowOpen' | 'observerWindowOpen' | 'timeWindowOpen' | 'censusOpen' | 'telemetryOpen' | 'constellationOpen' | 'satDatabaseOpen' | 'dopplerWindowOpen' | 'rotatorOpen' | 'linkBudgetOpen' | 'phasedArrayOpen' | 'waveformOpen' | 'designerOpen' | 'anatomyOpen' | 'selectionWindowOpen', sheet?: string) {
  if (uiStore.isMobile && sheet) { uiStore.openMobileSheet(sheet); return; }
  (uiStore as unknown as Record<string, boolean>)[flag] = true;
}
function openPasses() {
  if (uiStore.isMobile) uiStore.openMobileSheet('passes');
  else uiStore.passesWindowOpen = true;
  uiStore.onRequestPasses?.();
}
const selected = (id: number) => uiStore.selectedSatData.some((s) => s.noradId === id);

// What the guide points at: the dashboard's own controls, found on screen.
const q = (sel: string) => document.querySelector(sel);
const byText = (sel: string, text: string) => [...document.querySelectorAll(sel)].find((b) => b.textContent?.trim() === text) ?? null;
/** A tab in the phone's bottom bar, by its label. */
const tab = (label: string) => byText('.mobile-nav .nav-tab', label);
/** An item in the phone's More sheet, by its label: the More tab until that sheet is open, nothing once its own sheet is. */
const more = (label: string) => { const a = uiStore.activeMobileSheet; return a === 'more' ? byText('.more-item', label) : a == null || a === 'command' ? tab('More') : null; };
/** A bottom-bar tab, until its own sheet is open. */
const tabFor = (label: string, sheet: string) => (uiStore.activeMobileSheet === sheet ? null : tab(label));
/** A tool is open: its window on a wide screen, its sheet on a phone. */
const shown = (win: boolean, sheet: string) => win || uiStore.activeMobileSheet === sheet;
/** Where each dock button's tool lives on a phone, which has a bottom bar and a More sheet instead. */
const PHONE: Record<string, () => Element | null> = {
  'Search satellites': () => (uiStore.activeMobileSheet === 'selection' ? q('input[placeholder^="Add satellite"]') : tab('Sats')),
  'Selection': () => tabFor('Sats', 'selection'),
  'Passes': () => tabFor('Passes', 'passes'),
  'Time': () => tabFor('Time', 'time'),
  '2D / 3D': () => q('.mode-toggle'),
  'Sky view': () => more('Sky View'),
  'Observer': () => more('Observer'),
  'Orbital census': () => more('Orbital census'),
  'Live telemetry': () => more('Live telemetry'),
  'SatNOGS database': () => more('SatNOGS Database'),
  'Designer': () => more('Designer'),
  'Rotator': () => more('Rotator'),
  'Data sources': () => more('Data sources'),
  'Solar System': () => more('Solar System'),
};
/** A dock button, by the start of its name; on a phone, the same tool in the bottom bar or More. */
const dock = (name: string) => (uiStore.isMobile ? PHONE[name]?.() ?? null : document.querySelector(`.dock button[aria-label^="${name}"]`) ?? document.querySelector('.dock .more[aria-expanded="false"]'));
/** A place, on the strip down the side. */
const strip = (id: string) => q(`#strip a[data-go="${id}"]`);
/** A button in one of the tracker's windows, by its text. */
function button(windowTitle: string, text: string): Element | null {
  for (const w of document.querySelectorAll('.draggable-window')) {
    if (!w.querySelector('.window-title')?.textContent?.trim().startsWith(windowTitle)) continue;
    for (const b of w.querySelectorAll('button')) if (b.textContent?.trim() === text) return b;
  }
  return null;
}
/** Steps about a selected satellite start at Search when nothing is selected. */
const searchFirst = () => (uiStore.selectedSatData.length ? null : dock('Search satellites'));
/** The first selected satellite, on the globe, for the steps done by touching it there. */
function selectedOnGlobe(): Spot | null {
  const s = uiStore.selectedSatData[0];
  const p = s ? uiStore.satScreenPos?.(s.noradId) : null;
  return p ? { x: p.x - 14, y: p.y - 14, w: 28, h: 28 } : null;
}
const launchButton = (id?: string) => gameStore.phase === 'build' && (!id || gameStore.scenario.id === id) ? button('Command', 'Launch') : null;
/** A mission's step: win it. */
function mission(id: string, chapter: number, xp: number, hint: string): Step {
  const sc = MISSIONS.find((x) => x.id === id)!;
  return { id, chapter, xp, hint, mission: sc, title: `Win ${sc.name}`, show: () => gameStore.open(id), check: () => gameStore.wins[id] != null, point: () => launchButton(id) };
}

/** The Moon base keeps its own things: they say whether Starship has stood there (moon/src/land). */
const landedOnMoon = () => { try { return (JSON.parse(localStorage.getItem('mbe:land') || '{}').landed ?? 0) > 0; } catch { return false; } };

export const STEPS: Step[] = [
  // Spotter: see one satellite properly.
  { id: 'find-iss', chapter: 0, xp: 50, title: 'Find the ISS', hint: 'Search for ISS and select it.',
    show: () => { uiStore.commandPaletteSatMode = true; uiStore.commandPaletteOpen = true; },
    check: () => selected(ISS),
    point: () => (uiStore.commandPaletteOpen ? null : dock('Search satellites')) },
  { id: 'follow', chapter: 0, xp: 50, title: 'Ride along', hint: 'Double-click a satellite to follow it.',
    show: () => { const s = uiStore.selectedSatData[0]; if (s) uiStore.onLockCameraToSat?.(s.noradId); else { uiStore.commandPaletteSatMode = true; uiStore.commandPaletteOpen = true; } },
    check: () => uiStore.selectedSatData.some((s) => s.name === uiStore.lockTarget),
    point: () => searchFirst() ?? selectedOnGlobe(), cue: 'Double-click it to ride along' },
  { id: 'observer', chapter: 0, xp: 50, title: 'Set your location', hint: 'Tell Observer where you are on Earth.',
    show: () => open('observerWindowOpen', 'observer'),
    check: () => Math.abs(observerStore.location.lat - DEFAULT_OBSERVER.lat) > 0.01 || Math.abs(observerStore.location.lon - DEFAULT_OBSERVER.lon) > 0.01,
    point: () => (shown(uiStore.observerWindowOpen, 'observer') ? null : dock('Observer')) },
  { id: 'passes', chapter: 0, xp: 75, title: 'When does it fly over?', hint: 'Predict passes over you for what you have selected.',
    show: openPasses,
    check: () => uiStore.passesVisible && uiStore.passes.length > 0,
    point: () => searchFirst() ?? (shown(uiStore.passesWindowOpen, 'passes') ? null : dock('Passes')) },
  { id: 'sky', chapter: 0, xp: 50, title: 'Look up', hint: 'Sky view shows the sky from where you stand.',
    show: () => uiStore.onToggleSkyView?.(),
    check: () => uiStore.viewMode === ViewMode.VIEW_SKY,
    point: () => (observerStore.isSet ? dock('Sky view') : dock('Observer')) },

  // Tracker: everything else up there, and the clock.
  { id: 'time', chapter: 1, xp: 50, title: 'Speed up time', hint: 'Run the clock at 60x or faster in Time Control.',
    show: () => open('timeWindowOpen', 'time'),
    check: () => !timeStore.paused && timeStore.multiplier >= 60,
    point: () => (shown(uiStore.timeWindowOpen, 'time') ? q('button.tb[title^="Faster"]') : dock('Time')) },
  { id: 'map', chapter: 1, xp: 50, title: 'Flatten the Earth', hint: 'Switch to the 2D map.',
    show: () => uiStore.onToggleViewMode?.(),
    check: () => uiStore.viewMode === ViewMode.VIEW_2D,
    point: () => dock('2D / 3D') },
  { id: 'census', chapter: 1, xp: 75, title: 'Everything in orbit', hint: 'Open the orbital census: every catalogued object, rockets and debris too.',
    show: () => open('censusOpen', 'census'),
    check: () => uiStore.censusActive && uiStore.censusState === 'ready',
    point: () => dock('Orbital census') },
  { id: 'telemetry', chapter: 1, xp: 75, title: 'Hear a satellite', hint: 'Open live telemetry and catch a frame from a ground station.',
    show: () => open('telemetryOpen', 'telemetry'),
    check: () => uiStore.telemetryActive && uiStore.telemetryFocus != null,
    point: () => (shown(uiStore.telemetryOpen, 'telemetry') ? null : dock('Live telemetry')) },
  { id: 'live-pass', chapter: 1, xp: 100, title: 'Catch a live pass', hint: 'With the clock on Now, be watching while one of your selected satellites is above you. The real sky sets the time.',
    show: () => { timeStore.jumpToNow(); openPasses(); },
    check: () => timeStore.isRealtime && uiStore.passesVisible && uiStore.passes.some((p) => timeStore.epoch >= p.aosEpoch && timeStore.epoch <= p.losEpoch) && Math.abs(epochToUnix(timeStore.epoch) - Date.now() / 1000) < 60,
    point: () => searchFirst() ?? (!shown(uiStore.passesWindowOpen, 'passes') ? dock('Passes') : timeStore.isRealtime ? null : q('.now-btn')) },
  { id: 'sources', chapter: 1, xp: 50, title: 'Load more of the sky', hint: 'Turn on another data source in Data sources: Starlink, weather, stations, debris.',
    show: () => open('dataSourcesOpen', 'sources'),
    check: () => sourcesStore.enabledSources.length >= 2,
    point: () => (uiStore.dataSourcesOpen || uiStore.activeMobileSheet === 'sources' ? null : dock('Data sources')) },
  { id: 'constellation', chapter: 1, xp: 50, title: 'Count the shells', hint: "Open Constellation: Starlink's licensed shells against what is up.",
    show: () => open('constellationOpen'),
    check: () => uiStore.constellationOpen,
    point: () => dock('Constellation') },

  // Operator: the ground station's tools.
  { id: 'satnogs', chapter: 2, xp: 50, title: 'Read its radios', hint: "Open a satellite's SatNOGS entry.",
    show: () => open('satDatabaseOpen', 'sat-database'),
    check: () => uiStore.satDatabaseOpen && uiStore.satDatabaseNoradId != null,
    point: () => (shown(uiStore.satDatabaseOpen, 'sat-database') ? null : dock('SatNOGS database')) },
  { id: 'doppler', chapter: 2, xp: 75, title: 'Tune for Doppler', hint: 'Open Doppler from a pass and watch the frequency slide.',
    show: openPasses,
    check: () => uiStore.dopplerWindowOpen,
    point: () => searchFirst() ?? (shown(uiStore.passesWindowOpen, 'passes') ? q('button.action-icon[title="Doppler analysis"]') : dock('Passes')) },
  { id: 'beam', chapter: 2, xp: 50, title: 'Lock the beam', hint: 'In Selection, open a satellite and press Track: the antenna beam follows it.',
    show: () => { if (!uiStore.selectedSatData.length) { uiStore.commandPaletteSatMode = true; uiStore.commandPaletteOpen = true; } else open('selectionWindowOpen', 'selection'); },
    check: () => beamStore.locked && beamStore.lockedNoradId != null,
    point: () => searchFirst() ?? (shown(uiStore.selectionWindowOpen, 'selection') ? button('Selection', 'Track') : dock('Selection')) },
  { id: 'filters', chapter: 2, xp: 50, title: 'Only the good passes', hint: 'Filter the pass list: high passes only, or ones you can see by eye.',
    show: () => { if (uiStore.isMobile) uiStore.openMobileSheet('pass-filters'); else { openPasses(); uiStore.passFilterWindowOpen = true; } },
    check: () => uiStore.passMinEl > 0 || uiStore.passVisibility !== 'all' || uiStore.passMinDuration > 0,
    point: () => searchFirst() ?? (!shown(uiStore.passesWindowOpen, 'passes') ? dock('Passes') : shown(uiStore.passFilterWindowOpen, 'pass-filters') ? null : q('.filter-window-btn')) },
  { id: 'rotator', chapter: 2, xp: 50, title: 'Point the antenna', hint: 'Open the Rotator.',
    show: () => open('rotatorOpen', 'rotator'),
    check: () => uiStore.rotatorOpen,
    point: () => dock('Rotator') },
  { id: 'link', chapter: 2, xp: 50, title: 'Close the link', hint: 'Open the link budget.',
    show: () => open('linkBudgetOpen'),
    check: () => uiStore.linkBudgetOpen },
  { id: 'array', chapter: 2, xp: 50, title: 'Steer a beam', hint: 'Open the phased array.',
    show: () => open('phasedArrayOpen'),
    check: () => uiStore.phasedArrayOpen,
    point: () => dock('Phased array') },
  { id: 'waveform', chapter: 2, xp: 50, title: 'See the signal', hint: 'Open the waveform.',
    show: () => open('waveformOpen'),
    check: () => uiStore.waveformOpen,
    point: () => dock('Waveform') },

  // Engineer: build things, and fly far.
  { id: 'designer', chapter: 3, xp: 150, title: 'Design a satellite', hint: 'Describe a mission in the Designer; the AI picks the parts and the physics checks them.',
    show: () => open('designerOpen', 'designer'),
    point: () => (shown(uiStore.designerOpen, 'designer') ? null : dock('Designer')) },
  { id: 'anatomy', chapter: 3, xp: 75, title: 'Take one apart', hint: "Open a spacecraft's anatomy.",
    show: () => open('anatomyOpen'),
    check: () => uiStore.anatomyOpen },
  { id: 'roman', chapter: 3, xp: 150, title: 'Fly to L2', hint: 'Follow the Roman Space Telescope out to L2, to the end of its story.',
    show: () => worldStore.go({ stop: 'roman', at: 'story' }),
    point: () => strip('roman') },
  { id: 'starship', chapter: 3, xp: 100, title: 'Ride Starship to orbit', hint: 'Launch a mission and watch Starship carry LOOKOUT-1 up, from the pad to deploy.',
    show: () => gameStore.open(),
    point: () => launchButton() },
  { id: 'catch', chapter: 3, xp: 150, title: 'Catch a booster', hint: 'Bring Super Heavy back to the tower that launched it.',
    show: () => worldStore.go({ stop: 'pad', at: 'catch' }) },
  { id: 'catch-ship', chapter: 3, xp: 200, title: 'Catch Starship', hint: 'She falls on her belly. Hold to burn, low down, and she stands up into the arms.',
    show: () => worldStore.go({ stop: 'pad', at: 'catch' }) },
  { id: 'moon', chapter: 3, xp: 100, title: 'Visit the Moon base', hint: 'NASA’s plan for the lunar south pole, year by year. Take a rover out while you are there.',
    show: () => worldStore.go({ stop: 'moon' }),
    check: () => { try { return localStorage.getItem('mbe:introPlayed') != null || Object.keys(localStorage).some((k) => k.startsWith('mbe:')); } catch { return false; } } },
  { id: 'moon-land', chapter: 3, xp: 200, title: 'Land on the Moon', hint: 'Bring Starship down to her pad at the Moon base. No air: nothing slows her but her engines.',
    show: () => worldStore.go({ stop: 'moon', at: 'land' }), check: landedOnMoon },
  { id: 'voyage', chapter: 3, xp: 150, title: 'Fly into deep space', hint: 'Take Starship inside one of NASA’s pictures.',
    show: () => worldStore.go({ stop: 'deep' }),
    point: () => strip('deep') },
  { id: 'voyage-place', chapter: 3, xp: 200, title: 'See all there is in one', hint: 'Find everything marked in one picture.',
    show: () => worldStore.go({ stop: 'deep' }) },
  { id: 'voyage-lap', chapter: 3, xp: 200, title: 'Fly a lap', hint: 'Through every ring of light in one picture, against the clock.',
    show: () => worldStore.go({ stop: 'deep' }) },
  { id: 'solar', chapter: 3, xp: 75, title: 'Leave Earth', hint: 'Open the solar system.',
    show: () => uiStore.onPlanetButtonClick?.(),
    check: () => uiStore.orreryMode,
    point: () => dock('Solar System') },

  // Commander: run a satellite.
  { id: 'launch', chapter: 4, xp: 100, title: 'Launch LOOKOUT-1', hint: 'Choose an orbit and two ground stations, then launch.',
    show: () => gameStore.open(),
    check: () => gameStore.phase === 'ops' || gameStore.phase === 'over',
    point: () => launchButton() },
  mission('first-watch', 4, 400, 'Bring 4 targets home with a hostile inspector on your tail.'),
  mission('refuel', 4, 250, 'Catch the depot ahead of you: lower is faster.'),
  mission('short-notice', 4, 300, 'Sixteen hours, and it hunts from your first contact.'),
  mission('assembly', 4, 350, 'Collect a module and carry it to the core.'),
  mission('lone-station', 4, 400, 'One ground station, and a little more memory.'),
  mission('intercept', 4, 450, 'Catch a satellite that runs when its ships see you closing.'),
  mission('blackout', 4, 450, 'Time your orders around two jamming ships.'),
  mission('hunted', 4, 500, 'Four control ships, and a camera that stands fewer dazzles.'),
  { id: 'upgrade', chapter: 4, xp: 100, title: 'Improve your satellite', hint: 'Missions pay. Spend the money on an upgrade, under Satellite when you plan a mission.',
    show: () => gameStore.open(),
    check: () => programStore.bought > 0 },
  { id: 'gold', chapter: 4, xp: 200, title: 'Win gold', hint: 'Win any mission fast enough for gold. Each mission says what gold takes.',
    show: () => gameStore.open(),
    check: () => MISSIONS.some((x) => gameStore.wins[x.id] != null && medalFor(x, gameStore.wins[x.id]) === 'gold'),
    point: () => launchButton() },
  { id: 'catch-5', chapter: 4, xp: 250, title: 'Catch five in one run', hint: 'Three to lose, and every flight is harder than the last.',
    show: () => worldStore.go({ stop: 'pad', at: 'catch' }) },
  { id: 'voyage-gold', chapter: 4, xp: 250, title: 'Win gold in deep space', hint: 'Fly a lap fast enough for gold. The Fly button says what gold takes.',
    show: () => worldStore.go({ stop: 'deep' }) },
  { id: 'voyage-all', chapter: 4, xp: 300, title: 'Fly into every picture', hint: 'All of deep space, one place after another.',
    show: () => worldStore.go({ stop: 'deep' }) },
  // The end of the program.
  { ...mission('roman-l2', 4, 800, 'The flagship the program was built for: from the rocket to L2, and its first picture.'), title: 'Bring Roman to first light',
    point: () => (gameStore.phase === 'build' && gameStore.isFlagship ? button('Command', 'Take over') : null) },
];

/** XP at which each level starts: level 1 at 0; past the table, every 750 more. */
const LEVELS = [0, 100, 250, 450, 700, 1000, 1350, 1800, 2350, 3000, 3700, 4350];
const levelStart = (l: number) => l <= LEVELS.length ? LEVELS[l - 1] : LEVELS[LEVELS.length - 1] + (l - LEVELS.length) * 750;
export const MAX_XP = STEPS.reduce((a, s) => a + s.xp, 0);
/** The missions dailies rotate through, in a fixed order so adding a mission does not reshuffle them. */
const DAILY_POOL = ['first-watch', 'refuel', 'short-notice', 'assembly', 'lone-station', 'intercept', 'hunted'];
/** XP for the first daily win of each day. */
export const DAILY_XP = 100;

/**
 * Today's challenge, the same for everyone: a mission and a launch moment
 * picked from the UTC date, so the same sky is flown by all who play it today.
 */
export function dailyFor(date = new Date()): { key: string; id: string; t: number } {
  const key = date.toISOString().slice(0, 10);
  const day = Math.floor(Date.parse(key) / 86400000);
  const id = DAILY_POOL[(day * 5 + 3) % DAILY_POOL.length];
  const hour = (day * 7 + 4) % 24;
  return { key, id, t: Date.parse(key) / 1000 + hour * 3600 };
}

const KEY = 'orbital_career';

class CareerStore {
  done = $state<string[]>([]);
  /** The last step completed, for a moment, so the window can say so. */
  recent = $state<{ id: string; xp: number; at: number; level: number | null; unlocked: string[] } | null>(null);
  /** A step was done while the window was shut: the dock's Command button says so until it opens. */
  unseen = $state(false);
  /** The step the guide is walking through: its next control on screen gets a ring. */
  guiding = $state<string | null>(null);
  /** XP beyond the steps: daily wins. */
  bonus = $state(0);
  /** Daily challenges won: the fastest time for each UTC date. */
  dailies = $state<Record<string, number>>({});
  private timer = 0;

  get xp() { return this.bonus + STEPS.reduce((a, s) => a + (this.done.includes(s.id) ? s.xp : 0), 0); }
  get level() { let l = 1; while (this.xp >= levelStart(l + 1)) l++; return l; }
  /** XP into this level, and how much the level takes. */
  get progress() {
    const from = levelStart(this.level), to = levelStart(this.level + 1);
    return { into: this.xp - from, span: Math.max(1, to - from), toNext: Math.max(0, to - this.xp) };
  }
  /** The first chapter with steps left: the one being taught. */
  get chapter() {
    for (let c = 0; c < CHAPTERS.length; c++) if (STEPS.some((s) => s.chapter === c && !this.done.includes(s.id))) return c;
    return CHAPTERS.length;
  }

  load() {
    try {
      const v = JSON.parse(localStorage.getItem(KEY) || '{}');
      if (Array.isArray(v.done)) this.done = v.done.filter((id: unknown) => STEPS.some((s) => s.id === id));
      if (typeof v.bonus === 'number') this.bonus = v.bonus;
      if (v.dailies && typeof v.dailies === 'object') this.dailies = v.dailies;
    } catch { /* fresh start */ }
    this.newlyOpen();
  }

  private save() {
    try { localStorage.setItem(KEY, JSON.stringify({ done: this.done, bonus: this.bonus, dailies: this.dailies })); } catch { /* private window */ }
  }

  /** The daily being flown, so a win after midnight UTC still counts for the day it was. */
  private flying: { key: string; id: string; t: number } | null = null;

  /** Fly today's challenge. */
  flyDaily() {
    if (gameStore.inFlight) return;
    const d = dailyFor();
    this.flying = d;
    gameStore.openChallenge({ id: d.id, t: d.t });
  }

  /** A win that was today's challenge: keep the time, and the first one of the day earns XP. */
  private checkDaily() {
    const w = gameStore.lastWin;
    // Only a run on the standard bus counts: everyone's time is on the same satellite.
    if (!w?.fair) return;
    // Today's, or the one being flown since before midnight (also when opened from a shared link).
    const d = [dailyFor(), this.flying].find((x) => x && x.id === w.id && x.t === w.t0);
    if (!d) return;
    const prev = this.dailies[d.key];
    if (prev != null && prev <= w.took) return;
    const before = this.level;
    if (prev == null) { this.bonus += DAILY_XP; gameStore.bonus('Daily challenge', DAILY_PAY); }
    this.dailies = { ...this.dailies, [d.key]: w.took };
    if (prev == null) {
      const level = this.level > before ? this.level : null;
      const unlocked = this.newlyOpen();
      this.recent = { id: 'daily', xp: DAILY_XP, at: Date.now(), level, unlocked };
    }
    this.save();
  }

  /** Watch the tracker for steps being done. Once a second: it only reads this page's own state. */
  start() {
    this.load();
    clearInterval(this.timer);
    this.timer = window.setInterval(() => {
      for (const s of STEPS) if (s.check && !this.done.includes(s.id)) { try { if (s.check()) this.mark(s.id); } catch { /* not ready yet */ } }
      this.checkDaily();
    }, 1000);
  }

  /** Whether a step can be done now: not done, and not waiting on a level. */
  open(s: Step) { return !this.done.includes(s.id) && !this.locked(s); }
  /** What a step still waits on, in a few words, or null. */
  locked(s: Step) { return s.mission ? gameStore.locked(s.mission, this.level) : null; }

  /** Missions open so far, to tell which have just opened. */
  private opened = new Set<string>();
  private newlyOpen(): string[] {
    const now = MISSIONS.filter((x) => !gameStore.locked(x, this.level)), fresh = now.filter((x) => !this.opened.has(x.id));
    this.opened = new Set(now.map((x) => x.id));
    return fresh.map((x) => x.name);
  }

  /**
   * Walk the player through a step: a ring on the control to press, on the
   * dashboard itself. Asked for, a step with nothing on screen to point at yet
   * is opened for them, and the ring picks up inside what opened; the tour
   * moving on by itself only points.
   */
  guide(id: string, asked = true) {
    const step = STEPS.find((s) => s.id === id);
    if (!step || !this.open(step)) return;
    this.guiding = id;
    let el: Element | Spot | null = null;
    try { el = step.point?.() ?? null; } catch { /* not on screen */ }
    // An element laid out at no size (a hidden dock, a collapsed window) is not on screen either.
    if (el instanceof Element && el.getBoundingClientRect().width < 2) el = null;
    if (!el && asked) step.show?.();
  }

  stopGuide() { this.guiding = null; }

  /** After a guided step: the next one to do in the same chapter, then the chapters after. */
  private nextAfter(step: Step): Step | null {
    const i = STEPS.indexOf(step);
    return STEPS.slice(i + 1).find((s) => this.open(s) && s.point && s.chapter < 4)
      ?? null;
  }

  mark(id: string) {
    const step = STEPS.find((s) => s.id === id);
    if (!step || this.done.includes(id)) return;
    const before = this.level;
    this.done = [...this.done, id];
    // A new level, and the missions it opens.
    const level = this.level > before ? this.level : null;
    const unlocked = this.newlyOpen();
    this.recent = { id, xp: step.xp, at: Date.now(), level, unlocked };
    // A guided step done: on to the next, so the tour keeps going until the player stops it.
    if (this.guiding === id) {
      const next = this.nextAfter(step);
      this.guiding = null;
      if (next) setTimeout(() => { if (this.guiding == null) this.guide(next.id, false); }, 1600);
    }
    if (uiStore.isMobile ? uiStore.activeMobileSheet !== 'command' : !gameStore.windowOpen) this.unseen = true;
    this.save();
  }

  reset() {
    this.guiding = null;
    this.done = [];
    this.bonus = 0;
    this.dailies = {};
    this.recent = null;
    this.newlyOpen();
    try { localStorage.removeItem(KEY); } catch { /* private window */ }
  }
}

export const careerStore = new CareerStore();
