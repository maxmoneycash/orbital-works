import { data } from '../data';
import type { MoonAsset } from '../data/types';
import { sortAssets } from '../logic';
import type { Store } from '../state';
import { $, icon } from './dom';

/** Seconds a stop is shown once the camera has arrived. */
const DWELL = 7;
/** Seconds the tour waits after the visitor last touched the view or read in the panel. */
const HOLD = 4;

export function tourMarkup(): string {
  return `
    <div class="tour-bar panel float" data-tour hidden role="group" aria-label="Guided tour">
      <div class="tour-text"><span data-tour-name></span><small data-tour-step></small></div>
      <button class="icon-btn plain" type="button" data-act="tour-prev" aria-label="Previous stop">${icon.prev}</button>
      <button class="icon-btn plain" type="button" data-act="tour-pause" aria-label="Pause the tour">${icon.pause}</button>
      <button class="icon-btn plain" type="button" data-act="tour-next" aria-label="Next stop">${icon.next}</button>
      <button class="icon-btn plain" type="button" data-act="tour-stop" aria-label="End the tour" title="End the tour (Esc)">${icon.close}</button>
      <i class="tour-progress" data-tour-progress></i>
    </div>`;
}

export interface TourEvents {
  onStop(asset: MoonAsset, index: number, total: number): void;
  /** The last stop has had its time. Ending the tour is up to the listener. */
  onComplete(): void;
}

/**
 * Visits every asset in arrival order. The clock only runs while the camera is at rest and nobody
 * is steering or reading, so the tour never pulls the view away from the visitor.
 */
export class Tour {
  private order = sortAssets(data.assets, 'arrival');
  private bar: HTMLElement;
  private progress: HTMLElement;
  private elapsed = 0;
  private hold = 0;
  private paused = false;
  /** The asset the tour is showing, or has shown last. */
  current: MoonAsset | null = null;

  constructor(
    root: HTMLElement,
    private store: Store,
    private events: TourEvents,
  ) {
    this.bar = $('[data-tour]', root);
    this.progress = $('[data-tour-progress]', root);
  }

  get running(): boolean {
    return this.store.state.tourStep >= 0;
  }

  get isPaused(): boolean {
    return this.paused;
  }

  go(step: number) {
    if (step >= this.order.length) {
      this.setPaused(false);
      this.events.onComplete();
      return;
    }
    if (!this.running) this.setPaused(false);
    const index = Math.max(0, step);
    const asset = this.order[index];
    this.current = asset;
    this.elapsed = 0;
    this.hold = 0;
    const year = Math.max(data.timelineRange.start, asset.arrivalYear);
    this.store.set({ tourStep: index, year, buildMode: 'year', playing: false });
    this.events.onStop(asset, index, this.order.length);
  }

  step(dir: number) {
    this.go(this.store.state.tourStep + dir);
  }

  stop() {
    this.setPaused(false);
    this.store.set({ tourStep: -1 });
  }

  togglePause() {
    this.setPaused(!this.paused);
  }

  /** The visitor took over for a moment: wait before moving on. */
  holdOff() {
    this.hold = HOLD;
  }

  frame(dt: number, cameraBusy: boolean) {
    if (!this.running || this.paused || cameraBusy) return;
    if (this.hold > 0) {
      this.hold -= dt;
      return;
    }
    this.elapsed += dt;
    this.progress.style.transform = `scaleX(${Math.min(1, this.elapsed / DWELL).toFixed(3)})`;
    if (this.elapsed >= DWELL) this.step(1);
  }

  paint() {
    this.bar.hidden = !this.running;
    if (!this.running || !this.current) return;
    this.progress.style.transform = 'scaleX(0)';
    $('[data-tour-name]', this.bar).textContent = this.current.shortName;
    $('[data-tour-step]', this.bar).textContent = `Stop ${this.store.state.tourStep + 1} of ${this.order.length}`;
  }

  private setPaused(paused: boolean) {
    this.paused = paused;
    this.bar.classList.toggle('paused', paused);
    const button = $('[data-act="tour-pause"]', this.bar);
    button.innerHTML = paused ? icon.play : icon.pause;
    button.setAttribute('aria-label', paused ? 'Resume the tour' : 'Pause the tour');
  }
}
