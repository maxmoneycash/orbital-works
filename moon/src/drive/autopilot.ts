import * as THREE from 'three';
import { wrapAngle, type HeightField } from '../scene/camera';
import type { ObstacleField } from './obstacles';
import { approach, SPEED_LIMIT, type DriveInput, type RoverPhysics } from './physics';

const { clamp } = THREE.MathUtils;

/** Headings looked at on each side of the bearing to the target, and how many per frame. */
const FAN = 14;
const PER_FRAME = 4;
/** The first of them is this far off (rad). They lie further and further apart, and the last one points back. */
const FAN_STEP = 0.11;
const FAN_GROWTH = (Math.PI - FAN * FAN_STEP) / (FAN * FAN);

/**
 * What makes a heading worse: leading away from the target, a blocked way, one with little room to spare,
 * steep ground, turning the rover (`swerve`: more so for every m/s), and changing one's mind, which keeps
 * it from weaving between two equally good ways.
 */
const COST = { away: 1.3, blocked: 6, tight: 3, steep: 3.5, turn: 0.15, swerve: 0.05, change: 0.6 };
/** This close (m) to the target a detour counts double. */
const NEAR = 40;
/** Slopes (as a gradient) up to this are as good as level ground. */
const EASY_SLOPE = 0.38;
/** The ground is looked at every SLOPE_STEP metres, SLOPE_POINTS times, at this scale. */
const SLOPE_STEP = 9;
const SLOPE_POINTS = 5;
const SLOPE_SCALE = 4;

/** Room kept to hardware and boulders, measured from the rover's centre line (m). */
const MARGIN = 1.9;
/** Room to spare on top, for every metre ahead and every m/s: a fast rover does not hold its course exactly. */
const SPREAD = 0.02;
/** The rover looks this far ahead: a distance in time (s), and at least this many metres. */
const LOOK = { time: 4, least: 12, most: 60 };

/** Full lock at an error of 1 / GAIN rad; the wheel turns at STEER_RATE (1/s). */
const GAIN = 1;
const STEER_RATE = 1.6;
/**
 * Speed for a turn (m/s): on a straight course, how much less for every radian to turn, and the least; the
 * pull (m/s²) the tyres hold in a turn, and the radius (m) of the tightest one.
 */
const TURNING = { straight: 14, less: 11, least: 3.5, pull: 2.4, radius: 4.5 };

/** Faster than this (m/s) the rover goes where its speed carries it. */
const SLIDING = 3;

/** Boost needs a straight course (rad) and a clear way (m); it is dropped later than it is picked up. */
const BOOST_ON = { error: 0.25, clear: 26, after: 0.5 };
const BOOST_OFF = { error: 0.5, clear: 16 };

/** Hardware this close (m) to the target belongs to it, and the rover stops this far (m) from the outermost part. */
const SITE_REACH = 45;
const STAND_OFF = 7;
/** Decelerations (m/s²): rolling out of boost, easing to a stop, and braking for something in the way. */
const EASE = { coast: 0.7, stop: 0.5, brake: 1 };
/** Speed gained on the way down (m²/s² per metre): half of what free fall gives, because downhill the wheels are often in the air. */
const DESCENT = 1.6;

/** The speed (m/s) that is always allowed, to squeeze past things. */
const CREEP = 1.5;

/** Less than this far (m) in this time (s) means the rover is stuck. */
const PROGRESS = { distance: 2, time: 3.5 };
const BACK_UP_TIME = 2.6;
/** Within this far (m) the rover is still at the same spot. Two back-ups there are enough, and so are 40 s. */
const SAME_SPOT = 18;
const MAX_BACK_UPS = 2;
const PATIENCE = 40;
/** Turning round takes this much room (m) ahead; with less the rover backs out first. */
const TURN_ROOM = 7;
const SHARP_TURN = 1.3;

/** Full brake at an excess of 1 / BRAKE_GAIN m/s. */
const BRAKE_GAIN = 0.5;


/** The speed (m/s) that lets the rover roll out of boost and come to an easy stop in `left` metres, `drop` metres lower. */
function arrivalSpeed(left: number, drop: number): number {
  const top = SPEED_LIMIT.normal;
  const stop = top ** 2 / (2 * EASE.stop);
  if (left < stop) return Math.sqrt(2 * EASE.stop * left);
  return Math.sqrt(top ** 2 + Math.max(0, 2 * EASE.coast * (left - stop) - DESCENT * drop));
}

/**
 * Drives the rover to a point by itself. It keeps scoring a fan of headings, a few per frame, by how
 * directly they lead to the target and by what lies in the way, and steers along the best one.
 */
export class Autopilot {
  private readonly input: DriveInput = { throttle: 0, steer: 0, brake: 0, handbrake: false, boost: false };
  private gaveUp = false;
  private readonly target = { x: NaN, z: NaN, radius: 0 };
  /** The heading being followed (rad) and how far it is clear with room to spare (m). */
  private readonly way = { heading: 0, clear: 0 };
  /** The best heading of the round of the fan that is under way. */
  private readonly best = { heading: 0, clear: 0, cost: Infinity };
  private next = 0;
  /** Seconds for which boost has been justified. */
  private open = 0;
  /** Where and how long ago the rover last got anywhere. */
  private readonly mark = { x: 0, z: 0, age: 0 };
  /** The place it is trying to leave: how long it has been there (s), and how often it has backed out. */
  private readonly spot = { x: 0, z: 0, time: 0, backUps: 0 };
  /** The back-up under way: seconds left, whether the rover still rolls on from it, and the way the wheels are turned. */
  private readonly backUp = { left: 0, rolling: false, steer: 0 };

  constructor(
    private readonly physics: RoverPhysics,
    private readonly obstacles: ObstacleField,
    private readonly terrain: HeightField,
  ) {}

  /** True once it has given up: it backed out twice and is still stuck, or it cannot get away from a spot. */
  get stuck() {
    return this.gaveUp;
  }

  /** Forgets everything about the way so far. Call when it takes over. */
  reset() {
    this.gaveUp = false;
    this.target.x = NaN;
    this.input.steer = 0;
    this.halt();
  }

  /** The input that brings the rover to (x, z); the same object every time. Call once per frame. */
  steer(dt: number, x: number, z: number): DriveInput {
    if (x !== this.target.x || z !== this.target.z) this.aimAt(x, z);
    const { position } = this.physics;
    const left = Math.hypot(x - position.x, z - position.z) - this.target.radius;
    if (this.gaveUp || left <= 0) return this.halt(dt);
    this.look(left);
    this.watch(dt);
    if (this.backUp.left > 0) this.reverse(dt);
    else this.drive(dt, left);
    return this.input;
  }

  private aimAt(x: number, z: number) {
    const { target, way, physics } = this;
    target.x = x;
    target.z = z;
    target.radius = this.obstacles.extentAround(x, z, SITE_REACH) + STAND_OFF;
    way.heading = physics.heading;
    way.clear = 0;
    this.next = 0;
    this.open = 0;
    this.gaveUp = false;
    this.backUp.left = 0;
    this.leaveSpot();
    this.restartWatch();
  }

  /** Lets the rover come to rest. */
  private halt(dt = 0): DriveInput {
    const { input } = this;
    input.throttle = 0;
    input.brake = 1;
    input.boost = false;
    input.steer = approach(input.steer, 0, STEER_RATE * dt);
    return input;
  }

  // ---------------------------------------------------------------------------
  // Finding a way

  /** Scores the next few headings; `left` is the distance to go. */
  private look(left: number) {
    const { best, way } = this;
    const { position } = this.physics;
    const bearing = Math.atan2(this.target.x - position.x, position.z - this.target.z);
    for (let i = 0; i < PER_FRAME; i++) {
      if (this.next === 0) best.cost = Infinity;
      // From the middle outwards: 0, 1, -1, 2, -2 ...
      const step = Math.ceil(this.next / 2);
      const away = step * (FAN_STEP + step * FAN_GROWTH);
      this.score(bearing + (this.next % 2 ? away : -away), away, left);
      if (++this.next <= 2 * FAN) continue;
      this.next = 0;
      way.heading = best.heading;
      way.clear = best.clear;
    }
  }

  private score(heading: number, away: number, left: number) {
    const { physics, best } = this;
    const { x, z } = physics.position;
    const dx = Math.sin(heading);
    const dz = -Math.cos(heading);
    // What stands behind the place to stop at is not in the way.
    const reach = Math.min(LOOK.most, left);
    const clear = this.obstacles.wayAhead(x, z, dx, dz, reach, MARGIN);
    const open = this.obstacles.wayAhead(x, z, dx, dz, reach, MARGIN, SPREAD * physics.speed);
    const wanted = Math.min(reach, Math.max(LOOK.least, physics.speed * LOOK.time));
    const turn = wrapAngle(heading - this.course());
    const cost =
      COST.away * away * (1 + NEAR / left) +
      COST.blocked * (Math.max(0, 1 - clear / wanted) + this.blockedTurn(turn)) +
      COST.tight * Math.max(0, 1 - open / wanted) +
      COST.steep * Math.max(0, this.steepness(x, z, dx, dz) - EASY_SLOPE) +
      (COST.turn + COST.swerve * physics.speed) * Math.abs(turn) +
      COST.change * Math.abs(wrapAngle(heading - this.way.heading));
    if (cost >= best.cost) return;
    best.cost = cost;
    best.heading = heading;
    best.clear = open;
  }

  /** How much of the arc is blocked that brings the nose round by `turn` radians, 0 to 1. */
  private blockedTurn(turn: number): number {
    const { position, speed } = this.physics;
    const arc = clamp(speed ** 2 / TURNING.pull, TURNING.radius, LOOK.most) * Math.abs(turn);
    if (arc < MARGIN) return 0;
    const chord = this.course() + turn / 2;
    return 1 - this.obstacles.wayAhead(position.x, position.z, Math.sin(chord), -Math.cos(chord), arc, MARGIN) / arc;
  }

  /** The steepest gradient along or across the way. */
  private steepness(x: number, z: number, dx: number, dz: number): number {
    let steepest = 0;
    let before = this.terrain.heightAt(x, z, SLOPE_SCALE);
    for (let i = 1; i <= SLOPE_POINTS; i++) {
      const px = x + dx * i * SLOPE_STEP;
      const pz = z + dz * i * SLOPE_STEP;
      const here = this.terrain.heightAt(px, pz, SLOPE_SCALE);
      const beside = this.terrain.heightAt(px - dz * 4, pz + dx * 4, SLOPE_SCALE);
      steepest = Math.max(steepest, Math.abs(here - before) / SLOPE_STEP, Math.abs(beside - here) / 4);
      before = here;
    }
    return steepest;
  }

  // ---------------------------------------------------------------------------
  // Driving

  private drive(dt: number, left: number) {
    const { physics, input, way } = this;
    const error = wrapAngle(way.heading - physics.heading);
    const speed = physics.forwardSpeed;
    if (Math.abs(error) > SHARP_TURN && speed < CREEP && this.cannotTurn()) {
      this.startBackUp(Math.sign(error));
      return;
    }
    input.steer = approach(input.steer, clamp(-GAIN * error, -1, 1), STEER_RATE * dt);
    const drop = Math.max(0, physics.position.y - this.terrain.heightAt(this.target.x, this.target.z, SLOPE_SCALE));
    const arriving = arrivalSpeed(left, drop);
    input.boost = this.mayBoost(dt, Math.abs(error), speed > arriving);
    input.throttle = input.boost ? 1 : Math.min(1, (arriving + 0.3) / SPEED_LIMIT.normal);
    const excess = speed - Math.min(arriving + 1, this.safeSpeed(Math.abs(error), left));
    input.brake = clamp(excess * BRAKE_GAIN, 0, 1);
    if (input.brake > 0) input.throttle = 0;
  }

  /** Turning round needs more room than there is, and backing out for it is still worth a try. */
  private cannotTurn(): boolean {
    return this.spot.backUps < MAX_BACK_UPS && this.roomAhead(TURN_ROOM) < TURN_ROOM;
  }

  /** The fastest the rover may go (m/s) with a turn of `error` radians ahead, or something in the way. */
  private safeSpeed(error: number, left: number): number {
    const turning = error > BOOST_ON.error ? Math.max(TURNING.least, TURNING.straight - TURNING.less * error) : Infinity;
    const room = this.roomAhead(LOOK.most);
    const blocked = room < Math.min(left, LOOK.most) ? Math.max(CREEP, Math.sqrt(2 * EASE.brake * room)) : Infinity;
    return Math.min(turning, blocked);
  }

  /** How far the way is clear straight ahead. */
  private roomAhead(limit: number): number {
    const { position, speed } = this.physics;
    const course = this.course();
    const dx = Math.sin(course);
    const dz = -Math.cos(course);
    return this.obstacles.wayAhead(position.x, position.z, dx, dz, limit, MARGIN - 0.4, SPREAD * speed);
  }

  /** Where the rover is going: at speed it slides and flies, so that is not always where the nose points. */
  private course(): number {
    const { heading, velocity, forwardSpeed } = this.physics;
    return forwardSpeed > SLIDING ? Math.atan2(velocity.x, -velocity.z) : heading;
  }

  private mayBoost(dt: number, error: number, tooFast: boolean): boolean {
    if (tooFast || error > BOOST_OFF.error || this.way.clear < BOOST_OFF.clear) this.open = 0;
    else if (this.input.boost || (error < BOOST_ON.error && this.way.clear > BOOST_ON.clear)) this.open += dt;
    else this.open = 0;
    return this.open > BOOST_ON.after;
  }

  // ---------------------------------------------------------------------------
  // Getting unstuck

  /** Notices when the rover gets nowhere, backs out, and gives up when that has not helped. */
  private watch(dt: number) {
    const { mark, spot, backUp } = this;
    const { position, forwardSpeed, heading } = this.physics;
    spot.time += dt;
    if (Math.hypot(position.x - spot.x, position.z - spot.z) > SAME_SPOT) this.leaveSpot();
    mark.age += dt;
    backUp.rolling &&= backUp.left > 0 || forwardSpeed < 0;
    if (backUp.rolling || Math.hypot(position.x - mark.x, position.z - mark.z) > PROGRESS.distance) this.restartWatch();
    const held = mark.age > PROGRESS.time;
    if (spot.time > PATIENCE || (held && spot.backUps >= MAX_BACK_UPS)) this.gaveUp = true;
    else if (held) this.startBackUp(spot.backUps > 0 ? -backUp.steer : Math.sign(wrapAngle(this.way.heading - heading)));
  }

  private restartWatch() {
    const { mark, physics } = this;
    mark.x = physics.position.x;
    mark.z = physics.position.z;
    mark.age = 0;
  }

  private leaveSpot() {
    const { spot, physics } = this;
    spot.x = physics.position.x;
    spot.z = physics.position.z;
    spot.time = spot.backUps = 0;
  }

  /** Reverses with the wheels turned so that the nose swings to a side: 1 is the right, -1 the left. */
  private startBackUp(side: number) {
    const { backUp, spot } = this;
    backUp.steer = side || 1;
    backUp.left = BACK_UP_TIME;
    backUp.rolling = true;
    spot.backUps++;
  }

  private reverse(dt: number) {
    const { input, backUp, physics } = this;
    backUp.left -= dt;
    const rolling = physics.forwardSpeed > 0.5;
    input.boost = false;
    input.brake = rolling ? 1 : 0;
    input.throttle = rolling ? 0 : -1;
    input.steer = approach(input.steer, backUp.steer, 2 * STEER_RATE * dt);
  }
}
