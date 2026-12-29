import { assetById, data, dateToYear, formatDate, statusOf } from '../data';
import { kindOf, middleOf, placeById } from '../data/places';
import type { CameraView, CategoryId, MoonAsset, StatusId } from '../data/types';
import { hasActiveFilters, isArrived, matchesFacets, visualState, type Actions } from '../logic';
import type { VisualState } from '../scene/assets';
import type { QualityProfile, QualitySetting } from '../scene/quality';
import type { World } from '../scene/world';
import type { AppState, PlaySpeed, Store } from '../state';
import { saveSetting } from '../storage';
import { CloseRequest } from './closeRequest';
import { Directory } from './directory';
import { $, el, esc, icon } from './dom';
import { Disclosure, isolate, isTextEntry } from './focus';
import { ControlHint } from './hint';
import { Inspector } from './inspector';
import { Keyboard, type Command } from './keyboard';
import { hudMarkup } from './markup';
import type { MeasureTool } from './measure';
import { Minimap } from './minimap';
import { Notifier } from './notify';
import { PhotoMode } from './photo';
import { framingOf, Playback } from './playback';
import { isSearchMatch } from './search';
import { BottomSheet, type SheetStop } from './sheet';
import { describe, Timeline, type Stop } from './timeline';
import { Tour } from './tour';
import { UpdatesPanel, UpdateTracker } from './updates';
import { DOUBLE_CLICK_MS, shareUrl, Trail } from './urlState';
import {
  centreInStrip,
  hasRoomForDirectory,
  isDirectoryFullScreen,
  isDirectoryModal,
  isSheetLayout,
  isShortLayout,
  prefersReducedMotion,
} from './viewport';
import { WakeLock } from './wakeLock';

export const INTRO_UNAVAILABLE = 'The intro video is not available right now.';

export interface HudActions extends Actions {
  drive(): void;
  land(): void;
}

/** The full-screen directory has slid in after this long. */
const COVER_MS = 340;
/** `--gap` of the style sheets (px). */
const PANEL_GAP = 10;
const SPEEDS: PlaySpeed[] = [0.5, 1, 2];
/** Seconds for which the name of a lone arrival goes before the others. */
const NEWCOMER_S = 3;
/** Craters and mountains are named from this distance (m) on. */
const PLACE_NAMES_FROM = 700;
/** Choosing a category from farther away than this (m) closes in on what is left, up to the second distance. */
const CATEGORY_FLIGHT = { from: 1500, nearest: 300 };
const { start: START, end: END } = data.timelineRange;
/** The whole base in one picture, for the end of the tour. */
const TOUR_FINALE: CameraView = {
  id: 'tour-finale',
  label: '',
  target: { x: 190, z: 60 },
  distance: 1150,
  azimuthDeg: 24,
  elevationDeg: 24,
  portrait: { target: { x: 250, z: 70 }, distance: 1500, azimuthDeg: 72, elevationDeg: 28 },
};
/** A landing that is watched again begins this long (s) before the touchdown. */
const REPLAY_FROM = 5;

/** What the tour changes and gives back at the end. */
type BeforeTour = Pick<AppState, 'category' | 'statuses' | 'phases' | 'search' | 'year' | 'buildMode'>;

/** The interface over the 3D view: turns input into state changes and state into DOM. */
export class Hud {
  /** The address, and the entries of the browser's history. */
  readonly trail: Trail;
  private root = document.getElementById('ui')!;
  private notes: Notifier;
  private tracker = new UpdateTracker();
  private directory: Directory;
  private inspector: Inspector;
  private updates: UpdatesPanel;
  private timeline: Timeline;
  private playback: Playback;
  private tour: Tour;
  private minimap: Minimap;
  private keyboard: Keyboard;
  private photo: PhotoMode;
  private measure: MeasureTool | null = null;
  private beforeTour: BeforeTour | null = null;
  private labelEls = new Map<string, HTMLElement>();
  private placeEls = new Map<string, HTMLElement>();

  private directoryPanel: Disclosure;
  private detailPanel: Disclosure;
  private updatesPanel: Disclosure;
  private menuPanel: Disclosure;
  private detailSheet: BottomSheet;
  private updatesSheet: BottomSheet;
  private sheetHeight = 0;
  private closeHelp: (() => void) | null = null;
  private backGesture = new CloseRequest(
    () => this.closesOnBack,
    () => (this.photo.active ? this.photo.set(false) : this.escape(null)),
  );
  private wakeLock = new WakeLock();
  private hint: ControlHint;

  /** The named view on screen, and the count of camera moves (`rig.moves`) that brought it there. */
  private activeView: string | null = data.views[0].id;
  private viewMoves = 0;
  /** That count for the last flight to a category. While it holds, the view is not the visitor's own. */
  private categoryMoves = -1;
  /** When something was last picked (ms). */
  private pickedAt = -Infinity;
  private revealed = false;
  /** Another mode (driving) has the screen and the keyboard. */
  private suspended = false;
  /** The intro is being replayed on top of the interface. */
  private covered = false;
  private wasModal = isDirectoryModal();
  /** The directory was closed because it would have covered the scene, not by the visitor. */
  private reopenDirectory = false;
  /** Stops the scene once the directory covers it, and whether that has happened. */
  private coverTimer = 0;
  private resting = false;
  private minimapClock = 0;
  private minimapVisible = false;
  private scaleClock = 0;
  private lastMetresPerPixel = 0;
  private heading = NaN;
  private needle: HTMLElement;
  // Change-detection keys, so playback never repaints what has not changed.
  private visualKey = '';
  private arrivedKey = '';

  constructor(
    private store: Store,
    private world: World,
    private actions: HudActions,
  ) {
    const { root } = this;
    // Nothing in here can be focused or clicked until reveal().
    root.inert = true;
    root.innerHTML = hudMarkup();
    const directory = $('.explorer', root);
    const detail = $('[data-panel="detail"]', root);
    const updates = $('[data-panel="updates"]', root);

    this.notes = new Notifier($('[data-toast]', root));
    this.needle = $('.needle', root);
    this.directory = new Directory(directory, store, this.tracker, (id) => this.pick(id));
    this.inspector = new Inspector(detail, this.tracker, (id) => world.assets.hasLanding(id));
    this.updates = new UpdatesPanel(updates, this.tracker);
    this.timeline = new Timeline($('.timeline', root), {
      onSeek: (year) => this.seek(year),
      onStop: (stop) => this.goToMilestone(stop),
    });
    this.playback = new Playback(root, store, world, this.timeline, {
      onLayout: () => this.syncInsets(),
      onView: (id) => {
        this.activeView = id;
        this.paintViews();
      },
      onFollow: () => this.measure?.toggle(false),
      announce: (text) => this.notes.announce(text),
    });
    this.tour = new Tour(root, store, {
      onStop: (asset, i, total) => {
        actions.select(asset.id);
        this.notes.announce(`Tour stop ${i + 1} of ${total}: ${asset.name}, ${asset.targetTimeframe}.`);
      },
      onComplete: () => this.completeTour(),
    });
    this.minimap = new Minimap(world.terrain, data.terrain.features, data.assets, world.sunDir, {
      onPickPoint: (x, z) => actions.flyToPoint(x, z),
      onPickAsset: (id) => this.pick(id),
      onHoverAsset: (id) => store.set({ hoveredId: id }),
      onPull: (dx, dz) => world.rig.pull(dx, dz),
    });
    $('.map-tools', root).insertBefore(this.minimap.root, $('.zoom-stack', root));
    // Observed, because asking for the layout every frame would force a reflow during playback.
    new ResizeObserver(([entry]) => (this.minimapVisible = entry.contentRect.width > 0)).observe(this.minimap.root);
    this.photo = new PhotoMode(root, world, {
      onToggle: (on) => this.onPhotoMode(on),
      fileName: () => this.photoName(),
      onError: () => this.notes.toast('The image could not be saved.'),
      movementKeys: true,
    });

    this.directoryPanel = new Disclosure(directory);
    this.detailPanel = new Disclosure(detail);
    this.updatesPanel = new Disclosure(updates, '.panel-title');
    this.menuPanel = new Disclosure($('[data-layers]', root), 'button');
    const sheetEvents = (close: () => void) => ({
      onResize: (px: number) => {
        this.sheetHeight = px;
        this.syncInsets();
      },
      onDismiss: close,
    });
    const makeSheet = (panel: HTMLElement, close: () => void) =>
      new BottomSheet(panel, $('[data-sheet-handle]', panel), $('.panel-scroll', panel), sheetEvents(close));
    this.detailSheet = makeSheet(detail, () => actions.select(null));
    this.updatesSheet = makeSheet(updates, () => store.set({ updatesOpen: false }));

    this.keyboard = new Keyboard({
      // Photo mode lets only the movement keys through.
      isBlocked: () => !this.revealed || this.suspended || this.covered || this.closeHelp !== null,
      escape: (target) => this.escape(target),
      command: (c) => this.runCommand(c),
      view: (i) => data.views[i] && this.goView(data.views[i].id),
      move: (...input) => world.rig.setMoveInput(...input),
    });

    this.trail = new Trail(store, world, () => this.activeView);
    this.hint = new ControlHint($('[data-hint]', root), world.rig, () => this.syncInsets());
    this.mountLabels();
    this.bind();
    this.render(store.state, store.state, true);
    store.subscribe((s, prev) => {
      world.wake();
      this.render(s, prev);
    });
    this.onResize();
    // Text measured in a fallback font is remeasured once the real one is in.
    void document.fonts.ready.then(() => world.labels.remeasure());
  }

  /** The camera has settled: bring the interface in and start the clocks that depend on being seen. */
  reveal() {
    if (this.revealed) return;
    this.revealed = true;
    this.root.inert = false;
    document.body.classList.remove('booting');
    document.body.classList.add('revealed');
    this.syncInsets();
    if (!this.store.state.selectedId) this.hint.show();
  }

  /** Keeps focus and shortcuts out of the interface during the intro and the bare view from orbit. */
  setCovered(on: boolean) {
    this.covered = on;
    this.root.inert = on || this.suspended;
    if (on) this.keyboard.release();
  }

  /** Hides the interface and gives up the keyboard while another mode (driving) runs. */
  setSuspended(on: boolean) {
    this.suspended = on;
    this.root.inert = on || this.covered;
    this.world.labels.enabled = !on && this.store.state.labels;
    if (on) {
      this.measure?.toggle(false);
      this.setMenu(false);
      this.timeline.hideTip();
      this.keyboard.release();
    }
    this.syncInsets();
    this.restWhileCovered();
  }

  /** False while the intro or the first camera move still has the screen. */
  get isRevealed(): boolean {
    return this.revealed;
  }

  get photographing() {
    return this.photo.active;
  }

  /** The Drive buttons say how far an unfinished site survey has got; `null` when there is none. */
  setSurveyProgress(progress: { logged: number; total: number } | null) {
    const count = progress ? `${progress.logged}/${progress.total}` : '';
    const name = progress ? 'Continue the site survey' : 'Drive a rover';
    for (const button of this.root.querySelectorAll<HTMLElement>('[data-act="drive"]')) {
      const isRow = button.classList.contains('menu-row');
      const label = button.querySelector('span');
      if (label) label.textContent = isRow ? name : `Drive ${count}`.trimEnd();
      if (isRow) continue;
      button.setAttribute('aria-label', progress ? `${name} (${progress.logged} of ${progress.total} logged)` : name);
      if (button.title) button.title = progress ? `${name}, ${progress.logged} of ${progress.total} logged (G)` : `${name} (G)`;
    }
  }

  toast(message: string, ms?: number) {
    this.notes.toast(message, ms);
  }

  /** Takes back the message on screen. */
  hideToast() {
    this.notes.hide();
  }

  /** Takes away what lies over the map or hides the interface, because the visitor is going somewhere else. */
  closeOverlays() {
    this.closeHelp?.();
    this.photo.set(false);
    this.setMenu(false);
  }

  // ---------------------------------------------------------------------------
  // Events

  private bind() {
    this.root.addEventListener('click', (e) => {
      // Before the button does its work, which may put the focus somewhere.
      releaseFocus(e);
      this.onClick(e);
    });
    // A trackpad pinch over a panel would magnify the whole page.
    this.root.addEventListener('wheel', (e) => e.ctrlKey && e.preventDefault(), { passive: false });
    this.store.subscribe((s, prev) => {
      if (s.tourStep >= 0 && prev.tourStep < 0) this.trail.step();
    });
    window.addEventListener('resize', () => this.onResize());
    document.addEventListener('pointerdown', (e) => {
      const t = e.target as HTMLElement;
      if (this.menuPanel.open && !t.closest('[data-layers], [data-act="layers"]')) this.setMenu(false);
    });
    // Reading or scrolling in the panel keeps the tour where it is.
    for (const type of ['wheel', 'pointerdown', 'keydown']) {
      $('[data-panel="detail"]', this.root).addEventListener(type, () => this.tour.holdOff(), { passive: true });
    }
  }

  private onClick(e: MouseEvent) {
    const from = e.target as HTMLElement;
    if (from.matches('[data-modal]')) {
      this.closeHelp?.();
      return;
    }
    const t = from.closest<HTMLElement>(
      '[data-act],[data-view],[data-cat],[data-status],[data-phase-filter],[data-feed-cat],[data-id],[data-mode],[data-phase],[data-layer],[data-nav],[data-feed-asset],[data-timeline-update],[data-quality],[data-suggest]',
    );
    if (!t) return;
    const { store } = this;
    const s = store.state;
    const d = t.dataset;
    if (d.act) this.runAction(d.act);
    else if (d.view) this.goView(d.view);
    else if (d.id) this.pick(d.id);
    else if (d.feedAsset) this.pick(d.feedAsset);
    else if (d.cat) this.toggleCategory(d.cat as CategoryId);
    else if (d.status) store.set({ statuses: toggled(s.statuses, d.status as StatusId) });
    else if (d.phaseFilter) store.set({ phases: toggled(s.phases, Number(d.phaseFilter)) });
    else if (d.feedCat) this.updates.toggleCategory(d.feedCat as CategoryId);
    else if (d.timelineUpdate) this.showUpdateOnTimeline(d.timelineUpdate);
    else if (d.mode) this.setMode(d.mode as AppState['buildMode']);
    else if (d.phase) this.showPhase(Number(d.phase));
    else if (d.layer) this.toggleLayer(d.layer as 'labels' | 'grid' | 'holograms');
    else if (d.quality) this.world.quality.setSetting(d.quality as QualitySetting);
    else if (d.nav) this.stepSelection(Number(d.nav));
    else if (d.suggest) store.set({ search: d.suggest });
  }

  private runAction(act: string) {
    const { store } = this;
    const s = store.state;
    const handlers: Record<string, () => void> = {
      play: () => this.togglePlay(),
      updates: () => store.set({ updatesOpen: !s.updatesOpen, selectedId: s.updatesOpen ? s.selectedId : null }),
      'close-updates': () => store.set({ updatesOpen: false }),
      'close-detail': () => this.actions.select(null),
      focus: () => s.selectedId && this.actions.select(s.selectedId),
      layers: () => this.setMenu(!this.menuPanel.open),
      explorer: () => {
        if (s.explorerOpen) this.reopenDirectory = false;
        store.set({ explorerOpen: !s.explorerOpen });
        if (!isDirectoryModal()) saveSetting('directory', !s.explorerOpen);
      },
      search: () => this.openSearch(),
      filters: () => this.directory.toggleFilters(),
      disclaimer: () => this.toggleDisclaimer(),
      'zoom-in': () => this.actions.zoom(0.7),
      'zoom-out': () => this.actions.zoom(1.4),
      north: () => this.actions.resetNorth(),
      home: () => this.goView(data.views[0].id),
      holo: () => this.toggleLayer('holograms'),
      'clear-search': () => this.clearSearch(),
      'clear-facets': () => store.set({ category: 'all', statuses: [], phases: [] }),
      'clear-all': () => store.set({ category: 'all', statuses: [], phases: [], search: '' }),
      'feed-reset': () => this.updates.reset(),
      'milestone-prev': () => this.stepMilestone(-1),
      'milestone-next': () => this.stepMilestone(1),
      speed: () => this.setPlayback({ speed: SPEEDS[(SPEEDS.indexOf(s.speed) + 1) % SPEEDS.length] }),
      loop: () => this.setPlayback({ loop: !s.loop }),
      intro: () => this.replayIntro(),
      tour: () => this.toggleTour(),
      'tour-stop': () => this.tour.stop(),
      'tour-pause': () => this.tour.togglePause(),
      'tour-next': () => this.tour.step(1),
      'tour-prev': () => this.tour.step(-1),
      help: () => void this.toggleHelp(),
      measure: () => void this.toggleMeasure(),
      share: () => this.share(),
      photo: () => this.photo.set(true),
      drive: () => this.actions.drive(),
      land: () => this.actions.land(),
      'show-asset-timeline': () => this.showSelectedOnTimeline(),
      'watch-landing': () => this.watchLanding(),
    };
    // Everything in the menu except the switches leaves it.
    if (this.menuPanel.open && !['layers', 'speed', 'loop'].includes(act)) this.setMenu(false);
    handlers[act]?.();
  }

  private runCommand(command: Command) {
    const { store } = this;
    const handlers: Record<Command, () => void> = {
      play: () => (this.tour.running ? this.tour.togglePause() : this.togglePlay()),
      help: () => this.runAction('help'),
      home: () => this.runAction('home'),
      'asset-prev': () => this.stepSelection(-1),
      'asset-next': () => this.stepSelection(1),
      'milestone-prev': () => this.stepMilestone(-1),
      'milestone-next': () => this.stepMilestone(1),
      search: () => this.openSearch(),
      labels: () => this.toggleLayer('labels'),
      grid: () => this.toggleLayer('grid'),
      holograms: () => this.toggleLayer('holograms'),
      focus: () => this.runAction('focus'),
      north: () => this.actions.resetNorth(),
      tour: () => this.toggleTour(),
      updates: () => this.runAction('updates'),
      measure: () => this.runAction('measure'),
      mode: () => this.setMode(store.state.buildMode === 'year' ? 'full' : 'year'),
      drive: () => this.actions.drive(),
      photo: () => this.photo.set(true),
    };
    handlers[command]();
  }

  /** Esc closes one thing at a time, innermost first. */
  private escape(target: EventTarget | null): boolean {
    const { store } = this;
    const s = store.state;
    if (!this.revealed || this.suspended || this.covered) return false;
    if (this.closeHelp) this.closeHelp();
    else if (this.menuPanel.open) this.setMenu(false);
    else if (isTextEntry(target)) {
      if (target instanceof HTMLInputElement && target.matches('[data-search]') && s.search) store.set({ search: '' });
      else if (isDirectoryModal() && s.explorerOpen) this.runAction('explorer');
      else (target as HTMLElement).blur();
    } else if (s.explorerOpen && isDirectoryModal()) this.runAction('explorer');
    else if (this.measure?.active) this.measure.toggle(false);
    else if (this.tour.running) this.tour.stop();
    else if (s.updatesOpen) store.set({ updatesOpen: false });
    else if (s.selectedId) this.actions.select(null);
    else return false;
    return true;
  }

  /** True while Back on a phone means `escape`. Otherwise the browser goes back through the places that were visited. */
  private get closesOnBack(): boolean {
    const s = this.store.state;
    if (!this.revealed || this.suspended || this.covered) return false;
    return (
      this.photo.active ||
      this.closeHelp !== null ||
      this.measure?.active === true ||
      this.menuPanel.open ||
      (s.explorerOpen && this.wasModal) ||
      s.updatesOpen ||
      // Opened by a link: there is nowhere to go back to.
      (s.selectedId !== null && !this.trail.leadsBack)
    );
  }

  private onResize() {
    this.detailSheet.settle();
    this.updatesSheet.settle();
    this.fitDirectory();
    this.syncInsets();
    this.restWhileCovered();
    this.showActiveView();
    this.world.labels.remeasure();
    this.world.rig.reframe();
  }

  /** The scene takes a break while the directory covers all of it, which saves battery and heat on phones. */
  private restWhileCovered() {
    window.clearTimeout(this.coverTimer);
    if (this.store.state.explorerOpen && isDirectoryFullScreen() && !this.suspended && !this.photo.active) {
      this.coverTimer = window.setTimeout(() => {
        this.resting = true;
        this.world.stop();
      }, COVER_MS);
    } else if (this.resting) {
      this.resting = false;
      this.world.start();
    }
  }

  /** Closes the directory when the window becomes so small that it would cover the scene, until there is room again. */
  private fitDirectory() {
    const modal = isDirectoryModal();
    if (modal !== this.wasModal) {
      this.wasModal = modal;
      // An on-screen keyboard also shrinks the window; whoever is typing keeps the panel.
      const typing = $('.explorer', this.root).contains(document.activeElement) && isTextEntry(document.activeElement);
      if (modal && this.store.state.explorerOpen && !typing) {
        this.reopenDirectory = true;
        this.store.set({ explorerOpen: false });
      }
    }
    if (this.reopenDirectory && hasRoomForDirectory()) {
      this.reopenDirectory = false;
      this.store.set({ explorerOpen: true });
    }
  }

  // ---------------------------------------------------------------------------
  // Commands

  /** Goes to an asset, clearing any filter that hides it so the camera never flies to bare ground, or to a place. */
  pick(id: string) {
    const asset = assetById.get(id);
    const place = placeById.get(id);
    const s = this.store.state;
    if (!asset && !place) return;
    this.pickedAt = performance.now();
    if (id !== s.selectedId) this.trail.step();
    if (asset && !matchesFacets(asset, s)) {
      this.store.set({ category: 'all', statuses: [], phases: [] });
      this.notes.toast(`Filters cleared to show ${asset.shortName}.`);
    }
    this.actions.select(id);
    if (place) this.notes.announce(`${place.name}. ${kindOf(place)}.`);
  }

  /** Something in the scene was clicked, or its name. */
  pickInScene(id: string) {
    if (!this.hasJustPicked) this.pick(id);
  }

  /** True for the second of two quick clicks, which meets whatever passes by: the camera is on its way already. */
  get hasJustPicked(): boolean {
    return performance.now() - this.pickedAt < DOUBLE_CLICK_MS;
  }

  private stepSelection(dir: number) {
    const next = this.directory.neighbour(this.store.state.selectedId, dir);
    if (next) this.actions.select(next.id);
  }

  private goView(id: string) {
    if (id !== this.activeView) this.trail.step(id);
    this.showView(id);
  }

  /** Shows a named view, on a flight or, with `cut`, at once. For what the visitor asked for there is `goView`. */
  showView(id: string, cut = false) {
    const view = data.views.find((v) => v.id === id);
    if (cut && view) this.world.rig.jumpToView(view);
    else this.actions.view(id);
    this.activeView = id;
    this.paintViews();
  }

  /** Shows one category of assets, or all again. Seen from afar, the few that are left would be lost on the map. */
  private toggleCategory(id: CategoryId) {
    const { rig } = this.world;
    const isOn = this.store.state.category !== id;
    this.store.set({ category: isOn ? id : 'all' });
    const s = this.store.state;
    const isFar = rig.distance >= CATEGORY_FLIGHT.from || rig.moves === this.categoryMoves;
    if (!isOn || !isFar || s.selectedId || s.playing || this.measure?.active) return;
    const shown = data.assets.filter((a) => visualState(a, s) !== 'hidden');
    if (!shown.length) return;
    rig.flyToFit(shown.map(framingOf), { nearest: CATEGORY_FLIGHT.nearest });
    this.categoryMoves = rig.moves;
  }

  /** Scrubbing only means something in "by year" mode, so it switches to it. */
  private seek(year: number) {
    this.store.set({ year, buildMode: 'year', playing: false });
  }

  private setMode(mode: AppState['buildMode']) {
    this.timeline.hideTip();
    this.store.set({ buildMode: mode, playing: false });
  }

  /** Playing and pausing. What happens then is up to the director in playback.ts. */
  private togglePlay() {
    const s = this.store.state;
    if (s.playing) {
      this.store.set({ playing: false });
      return;
    }
    this.measure?.toggle(false);
    this.store.set({ playing: true, buildMode: 'year', year: s.year >= END - 0.01 ? START : s.year, selectedId: null });
  }

  private setPlayback(patch: Partial<Pick<AppState, 'speed' | 'loop'>>) {
    this.store.set(patch);
    this.playback.saveSettings();
  }

  private stepMilestone(dir: -1 | 1) {
    this.playback.step(dir);
  }

  /** Goes to the first day of a phase, and to where its arrivals will stand. */
  private showPhase(id: number) {
    const phase = data.phases.find((p) => p.id === id)!;
    this.timeline.hideTip();
    this.seek(phase.startYear);
    this.goView(this.playback.showPhase(phase));
  }

  private goToMilestone(stop: Stop) {
    this.seek(stop.year);
    if (stop.assetId) this.pick(stop.assetId);
    this.notes.announce(describe(stop));
  }

  private showUpdateOnTimeline(updateId: string) {
    const update = data.updates.find((u) => u.id === updateId);
    if (!update) return;
    this.seek(Math.min(END, Math.max(START, dateToYear(update.date))));
    const id = update.assetIds.find((a) => assetById.has(a));
    if (id) this.pick(id);
    this.notes.toast(`Timeline moved to ${formatDate(update.date)}.`);
  }

  private showSelectedOnTimeline() {
    const a = assetById.get(this.store.state.selectedId ?? '');
    if (!a) return;
    this.timeline.hideTip();
    this.seek(Math.min(END, Math.max(START, a.arrivalYear)));
    this.world.assets.stage(a.id, 0);
  }

  /** Lets the selected lander, which stands there already, come down once more. */
  private watchLanding() {
    const a = assetById.get(this.store.state.selectedId ?? '');
    if (!a) return;
    if (isSheetLayout()) this.detailSheet.setOpen(true, 'peek');
    this.world.rig.focusOn(framingOf(a));
    this.world.assets.land(a.id, -REPLAY_FROM);
  }

  private toggleLayer(layer: 'labels' | 'grid' | 'holograms') {
    this.store.set({ [layer]: !this.store.state[layer] });
  }

  private toggleTour() {
    if (this.tour.running) {
      this.tour.stop();
      return;
    }
    this.measure?.toggle(false);
    const { category, statuses, phases, search, year, buildMode } = this.store.state;
    this.beforeTour = { category, statuses, phases, search, year, buildMode };
    this.store.set({
      category: 'all',
      statuses: [],
      phases: [],
      search: '',
      updatesOpen: false,
      // The bar with the tour's buttons needs the room between the panels.
      explorerOpen: this.store.state.explorerOpen && hasRoomForDirectory(),
    });
    this.tour.go(0);
  }

  /** The last stop is done: the tour closes with the whole base, which is the point of it, so no filter comes back. */
  private completeTour() {
    this.beforeTour = null;
    this.store.set({ tourStep: -1, selectedId: null });
    this.world.rig.flyToView(TOUR_FINALE, {
      onDone: () => this.notes.toast('Tour complete. Every planned asset is now on the surface.'),
    });
  }

  /**
   * Gives back what the tour had put aside: always the filters, and also the timeline if the visitor simply stopped
   * the tour. Whoever has gone somewhere else, or is framing a photo or measuring, stays with what is there, and so
   * do filters that were set during the tour.
   */
  private restoreAfterTour() {
    const before = this.beforeTour;
    const asset = this.tour.current;
    if (!before || !asset) return;
    this.beforeTour = null;
    const s = this.store.state;
    const { year, buildMode, ...remembered } = before;
    const filters = hasActiveFilters(s) ? {} : remembered;
    const isStopped = s.selectedId === asset.id && s.year === asset.arrivalYear && s.buildMode === 'year';
    if (!isStopped || this.photo.active || this.measure?.active) {
      this.store.set(filters);
      return;
    }
    const isLater = buildMode === 'full' || year > s.year;
    this.store.set({ ...filters, buildMode, year: Math.max(year, s.year) });
    // They were there before the tour, so they do not arrive now.
    if (isLater) this.world.assets.finish(asset.id);
  }

  private openSearch() {
    this.store.set({ explorerOpen: true });
    this.directory.focusSearch();
  }

  private clearSearch() {
    this.store.set({ search: '' });
    this.directory.focusSearch();
  }

  private toggleDisclaimer() {
    const node = $('.disclaimer', this.root);
    node.setAttribute('aria-expanded', String(node.classList.toggle('open')));
  }

  private replayIntro() {
    if (!this.actions.replayIntro()) this.notes.toast(INTRO_UNAVAILABLE);
  }

  private setMenu(open: boolean) {
    this.menuPanel.set(open);
    this.root.querySelectorAll('[data-act="layers"]').forEach((b) => b.setAttribute('aria-expanded', String(open)));
  }

  private async toggleHelp() {
    if (this.closeHelp) {
      this.closeHelp();
      return;
    }
    const returnTo = document.activeElement;
    const { renderHelp } = await import('./help');
    // A second press while the sheet was loading.
    if (this.closeHelp) return;
    const backdrop = $('[data-modal]', this.root);
    renderHelp(backdrop);
    backdrop.hidden = false;
    const release = isolate(backdrop);
    this.keyboard.release();
    $('.modal', backdrop).focus();
    this.closeHelp = () => {
      this.closeHelp = null;
      release();
      backdrop.hidden = true;
      if (returnTo instanceof HTMLElement) returnTo.focus({ preventScroll: true });
    };
  }

  private async toggleMeasure() {
    if (!this.measure) {
      const { MeasureTool } = await import('./measure');
      // The visitor has gone on to something else while the tool was loading.
      if (this.suspended || this.photo.active) return;
      this.measure ??= new MeasureTool(this.world, {
        onToggle: (on) => {
          document.body.classList.toggle('measuring', on);
          $('[data-measure]', this.root).hidden = !on;
          $('.menu-row[data-act="measure"]', this.root).setAttribute('aria-pressed', String(on));
          if (on) this.tour.stop();
          this.syncInsets();
        },
        onText: (prompt, result) => {
          $('[data-measure-prompt]', this.root).textContent = prompt;
          $('[data-measure-result]', this.root).textContent = result;
        },
      });
    }
    this.measure.toggle();
  }

  /** A link to what is on screen now. */
  viewUrl(): string {
    return shareUrl(this.store.state, this.world.rig, (x, z) => this.world.terrain.heightAt(x, z));
  }

  private share() {
    const url = this.viewUrl();
    const showUrl = () => window.prompt('Copy this link', url);
    if (!navigator.clipboard) showUrl();
    else navigator.clipboard.writeText(url).then(() => this.notes.toast('Link copied. It opens this view.'), showUrl);
  }

  private onPhotoMode(on: boolean) {
    this.world.assets.held = on;
    this.world.labels.enabled = !on && this.store.state.labels;
    this.world.assets.setSelected(on ? null : this.store.state.selectedId);
    this.measure?.hide(on);
    if (on) {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      this.keyboard.release();
      this.setMenu(false);
      this.tour.stop();
      this.store.set({ playing: false, hoveredId: null });
    }
    this.syncInsets();
    this.restWhileCovered();
  }

  private photoName(): string {
    const s = this.store.state;
    const when = s.buildMode === 'full' ? 'full-base' : String(Math.floor(Math.min(s.year, END - 1)));
    return `moon-base-${s.selectedId ?? this.activeView ?? 'view'}-${when}.png`;
  }

  // ---------------------------------------------------------------------------
  // Labels

  private mountLabels() {
    const { labels, assets, terrain, rig } = this.world;
    const hover = (id: string | null) => this.store.set({ hoveredId: assetById.has(id ?? '') ? id : null });
    // Decided by the press: browsers shift the click of a finger to whatever looks clickable nearby.
    let pressed: string | null = null;
    const onPress = (e: PointerEvent) => (pressed = e.target instanceof Node && labels.root.contains(e.target) ? labels.closest(e) : null);
    window.addEventListener('pointerdown', onPress, { capture: true });
    labels.root.addEventListener('click', () => pressed && this.pickInScene(pressed));
    // A name that merely passes under the mouse during a flight is not pointed at.
    const onPoint = (e: PointerEvent) => rig.isFlying || hover(labels.closest(e));
    for (const type of ['pointerover', 'pointermove'] as const) labels.root.addEventListener(type, onPoint);
    labels.root.addEventListener('pointerleave', () => hover(null));
    for (const a of data.assets) {
      const node = el(
        'div',
        'asset-label',
        `<div class="tag"><i class="dot"></i><span>${esc(a.shortName)}</span><span class="yr"></span></div><i class="pin"></i>`,
      );
      node.style.setProperty('--c', $('.explorer', this.root).querySelector<HTMLElement>(`[data-id="${a.id}"]`)!.style.getPropertyValue('--c'));
      this.labelEls.set(a.id, node);
      const priority = () => {
        const s = this.store.state;
        if (s.selectedId === a.id) return 200;
        if (assets.newcomer === a.id && assets.arrivedAgo(a.id) < NEWCOMER_S) return 170;
        if (s.hoveredId === a.id) return 150;
        return isArrived(a, s) ? 40 : 10;
      };
      labels.add(
        a.id,
        node,
        (out) => (assets.stateOf(a.id) === 'hidden' || assets.isDimmed(a.id) ? null : assets.labelAnchor(a.id, out)),
        priority,
        { dot: true },
      );
    }
    for (const f of data.terrain.features) {
      const { x, z } = f.label ?? middleOf(f);
      const y = terrain.heightAt(x, z) + 40;
      const name = el('div', 'feature-label', esc(f.name));
      this.placeEls.set(f.id, name);
      labels.add(
        f.id,
        name,
        (out) => out.set(x, y, z),
        () => {
          // The place that is open goes before the names of all assets.
          if (this.store.state.selectedId === f.id) return 60;
          return rig.distance < PLACE_NAMES_FROM ? -1 : 1;
        },
      );
    }
  }

  /** Tells the camera and the labels which parts of the screen are covered. */
  private syncInsets() {
    const { rig, labels } = this.world;
    if (this.suspended || this.photo.active) {
      rig.setViewInsets(0, 0, 0, 0);
      labels.setObstacles([]);
      return;
    }
    const s = this.store.state;
    const right = $('[data-panel="detail"]', this.root);
    const sidePanel = (s.selectedId !== null || s.updatesOpen) && !isSheetLayout();
    const covered: HTMLElement[] = [$('.timeline', this.root)];
    if (s.explorerOpen) covered.push($('.explorer', this.root));
    if (sidePanel) covered.push(right);
    for (const selector of ['.topbar > .icon-btn', '.brand', '.search-pill', '.views', '.top-actions', '.minimap', '.zoom-stack', '[data-tour]', '[data-measure]', '.hint:not(.gone)', '.playbill.show']) {
      const node = this.root.querySelector<HTMLElement>(selector);
      if (node) covered.push(node);
    }
    // offset* ignores transforms, so these are the settled boxes even while a panel is sliding. The buttons and the
    // hint stand beside an open panel by a transform that stays, so that has to be added.
    const tools = $('.map-tools', this.root);
    const hint = $('[data-hint]', this.root);
    const shiftOf = (node: HTMLElement) => {
      if (sidePanel && !isShortLayout() && tools.contains(node)) return offsetBox(right).x0 - PANEL_GAP - offsetBox(tools).x1;
      if (node === hint) return new DOMMatrixReadOnly(getComputedStyle(hint).transform).m41;
      return 0;
    };
    labels.setObstacles(covered.filter((n) => n.offsetWidth > 0).map((n) => offsetBox(n, shiftOf(n))));

    const topbar = $('.topbar', this.root);
    const top = topbar.offsetTop + topbar.offsetHeight;
    const timeline = window.innerHeight - $('.timeline', this.root).offsetTop;
    rig.setViewInsets(
      s.explorerOpen && !isDirectoryModal() ? $('.explorer', this.root).offsetWidth : 0,
      top,
      sidePanel ? right.offsetWidth : 0,
      Math.max(timeline, isSheetLayout() ? Math.min(this.sheetHeight, window.innerHeight * 0.55) : 0),
    );
  }

  // ---------------------------------------------------------------------------
  // Rendering (state → DOM). Every paint is gated on the slice of state it depends on.

  private render(s: AppState, prev: AppState, force = false) {
    const ch = (...keys: (keyof AppState)[]) => force || keys.some((k) => s[k] !== prev[k]);

    if (ch('selectedId', 'updatesOpen', 'explorerOpen')) this.paintPanels(s, prev, force);
    if (ch('labels')) this.world.labels.enabled = s.labels && !this.photo.active && !this.suspended;
    if (ch('grid')) this.world.terrain.uniforms.uGrid.value = s.grid ? 1 : 0;
    if (ch('selectedId')) this.world.assets.setSelected(s.selectedId);
    if (ch('hoveredId')) this.world.assets.setHovered(s.hoveredId);

    const arrivals = ch('year', 'buildMode') && this.arrivalsChanged(s);
    const filters = ch('category', 'statuses', 'phases', 'search');
    if (arrivals) this.paintArrivals(s);
    if (filters || ch('sort')) this.directory.paint(s);
    if (arrivals || filters || ch('holograms', 'selectedId')) this.paintVisibility(s, !force && ch('year', 'buildMode'));
    if (ch('selectedId', 'hoveredId')) this.paintSelection(s);
    if (s.selectedId && (arrivals || filters || ch('selectedId', 'sort'))) this.paintInspector(s);

    if (ch('updatesOpen') && s.updatesOpen) {
      this.updates.paint();
      if (this.tracker.markAllRead()) this.paintUnread();
    }
    if (ch('year')) this.timeline.paint(s.year);
    if (ch('buildMode', 'playing', 'speed', 'loop')) this.paintTransport(s);
    if (ch('labels', 'grid', 'holograms', 'buildMode')) this.paintLayers(s);
    if (ch('tourStep')) {
      this.paintTour();
      this.syncInsets();
    }
    if (force) {
      this.paintViews();
      this.paintQuality(this.world.quality.profile);
      this.paintUnread();
      return;
    }

    if (ch('playing') && s.playing) this.timeline.hideTip();
    if (ch('labels', 'grid', 'holograms')) {
      saveSetting('layers', { labels: s.labels, grid: s.grid, holograms: s.holograms });
    }
    this.announceChanges(s, prev);
    this.endStaleTour(s, prev);
    // Playback changes the year every frame; the address bar follows when it stops.
    const shared = ch('selectedId', 'year', 'buildMode', 'category', 'statuses', 'phases', 'search', 'sort', 'playing');
    if (shared && !s.playing) this.trail.follow();
  }

  private arrivalsChanged(s: AppState): boolean {
    const key = data.assets.map((a) => (isArrived(a, s) ? '1' : '0')).join('');
    if (key === this.arrivedKey) return false;
    this.arrivedKey = key;
    return true;
  }

  private paintPanels(s: AppState, prev: AppState, force: boolean) {
    this.directoryPanel.set(s.explorerOpen);
    this.detailPanel.set(s.selectedId !== null);
    this.updatesPanel.set(s.updatesOpen);
    document.body.classList.toggle('right-open', s.selectedId !== null || s.updatesOpen);
    const setExpanded = (act: string, open: boolean) =>
      this.root.querySelectorAll(`[aria-controls][data-act="${act}"]`).forEach((b) => b.setAttribute('aria-expanded', String(open)));
    setExpanded('explorer', s.explorerOpen);
    setExpanded('updates', s.updatesOpen);

    // A tour stop shows more of the asset than of its description.
    const opened = s.selectedId !== prev.selectedId;
    const stop: SheetStop | undefined = opened && s.tourStep >= 0 ? 'peek' : undefined;
    if (!s.selectedId && !s.updatesOpen) this.sheetHeight = 0;
    this.detailSheet.setOpen(s.selectedId !== null, stop);
    this.updatesSheet.setOpen(s.updatesOpen);
    this.restWhileCovered();
    if (!force) this.syncInsets();
  }

  /** What the 3D scene shows of an asset. The selected one is always there, whatever the filters hide. */
  private sceneState(a: MoonAsset, s: AppState): VisualState {
    const state = visualState(a, s);
    if (state !== 'hidden' || a.id !== s.selectedId) return state;
    return isArrived(a, s) ? 'solid' : 'ghost';
  }

  private paintVisibility(s: AppState, animate: boolean) {
    const looks = data.assets.map((a) => ({ a, state: this.sceneState(a, s), dimmed: a.id !== s.selectedId && !isSearchMatch(a, s.search) }));
    const key = looks.map((l) => `${l.state}${l.dimmed}`).join();
    if (key === this.visualKey) return;
    this.visualKey = key;
    const { assets } = this.world;
    const arriving = looks.filter((l) => l.state === 'solid' && assets.stateOf(l.a.id) !== 'solid').map((l) => l.a);
    arriving.sort((a, b) => a.arrivalYear - b.arrivalYear);
    const moving = animate && !prefersReducedMotion();
    for (const { a, state, dimmed } of looks) {
      // Several at once go up one after the other, in the order in which they are planned.
      assets.setState(a.id, state, moving, 0.09 * Math.max(0, arriving.indexOf(a)));
      assets.setDimmed(a.id, dimmed);
    }
    if (animate && arriving.length) assets.newcomer = arriving.length === 1 ? arriving[0].id : null;
  }

  private paintArrivals(s: AppState) {
    this.directory.paintArrived(s);
    for (const a of data.assets) {
      const label = this.labelEls.get(a.id)!;
      const arrived = isArrived(a, s);
      label.classList.toggle('future', !arrived);
      const year = $('.yr', label);
      const text = arrived ? '' : String(Math.floor(a.arrivalYear));
      if (year.textContent === text) continue;
      year.textContent = text;
      this.world.labels.remeasure(a.id);
    }
    this.timeline.paintCounts((id) => isArrived(assetById.get(id)!, s));
  }

  private paintSelection(s: AppState) {
    this.directory.paintSelection(s.selectedId, s.hoveredId);
    for (const [id, label] of this.labelEls) {
      label.classList.toggle('selected', id === s.selectedId);
      label.classList.toggle('hover', id === s.hoveredId);
    }
    for (const [id, name] of this.placeEls) name.classList.toggle('selected', id === s.selectedId);
  }

  private paintInspector(s: AppState) {
    const id = s.selectedId!;
    const place = placeById.get(id);
    const wasPlace = this.inspector.showsPlace;
    if (place) {
      this.inspector.showPlace(place);
    } else {
      const a = assetById.get(id)!;
      this.inspector.show(a, isArrived(a, s));
      const { index, total } = this.directory.positionOf(id);
      this.inspector.setPosition(index, total);
    }
    // The panel of a place is only as tall as its text.
    if (place || wasPlace) this.syncInsets();
    this.directory.revealSelected(id);
    // The camera is on its way to that, away from the named views.
    this.leaveView();
  }

  private leaveView() {
    if (!this.activeView) return;
    this.activeView = null;
    this.paintViews();
  }

  private paintViews() {
    this.viewMoves = this.world.rig.moves;
    this.root.querySelectorAll<HTMLElement>('[data-view]').forEach((b) => {
      const on = b.dataset.view === this.activeView;
      b.classList.toggle('active', on);
      if (on) b.setAttribute('aria-current', 'true');
      else b.removeAttribute('aria-current');
    });
    this.showActiveView();
  }

  /** On phones the views are a strip that scrolls sideways. */
  private showActiveView() {
    const active = this.root.querySelector<HTMLElement>('.view-btn.active');
    if (active) centreInStrip(active);
  }

  /** Called by the app when the graphics tier or resolution changes. */
  paintQuality(p: QualityProfile) {
    const { setting } = this.world.quality;
    this.root.querySelectorAll<HTMLElement>('[data-quality]').forEach((b) => {
      const on = b.dataset.quality === setting;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    document.body.dataset.tier = p.tier;
    const scale = `${Math.round(p.pixelRatio * 100) / 100}× resolution`;
    $('[data-quality-readout]', this.root).textContent = setting === 'auto' ? `${p.tier}, ${scale}` : scale;
  }

  private paintLayers(s: AppState) {
    this.root.querySelectorAll<HTMLElement>('[data-layer]').forEach((b) => {
      const on = s[b.dataset.layer as 'labels' | 'grid' | 'holograms'];
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    });
    const holograms = $<HTMLButtonElement>('[data-act="holo"]', this.root);
    holograms.classList.toggle('active', s.holograms);
    holograms.setAttribute('aria-pressed', String(s.holograms));
    // In the full base nothing is still to come.
    holograms.disabled = s.buildMode === 'full';
  }

  private paintTransport(s: AppState) {
    this.root.querySelectorAll<HTMLElement>('[data-mode]').forEach((b) => {
      const on = b.dataset.mode === s.buildMode;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    $('.timeline', this.root).classList.toggle('full-base', s.buildMode === 'full');
    const play = $('[data-act="play"]', this.root);
    play.innerHTML = s.playing ? icon.pause : icon.play;
    play.setAttribute('aria-label', s.playing ? 'Pause timeline' : 'Play timeline');
    this.root.querySelectorAll('[data-speed]').forEach((n) => (n.textContent = `${s.speed}×`));
    this.root.querySelectorAll('[data-act="loop"]').forEach((b) => {
      b.classList.toggle('active', s.loop);
      b.setAttribute('aria-pressed', String(s.loop));
    });
  }

  private paintTour() {
    this.tour.paint();
    this.root.querySelectorAll('[data-act="tour"]').forEach((b) => b.classList.toggle('active', this.tour.running));
    if (!this.tour.running) this.restoreAfterTour();
  }

  private paintUnread() {
    const n = this.tracker.unreadCount;
    const badge = $('[data-unread]', this.root);
    badge.hidden = n === 0;
    badge.textContent = String(n);
    $('.top-actions [data-act="updates"]', this.root).setAttribute(
      'aria-label',
      n ? `Moon Base updates, ${n} new` : 'Moon Base updates',
    );
    this.directory.paintNews();
  }

  private announceChanges(s: AppState, prev: AppState) {
    if (s.search !== prev.search || s.category !== prev.category || s.statuses !== prev.statuses || s.phases !== prev.phases) {
      this.notes.announce(this.directory.summary);
    }
    const a = s.selectedId !== prev.selectedId ? assetById.get(s.selectedId ?? '') : undefined;
    if (!a) return;
    const arrival = isArrived(a, s) ? 'On the surface' : `Arrives ${Math.floor(a.arrivalYear)}`;
    this.notes.announce(`${a.name}. ${statusOf(a.status).label}. ${arrival}.`);
  }

  /** The tour ends when the visitor picks something else, changes the year or closes its panel. */
  private endStaleTour(s: AppState, prev: AppState) {
    if (s.tourStep < 0 || s.tourStep !== prev.tourStep) return;
    const moved = s.selectedId !== prev.selectedId && s.selectedId !== this.tour.current?.id;
    if (!moved && s.year === prev.year && s.buildMode === prev.buildMode) return;
    // Deferred, so listeners finish with the state that caused this.
    queueMicrotask(() => this.tour.stop());
  }

  // ---------------------------------------------------------------------------
  // Per-frame work, called right after the scene was rendered.

  frame(dt: number) {
    const s = this.store.state;
    const { rig } = this.world;
    if (this.suspended) this.playback.leave();
    else this.playback.frame(dt);
    this.tour.frame(dt, rig.isFlying || rig.isInteracting || rig.idleSeconds < 4 || this.closeHelp !== null);

    const heading = Math.round((-rig.heading * 180) / Math.PI);
    if (heading !== this.heading) {
      this.heading = heading;
      this.needle.style.transform = `rotate(${heading}deg)`;
    }
    this.minimapClock += dt;
    if (this.minimapVisible && this.revealed && !this.suspended && this.minimapClock > 0.08) {
      this.minimapClock = 0;
      this.drawMinimap(s);
    }
    this.scaleClock += dt;
    if (this.scaleClock > 0.15) {
      // A named view stays lit only as long as it is what is on screen.
      if (this.suspended || rig.moves !== this.viewMoves) this.leaveView();
      this.trail.watch(this.scaleClock, this.suspended);
      // The box of the playback covers the hint, whose time does not run meanwhile.
      const isBusy = s.selectedId !== null || s.tourStep >= 0 || this.suspended || this.photo.active;
      this.hint.watch(s.playing ? 0 : this.scaleClock, isBusy);
      this.scaleClock = 0;
      this.backGesture.update();
      this.wakeLock.hold(this.isWatched(s));
      this.paintScale(rig.metresPerPixel);
    }
    this.measure?.frame();
  }

  /** Something runs by itself for minutes, without a touch that would keep the screen of a phone lit. */
  private isWatched(s: AppState): boolean {
    return this.suspended || s.playing || (this.tour.running && !this.tour.isPaused);
  }

  private drawMinimap(s: AppState) {
    const { assets, rig } = this.world;
    this.minimap.draw({
      camera: rig.camera,
      target: rig.controls.target,
      selectedId: s.selectedId,
      hoveredId: s.hoveredId,
      dot: (id) => {
        const state = assets.stateOf(id);
        return { visible: state !== 'hidden', dimmed: assets.isDimmed(id), future: state === 'ghost' };
      },
    });
  }

  private paintScale(metresPerPixel: number) {
    if (Math.abs(metresPerPixel - this.lastMetresPerPixel) < this.lastMetresPerPixel * 0.01) return;
    this.lastMetresPerPixel = metresPerPixel;
    const widest = metresPerPixel * 96;
    const decade = 10 ** Math.floor(Math.log10(widest));
    const length = [5, 2, 1].map((k) => k * decade).find((v) => v <= widest) ?? decade;
    $('[data-scale-line]', this.root).style.width = `${(length / metresPerPixel).toFixed(1)}px`;
    $('[data-scale-text]', this.root).textContent = length >= 1000 ? `${length / 1000} km` : `${length} m`;
  }
}

/**
 * A button that was clicked with the mouse or a finger gives up the focus, and so does the list whose row was, so that
 * Space goes back to playing the timeline. The keyboard and screen readers (`detail` is 0) keep their place, and a
 * dialog keeps the focus inside.
 */
function releaseFocus({ detail, target }: MouseEvent) {
  const pressed = detail > 0 && target instanceof Element && target.closest<HTMLElement>('button, .dir-list');
  if (pressed && !pressed.closest('[data-modal]')) pressed.blur();
}

function toggled<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
}

/** Settled box of a HUD element relative to the HUD, which covers the canvas exactly, moved sideways by `dx`. */
function offsetBox(node: HTMLElement, dx = 0) {
  let x0 = node.offsetLeft + dx;
  let y0 = node.offsetTop;
  for (let p = node.offsetParent as HTMLElement | null; p && p.id !== 'ui'; p = p.offsetParent as HTMLElement | null) {
    x0 += p.offsetLeft;
    y0 += p.offsetTop;
  }
  return { x0, y0, x1: x0 + node.offsetWidth, y1: y0 + node.offsetHeight };
}
