import * as THREE from 'three';
import type { MoonAsset } from '../data/types';
import type { CameraDriver } from '../scene/camera';
import type { World } from '../scene/world';
import { loadSetting, saveSetting } from '../storage';
import { el } from '../ui/dom';
import { PhotoMode, photoMarkup } from '../ui/photo';
import { prefersReducedMotion } from '../ui/viewport';
import { Autopilot } from './autopilot';
import { ChaseCamera } from './chaseCamera';
import { DriveHud, type DriveReadout, type NoticeOptions } from './driveHud';
import { DriveMap, formatRange } from './driveMap';
import { DustSpray } from './dust';
import { Headlights } from './headlights';
import { DriveControls, type DriveCommand } from './input';
import { ObstacleField } from './obstacles';
import { RoverPhysics, type DriveInput } from './physics';
import { RoverModel } from './roverModel';
import { findRoom, findStart, type Spot } from './spots';
import { forgetSurvey, loadSurvey, sameSites, Survey, type SurveySite } from './survey';
import { WheelTracks } from './tracks';

/** The parts of the world the drive needs; a `World` fits as it is. */
export type DriveWorld = Pick<
  World,
  'scene' | 'renderer' | 'terrain' | 'rig' | 'assets' | 'boulders' | 'sky' | 'sunDir' | 'warmUp' | 'wake' | 'snapshot'
>;

export interface DriveOptions {
  mobile: boolean;
  /** Element the instruments are added to, above the scene. */
  mount: HTMLElement;
  /** Drive mode has taken over, or given back, the screen and the keyboard. */
  onChange?: (active: boolean, departure?: Departure) => void;
  /** The rover has gone from the map: a moment after the visitor has left it, when nobody sees it go. */
  onGone?: () => void;
}

/** How the rover was left. */
export interface Departure {
  /** The site at which it stands; the camera waits for a view of it. */
  siteId?: string;
  /** The visitor has hardly moved it. The camera waits to be sent back to where they came from. */
  untouched: boolean;
}

/** `leaving`: the visitor is back on the map, but still sees the rover. */
type Phase = 'off' | 'preparing' | 'arriving' | 'driving' | 'photo' | 'leaving';
type View = 'chase' | 'seat' | 'orbit';
const NEXT_VIEW: Record<View, View> = { chase: 'orbit', orbit: 'seat', seat: 'chase' };
const VIEW_LABEL: Record<View, string> = { chase: 'Chase', seat: 'Driver', orbit: 'Free' };

/** Best survey times (s), keyed by the ids of the sites. */
const BEST_KEY = 'drive-best-2';
/** Lamps on the rover's nose, in its own frame. */
const LAMP_MOUNT = new THREE.Vector3(0, 1.15, 1.75);
/** Inside this camera distance the drive starts at the site being looked at. */
const NEARBY = 700;
/** A parked rover this close to the middle of the view (m) is where the visitor looks; so is a site. */
const IN_VIEW = 150;
/** Ground worth skipping starts at this distance (m). */
const SKIP_FROM = 600;
const SUN_SAMPLE_FRAMES = 5;
/** Frames of a hop shorter than this are just suspension travel (s). */
const REAL_JUMP = 0.4;
/** A second reset within this time (ms) takes the rover back to good ground. */
const RESET_TWICE = 6000;
/** A rover that has gone less than this (m) has not really been driven. */
const HARDLY_MOVED = 15;
/** Back leaves the rover when it comes again within this time (ms), for which the notice about it stays. */
const BACK_TWICE = 6000;
/** Good ground nearer than this (m) is not worth going back to. */
const WAY_BACK = 40;
/** Level enough to drive off in any direction: cosine of the rover's tilt. */
const LEVEL = Math.cos(THREE.MathUtils.degToRad(13));

/** Touchdowns and collisions (m/s) from which the view shakes, and what adds up to a full jolt. */
const LANDING = { from: 3, range: 5 };
const COLLISION = { from: 1.5, range: 8 };
/** Pushing on for so long (s) without getting this far (m) means that something is in the way. */
const BLOCKED = { seconds: 4, metres: 1.5, pause: 30 };
/** The first piece of advice stays until the rover has gone this far (m), and then a little longer (s). */
const GOAL = { text: 'Drive to the marker to log the site.', metres: 15, seconds: 3 };

const BRAKING: Readonly<DriveInput> = { throttle: 0, steer: 0, brake: 1, handbrake: false, boost: false };
const STANDSTILL = 0.3;
/**
 * After leaving, the rover brakes for up to `rolls` seconds and goes once the camera is `distance` metres away.
 * A base that was only borrowed for the drive does not wait longer than `seconds`.
 */
const FAREWELL = { rolls: 10, distance: 180, seconds: 3 };

/** Everything that exists only once somebody has driven. Built on first use and kept. */
interface Rig {
  model: RoverModel;
  physics: RoverPhysics;
  pilot: Autopilot;
  chase: ChaseCamera;
  dust: DustSpray;
  tracks: WheelTracks;
  lights: Headlights;
  group: THREE.Group;
}

const inMinutes = (seconds: number) => `${Math.max(1, Math.round(seconds / 60))} min`;

/**
 * Drives the crewed rover over the real terrain: lunar-gravity physics, a chase camera, wheel tracks,
 * dust, and a survey of every site that has been built. Call `update` once per frame before the
 * camera rig's own update.
 */
export class DriveMode {
  private phase: Phase = 'off';
  private view: View = 'chase';
  private lightsOn = true;
  /** The auto-drive has the wheel, or brings the rover to a stop because its work is done. */
  private auto: 'off' | 'on' | 'stopping' = 'off';
  /** The site the auto-drive has just logged and still rolls up to. */
  private goal: SurveySite | null = null;
  private parts: Rig | null = null;
  private survey = new Survey([], () => 0);
  private readonly obstacles: ObstacleField;
  private readonly controls: DriveControls;
  private readonly map: DriveMap;
  private readonly hud: DriveHud;
  private readonly photo: PhotoMode;
  /** The first rover of the base, which stands for the time from which on there are any. */
  private readonly fleet: MoonAsset | undefined;
  /** The year the timeline returns to, if the drive has borrowed the full base. */
  private returnYear: number | null = null;
  /** What to say when the camera has arrived. */
  private opening: { text: string; options: NoticeOptions } | null = null;
  /** Distance driven at which the first piece of advice has been followed. */
  private goalSeen = Infinity;
  /** Where the driver began to push without getting on, for how long, and how long ago that was last mentioned. */
  private readonly blocked = { x: 0, z: 0, seconds: 0, advised: Infinity };
  /** Where the visitor got in, and how far the rover had been driven by then. */
  private readonly boarded = { x: 0, z: 0, distance: 0 };
  private lastBack = -Infinity;
  private sinceLeft = 0;
  private fleetStood = false;
  private frames = 0;
  /** The last level, sunlit ground the rover crossed. Deep craters are steep and dark. */
  private refuge: Spot | null = null;
  /** Somebody has driven since the rover was set down. Until then it only settles on its wheels. */
  private driven = false;
  /** Where the last site was logged or the drive began: the way back when the refuge is a trap itself. */
  private base: Spot | null = null;
  private lastReset = -Infinity;
  private sunGoal = 1;
  /** Share of the Sun reaching the rover, eased between samples: lights the dust and the tracks. */
  private sunlight = 1;
  private readonly readout: DriveReadout = {
    x: 0,
    z: 0,
    heading: 0,
    speed: 0,
    pitch: 0,
    lean: 0,
    boost: false,
    auto: false,
    bearing: 0,
    range: 0,
    canSkip: false,
    airTime: 0,
    pin: null,
  };
  private readonly pin = { x: 0, y: 0 };
  private readonly tmp = new THREE.Vector3();

  /** Lets the instruments read the camera right after it has been placed. */
  private readonly driver: CameraDriver = {
    update: (dt, camera) => {
      const still = this.phase === 'photo';
      this.parts?.chase.update(still ? 0 : dt, camera);
      if (!still) this.paint(dt);
    },
    pivot: (out) => (this.parts ? this.parts.chase.pivot(out) : out),
  };
  private readonly roverPoint = (out: THREE.Vector3) => (this.parts ? out.copy(this.parts.physics.position) : out);
  /** The middle of the picture when a photo is begun behind the rover: what the visitor turns around and zooms to. */
  private readonly subject = new THREE.Vector3();
  private readonly subjectPoint = (out: THREE.Vector3) => out.copy(this.subject);

  constructor(
    private readonly world: DriveWorld,
    private readonly assets: MoonAsset[],
    private readonly options: DriveOptions,
  ) {
    const canvas = world.renderer.domElement;
    this.fleet = assets.find((a) => a.model === 'ltv');
    this.obstacles = new ObstacleField(world.terrain, world.assets, world.boulders.group);
    const command = (c: DriveCommand) => this.command(c);
    const photoBar = el('div', 'drive-photo', photoMarkup());
    options.mount.append(photoBar);
    // Before the driving controls: the key that ends a photo must not also drive.
    this.photo = new PhotoMode(photoBar, world, {
      onToggle: (on) => this.onPhoto(on),
      fileName: () => 'moon-base-rover.png',
      onError: () => this.hud.notice('The image could not be saved.'),
    });
    this.controls = new DriveControls(canvas.parentElement!, {
      command,
      look: (yaw, pitch) => {
        if (this.view === 'orbit') world.rig.turnBy(yaw, pitch);
        else this.parts?.chase.lookBy(yaw, pitch);
      },
      drag: (dx, dy) => this.parts?.chase.dragBy(dx, dy),
      zoom: (factor) => {
        if (this.view === 'chase') this.parts?.chase.zoomBy(factor);
      },
      ownsView: () => this.view === 'seat' || (this.view === 'chase' && this.phase !== 'photo'),
    });
    this.map = new DriveMap(world.terrain, world.sunDir, (site) => this.aimAt(site));
    this.hud = new DriveHud(options.mount, options.mobile, this.map, command);
    // A phone may drop a page in the background without another word.
    document.addEventListener('visibilitychange', () => document.hidden && this.saveSurvey());
    window.addEventListener('pagehide', () => this.saveSurvey());
  }

  get active() {
    return this.phase !== 'off' && this.phase !== 'leaving';
  }

  /**
   * Puts the visitor in the driver's seat: where the rover was left in an unfinished survey, else near the
   * site on screen or at the rover park.
   * @param returnYear set when the full base stands only for the drive: the year the timeline returns to
   */
  async enter(returnYear: number | null = null) {
    if (this.active) return;
    this.phase = 'preparing';
    this.returnYear = returnYear;
    this.options.onChange?.(true);
    this.obstacles.rebuild();
    const isFirst = !this.parts;
    const parts = (this.parts ??= this.build());
    this.map.bake();
    await this.compile(parts);
    if (isFirst) await this.rehearse(parts);
    // The drive may have been called off while the shaders compiled.
    if (this.phase !== 'preparing') return;

    // The interface of the map stays in sight until there is something to see instead.
    document.body.classList.add('driving');
    this.prepareSurvey(parts);
    parts.group.visible = parts.dust.object.visible = true;
    this.setLights(this.lightsOn);
    this.beginDrive(parts);
    this.arrive(parts);
  }

  /** A new run starts with its own controls, departure point and double-press windows. */
  private beginDrive({ physics, dust }: Rig) {
    const { position } = physics;
    Object.assign(this.boarded, { x: position.x, z: position.z, distance: this.survey.distance });
    this.blocked.seconds = 0;
    this.lastBack = this.lastReset = -Infinity;
    dust.clear();
    this.controls.attach(this.hud.pads);
    this.hud.show(this.survey, this.best());
  }

  /**
   * Leaves the rover and hands the camera back to the map: to the site the rover stands at, or pulled out for
   * an overview. The rover stays until nobody sees it go.
   * @param atOnce the scene is about to change completely, so nothing waits
   */
  exit(atOnce = false) {
    if (this.active) this.handBack();
    if (atOnce && this.phase === 'leaving') this.vanish();
  }

  /** The Back gesture of a phone. It begins where the steering stick is, so it takes two of them to leave the rover. */
  goBack() {
    const now = performance.now();
    if (this.phase === 'photo') this.photo.set(false);
    else if (this.hud.stepBack()) return;
    else if (this.phase !== 'driving' || now - this.lastBack < BACK_TWICE) this.exit();
    else {
      this.lastBack = now;
      this.hud.closeCard();
      this.hud.notice('Go back again to leave the rover.');
    }
  }

  update(dt: number) {
    const { parts } = this;
    if (!parts) return;
    if (this.phase === 'arriving' || this.phase === 'driving') this.drive(dt, parts);
    else if (this.phase === 'photo') this.scaleDust(parts);
    else if (this.phase === 'leaving') this.rollOut(dt, parts);
  }

  // ---------------------------------------------------------------------------
  // Getting in

  private build(): Rig {
    const { terrain, sunDir, scene } = this.world;
    const { mobile } = this.options;
    const model = new RoverModel(mobile, terrain, this.world.assets.environment);
    const { wheels, wheelRadius, driverEye } = model.vehicle;
    const physics = new RoverPhysics(this.obstacles, wheels, wheelRadius, this.obstacles.solids);
    const pilot = new Autopilot(physics, this.obstacles, terrain);
    const chase = new ChaseCamera(physics, driverEye, terrain, this.obstacles, prefersReducedMotion());
    const dust = new DustSpray(mobile, sunDir, wheels.length);
    const rear = wheels.flatMap((w, i) => (w.z < 0 ? [i] : []));
    const tracks = new WheelTracks(terrain, sunDir, rear, mobile);
    const lights = new Headlights(terrain, LAMP_MOUNT);
    const group = new THREE.Group();
    group.name = 'drive';
    group.visible = false;
    group.add(model.object, tracks.object, lights.object, dust.object);
    scene.add(group);
    return { model, physics, pilot, chase, dust, tracks, lights, group };
  }

  /** Compiles the drive's shaders off the main path, with nothing of it on screen that is not there already. */
  private async compile({ group }: Rig) {
    const shown = group.visible;
    group.visible = true;
    const ready = this.world.warmUp();
    group.visible = shown;
    await ready;
  }

  /**
   * Draws the scene with the rover once where nobody sees it. Uploading the rover and building the shaders of
   * its shadow would otherwise hold up the flight to it.
   */
  private async rehearse({ group }: Rig) {
    const { renderer, scene, rig, sky } = this.world;
    const culled: THREE.Object3D[] = [];
    group.traverse((o) => {
      if (o.frustumCulled) culled.push(o);
    });
    const stage = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType });
    for (const o of culled) o.frustumCulled = false;
    // The Sun's glare is measured on screen, so the sky stays out of this.
    sky.group.visible = false;
    group.visible = true;
    renderer.shadowMap.needsUpdate = true;
    renderer.setRenderTarget(stage);
    renderer.render(scene, rig.camera);
    renderer.setRenderTarget(null);
    stage.dispose();
    group.visible = false;
    sky.group.visible = true;
    for (const o of culled) o.frustumCulled = true;
    // The flight starts with a frame that is on time again.
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }

  /** Goes on with the unfinished survey of this or an earlier visit if the same base stands, or starts a new one. */
  private prepareSurvey(parts: Rig) {
    this.driven = false;
    const built = this.assets.filter((a) => this.world.assets.stateOf(a.id) === 'solid');
    const known = (this.survey.underway && this.survey.covers(built)) || this.resumeSaved(parts, built);
    let moved: string | null = null;
    if (known) {
      this.survey.pause();
      moved = this.catchUp(parts);
    } else {
      this.survey = this.newSurvey(built);
      this.placeAtStart(parts, this.startSite());
    }
    const { logged, sites, distance } = this.survey;
    const isNew = moved === null && logged === 0;
    this.opening = {
      text: moved ?? (isNew ? GOAL.text : `Resuming with ${logged} of ${sites.length} sites logged.`),
      options: {
        hold: isNew,
        aside:
          this.returnYear === null
            ? undefined
            : `Full base shown. Back to ${this.returnYear} on exit.`,
      },
    };
    this.goalSeen = isNew ? distance + GOAL.metres : Infinity;
  }

  private newSurvey(built: MoonAsset[]): Survey {
    return new Survey(built, (a) => this.obstacles.extentOf(a.id, a.position.x, a.position.z));
  }

  /** Takes up a survey from an earlier visit, with the rover where it was. Returns false when there is none. */
  private resumeSaved({ physics, tracks }: Rig, built: MoonAsset[]): boolean {
    const saved = loadSurvey();
    if (!saved || !sameSites(saved.sites, built)) return false;
    this.survey = this.newSurvey(built);
    this.survey.restore(saved);
    this.obstacles.update(saved.x, saved.z);
    const { x, z } = findRoom(saved.x, saved.z, this.obstacles);
    tracks.lift();
    physics.place(x, z, saved.heading);
    this.survey.aimAtNearest(x, z);
    this.base = { x, z, heading: saved.heading };
    this.refuge = null;
    return true;
  }

  /**
   * Brings the rover to the site on screen when it is parked somewhere else, at the price of the time the
   * drive would have taken. Returns what to say about it.
   */
  private catchUp(parts: Rig): string | null {
    const { rig } = this.world;
    const { target } = rig.controls;
    const { position } = parts.physics;
    if (rig.distance > NEARBY || Math.hypot(target.x - position.x, target.z - position.z) < IN_VIEW) return null;
    const site = this.siteNear(target, IN_VIEW);
    if (!site) return null;
    const seconds = this.survey.charge(Math.hypot(site.x - position.x, site.z - position.z));
    this.placeAtStart(parts, site);
    return `Moved to ${site.asset.shortName}. ${inMinutes(seconds)} added.`;
  }

  /** Sets the rover down some way off a site, facing it. */
  private placeAtStart({ physics, pilot, tracks }: Rig, site: SurveySite | null) {
    const { terrain, sunDir, rig } = this.world;
    const { x, z } = site ?? rig.controls.target;
    const spot = findStart({ x, z, extent: site ? site.reach - 10 : 0 }, terrain, this.obstacles, sunDir);
    this.obstacles.update(spot.x, spot.z);
    tracks.lift();
    pilot.reset();
    physics.place(spot.x, spot.z, spot.heading);
    this.base = spot;
    this.refuge = null;
    this.driven = false;
    if (site && !site.logged) this.survey.target = site;
    else this.survey.aimAtNearest(spot.x, spot.z);
  }

  /** The built site nearest to the view when it is close enough to tell, else the rover park. */
  private startSite(): SurveySite | null {
    const { rig } = this.world;
    const { target } = rig.controls;
    const viewed = rig.distance < NEARBY ? this.siteNear(target, NEARBY) : null;
    return viewed ?? this.roverPark() ?? this.siteNear(target, Infinity);
  }

  private siteNear({ x, z }: { x: number; z: number }, within: number): SurveySite | null {
    let nearest: SurveySite | null = null;
    let best = within;
    for (const site of this.survey.sites) {
      const d = Math.hypot(site.x - x, site.z - z);
      if (d >= best) continue;
      best = d;
      nearest = site;
    }
    return nearest;
  }

  private roverPark(): SurveySite | null {
    return this.survey.sites.find((s) => s.asset === this.fleet) ?? null;
  }

  /** Flies to a view behind the rover; `takeOver` follows when it lands or a control is used. */
  private arrive({ physics }: Rig) {
    this.phase = 'arriving';
    this.view = 'chase';
    this.hud.setView(VIEW_LABEL.chase);
    this.flyBehind(physics);
  }

  private flyBehind(physics: RoverPhysics) {
    this.world.rig.flyTo(physics.position.clone(), 13, {
      azimuthDeg: THREE.MathUtils.radToDeg(-physics.heading),
      elevationDeg: 16,
    });
  }

  private takeOver({ chase }: Rig) {
    const { rig } = this.world;
    this.phase = 'driving';
    chase.take(rig.camera, 'chase');
    rig.setDriver(this.driver);
    if (this.opening) this.hud.notice(this.opening.text, this.opening.options);
    this.opening = null;
  }

  // ---------------------------------------------------------------------------
  // Getting out

  private handBack() {
    const { rig } = this.world;
    const untouched = this.isUntouched;
    this.photo.set(false);
    this.setAuto('off');
    this.saveSurvey();
    this.phase = 'leaving';
    this.sinceLeft = 0;
    this.fleetStood = this.fleetStands;
    this.controls.detach();
    this.hud.hide();
    document.body.classList.remove('driving');
    rig.setDriver(null);
    rig.follow(null);
    if (!this.parts?.group.visible) {
      this.options.onChange?.(false, { untouched });
      this.vanish();
      return;
    }
    const { physics, dust, lights, model } = this.parts;
    dust.object.visible = false;
    lights.setOn(false);
    model.vehicle.setHeadlights(false);
    // Hardware of a later year is about to become a hologram again, which is nothing to look at closely.
    const site = this.returnYear === null ? this.survey.siteAt(physics.position.x, physics.position.z) : null;
    this.options.onChange?.(false, { siteId: site?.asset.id, untouched });
    if (!site && !untouched) rig.flyTo(physics.position.clone(), 260, { elevationDeg: 24 });
  }

  /** The visitor has thought better of it: the rover is about where it was when they got in. */
  private get isUntouched(): boolean {
    if (!this.parts || this.phase === 'preparing' || this.phase === 'arriving') return true;
    const { x, z, distance } = this.boarded;
    const { position } = this.parts.physics;
    return Math.hypot(position.x - x, position.z - z) < HARDLY_MOVED && Math.abs(this.survey.distance - distance) < HARDLY_MOVED;
  }

  /** The rover brakes, and stays until the visitor has lost sight of it. */
  private rollOut(dt: number, parts: Rig) {
    const { physics } = parts;
    this.sinceLeft += dt;
    if (this.sinceLeft < FAREWELL.rolls) {
      this.world.wake();
      this.obstacles.update(physics.position.x, physics.position.z);
      physics.advance(dt, BRAKING);
      parts.tracks.update(physics, this.sunlight);
      this.pose(parts);
    }
    const timelineWaits = this.returnYear !== null && this.sinceLeft > FAREWELL.seconds;
    if (timelineWaits || this.isOutOfSight(physics.position) || (this.fleetStood && !this.fleetStands)) this.vanish();
  }

  /** Takes the rover off the map. */
  private vanish() {
    this.phase = 'off';
    if (this.parts) {
      const { group, tracks, physics } = this.parts;
      group.visible = false;
      tracks.lift();
      // Parked, so it does not roll on by itself when the drive is resumed.
      physics.place(physics.position.x, physics.position.z, physics.heading);
    }
    this.options.onGone?.();
  }

  private isOutOfSight(position: THREE.Vector3): boolean {
    const { camera } = this.world.rig;
    if (camera.position.distanceTo(position) > FAREWELL.distance) return true;
    const p = this.tmp.copy(position).project(camera);
    return this.sinceLeft > 1 && (Math.abs(p.x) > 1.2 || Math.abs(p.y) > 1.2 || p.z > 1);
  }

  /** False in the years before the first rover has landed. */
  private get fleetStands(): boolean {
    return this.fleet !== undefined && this.world.assets.stateOf(this.fleet.id) === 'solid';
  }

  private saveSurvey() {
    if (!this.active || !this.parts) return;
    const { position, heading } = this.parts.physics;
    this.survey.save(position.x, position.z, heading);
  }

  // ---------------------------------------------------------------------------
  // Commands

  private command(c: DriveCommand) {
    // These need the wheel, so whoever asks for them during the flight to the rover gets it now.
    if (this.phase === 'arriving' && this.parts && (c === 'view' || c === 'reset')) this.takeOver(this.parts);
    switch (c) {
      case 'back':
        if (!this.hud.stepBack()) this.exit();
        break;
      case 'exit':
        this.exit();
        break;
      case 'dismiss':
        this.hud.dismissSummary();
        break;
      case 'restart':
        this.restart();
        break;
      case 'view':
        this.setView(NEXT_VIEW[this.view]);
        break;
      case 'reset':
        this.resetRover();
        break;
      case 'lights':
        this.setLights(!this.lightsOn);
        break;
      case 'next':
        this.nextSite();
        break;
      case 'auto':
        this.setAuto(this.auto === 'on' || !this.survey.target ? 'off' : 'on');
        break;
      case 'skip':
        this.skipAhead();
        break;
      case 'map':
        this.hud.toggleMap();
        break;
      case 'photo':
        if (this.phase === 'driving') this.photo.set(true);
        break;
      case 'help':
        this.hud.toggleHints();
        break;
    }
  }

  /** @param blend false cuts to the new view, for when the rover has been put somewhere else */
  private setView(view: View, blend = true) {
    const { parts } = this;
    if (!parts || this.phase !== 'driving') return;
    const { rig } = this.world;
    const { physics, chase } = parts;
    this.view = view;
    this.hud.setView(VIEW_LABEL[view]);
    if (view !== 'orbit') {
      rig.follow(null);
      chase.take(rig.camera, view, blend);
      rig.setDriver(this.driver);
      return;
    }
    rig.setDriver(null);
    if (!blend) {
      rig.follow(null);
      rig.jumpTo(physics.position, 13, THREE.MathUtils.radToDeg(-physics.heading), 16);
    }
    rig.follow(this.roverPoint);
    if (blend) this.flyBehind(physics);
  }

  /**
   * Back on its wheels, at the nearest spot with room for it. Some crater walls are too steep to climb,
   * so a second reset soon after goes back to the last good ground.
   */
  private resetRover() {
    if (!this.parts || this.phase !== 'driving') return;
    const { physics, pilot, tracks, dust } = this.parts;
    const now = performance.now();
    const again = now - this.lastReset < RESET_TWICE;
    const back = this.wayBack(physics.position);
    // Only a reset that announced the way back can be followed by one that takes it.
    this.lastReset = again || !back ? -Infinity : now;
    const { x, z, heading } = again && back ? back : { x: physics.position.x, z: physics.position.z, heading: physics.heading };
    this.obstacles.update(x, z);
    const room = findRoom(x, z, this.obstacles);
    tracks.lift();
    pilot.reset();
    physics.place(room.x, room.z, heading);
    if (again && back) {
      dust.clear();
      this.setView(this.view, false);
      this.hud.notice('Back on level, sunlit ground.');
    } else if (back) this.hud.notice('Reset once more to go back to level, sunlit ground.');
  }

  private wayBack({ x, z }: { x: number; z: number }): Spot | null {
    const far = (s: Spot | null) => s !== null && Math.hypot(s.x - x, s.z - z) > WAY_BACK;
    if (far(this.refuge)) return this.refuge;
    return far(this.base) && this.sunGoal < 0.5 ? this.base : null;
  }

  private setLights(on: boolean) {
    this.lightsOn = on;
    if (!this.parts) return;
    this.parts.model.vehicle.setHeadlights(on);
    this.parts.lights.setOn(on);
    this.hud.setLights(on);
  }

  private setAuto(auto: typeof this.auto) {
    if (auto !== 'stopping') this.goal = null;
    if (auto === this.auto) return;
    this.auto = auto;
    this.hud.setAuto(auto === 'on');
    if (auto !== 'on') return;
    this.survey.assisted = true;
    this.parts?.pilot.reset();
  }

  private nextSite() {
    if (!this.parts) return;
    const { x, z } = this.parts.physics.position;
    this.survey.cycleTarget(x, z);
    this.parts.pilot.reset();
    this.map.refresh();
  }

  private aimAt(site: SurveySite) {
    this.survey.target = site;
    this.parts?.pilot.reset();
    this.hud.closeSheet();
  }

  /** Jumps to the site the compass points at. The clock is charged what the drive would have taken. */
  private skipAhead() {
    const { parts, survey } = this;
    const { target } = survey;
    if (!parts || !target || this.phase !== 'driving' || this.readout.range < SKIP_FROM) return;
    const { range } = this.readout;
    const seconds = survey.charge(range);
    this.placeAtStart(parts, target);
    parts.dust.clear();
    this.setView(this.view, false);
    // The card tells about a place that is now far away.
    this.hud.closeCard();
    this.hud.notice(`Skipped ${formatRange(range)}. ${inMinutes(seconds)} added to the survey time.`);
  }

  private restart() {
    if (!this.parts) return;
    forgetSurvey();
    this.setAuto('off');
    this.survey = this.newSurvey(this.survey.sites.map((s) => s.asset));
    // Always from the same place, so the times can be compared.
    this.placeAtStart(this.parts, this.roverPark() ?? this.startSite());
    this.beginDrive(this.parts);
    this.setView('chase', false);
  }

  /** Holds the moment for a photo and lets the visitor walk around it, or goes on where the drive was. */
  private onPhoto(on: boolean) {
    const { rig, assets } = this.world;
    this.phase = on ? 'photo' : 'driving';
    this.controls.pause(on);
    assets.held = on;
    if (!this.parts || this.view !== 'chase') return;
    const { chase, physics } = this.parts;
    if (on) {
      const { camera, controls } = rig;
      const reach = camera.position.distanceTo(physics.position);
      this.subject.set(0, 0, -reach).applyQuaternion(camera.quaternion).add(camera.position);
      controls.target.copy(this.subject);
      rig.setDriver(null);
      rig.follow(this.subjectPoint);
    } else {
      rig.follow(null);
      chase.take(rig.camera, 'chase');
      rig.setDriver(this.driver);
    }
  }

  // ---------------------------------------------------------------------------
  // Per frame

  private drive(dt: number, parts: Rig) {
    const { physics, dust, tracks, lights } = parts;
    const { controls, world } = this;
    world.wake();
    controls.poll(dt, physics.forwardSpeed);
    const { throttle, steer, brake } = controls.state;
    if (throttle !== 0 || steer !== 0 || brake > 0 || this.auto !== 'off') this.driven = true;
    const taken = controls.used || this.auto !== 'off';
    if (this.phase === 'arriving' && (taken || !world.rig.isFlying)) this.takeOver(parts);

    const input = this.input(dt, parts);
    this.readout.boost = input.boost;
    this.obstacles.update(physics.position.x, physics.position.z);
    physics.advance(dt, input);
    this.sampleSun(dt, physics);
    this.hud.setDevice(controls.usesPad);
    this.pose(parts);
    this.passOnJolts(parts);
    dust.update(dt, physics, this.sunlight);
    this.scaleDust(parts);
    tracks.update(physics, this.sunlight);
    lights.update(physics.position, physics.quaternion);
    this.trackSurvey(dt, physics);
    this.watchBlocked(dt, physics, input);
    if (this.phase === 'arriving' || this.view === 'orbit') this.paint(dt);
  }

  /** What the driver asks for, or the auto-drive as long as the driver leaves the controls alone. */
  private input(dt: number, { physics, pilot }: Rig): Readonly<DriveInput> {
    const { state, grabbed } = this.controls;
    if (grabbed) this.setAuto('off');
    if (this.auto === 'off') return state;
    const { target } = this.survey;
    if (this.auto === 'on' && target) {
      const input = pilot.steer(dt, target.x, target.z);
      if (!pilot.stuck) return input;
      this.hud.notice('Auto-drive could not find a way. Take over from here.');
    }
    const { goal } = this;
    this.setAuto(physics.speed > STANDSTILL ? 'stopping' : 'off');
    return goal && this.auto === 'stopping' && !pilot.stuck ? pilot.steer(dt, goal.x, goal.z) : BRAKING;
  }

  private pose({ model, physics }: Rig) {
    model.pose(physics.position, physics.quaternion, physics.wheels, this.travelOf, physics.steerFront, physics.steerRear);
  }

  private readonly travelOf = (i: number) => {
    const { physics } = this.parts!;
    return physics.travel(physics.wheels[i]);
  };

  private scaleDust({ dust }: Rig) {
    dust.setScale(this.world.rig.camera, this.world.renderer.domElement.height);
  }

  /** Lets the view feel collisions and hard landings. Call before the dust, which uses up the landing. */
  private passOnJolts({ physics, chase }: Rig) {
    const hit = physics.takeHit();
    // The free camera is not on board.
    if (this.phase !== 'driving' || this.view === 'orbit') return;
    if (hit && hit.speed > COLLISION.from) chase.jolt(hit.speed / COLLISION.range, hit.side);
    else if (physics.impact > LANDING.from) chase.jolt((physics.impact - LANDING.from) / LANDING.range, 0);
  }

  /** Sunlight at the rover, sampled every few frames and eased in between. */
  private sampleSun(dt: number, physics: RoverPhysics) {
    const { x, y, z } = physics.position;
    if (this.frames++ % SUN_SAMPLE_FRAMES === 0) {
      this.sunGoal = this.world.terrain.sunVisibility(x, y + 1.2, z);
      const level = Math.cos(physics.pitch) * Math.cos(physics.lean) > LEVEL;
      if (level && physics.grounded && this.sunGoal > 0.9) this.refuge = { x, z, heading: physics.heading };
    }
    this.sunlight += (this.sunGoal - this.sunlight) * (1 - Math.exp(-7 * dt));
  }

  private trackSurvey(dt: number, physics: RoverPhysics) {
    const { survey } = this;
    const { target } = survey;
    if (physics.airTime > REAL_JUMP) survey.longestJump = Math.max(survey.longestJump, physics.airTime);
    const { x, z } = physics.position;
    // The clock waits while the camera is still on its way.
    const site = survey.update(this.phase === 'driving' ? dt : 0, x, z, this.driven ? physics.speed : 0);
    if (survey.distance > this.goalSeen) {
      this.hud.releaseNotice(GOAL.seconds);
      this.goalSeen = Infinity;
    }
    if (!site) return;
    this.base = { x, z, heading: physics.heading };
    if (this.auto === 'on' && site === target) {
      this.goal = site;
      this.setAuto('stopping');
    }
    this.hud.announce(site, survey, this.best());
    if (survey.complete) this.completeSurvey();
    else this.saveSurvey();
  }

  private completeSurvey() {
    const { survey } = this;
    forgetSurvey();
    const before = this.best();
    const record = !survey.assisted && (before === null || survey.elapsed < before);
    if (record) {
      const all = loadSetting<Record<string, number>>(BEST_KEY, {});
      saveSetting(BEST_KEY, { ...all, [this.bestKey]: Math.round(survey.elapsed * 10) / 10 });
    }
    this.hud.finish(survey, record ? survey.elapsed : before, record);
  }

  /** A best time belongs to the sites of the survey, whichever filters led to them. */
  private get bestKey(): string {
    return this.survey.sites.map((s) => s.asset.id).join();
  }

  private best(): number | null {
    const best = loadSetting<Record<string, unknown> | null>(BEST_KEY, null)?.[this.bestKey];
    return typeof best === 'number' ? best : null;
  }

  /** Has a word of advice for a driver who keeps pushing against something. */
  private watchBlocked(dt: number, { position }: RoverPhysics, { throttle }: Readonly<DriveInput>) {
    const { blocked } = this;
    blocked.advised += dt;
    const pushing = this.auto === 'off' && throttle > 0;
    if (!pushing || Math.hypot(position.x - blocked.x, position.z - blocked.z) > BLOCKED.metres) {
      blocked.x = position.x;
      blocked.z = position.z;
      blocked.seconds = 0;
      return;
    }
    blocked.seconds += dt;
    if (blocked.seconds < BLOCKED.seconds || blocked.advised < BLOCKED.pause || this.hud.showsSite) return;
    blocked.advised = 0;
    const way = this.controls.usesPad ? 'Back up, or press X to reset.' : this.hud.pads ? 'Hold Brake to back up, or tap reset.' : 'Back up, or press R to reset.';
    this.hud.notice(`Blocked? ${way}`);
  }

  private paint(dt: number) {
    const { parts, readout, survey } = this;
    if (!parts) return;
    const { physics } = parts;
    readout.x = physics.position.x;
    readout.z = physics.position.z;
    readout.heading = physics.heading;
    readout.speed = physics.forwardSpeed;
    readout.pitch = physics.pitch;
    readout.lean = physics.lean;
    readout.auto = this.auto !== 'off';
    readout.airTime = physics.airTime;
    const { target } = survey;
    if (target) {
      const dx = target.x - readout.x;
      const dz = target.z - readout.z;
      readout.bearing = Math.atan2(dx, -dz);
      readout.range = Math.hypot(dx, dz);
      readout.pin = this.projectPin(target);
    }
    readout.canSkip = this.phase === 'driving' && readout.range > SKIP_FROM;
    this.hud.frame(dt, readout, survey, this.controls.used || readout.auto);
  }

  /** Where a marker over a site is on screen, as shares of its width and height, or null when it is out of view. */
  private projectPin(site: { x: number; z: number; asset: MoonAsset }): { x: number; y: number } | null {
    const { rig, terrain } = this.world;
    const { camera } = rig;
    camera.updateMatrixWorld();
    const y = terrain.heightAt(site.x, site.z, 2) + site.asset.labelHeight;
    const p = this.tmp.set(site.x, y, site.z).applyMatrix4(camera.matrixWorldInverse);
    if (p.z > -camera.near) return null;
    p.applyMatrix4(camera.projectionMatrix);
    if (Math.abs(p.x) > 0.96 || Math.abs(p.y) > 0.96) return null;
    this.pin.x = 0.5 + p.x / 2;
    this.pin.y = 0.5 - p.y / 2;
    return this.pin;
  }
}
