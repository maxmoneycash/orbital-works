import type { MoonAsset } from '../data/types';
import { loadSetting, saveSetting } from '../storage';

/** Distance (m) at which the crew can read a site well enough to log it. */
const LOG_RANGE = 25;
/** Ground covered without driving is charged to the clock at this pace (m/s), the rover's normal speed. */
const CHARGED_PACE = 15 / 3.6;
/** After this pause (ms) "next site" starts over with the nearest one. */
const CYCLE_PAUSE = 5000;
/** Points on the trail, and the ground (m) between two of them to begin with. */
const TRAIL_POINTS = 1500;
const TRAIL_STEP = 10;

const SAVE_KEY = 'drive-survey';
/** No saved position can lie further from the centre of the map (m). */
const MAP_EDGE = 8900;

export interface SurveySite {
  asset: MoonAsset;
  x: number;
  z: number;
  /** Logged once the rover is this close (m); larger for hardware that cannot be approached to 25 m. */
  reach: number;
  logged: boolean;
}

interface SavedTrail {
  step: number;
  points: number[];
}

/** An unfinished survey as it is kept between visits, with the place where the rover stands. */
export interface SavedSurvey {
  /** Ids of all its sites, and of those already logged. */
  sites: string[];
  logged: string[];
  elapsed: number;
  distance: number;
  topSpeed: number;
  longestJump: number;
  assisted: boolean;
  trail: SavedTrail;
  x: number;
  z: number;
  heading: number;
}

/** Where the rover has been: a point every few metres, for the map. */
export class Trail {
  /** Pairs of x and z. */
  readonly points = new Float32Array(2 * TRAIL_POINTS);
  count = 0;
  private step = TRAIL_STEP;

  /** Points further apart than this (m) were not driven: the rover was moved. */
  get gap() {
    return 3.5 * this.step;
  }

  add(x: number, z: number) {
    const last = 2 * (this.count - 1);
    if (last >= 0 && Math.hypot(x - this.points[last], z - this.points[last + 1]) < this.step) return;
    if (this.count === TRAIL_POINTS) this.thin();
    this.points[2 * this.count] = x;
    this.points[2 * this.count + 1] = z;
    this.count++;
  }

  toJSON(): SavedTrail {
    return { step: this.step, points: Array.from(this.points.subarray(0, 2 * this.count), Math.round) };
  }

  restore({ step, points }: SavedTrail) {
    this.count = 0;
    // Whole metres may bring two points a little closer together than they were.
    this.step = step - 2;
    for (let i = 0; i + 1 < points.length; i += 2) this.add(points[i], points[i + 1]);
    this.step = Math.max(this.step + 2, TRAIL_STEP);
  }

  /** Makes room by keeping every other point, so a long drive stays on the map as a whole. */
  private thin() {
    this.count /= 2;
    for (let i = 0; i < this.count; i++) this.points.copyWithin(2 * i, 4 * i, 4 * i + 2);
    this.step *= 2;
  }
}

/** The drive's goal: visit every site that has been built. No fail state, just a clock. */
export class Survey {
  readonly sites: SurveySite[];
  readonly trail = new Trail();
  /** Site the compass points at. */
  target: SurveySite | null = null;
  /** Seconds since the rover first moved. */
  elapsed = 0;
  distance = 0;
  topSpeed = 0;
  longestJump = 0;
  /** The auto-drive has had the wheel, so the time is not the driver's own. */
  assisted = false;
  private running = false;
  /** Sites already pointed at in this round of `cycleTarget`, and when that was last. */
  private readonly offered = new Set<SurveySite>();
  private offeredAt = -Infinity;

  constructor(assets: MoonAsset[], extentOf: (asset: MoonAsset) => number) {
    this.sites = assets.map((asset) => ({
      asset,
      x: asset.position.x,
      z: asset.position.z,
      reach: Math.max(LOG_RANGE, extentOf(asset) + 10),
      logged: false,
    }));
  }

  get logged() {
    return this.sites.reduce((n, s) => n + (s.logged ? 1 : 0), 0);
  }

  get complete() {
    return this.sites.length > 0 && this.sites.every((s) => s.logged);
  }

  /** True once it has begun and there is something left to do. */
  get underway() {
    return this.elapsed > 0 && !this.complete;
  }

  /** True when exactly this hardware is to be surveyed, so an interrupted survey can go on. */
  covers(assets: readonly MoonAsset[]): boolean {
    return sameSites(this.sites.map((s) => s.asset.id), assets);
  }

  /** Stops the clock until the rover moves again. */
  pause() {
    this.running = false;
  }

  /** Advances the clock and returns the site logged in this frame, if any. */
  update(dt: number, x: number, z: number, speed: number): SurveySite | null {
    this.trail.add(x, z);
    if (this.complete) return null;
    if (speed > 0.5) this.running = true;
    if (this.running) this.elapsed += dt;
    this.distance += speed * dt;
    this.topSpeed = Math.max(this.topSpeed, speed);
    for (const site of this.sites) {
      if (site.logged || Math.hypot(site.x - x, site.z - z) > site.reach) continue;
      site.logged = true;
      this.offered.clear();
      if (this.target === site || this.complete) this.aimAtNearest(x, z);
      return site;
    }
    return null;
  }

  /** Adds the time it would have taken to drive this far (m), and returns it in seconds. */
  charge(distance: number): number {
    const seconds = distance / CHARGED_PACE;
    this.elapsed += seconds;
    return seconds;
  }

  aimAtNearest(x: number, z: number) {
    this.target = this.nearestOpen(x, z);
  }

  /** Points the compass at the nearest open site, then at the next one further out with every call. */
  cycleTarget(x: number, z: number, now = performance.now()) {
    if (now - this.offeredAt > CYCLE_PAUSE) this.offered.clear();
    this.offeredAt = now;
    if (this.target) this.offered.add(this.target);
    let next = this.nearestOpen(x, z, this.offered);
    if (!next) {
      this.offered.clear();
      next = this.nearestOpen(x, z);
    }
    this.target = next;
  }

  /** The site whose surroundings the point lies in, or null. */
  siteAt(x: number, z: number): SurveySite | null {
    return this.sites.find((s) => Math.hypot(s.x - x, s.z - z) <= s.reach) ?? null;
  }

  /** Keeps it for the next visit. A survey without a logged site is not worth it and leaves an older one alone. */
  save(x: number, z: number, heading: number) {
    if (this.complete || this.logged === 0) return;
    const { elapsed, distance, topSpeed, longestJump, assisted, trail } = this;
    const saved: SavedSurvey = {
      sites: this.sites.map((s) => s.asset.id),
      logged: this.sites.filter((s) => s.logged).map((s) => s.asset.id),
      elapsed,
      distance,
      topSpeed,
      longestJump,
      assisted,
      trail: trail.toJSON(),
      x,
      z,
      heading,
    };
    saveSetting(SAVE_KEY, saved);
  }

  /** Takes over the progress of a saved survey of the same sites. */
  restore(saved: SavedSurvey) {
    const { elapsed, distance, topSpeed, longestJump, assisted } = saved;
    Object.assign(this, { elapsed, distance, topSpeed, longestJump, assisted });
    for (const site of this.sites) site.logged = saved.logged.includes(site.asset.id);
    this.trail.restore(saved.trail);
  }

  private nearestOpen(x: number, z: number, except?: ReadonlySet<SurveySite>): SurveySite | null {
    let nearest: SurveySite | null = null;
    let best = Infinity;
    for (const site of this.sites) {
      const d = Math.hypot(site.x - x, site.z - z);
      if (site.logged || d >= best || except?.has(site)) continue;
      best = d;
      nearest = site;
    }
    return nearest;
  }
}

/** The unfinished survey of an earlier visit, or null when there is none that makes sense. */
export function loadSurvey(): SavedSurvey | null {
  const saved = loadSetting<unknown>(SAVE_KEY, null);
  return isSavedSurvey(saved) ? saved : null;
}

export function forgetSurvey() {
  saveSetting(SAVE_KEY, null);
}

/** True when a survey of the sites with these ids is one of exactly these assets. */
export const sameSites = (ids: readonly string[], assets: readonly MoonAsset[]) =>
  ids.length === assets.length && assets.every((a) => ids.includes(a.id));

const isIdList = (v: unknown): v is string[] => Array.isArray(v) && v.every((id) => typeof id === 'string');
const isAmount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const isOnMap = (v: unknown): v is number => typeof v === 'number' && Math.abs(v) < MAP_EDGE;

function isSavedSurvey(value: unknown): value is SavedSurvey {
  if (typeof value !== 'object' || value === null) return false;
  const s = value as Partial<Record<keyof SavedSurvey, unknown>>;
  const { sites, logged } = s;
  if (!isIdList(sites) || !isIdList(logged) || !logged.length) return false;
  if (new Set(logged).size !== logged.length || !logged.every((id) => sites.includes(id)) || logged.length >= sites.length) return false;
  if (![s.elapsed, s.distance, s.topSpeed, s.longestJump].every(isAmount) || typeof s.assisted !== 'boolean') return false;
  return isOnMap(s.x) && isOnMap(s.z) && Number.isFinite(s.heading) && isSavedTrail(s.trail);
}

function isSavedTrail(value: unknown): value is SavedTrail {
  if (typeof value !== 'object' || value === null) return false;
  const { step, points } = value as Partial<Record<keyof SavedTrail, unknown>>;
  return isAmount(step) && step >= TRAIL_STEP && Array.isArray(points) && points.length % 2 === 0 && points.every(isOnMap);
}

/** One fact from the data set: the leading specification and the first sentence of the description. */
export function siteFact(asset: MoonAsset): { spec: string; text: string } {
  const [spec] = asset.specs;
  // A full stop after a capital is an initial ("U.S."), not the end of the sentence.
  const sentence = /^.*?[a-z0-9)]\.(?=\s|$)/s.exec(asset.description);
  return { spec: spec ? `${spec.label}: ${spec.value}` : '', text: sentence ? sentence[0] : asset.description };
}
