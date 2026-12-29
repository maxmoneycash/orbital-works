/**
 * The Roman mission, run on the tracker's clock. The rules are in
 * `game/roman.ts`; this owns one flight, drives it from the app's clock,
 * publishes a snapshot for the Command window, and keeps the clock to give
 * back. `game.svelte.ts` decides when it starts and ends.
 */
import { loadDeepSpace, wayOut, type DeepSpace } from '../roman/ephem';
import { epochToUnix, getCurrentRealTimeEpoch, unixToEpoch } from '../astro/epoch';
import { FIELDS, PARTS, ROMAN, ROMAN_START, RomanSim, type PartId, type RomanLog, type RomanOutcome, type RomanSky, type SafeId } from '../game/roman';
import { forgetFlight, ROMAN_KEY, writeFlight } from '../game/flight';
import { extendRoman, romanSky } from '../game/roman-track';
import { timeStore } from './time.svelte';

/** What the player is choosing about now: the window shows this stage's choices and nothing else. */
export type RomanStage = 'cruise' | 'safe' | 'arrive' | 'settle' | 'field' | 'aim' | 'shoot' | 'over';

export interface RomanSnap {
  t: number;
  day: number;
  stage: RomanStage;
  distKm: number;
  l2Km: number;
  simulated: boolean;
  dv: number;
  years: number;
  score: number;
  battery: number;
  optics: number;
  contact: string | null;
  /** Seconds to the next contact, while there is none; seconds of this one left, in safe mode. */
  next: number;
  passLeft: number;
  canOrder: boolean;
  parts: { id: PartId; name: string; done: boolean; moving: boolean; heating: number | null; p: number; heat: number }[];
  /** Something is moving and the clock is set to watch it. */
  watching: boolean;
  /** Nothing is worth sending: the next move is to fly on. */
  idle: boolean;
  /** Nothing else may be sent while something moves or burns. */
  busy: boolean;
  miss: number;
  sigma: number;
  direct: number;
  split: number;
  missLater: number;
  burn: { turning: boolean; done: number; dv: number } | null;
  safe: { radiation: number; dish: boolean; trackers: boolean; rebooting: number; job: { id: SafeId; left: number; p: number } | null; minutes: Record<SafeId, number>; hasDish: boolean } | null;
  insertion: { shown: number; done: number; on: boolean };
  fields: { id: string; name: string; note: string; sun: number }[];
  field: string | null;
  slew: number;
  wobble: number;
  shooting: boolean;
  expose: number;
  home: number;
  coverUp: boolean;
  outcome: RomanOutcome;
  /** Seconds the clock has been turned back behind the flight, which waits for it; 0 when they agree. */
  behind: number;
  log: RomanLog[];
}

/** How long a jump takes to watch, seconds: a short one is quick, a month is a voyage. */
const jumpTime = (sec: number) => Math.min(6.5, 1.8 + 1.15 * Math.log2(1 + sec / 86400));

/** Seconds behind that count as the clock having been turned back, not rounding. */
const BEHIND = 2;

export interface RomanResume {
  restore: ((sky: RomanSky) => RomanSim) | null;
  start: (sim: RomanSim) => void;
}

class RomanStore {
  /** The path Roman flies while this mission is on, for the globe; null when it is not. Not reactive. */
  track: DeepSpace | null = null;
  /** The mission has the clock and the camera, from planning until it is left. */
  active = $state(false);
  /** The sky has loaded, so it can fly. */
  ready = $state(false);
  failed = $state(false);
  snap = $state<RomanSnap | null>(null);
  /** The running flight. Not reactive: the globe reads it every frame. */
  sim: RomanSim | null = null;
  /** A jump under way is crossing this many seconds; 0 when there is none. */
  crossing = 0;
  /** Counts up when the globe should bring Roman back in shot. */
  focus = 0;
  private sky: RomanSky | null = null;
  private saved: { epoch: number; now: boolean } | null = null;
  private paced: number | null = null;
  private lastSnap = 0;
  private lastKept = 0;
  private firstSavePending = false;
  private preservePrevious = false;
  /** How the clock was running when the story took the screen; null when it has not. */
  private aside: { multiplier: number; paused: boolean } | null = null;

  /** Keep a returning flight intact until its trajectory is available, including across retries. */
  private pending = $state.raw<((sky: RomanSky) => void) | null>(null);
  get restoring() { return !!this.pending; }

  /** Check the tab's flight before asking for its trajectory. A plan or a
   * damaged save cannot compete with an interrupted LOOKOUT flight. */
  readFlight(text: string) {
    if (text === 'planning') return null;
    try { return RomanSim.prepareResume(text); }
    catch { return null; }
  }

  enter(resume: RomanResume | null = null) {
    // Entering from /earth can preview Roman without opening the tab's
    // saved flight. Browsing that plan must not replace or delete the save.
    if (!this.active && !this.pending) {
      const previous = !resume && this.kept;
      this.preservePrevious = !!previous && previous !== 'planning';
    }
    const restore = resume?.restore;
    this.pending = restore ? sky => resume.start(restore(sky)) : null;
    if (!this.pending) this.plan();
    return this.load();
  }

  private takeClock() {
    if (!this.active) this.saved = { epoch: timeStore.epoch, now: Math.abs(epochToUnix(timeStore.epoch) - epochToUnix(getCurrentRealTimeEpoch())) < 5 };
    this.active = true;
  }

  /** Take the clock to the moment Roman came free of the rocket. */
  private plan() {
    this.takeClock();
    this.track = this.flown;
    this.sim = null;
    this.snap = null;
    this.crossing = 0;
    this.paced = null;
    this.focus++;
    this.setClock(ROMAN_START);
    timeStore.paused = true;
    this.keep();
  }

  /** The Roman story has the screen: it is told on the clock as it was before the mission, and on the published path. */
  stepAside() {
    if (!this.active || this.aside) return;
    timeStore.cancelMotion();
    this.crossing = 0;
    this.aside = { multiplier: timeStore.multiplier, paused: timeStore.paused };
    this.giveBack();
    this.run(1);
  }
  /** The story is over: back to the flight, where it was left. */
  stepBack() {
    const was = this.aside;
    if (!was) return;
    this.aside = null;
    if (!this.active) return;
    this.setClock(this.sim?.t ?? ROMAN_START);
    timeStore.multiplier = was.multiplier;
    timeStore.paused = was.paused;
    this.focus++;
  }
  /** The path the globe should draw: none of the mission's while the story is told. */
  get path() { return this.aside ? null : this.track; }

  private giveBack() { if (this.saved) timeStore.epoch = this.saved.now ? getCurrentRealTimeEpoch() : this.saved.epoch; }

  /** Put the flight away in this tab; one not begun, or over, is kept as planning. */
  private keep() {
    this.lastKept = performance.now();
    try {
      const text = this.sim && !this.sim.outcome ? this.sim.pack() : 'planning';
      if (this.preservePrevious && text === 'planning') return;
      writeFlight(ROMAN_KEY, text, this.firstSavePending && text !== 'planning');
      this.firstSavePending = this.preservePrevious = false;
    } catch { /* no storage: a reload starts over */ }
  }
  /** What a reload interrupted: a flight, its planning, or nothing. */
  get kept(): string | null { try { return sessionStorage.getItem(ROMAN_KEY); } catch { return null; } }

  /** A jump can cover hours between periodic saves. Stop it before the
   * tab sleeps, leaving the story's own clock alone if it has the screen. */
  suspend() {
    if (!this.sim || this.sim.outcome) return;
    if (this.aside) this.aside.paused = true;
    else {
      timeStore.cancelMotion();
      timeStore.paused = true;
      this.crossing = 0;
      this.publish(true);
    }
    this.keep();
  }

  /** Give the clock back as it was: the present, if that is what it showed. */
  leave() {
    if (!this.active && !this.pending) return;
    this.pending = null;
    this.active = false;
    this.sim = null;
    this.snap = null;
    this.track = null;
    this.crossing = 0;
    timeStore.cancelMotion();
    this.giveBack();
    this.saved = this.aside = null;
    if (!this.preservePrevious) forgetFlight(ROMAN_KEY);
  }

  async load() {
    const pending = this.pending;
    this.failed = false;
    try {
      // The mission carries on by itself from the end of the way out, where its plan and its balance start; the real arrival is the tracker's.
      const published = this.published = wayOut(await loadDeepSpace());
      this.flown ??= extendRoman(published);
      this.sky ??= romanSky(this.flown, published);
      this.ready = true;
      if (this.active) this.track = this.flown;
    } catch { this.failed = true; return; }
    // Closing or choosing another plan cancels only this particular restore.
    if (pending && pending === this.pending) {
      this.pending = null;
      this.takeClock();
      pending(this.sky);
    }
  }
  private published: DeepSpace | null = null;
  private flown: DeepSpace | null = null;

  /** Begin. A flight already flown to some moment may be handed in (development). */
  fly(sim?: RomanSim, restored = false) {
    if (!this.sky) return false;
    this.sim = sim ?? new RomanSim(this.sky, 1 + Math.floor(Math.random() * 1e6));
    this.firstSavePending = !restored;
    this.track = this.flown;
    this.crossing = 0;
    this.paced = null;
    this.setClock(this.sim.t);
    timeStore.multiplier = 1;
    timeStore.paused = restored;
    this.focus++;
    if (!restored) this.keep();
    this.publish(true);
    return true;
  }
  newSim(seed: number) { return this.sky ? new RomanSim(this.sky, seed) : null; }

  private setClock(unix: number) {
    timeStore.cancelMotion();
    timeStore.epoch = unixToEpoch(unix);
  }
  private run(m: number) { timeStore.multiplier = m; timeStore.paused = false; }

  /** How far the player has turned the clock back behind the flight. */
  private lag(s: RomanSim) { const d = s.t - epochToUnix(timeStore.epoch); return d > BEHIND ? d : 0; }

  /** Send an order, stopping any jump, and any look back, at the moment it is sent. */
  private act(f: (s: RomanSim) => boolean) {
    const s = this.sim;
    if (!s || s.outcome) return;
    if (this.crossing || this.lag(s)) { this.crossing = 0; this.setClock(s.t); }
    if (!f(s)) { this.publish(true); return; }
    if (s.pace != null) this.follow(s);
    // A clock running backwards would only leave it again.
    else if (timeStore.multiplier < 0) this.run(1);
    this.keep();
    this.publish(true);
  }
  unfold(id: PartId) { this.act((s) => s.unfold(id)); }
  correct(split: boolean) { this.act((s) => s.correct(split)); }
  recover(id: SafeId) { this.act((s) => s.recover(id)); }
  settle() { this.act((s) => s.settle()); }
  cut() { this.act((s) => s.cut()); this.after(); }
  aim(id: string) { this.act((s) => s.aim(id)); }
  shoot() { this.act((s) => s.shoot()); }

  /** Run the clock at the speed what is moving is best watched at. */
  private follow(s: RomanSim) {
    this.paced = s.pace;
    this.run(Math.round(this.paced ?? 1));
  }

  /** Jump to the next thing that happens or needs deciding; with the clock turned back, return to the flight first. */
  next() {
    const s = this.sim;
    if (!s || s.outcome || timeStore.warping) return;
    if (this.lag(s)) {
      this.setClock(s.t);
      if (s.pace != null) this.follow(s); else this.run(1);
      this.publish(true);
      return;
    }
    if (s.pace != null) return;
    const to = s.nextStop() + 5, span = to - s.t;
    this.run(1);
    if (span < 90) {
      // A short jump can end the flight before tick sees it.
      s.advanceTo(to);
      this.setClock(s.t);
      this.after();
      this.keep();
      this.publish(true);
      return;
    }
    this.crossing = span;
    timeStore.warpToEpoch(unixToEpoch(to), jumpTime(span));
  }

  /** Called every frame with the app's clock. True once, when the flight ends. */
  tick(unix: number): boolean {
    const s = this.sim;
    if (!s || s.outcome) return false;
    if (timeStore.paused) {
      this.crossing = 0;
      if (this.snap?.t !== s.t || this.snap.behind !== this.lag(s)) this.publish(false);
      return false;
    }
    const alert = s.alert;
    let guard = 0;
    while (s.t < unix && s.alert === alert && !s.outcome && guard++ < 20000) s.advanceTo(unix);
    if (s.alert !== alert || s.outcome) {
      this.crossing = 0;
      this.setClock(s.t);
      this.after();
      this.keep();
      this.publish(true);
      return !!s.outcome;
    }
    if (this.crossing && !timeStore.warping) this.crossing = 0;
    // Moving from one thing to the next (a turn, then the burn) changes the speed to watch it at, unless the player has set their own.
    if (s.pace !== this.paced && !timeStore.warping && !timeStore.paused && !timeStore.scrubActive && (this.paced == null || timeStore.multiplier === Math.round(this.paced))) this.follow(s);
    this.publish(!!s.insertion?.on);
    if (performance.now() - this.lastKept > 2000) this.keep();
    return false;
  }
  /** Something finished or started: watch it, or wait for the player. */
  private after() {
    const s = this.sim;
    if (!s) return;
    if (s.pace != null && !s.outcome) this.follow(s);
    else { this.paced = null; this.run(1); }
    // Missed: draw the path it is really on, out past L2.
    if (s.outcome === 'lost-l2' && this.published) this.track = extendRoman(this.published, { at: s.t * 1000, kmS: 0.12 });
  }

  private stage(s: RomanSim): RomanStage {
    if (s.outcome) return 'over';
    if (s.safe) return 'safe';
    if (s.atL2) return !s.field ? 'field' : s.slew < 1 || s.wobble > 0.1 && !s.shooting ? 'aim' : 'shoot';
    return s.insertion?.on ? 'settle' : s.arriving ? 'arrive' : 'cruise';
  }

  private publish(force: boolean) {
    const s = this.sim;
    if (!s) return;
    const now = performance.now();
    if (!force && now - this.lastSnap < 200) return;
    this.lastSnap = now;
    const stage = this.stage(s), safe = s.safe;
    this.snap = {
      t: s.t, day: s.day, stage, distKm: s.sky.distKm(s.t), l2Km: s.sky.l2Km(s.t), simulated: s.t > s.sky.published,
      dv: s.dv, years: s.years, score: s.score, battery: s.battery, optics: s.optics,
      contact: s.contact, next: s.contact ? 0 : s.passStart() - s.t, passLeft: safe && s.contact ? s.passEnd() - s.t : 0, canOrder: s.canOrder,
      parts: PARTS.map((p) => {
        const d = s.deploy?.id === p.id ? s.deploy : null;
        return { id: p.id, name: p.name, done: s.parts[p.id] >= 1, moving: !!d?.moving, heating: d && !d.moving ? d.heat : null, p: s.parts[p.id], heat: s.heatFor(p.id) };
      }),
      watching: s.pace != null,
      idle: (stage === 'cruise' && s.pace == null && (!!s.deploy || !s.contact || (s.parts.visor >= 1 && s.parts.antenna >= 1)) && (s.miss <= ROMAN.worth || s.sigma >= 0.05 || !s.contact)) || (stage === 'aim' && s.pace == null) || (s.atL2 && !s.outcome && s.parts.antenna < 1 && s.pace == null && (!!s.deploy || !s.contact)),
      busy: !!s.burn || !!s.deploy?.moving,
      miss: s.miss, sigma: s.sigma, direct: s.burnCost(false), split: s.burnCost(true), missLater: s.missIn(24),
      burn: s.burn ? { turning: s.burn.turn > 0, done: s.burn.done, dv: s.burn.dv } : null,
      safe: safe ? {
        radiation: s.radiation, dish: safe.dish, trackers: safe.trackers, rebooting: Math.max(0, safe.rebootUntil - s.t), hasDish: s.parts.antenna >= 1,
        job: safe.job ? { id: safe.job.id, left: safe.job.left, p: 1 - safe.job.left / safe.job.total } : null,
        minutes: { antenna: 8, trackers: safe.dish ? 7 : 14, wheels: safe.dish ? 4 : 8 },
      } : null,
      insertion: { shown: s.insertion?.on ? s.insertion.shown : s.insertCost, done: s.insertion?.on ? s.insertion.done : 0, on: !!s.insertion?.on },
      fields: s.atL2 ? FIELDS.map((f) => ({ id: f.id, name: f.name, note: f.note, sun: s.sunAngle(f) })) : [],
      field: s.field?.name ?? null, slew: s.slew, wobble: s.wobble, shooting: s.shooting, expose: s.expose, home: s.home,
      coverUp: s.parts.visor >= 1, outcome: s.outcome, behind: this.lag(s), log: s.log.slice(-5),
    };
  }
}

export const romanStore = new RomanStore();
export { ROMAN };
