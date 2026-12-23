/**
 * Which moments of a Command mission are worth flying in for, and when.
 *
 * No rendering and no imports beyond types, so a script can check it: it
 * watches the running `Sim` for things that just happened, decides whether a
 * shot plays, runs the shot's timeline, slows the clock to a speed the eye can
 * follow while it does, and gives everything back the moment the player
 * touches anything.
 *
 * What it gives back is the speed the clock had when the shot began. The game
 * itself stops a fast clock at 1x for anything that needs reading (every kind
 * here but a picture), before the shot is considered. That stop is the game's
 * and outlives the shot: only a picture's shot finds the clock running fast.
 */
import type { Sim, Place } from '../game/sim';

export type CueKind = 'arrival' | 'dazzle' | 'burn' | 'dock' | 'evade' | 'picture';

/** One shot to play, with what it needs to know. */
export interface Cue {
  kind: CueKind;
  /** Burn: up to a higher orbit, or down to a lower one. */
  up?: boolean;
  /** Burn: the inspector is up there and gets left behind. */
  chased?: boolean;
  /** Dock, evade: the rendezvous target's id. */
  target?: string;
  /** LOOKOUT-1 has a module on its nose. */
  carrying?: boolean;
  /** Picture: the site under the camera. */
  site?: Place;
}

/** The app's clock, as much of it as a shot touches. */
export interface Clock { multiplier: number; paused: boolean; readonly warping: boolean }

/** Seconds each shot lasts, there and back included. */
export const DURATION: Record<CueKind, number> = { arrival: 6.8, dazzle: 5.2, burn: 5.4, dock: 7, evade: 5.2, picture: 4.6 };
/** When two things happen at once, or one during another's shot: the higher is shown. */
export const PRIORITY: Record<CueKind, number> = { dock: 6, dazzle: 5, arrival: 4, evade: 3, burn: 2, picture: 1 };
/** Flying in, and flying back. */
export const EASE_IN = 1.25;
export const EASE_OUT = 0.95;
/** Handing back after a touch. */
export const LET_GO = 0.3;
/** Reduced motion: a cut to a still, held this long. */
export const STILL = 3.2;
/** Fastest the clock runs while a shot plays. */
export const WATCHABLE = 10;
/** One showing of each kind per trip round the Earth, about, in game seconds. */
export const PER_PASS = 5400;
/** And at least this long between two of a kind, and between any two, in real seconds. */
export const SAME_KIND_GAP = 25;
export const ANY_GAP = 3;
/** A cue waits this long for the player's hands to come off, then is dropped. */
export const PATIENCE = 2.5;
export const QUIET = 0.35;
/** Nor is a moment shown this many game seconds after it passed: a waiting cue leaves the clock alone. */
export const STALE = 180;

/** The inspector counts as left behind when it was this close, km. */
const CHASED_KM = 6000;

const smooth = (x: number) => { const t = Math.min(1, Math.max(0, x)); return t * t * t * (t * (6 * t - 15) + 10); };

interface Seen { sim: Sim | null; hits: number; dv: number; alt: number; mode: string; rv: number; evades: number; imaging: string }

export class EncounterDirector {
  /** The shot playing now, or null. */
  cue: Cue | null = null;
  /** Seconds into it. */
  t = 0;
  /** How much of the camera is the shot's: 0 the player's, 1 the shot's. */
  weight = 0;
  /** The player has the camera back; the last of the shot is easing off. */
  leaving = false;
  /** Shots started, so a camera side can alternate. */
  count = 0;
  /** Freeze the shot at this second (for a photograph). */
  freeze: number | null = null;

  private seen: Seen = { sim: null, hits: 0, dv: 0, alt: 0, mode: '', rv: 0, evades: 0, imaging: '' };
  private shownAt = new Map<CueKind, { game: number; wall: number }>();
  private skips = new Map<CueKind, number>();
  private lastEnd = -Infinity;
  private waiting: { cue: Cue; until: number; game: number } | null = null;
  private from = 0;
  private letGoT = 0;
  private held: { player: number; set: number } | null = null;

  constructor(private clock: Clock, private still = false) {}

  get active() { return this.cue !== null; }
  get pending() { return this.waiting?.cue ?? null; }
  get duration() { return this.cue ? (this.still ? STILL : DURATION[this.cue.kind]) : 0; }

  /** What just happened in the sim, most worth showing first; null when nothing did. */
  private detect(sim: Sim): Cue | null {
    const s = this.seen, rv = sim.rv, ins = sim.inspector;
    const now: Seen = {
      sim, hits: sim.hits, dv: sim.dv, alt: sim.orbit.altKm, mode: ins.mode, rv: rv?.idx ?? 0, evades: rv?.evades ?? 0,
      imaging: sim.imaging ? `${sim.imaging.id}@${sim.imagingUntil}` : '',
    };
    this.seen = now;
    if (s.sim !== sim) {
      // A new mission: whatever it starts with is not news.
      this.shownAt.clear();
      this.skips.clear();
      this.waiting = null;
      return null;
    }
    const targets = sim.scenario.targets ?? [];
    if (rv && now.rv > s.rv) return { kind: 'dock', target: targets[now.rv - 1]?.id, carrying: now.rv > 1 };
    if (now.hits > s.hits) return { kind: 'dazzle' };
    // Beside you, at your height. Parked where you used to be does not count.
    if (s.mode === 'chase' && now.mode === 'shadow' && Math.abs(ins.orbit.altKm - sim.orbit.altKm) < 1) return { kind: 'arrival' };
    if (rv && now.evades < s.evades) return { kind: 'evade', target: targets[rv.idx]?.id, carrying: rv.carrying };
    if (now.dv < s.dv - 0.01) {
      const chased = (ins.mode === 'chase' || ins.mode === 'shadow') && ins.rangeKm < CHASED_KM;
      return { kind: 'burn', up: now.alt >= s.alt, chased, carrying: rv?.carrying ?? false };
    }
    if (now.imaging && now.imaging !== s.imaging && sim.imaging) return { kind: 'picture', site: sim.imaging };
    return null;
  }

  private fresh(kind: CueKind, game: number, wall: number) {
    // Cut short twice running: the player has seen enough of this one for a mission.
    if ((this.skips.get(kind) ?? 0) >= 2) return false;
    // Each docking happens once.
    if (kind === 'dock') return true;
    const last = this.shownAt.get(kind);
    return !last || (Math.abs(game - last.game) >= PER_PASS && wall - last.wall >= SAME_KIND_GAP);
  }

  /**
   * Call every frame after the sim has run. `allowed`: the globe is on screen
   * and a shot can play. `quietFor`: seconds since the player last touched
   * anything, 0 while they hold something. `ready`: the shot's models are in.
   * Returns the cue when a shot starts.
   */
  observe(sim: Sim | null, wall: number, allowed: boolean, quietFor: number, ready: (cue: Cue) => boolean = () => true): Cue | null {
    if (!sim) { this.seen.sim = null; this.drop(); return null; }
    const cue = this.detect(sim);
    if (cue && allowed && !this.clock.warping && this.fresh(cue.kind, sim.t, wall)) {
      const over = this.cue ?? this.waiting?.cue ?? null;
      const free = this.cue ? this.leaving : wall - this.lastEnd >= ANY_GAP;
      if (over && !this.leaving ? PRIORITY[cue.kind] > PRIORITY[over.kind] : free || PRIORITY[cue.kind] >= PRIORITY.arrival) {
        // The clock keeps the player's speed until the shot starts: a jump or a
        // scrub begun meanwhile saves whatever it finds, and puts that back later.
        this.waiting = { cue, until: wall + PATIENCE, game: sim.t };
      }
    }
    const w = this.waiting;
    if (!w) return null;
    if (!allowed || this.clock.warping || wall > w.until || Math.abs(sim.t - w.game) > STALE || !ready(w.cue)) { this.drop(); return null; }
    if (quietFor < QUIET) return null;
    this.waiting = null;
    this.shownAt.set(w.cue.kind, { game: w.game, wall });
    this.start(w.cue);
    return w.cue;
  }

  /** Play a shot now. */
  start(cue: Cue) {
    // One shot cutting to another keeps the camera; from the player's own view it flies.
    this.from = this.cue ? this.weight : 0;
    this.cue = cue;
    this.t = 0;
    this.leaving = false;
    this.freeze = null;
    this.count++;
    this.weight = this.still ? 1 : this.from;
    this.hold();
  }

  /** Any touch, scroll or key: the player has the camera and the clock again. */
  interrupt(): boolean {
    // A shot still waiting to start waits longer; one playing ends, and takes any waiting with it.
    if (!this.cue || this.leaving) return false;
    this.waiting = null;
    const k = this.cue.kind;
    // Nearly over is as good as watched.
    if (this.freeze == null) this.skips.set(k, this.t < this.duration * 0.6 ? (this.skips.get(k) ?? 0) + 1 : 0);
    this.leaving = true;
    this.from = this.weight;
    this.letGoT = 0;
    this.release();
    if (this.still || this.weight < 0.01) this.finish();
    return true;
  }

  /** The globe has gone (a story, Starship, the map): stop where we are. */
  cut() {
    this.drop();
    if (this.cue) { this.release(); this.finish(); }
  }

  /** Advance the shot by real seconds. `wall` is the same clock `observe` is given. */
  update(dt: number, wall: number) {
    if (!this.cue) return;
    this.wall = wall;
    if (this.leaving) {
      this.letGoT += dt;
      const k = Math.min(1, this.letGoT / LET_GO);
      this.weight = this.from * (1 - k) * (1 - k);
      if (k >= 1) this.finish();
      return;
    }
    if (this.freeze != null) { this.t = this.freeze; this.weight = 1; return; }
    this.t += dt;
    const D = this.duration;
    if (this.t >= D) { this.skips.set(this.cue.kind, 0); this.release(); this.finish(); return; }
    this.weight = this.still ? 1
      : this.t > D - EASE_OUT ? 1 - smooth((this.t - (D - EASE_OUT)) / EASE_OUT)
      : Math.max(this.from, smooth(this.t / EASE_IN));
  }

  private wall = 0;
  private finish() {
    this.cue = null;
    this.t = 0;
    this.weight = 0;
    this.leaving = false;
    this.freeze = null;
    this.lastEnd = this.wall;
  }

  private drop() {
    this.waiting = null;
  }

  /** Slow a fast clock. One already slow, stopped or warping is the player's own business. */
  private hold() {
    const c = this.clock;
    if (this.held || c.paused || c.warping || Math.abs(c.multiplier) <= WATCHABLE) return;
    this.held = { player: c.multiplier, set: Math.sign(c.multiplier) * WATCHABLE };
    c.multiplier = this.held.set;
  }

  /** The player's speed again, unless something else has set the clock since. */
  private release() {
    const h = this.held;
    this.held = null;
    if (h && this.clock.multiplier === h.set) this.clock.multiplier = h.player;
  }
}
