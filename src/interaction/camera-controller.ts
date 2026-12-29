import * as THREE from 'three';
import { DEG2RAD, MAP_H, MAP_W } from '../constants';

/**
 * Owns all camera state (3D orbital + 2D orthographic) and per-frame lerp logic.
 * Extracted from App so the main loop just calls updateFrame().
 */
export class CameraController {
  // ---- 3D orbital camera state ----
  private _camDistance = 35.0;
  private _targetCamDistance = 35.0;
  private _camAngleX = 0.785;
  private _targetCamAngleX = 0.785;
  private _camAngleY = 0.5;
  private _targetCamAngleY = 0.5;
  private _target3d = new THREE.Vector3();
  private _targetTarget3d = new THREE.Vector3();

  // ---- Reusable temp vectors (avoid per-call allocations) ----
  private _panFwd = new THREE.Vector3();
  private _panRight = new THREE.Vector3();
  private _panUp = new THREE.Vector3();
  private _tmpVec = new THREE.Vector3();

  // ---- Touch inertia velocity state ----
  private _orbitVelX = 0;
  private _orbitVelY = 0;
  private _panVelX = 0;
  private _panVelY = 0;
  private _pan2dVelX = 0;
  private _pan2dVelY = 0;
  private _coasting = false;
  private _throwWindow = 0;

  // ---- View offsets in normalized device coordinates, shared by both cameras ----
  private _viewOffsetY = 0;
  private _targetViewOffsetY = 0;
  // ---- Horizontal view offset (center the globe beside a docked pane) ----
  private _viewOffsetX = 0;
  private _targetViewOffsetX = 0;
  private shifted = false;

  // ---- Sky view (first-person ground camera) ----
  private _skyView = false;
  private _skyOrigin = new THREE.Vector3();
  private _skyUp = new THREE.Vector3();
  private _skyNorth = new THREE.Vector3();
  private _skyEast = new THREE.Vector3();
  private _skyFov = 90;
  private _targetSkyFov = 90;
  private _skyHeight = 0.001; // camera height above ground plane
  private _skyAngleX = 0;           // saved sky azimuth
  private _skyAngleY = Math.PI / 4; // saved sky elevation
  private _skyHasState = false;     // true after first sky view entry

  // ---- Saved orbital state (preserved while in sky view) ----
  private _savedOrbAngleX = 0.785;
  private _savedOrbAngleY = 0.5;
  private _savedOrbTargetAngleX = 0.785;
  private _savedOrbTargetAngleY = 0.5;
  private _savedOrbDistance = 35.0;
  private _savedOrbTargetDistance = 35.0;
  private _savedOrbTarget3d = new THREE.Vector3();
  private _savedOrbTargetTarget3d = new THREE.Vector3();
  private _savedFov = 0;

  // ---- 2D orthographic camera state ----
  private _cam2dZoom = 1.0;
  private _targetCam2dZoom = 1.0;
  private _cam2dTarget = new THREE.Vector2();
  private _targetCam2dTarget = new THREE.Vector2();

  constructor(
    private camera3d: THREE.PerspectiveCamera,
    private camera2d: THREE.OrthographicCamera,
  ) {}

  // ====================== Getters ======================

  get distance(): number { return this._camDistance; }
  get targetDistance(): number { return this._targetCamDistance; }
  get angleX(): number { return this._camAngleX; }
  get angleY(): number { return this._camAngleY; }
  get targetAngleX(): number { return this._targetCamAngleX; }
  get targetAngleY(): number { return this._targetCamAngleY; }
  get target3d(): THREE.Vector3 { return this._target3d; }
  get targetTarget3d(): THREE.Vector3 { return this._targetTarget3d; }
  get zoom2d(): number { return this._cam2dZoom; }
  get targetZoom2d(): number { return this._targetCam2dZoom; }
  get target2d(): THREE.Vector2 { return this._cam2dTarget; }
  get targetTarget2d(): THREE.Vector2 { return this._targetCam2dTarget; }
  get isSkyView(): boolean { return this._skyView; }
  get skyFov(): number { return this._skyFov; }
  get skyUp(): THREE.Vector3 { return this._skyUp; }
  get skyNorth(): THREE.Vector3 { return this._skyNorth; }
  get skyEast(): THREE.Vector3 { return this._skyEast; }

  // ====================== Reset ======================

  /** Return by the shortest turn, even after following many revolutions. */
  resetView(still = false): void {
    this._targetCamDistance = 35.0;
    const turn = 0.785 - this._camAngleX;
    this._targetCamAngleX = this._camAngleX + Math.atan2(Math.sin(turn), Math.cos(turn));
    this._targetCamAngleY = 0.5;
    this._targetTarget3d.set(0, 0, 0);
    this._targetCam2dZoom = 1.0;
    this._targetCam2dTarget.set(0, 0);
    this.stopInertia();
    if (still) {
      this.snapDistance(this._targetCamDistance);
      this.snapAngles(this._targetCamAngleX, this._targetCamAngleY);
      this._target3d.copy(this._targetTarget3d);
      this._cam2dTarget.copy(this._targetCam2dTarget);
      this._cam2dZoom = this._targetCam2dZoom;
    }
  }

  // ====================== Setters ======================

  /** Set desired camera distance (lerps toward it). */
  setTargetDistance(d: number): void { this._targetCamDistance = d; }

  /** Snap both current and target distance (no lerp). */
  snapDistance(d: number): void {
    this._camDistance = d;
    this._targetCamDistance = d;
  }

  /** Set desired orbit angles (lerps toward them). */
  setTargetAngles(x: number, y: number): void {
    this._targetCamAngleX = x;
    this._targetCamAngleY = y;
  }

  /** Snap both orbit angles, current and target (no lerp). */
  snapAngles(x: number, y: number): void {
    this._camAngleX = this._targetCamAngleX = x;
    this._camAngleY = this._targetCamAngleY = y;
  }

  /** Set horizontal angle to an absolute value (both current and target). Used during orbit scrub. */
  setAngleX(value: number): void {
    this._targetCamAngleX = value;
    this._camAngleX = value;
  }

  /** Set desired 3D look-at target (lerps toward it). */
  setTarget3d(pos: THREE.Vector3): void { this._targetTarget3d.copy(pos); }

  /** Acquire from the satellite's side of Earth, then carry the existing
   * view with it. A drag still changes the angle, and zoom stays manual. */
  followSatellite(pos: THREE.Vector3, acquire: boolean, still: boolean) {
    const previous = this._targetTarget3d;
    const yaw = Math.atan2(pos.x, pos.z);
    const pitch = Math.atan2(pos.y, Math.hypot(pos.x, pos.z));
    const from = acquire ? this._camAngleX : Math.atan2(previous.x, previous.z);
    const turn = Math.atan2(Math.sin(yaw - from), Math.cos(yaw - from));
    if (acquire) {
      this.stopInertia();
      const x = from + turn;
      if (still) {
        this.snapAngles(x, pitch);
        this.snapTarget3d(pos);
        return;
      }
      this.setTargetAngles(x, pitch);
    } else {
      // Ease the initial approach, never the satellite's own displacement.
      // A high clock rate would otherwise leave the target trailing behind.
      this._target3d.add(this._tmpVec.subVectors(pos, previous));
      this._targetCamAngleX += turn;
      const tilt = pitch - Math.atan2(previous.y, Math.hypot(previous.x, previous.z));
      this._targetCamAngleY = THREE.MathUtils.clamp(this._targetCamAngleY + tilt, -1.5, 1.5);
    }
    this.setTarget3d(pos);
  }

  /** Convenience: set targetTarget3d from x, y, z components. */
  setTarget3dXYZ(x: number, y: number, z: number): void { this._targetTarget3d.set(x, y, z); }

  /** Snap both current and target 3D look-at (no lerp). */
  snapTarget3d(pos: THREE.Vector3): void {
    this._target3d.copy(pos);
    this._targetTarget3d.copy(pos);
  }

  /** Snap both current and target 3D look-at from x, y, z (no lerp). */
  snapTarget3dXYZ(x: number, y: number, z: number): void {
    this._target3d.set(x, y, z);
    this._targetTarget3d.set(x, y, z);
  }

  /** Set desired 2D target (lerps toward it). */
  setTarget2d(pos: THREE.Vector2): void { this._targetCam2dTarget.copy(pos); }

  /** Convenience: set targetCam2dTarget from x, y. */
  setTarget2dXY(x: number, y: number): void { this._targetCam2dTarget.set(x, y); }

  /** Keep the moving point centered even at fast clock speeds. Crossing
   * the date line shifts both centers to the adjacent copy of the map. */
  followMapPoint(x: number, y: number, acquire: boolean, still: boolean) {
    const center = this._cam2dTarget;
    if (still) center.set(x, y);
    else if (!acquire) {
      center.x += x - this._targetCam2dTarget.x;
      center.y += y - this._targetCam2dTarget.y;
    } else if (Math.abs(center.x - x) > MAP_W / 2) {
      center.x += Math.sign(x - center.x) * MAP_W;
    }
    this.setTarget2dXY(x, y);
  }

  /** Set desired 2D zoom (lerps toward it). */
  setTargetZoom2d(z: number): void { this._targetCam2dZoom = z; }

  // ====================== Input methods ======================

  /** Apply orbit delta (mouse/touch drag) to target angles, with clamping. */
  orbit(dx: number, dy: number): void {
    this._targetCamAngleX += (this._skyView ? dx : -dx) * 0.005;
    this._targetCamAngleY += (this._skyView ? -dy : dy) * 0.005;
    if (this._skyView) {
      this._targetCamAngleY = Math.max(-0.05, Math.min(Math.PI / 2, this._targetCamAngleY));
    } else {
      this._targetCamAngleY = Math.max(-1.5, Math.min(1.5, this._targetCamAngleY));
    }
  }

  /** Apply orbit delta with velocity tracking (for touch inertia). */
  orbitWithVelocity(dx: number, dy: number): void {
    this.orbit(dx, dy);
    this.trackDrag();
    // Exponential moving average so fast swipes build momentum
    this._orbitVelX = this._orbitVelX * 0.3 + dx * 0.7;
    this._orbitVelY = this._orbitVelY * 0.3 + dy * 0.7;
  }

  /** Apply 3D pan (shift+drag or two-finger) to targetTarget3d. */
  pan3d(dx: number, dy: number, perPixel = 0.001): void {
    this._panFwd.subVectors(this._target3d, this.camera3d.position).normalize();
    this._panRight.crossVectors(this._panFwd, this.camera3d.up).normalize();
    this._panUp.crossVectors(this._panRight, this._panFwd).normalize();
    const panSpeed = this._targetCamDistance * perPixel;
    this._targetTarget3d.add(this._panRight.multiplyScalar(-dx * panSpeed));
    this._targetTarget3d.add(this._panUp.multiplyScalar(dy * panSpeed));
  }

  /** Apply 3D pan with velocity tracking (for touch inertia). */
  pan3dWithVelocity(dx: number, dy: number): void {
    // Match the finger on the plane through the target. Keep mouse and
    // release speed independent of the viewport, especially in landscape.
    const perPixel = 2 / (Math.max(1, window.innerHeight) * this.camera3d.projectionMatrix.elements[5]);
    this.pan3d(dx, dy, perPixel);
    this.trackDrag();
    this._panVelX = this._panVelX * 0.3 + dx * 0.7;
    this._panVelY = this._panVelY * 0.3 + dy * 0.7;
  }

  /** Apply 2D pan to targetCam2dTarget. */
  pan2d(dx: number, dy: number): void {
    // Mouse, touch and coast all arrive in CSS pixels.
    const scale = MAP_H / Math.max(1, window.innerHeight) / this._targetCam2dZoom;
    this._targetCam2dTarget.x -= dx * scale;
    this._targetCam2dTarget.y += dy * scale;
    this.clamp2dBounds();
  }

  /** Apply 2D pan with velocity tracking (for touch inertia). */
  pan2dWithVelocity(dx: number, dy: number): void {
    this.pan2d(dx, dy);
    this.trackDrag();
    this._pan2dVelX = this._pan2dVelX * 0.3 + dx * 0.7;
    this._pan2dVelY = this._pan2dVelY * 0.3 + dy * 0.7;
  }

  /** Apply 3D scroll zoom to targetCamDistance with min-zoom clamping. */
  applyZoom3d(delta: number, minZoom: number): void {
    this._targetCamDistance -= delta * (this._targetCamDistance * 0.1);
    this._targetCamDistance = Math.max(minZoom, this._targetCamDistance);
  }

  /** Apply 2D scroll zoom to targetCam2dZoom with clamping. */
  applyZoom2d(delta: number, x?: number, y?: number): void {
    this.pinchZoom2d(1 + delta * 0.1, x, y);
  }

  /** InputHandler already distinguishes a pinch from a pan. Keep even small
   * changes once the gesture has started so slow spreads accumulate. */
  pinchZoom3d(scale: number, minZoom: number): void {
    if (scale <= 0 || !Number.isFinite(scale)) return;
    this._targetCamDistance /= scale;
    this._targetCamDistance = Math.max(minZoom, this._targetCamDistance);
  }

  /** Unlocked pinches keep the map point between the fingers in place.
   * A tracked object instead stays at the center of the free viewport. */
  pinchZoom2d(scale: number, x?: number, y?: number): void {
    if (scale <= 0 || !Number.isFinite(scale)) return;
    const from = this._targetCam2dZoom;
    const to = Math.max(this.minZoom2d(), from * scale);
    if (!Number.isFinite(to) || from === to) return;
    this._targetCam2dZoom = to;
    if (!Number.isFinite(x) || !Number.isFinite(y) || x === undefined || y === undefined) return;
    const cx = (1 - this._viewOffsetX) * window.innerWidth / 2;
    const cy = (1 - this._viewOffsetY) * window.innerHeight / 2;
    const delta = MAP_H / Math.max(1, window.innerHeight) * (1 / from - 1 / to);
    const target = this._targetCam2dTarget;
    target.x += (x - cx) * delta;
    target.y -= (y - cy) * delta;
    this.clamp2dBounds();
  }

  // ====================== Sky view ======================

  enterSkyView(origin: THREE.Vector3, up: THREE.Vector3, north: THREE.Vector3, east: THREE.Vector3): void {
    // Save orbital camera state
    this._savedOrbAngleX = this._camAngleX;
    this._savedOrbAngleY = this._camAngleY;
    this._savedOrbTargetAngleX = this._targetCamAngleX;
    this._savedOrbTargetAngleY = this._targetCamAngleY;
    this._savedOrbDistance = this._camDistance;
    this._savedOrbTargetDistance = this._targetCamDistance;
    this._savedOrbTarget3d.copy(this._target3d);
    this._savedOrbTargetTarget3d.copy(this._targetTarget3d);
    this._savedFov = this.camera3d.fov;

    this._skyView = true;
    this._skyOrigin.copy(origin);
    this._skyUp.copy(up);
    this._skyNorth.copy(north);
    this._skyEast.copy(east);

    // Restore previous sky view state, or default to north at 45° up
    this._camAngleX = this._skyAngleX;
    this._targetCamAngleX = this._skyAngleX;
    this._camAngleY = this._skyAngleY;
    this._targetCamAngleY = this._skyAngleY;
    if (!this._skyHasState) {
      this._skyFov = 90;
      this._targetSkyFov = 90;
      this._skyHasState = true;
    }
    this.stopInertia();
  }

  exitSkyView(): void {
    // Save sky view state for next entry
    this._skyAngleX = this._camAngleX;
    this._skyAngleY = this._camAngleY;

    this._skyView = false;
    this.camera3d.up.set(0, 1, 0);
    this.camera3d.fov = this._savedFov;
    this.camera3d.near = 0.01;
    this.camera3d.updateProjectionMatrix();

    // Restore orbital camera state
    this._camAngleX = this._savedOrbAngleX;
    this._camAngleY = this._savedOrbAngleY;
    this._targetCamAngleX = this._savedOrbTargetAngleX;
    this._targetCamAngleY = this._savedOrbTargetAngleY;
    this._camDistance = this._savedOrbDistance;
    this._targetCamDistance = this._savedOrbTargetDistance;
    this._target3d.copy(this._savedOrbTarget3d);
    this._targetTarget3d.copy(this._savedOrbTargetTarget3d);
    this.stopInertia();
  }

  updateSkyOrigin(origin: THREE.Vector3, up: THREE.Vector3, north: THREE.Vector3, east: THREE.Vector3): void {
    this._skyOrigin.copy(origin);
    this._skyUp.copy(up);
    this._skyNorth.copy(north);
    this._skyEast.copy(east);
  }

  applySkyZoom(delta: number): void {
    this._targetSkyFov -= delta * this._targetSkyFov * 0.1;
    this._targetSkyFov = Math.max(5, Math.min(120, this._targetSkyFov));
  }

  pinchSkyZoom(scale: number): void {
    if (scale <= 0 || !Number.isFinite(scale)) return;
    this._targetSkyFov /= scale;
    this._targetSkyFov = Math.max(5, Math.min(120, this._targetSkyFov));
  }

  /** Only a release soon after movement is a swipe. Holding still brakes it. */
  private trackDrag(): void {
    this._coasting = false;
    this._throwWindow = 0.1;
  }

  startInertia(): void { this._coasting = this._throwWindow > 0; }

  /** Kill all inertia velocity (called on new touchstart). */
  stopInertia(): void {
    this._coasting = false;
    this._throwWindow = 0;
    this._orbitVelX = 0;
    this._orbitVelY = 0;
    this._panVelX = 0;
    this._panVelY = 0;
    this._pan2dVelX = 0;
    this._pan2dVelY = 0;
  }

  /** Positive pixels move the scene left and up. Set both axes together so a
   * breakpoint change never retains an offset for a panel that disappeared. */
  setViewOffset(x: number, y: number): void {
    // Keep the same relative framing through rotation. A ResizeObserver can
    // still report the old sheet, taller than the new viewport, for one frame.
    const nx = 2 * x / window.innerWidth;
    const ny = 2 * y / window.innerHeight;
    if (Math.abs(nx) < 1) this._targetViewOffsetX = nx;
    if (Math.abs(ny) < 1) this._targetViewOffsetY = ny;
  }

  /** Clamp 2D target Y to map bounds. */
  clamp2dBounds(): void {
    this._targetCam2dTarget.y = Math.max(-MAP_H / 2, Math.min(MAP_H / 2, this._targetCam2dTarget.y));
  }

  // The center can reach either seam. At most one copy of the world is
  // available on each side of it, including after a phone rotates.
  private minZoom2d(): number {
    return Math.max(0.1, window.innerWidth / Math.max(1, window.innerHeight) * MAP_H / (2 * MAP_W));
  }

  private updateInertia(dt: number): void {
    if (!this._coasting) {
      if (this._throwWindow > 0) {
        this._throwWindow -= dt;
        if (this._throwWindow <= 0) this.stopInertia();
      }
      return;
    }

    // Inertia: apply velocity and decay (frame-rate independent)
    const friction = Math.pow(0.94, dt * 60);  // normalize to 60fps reference
    const velThreshold = 0.01;
    const dtNorm = dt * 60;  // normalize displacement to 60fps reference

    if (Math.abs(this._orbitVelX) > velThreshold || Math.abs(this._orbitVelY) > velThreshold) {
      this._targetCamAngleX += (this._skyView ? this._orbitVelX : -this._orbitVelX) * 0.008 * dtNorm;
      this._targetCamAngleY += (this._skyView ? -this._orbitVelY : this._orbitVelY) * 0.008 * dtNorm;
      if (this._skyView) {
        this._targetCamAngleY = Math.max(-0.05, Math.min(Math.PI / 2, this._targetCamAngleY));
      } else {
        this._targetCamAngleY = Math.max(-1.5, Math.min(1.5, this._targetCamAngleY));
      }
      this._orbitVelX *= friction;
      this._orbitVelY *= friction;
    } else {
      this._orbitVelX = 0;
      this._orbitVelY = 0;
    }

    if (Math.abs(this._panVelX) > velThreshold || Math.abs(this._panVelY) > velThreshold) {
      this.pan3d(this._panVelX * dtNorm, this._panVelY * dtNorm);
      this._panVelX *= friction;
      this._panVelY *= friction;
    } else {
      this._panVelX = 0;
      this._panVelY = 0;
    }

    if (Math.abs(this._pan2dVelX) > velThreshold || Math.abs(this._pan2dVelY) > velThreshold) {
      this.pan2d(this._pan2dVelX * dtNorm, this._pan2dVelY * dtNorm);
      this._pan2dVelX *= friction;
      this._pan2dVelY *= friction;
    } else {
      this._pan2dVelX = 0;
      this._pan2dVelY = 0;
    }
    if (!this._orbitVelX && !this._orbitVelY && !this._panVelX && !this._panVelY && !this._pan2dVelX && !this._pan2dVelY) {
      this.stopInertia();
    }
  }

  // ====================== Per-frame update ======================

  /**
   * Lerp all camera state and update camera3d / camera2d transforms.
   * @param dt - frame delta time in seconds
   * @param earthRotRad - current Earth rotation in radians (gmstDeg + offset) * DEG2RAD
   * @param isOrreryOrPlanet - true when in orrery mode or viewing a planet (disables co-rotation)
   */
  updateFrame(dt: number, earthRotRad: number, isOrreryOrPlanet: boolean): void {
    const smooth = Math.min(1.0, 10.0 * dt);

    // Lerp view offset
    this._viewOffsetY += (this._targetViewOffsetY - this._viewOffsetY) * smooth;
    this._viewOffsetX += (this._targetViewOffsetX - this._viewOffsetX) * smooth * 0.5;

    // Lerp 2D state
    this._cam2dZoom += (this._targetCam2dZoom - this._cam2dZoom) * smooth;
    // Projected displacement is proportional to zoom. Interpolate in
    // screen space so the focal point stays put during the easing too.
    this._cam2dTarget.lerp(this._targetCam2dTarget, smooth * this._targetCam2dZoom / this._cam2dZoom);
    // Rebase both ends of the pan together, retaining its direction and
    // remaining displacement through any number of date-line crossings.
    if (Math.abs(this._cam2dTarget.x) > MAP_W / 2 && Math.abs(this._targetCam2dTarget.x) > MAP_W / 2) {
      const shift = Math.round(this._cam2dTarget.x / MAP_W) * MAP_W;
      this._cam2dTarget.x -= shift;
      this._targetCam2dTarget.x -= shift;
    }

    // Lerp 3D state
    this._camAngleX += (this._targetCamAngleX - this._camAngleX) * smooth;
    this._camAngleY += (this._targetCamAngleY - this._camAngleY) * smooth;
    this._camDistance += (this._targetCamDistance - this._camDistance) * smooth;
    this._target3d.lerp(this._targetTarget3d, smooth);
    this.updateInertia(dt);

    // ---- Sky-view: first-person ground camera ----
    if (this._skyView) {
      // Lerp sky FOV + tighter near plane for ground-level perspective
      this._skyFov += (this._targetSkyFov - this._skyFov) * smooth;
      this.camera3d.fov = this._skyFov;
      this.camera3d.near = 0.0005;
      this.camera3d.updateProjectionMatrix();

      // Position camera above surface (above terrain displacement + margin)
      this.camera3d.position.copy(this._skyOrigin).addScaledVector(this._skyUp, this._skyHeight);

      // Look direction from azimuth (_camAngleX) and elevation (_camAngleY)
      // Azimuth: 0 = north, positive = clockwise (east)
      const cosEl = Math.cos(this._camAngleY);
      const sinEl = Math.sin(this._camAngleY);
      const cosAz = Math.cos(this._camAngleX);
      const sinAz = Math.sin(this._camAngleX);

      // dir = north * cosEl * cosAz + east * cosEl * sinAz + up * sinEl
      this._tmpVec.set(0, 0, 0)
        .addScaledVector(this._skyNorth, cosEl * cosAz)
        .addScaledVector(this._skyEast, cosEl * sinAz)
        .addScaledVector(this._skyUp, sinEl);

      this._tmpVec.add(this.camera3d.position);
      this.camera3d.up.copy(this._skyUp);
      this.camera3d.lookAt(this._tmpVec);
    } else {
      // Update 3D camera position (co-rotate with Earth so it appears stationary)
      const camAX = this._camAngleX + (isOrreryOrPlanet ? 0 : earthRotRad);
      this.camera3d.position.set(
        this._target3d.x + this._camDistance * Math.cos(this._camAngleY) * Math.sin(camAX),
        this._target3d.y + this._camDistance * Math.sin(this._camAngleY),
        this._target3d.z + this._camDistance * Math.cos(this._camAngleY) * Math.cos(camAX),
      );
      this.camera3d.lookAt(this._target3d);

      // Apply 3D view offset: shift projection to center earth above sheet
      if (Math.abs(this._viewOffsetY) * window.innerHeight > 1 || Math.abs(this._viewOffsetX) * window.innerWidth > 1) {
        this.camera3d.updateProjectionMatrix();
        this.camera3d.projectionMatrix.elements[9] -= this._viewOffsetY;
        this.camera3d.projectionMatrix.elements[8] += this._viewOffsetX;
        this.camera3d.projectionMatrixInverse.copy(this.camera3d.projectionMatrix).invert();
        this.shifted = true;
      } else if (this.shifted) {
        // Clear the last projection even after a single slow frame.
        this.camera3d.updateProjectionMatrix();
        this.shifted = false;
      }
    }

    // Clamp 2D target Y to map bounds
    this.clamp2dBounds();

    this.updateCamera2dProjection();
  }

  /**
   * Update 2D camera projection only (used on window resize).
   * Re-computes left/right/top/bottom from current cam2dZoom and cam2dTarget.
   */
  updateCamera2dProjection(): void {
    const aspect = window.innerWidth / Math.max(1, window.innerHeight);
    const minZoom = this.minZoom2d();
    this._cam2dZoom = Math.max(minZoom, this._cam2dZoom);
    this._targetCam2dZoom = Math.max(minZoom, this._targetCam2dZoom);
    const halfH = MAP_H / 2 / this._cam2dZoom;
    const halfW = halfH * aspect;
    // Same screen position in both views, also on the first frame of a resize.
    let x = this._cam2dTarget.x + this._viewOffsetX * halfW;
    if (Math.abs(x) + halfW > 1.5 * MAP_W) x -= Math.round(x / MAP_W) * MAP_W;
    const y = this._cam2dTarget.y - this._viewOffsetY * halfH;
    this.camera2d.left = x - halfW;
    this.camera2d.right = x + halfW;
    this.camera2d.top = y + halfH;
    this.camera2d.bottom = y - halfH;
    this.camera2d.updateProjectionMatrix();
  }

  /** Returns the ratio |camDistance - targetCamDistance| / targetCamDistance. Useful for hi-res texture swap. */
  get zoomSettleRatio(): number {
    return Math.abs(this._camDistance - this._targetCamDistance) / this._targetCamDistance;
  }
}
