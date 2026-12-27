/**
 * The numbers of the flight, in words anybody has a feeling for: how fast she goes, how long a word
 * from the Earth takes to reach her, and how well anybody can say where she is. Two figures and a
 * unit each, from the pad to the last of the pictures.
 */
import { LIGHT, LIGHT_YEAR } from './heavens';
import { LINE } from './stops';

export interface Said { n: string; u: string }
/** Log distance between photographs. The planets end at -1 and the first
 * picture is at 0. Interpolate from the actual last position of the ship. */
export function lineDistance(along: number, departureKm: number) {
  const s = Math.max(-1, Math.min(LINE.length - 1, along)), i = Math.floor(s);
  const from = i < 0 ? departureKm : LINE[i].ly * LIGHT_YEAR;
  if (s === i) return from;
  return from * (LINE[i + 1].ly * LIGHT_YEAR / from) ** (s - i);
}

export function distance(km: number): Said {
  if (km < LIGHT_YEAR) {
    const [n, w] = large(km);
    return { n, u: `${w} km`.trim() };
  }
  return years(km / LIGHT_YEAR, 'ly');
}
/** Two or three figures that matter, with commas. */
const whole = new Intl.NumberFormat('en-US');
function few(v: number): string {
  if (v >= 1000) {
    const k = 10 ** (Math.floor(Math.log10(v)) - 1);
    return whole.format(Math.round(v / k) * k);
  }
  if (v >= 100) return String(Math.round(v / 10) * 10);
  return v >= 10 ? String(Math.round(v)) : v.toFixed(1).replace(/\.0$/, '');
}

function large(v: number): [string, string] {
  if (v >= 9.95e11) return [few(v / 1e12), 'trillion'];
  if (v >= 9.95e8) return [few(v / 1e9), 'billion'];
  if (v >= 9.95e5) return [few(v / 1e6), 'million'];
  return [few(v), ''];
}

/** Display the same precision in light-years and in years of light time. */
function years(y: number, unit: 'ly' | 'years'): Said {
  const [n, w] = large(y);
  if (unit === 'years' && !w && n === '1') return { n, u: 'year' };
  return { n: y >= 100 && y < 1000 ? String(Math.round(y)) : n, u: `${w} ${unit}`.trim() };
}

/** The launch counts in km/h. Beyond light speed, show multiples of c. */
export function speed(kms: number): Said {
  const c = kms / LIGHT;
  if (c >= 0.995) {
    const [n, w] = large(c);
    return { n, u: `${w} × light`.trim() };
  }
  if (c >= 0.1) return { n: `${Math.round(c * 100)}%`, u: 'of light' };
  const kmh = kms * 3600;
  if (kmh >= 1e6) return { n: few(kms), u: 'km/s' };
  const rounded = Math.round(kmh / 100) * 100;
  return { n: rounded >= 1000 ? whole.format(rounded) : String(Math.round(kmh)), u: 'km/h' };
}

/** Seconds for a signal from Earth. Orbit can be less than a millisecond away. */
export function delay(s: number): Said {
  if (s < 0.01) return { n: few(Math.max(0, 1000 * s)), u: 'ms' };
  if (s < 0.095) return { n: s.toFixed(2), u: 's' };
  if (s < 59.5) return { n: s.toFixed(1), u: 's' };
  const m = Math.round(s / 60);
  if (m < 60) return { n: String(m), u: 'min' };
  if (m < 60 * 23.5) {
    const h = Math.floor(m / 60), min = m % 60;
    return min ? { n: `${h} h ${min}`, u: 'min' } : { n: String(h), u: 'h' };
  }
  const days = s / 86400;
  if (days >= 365.25) return years(days / 365.25, 'years');
  const n = few(days);
  return { n, u: n === '1' ? 'day' : 'days' };
}

/** Kilometres either way. */
export function within(km: number): Said {
  if (km < 0.995) return { n: `±${few(Math.max(1, Math.round(km * 1000)))}`, u: 'm' };
  const ly = km / LIGHT_YEAR;
  if (ly < 0.0995) {
    const [n, w] = large(km);
    return { n: `±${n}`, u: `${w} km`.trim() };
  }
  const n = few(ly);
  return { n: `±${n}`, u: n === '1' ? 'light-year' : 'light-years' };
}
