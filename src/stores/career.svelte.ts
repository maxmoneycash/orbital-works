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
import { untrack } from 'svelte';
import { whileVisible } from '../world/visible-time';
import { worldStore } from './world.svelte';
import { uiStore } from './ui.svelte';
import { timeStore } from './time.svelte';
import { observerStore } from './observer.svelte';
import { beamStore } from './beam.svelte';
import { sourcesStore } from './sources.svelte';
import { gameStore, SCENARIOS, MISSIONS, medalFor } from './game.svelte';
import { programStore } from './program.svelte';
import { DAILY_PAY } from '../game/program';
import { preferences } from '../data/preferences';
import { dailyTimes, parseProgress, readProgress, writeProgress } from '../data/command-progress';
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
/** A different sheet may still be open when the guide moves to the next step. */
const more = (label: string) => uiStore.activeMobileSheet === 'more' ? byText('.more-item', label) : tab('More');
/** A bottom-bar tab, until its own sheet is open. */
const tabFor = (label: string, sheet: string) => (uiStore.activeMobileSheet === sheet ? null : tab(label));
/** A tool is open: its window on a wide screen, its sheet on a phone. */
const shown = (win: boolean, sheet: string) => uiStore.isMobile ? uiStore.activeMobileSheet === sheet : win;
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
  'Anatomy': () => more('Anatomy'),
  'Rotator': () => more('Rotator'),
  'Data sources': () => more('Data sources'),
  'Solar System': () => more('Solar System'),
};
/** A dock button, by the start of its name; on a phone, the same tool in the bottom bar or More. */
const dock = (name: string) => (uiStore.isMobile ? PHONE[name]?.() ?? null : document.querySelector(`.dock button[aria-label^="${name}"]`) ?? document.querySelector('.dock .more[aria-expanded="false"]'));
/** A place, on the strip down the side. */
const strip = (id: string) => q(`#strip a[data-go="${id}"]`);
/** A button in the active sheet or one of the tracker's windows. */
function button(windowTitle: 'Command' | 'Selection', text: string): Element | null {
  if (uiStore.isMobile) {
    if (uiStore.activeMobileSheet !== windowTitle.toLowerCase()) return null;
    const title = windowTitle === 'Selection' ? 'Satellites' : windowTitle;
    return byText(`.sheet[aria-label="${title}"] button:not(:disabled)`, text);
  }
  if (windowTitle === 'Command' && !gameStore.windowOpen) return null;
  for (const w of document.querySelectorAll('.draggable-window')) {
    if (!w.querySelector('.window-title')?.textContent?.trim().startsWith(windowTitle)) continue;
    for (const b of w.querySelectorAll('button:not(:disabled)')) if (b.textContent?.trim() === text) return b;
  }
  return null;
}
/** Steps about a selected satellite start at Search when nothing is selected. */
const searchFirst = () => (uiStore.selectedSatData.length ? null : dock('Search satellites'));
const passAction = (selector: string) => searchFirst() ?? (shown(uiStore.passesWindowOpen, 'passes') ? q(selector) : dock('Passes'));
// Sky and Solar System disable the desktop map switch. The phone's corner
// switch takes you back to the globe directly from either view.
const awayFromEarth = () => uiStore.orreryMode || uiStore.viewMode === ViewMode.VIEW_SKY;
const globe = () => uiStore.isMobile ? q('.mode-toggle') : dock(uiStore.orreryMode ? 'Back to Earth' : 'Sky view');
/** The first selected satellite, on the globe, for the steps done by touching it there. */
function selectedOnGlobe(): Spot | null {
  const s = uiStore.selectedSatData[0];
  const p = s ? uiStore.satScreenPos?.(s.noradId) : null;
  // A projected position may be off screen or behind a window.
  if (!p || document.elementFromPoint(p.x, p.y)?.tagName !== 'CANVAS') return null;
  return { x: p.x - 14, y: p.y - 14, w: 28, h: 28 };
}
function selectionAction(action: 'Follow' | 'Track') {
  if (action === 'Follow') {
    if (awayFromEarth()) return globe();
    if (uiStore.censusActive) return q('button[aria-label="Close Orbital census"], button[aria-label="Back from Orbital census"]');
  }
  if (!uiStore.selectedSatData.length) return dock('Search satellites');
  if (shown(uiStore.selectionWindowOpen, 'selection')) {
    return button('Selection', action) ?? q('.sw .expand-btn[aria-expanded="false"]') ?? q('button[aria-label="Expand Selection"]');
  }
  return (action === 'Follow' ? selectedOnGlobe() : null) ?? dock('Selection');
}
function showSelection() {
  if (uiStore.selectedSatData.length) open('selectionWindowOpen', 'selection');
  else { uiStore.commandPaletteSatMode = true; uiStore.commandPaletteOpen = true; }
}
const launchButton = (id?: string) => gameStore.phase === 'build' && (!id || gameStore.scenario.id === id) ? button('Command', 'Launch') : null;
/** A mission's step: win it. */
function mission(id: string, chapter: number, xp: number, hint: string): Step {
  const sc = MISSIONS.find((x) => x.id === id)!;
  return { id, chapter, xp, hint, mission: sc, title: `Win ${sc.name}`, show: () => gameStore.open(id), check: () => gameStore.wins[id] != null, point: () => launchButton(id) };
}

/** The Moon base keeps its own things: they say whether Starship has stood there (moon/src/land). */
function landedOnMoon() {
  const count = readProgress('mbe:land')?.landed;
  return typeof count === 'number' && Number.isSafeInteger(count) && count > 0;
}

export const STEPS: Step[] = [
  // Spotter: see one satellite properly.
  { id: 'find-iss', chapter: 0, xp: 50, title: 'Find the ISS', hint: 'Search for 25544 and select the ISS.',
    show: () => { uiStore.commandPaletteSatMode = true; uiStore.commandPaletteOpen = true; },
    check: () => selected(ISS),
    point: () => (uiStore.commandPaletteOpen ? null : dock('Search satellites')) },
  { id: 'follow', chapter: 0, xp: 50, title: 'Ride along', hint: 'Select a satellite and press Follow. Double-click it on the globe to follow it directly.',
    show: showSelection,
    check: () => uiStore.lockedSatNoradId != null && selected(uiStore.lockedSatNoradId),
    point: () => selectionAction('Follow'), cue: 'Double-click it to ride along' },
  { id: 'observer', chapter: 0, xp: 50, title: 'Set your location', hint: 'Tell Observer where you are on Earth.',
    show: () => open('observerWindowOpen', 'observer'),
    check: () => observerStore.chosen,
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
    point: () => awayFromEarth() ? globe() : dock('2D / 3D') },
  { id: 'census', chapter: 1, xp: 75, title: 'Everything in orbit', hint: 'Open the orbital census: every catalogued object, rockets and debris too.',
    show: () => open('censusOpen', 'census'),
    check: () => uiStore.censusActive && uiStore.censusState === 'ready',
    point: () => (uiStore.censusActive ? null : dock('Orbital census')) },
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
    point: () => (shown(uiStore.dataSourcesOpen, 'sources') ? null : dock('Data sources')) },
  { id: 'constellation', chapter: 1, xp: 50, title: 'Count the shells', hint: "Open Constellation: Starlink's licensed shells against what is up.",
    show: () => open('constellationOpen'),
    check: () => uiStore.constellationOpen,
    point: () => dock('Constellation') },

  // Operator: the ground station's tools.
  { id: 'satnogs', chapter: 2, xp: 50, title: 'Read its radios', hint: "Open a satellite's SatNOGS entry.",
    show: () => open('satDatabaseOpen', 'sat-database'),
    check: () => shown(uiStore.satDatabaseOpen, 'sat-database-detail') && uiStore.satDatabaseNoradId != null,
    point: () => (shown(uiStore.satDatabaseOpen, 'sat-database') || uiStore.activeMobileSheet === 'sat-database-detail' ? null : dock('SatNOGS database')) },
  { id: 'doppler', chapter: 2, xp: 75, title: 'Tune for Doppler', hint: 'Open Doppler from a pass and watch the frequency slide.',
    show: openPasses,
    check: () => shown(uiStore.dopplerWindowOpen, 'doppler'),
    point: () => shown(uiStore.dopplerWindowOpen, 'doppler') ? null : passAction('button.action-icon[title="Doppler analysis"]') },
  { id: 'beam', chapter: 2, xp: 50, title: 'Lock the beam', hint: 'In Selection, open a satellite and press Track: the antenna beam follows it.',
    show: showSelection,
    check: () => beamStore.locked && beamStore.lockedNoradId != null,
    point: () => selectionAction('Track') },
  { id: 'filters', chapter: 2, xp: 50, title: 'Only the good passes', hint: 'Filter the pass list: high passes only, or ones you can see by eye.',
    show: () => { if (uiStore.isMobile) uiStore.openMobileSheet('pass-filters'); else { openPasses(); uiStore.passFilterWindowOpen = true; } },
    check: () => uiStore.hasActivePassFilters,
    point: () => shown(uiStore.passFilterWindowOpen, 'pass-filters') ? null : passAction('.filter-window-btn') },
  { id: 'rotator', chapter: 2, xp: 50, title: 'Point the antenna', hint: 'Open the Rotator.',
    show: () => open('rotatorOpen', 'rotator'),
    check: () => shown(uiStore.rotatorOpen, 'rotator'),
    point: () => (shown(uiStore.rotatorOpen, 'rotator') ? null : dock('Rotator')) },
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
    show: () => open('anatomyOpen', 'anatomy'),
    point: () => shown(uiStore.anatomyOpen, 'anatomy') ? null : dock('Anatomy'),
    check: () => shown(uiStore.anatomyOpen, 'anatomy') },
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
const EXTRA_LEVEL_XP = 750;
const levelStart = (l: number) => l <= LEVELS.length ? LEVELS[l - 1] : LEVELS[LEVELS.length - 1] + (l - LEVELS.length) * EXTRA_LEVEL_XP;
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
  private stopChecks?: () => void;
  private stopMissions?: () => void;
  private advance = 0;

  get xp() { return this.bonus + STEPS.reduce((a, s) => a + (this.done.includes(s.id) ? s.xp : 0), 0); }
  get level() {
    const xp = this.xp, next = LEVELS.findIndex((start) => start > xp);
    return next < 0 ? LEVELS.length + Math.floor((xp - LEVELS[LEVELS.length - 1]) / EXTRA_LEVEL_XP) : next;
  }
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

  // A direct picture link can earn XP before the tracker starts, and
  // another tab can finish a challenge while this one is open. Read before
  // awarding, keeping any steps learned while storage was unavailable.
  private writable = false;
  private pending = false;
  private saved?: string | null;
  load() {
    let raw: string | null;
    try { raw = localStorage.getItem(KEY); }
    catch { this.writable = false; this.newlyOpen(); return; }
    if (raw === this.saved) { this.writable = true; return; }
    const v = parseProgress(raw);
    this.writable = v !== undefined;
    if (this.writable) this.saved = raw;
    if (v) {
      const done = Array.isArray(v.done) ? v.done.filter(id => STEPS.some(s => s.id === id)) : [];
      const times = dailyTimes(v.dailies);
      let bonus = typeof v.bonus === 'number' && Number.isSafeInteger(v.bonus) && v.bonus >= 0 ? v.bonus : 0;
      if (this.pending) {
        done.push(...this.done);
        for (const [day, time] of Object.entries(this.dailies)) {
          if (times[day] == null) bonus += DAILY_XP;
          times[day] = Math.min(time, times[day] ?? time);
        }
        bonus = Math.max(this.bonus, bonus);
      }
      this.done = [...new Set(done)];
      this.bonus = bonus;
      this.dailies = times;
    }
    if (this.guiding && this.done.includes(this.guiding)) this.stopGuide();
    this.newlyOpen();
  }

  private save() {
    const saved = this.writable && writeProgress(KEY, { done: this.done, bonus: this.bonus, dailies: this.dailies });
    if (saved) this.saved = saved;
    this.pending = !saved;
  }

  flush() {
    if (!this.pending) return;
    this.load();
    this.save();
  }

  /** Fly today's challenge. */
  flyDaily() {
    if (gameStore.inFlight) return;
    const d = dailyFor();
    gameStore.openChallenge({ id: d.id, t: d.t });
  }

  /** A win that was today's challenge: keep the time, and the first one of the day earns XP. */
  private checkDaily(w: typeof gameStore.lastWin) {
    // Only a run on the standard bus counts: everyone's time is on the same satellite.
    if (!w?.fair) return;
    // Today's, or the one being flown since before midnight (also when opened from a shared link).
    const invited = w.invitedAt != null ? dailyFor(new Date(w.invitedAt)) : null;
    const d = [dailyFor(), invited].find((x) => x && x.id === w.id && x.t === w.t0);
    if (!d) return;
    this.load();
    const prev = this.dailies[d.key];
    if (prev != null && prev <= w.took) return;
    const before = this.level;
    if (prev == null) { this.bonus += DAILY_XP; gameStore.bonus('Daily challenge', DAILY_PAY, d.key); }
    this.dailies = { ...this.dailies, [d.key]: w.took };
    if (prev == null) {
      const level = this.level > before ? this.level : null;
      const unlocked = this.newlyOpen();
      this.recent = { id: 'daily', xp: DAILY_XP, at: Date.now(), level, unlocked };
    }
    this.save();
  }

  /** Mission results can be followed by an immediate reload. Credit them
   * with the result, leaving the fast-changing tracker data on its own tick. */
  start() {
    this.load();
    this.stopMissions?.();
    this.stopMissions = $effect.root(() => {
      $effect(() => {
        for (const s of STEPS) if (s.chapter === 4 && s.check?.()) untrack(() => this.mark(s.id));
      });
      $effect(() => {
        const win = gameStore.lastWin;
        if (win) untrack(() => this.checkDaily(win));
      });
    });
    this.stopChecks?.();
    this.stopChecks = whileVisible(document, () => {
      const timer = window.setInterval(() => {
        for (const s of STEPS) if (s.chapter !== 4 && s.check && !this.done.includes(s.id)) { try { if (s.check()) this.mark(s.id); } catch { /* not ready yet */ } }
      }, 1000);
      return () => clearInterval(timer);
    });
  }

  /** Whether a step can be done now: not done, and not waiting on a level. */
  open(s: Step) { return !this.done.includes(s.id) && !this.locked(s); }
  /** What a step still waits on, in a few words, or null. */
  locked(s: Step) { return s.mission ? gameStore.locked(s.mission, this.level) : null; }

  /** Missions open so far, to tell which have just opened. */
  private opened = new Set<string>();
  private newlyOpen(): string[] {
    const level = this.level;
    const now = MISSIONS.filter((x) => !gameStore.locked(x, level)), fresh = now.filter((x) => !this.opened.has(x.id));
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
    clearTimeout(this.advance);
    this.guiding = id;
    let el: Element | Spot | null = null;
    try { el = step.point?.() ?? null; } catch { /* not on screen */ }
    // An element laid out at no size (a hidden dock, a collapsed window) is not on screen either.
    if (el instanceof Element && el.getBoundingClientRect().width < 2) el = null;
    if (!el && asked) step.show?.();
  }

  stopGuide() { clearTimeout(this.advance); this.guiding = null; }

  /** After a guided step: the next one to do in the same chapter, then the chapters after. */
  private nextAfter(step: Step): Step | null {
    const i = STEPS.indexOf(step);
    return STEPS.slice(i + 1).find((s) => this.open(s) && s.point && s.chapter < 4)
      ?? null;
  }

  mark(id: string) {
    const step = STEPS.find((s) => s.id === id);
    if (!step || this.done.includes(id)) return;
    this.load();
    if (this.done.includes(id)) return;
    const before = this.level;
    this.done = [...this.done, id];
    // A new level, and the missions it opens.
    const level = this.level > before ? this.level : null;
    const unlocked = this.newlyOpen();
    this.recent = { id, xp: step.xp, at: Date.now(), level, unlocked };
    // A guided step done: on to the next, so the tour keeps going until the player stops it.
    if (this.guiding === id) {
      this.stopGuide();
      if (step.chapter < 4) this.advance = window.setTimeout(() => {
        // The player can already have finished another step in this gap.
        const next = this.nextAfter(step);
        if (next) this.guide(next.id, false);
      }, 1600);
    }
    if (uiStore.isMobile ? uiStore.activeMobileSheet !== 'command' : !gameStore.windowOpen) this.unseen = true;
    this.save();
  }

  reset() {
    this.stopGuide();
    this.done = [];
    this.bonus = 0;
    this.dailies = {};
    this.recent = null;
    this.newlyOpen();
    this.pending = false;
    this.saved = null;
    preferences.removeItem(KEY);
  }
}

export const careerStore = new CareerStore();
