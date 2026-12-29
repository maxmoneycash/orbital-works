import type { Scenario, Sim } from '../game/sim';
import type { EncounterLayer, FrameInfo } from './encounter';

/** A mission's close-ups are optional. Keep tracking touches before the
 * renderer arrives so a held finger always has priority over the camera. */
export class CommandEncounters {
  private layer?: EncounterLayer;
  private rendererType: typeof EncounterLayer | 'idle' | 'loading' | 'failed' = 'idle';
  private lastTouch = -Infinity;
  private holding = false;
  private endedAt = -Infinity;

  constructor(private create: (Layer: typeof EncounterLayer) => EncounterLayer) {
    this.listen();
  }

  get active() { return !!this.layer?.active; }
  get near() { return !!this.layer?.near; }
  get holdsJump() { return this.active || !!this.layer?.director.pending; }

  frame(info: FrameInfo) { this.layer?.frame(info); }

  attach(Layer: typeof EncounterLayer) {
    return this.layer ??= this.create(Layer);
  }

  observe(sim: Sim | null, scenario: Scenario | null, allowed: boolean) {
    // Roman has its own camera and hardware. Don't warm LOOKOUT and its
    // inspector while the player is flying the observatory.
    if (scenario?.kind === 'flagship') scenario = null;
    let layer = this.layer;
    if (!layer) {
      if (!scenario) {
        if (this.rendererType === 'failed') this.rendererType = 'idle';
        return;
      }
      if (this.rendererType === 'idle') {
        this.rendererType = 'loading';
        // Save only the constructor. A later frame decides whether this
        // mission still needs the scene, using the current simulation.
        void import('./encounter').then(
          ({ EncounterLayer }) => { this.rendererType = EncounterLayer; },
          error => { this.rendererType = 'failed'; console.warn('Mission close-ups unavailable', error); },
        );
      }
      if (typeof this.rendererType !== 'function') return;
      layer = this.attach(this.rendererType);
    }
    const quiet = this.holding ? 0 : (performance.now() - this.lastTouch) / 1000;
    layer.observe(scenario ? sim : null, scenario, allowed, quiet);
  }

  /** A touch has just ended a shot: it was for that, not for whatever is under it. */
  get swallowing() { return performance.now() - this.endedAt < 450; }

  /* --------------------------------------------------------------- hands -- */

  /** Any press, scroll or key gives the camera back at once. Nothing is prevented: the press still does what it does. */
  private listen() {
    if (typeof window === 'undefined' || !window.addEventListener) return;
    const touch = () => {
      this.lastTouch = performance.now();
      if (this.layer?.director.interrupt()) this.endedAt = performance.now();
    };
    const o = { capture: true, passive: true };
    window.addEventListener('pointerdown', () => { this.holding = true; touch(); }, o);
    const off = () => { this.holding = false; this.lastTouch = performance.now(); };
    window.addEventListener('pointerup', off, o);
    window.addEventListener('pointercancel', off, o);
    window.addEventListener('blur', off);
    window.addEventListener('wheel', touch, o);
    // A click with no press before it, from a screen reader or a switch.
    window.addEventListener('click', touch, o);
    window.addEventListener('keydown', (e) => { if (!['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) touch(); }, { capture: true });
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.layer?.stop(); });
  }
}
