import * as THREE from 'three';
import type { CameraView, MoonAsset } from '../data/types';
import { UPRIGHT, viewPose } from '../scene/camera';
import { CRANE_SECONDS, craneShot, FILM_SECONDS, OVERVIEW_FOV } from '../scene/crane';
import type { World } from '../scene/world';

const { degToRad, lerp, radToDeg, smoothstep } = THREE.MathUtils;

/** Visitors who skip the film join the climb here (s), high enough to see where they are. */
const SKIPPED_TO = 9.5;
/** The view counts as settled, and the interface may come in, this long before the move ends (s). */
const SETTLED_BEFORE = 1.5;
/** How fast the live camera falls in step with the film (1/s). */
const SYNC_RATE = 6;

/** The intro film while its last shot is on screen. */
export interface RunningFilm {
  /** Width / height of its picture. */
  aspect: number;
  /** Seconds until it ends. */
  left(): number;
}

export interface ArrivalOptions {
  /** Take over from this film's last shot, in step with it. Without it, the move starts part-way. */
  film: RunningFilm | null;
  /** The overview is reached for all practical purposes, or the visitor wants to get on. Called once. */
  onSettled(): void;
}

/**
 * Finishes the camera move that ends the intro film. While the film fades out, the live camera flies
 * the same path at the same moment, so ground and sky stay in place while the finished base of the film
 * turns into the base of the timeline, mostly holograms at first. Then it carries on alone into the
 * overview. Any input lets the rest of it play quickly.
 */
export function arrive(world: World, view: CameraView, habitat: MoonAsset, { film, onSettled }: ArrivalOptions) {
  const { rig, terrain, size } = world;
  const { camera } = rig;
  const screen = size.width / size.height;
  const shot = craneShot(terrain, habitat, viewPose(view, screen), (film?.aspect ?? screen) < UPRIGHT);
  const filmTime = () => (film ? FILM_SECONDS - film.left() : SKIPPED_TO);
  const from = filmTime();
  // The film has been over for a while and its last frame is standing still: get going gently.
  const rest = film !== null && film.left() <= 0;
  const length = CRANE_SECONDS - from;
  // While the film runs, its clock leads: `ahead` is how far (s) the camera is in front of its own. After
  // that the lead melts away over the rest of the move, so it always ends in the overview.
  let inStep = film !== null && !rest;
  let ahead = 0;
  let parted = { t: 0, ahead: 0 };
  let last = from;
  let settled = false;
  const settle = () => {
    if (settled) return;
    settled = true;
    onSettled();
  };

  const pose = (t: number) => {
    const clock = from + length * (rest ? t * t * (2 - t) : t);
    if (inStep && film!.left() > 0) {
      ahead += (filmTime() - clock - ahead) * Math.min(1, Math.max(0, clock - last) * SYNC_RATE);
      parted = { t, ahead };
    } else {
      inStep = false;
      ahead = parted.ahead * (1 - smoothstep(t, parted.t, 1));
    }
    last = clock;
    const s = clock + ahead;
    const { position, target, fov } = shot(s);
    const alone = smoothstep(s, FILM_SECONDS, CRANE_SECONDS);
    camera.position.copy(position);
    camera.lookAt(target);
    camera.fov = film ? lerp(coverFov(fov, film.aspect, screen), OVERVIEW_FOV, alone) : fov;
    rig.controls.target.copy(target);
    // The panels push the view off centre, which the film knows nothing about.
    rig.framing = alone;
    if (s >= CRANE_SECONDS - SETTLED_BEFORE) settle();
  };

  const hurry = () => {
    inStep = false;
    settle();
  };
  // A key that is not a shortcut should hurry the move as well; the rig handles presses and the wheel.
  const onKey = () => rig.touched();
  window.addEventListener('keydown', onKey, { capture: true });
  rig.flyPath(pose, rest ? length * 1.5 : length, hurry, () => {
    window.removeEventListener('keydown', onKey, { capture: true });
    settle();
  });
}

/** Vertical field of view that is left of a film frame once it is cropped to cover the window. */
function coverFov(fov: number, film: number, screen: number): number {
  if (screen <= film) return fov;
  return radToDeg(2 * Math.atan((Math.tan(degToRad(fov) / 2) * film) / screen));
}
