/**
 * Command, the game: what the HUD reads and the buttons call.
 *
 * The rules live in `game/sim.ts`. This store owns one running `Sim`, drives
 * it from the app's clock, and publishes a snapshot a few times a second.
 */
import { Sim, forecast, launchOrbit, RULES, STATIONS, SITES, type Config, type Env, type Forecast, type LogEntry, type Order, type OrderKind, type Orbit, type Outcome, type SiteState, type Window, type InspectorMode } from '../game/sim';
import { epochToGmst, epochToUnix, unixToEpoch } from '../astro/epoch';
import { sunDirectionECI } from '../astro/sun-core';
import { timeStore } from './time.svelte';

const D2R = Math.PI / 180;

/** The game runs on the app's own Earth turn and Sun, so what it computes is what the globe shows. */
export const appEnv: Env = {
  gmst: (unix) => epochToGmst(unixToEpoch(unix)) * D2R,
  sun: (unix) => sunDirectionECI(unixToEpoch(unix)),
};

/** Swap the path without a reload, dropping the `?command` that may have opened the game. */
function setPath(path: string) {
  try {
    const q = new URLSearchParams(location.search);
    q.delete('command');
    const search = q.toString();
    if (location.pathname !== path || location.search.includes('command')) history.replaceState(history.state, '', path + (search ? `?${search}` : '') + location.hash);
  } catch { /* no history API: the link just stays as it was */ }
}

export const SHARE_URL = 'https://orbital-works.vercel.app/command';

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
  nextContact: { name: string; at: number } | null;
  inspector: { mode: InspectorMode; rangeKm: number; closing: boolean; eta: number | null; seen: number; nextContact: { name: string; at: number } | null; retask: boolean } | null;
  log: LogEntry[];
  windows: Window[];
  outcome: Outcome;
}

class GameStore {
  phase = $state<Phase>('off');
  // The build.
  altKm = $state(550);
  incDeg = $state(75);
  stations = $state<string[]>(['svalbard', 'awarua']);
  buildT0 = $state(0);
  forecast = $state<Forecast | null>(null);
  // The mission.
  snap = $state<Snapshot | null>(null);
  speed = $state<number>(60);

  /** The running game, for the 3D layer. Not reactive: read it every frame. */
  sim: Sim | null = null;
  /** Counts up when the globe should turn to the satellite: at launch, and when something happens to it. */
  focus = 0;
  private lastSnap = 0;
  private forecastTimer = 0;
  private savedClock: { multiplier: number; paused: boolean } | null = null;
  private winCache: { sim: Sim; key: string; t: number; list: Window[] } | null = null;

  get config(): Config { return { altKm: this.altKm, incDeg: this.incDeg, stations: [...this.stations] }; }
  /** The orbit the build would launch into, for the globe's preview. */
  get previewOrbit(): Orbit | null { return this.phase === 'build' ? launchOrbit(this.altKm, this.incDeg, this.buildT0, appEnv) : null; }

  open() {
    if (this.phase !== 'off') return;
    this.savedClock = { multiplier: timeStore.multiplier, paused: timeStore.paused };
    this.toBuild();
    // The address bar carries the game, so it can be copied and sent as it is.
    setPath('/command');
  }

  private toBuild() {
    this.sim = null;
    this.snap = null;
    // Hold the clock while building, so the forecast is for the moment of launch.
    timeStore.paused = true;
    this.buildT0 = epochToUnix(timeStore.epoch);
    this.phase = 'build';
    this.refreshForecast();
  }

  close() {
    this.phase = 'off';
    this.sim = null;
    this.snap = null;
    if (this.savedClock) { timeStore.multiplier = this.savedClock.multiplier; timeStore.paused = this.savedClock.paused; }
    this.savedClock = null;
    setPath('/');
  }

  setBuild(patch: { altKm?: number; incDeg?: number }) {
    if (patch.altKm != null) this.altKm = patch.altKm;
    if (patch.incDeg != null) this.incDeg = patch.incDeg;
    // The forecast flies the whole mission: wait for the slider to rest.
    clearTimeout(this.forecastTimer);
    this.forecastTimer = window.setTimeout(() => this.refreshForecast(), 90);
  }

  toggleStation(id: string) {
    if (this.stations.includes(id)) this.stations = this.stations.filter((s) => s !== id);
    else if (this.stations.length < 2) this.stations = [...this.stations, id];
    else this.stations = [this.stations[1], id];
    this.refreshForecast();
  }

  private refreshForecast() {
    this.forecast = this.stations.length ? forecast(this.config, this.buildT0, appEnv) : null;
  }

  launch() {
    if (this.phase !== 'build' || this.stations.length === 0) return;
    this.sim = new Sim(this.config, this.buildT0, appEnv);
    this.phase = 'ops';
    this.focus++;
    this.setSpeed(60);
    this.publish(true);
  }

  restart() { this.toBuild(); }

  setSpeed(m: number) {
    this.speed = m;
    timeStore.multiplier = m;
    timeStore.paused = false;
  }

  order(kind: OrderKind) { this.sim?.order(kind); this.publish(true); }
  cancelOrder(i: number) { this.sim?.cancel(i); this.publish(true); }

  /** Jump to just before the next thing worth watching. */
  skip() {
    const sim = this.sim;
    if (!sim || this.phase !== 'ops' || timeStore.warping) return;
    const now = sim.t;
    let target = Infinity;
    // Only windows where something can happen: every contact; a lit site the camera
    // can still shoot; one of their ships when the inspector is waiting on orders.
    const counts = (w: Window) => w.kind === 'contact'
      || (w.kind === 'site' && sim.shutterOpen && sim.stored.length < RULES.memory)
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
      if (sim.outcome) { this.phase = 'over'; timeStore.paused = true; }
      this.publish(true);
      return;
    }
    this.publish(false);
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
      nextContact: next('contact'),
      inspector: sim.inspectorActive ? {
        mode: ins.mode, rangeKm: ins.rangeKm, closing: ins.closing, eta: sim.inspectorEta(), seen: ins.seen,
        nextContact: next('hostile'), retask: ins.retask,
      } : null,
      log: sim.log.filter((l) => l.tone !== 'quiet').slice(-4),
      windows,
      outcome: sim.outcome,
    };
  }
}

export const gameStore = new GameStore();
export { RULES, STATIONS, SITES };
