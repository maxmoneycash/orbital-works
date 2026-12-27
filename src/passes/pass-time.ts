import { epochToUnix } from '../astro/epoch';
import type { SatellitePass } from './pass-types';

/**
 * A scan advances continuously from its starting TLE year. Its January 1 can
 * be 26366 while the live clock has rolled over to 27001. Keep plotted points
 * on the same axis as the forecast, including a pass spanning midnight.
 */
export function passEpoch(epoch: number, reference: number): number {
  if (Math.abs(epoch - reference) < 366) return epoch;
  return reference + (epochToUnix(epoch) - epochToUnix(reference)) / 86400;
}

/** The worker sorts by rise time. Prefer an active pass over the next one. */
export function nextPassIndex(list: SatellitePass[], epoch: number, noradId?: number, hidden?: ReadonlySet<number>) {
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    if (noradId != null && noradId !== p.satNoradId) continue;
    if (hidden?.has(p.satNoradId)) continue;
    if (passEpoch(epoch, p.aosEpoch) <= p.losEpoch) return i;
  }
  return -1;
}

/** Doppler opens on a visible pass. Retain its index in the original worker list. */
export function defaultDopplerPassIndex(list: SatellitePass[], epoch: number, hidden: ReadonlySet<number>) {
  const next = nextPassIndex(list, epoch, undefined, hidden);
  return next >= 0 ? next : list.findIndex(pass => !hidden.has(pass.satNoradId));
}

/** Keep a rolling forecast without submitting a new job on every scrub frame. */
export class ForecastClock {
  private start: number | null = null;
  private requestedAt = 0;

  constructor(readonly days: number) {}

  begin(epoch: number, now = performance.now()) {
    this.start = epoch;
    this.requestedAt = now;
    return epoch;
  }

  clear() { this.start = null; }

  due(epoch: number, speed: number, computing: boolean, now = performance.now()) {
    if (this.start == null) return false;
    const age = epoch - this.start;
    // Refresh halfway through the window, when the TLE year rolls over,
    // or after backing out of the forecast by more than a minute.
    if (age >= -1 / 1440 && age < this.days / 2) return false;
    // At very high speeds entire days can pass between worker replies.
    // Leave a running scan alone and immediately catch up when speed settles.
    if ((speed < 0 || speed > 1024) && (computing || now - this.requestedAt < 2000)) return false;
    return true;
  }

  covers(epoch: number) {
    if (this.start == null) return false;
    const age = passEpoch(epoch, this.start) - this.start;
    return age >= -1 / 1440 && age < this.days;
  }
}
