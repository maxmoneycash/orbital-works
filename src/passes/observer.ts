import { sunAltitude } from '../astro/eclipse';
import { epochToGmst, epochToUnix } from '../astro/epoch';
import { DEG2RAD } from '../constants';
import { dayKeyTz, formatTimeShortTz, getDateComponentsTz, timezoneAbbrTz } from '../format';
import type { ObserverLocation } from '../stores/observer.svelte';

export function inTwilight(altitude: number) {
  return altitude <= -6 && altitude > -18;
}

interface ObservationWindow {
  start: number;
  end: number | null;
  active: boolean;
}

/** First continuous interval in the advertised twilight band. Either edge
 * can end it, including during a short summer night or a polar winter. */
export function observationWindow(epoch: number, location: ObserverLocation): ObservationWindow | null {
  const { lat, lon, alt } = location;
  const elevation = (t: number) => sunAltitude(t, lat, lon, alt, epochToGmst(t) * DEG2RAD);
  let t = epoch;
  let el = elevation(t);
  const active = inTwilight(el);
  let start = active ? epoch : null;
  let limit = epoch + 1;
  while (t < limit) {
    // Shorter steps near a threshold catch shallow crossings at high latitudes.
    const minutes = Math.min(Math.abs(el + 6), Math.abs(el + 18)) < 0.1 ? 1 : 5;
    const next = Math.min(t + minutes / 1440, limit);
    const nextEl = elevation(next);
    const inside = start !== null;
    if (inTwilight(nextEl) !== inside) {
      let lo = t, hi = next;
      for (let i = 0; i < 12; i++) {
        const mid = (lo + hi) / 2;
        if (inTwilight(elevation(mid)) === inside) lo = mid;
        else hi = mid;
      }
      if (start !== null) return { start, end: hi, active };
      start = hi;
      limit = start + 1;
    }
    t = next;
    el = nextEl;
  }
  return start === null ? null : { start, end: null, active };
}

const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');

/** Keep each time with its local date and show both offsets on a clock change. */
export function observationTimes(window: ObservationWindow, zone: string) {
  const from = epochToUnix(window.start);
  const to = window.end === null ? null : epochToUnix(window.end);
  const fromZone = timezoneAbbrTz(from, zone);
  const toZone = to === null ? null : timezoneAbbrTz(to, zone);
  function date(unix: number) {
    const { day, month } = getDateComponentsTz(unix, zone);
    return day + ' ' + months[month - 1] + ' ';
  }
  const start = window.active ? 'Now'
    : date(from) + formatTimeShortTz(from, zone) + (fromZone !== toZone ? ' ' + fromZone : '');
  const end = to === null ? null
    : (dayKeyTz(from, zone) === dayKeyTz(to, zone) ? '' : date(to)) + formatTimeShortTz(to, zone) + ' ' + toZone;
  return { start, end };
}
