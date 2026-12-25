import * as THREE from 'three';
import type { CameraPose as ViewPose, MoonAsset } from '../data/types';
import type { HeightField } from './camera';

/**
 * The last shot of the intro film and the first seconds of the live scene are one camera move: from
 * the lit windows of the habitat, up and back, until the whole ridge is in view. The film ends on the
 * way (`FILM_SECONDS`) and the live camera carries on along the same path.
 */

/** Length of the whole move, and how much of it belongs to the film (s). */
export const CRANE_SECONDS = 14;
export const FILM_SECONDS = 9;
/** Until then the camera only drifts, close to the ground. */
const LIFT_OFF = 1;

/** First view: distance (m) and direction from the habitat, looking past it toward Earth. */
const START = { distance: 22, azimuth: 36, elevation: 3.2, lift: 3.1, fov: 38, uprightFov: 58 };
export const OVERVIEW_FOV = 50;
/** The camera keeps this far above the ground (m). */
const CLEARANCE = 1.9;

const { clamp, degToRad, lerp, smootherstep } = THREE.MathUtils;

export interface CranePose {
  position: THREE.Vector3;
  target: THREE.Vector3;
  /** Vertical field of view in degrees, for a frame of 16:9 or narrower. */
  fov: number;
  /** Progress of the climb, 0 to 1. */
  climb: number;
}

/**
 * Returns the pose `s` seconds into the move, the same object every time.
 * @param view the overview the move ends in
 * @param upright for a frame that is taller than wide
 */
export function craneShot(ground: HeightField, habitat: MoonAsset, view: ViewPose, upright = false): (s: number) => CranePose {
  const at = (x: number, z: number, lift: number) => new THREE.Vector3(x, ground.heightAt(x, z) + lift, z);
  const from = at(habitat.position.x, habitat.position.z, START.lift);
  const to = at(view.target.x, view.target.z, 0);
  const fov = upright ? START.uprightFov : START.fov;
  const pose: CranePose = { position: new THREE.Vector3(), target: new THREE.Vector3(), fov, climb: 0 };
  const growth = Math.log(view.distance / START.distance);
  return (s) => {
    const climb = smootherstep(s, LIFT_OFF, CRANE_SECONDS);
    // A slow backward drift from the very first frame, so the move has no visible beginning.
    const drift = 0.022 * Math.min(s, 4) * (1 - climb);
    // Constant relative speed: leaving the ground and reaching altitude feel equally smooth.
    const distance = START.distance * Math.exp(growth * climb + drift);
    pose.climb = climb;
    pose.fov = lerp(fov, OVERVIEW_FOV, climb);
    pose.target.lerpVectors(from, to, distance / view.distance);
    // Up first, then back: the base stays in sight over the hills on the way. Starts at once, stops softly.
    const u = clamp(climb / 0.55, 0, 1);
    const tilt = u * u * (6 - 8 * u + 3 * u * u);
    pose.position
      .setFromSphericalCoords(
        distance,
        degToRad(90 - lerp(START.elevation, view.elevationDeg, tilt)),
        degToRad(lerp(START.azimuth, view.azimuthDeg, climb)),
      )
      .add(pose.target);
    const floor = ground.heightAt(pose.position.x, pose.position.z, 2) + CLEARANCE;
    pose.position.y = Math.max(pose.position.y, floor);
    return pose;
  };
}
