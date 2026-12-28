import type { ObserverLocation } from '../stores/observer.svelte';
import type { uiStore } from '../stores/ui.svelte';
import { PassPredictor } from './pass-predictor';
import { ForecastClock } from './pass-time';

/** A forecast belongs to one observer and one set of orbital elements. */
export class PassForecasts {
  readonly selected = new PassPredictor();
  readonly nearby = new PassPredictor();
  readonly selectedClock = new ForecastClock(3);
  readonly nearbyClock = new ForecastClock(1);
  private locationTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private ui: typeof uiStore) {}

  get moving() { return this.locationTimer !== null; }

  clearSelected() {
    this.selected.dispose();
    this.selectedClock.clear();
    this.ui.passes = [];
    this.ui.passesComputing = false;
    this.ui.passesFailed = false;
    this.ui.passesProgress = 0;
    if (this.ui.passesTab === 'selected') this.clearLive();
  }

  clearNearby() {
    this.nearby.dispose();
    this.nearbyClock.clear();
    this.ui.nearbyPasses = [];
    this.ui.nearbyComputing = false;
    this.ui.nearbyProgress = 0;
    this.ui.nearbyPhase = 'idle';
    if (this.ui.passesTab === 'nearby') this.clearLive();
  }

  private clearLive() {
    this.ui.livePassAzEl = null;
    this.ui.livePassMag = null;
  }

  watchLocation(previous: ObserverLocation, refresh: () => void) {
    return (next: ObserverLocation) => {
      if (next.lat === previous.lat && next.lon === previous.lon && next.alt === previous.alt) return;
      previous = next;
      // Drop obsolete results immediately, including queued partials. Only
      // starting work for the new site waits for the observer drag to settle.
      if (this.locationTimer !== null) {
        clearTimeout(this.locationTimer);
      } else {
        this.clearSelected();
        this.clearNearby();
        this.ui.selectedPassIdx = -1;
        this.ui.passesComputing = this.ui.selectedSatCount > 0;
      }
      this.locationTimer = setTimeout(() => {
        this.locationTimer = null;
        refresh();
      }, 500);
    };
  }
}
