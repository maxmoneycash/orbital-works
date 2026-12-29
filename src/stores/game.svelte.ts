/**
 * Command, the game, played on the tracker itself.
 *
 * The rules live in `game/sim.ts`. This store owns one running `Sim`, drives
 * it from the app's clock, and publishes a snapshot a few times a second for
 * the Mission window. The game adds nothing to the screen of its own: its
 * satellites go into the tracker's catalogue as ordinary element sets (so the
 * Selection window, the info card, orbits and passes all work on them), and
 * its stations, targets and control ships are marker groups.
 */
import { Sim, forecast, launchOrbit, orbitOmm, targetOrbit, burnsBetween, medalFor, RULES, SCENARIOS, MISSIONS, FLAGSHIP, STATIONS, SITES, HOSTILE_STATIONS, type Rules, type Scenario, type RvPlan, type Config, type Env, type Forecast, type LogEntry, type Order, type OrderKind, type Orbit, type Outcome, type SiteState, type Window, type InspectorMode, type Course } from '../game/sim';
import { NO_LEVELS, STANDARD, craftRules, firstFlight, flagshipLossPay, lossPay, stationsFor, total, winPay, type Craft, type Earned, type Levels, type UpgradeId } from '../game/program';
import { epochToGmst, epochToUnix, getCurrentRealTimeEpoch, unixToEpoch } from '../astro/epoch';
import { sunDirectionECI } from '../astro/sun-core';
import { parseOMM } from '../astro/propagator';
import type { Marker, Satellite } from '../types';
import { timeStore } from './time.svelte';
import { uiStore } from './ui.svelte';
import { programStore } from './program.svelte';
import { romanStore, type RomanResume } from './roman.svelte';
import { ROMAN_START } from '../game/roman';
import { preferences } from '../data/preferences';
import { opensTrackerTool } from '../world/stops';
import { readProgress, validScore, writeProgress } from '../data/command-progress';
import { forgetFlight, keepFlight, readFlight, ROMAN_KEY, type TrackerClock } from '../game/flight';

/** Catalogue numbers for the game's satellites, in the range no real object uses. */
export const LOOKOUT_NORAD = 99001;
export const OBJECT_NORAD = 99002;
/** Every catalogue number the game may use: its satellite, the inspector, and the rendezvous targets. */
export const GAME_NORADS = new Set([LOOKOUT_NORAD, OBJECT_NORAD, ...SCENARIOS.flatMap((x) => (x.targets ?? []).map((t) => t.norad))]);
export const LOOKOUT_NAME = 'LOOKOUT-1';
export const OBJECT_NAME = 'OBJECT A';
/** The marker groups the game fills (declared in config.ts). */
export const GAME_MARKER_GROUPS = ['game-stations', 'game-targets', 'game-imaged', 'game-ships'] as const;

const D2R = Math.PI / 180;

/** The game runs on the app's own Earth turn and Sun, so what it computes is what the globe shows. */
export const appEnv: Env = {
  gmst: (unix) => epochToGmst(unixToEpoch(unix)) * D2R,
  sun: (unix) => sunDirectionECI(unixToEpoch(unix)),
};

/** Swap the path without a reload, dropping the `?command` that may have opened the game. */
/** A challenge link's fields: the mission, the build and the launch moment. */
const CHALLENGE_KEYS = ['m', 'alt', 'inc', 'st', 't'];

function setPath(path: string, keepChallenge = false) {
  try {
    const q = new URLSearchParams(location.search);
    q.delete('command');
    // The tracker keeps its own address, so a reload stays there and not at the front door.
    if (path === '/command') q.delete('story'); else if (path === '/') q.set('story', '0');
    if (!keepChallenge) for (const k of CHALLENGE_KEYS) q.delete(k);
    const search = q.toString();
    const next = path + (search ? `?${search}` : '') + location.hash;
    if (next !== location.pathname + location.search + location.hash) history.replaceState(history.state, '', next);
  } catch { /* no history API: the link just stays as it was */ }
}

/** A challenge read from a link: the mission, the build and the launch moment someone flew. */
export interface Challenge { id: string; altKm?: number; incDeg?: number; stations?: string[]; t?: number }

export function readChallenge(q: URLSearchParams): Challenge | null {
  const id = q.get('m');
  if (!id || !SCENARIOS.some((x) => x.id === id)) return null;
  const num = (k: string, lo: number, hi: number) => { const v = Number(q.get(k)); return q.has(k) && Number.isFinite(v) && v >= lo && v <= hi ? v : undefined; };
  const stations = [...new Set((q.get('st') ?? '').split(','))].filter((s) => STATIONS.some((x) => x.id === s));
  return { id, altKm: num('alt', 400, 800), incDeg: num('inc', 30, 98), stations: stations.length ? stations : undefined, t: num('t', 1.5e9, 4e9) };
}

export const SHARE_URL = 'https://orbital-works.vercel.app/command';

const WINDOW_KEY = 'orbital_command_open2';

/** Imaging builds the game tries at each launch moment, to start the player from one that forecasts a win. */
const BUILD_PRESETS: Config[] = [
  { altKm: 550, incDeg: 75, stations: ['svalbard', 'awarua'] },
  { altKm: 700, incDeg: 98, stations: ['svalbard', 'punta'] },
  { altKm: 650, incDeg: 85, stations: ['inuvik', 'awarua'] },
  { altKm: 600, incDeg: 98, stations: ['svalbard', 'awarua'] },
  { altKm: 650, incDeg: 75, stations: ['svalbard', 'punta'] },
  { altKm: 700, incDeg: 85, stations: ['inuvik', 'punta'] },
];

/** Where a rendezvous starts until the player moves it, km. */
const RENDEZVOUS_START = 500;

/** The order spare station leases are filled in, when the player has not chosen. */
const SPARE_STATIONS = ['svalbard', 'awarua', 'inuvik', 'punta'];

function readByStarship(): boolean {
  const saved = preferences.getItem('orbital_command_starship');
  if (saved === 'true' || saved === 'false') return saved === 'true';
  return !(typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches);
}
const WINS_KEY = 'orbital_command_wins';
/** Fastest time in seconds, or longest working life in years for Roman. */
function better(sc: Scenario, score: number, best?: number) {
  return best == null || (sc.kind === 'flagship' ? score > best : score < best);
}
function savedWins(saved: ReturnType<typeof readProgress>, current: Record<string, number> = {}) {
  const wins = { ...current };
  for (const sc of MISSIONS) {
    const score = saved?.[sc.id];
    if (validScore(score) && better(sc, score, wins[sc.id])) wins[sc.id] = score;
  }
  return wins;
}

/** How long a jump rests on a picture, seconds: as long as its flash on the globe lasts. */
const SHOT_REST = 1.8;
/** After good news, seconds before the clock goes on; and after an order. */
const READ = 4;
const DECIDED = 1.6;
/** How long a whole jump to the next event takes, seconds. */
const JUMP = 2.2;

function trackerClock(): TrackerClock {
  const { epoch, multiplier, paused } = timeStore;
  const now = !paused && multiplier === 1 && Math.abs(epochToUnix(epoch) - Date.now() / 1000) < 5;
  return { epoch, now, multiplier, paused };
}

type SavedLookout = NonNullable<ReturnType<typeof readFlight>>;
export type Phase = 'off' | 'choose' | 'build' | 'ops' | 'over';
export const SPEEDS = [1, 60, 600] as const;

export interface Snapshot {
  t: number;
  elapsed: number;
  left: number;
  home: number;
  stored: string[];
  sites: { id: string; name: string; note: string; state: SiteState }[];
  altKm: number;
  dv: number;
  hits: number;
  shutterOpen: boolean;
  orders: Order[];
  contact: string | null;
  /** The jamming ship that sees the satellite now, blocking orders, if any. */
  jammed: string | null;
  nextContact: { name: string; at: number } | null;
  inspector: { mode: InspectorMode; rangeKm: number; closing: boolean; eta: number | null; seen: number; chasesLeft: number; nextContact: { name: string; at: number } | null; retask: boolean } | null;
  log: LogEntry[];
  windows: Window[];
  outcome: Outcome;
  /** An imaging mission: the courses open from here, holding first (empty until worked out), and where the queued burns lead. */
  courses: Course[];
  heading: number;
  /** A rendezvous: the target, how far, how fast it closes, and the plan from here. */
  rv: {
    name: string; norad: number; idx: number; total: number; rangeKm: number; gapDeg: number;
    closingDegMin: number; altKm: number; carrying: boolean; plan: RvPlan | null;
    /** Other ways there: sooner for more propellant, or later for less. */
    others: RvPlan[];
    /** An evading target: times it can still run, or null. */
    evades: number | null;
    targets: { name: string; norad: number; state: 'done' | 'next' | 'later' }[];
  } | null;
}

class GameStore {
  phase = $state<Phase>('off');
  /** The mission being planned or flown. */
  scenario = $state<Scenario>(SCENARIOS[0]);
  /** Missions won, and the fastest win of each, in seconds; for the flagship, the most years at L2. */
  wins = $state<Record<string, number>>(savedWins(readProgress(WINS_KEY)));
  private pendingWins = false;
  /** The last win: which mission, launched when, and how long it took (the career reads it for the daily). */
  lastWin = $state<{ id: string; t0: number; took: number; fair: boolean; invitedAt: number | null } | null>(null);
  /** What the mission just finished paid. */
  earned = $state<Earned | null>(null);
  // The build.
  altKm = $state(550);
  incDeg = $state(75);
  stations = $state<string[]>(['svalbard', 'awarua']);
  buildT0 = $state(0);
  forecast = $state<Forecast | null>(null);
  // The mission.
  snap = $state<Snapshot | null>(null);
  speed = $state<number>(60);

  /** Desktop controls bind to this preference. Mission alerts, incoming links
   * and phone sheets can show or hide Command without changing it. */
  private desktopOpen = $state(!opensTrackerTool && preferences.getItem(WINDOW_KEY) === 'true');
  get windowOpen() { return this.desktopOpen; }
  set windowOpen(open: boolean) {
    if (this.desktopOpen === open) return;
    this.desktopOpen = open;
    if (!uiStore.isMobile) preferences.setItem(WINDOW_KEY, String(open));
  }
  revealWindow() { this.desktopOpen = true; }
  /** Bring Mission forward even if a plan already exists behind Career. */
  missionFocus = $state(0);
  private showMission() {
    this.missionFocus++;
    this.revealWindow();
    if (uiStore.isMobile) uiStore.openMobileSheet('command');
  }

  /** Track a change of flight for the panel's rules. Only snapshots publish
   * changes within the same flight, never the per-frame simulation. */
  sim = $state.raw<Sim | null>(null);
  /** The game's satellites as catalogue entries, and a counter the app watches. Not reactive. */
  satellites: Satellite[] = [];
  satsRev = 0;
  /** The game's places, by marker group, and a counter the app watches. Not reactive. */
  markers: Record<string, Marker[]> = Object.fromEntries(GAME_MARKER_GROUPS.map((g) => [g, [] as Marker[]]));
  markersRev = 0;
  private satsKey = '';
  private markersKey = '';
  /** Counts up when the globe should turn to the satellite: at launch, and when something happens to it. */
  focus = 0;
  /** Set at launch: a camera riding some other satellite lets go, so the mission is in view. The app clears it. */
  releaseCamera = false;
  private lastSnap = 0;
  private forecastTimer = 0;
  private savedClock: TrackerClock | null = null;
  private flightLink: string | null = null;
  private firstSavePending = false;
  private choice = $state.raw<{ lookout: SavedLookout; roman: NonNullable<RomanResume['restore']> } | null>(null);
  get savedMission() {
    const saved = this.choice?.lookout;
    return saved && `${saved.sim.scenario.name} · ${saved.craft.id === STANDARD.id ? LOOKOUT_NAME : saved.craft.name}`;
  }
  private winCache: { sim: Sim; key: string; t: number; list: Window[] } | null = null;

  get config(): Config { return { altKm: this.altKm, incDeg: this.buildIncDeg, stations: [...this.stations] }; }
  /**
   * A daily or a challenge link: everyone flies the standard bus with nothing
   * bought, so times compare.
   */
  get fair() { return this.challenged === this.scenario.id; }
  /** What flew, kept from launch to the end of the mission. */
  private flown = $state.raw<{ craft: Craft; levels: Levels } | null>(null);
  /** The satellite flying, or the one that will. */
  get craft(): Craft { return this.flown?.craft ?? (this.fair ? STANDARD : programStore.craft); }
  /** The upgrades it carries. */
  get levels(): Levels { return this.flown?.levels ?? (this.fair ? NO_LEVELS : programStore.levels); }
  /** The chosen design, for anything that draws LOOKOUT-1: its id, its name, and its hardware (spacecraft.ts parts; empty if unknown). */
  get design(): { id: string; name: string; parts: Craft['parts'] } { const c = this.craft; return { id: c.id, name: c.name, parts: c.parts }; }
  /** This mission's rules, for the satellite flying it. */
  get rules(): Rules {
    if (this.sim) return this.sim.r;
    const r = craftRules(this.scenario, this.craft, this.levels);
    return !this.fair && this.scenario.id === SCENARIOS[0].id && !Object.keys(this.wins).length ? firstFlight(r) : r;
  }
  /** Ground stations this mission allows. */
  get stationLimit() { return stationsFor(this.scenario, this.levels); }
  get isRendezvous() { return this.scenario.kind === 'rendezvous'; }
  /** Roman: flown by its own rules, on its own path (roman.svelte.ts). */
  get isFlagship() { return this.scenario.kind === 'flagship'; }
  /** Restoring is a live flight even before its trajectory is ready. */
  get inFlight() { return this.phase === 'ops' || this.phase === 'choose' || romanStore.restoring; }
  get canFlyDesign() { return !this.inFlight && (this.phase === 'off' || !this.fair); }
  /** The plane the build launches into: the mission's, for a rendezvous. */
  get buildIncDeg() { return this.isRendezvous ? this.scenario.incDeg ?? this.incDeg : this.incDeg; }

  /** Open the Command window; with no mission under way, start planning one (the first, or the one named). */
  open(id?: string) { void this.showCommand(id); }

  private showCommand(id?: string, resume?: RomanResume) {
    // Unnamed, it means a mission for LOOKOUT-1: the flagship is always asked for by name.
    if (!id && this.isFlagship && (this.phase === 'off' || this.phase === 'build')) id = SCENARIOS[0].id;
    this.showMission();
    if (this.phase === 'build' && id && id !== this.scenario.id) this.pick(id);
    if (this.phase !== 'off') return;
    if (id) this.pick(id);
    timeStore.cancelMotion();
    this.savedClock = trackerClock();
    const loading = this.toBuild(resume);
    // The address bar carries the game, so it can be copied and sent as it is.
    setPath('/command');
    return loading;
  }

  /** The address asked for the game. A different invitation always gets its
   * own plan. A reload reopens the last pass paused, without replaying launch. */
  async reopen(challenge: Challenge | null = null) {
    // The player can already have started a different mission while the globe loaded.
    if (this.phase !== 'off') return;
    const kept = challenge ? null : romanStore.kept;
    const roman = kept ? romanStore.readFlight(kept) : null;
    const saved = readFlight(challenge && JSON.stringify(challenge), programStore.fleet, appEnv);
    // Old tabs could hold two real flights at /command. Neither record says
    // which was flown last. Leave both and the clock untouched until chosen.
    if (saved && roman) {
      this.choice = { lookout: saved, roman };
      this.phase = 'choose';
      this.showMission();
      return;
    }
    if (saved) { this.resumeLookout(saved, challenge); return; }
    if (challenge) { this.openChallenge(challenge); return; }
    if (kept) await this.resumeRoman(roman);
    else this.open();
  }

  /** Retire the other flight only after the selected one actually opens. */
  async chooseFlight(which: 'lookout' | 'roman') {
    const choice = this.choice;
    if (!choice || this.phase !== 'choose') return;
    this.choice = null;
    this.phase = 'off';
    if (which === 'roman') await this.resumeRoman(choice.roman, true);
    else {
      this.resumeLookout(choice.lookout, null);
      forgetFlight(ROMAN_KEY);
    }
  }

  private resumeRoman(restore: RomanResume['restore'], retireLookout = false) {
    return this.showCommand(FLAGSHIP.id, { restore, start: sim => {
      this.flyRoman(sim, true);
      if (retireLookout && romanStore.sim === sim) forgetFlight();
    } });
  }

  private resumeLookout(saved: SavedLookout, challenge: Challenge | null) {
    this.savedClock = saved.clock;
    this.flightLink = challenge && JSON.stringify(challenge);
    this.invitedAt = saved.invitedAt;
    this.challenged = challenge?.id ?? null;
    this.challengeT = challenge?.t ?? null;
    this.challengeTime = !!challenge?.t;
    this.scenario = saved.sim.scenario;
    this.buildT0 = saved.sim.t0;
    this.altKm = saved.config.altKm;
    this.incDeg = saved.config.incDeg;
    this.stations = saved.config.stations;
    this.tuned = true;
    this.flown = { craft: saved.craft, levels: saved.levels };
    this.showMission();
    this.startFlight(saved.sim, saved.speed, true);
  }

  /** Whether a mission waits on the career: its level, or missions to win first. One already won stays open. */
  locked(sc: Scenario, level: number): string | null {
    if (this.wins[sc.id] != null) return null;
    if (level < sc.level) return `Level ${sc.level}${sc.wins ? ` · ${sc.wins} wins` : ''}`;
    const won = SCENARIOS.filter((x) => this.wins[x.id] != null).length;
    return sc.wins && won < sc.wins ? `${won} of ${sc.wins} wins` : null;
  }

  /** The window was closed: a build or a finished mission ends with it; a mission under way keeps flying. */
  windowClosed() {
    this.desktopOpen = false;
    if (this.phase === 'build' || this.phase === 'over') this.close();
  }

  private toBuild(resume?: RomanResume) {
    this.clearFlight();
    if (this.isFlagship) {
      // Nothing to build: Roman is waiting where the rocket left it.
      const loading = romanStore.enter(resume);
      this.buildT0 = ROMAN_START;
      this.forecast = null;
      this.phase = 'build';
      this.sync();
      return loading;
    }
    // The Designer may have saved a new satellite since the last build.
    programStore.refreshDesigns();
    this.fitStations();
    // A challenge, flown again or abandoned and re-planned, keeps its launch moment.
    if (this.challengeT != null && this.challenged === this.scenario.id) {
      timeStore.epoch = unixToEpoch(this.challengeT);
    }
    // Hold the clock while building, so the forecast is for the moment of launch.
    timeStore.paused = true;
    this.buildT0 = epochToUnix(timeStore.epoch);
    this.phase = 'build';
    this.suggestBuild();
    this.focus++;
  }

  /** As many stations as the mission allows: extra ones go, and until the player has chosen, empty places fill. */
  private fitStations() {
    const n = this.stationLimit, next = this.stations.slice(0, n);
    if (!this.tuned) for (const id of SPARE_STATIONS) if (next.length < n && !next.includes(id)) next.push(id);
    if (next.join() !== this.stations.join()) this.stations = next;
  }

  /** Fly another satellite. */
  chooseCraft(id: string) { programStore.choose(id); this.refit(); }
  /** Buy an upgrade; the build, if one is open, takes it at once. */
  buy(id: UpgradeId): boolean {
    const ok = programStore.buy(id);
    if (ok) this.refit();
    return ok;
  }
  private refit() {
    if (this.phase !== 'build') return;
    this.fitStations();
    this.suggestBuild();
  }

  /** The player has set the build by hand (or a link set it): keep it. */
  private tuned = false;
  private suggestToken = 0;

  /**
   * Start an imaging mission from the preset build that forecasts best at this
   * launch moment, so pressing Launch straight away can win. One forecast per
   * tick, applied once at the end; anything the player touches meanwhile wins.
   */
  private suggestBuild() {
    // One still working for another mission or satellite must not land on this one.
    const token = ++this.suggestToken, n = this.stationLimit;
    // Start below the rendezvous targets. Set the height before simulating
    // the entire mission so we never forecast an orbit we won't use.
    if (this.isRendezvous && !this.tuned) this.altKm = RENDEZVOUS_START;
    this.refreshForecast();
    if (this.tuned || this.isRendezvous || !this.forecast) return;
    const seen = new Set([JSON.stringify(this.config)]);
    const presets = BUILD_PRESETS.map((c) => ({ ...c, stations: [...c.stations, ...SPARE_STATIONS.filter((x) => !c.stations.includes(x))].slice(0, n) })).filter((c) => {
      const k = JSON.stringify(c);
      return !seen.has(k) && !!seen.add(k);
    });
    let best = { cfg: this.config, f: this.forecast }, i = 0;
    const score = (f: Forecast) => f.sites.length * 1e5 - f.longestGapMin;
    const next = () => {
      if (token !== this.suggestToken || this.tuned || this.phase !== 'build') return;
      if (i < presets.length) {
        const cfg = presets[i++], f = forecast(cfg, this.buildT0, appEnv, this.scenario, this.rules);
        if (score(f) > score(best.f)) best = { cfg, f };
        setTimeout(next, 0);
        return;
      }
      if (best.f === this.forecast) return;
      this.altKm = best.cfg.altKm;
      this.incDeg = best.cfg.incDeg;
      this.stations = [...best.cfg.stations];
      this.forecast = best.f;
      this.sync();
      this.writeChallenge();
    };
    setTimeout(next, 0);
  }

  /** Release the previous simulation and never let its jump move the next plan. */
  private clearFlight() {
    clearTimeout(this.forecastTimer);
    if (this.sim && !this.firstSavePending) forgetFlight();
    timeStore.cancelMotion();
    this.jump = this.back = null;
    this.winCache = this.courseCache = null;
    this.flightLink = null;
    this.sim = null;
    this.snap = null;
    this.flown = null;
    this.earned = null;
  }

  /** End the game: its satellites leave the catalogue and its markers come off the globe. */
  close() {
    // A pending restore can only be discarded through Abandon.
    if (this.phase === 'off' || this.phase === 'choose' || romanStore.restoring) return;
    this.clearFlight();
    this.phase = 'off';
    this.tuned = false;
    romanStore.leave();
    if (this.savedClock) {
      const { multiplier, paused, epoch, now } = this.savedClock;
      timeStore.multiplier = multiplier;
      timeStore.paused = paused;
      if (this.challengeTime) timeStore.epoch = now ? getCurrentRealTimeEpoch() : epoch;
    }
    this.savedClock = null;
    this.challengeTime = false;
    this.challenged = null;
    this.challengeT = null;
    this.invitedAt = null;
    this.sync();
    setPath('/');
  }

  /**
   * Open a challenge from a link: its mission, its build, and the clock set to
   * the moment it launched, so the same sky is flown again. A link opens any
   * mission, locked or not: it is an invitation.
   */
  openChallenge(c: Challenge) {
    if (this.phase === 'choose' || romanStore.restoring) return;
    const scenario = SCENARIOS.find(sc => sc.id === c.id);
    if (!scenario) return;
    timeStore.cancelMotion();
    this.savedClock ??= trackerClock();
    if (this.isFlagship) romanStore.leave();
    this.scenario = scenario;
    this.challenged = c.id;
    this.challengeT = c.t ?? epochToUnix(timeStore.epoch);
    this.challengeTime ||= c.t != null;
    this.invitedAt = Date.now();
    // Start a new invitation from the same defaults even if Career interrupted
    // an unfinished plan. Forecast only after the link's whole build is in place.
    const base = BUILD_PRESETS[0];
    this.altKm = c.altKm ? Math.round(c.altKm / 25) * 25 : this.isRendezvous ? RENDEZVOUS_START : base.altKm;
    this.incDeg = c.incDeg ? Math.round(c.incDeg) : base.incDeg;
    this.stations = [...(c.stations?.length ? c.stations : base.stations)];
    this.tuned = !!(c.altKm || c.incDeg || c.stations?.length);
    this.toBuild();
    this.showMission();
    this.writeChallenge(true);
  }

  /** Keep the last launchable plan. A late forecast mustn't navigate away
   * from another destination or publish a half-edited station list. */
  private writeChallenge(opening = false) {
    if (!this.fair || !this.stations.length) return;
    try {
      if (!opening && location.pathname !== '/command') return;
      const url = new URL(this.challengeUrl());
      history.replaceState(history.state, '', url.pathname + url.search);
    } catch { /* no history API */ }
  }
  /** The mission a link invited this visitor to, which opens whatever their level. */
  challenged = $state<string | null>(null);
  /** The real date the challenge opened, for dailies that cross midnight. */
  private invitedAt: number | null = null;
  /** A link moved the clock to its launch moment. Restore the prior clock on exit. */
  private challengeTime = false;
  /** The challenge's launch moment, kept for flying it again. */
  private challengeT: number | null = null;

  /** A link that sets up this mission again exactly: mission, build and launch moment. */
  challengeUrl(): string {
    const q = new URLSearchParams({ m: this.scenario.id, alt: String(this.altKm), st: this.stations.join(','), t: String(Math.round(this.sim?.t0 ?? this.buildT0)) });
    if (!this.isRendezvous) q.set('inc', String(this.incDeg));
    return `${SHARE_URL}?${q.toString().replace(/%2C/g, ',')}`;
  }

  /** Choose the mission to plan. */
  pick(id: string) {
    const sc = MISSIONS.find((x) => x.id === id);
    if (!sc || this.inFlight || this.phase === 'over') return;
    if (sc.id !== this.scenario.id) {
      this.tuned = false;
      // Choosing a different mission through Career retires the invitation.
      // Keep challengeTime so closing Command still restores the old clock.
      if (this.fair) {
        this.challenged = this.challengeT = this.invitedAt = null;
        setPath('/command');
      }
    }
    const was = this.isFlagship;
    this.scenario = sc;
    // To or from the flagship while planning: the clock moves to its launch, or back.
    if (this.phase === 'build' && was !== this.isFlagship) { if (was) romanStore.leave(); this.toBuild(); return; }
    if (this.isFlagship) return;
    this.fitStations();
    if (this.phase === 'build') this.suggestBuild();
  }

  setBuild(patch: { altKm?: number; incDeg?: number }) {
    this.tuned = true;
    if (patch.altKm != null) this.altKm = patch.altKm;
    if (patch.incDeg != null) this.incDeg = patch.incDeg;
    // The forecast flies the whole mission: wait for the slider to rest.
    clearTimeout(this.forecastTimer);
    this.forecastTimer = window.setTimeout(() => this.applyEdit(), 90);
  }

  toggleStation(id: string) {
    this.tuned = true;
    if (this.stations.includes(id)) this.stations = this.stations.filter((s) => s !== id);
    else if (this.stations.length < this.stationLimit) this.stations = [...this.stations, id];
    else this.stations = [...this.stations.slice(1), id];
    this.applyEdit();
  }

  private applyEdit() {
    if (this.phase !== 'build' || this.isFlagship) return;
    this.refreshForecast();
    this.writeChallenge();
  }

  private refreshForecast() {
    clearTimeout(this.forecastTimer);
    if (this.isFlagship) return;
    this.forecast = this.stations.length ? forecast(this.config, this.buildT0, appEnv, this.scenario, this.rules) : null;
    this.sync();
  }

  /** Bring the catalogue entries and markers up to date, when anything they show has changed. */
  private sync() {
    const sim = this.sim, phase = this.phase;
    // Satellites: the planned orbit while building, then whatever is flying.
    const satsKey = phase === 'off' ? ''
      : this.isFlagship ? 'roman'
      : phase === 'build' ? `b|${this.scenario.id}|${this.altKm}|${this.buildIncDeg}|${this.buildT0}`
      : sim ? `s|${sim.rev}|${sim.inspectorActive}|${sim.rv?.idx}` : '';
    if (satsKey !== this.satsKey) {
      this.satsKey = satsKey;
      const list: Satellite[] = [];
      const add = (o: Orbit, name: string, norad: number) => { const s = parseOMM(orbitOmm(o, name, norad)); if (s) list.push(s); };
      if (this.isFlagship) { /* Roman is not in the catalogue: the globe draws it. */ }
      else if (phase === 'build') {
        const you = launchOrbit(this.altKm, this.buildIncDeg, this.buildT0, appEnv);
        add(you, LOOKOUT_NAME, LOOKOUT_NORAD);
        // A rendezvous shows what it is going to meet.
        if (this.isRendezvous) for (const x of this.scenario.targets ?? []) add(targetOrbit(you, x), x.name, x.norad);
      } else if (sim && phase !== 'off') {
        add(sim.orbit, LOOKOUT_NAME, LOOKOUT_NORAD);
        if (sim.inspectorActive) add(sim.inspector.orbit, OBJECT_NAME, OBJECT_NORAD);
        // Targets not yet met; one met and carried is part of LOOKOUT-1 now.
        if (sim.rv) sim.scenario.targets?.forEach((x, i) => { if (i >= sim.rv!.idx) add(sim.rv!.orbits[i], x.name, x.norad); });
      }
      this.satellites = list;
      this.satsRev++;
    }
    // Places: your stations, the sites still to get, the ones you have, their ships.
    const state = (id: string): SiteState => sim?.sites[id] ?? 'open';
    const markersKey = phase === 'off' ? '' : `${phase}|${this.scenario.id}|${this.stations.join()}|${SITES.map((s) => state(s.id)).join()}`;
    if (markersKey !== this.markersKey) {
      this.markersKey = markersKey;
      const on = phase !== 'off' && !this.isFlagship;
      const pin = (p: { name: string; lat: number; lon: number }): Marker => ({ name: p.name, lat: p.lat, lon: p.lon });
      this.markers = {
        'game-stations': on ? STATIONS.filter((s) => this.stations.includes(s.id)).map(pin) : [],
        'game-targets': on && !this.isRendezvous ? SITES.filter((s) => state(s.id) === 'open').map(pin) : [],
        'game-imaged': on && !this.isRendezvous ? SITES.filter((s) => state(s.id) !== 'open').map(pin) : [],
        'game-ships': on && phase !== 'build' && (!this.isRendezvous || !!this.scenario.evade)
          ? [...(sim?.ships ?? this.scenario.ships ?? HOSTILE_STATIONS), ...(this.scenario.jammers ?? [])].map((h) => pin({ ...h, name: h.name.replace('Control ship ', '') })) : [],
      };
      this.markersRev++;
    }
  }

  /** Watch Starship carry LOOKOUT-1 up before a mission. On until turned off. */
  byStarship = $state(readByStarship());
  setByStarship(on: boolean) {
    this.byStarship = on;
    preferences.setItem('orbital_command_starship', String(on));
  }

  launch() {
    if (this.phase !== 'build' || this.stations.length === 0 || this.isFlagship) return;
    this.earned = null;
    this.flown = { craft: this.craft, levels: { ...this.levels } };
    // Flying again from the end screen: the last flight's rules are done with.
    this.sim = null;
    const rules = this.rules;
    // A build edited after opening a challenge must still match on reload.
    this.flightLink = null;
    if (this.fair) {
      const url = new URL(this.challengeUrl());
      this.flightLink = JSON.stringify(readChallenge(url.searchParams));
      try { history.replaceState(history.state, '', url.pathname + url.search); } catch { /* no history */ }
    } else setPath('/command');
    this.startFlight(new Sim(this.config, this.buildT0, appEnv, true, this.scenario, rules), 60, false);
  }

  private startFlight(sim: Sim, speed: number, restored: boolean) {
    this.sim = sim;
    this.firstSavePending = !restored;
    this.phase = 'ops';
    this.releaseCamera = true;
    this.focus++;
    this.setSpeed(speed);
    timeStore.paused = restored;
    timeStore.epoch = unixToEpoch(sim.t);
    timeStore.displayUnix = sim.t;
    this.publish(true, !restored);
    this.sync();
  }

  /** A phone may discard the page as soon as it leaves the foreground. */
  suspend() {
    // A result can still be waiting for space after the mission has ended.
    if (this.pendingWins) {
      const saved = readProgress(WINS_KEY);
      if (saved !== undefined) this.saveWins(saved, savedWins(saved, this.wins));
    }
    if (this.phase !== 'ops') return;
    if (this.isFlagship) return romanStore.suspend();
    if (!this.sim) return;
    timeStore.cancelMotion();
    timeStore.paused = true;
    this.checkClock();
    this.keep();
  }

  private keep() {
    if (!this.sim || !this.flown || !this.savedClock || this.phase !== 'ops') return;
    const speed = timeStore.multiplier > 0 && !timeStore.scrubActive ? timeStore.multiplier : 1;
    const launch = { config: this.config, ...this.flown, link: this.flightLink, invitedAt: this.invitedAt, clock: this.savedClock };
    if (keepFlight(this.sim, launch, speed, this.firstSavePending)) this.firstSavePending = false;
  }

  /** Take over Roman. */
  flyRoman(sim?: Parameters<typeof romanStore.fly>[0], restored = false) {
    if (!this.isFlagship || this.phase === 'off' || (this.phase !== 'build' && !sim)) return;
    if (!romanStore.fly(sim, restored)) return;
    this.earned = null;
    this.phase = 'ops';
  }

  /** The flagship's frame: its own rules, on this clock. */
  private tickRoman(unix: number) {
    const alert = romanStore.sim?.alert;
    const ended = romanStore.tick(unix);
    const sim = romanStore.sim;
    // Whatever just happened is in the window: bring it back if it was closed.
    if (sim && sim.alert !== alert && !uiStore.isMobile) this.revealWindow();
    if (ended || (sim?.outcome && this.phase === 'ops')) this.endRoman();
  }
  private endRoman() {
    const sim = romanStore.sim!;
    this.phase = 'over';
    timeStore.paused = true;
    this.earned = sim.outcome === 'won' ? this.recordWin(this.scenario, sim.score) : flagshipLossPay(sim.milestones);
    if (this.earned) programStore.earn(this.earned);
  }

  private saveWins(saved: ReturnType<typeof readProgress>, wins: Record<string, number>) {
    this.wins = wins;
    this.pendingWins = saved === undefined || !writeProgress(WINS_KEY, wins);
    programStore.resolveFirstWins(saved, !this.pendingWins);
  }

  private recordWin(sc: Scenario, score: number) {
    // A different tab may have finished a mission since this one launched.
    const saved = readProgress(WINS_KEY);
    const wins = savedWins(saved, this.wins), best = wins[sc.id];
    if (better(sc, score, best)) wins[sc.id] = score;
    this.saveWins(saved, wins);
    const pay = winPay(sc, score, best == null);
    if (best != null || !this.pendingWins) return pay;
    const extra = pay.total - winPay(sc, score, false).total;
    return { ...pay, pendingFirst: { id: sc.id, extra } };
  }

  restart() { this.toBuild(); }

  setSpeed(m: number) {
    timeStore.cancelMotion();
    this.motionRevision = timeStore.motionRevision;
    this.jump = null;
    this.back = null;
    this.speed = m;
    timeStore.multiplier = m;
    timeStore.paused = false;
  }

  /**
   * A stop the game made: the speed the player had, to go back to once they have
   * decided (an order sent), or have had time to read it when there is nothing
   * to decide. `at` is when, in real ms; null while it waits for them.
   */
  private back: { speed: number; at: number | null } | null = null;
  /** The player has decided: go on shortly, leaving a moment for a second order. */
  private decided() { if (this.back) this.back.at = performance.now() + DECIDED * 1000; }
  private goBack() {
    const b = this.back;
    if (!b) return;
    // Still jumping there. Otherwise, a clock touched since is the player's.
    if (this.jump && timeStore.warping) return;
    if (timeStore.warping || timeStore.paused || timeStore.scrubActive || timeStore.multiplier !== 1) { this.back = null; return; }
    if (b.at != null && performance.now() >= b.at && !this.jumpHeld) this.setSpeed(b.speed);
  }

  /** The tracker can look into the past. The satellite only flies forward. */
  get behind() { return !!this.snap && this.snap.t - epochToUnix(timeStore.epoch) > 2; }
  private motionRevision = 0;
  private checkClock() {
    if (this.motionRevision !== timeStore.motionRevision || timeStore.paused) {
      this.jump = this.back = null;
      this.motionRevision = timeStore.motionRevision;
    }
  }

  /** An order takes effect on the current pass, even halfway through a jump. */
  private stopForOrder(sim: Sim) {
    this.checkClock();
    if (timeStore.warping || this.jump || this.behind || timeStore.scrubActive) {
      timeStore.cancelMotion();
      this.motionRevision = timeStore.motionRevision;
      timeStore.epoch = unixToEpoch(sim.t);
      if (timeStore.multiplier <= 0) timeStore.multiplier = 1;
    }
    this.jump = null;
  }
  order(kind: OrderKind) {
    if (!this.sim || this.phase !== 'ops') return;
    this.stopForOrder(this.sim);
    this.sim.order(kind);
    this.decided();
    this.publish(true);
  }
  /** Give up the mission under way and plan a new one. */
  abandon() { if (this.phase !== 'choose' && (this.inFlight || this.phase === 'over')) this.toBuild(); }
  cancelOrder(i: number) {
    if (!this.sim || this.phase !== 'ops') return;
    this.stopForOrder(this.sim);
    this.sim.cancel(i);
    this.publish(true);
  }
  /** Queue the burns that take LOOKOUT-1 to a height (the plan's, or the target's). */
  goTo(altKm: number) {
    const sim = this.sim;
    if (!sim || this.phase !== 'ops') return;
    this.stopForOrder(sim);
    for (const b of burnsBetween(sim.orbit.altKm, altKm, sim.r)) for (let i = 0; i < b.n; i++) sim.order(b.kind);
    this.decided();
    this.publish(true);
  }

  /** Take a course: the burn that leads to a height, in place of any burns queued. Holding takes them off. */
  setCourse(altKm: number) {
    const sim = this.sim;
    if (!sim || this.phase !== 'ops') return;
    sim.orders = sim.orders.filter((o) => o.kind === 'shutter-close' || o.kind === 'shutter-open');
    this.goTo(altKm);
  }

  /**
   * The jump under way: where it is going, how long the whole of it was in game
   * seconds, and, while it rests on a picture, when that rest is over.
   */
  private jump: { sim: Sim; to: number; span: number; restUntil: number | null } | null = null;
  /** Set by the app while something it is showing (a close-up) should finish before a resting jump goes on. */
  jumpHeld = false;

  /** Carry on with a jump that rested on a picture; the shorter what is left, the quicker. */
  private resumeJump(sim: Sim) {
    const j = this.jump!;
    j.restUntil = null;
    const left = Math.max(0, j.to - sim.t);
    timeStore.warpToEpoch(unixToEpoch(j.to), Math.max(0.9, JUMP * Math.min(1, left / j.span)));
    this.motionRevision = timeStore.motionRevision;
  }

  /** Jump to the next thing that happens, or the next decision. It rests on each picture taken on the way; pressed again there, it goes on. */
  skip() {
    const sim = this.sim;
    if (!sim || this.phase !== 'ops' || timeStore.warping) return;
    this.checkClock();
    if (sim.t - epochToUnix(timeStore.epoch) > 2) {
      this.setSpeed(1);
      timeStore.epoch = unixToEpoch(sim.t);
      this.publish(true);
      return;
    }
    if (this.jump?.sim === sim && this.jump.restUntil != null) { this.resumeJump(sim); return; }
    // A few seconds past it, so what happens there happens before the warp ends.
    const target = Math.min(sim.nextStop(this.windowsFor(sim)), sim.deadline) + 10;
    // Arrive at 1x: there is something to decide, and a pass lasts minutes.
    const speed = Math.max(60, timeStore.multiplier, this.back?.speed ?? 0);
    this.setSpeed(1);
    this.back = { speed, at: null };
    this.jump = { sim, to: target, span: Math.max(1, target - sim.t), restUntil: null };
    timeStore.warpToEpoch(unixToEpoch(target), JUMP);
    this.motionRevision = timeStore.motionRevision;
  }

  /** Called by the app every frame with its clock. */
  tick(unix: number) {
    if (this.isFlagship) { if (this.phase === 'ops') this.tickRoman(unix); return; }
    const sim = this.sim;
    if (!sim || this.phase !== 'ops') return;
    const changed = this.motionRevision !== timeStore.motionRevision;
    this.checkClock();
    if (timeStore.paused) {
      if (changed || this.snap?.t !== sim.t) this.publish(true);
      return;
    }
    if (this.jump?.restUntil != null) {
      // Someone took the clock while the jump was resting: it is theirs.
      if (timeStore.warping || timeStore.paused || timeStore.scrubActive || timeStore.multiplier !== 1) this.jump = null;
      else if (performance.now() >= this.jump.restUntil && !this.jumpHeld) this.resumeJump(sim);
    }
    this.goBack();
    const alert = sim.alert, shots = sim.shots, queued = sim.orders.length;
    // Stop at the moment something needs reading, however fast the clock was running. A frame also ends
    // at each picture, so the globe always gets to draw it; at speed, the next frame catches up.
    let guard = 0;
    while (sim.t < unix && sim.alert === alert && sim.shots === shots && !sim.outcome && guard++ < 4000) sim.advanceTo(Math.min(unix, sim.t + 10));
    if (sim.alert !== alert || sim.outcome) {
      // Stopped again before going back: still the speed from before the first stop.
      const speed = Math.max(timeStore.warping ? 0 : timeStore.multiplier, this.back?.speed ?? 0);
      timeStore.epoch = unixToEpoch(sim.t);
      this.setSpeed(1);
      // Good news on an imaging mission asks for nothing; the rest waits for a decision.
      if (speed > 1 && !sim.outcome) this.back = { speed, at: !sim.rv && sim.log[sim.log.length - 1]?.tone === 'good' ? performance.now() + READ * 1000 : null };
      this.focus++;
      // Whatever just happened is in the Mission window: bring it back if it was closed.
      if (!uiStore.isMobile) this.revealWindow();
      if (sim.outcome) {
        if (!this.firstSavePending) forgetFlight();
        this.phase = 'over';
        timeStore.paused = true;
      }
      if (sim.outcome === 'won') {
        const id = sim.scenario.id, took = sim.t - sim.t0;
        this.lastWin = { id, t0: Math.round(sim.t0), took, fair: this.fair, invitedAt: this.invitedAt };
        this.earned = this.recordWin(sim.scenario, took);
      }
      if (sim.outcome) {
        if (sim.outcome !== 'won') this.earned = lossPay(sim.rv ? 0 : sim.home);
        if (this.earned) programStore.earn(this.earned);
      }
      this.publish(true);
      this.sync();
      return;
    }
    // The last frame of a warp can span both a photo and its downlink.
    // Keep the jump until the sim has also flown that frame.
    if (sim.shots !== shots && this.jump) {
      // A picture on the way: rest here with the globe turned to it, then go on.
      timeStore.cancelMotion();
      this.motionRevision = timeStore.motionRevision;
      timeStore.epoch = unixToEpoch(sim.t);
      this.jump.restUntil = performance.now() + SHOT_REST * 1000;
      this.focus++;
      this.publish(true);
      this.sync();
      return;
    }
    if (!timeStore.warping && this.jump?.restUntil == null) this.jump = null;
    this.publish(sim.shots !== shots || sim.orders.length !== queued);
    this.sync();
  }

  /**
   * The windows ahead, far enough to span the longest wait between contacts.
   * They change only when an orbit or the list of sites still to get does, so
   * they are reflown on those changes and every two minutes of game time.
   */
  private windowsFor(sim: Sim): Window[] {
    const key = `${sim.rev}|${sim.home}|${sim.stored.length}|${sim.inspector.mode}`;
    const c = this.winCache;
    if (c && c.sim === sim && c.key === key && sim.t >= c.t && sim.t - c.t < 120) return c.list;
    const list = sim.lookahead(16, 30);
    this.winCache = { sim, key, t: sim.t, list };
    return list;
  }

  /** A win paid something more (the daily's bonus): bank it, and add it to the result if that is still showing. */
  bonus(what: string, pay: number, day: string) {
    if (!programStore.earn(total([{ what, pay }]), day)) return;
    if (this.phase === 'over' && this.earned) this.earned = total([...this.earned.lines, { what, pay }]);
  }

  private courseCache: { sim: Sim; key: string; t: number; list: (Course | null)[] } | null = null;
  /**
   * The courses from here. Each flies the rest of the mission, so they are not
   * worked out while the clock is jumping, and an hourly refresh does one at a
   * time; they change only when the orbit, the pictures or a missed pass does.
   */
  private coursesFor(sim: Sim): Course[] {
    if (sim.rv || sim.outcome) return [];
    const heights = sim.courseHeights();
    const key = `${sim.rev}|${sim.home}|${sim.stored.length}|${sim.hits}|${heights.join()}`;
    let c = this.courseCache!;
    if (!c || c.sim !== sim || c.key !== key) c = this.courseCache = { sim, key, t: sim.t, list: heights.map(() => null) };
    else if (sim.t - c.t > 3600 && !timeStore.warping) c = this.courseCache = { sim, key, t: sim.t, list: [...c.list] };
    const ready = () => c.list.every((x) => x) ? sim.bestCourses(c.list as Course[]) : [];
    if (timeStore.warping) return ready();
    // The game has just stopped, or a burn just landed: the choices are there at once, or a quick player presses past them.
    if (c.list.some((x) => !x)) { c.list = c.list.map((x, j) => x ?? sim.outlook(heights[j])); return ready(); }
    // The next one to work out again: one from before the last refresh.
    const from = c.t;
    const i = c.list.findIndex((x) => x!.asOf < from);
    if (i >= 0) c.list = c.list.map((x, j) => (j === i ? sim.outlook(heights[i]) : x));
    return ready();
  }

  private publish(force: boolean, save = force) {
    const sim = this.sim;
    if (!sim) return;
    if (save) this.keep();
    const now = performance.now();
    if (!force && now - this.lastSnap < 200) return;
    this.lastSnap = now;
    const windows = this.windowsFor(sim);
    const next = (kind: Window['kind']) => {
      const w = windows.find((x) => x.kind === kind && x.end > sim.t);
      return w ? { name: w.name, at: w.start } : null;
    };
    const ins = sim.inspector;
    this.snap = {
      t: sim.t,
      elapsed: sim.t - sim.t0,
      left: Math.max(0, sim.deadline - sim.t),
      home: sim.home,
      stored: [...sim.stored],
      sites: SITES.map((s) => ({ id: s.id, name: s.name, note: s.note ?? '', state: sim.sites[s.id] })),
      altKm: sim.orbit.altKm,
      dv: sim.dv,
      hits: sim.hits,
      shutterOpen: sim.shutterOpen,
      orders: [...sim.orders],
      contact: sim.contact?.name ?? null,
      jammed: sim.jammedBy?.name ?? null,
      nextContact: next('contact'),
      inspector: sim.inspectorActive ? {
        mode: ins.mode, rangeKm: ins.rangeKm, closing: ins.closing, eta: sim.inspectorEta(), seen: ins.seen, chasesLeft: ins.chasesLeft,
        nextContact: next('hostile'), retask: ins.retask,
      } : null,
      log: sim.log.filter((l) => l.tone !== 'quiet').slice(-4),
      windows,
      outcome: sim.outcome,
      courses: this.coursesFor(sim),
      heading: sim.orders.reduce((a, o) => a + (o.kind === 'raise' ? sim.r.burnKm : o.kind === 'lower' ? -sim.r.burnKm : 0), sim.orbit.altKm),
      rv: sim.rv ? (() => {
        // After the last rendezvous, the one just met.
        const rv = sim.rv!, targets = sim.scenario.targets ?? [], tgt = sim.target ?? targets[targets.length - 1];
        return {
          name: tgt.name, norad: tgt.norad, idx: Math.min(rv.idx, targets.length - 1), total: targets.length, rangeKm: rv.rangeKm, gapDeg: rv.gapDeg,
          closingDegMin: sim.closingRate * 60, altKm: (sim.targetOrbit ?? rv.orbits[rv.orbits.length - 1]).altKm, carrying: rv.carrying,
          evades: sim.scenario.evade ? rv.evades : null,
          // With orders already queued, the plan is whatever they do.
          plan: sim.orders.length ? null : sim.plan(windows),
          others: sim.orders.length ? [] : sim.plans(windows).slice(1),
          targets: targets.map((x, i) => ({ name: x.name, norad: x.norad, state: (i < rv.idx ? 'done' : i === rv.idx ? 'next' : 'later') as 'done' | 'next' | 'later' })),
        };
      })() : null,
    };
  }
}

export const gameStore = new GameStore();
export { RULES, SCENARIOS, MISSIONS, STATIONS, SITES, medalFor };
