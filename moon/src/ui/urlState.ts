import { Vector3 } from 'three';
import { assetById, data } from '../data';
import { placeById } from '../data/places';
import type { CategoryId, StatusId } from '../data/types';
import type { CameraRig } from '../scene/camera';
import type { World } from '../scene/world';
import type { AppState, SortMode, Store } from '../state';

/**
 * Shareable view state in the URL hash, e.g. `#asset=mph&year=2033&cat=habitats&mode=year` or
 * `#place=shackleton`. Only values that differ from the defaults are written. Links made with "Copy link"
 * also carry the exact camera: `&cam=x,z,lift,distance,azimuth,elevation` (metres and degrees).
 *
 * While the app runs, the view is kept in the entries of the browser's history instead (see `Trail`).
 */

type Shared = Pick<AppState, 'selectedId' | 'year' | 'buildMode' | 'category' | 'statuses' | 'phases' | 'search' | 'sort'>;

const SORTS: SortMode[] = ['arrival', 'name', 'status'];

export interface SharedCamera {
  x: number;
  z: number;
  /** Height of the pivot above the ground. */
  lift: number;
  distance: number;
  azimuthDeg: number;
  elevationDeg: number;
}

const params = (hash: string) => new URLSearchParams(hash.replace(/^#/, ''));
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const toDeg = (rad: number) => (rad * 180) / Math.PI;

export function readHash(hash = window.location.hash): Partial<Shared> {
  const out: Partial<Shared> = {};
  const p = params(hash);
  const asset = p.get('asset');
  const place = p.get('place');
  if (asset && assetById.has(asset)) out.selectedId = asset;
  else if (place && placeById.has(place)) out.selectedId = place;

  const year = Number(p.get('year'));
  const { start, end } = data.timelineRange;
  if (p.has('year') && Number.isFinite(year)) out.year = Math.min(end, Math.max(start, year));

  const mode = p.get('mode');
  if (mode === 'year' || mode === 'full') out.buildMode = mode;

  const cat = p.get('cat');
  if (cat && data.categories.some((c) => c.id === cat)) out.category = cat as CategoryId;

  const statuses = (p.get('status') ?? '').split(',').filter((s) => data.statuses.some((x) => x.id === s));
  if (statuses.length) out.statuses = statuses as StatusId[];

  const phases = (p.get('phase') ?? '')
    .split(',')
    .map(Number)
    .filter((n) => data.phases.some((x) => x.id === n));
  if (phases.length) out.phases = phases;

  const q = p.get('q');
  if (q) out.search = q.slice(0, 80);

  const sort = p.get('sort') as SortMode | null;
  if (sort && SORTS.includes(sort)) out.sort = sort;
  return out;
}

/** The camera that a link describes, limited to poses the rig can take, or null when it makes no sense. */
function parseCamera(text: unknown): SharedCamera | null {
  if (typeof text !== 'string') return null;
  const fields = text.split(',');
  if (fields.length !== 6 || fields.some(field => !field.trim())) return null;
  const values = fields.map(Number);
  if (!values.every(Number.isFinite)) return null;
  const [x, z, lift, distance, azimuthDeg, elevationDeg] = values;
  return {
    x: clamp(x, -2900, 2900),
    z: clamp(z, -2900, 2900),
    lift: clamp(lift, 0, 120),
    distance: clamp(distance, 7, 4600),
    azimuthDeg: azimuthDeg % 360,
    elevationDeg: clamp(elevationDeg, 3, 86),
  };
}

export function encodeHash(s: Shared): string {
  const p = new URLSearchParams();
  if (s.selectedId) p.set(placeById.has(s.selectedId) ? 'place' : 'asset', s.selectedId);
  if (Math.abs(s.year - data.timelineRange.start) > 1e-3) p.set('year', String(Math.round(s.year * 100) / 100));
  if (s.buildMode !== 'year') p.set('mode', s.buildMode);
  if (s.category !== 'all') p.set('cat', s.category);
  if (s.statuses.length) p.set('status', s.statuses.join(','));
  if (s.phases.length) p.set('phase', s.phases.join(','));
  if (s.search.trim()) p.set('q', s.search.trim());
  if (s.sort !== 'arrival') p.set('sort', s.sort);
  // Keep commas readable; they are valid in a fragment.
  return p.toString().replace(/%2C/g, ',');
}

/** The present view in the form that links use. */
function cameraText(rig: CameraRig, groundAt: (x: number, z: number) => number): string {
  const { target } = rig.controls;
  const offset = rig.camera.position.clone().sub(target);
  const camera = [
    target.x,
    target.z,
    Math.max(0, target.y - groundAt(target.x, target.z)),
    offset.length(),
    toDeg(Math.atan2(offset.x, offset.z)),
    toDeg(Math.asin(offset.y / offset.length())),
  ];
  return camera.map((v) => Math.round(v * 10) / 10).join();
}

/** A link that reproduces the current state and the exact view, or leads to what the camera is still flying to. */
export function shareUrl(s: Shared, rig: CameraRig, groundAt: (x: number, z: number) => number): string {
  const arriving = rig.isFlying && s.selectedId;
  const pose = arriving ? '' : `cam=${cameraText(rig, groundAt)}`;
  const hash = [encodeHash(s), pose].filter(Boolean).join('&');
  // Shown inside Orbital Works, this page has no address of its own that anybody should be sent.
  const path = window.parent === window ? window.location.pathname : '/moon';
  return `${window.location.origin}${path}#${hash}`;
}

// ---------------------------------------------------------------------------
// The browser's history

/** The address follows the state after this long (ms), so scrubbing does not write it on every move. */
const ADDRESS_DELAY = 450;
/** The view counts as at rest, and is remembered, after this long (s). */
const REST = 0.5;
/** What the visitor does twice within this time (ms) counts as one step. */
export const DOUBLE_CLICK_MS = 350;

/** What an entry of the history remembers besides its address. */
interface Entry {
  /** The view when it was last at rest, written as in a link. */
  cam?: string;
  /** The named view it is, unless the visitor has moved it since. */
  view?: string;
  /** Number of entries of this app before this one. */
  depth: number;
}

function presentEntry(): Entry {
  const { cam, view, depth } = (window.history.state ?? {}) as Partial<Entry>;
  return { cam, view, depth: depth ?? 0 };
}

/** The view that belongs to the present address: what its entry of the history remembers, or else the camera of the link. */
export function readView(): { view: string | null; camera: SharedCamera | null } {
  const { cam, view } = presentEntry();
  return {
    view: data.views.find((v) => v.id === view)?.id ?? null,
    camera: parseCamera(cam) ?? parseCamera(params(window.location.hash).get('cam')),
  };
}

function writeEntry(method: 'pushState' | 'replaceState', entry: Entry, address?: string) {
  const url = address === undefined ? undefined : `${window.location.pathname}${window.location.search}${address && `#${address}`}`;
  try {
    window.history[method](entry, '', url);
  } catch {
    /* sandboxed documents may refuse; the app works without an address */
  }
}

/**
 * Keeps the address and the browser's history in step with the app, so that Back and Forward go from place to place.
 * The address follows the state. The view is kept in the entry itself, which survives a reload and leaves links short.
 */
export class Trail {
  /** The state that the present entry stands for: that of the app, except while a step is being taken or in the rover. */
  private settled: AppState;
  private written: string;
  private timer = 0;
  /** Seconds for which the view has been at rest, and the view that was remembered last. */
  private resting = 0;
  private readonly from = new Vector3();
  private readonly at = new Vector3();
  private view: string | null = null;
  /** The visitor is in the rover: the present entry stays as they left it. */
  private away = false;
  /** An entry has just begun and still has the address of the one before. */
  private isNew = false;
  /** When the present entry began (ms), if the visitor has come to it by a step. */
  private steppedAt = -Infinity;

  /** @param namedView the named view on screen, or null */
  constructor(
    private readonly store: Store,
    private readonly world: Pick<World, 'rig' | 'terrain'>,
    private readonly namedView: () => string | null,
  ) {
    this.settled = store.state;
    this.written = encodeHash(store.state);
  }

  /** True when going back from here stays in the app. */
  get leadsBack(): boolean {
    return presentEntry().depth > 0;
  }

  /** The state has just been read from the address, which stays as it is until something changes. */
  adopt() {
    window.clearTimeout(this.timer);
    this.away = this.isNew = false;
    this.steppedAt = -Infinity;
    this.settle();
    this.written = encodeHash(this.settled);
    this.forgetView();
  }

  /** The state has changed, other than by playing: the address follows. */
  follow() {
    // Once the present task is over, so that a step it goes on to take can still leave the old state behind.
    queueMicrotask(this.settle);
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.write(), this.isNew ? 0 : ADDRESS_DELAY);
  }

  /**
   * The visitor is about to go somewhere on purpose. What is on screen stays behind as an entry to come back to, and
   * a new one begins. The second click of a double click only changes where that one leads. `view`: the named view
   * they are going to.
   */
  step(view?: string) {
    const entry = presentEntry();
    const address = encodeHash(this.settled);
    const now = performance.now();
    if (now - this.steppedAt < DOUBLE_CLICK_MS) {
      writeEntry('replaceState', { view, depth: entry.depth }, address);
    } else {
      writeEntry('replaceState', { ...entry, ...this.viewToLeave(entry) }, address === this.written ? undefined : address);
      writeEntry('pushState', { view, depth: entry.depth + 1 }, address);
    }
    this.steppedAt = now;
    this.written = address;
    this.forgetView();
    this.isNew = true;
    this.follow();
  }

  /** The visitor gets into the rover: a step, so that going back leads out of it and to what is on screen now. */
  board() {
    const left = this.viewToLeave(presentEntry());
    this.step();
    writeEntry('replaceState', { ...left, depth: presentEntry().depth });
    this.away = true;
  }

  /** Remembers the view once it has come to rest. Call a few times a second. `away`: the camera is driving along. */
  watch(dt: number, away: boolean) {
    const { rig } = this.world;
    if (away !== this.away) {
      this.away = away;
      this.forgetView();
      this.follow();
    }
    if (away) return;
    const { playing } = this.store.state;
    // The address waits for the end of the playback, but whoever goes somewhere else can come back to this year.
    if (playing) this.settle();
    if (playing || rig.isMoving) {
      this.resting = 0;
      return;
    }
    this.resting += dt;
    if (this.resting < REST) return;
    const { position } = rig.camera;
    const { target } = rig.controls;
    const view = this.namedView();
    const slack = rig.distance * 1e-3;
    if (view === this.view && position.distanceTo(this.from) < slack && target.distanceTo(this.at) < slack) return;
    this.from.copy(position);
    this.at.copy(target);
    this.view = view;
    writeEntry('replaceState', { ...presentEntry(), ...this.viewNow() });
  }

  private readonly settle = () => {
    if (!this.away) this.settled = this.store.state;
  };

  private write() {
    if (this.away) return;
    this.isNew = false;
    const address = encodeHash(this.settled);
    if (address === this.written) return;
    this.written = address;
    const entry = presentEntry();
    if (this.isOnTheWay) {
      writeEntry('replaceState', { depth: entry.depth }, address);
      this.forgetView();
    } else {
      writeEntry('replaceState', entry, address);
    }
  }

  /** The camera is flying to what is selected, so the view before that is not the one to come back to. */
  private get isOnTheWay(): boolean {
    return this.world.rig.isFlying && this.settled.selectedId !== null;
  }

  private viewNow(): Pick<Entry, 'cam' | 'view'> {
    const { rig, terrain } = this.world;
    return { cam: cameraText(rig, (x, z) => terrain.heightAt(x, z)), view: this.namedView() ?? undefined };
  }

  /** The view for the entry that is being left. One that is just flying by counts only if there is nothing better. */
  private viewToLeave({ cam, view }: Entry): Pick<Entry, 'cam' | 'view'> {
    if (this.isOnTheWay) return { cam: undefined, view: undefined };
    return this.world.rig.isFlying && (cam || view) ? { cam, view } : this.viewNow();
  }

  private forgetView() {
    this.resting = 0;
    this.from.setScalar(Infinity);
  }
}
