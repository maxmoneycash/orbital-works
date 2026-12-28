import type { ObserverLocation } from '../stores/observer.svelte';
import type { uiStore } from '../stores/ui.svelte';
import { PassPredictor } from './pass-predictor';
import { ForecastClock } from './pass-time';

/** A forecast belongs to one observer and one set of orbital elements. */
export class PassForecasts {
  readonly selected: PassPredictor;
  readonly nearby: PassPredictor;
  readonly selectedClock = new ForecastClock(3);
  readonly nearbyClock = new ForecastClock(1);
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pending = false;

  constructor(private ui: typeof uiStore, keepRunning?: () => boolean) {
    this.selected = new PassPredictor(keepRunning);
    this.nearby = new PassPredictor(keepRunning);
  }

  get moving() { return this.pending; }

  clearSelected() {
    this.selected.dispose();
    this.selectedClock.clear();
    this.ui.passes = [];
    this.ui.passesComputing = false;
    this.ui.passesFailed = false;
    this.ui.passesProgress = 0;
    if (this.ui.passesTab === 'selected') this.ui.clearPolarTrack();
  }

  clearNearby() {
    this.nearby.dispose();
    this.nearbyClock.clear();
    this.ui.nearbyPasses = [];
    this.ui.nearbyComputing = false;
    this.ui.nearbyProgress = 0;
    this.ui.nearbyFilteredCount = this.ui.nearbyTotalCount = 0;
    this.ui.nearbyPhase = 'idle';
    if (this.ui.passesTab === 'nearby') this.ui.clearPolarTrack();
  }

  /** A new site or viewing limit invalidates both scans at once. Delay only
   * the replacement job, including when a second input changes mid-drag. */
  watchInputs(previous: ObserverLocation, refresh: () => void) {
    const changed = () => {
      if (this.timer !== null) clearTimeout(this.timer);
      this.timer = null;
      if (!this.pending) {
        this.pending = true;
        this.clearSelected();
        this.clearNearby();
        this.ui.passesComputing = this.ui.selectedSatCount > 0;
        if (this.ui.nearbyForecastVisible) {
          this.ui.nearbyComputing = true;
          this.ui.nearbyPhase = 'computing';
        }
      }
      if (this.ui.passFilterInteracting) return;
      this.timer = setTimeout(() => {
        this.timer = null;
        this.pending = false;
        refresh();
      }, 500);
    };
    this.ui.onFiltersChanged = changed;
    this.ui.onFilterInteractionEnd = () => { if (this.pending) changed(); };
    return (next: ObserverLocation) => {
      if (next.lat === previous.lat && next.lon === previous.lon && next.alt === previous.alt) return;
      previous = next;
      this.ui.selectedPassIdx = -1;
      changed();
    };
  }
}
