import './style.css';
import * as THREE from 'three';
import { assetById, data } from './data';
import { placeById, viewOfRidge } from './data/places';
import type { DriveMode } from './drive/drive';
import type { LandMode } from './land/land';
import { loadSurvey, sameSites, type SavedSurvey } from './drive/survey';
import { isArrived, visualState } from './logic';
import type { QualitySetting } from './scene/quality';
import { SITES } from './scene/models';
import { World, type RenderStats } from './scene/world';
import { Store, type PlaySpeed } from './state';
import { loadSetting } from './storage';
import { Approach } from './orbit/approach';
import { arrive, type RunningFilm } from './ui/arrival';
import { CloseRequest } from './ui/closeRequest';
import { Hud, INTRO_UNAVAILABLE, type HudActions } from './ui/hud';
import { Intro, type IntroState } from './ui/intro';
import { Loader } from './ui/loader';
import { recoverFromContextLoss } from './ui/recovery';
import { readHash, readView } from './ui/urlState';
import { hasRoomForDirectory, isDirectoryModal, isSheetLayout, prefersReducedMotion, watchMagnification } from './ui/viewport';

declare global {
  interface Window {
    __MBE?: {
      ready: boolean;
      select: (id: string | null) => void;
      setYear: (year: number) => void;
      setMode: (mode: 'year' | 'full') => void;
      getState: () => Store['state'];
      project: (id: string) => { x: number; y: number } | null;
      camera: () => { distance: number; flying: boolean; target: { x: number; y: number; z: number } };
      /** Intro video state, plus controls for automation. */
      intro: { readonly state: IntroState; readonly error: string | null; skip(): void; replay(): boolean };
      /** Draw calls, triangles, smoothed frame time and the active graphics tier. */
      stats: () => RenderStats;
      setQuality: (setting: QualitySetting) => void;
      /** The descent under way, for automation. */
      landing: () => LandMode['flight'];
      /** Which Earth day map is in use: the NASA Blue Marble image or the procedural fallback. */
      earth: () => string;
    };
  }
}

const mobile = window.matchMedia('(max-width: 760px), (pointer: coarse)').matches;
const OVERVIEW = data.views[0];
/** The intro film's last shot starts at its lit windows. */
const HABITAT = data.assets.find((a) => a.model === 'habitat')!;

// Persisted preferences and the shareable URL hash seed the initial state.
const layers = loadSetting('layers', { labels: true, grid: false, holograms: true });
const playback = loadSetting<{ speed: PlaySpeed; loop: boolean }>('playback', { speed: 1, loop: false });
const shared = readHash();

const store = new Store({
  year: shared.year ?? data.timelineRange.start,
  buildMode: shared.buildMode ?? 'year',
  holograms: layers.holograms !== false,
  category: shared.category ?? 'all',
  statuses: shared.statuses ?? [],
  phases: shared.phases ?? [],
  search: shared.search ?? '',
  sort: shared.sort ?? 'arrival',
  selectedId: null,
  hoveredId: null,
  labels: layers.labels !== false,
  grid: layers.grid === true,
  playing: false,
  speed: [0.5, 1, 2].includes(playback.speed) ? playback.speed : 1,
  loop: playback.loop === true,
  updatesOpen: false,
  explorerOpen: hasRoomForDirectory(),
  tourStep: -1,
});

const loader = new Loader();
let world: World | null = null;
let hud: Hud | null = null;
let driving: DriveMode | null = null;
/** Driving switched the scene to the full base, so leaving it goes back to the timeline. */
let borrowedFullBase = false;
/** Somebody has pressed Drive, and the rover is not ready yet. */
let boarding = false;
let calledOff = false;
let boardAgain = false;
let patience = 0;
/** What was selected when they did. */
let selectedBefore: string | null = null;
/** The unfinished survey, and what the Drive button shows of it. */
let survey = loadSurvey();
let surveyOnButton: SavedSurvey | null = null;
let ready = false;
let entered = false;
let resumePlaying = false;
/** Starship, flown down to her pad by hand (src/land); `?land` in the address goes straight there. */
let landing: LandMode | null = null;
let approaching: symbol | null = null;
const landsFirst = new URLSearchParams(location.search).has('land');
/**
 * Shown inside Orbital Works, as the ground under the Moon's south pole (src/ui/MoonBase.svelte there). The view comes down from space onto
 * the bare base, with nothing over it; the interface is there once it is asked for.
 */
const framed = window.parent !== window && new URLSearchParams(location.search).has('world');
let bare = framed;
const tell = (what: Record<string, unknown>) => window.parent.postMessage({ src: 'moon', ...what }, location.origin);
/** Starship on her pad, the base beyond her and the Earth over the hills. */
const SHIP = data.assets.find((a) => a.model === 'starship-hls')!.position;
const GROUND: typeof OVERVIEW = { ...OVERVIEW, id: 'ground', target: { x: SHIP.x + 38, z: SHIP.z - 34 }, distance: 330, azimuthDeg: 24, elevationDeg: 8.5, portrait: { target: { x: SHIP.x, z: SHIP.z }, distance: 430, azimuthDeg: 24, elevationDeg: 10 } };
/** With the interface, or the ground alone. */
function setBare(on: boolean) {
  bare = on;
  document.body.classList.toggle('bare', on);
  hud?.setCovered(on);
  if (!on) {
    hud?.reveal();
    prefetchDrive();
  }
}

const intro = new Intro({
  isSceneReady: () => ready,
  onHandOff: ({ replay, film }) => {
    if (!replay) {
      // Under a film that has shown a picture nobody sees it go.
      loader.hide(document.documentElement.hasAttribute('data-intro-live'));
      enter(true, film);
      return;
    }
    // Pick up exactly where the visitor left off.
    hud?.setCovered(false);
    world?.start();
    if (resumePlaying) store.set({ playing: true });
    resumePlaying = false;
  },
  onHurry: () => world?.rig.touched(),
  onReplayStart: () => {
    resumePlaying = store.state.playing;
    store.set({ playing: false, tourStep: -1 });
    hud?.setCovered(true);
  },
  onReplayCovered: () => world?.stop(),
  onReplayUnavailable: () => hud?.toast(INTRO_UNAVAILABLE),
});
/** The intro was on screen at start-up, so the scene deserves a cinematic arrival. */
const introAtBoot = intro.visible || intro.skippedEarly;

const actions: HudActions = {
  select(id) {
    if (!id) {
      store.set({ selectedId: null });
      return;
    }
    const asset = assetById.get(id);
    const place = placeById.get(id);
    if (!world || !(asset ?? place)) return;
    store.set({
      selectedId: id,
      updatesOpen: false,
      explorerOpen: store.state.explorerOpen && !isDirectoryModal(),
    });
    if (place?.type === 'ridge') world.rig.flyToView(viewOfRidge(place));
    else if (place) world.rig.flyToFit([{ x: place.x, z: place.z, radius: place.radius, height: 0 }]);
    if (!asset) return;
    const { x, z } = asset.position;
    world.rig.focusOn({ x, z, height: asset.labelHeight, radius: SITES[asset.model].flat * 0.7 });
    // A stop of the tour or of the timeline has just brought its year up: it arrives before the visitor's eyes.
    world.assets.stage(id, world.rig.flightSeconds);
  },
  view(id) {
    const view = data.views.find((v) => v.id === id);
    if (!view || !world) return;
    store.set({ selectedId: null, updatesOpen: false });
    world.rig.flyToView(view);
  },
  zoom(factor) {
    world?.rig.zoomBy(factor);
  },
  resetNorth() {
    world?.rig.resetNorth();
  },
  flyToPoint(x, z) {
    if (!world) return;
    hud?.trail.step();
    const distance = Math.max(280, world.rig.distance * 0.55);
    world.rig.flyTo(new THREE.Vector3(x, world.terrain.heightAt(x, z), z), distance, { elevationDeg: 38 });
  },
  home() {
    actions.view(OVERVIEW.id);
  },
  replayIntro() {
    return intro.replay();
  },
  drive() {
    drive().catch(() => hud?.toast('Drive mode could not be loaded. Check the connection and try again.'));
  },
  land() {
    land().catch(() => {
      // On the bare base Orbital Works reports the error beside Land.
      if (!bare) hud?.toast('The landing could not be loaded. Check the connection and try again.');
    });
  },
};

/** The code of the drive is fetched this long (ms) after the interface has appeared. */
const PREFETCH_MS = 3000;
/** Whoever has to wait longer than this (ms) for the rover is told so. */
const PATIENCE_MS = 300;

/** Everything about driving is in src/drive. This fetches it ahead of time, in an idle moment, but builds nothing yet. */
function prefetchDrive() {
  const { connection } = navigator as Navigator & { connection?: { saveData?: boolean } };
  if (connection?.saveData) return;
  const fetchIt = () => {
    // Some browsers remember an import that failed, and the visitor's own press would then fail as well.
    if (navigator.onLine) void import('./drive/drive').catch(() => undefined);
  };
  window.setTimeout(() => ('requestIdleCallback' in window ? window.requestIdleCallback(fetchIt) : fetchIt()), PREFETCH_MS);
}

/** Shows, or takes back, the message that it takes a moment. */
function askForPatience(on: boolean) {
  window.clearTimeout(patience);
  if (on) patience = window.setTimeout(() => hud?.toast('Preparing the rover', 60_000), PATIENCE_MS);
  else hud?.hideToast();
}

/** Calls the ride off while the rover is still being fetched or prepared. */
function callOff() {
  if (!boarding || (calledOff && !boardAgain)) return false;
  calledOff = true;
  boardAgain = false;
  askForPatience(false);
  driving?.exit();
  backInGame.update();
  return true;
}

/** A module can finish loading long after Back, or even after a second visit. */
function cancelLanding() {
  if (!approaching) return false;
  approaching = null;
  backInGame.update();
  return true;
}

function leaveGames(explore = false) {
  cancelLanding();
  callOff();
  driving?.exit(true);
  landing?.exit(explore);
}

function cancelEntry() {
  if (!cancelLanding()) return callOff();
  if (framed) tell({ open: bare ? null : 'explore' });
  return true;
}

/** Escape during either lazy load belongs to that request. */
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !cancelEntry()) return;
  e.preventDefault();
  e.stopImmediatePropagation();
}, true);

/** Takes the wheel. */
async function drive() {
  if (!world || !hud || !entered || landing?.active || driving?.active) return;
  cancelLanding();
  if (boarding) {
    // Called off and wanted again, before the first attempt has come to its end.
    boardAgain = calledOff;
    if (boardAgain) {
      askForPatience(true);
      backInGame.update();
    }
    return;
  }
  boarding = true;
  calledOff = boardAgain = false;
  backInGame.update();
  askForPatience(true);
  try {
    await board(world, hud);
  } catch (error) {
    // Failed preparation must give the keyboard and the timeline back too.
    if (!calledOff) {
      driving?.exit(true);
      throw error;
    }
  } finally {
    boarding = false;
    backInGame.update();
    // After it was called off, the message on screen is another one.
    if (!calledOff || boardAgain) askForPatience(false);
  }
  if (boardAgain) await drive();
}

/** Android's Back can interrupt preparation as well as an active game. */
const backInGame = new CloseRequest(
  () => !!approaching || (boarding && (!calledOff || boardAgain)) || !!landing?.active || !!driving?.active,
  () => {
    if (cancelEntry()) return;
    if (landing?.active) landing.exit();
    else driving?.goBack();
  },
);

async function board(world: World, app: Hud) {
  if (!driving) {
    const { DriveMode } = await import('./drive/drive');
    if (calledOff) return;
    driving ??= new DriveMode(world, data.assets, {
      // The layout of drive.css that makes room for the thumbs.
      mobile: window.matchMedia('(pointer: coarse), (max-width: 640px)').matches,
      mount: document.getElementById('app')!,
      onChange: (active, departure) => {
        app.setSuspended(active);
        backInGame.update();
        if (active) return;
        survey = loadSurvey();
        paintDriveButton();
        if (departure?.untouched) comeBack(world, app, selectedBefore);
        else if (departure?.siteId) actions.select(departure.siteId);
      },
      onGone: () => {
        if (borrowedFullBase) store.set({ buildMode: 'year' });
        borrowedFullBase = false;
      },
    });
  }
  if (driving.active) return;
  // Still true when the visitor gets back in before the rover has gone from the map.
  borrowedFullBase ||= needsFullBase();
  selectedBefore = store.state.selectedId;
  app.trail.board();
  const base = borrowedFullBase ? { ...store.state, buildMode: 'full' as const } : store.state;
  const isEmpty = !data.assets.some((a) => visualState(a, base) === 'solid');
  store.set({
    selectedId: null,
    updatesOpen: false,
    explorerOpen: store.state.explorerOpen && !isDirectoryModal(),
    playing: false,
    tourStep: -1,
    ...(borrowedFullBase && { buildMode: 'full' }),
    // Filters that leave nothing to drive to.
    ...(isEmpty && { category: 'all', statuses: [], phases: [] }),
  });
  // The rover drives through a base that stands, not through landings and half-built hardware.
  world.assets.finish();
  await driving.enter(borrowedFullBase ? Math.floor(store.state.year) : null);
}

/** Flies Starship down to her pad, on the base as it is when she stands there. */
async function land() {
  if (!world || !hud || !entered || approaching || driving?.active || landing?.active) return;
  const app = hud;
  const w = world;
  const ship = data.assets.find((a) => a.model === 'starship-hls');
  if (!ship) return;
  callOff();
  const request = Symbol();
  approaching = request;
  backInGame.update();
  try {
    const { LandMode } = await import('./land/land');
    if (approaching !== request) return;
    landing ??= new LandMode(w, ship, {
      mount: document.getElementById('app')!,
      onChange: (active, landed, look) => {
        app.setSuspended(active);
        backInGame.update();
        if (framed) {
          if (!active) setBare(!look);
          tell({ open: active ? 'land' : look ? 'explore' : null });
        }
        if (active) return;
        const { lent, selected } = beforeLanding;
        // She has landed: the timeline has got that far. She has not: it goes back to where it was.
        if (lent) store.set({ buildMode: 'year', ...(landed && { year: Math.max(store.state.year, ship.arrivalYear + 0.05) }) });
        w.assets.finish();
        if (landsFirst && !framed) history.replaceState(history.state, '', location.pathname + location.hash);
        if (landed) actions.select(ship.id);
        else comeBack(w, app, selected);
      },
    });
    const isHidden = visualState(ship, store.state) !== 'solid';
    beforeLanding.lent = !isArrived(ship, store.state);
    beforeLanding.selected = store.state.selectedId;
    store.set({
      selectedId: null,
      updatesOpen: false,
      explorerOpen: store.state.explorerOpen && !isDirectoryModal(),
      playing: false,
      tourStep: -1,
      ...(beforeLanding.lent && { buildMode: 'full' }),
      ...(isHidden && { category: 'all', statuses: [], phases: [], search: '' }),
    });
    w.assets.finish();
    if (!landing.enter()) {
      if (beforeLanding.lent) store.set({ buildMode: 'year' });
      if (!bare) app.toast('Starship is not there to be flown.');
    }
  } catch (error) {
    if (approaching === request) throw error;
  } finally {
    if (approaching === request) {
      cancelLanding();
      if (framed && !landing?.active) tell({ open: bare ? null : 'explore', landingFailed: bare });
    }
  }
}
/** The landing borrowed the full base, and what was selected before it. */
const beforeLanding = { lent: false, selected: null as string | null };

/** Nobody can drive before the first rover has landed, so the drive shows the base as it will be then. */
function needsFullBase(): boolean {
  const rover = data.assets.find((a) => a.model === 'ltv');
  return rover !== undefined && !isArrived(rover, store.state);
}

/** Shows the progress of the saved survey, as long as driving now would continue it. */
function paintDriveButton() {
  const next = survey && isSurveyOfThisBase(survey) ? survey : null;
  if (next === surveyOnButton) return;
  surveyOnButton = next;
  hud?.setSurveyProgress(next && { logged: next.logged.length, total: next.sites.length });
}

function isSurveyOfThisBase({ sites }: SavedSurvey): boolean {
  const base = needsFullBase() ? { ...store.state, buildMode: 'full' as const } : store.state;
  return sameSites(sites, data.assets.filter((a) => visualState(a, base) === 'solid'));
}

/** Driving, framing a photo or still arriving: clicks on the scene do not pick anything. */
const sceneIsForLooking = () => driving?.active || landing?.active || hud?.photographing || world?.rig.isScripted;

/**
 * Takes the view that belongs to the present address, on a flight or, with `cut`, at once. Returns false if it has
 * none: then the selection or the overview says where to look.
 */
function takeView({ rig, terrain }: World, app: Hud, cut = false): boolean {
  const { view, camera } = readView();
  if (view && !store.state.selectedId) {
    app.showView(view, cut);
    return true;
  }
  if (!camera) return false;
  const pivot = new THREE.Vector3(camera.x, terrain.heightAt(camera.x, camera.z) + camera.lift, camera.z);
  if (cut) rig.jumpTo(pivot, camera.distance, camera.azimuthDeg, camera.elevationDeg);
  else rig.flyTo(pivot, camera.distance, { ...camera, exact: true });
  return true;
}

/** Goes back to the view of the present address and to what was selected there. */
function comeBack(world: World, app: Hud, selectedId: string | null) {
  if (selectedId) actions.select(selectedId);
  if (!takeView(world, app) && !selectedId) app.showView(OVERVIEW.id);
}

/** Starts rendering and lets the visitor in, in step with the intro film if it is still running. Runs once. */
function enter(cinematic: boolean, film: RunningFilm | null = null) {
  if (entered || !world || !hud) return;
  entered = true;
  const app = hud;
  if (framed) {
    void fromSpace(world);
    return;
  }
  if (!landsFirst) loader.hide();
  world.start();
  if (shared.selectedId) actions.select(shared.selectedId);
  const isPlaced = takeView(world, app, true);
  const open = () => {
    app.reveal();
    prefetchDrive();
  };
  app.trail.adopt();
  if (landsFirst) {
    open();
    void land()
      .catch(() => undefined)
      .finally(() => loader.hide());
    return;
  }
  if (cinematic && !isPlaced && !shared.selectedId && !prefersReducedMotion()) {
    arrive(world, OVERVIEW, HABITAT, { film, onSettled: open });
  } else {
    open();
  }
}

/**
 * Held high above the base until Orbital Works says to come down. It is drawn once from there and then keeps still:
 * the way here is being flown over it, and two scenes at a time would be felt in both.
 */
async function fromSpace(w: World) {
  loader.hide(true);
  document.body.classList.add('bare');
  const seen = window.location.hash.length > 1;
  // Whoever comes down here sees the base as it will be, near enough to make it out.
  if (!seen) store.set({ buildMode: 'full' });
  w.assets.finish();
  const way = new Approach(w, seen ? OVERVIEW : GROUND);
  way.hold();
  await w.warmUp();
  Object.assign(space, {
    down: async () => {
      w.start();
      await way.down();
      // A link to a view or to something in particular: there, with everything that can be said about it.
      if (seen && hud) {
        setBare(false);
        tell({ open: 'explore' });
        if (shared.selectedId) actions.select(shared.selectedId);
        takeView(w, hud);
      }
    },
    up: async () => {
      leaveGames();
      setBare(true);
      await way.up();
    },
    current: () => approaching ? 'loading' : landing?.active ? 'land' : bare ? null : 'explore',
    open: (at?: string) => {
      if (at === 'land') {
        driving?.exit(true);
        actions.land();
      } else {
        leaveGames(at === 'explore');
        setBare(at !== 'explore');
      }
    },
    stop: () => w.stop(),
    // Back at the top, for the next time somebody comes down.
    again: () => way.hold(),
  });
  // The way back to Orbital Works is back to the bare base, from where it goes on up.
  document.addEventListener('click', (e) => {
    if (!(e.target as Element).closest?.('a[href="/"]')) return;
    e.preventDefault();
    leaveGames();
    setBare(true);
    if (store.state.selectedId) store.set({ selectedId: null });
    w.rig.flyToView(GROUND);
    tell({ open: null });
  });
  // Pulled back as far as it goes, and still pulling: up and away.
  let pulled = 0;
  window.addEventListener('wheel', (e) => {
    if (!bare || landing?.active || e.deltaY <= 0 || w.rig.distance < w.rig.controls.maxDistance * 0.97) pulled = 0;
    else if ((pulled += e.deltaY) > 300) {
      pulled = 0;
      tell({ away: true });
    }
  }, { passive: true });
  tell({ ready: true });
}

/** What Orbital Works may ask for. The ground is made when it says so: the way here is flown first, and nothing else should happen on it. */
const space = { begin: () => {} };
const asked = framed ? new Promise<void>((go) => (space.begin = go)) : null;
if (framed) Object.assign(window, { __space: space });

async function boot() {
  if (asked) {
    tell({ loaded: true });
    await asked;
  }
  watchMagnification();
  const scene = document.getElementById('scene');
  if (!scene) return;
  try {
    world = await World.create(
      scene,
      data,
      {
        mobile,
        isForLooking: () => Boolean(sceneIsForLooking()),
        onHover: (id) => store.set({ hoveredId: id }),
        onSelect: (id) => {
          if (bare) {
            cancelLanding();
            setBare(false);
            tell({ open: 'explore' });
          }
          hud?.pickInScene(id);
        },
        onEmptyClick: () => {
          if (!isSheetLayout() || store.state.selectedId === null) return false;
          if (!hud?.hasJustPicked) actions.select(null);
          return true;
        },
        beforeFrame: (dt) => {
          driving?.update(dt);
          landing?.update(dt);
        },
        onFrame: (dt) => hud?.frame(dt),
        onQuality: (p) => hud?.paintQuality(p),
      },
      (fraction, label) => {
        loader.set(fraction * 0.95, label);
        intro.sceneProgress(loader.progress);
      },
    );
  } catch (err) {
    console.error(err);
    if (framed) tell({ failed: true });
    intro.skip();
    loader.fail('This explorer needs WebGL 2 to draw the Lunar South Pole in 3D. Try a current browser, or switch hardware acceleration on.');
    return;
  }
  const w = world;
  w.rig.jumpToView(OVERVIEW);
  // Compile shaders and upload buffers now, under the intro or the loader, instead of on the first
  // visible frame: once while every asset is still solid, and once with the holograms of the timeline.
  await w.warmUp(true);
  hud = new Hud(store, w, actions);
  paintDriveButton();
  store.subscribe((s, prev) => {
    const isOtherBase = (['year', 'buildMode', 'category', 'statuses', 'phases'] as const).some((key) => s[key] !== prev[key]);
    if (survey && isOtherBase && !driving?.active) paintDriveButton();
  });
  // Drive mode hides the messages about it, and may be showing a base that is not the visitor's choice.
  w.renderer.domElement.addEventListener('webglcontextlost', () => leaveGames());
  recoverFromContextLoss(w.renderer.domElement, hud);
  await w.warmUp(true);
  loader.set(1, 'Ready');

  window.__MBE = {
    ready: true,
    select: (id) => actions.select(id),
    setYear: (year) => store.set({ year, playing: false }),
    setMode: (mode) => store.set({ buildMode: mode }),
    getState: () => store.state,
    project: (id) => {
      if (!assetById.has(id) || w.assets.stateOf(id) === 'hidden') return null;
      const p = w.assets.focusPoint(id).project(w.rig.camera);
      const { width, height } = w.size;
      return { x: (p.x * 0.5 + 0.5) * width, y: (-p.y * 0.5 + 0.5) * height };
    },
    camera: () => ({
      distance: w.rig.distance,
      flying: w.rig.isFlying,
      target: {
        x: w.rig.controls.target.x,
        y: w.rig.controls.target.y,
        z: w.rig.controls.target.z,
      },
    }),
    intro: {
      get state() {
        return intro.state;
      },
      get error() {
        return intro.error;
      },
      skip: () => intro.skip(),
      replay: () => intro.replay(),
    },
    stats: () => w.stats(),
    setQuality: (setting) => w.quality.setSetting(setting),
    landing: () => landing?.flight ?? null,
    earth: () => w.sky.earthSource,
  };

  ready = true;
  // If the intro is still playing, the finished world waits underneath it.
  if (intro.active) intro.sceneReady();
  else enter(introAtBoot);
}

// Back, forward or an address edited by hand: shows what belongs to that entry of the history.
window.addEventListener('popstate', () => {
  if (!entered || !world || !hud) return;
  resumePlaying = false;
  intro.skip();
  leaveGames();
  hud.closeOverlays();
  // The tour gives back the filters it had put aside, which must not end up on top of what follows.
  store.set({ tourStep: -1 });
  const next = readHash();
  store.set({
    year: next.year ?? data.timelineRange.start,
    buildMode: next.buildMode ?? 'year',
    category: next.category ?? 'all',
    statuses: next.statuses ?? [],
    phases: next.phases ?? [],
    search: next.search ?? '',
    sort: next.sort ?? 'arrival',
    playing: false,
    selectedId: null,
    updatesOpen: false,
    explorerOpen: store.state.explorerOpen && !isDirectoryModal(),
  });
  // What stood there before does not arrive a second time.
  world.assets.finish();
  comeBack(world, hud, next.selectedId ?? null);
  hud.trail.adopt();
});

// Let the browser paint the loader and start the video before the heavy work begins.
requestAnimationFrame(() => window.setTimeout(() => void boot(), 20));
