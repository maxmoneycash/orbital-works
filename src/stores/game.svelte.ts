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
import { Sim, forecast, launchOrbit, orbitOmm, targetOrbit, burnsBetween, medalFor, RULES, SCENARIOS, STATIONS, SITES, HOSTILE_STATIONS, type Rules, type Scenario, type RvPlan, type Config, type Env, type Forecast, type LogEntry, type Order, type OrderKind, type Orbit, type Outcome, type SiteState, type Window, type InspectorMode } from '../game/sim';
import { epochToGmst, epochToUnix, unixToEpoch } from '../astro/epoch';
import { sunDirectionECI } from '../astro/sun-core';
import { parseOMM } from '../astro/propagator';
import type { Marker, Satellite } from '../types';
import { timeStore } from './time.svelte';
import { uiStore } from './ui.svelte';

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
  const stations = (q.get('st') ?? '').split(',').filter((s) => STATIONS.some((x) => x.id === s));
  return { id, altKm: num('alt', 400, 800), incDeg: num('inc', 30, 98), stations: stations.length ? stations : undefined, t: num('t', 1.5e9, 4e9) };
}

export const SHARE_URL = 'https://orbital-works.vercel.app/command';

function savedOpen(): boolean {
  try { return localStorage.getItem('orbital_command_open') !== 'false'; } catch { return true; }
}

/** Imaging builds the game tries at each launch moment, to start the player from one that forecasts a win. */
const BUILD_PRESETS: Config[] = [
  { altKm: 550, incDeg: 75, stations: ['svalbard', 'awarua'] },
  { altKm: 700, incDeg: 98, stations: ['svalbard', 'punta'] },
  { altKm: 650, incDeg: 85, stations: ['inuvik', 'awarua'] },
  { altKm: 600, incDeg: 98, stations: ['svalbard', 'awarua'] },
  { altKm: 650, incDeg: 75, stations: ['svalbard', 'punta'] },
  { altKm: 700, incDeg: 85, stations: ['inuvik', 'punta'] },
];

function readByStarship(): boolean {
  try {
    const saved = localStorage.getItem('orbital_command_starship');
    if (saved != null) return saved === 'true';
  } catch { /* no storage */ }
  return !(typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches);
}
const WINS_KEY = 'orbital_command_wins';
/** Each mission won, with the fastest time to win it in seconds. */
function savedWins(): Record<string, number> {
  try { const v = JSON.parse(localStorage.getItem(WINS_KEY) || '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}

export type Phase = 'off' | 'build' | 'ops' | 'over';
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
  /** A rendezvous: the target, how far, how fast it closes, and the plan from here. */
  rv: {
    name: string; norad: number; idx: number; total: number; rangeKm: number; gapDeg: number;
    closingDegMin: number; altKm: number; carrying: boolean; plan: RvPlan | null;
    /** An evading target: times it can still run, or null. */
    evades: number | null;
    targets: { name: string; norad: number; state: 'done' | 'next' | 'later' }[];
  } | null;
}

class GameStore {
  phase = $state<Phase>('off');
  /** The mission being planned or flown. */
  scenario = $state<Scenario>(SCENARIOS[0]);
  /** Missions won, and the fastest win of each, in seconds. */
  wins = $state<Record<string, number>>(savedWins());
  /** The last win: which mission, launched when, and how long it took (the career reads it for the daily). */
  lastWin = $state<{ id: string; t0: number; took: number } | null>(null);
  // The build.
  altKm = $state(550);
  incDeg = $state(75);
  stations = $state<string[]>(['svalbard', 'awarua']);
  buildT0 = $state(0);
  forecast = $state<Forecast | null>(null);
  // The mission.
  snap = $state<Snapshot | null>(null);
  speed = $state<number>(60);

  /** The Command window, on wide screens (phones use the sheet): open on a first visit, then as it was left. */
  windowOpen = $state(savedOpen());

  /** The running game. Not reactive: read it every frame. */
  sim: Sim | null = null;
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
  private savedClock: { multiplier: number; paused: boolean } | null = null;
  private winCache: { sim: Sim; key: string; t: number; list: Window[] } | null = null;

  get config(): Config { return { altKm: this.altKm, incDeg: this.buildIncDeg, stations: [...this.stations] }; }
  /** This mission's rules. */
  get rules(): Rules { return this.sim?.r ?? { ...RULES, ...this.scenario.rules }; }
  /** Ground stations this mission allows. */
  get stationLimit() { return this.scenario.stations ?? 2; }
  get isRendezvous() { return this.scenario.kind === 'rendezvous'; }
  /** The plane the build launches into: the mission's, for a rendezvous. */
  get buildIncDeg() { return this.isRendezvous ? this.scenario.incDeg ?? this.incDeg : this.incDeg; }

  /** Open the Command window; with no mission under way, start planning one (the first, or the one named). */
  open(id?: string) {
    this.windowOpen = true;
    if (uiStore.isMobile) uiStore.openMobileSheet('command');
    if (this.phase === 'build' && id && id !== this.scenario.id) this.pick(id);
    if (this.phase !== 'off') return;
    if (id) this.pick(id);
    this.savedClock = { multiplier: timeStore.multiplier, paused: timeStore.paused };
    this.toBuild();
    // The address bar carries the game, so it can be copied and sent as it is.
    setPath('/command');
  }

  /** The window was closed: a build or a finished mission ends with it; a mission under way keeps flying. */
  windowClosed() {
    this.windowOpen = false;
    if (this.phase === 'build' || this.phase === 'over') this.close();
  }

  private toBuild() {
    this.sim = null;
    this.snap = null;
    // A challenge, flown again or abandoned and re-planned, keeps its launch moment.
    if (this.challengeT != null && this.challenged === this.scenario.id) {
      if (timeStore.warping) timeStore.togglePause(); // cancels the warp
      timeStore.epoch = unixToEpoch(this.challengeT);
    }
    // Hold the clock while building, so the forecast is for the moment of launch.
    timeStore.paused = true;
    this.buildT0 = epochToUnix(timeStore.epoch);
    this.phase = 'build';
    this.refreshForecast();
    this.suggestBuild();
    this.sync();
    this.focus++;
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
    if (this.tuned || this.isRendezvous || !this.forecast) return;
    const token = ++this.suggestToken, n = this.stationLimit;
    const seen = new Set([JSON.stringify(this.config)]);
    const presets = BUILD_PRESETS.map((c) => ({ ...c, stations: c.stations.slice(0, n) })).filter((c) => {
      const k = JSON.stringify(c);
      return !seen.has(k) && !!seen.add(k);
    });
    let best = { cfg: this.config, f: this.forecast }, i = 0;
    const score = (f: Forecast) => f.sites.length * 1e5 - f.longestGapMin;
    const next = () => {
      if (token !== this.suggestToken || this.tuned || this.phase !== 'build') return;
      if (i < presets.length) {
        const cfg = presets[i++], f = forecast(cfg, this.buildT0, appEnv, this.scenario);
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
    };
    setTimeout(next, 0);
  }

  /** End the game: its satellites leave the catalogue and its markers come off the globe. */
  close() {
    if (this.phase === 'off') return;
    this.phase = 'off';
    this.tuned = false;
    this.sim = null;
    this.snap = null;
    if (this.savedClock) { timeStore.multiplier = this.savedClock.multiplier; timeStore.paused = this.savedClock.paused; }
    this.savedClock = null;
    if (this.challengeTime) { this.challengeTime = false; timeStore.jumpToNow(); }
    this.challenged = null;
    this.challengeT = null;
    this.sync();
    setPath('/');
  }

  /**
   * Open a challenge from a link: its mission, its build, and the clock set to
   * the moment it launched, so the same sky is flown again. A link opens any
   * mission, locked or not: it is an invitation.
   */
  openChallenge(c: Challenge) {
    const prior = this.savedClock ?? { multiplier: timeStore.multiplier, paused: timeStore.paused };
    // Ending a mission under way here must not start a jump back to now: the clock is about to be set.
    if (this.phase === 'ops' || this.phase === 'over') { this.challengeTime = false; this.close(); }
    if (timeStore.warping) timeStore.togglePause(); // cancels the warp
    if (c.t) { timeStore.paused = true; timeStore.epoch = unixToEpoch(c.t); this.challengeTime = true; }
    this.challenged = c.id;
    this.challengeT = c.t ?? null;
    // Planning already: change mission and plan again at the challenge's moment. Otherwise start planning.
    if (this.phase === 'build') { this.pick(c.id); this.toBuild(); this.windowOpen = true; if (uiStore.isMobile) uiStore.openMobileSheet('command'); }
    else this.open(c.id);
    // Leaving the game gives back the clock as it was before the link moved it.
    this.savedClock = prior;
    if (c.altKm) this.altKm = Math.round(c.altKm / 25) * 25;
    if (c.incDeg) this.incDeg = Math.round(c.incDeg);
    if (c.stations) this.stations = c.stations.slice(0, this.stationLimit);
    if (c.altKm || c.incDeg || c.stations) this.tuned = true;
    this.refreshForecast();
    // The address bar keeps the challenge, so a reload flies the same one.
    try { history.replaceState(history.state, '', this.challengeUrl().replace(/^https?:\/\/[^/]+/, '')); } catch { /* no history API */ }
  }
  /** The mission a link invited this visitor to, which opens whatever their level. */
  challenged = $state<string | null>(null);
  /** A link moved the clock to its launch moment; leaving the game brings it back to now. */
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
    const sc = SCENARIOS.find((x) => x.id === id);
    if (!sc || this.phase === 'ops' || this.phase === 'over') return;
    if (sc.id !== this.scenario.id) this.tuned = false;
    this.scenario = sc;
    if (this.stations.length > this.stationLimit) this.stations = this.stations.slice(0, this.stationLimit);
    if (this.phase === 'build') { this.refreshForecast(); this.suggestBuild(); }
  }

  setBuild(patch: { altKm?: number; incDeg?: number }) {
    this.tuned = true;
    if (patch.altKm != null) this.altKm = patch.altKm;
    if (patch.incDeg != null) this.incDeg = patch.incDeg;
    // The forecast flies the whole mission: wait for the slider to rest.
    clearTimeout(this.forecastTimer);
    this.forecastTimer = window.setTimeout(() => this.refreshForecast(), 90);
  }

  toggleStation(id: string) {
    this.tuned = true;
    if (this.stations.includes(id)) this.stations = this.stations.filter((s) => s !== id);
    else if (this.stations.length < this.stationLimit) this.stations = [...this.stations, id];
    else this.stations = [...this.stations.slice(1), id];
    this.refreshForecast();
  }

  private refreshForecast() {
    this.forecast = this.stations.length ? forecast(this.config, this.buildT0, appEnv, this.scenario) : null;
    this.sync();
  }

  /** Bring the catalogue entries and markers up to date, when anything they show has changed. */
  private sync() {
    const sim = this.sim, phase = this.phase;
    // Satellites: the planned orbit while building, then whatever is flying.
    const satsKey = phase === 'off' ? ''
      : phase === 'build' ? `b|${this.scenario.id}|${this.altKm}|${this.buildIncDeg}|${this.buildT0}`
      : sim ? `s|${sim.rev}|${sim.inspectorActive}|${sim.rv?.idx}` : '';
    if (satsKey !== this.satsKey) {
      this.satsKey = satsKey;
      const list: Satellite[] = [];
      const add = (o: Orbit, name: string, norad: number) => { const s = parseOMM(orbitOmm(o, name, norad)); if (s) list.push(s); };
      if (phase === 'build') {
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
      const on = phase !== 'off';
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
    try { localStorage.setItem('orbital_command_starship', String(on)); } catch { /* not kept */ }
  }

  launch() {
    if (this.phase !== 'build' || this.stations.length === 0) return;
    this.sim = new Sim(this.config, this.buildT0, appEnv, true, this.scenario);
    this.phase = 'ops';
    this.releaseCamera = true;
    this.focus++;
    this.setSpeed(60);
    this.publish(true);
    this.sync();
  }

  restart() { this.toBuild(); }

  setSpeed(m: number) {
    this.speed = m;
    timeStore.multiplier = m;
    timeStore.paused = false;
  }

  order(kind: OrderKind) { this.sim?.order(kind); this.publish(true); }
  /** Give up the mission under way and plan a new one. */
  abandon() { if (this.phase === 'ops' || this.phase === 'over') this.toBuild(); }
  cancelOrder(i: number) { this.sim?.cancel(i); this.publish(true); }
  /** Queue the burns that take LOOKOUT-1 to a height (the plan's, or the target's). */
  goTo(altKm: number) {
    const sim = this.sim;
    if (!sim || this.phase !== 'ops') return;
    for (const b of burnsBetween(sim.orbit.altKm, altKm, sim.r)) for (let i = 0; i < b.n; i++) sim.order(b.kind);
    this.publish(true);
  }

  /** Jump to just before the next thing worth watching. */
  skip() {
    const sim = this.sim;
    if (!sim || this.phase !== 'ops' || timeStore.warping) return;
    const now = sim.t;
    let target = Infinity;
    // Only windows where something can happen: every contact; a lit site the camera
    // can still shoot; one of their ships when the inspector is waiting on orders.
    const counts = (w: Window) => w.kind === 'contact'
      || (w.kind === 'site' && sim.shutterOpen && sim.stored.length < sim.r.memory)
      || (w.kind === 'hostile' && sim.inspector.retask);
    for (const w of this.windowsFor(sim)) if (w.start > now + 90 && counts(w)) { target = w.start; break; }
    const eta = sim.inspectorEta();
    if (eta != null && eta > now + 90) target = Math.min(target, eta);
    if (!isFinite(target)) target = now + 1800;
    target = Math.min(target - 20, sim.deadline);
    timeStore.paused = false;
    timeStore.warpToEpoch(unixToEpoch(target), 2.2);
  }

  /** Called by the app every frame with its clock. */
  tick(unix: number) {
    const sim = this.sim;
    if (!sim || this.phase !== 'ops') return;
    const alert = sim.alert;
    // Stop at the moment something needs reading, however fast the clock was running.
    let guard = 0;
    while (sim.t < unix && sim.alert === alert && !sim.outcome && guard++ < 4000) sim.advanceTo(Math.min(unix, sim.t + 10));
    if (sim.alert !== alert || sim.outcome) {
      if (timeStore.warping) timeStore.togglePause(); // cancels the warp
      timeStore.epoch = unixToEpoch(sim.t);
      this.setSpeed(1);
      this.focus++;
      // Whatever just happened is in the Mission window: bring it back if it was closed.
      if (!uiStore.isMobile) this.windowOpen = true;
      if (sim.outcome) { this.phase = 'over'; timeStore.paused = true; }
      if (sim.outcome === 'won') {
        const id = sim.scenario.id, took = sim.t - sim.t0;
        this.lastWin = { id, t0: Math.round(sim.t0), took };
        if (!(this.wins[id] <= took)) {
          this.wins = { ...this.wins, [id]: took };
          try { localStorage.setItem(WINS_KEY, JSON.stringify(this.wins)); } catch { /* private window */ }
        }
      }
      this.publish(true);
      this.sync();
      return;
    }
    this.publish(false);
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

  private publish(force: boolean) {
    const sim = this.sim;
    if (!sim) return;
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
      rv: sim.rv ? (() => {
        // After the last rendezvous, the one just met.
        const rv = sim.rv!, targets = sim.scenario.targets ?? [], tgt = sim.target ?? targets[targets.length - 1];
        return {
          name: tgt.name, norad: tgt.norad, idx: Math.min(rv.idx, targets.length - 1), total: targets.length, rangeKm: rv.rangeKm, gapDeg: rv.gapDeg,
          closingDegMin: sim.closingRate * 60, altKm: (sim.targetOrbit ?? rv.orbits[rv.orbits.length - 1]).altKm, carrying: rv.carrying,
          evades: sim.scenario.evade ? rv.evades : null,
          // With orders already queued, the plan is whatever they do.
          plan: sim.orders.length ? null : sim.plan(windows),
          targets: targets.map((x, i) => ({ name: x.name, norad: x.norad, state: (i < rv.idx ? 'done' : i === rv.idx ? 'next' : 'later') as 'done' | 'next' | 'later' })),
        };
      })() : null,
    };
  }
}

export const gameStore = new GameStore();
export { RULES, SCENARIOS, STATIONS, SITES, medalFor };
