import * as THREE from 'three';
import { ViewMode, TargetLock } from '../types';
import type { CameraController } from './camera-controller';
import { timeStore } from '../stores/time.svelte';
import { uiStore } from '../stores/ui.svelte';
import { gameStore } from '../stores/game.svelte';
import { worldStore } from '../stores/world.svelte';

export interface InputCallbacks {
  getViewMode(): ViewMode;
  getOrreryMode(): boolean;
  getActiveLock(): TargetLock;
  getMinZoom(): number;
  clearTargetLock(): void;
  onSelect(e: Touch | MouseEvent): void;
  onDoubleClick3D(): void;
  onDoubleClick2D(): void;
  onDoubleClickSky(): void;
  onOrreryClick(): void;
  onToggleViewMode(): void;
  onToggleSkyView(): void;
  onSkyClick(ndcX: number, ndcY: number): void;
  onSkyDrag(ndcX: number, ndcY: number): void;
  /** The 3D view has been zoomed by hand: in above 0, out below. */
  onZoom(delta: number): void;
  tryStartObserverDrag(start?: THREE.Vector2): boolean;
  onObserverDrag(): void;
  tryStartOrbitScrub(): boolean;
  onOrbitScrub(): void;
}

/**
 * Owns all mouse/touch/keyboard input state and event handlers.
 * Extracted from App so the main class only handles domain logic via callbacks.
 */
export class InputHandler {
  // Mouse/touch state
  private _mousePos = new THREE.Vector2();
  private _mouseNDC = new THREE.Vector2();
  private _lastLeftClickTime = -Infinity;
  private _lastClickPos = new THREE.Vector2();
  private _lastClickView?: ViewMode;
  private _isRightDragging = false;
  private _isMiddleDragging = false;
  private _mouseDelta = new THREE.Vector2();
  private _touchCount = 0;
  private _lastTouchPos = new THREE.Vector2();
  private _lastPinchDist = 0;
  private _lastTwoTouchCenter = new THREE.Vector2();
  private _touchStartTime = 0;
  private _lastTapTime = -Infinity;
  private _lastTapView?: ViewMode;
  private _lastTapPos = new THREE.Vector2();
  private _touchGesture: 'tap' | 'drag' | 'pinch' | 'pan' | 'resume' | null = null;

  // Observer marker drag
  private _isDraggingObserver = false;
  private _leftDownPos = new THREE.Vector2();
  private _leftDown = false;

  // Touch pick-up mode: tap to pick up observer, tap to drop
  private _observerPickedUp = false;

  // Orbit scrub drag
  private _isDraggingOrbit = false;

  // Left-drag orbit (fallback when observer/orbit scrub don't activate)
  private _isLeftDragging = false;

  // Hover dirty flag: set when mouseNDC changes, consumed by app to skip redundant raycasts
  private _hoverDirty = false;


  // UI overlay tracking
  private _pointerOverUI = false;
  private _canvas!: HTMLCanvasElement;

  // Pointer event touch tracking (for browser DevTools touch emulation)
  private _hasRealTouch = false;
  private _pointerTouches = new Map<number, { x: number; y: number }>();

  constructor(
    canvas: HTMLCanvasElement,
    private camera: CameraController,
    private cb: InputCallbacks,
  ) {
    this.setupEvents(canvas);
  }

  // ====================== Public getters ======================

  get mousePos(): THREE.Vector2 { return this._mousePos; }
  get mouseNDC(): THREE.Vector2 { return this._mouseNDC; }
  get isTouchActive(): boolean { return this._touchCount > 0 || ('ontouchstart' in window); }
  get touchCount(): number { return this._touchCount; }
  get isDraggingObserver(): boolean { return this._isDraggingObserver || this._observerPickedUp; }
  get isDraggingOrbit(): boolean { return this._isDraggingOrbit; }
  get isOverUI(): boolean { return this._pointerOverUI; }

  /** Returns true if mouseNDC changed since last call, then resets. */
  consumeHoverDirty(): boolean {
    const d = this._hoverDirty;
    this._hoverDirty = false;
    return d;
  }

  /** Mark hover as needing recomputation (called when camera moves). */
  markHoverDirty(): void { this._hoverDirty = true; }

  // A pointer sequence, including a picked-up observer pin, belongs to
  // the projection where it began.
  interrupt = () => {
    this._leftDown = this._isLeftDragging = this._isRightDragging = this._isMiddleDragging = false;
    this._handleTouchCancel();
    this._hoverDirty = false;
  };

  private pointAt(x: number, y: number) {
    this._mousePos.set(x, y);
    this._mouseNDC.set(2 * x / window.innerWidth - 1, 1 - 2 * y / window.innerHeight);
    this._hoverDirty = true;
  }

  // ====================== Event setup ======================

  private setupEvents(canvas: HTMLCanvasElement): void {
    this._canvas = canvas;

    // A suspended page may never receive the matching up or cancel event.
    const interrupt = this.interrupt;
    window.addEventListener('blur', interrupt);
    window.addEventListener('pagehide', interrupt);
    window.addEventListener('resize', interrupt);
    document.addEventListener('visibilitychange', () => { if (document.hidden) interrupt(); });

    // Mouse tracking
    window.addEventListener('mousemove', (e) => {
      const dx = e.movementX, dy = e.movementY;
      this._mouseDelta.set(dx, dy);
      this.pointAt(e.clientX, e.clientY);
      this._pointerOverUI = e.target !== this._canvas;

      // Observer marker drag / orbit scrub / left-drag orbit (skip in sky view)
      if (this._leftDown && !this._pointerOverUI && !this._isDraggingObserver && !this._isDraggingOrbit && !this._isLeftDragging) {
        const dist = this._leftDownPos.distanceTo(this._mousePos);
        if (dist > 8) {
          if (this.cb.getViewMode() === ViewMode.VIEW_SKY) {
            // Sky view: always orbit
            this._isLeftDragging = true;
          } else {
            // Moved enough to start drag — check observer first, then orbit scrub, then orbit
            this._isDraggingObserver = this.cb.tryStartObserverDrag(this._leftDownPos);
            if (!this._isDraggingObserver) {
              this._isDraggingOrbit = this.cb.tryStartOrbitScrub();
            }
            if (!this._isDraggingObserver && !this._isDraggingOrbit) {
              this._isLeftDragging = true;
            }
          }
          this._leftDown = false; // don't re-check
        }
      }
      if (this._isDraggingObserver) {
        this.cb.onObserverDrag();
        return; // don't orbit/pan while dragging observer
      }
      if (this._isDraggingOrbit) {
        this.cb.onOrbitScrub();
        return; // don't orbit/pan while scrubbing
      }

      if (this._isRightDragging || this._isMiddleDragging || this._isLeftDragging) {
        const vm = this.cb.getViewMode();
        if (vm === ViewMode.VIEW_SKY) {
          if (this._isLeftDragging) {
            // Sky view: left-drag aims beam to current pointer position
            this.cb.onSkyDrag(this._mouseNDC.x, this._mouseNDC.y);
          } else {
            // Sky view: right/middle-drag orbits (look around)
            this.camera.orbit(dx, dy);
          }
        } else if (vm === ViewMode.VIEW_2D) {
          // Pan 2D
          this.camera.pan2d(dx, dy);
          this.cb.clearTargetLock();
        } else {
          // Orbit 3D
          if (e.shiftKey || e.altKey) {
            this.camera.pan3d(dx, dy);
            this.cb.clearTargetLock();
          } else {
            this.camera.orbit(dx, dy);
          }
        }
      }
    });

    window.addEventListener('mousedown', (e) => {
      this._pointerOverUI = e.target !== this._canvas;
      // A slider or sheet drag that crosses onto the map still belongs
      // to the control where it began.
      if (this._pointerOverUI) return;
      if (e.button === 0) {
        this._leftDown = true;
        this._leftDownPos.set(e.clientX, e.clientY);
      }
      if (e.button === 2) this._isRightDragging = true;
      if (e.button === 1) this._isMiddleDragging = true;
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) {
        this._leftDown = false;
        this._isLeftDragging = false;
        if (this._isDraggingObserver) {
          this._isDraggingObserver = false;
        }
        if (this._isDraggingOrbit) {
          this._isDraggingOrbit = false;
        }
      }
      if (e.button === 2) this._isRightDragging = false;
      if (e.button === 1) this._isMiddleDragging = false;
    });

    // Prevent context menu
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    // Native double-click for sky view beam lock (more reliable than manual timing)
    canvas.addEventListener('dblclick', (e) => {
      if (this.cb.getViewMode() === ViewMode.VIEW_SKY) {
        this.cb.onDoubleClickSky();
      }
    });

    // Scroll zoom
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const delta = -Math.sign(e.deltaY);
      const vm = this.cb.getViewMode();
      if (vm === ViewMode.VIEW_SKY) {
        this.camera.applySkyZoom(delta);
      } else if (vm === ViewMode.VIEW_2D) {
        const lock = this.cb.getActiveLock();
        if (lock === TargetLock.NONE || lock === TargetLock.EARTH) {
          this.camera.applyZoom2d(delta, e.clientX, e.clientY);
          if (lock === TargetLock.EARTH) this.cb.clearTargetLock();
        } else this.camera.applyZoom2d(delta);
      } else {
        this.camera.applyZoom3d(delta, this.cb.getMinZoom());
        this.cb.onZoom(delta);
      }
    }, { passive: false });

    // Click selection
    canvas.addEventListener('click', (e) => {
      // A browser may synthesize a click for a tap we already handled.
      if ('pointerType' in e && e.pointerType === 'touch') return;
      // Suppress click if we just finished dragging the observer or orbit scrub
      if (this._isDraggingObserver || this._isDraggingOrbit) return;

      this.pointAt(e.clientX, e.clientY);
      const wasDrag = this._leftDownPos.distanceTo(this._mousePos) > 8;

      // Sky view: single click selects sat + aims beam (double-click handled by dblclick event)
      if (this.cb.getViewMode() === ViewMode.VIEW_SKY) {
        if (!wasDrag) {
          this.cb.onSelect(e);
          this.cb.onSkyClick(this._mouseNDC.x, this._mouseNDC.y);
        }
        return;
      }

      // Check if left button was released after a drag (distance > threshold)
      if (wasDrag) return;

      // Orrery mode: pick planet
      if (this.cb.getOrreryMode()) {
        this.cb.onOrreryClick();
        return;
      }

      // Delegate satellite selection to App
      this.cb.onSelect(e);

      // Double click detection for target lock
      const now = performance.now() / 1000;
      const view = this.cb.getViewMode();
      if (view === this._lastClickView && now - this._lastLeftClickTime < 0.3 && this._lastClickPos.distanceTo(this._mousePos) <= 8) {
        this._lastLeftClickTime = -Infinity;
        if (view === ViewMode.VIEW_3D) {
          this.cb.onDoubleClick3D();
        } else {
          this.cb.onDoubleClick2D();
        }
      } else {
        this._lastLeftClickTime = now;
        this._lastClickView = view;
        this._lastClickPos.copy(this._mousePos);
      }
    });

    // Keyboard
    window.addEventListener('keydown', (e) => {
      // A hidden tracker must never open a dialog over a flight or story.
      if (worldStore.stop !== 'earth' || worldStore.riding || uiStore.covered || uiStore.romanStoryActive) return;
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.altKey || uiStore.commandPaletteOpen) return;
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest('dialog[open]')) return;
      // The field's own Escape handler (e.g. dismissing suggestions) runs
      // first. One press should pop at most one level of the phone stack.
      if (e.key === 'Escape' && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.repeat &&
          uiStore.isMobile && uiStore.activeMobileSheet) {
        e.preventDefault();
        uiStore.closeMobileSheet();
        return;
      }
      if (target?.closest('input, textarea, select, [role="textbox"]') ||
          (target instanceof HTMLElement && target.isContentEditable)) return;

      // Leave editing commands, browser shortcuts and screen reader chords
      // alone. Only the two advertised chords have a tracker action.
      if (e.ctrlKey || e.metaKey) {
        const key = e.key.toLowerCase();
        if (e.shiftKey || (e.ctrlKey && e.metaKey) || (key !== 'k' && key !== 'f')) return;
        e.preventDefault();
        if (e.repeat) return;
        uiStore.commandPaletteSatMode = key === 'f';
        uiStore.commandPaletteOpen = true;
        return;
      }
      if (e.repeat && e.key !== '.' && e.key !== ',') return;

      switch (e.key) {
        case ' ':
          // Space activates a focused button on keyup. Let the browser do
          // that without also pausing the satellite clock underneath it.
          if (target?.closest('button, a, summary, [role="button"]')) return;
          e.preventDefault();
          timeStore.togglePause();
          break;
        case '.':
          timeStore.stepForward();
          break;
        case ',':
          timeStore.stepBackward();
          break;
        case '/':
          timeStore.resetSpeed();
          break;
        case 'Home':
          this.cb.clearTargetLock();
          this.camera.resetView(worldStore.still);
          break;
        case 'm':
        case 'M':
          this.cb.onToggleViewMode();
          break;
        case 'c':
        case 'C':
          if (this.cb.getViewMode() !== ViewMode.VIEW_2D) uiStore.setToggle('showClouds', !uiStore.showClouds);
          break;
        case 'n':
        case 'N':
          uiStore.setToggle('showNightLights', !uiStore.showNightLights);
          break;
        case 'l':
        case 'L':
          if (this.cb.getViewMode() !== ViewMode.VIEW_2D) uiStore.setToggle('showOrbits', !uiStore.showOrbits);
          break;
        case '?':
          uiStore.infoModalOpen = true;
          break;
        case '`':
          uiStore.chromeVisible = !uiStore.chromeVisible;
          break;
        case 'p':
        case 'P':
          uiStore.toggleTrackerWindow('passesWindowOpen');
          break;
        case 'g':
        case 'G':
          // Command: the career and the missions.
          if (uiStore.isMobile ? uiStore.activeMobileSheet !== 'command' : !gameStore.windowOpen) {
            uiStore.requestWindowFocus('command');
          }
          if (uiStore.isMobile) uiStore.switchMobileSheet('command');
          else gameStore.windowOpen = !gameStore.windowOpen;
          break;
        case 'd':
        case 'D':
          uiStore.toggleTrackerWindow('dataSourcesOpen');
          break;
        case 'o':
        case 'O':
          uiStore.toggleTrackerWindow('observerWindowOpen');
          break;
        case 'r':
        case 'R':
          uiStore.toggleTrackerWindow('rotatorOpen');
          break;
        case 'f':
        case 'F':
          uiStore.toggleTrackerWindow('feedbackWindowOpen');
          break;
        case 's':
        case 'S':
          this.cb.onToggleSkyView();
          break;
      }
    });


    // Prevent middle-click auto-scroll
    canvas.addEventListener('mousedown', (e) => {
      if (e.button === 1) e.preventDefault();
    });

    // A finger resting on a sheet isn't part of a gesture on the globe.
    canvas.addEventListener('touchstart', (e) => {
      e.preventDefault();
      // The first pointerdown can precede the first native touchstart.
      this._pointerTouches.clear();
      this._hasRealTouch = true;
      if (e.target !== this._canvas) return;
      this._handleTouchStart(Array.from(e.targetTouches, t => ({ x: t.clientX, y: t.clientY })));
    }, { passive: false });

    canvas.addEventListener('touchmove', (e) => {
      e.preventDefault();
      this._handleTouchMove(Array.from(e.targetTouches, t => ({ x: t.clientX, y: t.clientY })));
    }, { passive: false });

    canvas.addEventListener('touchend', (e) => {
      e.preventDefault();
      this._handleTouchEnd(
        Array.from(e.targetTouches, t => ({ x: t.clientX, y: t.clientY })),
        e.changedTouches[0],
      );
    }, { passive: false });

    canvas.addEventListener('touchcancel', () => this._handleTouchCancel());

    // Pointer events (for browser DevTools touch emulation — Firefox/Chrome RDM)
    canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch' || this._hasRealTouch) return;
      e.preventDefault();
      try { canvas.setPointerCapture(e.pointerId); } catch { return; }
      this._pointerTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this._handleTouchStart(Array.from(this._pointerTouches.values()));
    });

    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'touch' || this._hasRealTouch) return;
      if (!this._pointerTouches.has(e.pointerId)) return;
      e.preventDefault();
      this._pointerTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this._handleTouchMove(Array.from(this._pointerTouches.values()));
    });

    const onPointerUp = (e: PointerEvent) => {
      if (e.pointerType !== 'touch' || this._hasRealTouch) return;
      if (!this._pointerTouches.has(e.pointerId)) return;
      this._pointerTouches.delete(e.pointerId);
      this._handleTouchEnd(Array.from(this._pointerTouches.values()), e);
    };
    canvas.addEventListener('pointerup', onPointerUp);
    const cancelPointer = (e: PointerEvent) => {
      if (this._pointerTouches.has(e.pointerId)) this._handleTouchCancel();
    };
    canvas.addEventListener('pointercancel', cancelPointer);
    canvas.addEventListener('lostpointercapture', cancelPointer);
  }

  // ====================== Touch gesture handlers ======================

  private _handleTouchStart(touches: { x: number; y: number }[]): void {
    this.camera.stopInertia();
    this._pointerOverUI = false;
    if (touches.length !== 1) return this._rebaseTouches(touches);

    this._touchCount = 1;
    this._touchGesture = 'tap';
    this._lastTouchPos.set(touches[0].x, touches[0].y);
    this._touchStartTime = performance.now();
    this.pointAt(touches[0].x, touches[0].y);
  }

  // Changing fingers hands control back to the camera. A pinch can continue
  // as an orbit, but cannot become a tap, move the observer or scrub time.
  private _rebaseTouches(touches: { x: number; y: number }[]): void {
    this._touchCount = touches.length;
    this._lastTapTime = -Infinity;
    this._isDraggingObserver = this._observerPickedUp = this._isDraggingOrbit = false;
    this._touchGesture = null;
    if (touches.length === 1) {
      this._touchGesture = 'resume';
      this._lastTouchPos.set(touches[0].x, touches[0].y);
    } else if (touches.length === 2) {
      const dx = touches[1].x - touches[0].x;
      const dy = touches[1].y - touches[0].y;
      this._lastPinchDist = Math.sqrt(dx * dx + dy * dy);
      this._lastTwoTouchCenter.set(
        (touches[0].x + touches[1].x) / 2,
        (touches[0].y + touches[1].y) / 2,
      );
    }
  }

  private _handleTouchMove(touches: { x: number; y: number }[]): void {
    if (!this._touchCount) return;
    const count = touches.length;
    if (count !== this._touchCount) return this._rebaseTouches(touches);
    if (count > 2) return;

    if (count === 1) {
      // Single finger: orbit (3D) or pan (2D)
      const tx = touches[0].x, ty = touches[0].y;
      const dx = tx - this._lastTouchPos.x;
      const dy = ty - this._lastTouchPos.y;
      this.pointAt(tx, ty);

      if (this._touchGesture === 'tap' || this._touchGesture === 'resume') {
        // Keep the original position until a real drag begins. A small
        // wobble on a tap shouldn't move the camera or break a lock.
        if (Math.hypot(dx, dy) <= 8) return;
        if (this._touchGesture === 'resume') {
          // Two fingers lifting in succession can coast, but a new orbit
          // must not inherit momentum from a two-finger pan.
          this.camera.stopInertia();
        } else if (!this._observerPickedUp && this.cb.getViewMode() !== ViewMode.VIEW_SKY) {
          this._isDraggingObserver = this.cb.tryStartObserverDrag(this._lastTouchPos);
          if (!this._isDraggingObserver) {
            this._isDraggingOrbit = this.cb.tryStartOrbitScrub();
          }
        }
        this._touchGesture = 'drag';
      }
      this._lastTouchPos.set(tx, ty);

      if (this._isDraggingObserver || this._observerPickedUp) { this.cb.onObserverDrag(); return; }
      if (this._isDraggingOrbit) { this.cb.onOrbitScrub(); return; }

      if (this.cb.getViewMode() === ViewMode.VIEW_2D) {
        this.camera.pan2dWithVelocity(dx, dy);
        this.cb.clearTargetLock();
      } else {
        this.camera.orbitWithVelocity(dx, dy);
      }
    } else if (count === 2) {
      // Two fingers: pinch zoom or pan.
      const tdx = touches[1].x - touches[0].x;
      const tdy = touches[1].y - touches[0].y;
      const pinchDist = Math.sqrt(tdx * tdx + tdy * tdy);
      const centerX = (touches[0].x + touches[1].x) / 2;
      const centerY = (touches[0].y + touches[1].y) / 2;

      // Keep the initial baseline until intent is clear. Panning by even
      // one pixel during a pinch would release the tracked satellite.
      if (!pinchDist || !this._lastPinchDist) return this._rebaseTouches(touches);
      if (this._touchGesture === null) {
        const pinchDelta = Math.abs(pinchDist - this._lastPinchDist);
        const panDelta = Math.sqrt(
          (centerX - this._lastTwoTouchCenter.x) ** 2 +
          (centerY - this._lastTwoTouchCenter.y) ** 2,
        );
        if (pinchDelta <= 5 && panDelta <= 5) return;
        this._touchGesture = pinchDelta > panDelta ? 'pinch' : 'pan';
      }

      const vm = this.cb.getViewMode();
      if (this._touchGesture === 'pinch') {
        const scale = pinchDist / this._lastPinchDist;
        if (vm === ViewMode.VIEW_SKY) {
          this.camera.pinchSkyZoom(scale);
        } else if (vm === ViewMode.VIEW_2D) {
          const lock = this.cb.getActiveLock();
          if (lock === TargetLock.NONE || lock === TargetLock.EARTH) {
            // Earth otherwise resets the map to (0,0) on every frame.
            if (lock === TargetLock.EARTH) this.cb.clearTargetLock();
            this.camera.pinchZoom2d(scale, centerX, centerY);
          } else {
            this.camera.pinchZoom2d(scale);
          }
        } else {
          this.camera.pinchZoom3d(scale, this.cb.getMinZoom());
          this.cb.onZoom(Math.log(scale) * 9);
        }
      } else if (vm !== ViewMode.VIEW_SKY) {
        const panDx = centerX - this._lastTwoTouchCenter.x;
        const panDy = centerY - this._lastTwoTouchCenter.y;
        if (vm === ViewMode.VIEW_3D) this.camera.pan3dWithVelocity(panDx, panDy);
        else this.camera.pan2dWithVelocity(panDx, panDy);
        this.cb.clearTargetLock();
      }

      this._lastPinchDist = pinchDist;
      this._lastTwoTouchCenter.set(centerX, centerY);
    }
  }

  private _handleTouchEnd(remaining: { x: number; y: number }[], end: Touch | PointerEvent): void {
    if (!this._touchCount) return;
    if (remaining.length) return this._rebaseTouches(remaining);

    const now = performance.now();
    if (this._touchGesture === 'tap' && end && now - this._touchStartTime < 400 &&
        Math.hypot(end.clientX - this._lastTouchPos.x, end.clientY - this._lastTouchPos.y) < 12) {
      this._handleTap(now, end);
    } else {
      this._lastTapTime = -Infinity;
      if (!this._isDraggingObserver && !this._isDraggingOrbit) this.camera.startInertia();
    }

    this._isDraggingObserver = this._isDraggingOrbit = false;
    this._touchCount = 0;
    this._touchGesture = null;
    this._lastPinchDist = 0;
  }

  private _handleTap(now: number, end: Touch | PointerEvent): void {
    const view = this.cb.getViewMode();
    // A second tap must be near the first. Two distinct satellite picks
    // shouldn't unexpectedly change what the camera follows.
    this.pointAt(end.clientX, end.clientY);
    const double = view === this._lastTapView && now - this._lastTapTime < 300 && this._lastTapPos.distanceTo(this._mousePos) <= 32;
    this._lastTapTime = -Infinity;
    if (view !== ViewMode.VIEW_SKY) {
      if (this._observerPickedUp) {
        this._observerPickedUp = false;
        return this.cb.onObserverDrag();
      }
      if (this.cb.getOrreryMode()) return this.cb.onOrreryClick();
      if (this.cb.tryStartObserverDrag()) {
        this._observerPickedUp = true;
        return;
      }
    }

    this.cb.onSelect(end);
    if (double) {
      if (view === ViewMode.VIEW_3D) this.cb.onDoubleClick3D();
      else if (view === ViewMode.VIEW_2D) this.cb.onDoubleClick2D();
      else this.cb.onDoubleClickSky();
    } else {
      this._lastTapTime = now;
      this._lastTapView = view;
      this._lastTapPos.copy(this._mousePos);
      if (view === ViewMode.VIEW_SKY) this.cb.onSkyClick(this._mouseNDC.x, this._mouseNDC.y);
    }
  }

  private _handleTouchCancel(): void {
    for (const id of this._pointerTouches.keys()) {
      this._pointerTouches.delete(id);
      if (this._canvas.hasPointerCapture(id)) this._canvas.releasePointerCapture(id);
    }
    this.camera.stopInertia();
    this._lastLeftClickTime = -Infinity;
    this._lastTapTime = -Infinity;
    this._touchCount = 0;
    this._lastPinchDist = 0;
    this._isDraggingObserver = false;
    this._isDraggingOrbit = false;
    this._observerPickedUp = false;
    this._touchGesture = null;
  }
}
