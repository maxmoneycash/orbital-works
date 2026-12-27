import { getCurrentRealTimeEpoch, normalizeEpoch, epochToUnix, epochToGmst, epochToDatetimeStr } from '../astro/epoch';

export class TimeSystem {
  currentEpoch: number;
  timeMultiplier = 1.0;
  paused = false;
  private liveEpoch = 0;
  private liveWall: number | null = null;

  constructor() {
    this.currentEpoch = getCurrentRealTimeEpoch();
  }

  update(dtSeconds: number, liveEarth = false) {
    const wall = liveEarth && !this.paused && this.timeMultiplier === 1 ? Date.now() / 1000 : null;
    if (wall !== null && this.liveWall !== null && this.liveEpoch === this.currentEpoch) {
      // Some platforms suspend performance.now() during system sleep. Use the
      // missing wall time only if the previous frame was actually live. An
      // explicit time edit invalidates the sample, even before the HUD updates.
      const elapsed = wall - this.liveWall;
      if (elapsed > dtSeconds + 1 && Math.abs(epochToUnix(this.liveEpoch) - this.liveWall) < 5) {
        dtSeconds = elapsed;
      }
    }
    if (!this.paused) {
      this.currentEpoch = normalizeEpoch(this.currentEpoch, dtSeconds * this.timeMultiplier / 86400);
    }
    this.liveWall = wall;
    this.liveEpoch = this.currentEpoch;
  }

  resetToNow() {
    this.currentEpoch = getCurrentRealTimeEpoch();
  }

  getGmstDeg(): number {
    return epochToGmst(this.currentEpoch);
  }

  getDatetimeStr(): string {
    return epochToDatetimeStr(this.currentEpoch);
  }
}
