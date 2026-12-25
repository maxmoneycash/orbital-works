import { assetById, data, formatYear } from '../data';
import type { MoonAsset, Phase } from '../data/types';
import { isArrived, matchesFacets, sortAssets } from '../logic';
import type { FocusSubject } from '../scene/camera';
import { SITES } from '../scene/models';
import type { World } from '../scene/world';
import type { AppState, Store } from '../state';
import { loadSetting, saveSetting } from '../storage';
import { $, icon } from './dom';
import { isSearchMatch } from './search';
import { describe, type Timeline } from './timeline';
import { prefersReducedMotion } from './viewport';

const { start: START, end: END } = data.timelineRange;
const OVERVIEW = data.views[0];
/** The named view in which the arrivals of a phase can be told apart. */
const PHASE_VIEW: Record<number, string> = { 1: 'overview', 2: 'power', 3: 'habitation' };

/** Seconds in which the year glides to that of an arrival. */
const GLIDE = 0.6;
/** Seconds from the camera at rest to a touchdown, and at double speed. */
const SETTLE = { calm: 3, quick: 2 };
/** Share of their time that flights take at double speed. */
const QUICK_PACE = 0.7;
/** Seconds an asset takes to be built, and those for which a finished arrival is looked at. */
const BUILD = 1.6;
const REST = { lander: 2, other: 1.6, still: 3.6 };
/** Seconds from one arrival to the next while the visitor holds the camera. */
const OWN_PACE = 2.2;
/** Seconds back to the overview at the end, and until a loop starts again. */
const FINALE = 4;
const LOOP_REST = 2;
/** Seconds for which a phase is announced on the way to its first arrival, and after a press on its tab. */
const CARD = { passing: 2.2, alone: 4 };
/** Seconds after which a caption goes that nothing follows. */
const LAST_WORD = 5;
/** Around an arrival there is more to see than the asset itself: the end of a descent, and the neighbours. */
const FRAME = { height: 1.5, radius: 0.7 * 1.1 };

/** The picture in which to watch an asset arrive. */
export function framingOf({ position: { x, z }, labelHeight, model }: MoonAsset): FocusSubject {
  return { x, z, height: labelHeight * FRAME.height, radius: SITES[model].flat * FRAME.radius };
}

const ORDER = sortAssets(data.assets, 'arrival');
const firstPhase = (a: MoonAsset) => Math.min(...a.phases);

export function playbillMarkup(): string {
  const face = '<div class="bill-face"><small></small><b></b><span></span></div>';
  return `
    <div class="playbill panel float" data-playbill role="group" aria-label="Playback">
      ${face}${face}
      <button class="bill-follow" type="button" role="switch" aria-label="Follow arrivals">${icon.center}<span></span></button>
    </div>`;
}

interface BillText {
  /** Small line above the title. */
  over?: string;
  title: string;
  /** One line of text, or two. */
  line: string;
  color?: string;
}

/** The box above the timeline that says what is arriving. A new text fades in where the last one fades out. */
class Playbill {
  private readonly box: HTMLElement;
  private readonly faces: HTMLElement[];
  private readonly button: HTMLElement;
  private front = 0;

  constructor(
    root: HTMLElement,
    onSwitch: () => void,
    private readonly onLayout: () => void,
  ) {
    this.box = $('[data-playbill]', root);
    this.faces = [...this.box.querySelectorAll<HTMLElement>('.bill-face')];
    this.button = $('.bill-follow', this.box);
    this.button.addEventListener('click', onSwitch);
  }

  get isOpen() {
    return this.box.classList.contains('show');
  }

  show({ over = '', title, line, color = '' }: BillText) {
    const old = this.faces[this.front];
    old.classList.remove('on');
    old.setAttribute('aria-hidden', 'true');
    this.front = 1 - this.front;
    const face = this.faces[this.front];
    const [small, name, text] = face.children;
    small.textContent = over;
    name.textContent = title;
    text.textContent = line;
    face.style.setProperty('--c', color);
    face.classList.add('on');
    face.removeAttribute('aria-hidden');
    this.setOpen(true);
  }

  /** `null` when there is nothing to follow. */
  setFollowing(on: boolean | null) {
    this.box.classList.toggle('steady', on === null);
    this.button.setAttribute('aria-checked', String(on === true));
    this.button.lastElementChild!.textContent = on ? 'Following' : 'Follow arrivals';
  }

  hide() {
    this.setOpen(false);
  }

  private setOpen(open: boolean) {
    if (open === this.isOpen) return;
    this.box.classList.toggle('show', open);
    this.onLayout();
  }
}

export interface PlaybackEvents {
  /** The playbill came or went. */
  onLayout(): void;
  /** The camera is on its way to a named view, or away from all of them. */
  onView(id: string | null): void;
  /** The visitor asked for the camera to follow, so nothing else may need a view that stands still. */
  onFollow(): void;
  announce(text: string): void;
}

/** What is being shown: nothing, one arrival, the way to the end, or a text that just stands there for a while. */
type Act = 'none' | 'arrival' | 'finale' | 'card';

/**
 * Plays the timeline as a journey from arrival to arrival. The camera flies to each site, the year reaches
 * that of the arrival on the way, and the asset lands or is built once the camera is there. The clock of a beat
 * follows the real flight and the real landing.
 *
 * The visitor always wins: whoever takes the camera keeps it, and the years go on without waiting for flights.
 * The state of the app is looked at once per frame; what has changed since the last look, other than by the
 * director itself, was the visitor.
 */
export class Playback {
  private readonly bill: Playbill;
  private act: Act = 'none';
  /** The present arrival, kept until the next one or until the visitor goes elsewhere. */
  private beat: MoonAsset | null = null;
  /** Seconds since the act began, and the moment from which the camera rests and the box names what is there. */
  private t = 0;
  private restAt = 0;
  /** When the act began to go by at the pace of the visitor's own view. */
  private ownFrom = 0;
  /** Seconds left of the phase card, or of the last caption. */
  private cardLeft = 0;
  /** The camera flies from arrival to arrival. */
  private steering = false;
  /** The visitor prefers pictures that do not move, as asked for each beat. */
  private isStill = false;
  /** The visitor's choice, which every run starts with. */
  private follows = loadSetting<{ follow?: boolean }>('playback', {}).follow !== false;
  /** The phase whose card was just shown by its tab, so that a run does not repeat it. */
  private introduced = 0;
  /** The year on its way. It has arrived when `t` has reached `seconds`; a negative `t` waits. */
  private readonly glide = { from: START, turn: START, to: START, t: 0, seconds: 0 };
  private gliding = false;
  /** The state and the camera as last seen. */
  private seen: AppState;
  private moves: number;

  constructor(
    root: HTMLElement,
    private readonly store: Store,
    private readonly world: World,
    private readonly timeline: Timeline,
    private readonly events: PlaybackEvents,
  ) {
    this.bill = new Playbill(root, () => this.toggleFollow(), events.onLayout);
    this.seen = store.state;
    this.moves = world.rig.moves;
  }

  // ---------------------------------------------------------------------------
  // Commands

  /** Goes to the next or previous stop of the timeline, shows what arrives there, and stays. */
  step(dir: -1 | 1) {
    const from = this.gliding && this.glide.t >= 0 ? this.glide.to : this.store.state.year;
    const stop = this.timeline.adjacent(dir, from);
    this.timeline.hideTip();
    const asset = assetById.get(stop?.assetId ?? '');
    if (stop && asset && this.isLit(asset)) {
      this.set({ playing: false, buildMode: 'year', selectedId: null });
      this.steering = this.mayFly;
      this.present(asset);
      this.glideTo(Math.max(stop.year, asset.arrivalYear), GLIDE, 0, asset.arrivalYear);
      return;
    }
    this.set({ playing: false, buildMode: 'year' });
    this.leave();
    this.glideTo(stop?.year ?? (dir < 0 ? START : END), GLIDE);
    if (!stop) return;
    this.timeline.flashTip(stop);
    this.events.announce(describe(stop));
  }

  /** The card of a phase whose tab was pressed. Returns the view that shows its arrivals. */
  showPhase(phase: Phase): string {
    this.leave();
    this.act = 'card';
    this.showCard(phase, CARD.alone);
    this.bill.setFollowing(null);
    this.introduced = phase.id;
    return PHASE_VIEW[phase.id] ?? OVERVIEW.id;
  }

  /** Drops whatever is being shown. The timeline and the camera stay where they are. */
  leave() {
    this.seen = this.store.state;
    this.gliding = false;
    this.introduced = 0;
    this.beat = null;
    this.end();
  }

  /** Remembers how the visitor likes the playback. */
  saveSettings() {
    const { speed, loop } = this.store.state;
    saveSetting('playback', { speed, loop, follow: this.follows });
  }

  private toggleFollow() {
    this.follows = !this.steering;
    this.saveSettings();
    if (!this.follows) {
      this.letGo();
      return;
    }
    this.events.onFollow();
    this.set({ selectedId: null });
    this.steering = true;
    this.bill.setFollowing(true);
    if (this.act === 'finale') this.flyHome();
    else if (this.beat) this.flyTo(this.beat);
  }

  // ---------------------------------------------------------------------------
  // Per frame

  frame(dt: number) {
    // Photo mode holds the moment, landings included.
    if (this.world.assets.held) return;
    this.watchVisitor();
    this.t += dt;
    if (this.gliding) this.moveYear(dt);
    if (this.cardLeft > 0) {
      this.cardLeft -= dt;
      if (this.cardLeft <= 0) this.turnCard();
    }
    if (this.act === 'arrival') this.runArrival();
    else if (this.act === 'finale') this.runFinale();
  }

  private runArrival() {
    if (this.gliding || !this.isOver(this.beat!)) return;
    if (this.store.state.playing) this.next();
    else this.endIfLeft();
  }

  private runFinale() {
    const { playing, loop } = this.store.state;
    if (!playing) {
      this.endIfLeft();
      return;
    }
    if (this.gliding || this.t < this.restAt) return;
    if (!loop) {
      this.set({ playing: false });
      this.act = 'card';
      this.cardLeft = LAST_WORD;
      this.bill.setFollowing(null);
    } else if (this.t > this.restAt + LOOP_REST) {
      this.leave();
      this.set({ year: START });
      this.next();
    }
  }

  /** What the box says during a pause stays as long as the visitor stays with it. */
  private endIfLeft() {
    if (!this.steering && this.t > this.ownFrom + LAST_WORD) this.end();
  }

  /** What stands in the box has been there long enough. */
  private turnCard() {
    if (this.act === 'arrival') {
      this.showCaption(this.beat!);
      this.restAt = Math.max(this.restAt, this.t);
    } else {
      this.end();
    }
  }

  /** Reacts to what has been done since the last frame by anybody but the director. */
  private watchVisitor() {
    const s = this.store.state;
    const was = this.seen;
    this.seen = s;
    if (s !== was) {
      const chose = !s.playing && s.selectedId !== null && s.selectedId !== was.selectedId;
      if (s.year !== was.year || s.buildMode !== was.buildMode || s.tourStep > was.tourStep || chose) this.leave();
      if (s.playing && !was.playing) this.start();
      // A landing plays out during a pause, but the years on the way to the end stand still.
      if (!s.playing && was.playing && this.act === 'finale') this.gliding = false;
      if (this.beat && !this.isShown(this.beat)) this.skip();
    }
    const { rig } = this.world;
    if (rig.moves !== this.moves) {
      this.moves = rig.moves;
      // Taken by hand, rather than sent on another flight: nothing waits for the camera any more.
      if (!rig.isFlying) this.world.assets.hurry();
      if (this.steering) this.letGo();
    }
    if (this.steering && !this.mayFly) this.letGo();
  }

  // ---------------------------------------------------------------------------
  // The run

  /** Begins a run, or goes on with one that was paused. */
  private start() {
    const returns = this.mayFly && !this.steering;
    this.steering = this.mayFly;
    if (this.act === 'finale') {
      this.playFinale();
    } else if (this.act !== 'arrival' || (returns && this.hasArrived(this.beat!))) {
      this.next();
    } else {
      this.bill.setFollowing(this.steering);
      // The camera was taken away from an arrival that is still under way.
      if (returns) this.flyTo(this.beat!);
    }
  }

  private next() {
    const s = this.store.state;
    const from = this.beat ? ORDER.indexOf(this.beat) + 1 : ORDER.findIndex((a) => !isArrived(a, s));
    const next = from < 0 ? undefined : ORDER.slice(from).find((a) => this.isLit(a));
    if (!next) {
      this.playFinale();
      return;
    }
    this.present(next, this.phaseOpenedBy(next));
    // Without a flight to look at, the arrival waits until the card of its phase has been read.
    this.ownFrom = this.steering ? 0 : this.cardLeft;
    this.glideTo(next.arrivalYear, GLIDE, this.ownFrom);
  }

  /** The present arrival has been filtered out. */
  private skip() {
    if (this.store.state.playing) this.next();
    else this.leave();
  }

  /** Turns to an arrival, by way of the card of the phase that it opens. The year follows on its own. */
  private present(asset: MoonAsset, phase?: Phase) {
    this.act = 'arrival';
    this.beat = asset;
    this.isStill = prefersReducedMotion();
    this.t = this.ownFrom = this.restAt = this.cardLeft = 0;
    if (phase) this.showCard(phase, this.steering ? CARD.passing : CARD.passing / this.store.state.speed);
    else this.showCaption(asset);
    this.introduced = 0;
    this.bill.setFollowing(this.steering);
    if (this.steering) this.flyTo(asset);
  }

  private playFinale() {
    const { speed } = this.store.state;
    const shown = ORDER.filter((a) => this.isShown(a)).length;
    this.act = 'finale';
    this.beat = null;
    this.t = this.cardLeft = 0;
    this.restAt = this.ownFrom = this.steering ? FINALE * this.pace : FINALE / speed;
    this.bill.show({
      title: `The planned base, ${formatYear(END, END)}`,
      line: shown === ORDER.length ? `${shown} of ${shown} assets on the surface` : `Showing ${shown} of ${ORDER.length} assets`,
    });
    this.bill.setFollowing(this.steering);
    if (this.steering) this.flyHome();
    this.glideTo(END, this.restAt);
  }

  /** Measuring needs a view that stands still. */
  private get mayFly() {
    return this.follows && !this.world.groundClick;
  }

  private get pace() {
    return this.store.state.speed > 1 ? QUICK_PACE : 1;
  }

  private flyTo(asset: MoonAsset) {
    this.world.rig.focusOn(framingOf(asset), { pace: this.pace });
    this.claimFlight();
    this.events.onView(null);
  }

  private flyHome() {
    this.world.rig.flyToView(OVERVIEW, { duration: FINALE * this.pace });
    this.claimFlight();
    this.events.onView(OVERVIEW.id);
  }

  private claimFlight() {
    const { rig } = this.world;
    this.moves = rig.moves;
    this.restAt = this.t + rig.flightSeconds;
  }

  /** The camera is the visitor's from here on. */
  private letGo() {
    this.steering = false;
    this.ownFrom = Math.max(this.t, this.ownFrom);
    if (this.act === 'arrival' || this.act === 'finale') this.bill.setFollowing(false);
  }

  /** True once an asset has touched down or its build has begun. */
  private hasArrived(asset: MoonAsset): boolean {
    return this.world.assets.arrivedAgo(asset.id) < Infinity;
  }

  /** True once the arrival has happened and has been looked at. */
  private isOver(asset: MoonAsset): boolean {
    if (!this.hasArrived(asset)) return false;
    const { assets } = this.world;
    const { speed } = this.store.state;
    const ago = assets.arrivedAgo(asset.id);
    // A landing that was under way when the visitor took the camera is not talked over.
    if (!this.steering) return this.t >= this.ownFrom + OWN_PACE / speed && ago >= 1 / speed;
    const still = REST.still / speed;
    const moving = assets.hasLanding(asset.id) ? REST.lander / speed : BUILD + REST.other / speed;
    return Math.min(ago, this.t - this.restAt) >= (this.isStill ? still : moving);
  }

  /** Takes the box away once nothing is going on. */
  private end() {
    this.act = 'none';
    this.cardLeft = 0;
    this.bill.hide();
  }

  // ---------------------------------------------------------------------------
  // The year

  /**
   * Sends the year on its way after `wait` seconds. `again`: the year of an asset that is to arrive before the
   * visitor's eyes even if it is there already; going back, the year turns round just before it.
   */
  private glideTo(year: number, seconds: number, wait = 0, again = Infinity) {
    const g = this.glide;
    g.from = this.store.state.year;
    g.to = year;
    g.turn = g.from >= again ? Math.min(year, again - 0.01) : year;
    g.t = -wait;
    g.seconds = prefersReducedMotion() ? 0 : seconds;
    this.gliding = true;
  }

  private moveYear(dt: number) {
    const g = this.glide;
    // A pause holds back a year that has not set out yet.
    if (g.t < 0 && !this.store.state.playing) return;
    g.t += dt;
    if (g.t < 0) return;
    if (g.t < g.seconds) {
      const k = g.t / g.seconds;
      this.putYear(g.from + (g.turn - g.from) * k * k * (3 - 2 * k));
      return;
    }
    this.gliding = false;
    this.putYear(g.turn);
    this.putYear(g.to);
  }

  /** Shows a year. In the tick in which the awaited asset arrives, its arrival is timed for the camera. */
  private putYear(year: number) {
    const { beat, store, world } = this;
    const before = store.state;
    this.set({ year });
    if (!beat || !this.steering || isArrived(beat, before) || !isArrived(beat, store.state)) return;
    world.assets.stage(beat.id, world.rig.flightSeconds, store.state.speed > 1 ? SETTLE.quick : SETTLE.calm);
  }

  /** Changes the state without mistaking the change for one of the visitor's. */
  private set(patch: Partial<AppState>) {
    this.store.set(patch);
    this.seen = this.store.state;
  }

  // ---------------------------------------------------------------------------
  // What the box says

  private isShown(asset: MoonAsset): boolean {
    return matchesFacets(asset, this.store.state);
  }

  /** Not dimmed by the search either. What lies in the dark is not worth a journey. */
  private isLit(asset: MoonAsset): boolean {
    return this.isShown(asset) && isSearchMatch(asset, this.store.state.search);
  }

  /** The assets that come with a phase, rather than having been there before. */
  private newIn(phase: Phase): MoonAsset[] {
    return ORDER.filter((a) => firstPhase(a) === phase.id && this.isLit(a));
  }

  /** The phase that begins with this arrival, unless it has just been introduced. */
  private phaseOpenedBy(asset: MoonAsset): Phase | undefined {
    const phase = data.phases.find((p) => p.id === firstPhase(asset));
    return phase && phase.id !== this.introduced && this.newIn(phase)[0] === asset ? phase : undefined;
  }

  private showCard(phase: Phase, seconds: number) {
    const arrivals = this.newIn(phase);
    const until = phase.endYear >= END ? formatYear(END, END) : String(phase.endYear);
    const over = `${phase.name} · ${phase.startYear}–${until}`;
    const names = arrivals.map((a) => a.shortName).join(', ') || 'No arrivals with these filters';
    const line = arrivals.length > 3 ? `${arrivals.length} arrivals` : names;
    this.cardLeft = seconds;
    this.bill.show({ over, title: phase.title, line, color: phase.color });
    this.events.announce(`${over}. ${phase.title}. ${line}`);
  }

  private showCaption(asset: MoonAsset) {
    const facts = [`Target: ${targetOf(asset)}`, asset.site.replace(' — ', ', ')];
    this.bill.show({ title: asset.shortName, line: facts.join('\n') });
    this.events.announce([asset.shortName, ...facts].join('. '));
  }
}

/** The last of the dates an asset is planned for: the one on the Moon. */
function targetOf(asset: MoonAsset): string {
  const last = asset.targetTimeframe.split(' · ').pop()!;
  return last.replace(/ target$/, '');
}
