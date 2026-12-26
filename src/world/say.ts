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
const few = (v: number) => { if (v >= 1000) { const k = 10 ** (Math.floor(Math.log10(v)) - 1); return (Math.round(v / k) * k).toLocaleString('en-US'); } return v >= 100 ? String(Math.round(v / 10) * 10) : v >= 10 ? String(Math.round(v)) : v.toFixed(1).replace(/\.0$/, ''); };
/** Past a million, in words. */
const large = (v: number): [string, string] => (v >= 9.95e11 ? [few(v / 1e12), ' trillion'] : v >= 9.95e8 ? [few(v / 1e9), ' billion'] : v >= 9.95e5 ? [few(v / 1e6), ' million'] : [few(v), '']);

/** Display the same precision in light-years and in years of light time. */
function years(y: number, unit: 'ly' | 'years'): Said {
  const [n, w] = large(y);
  return { n: y >= 100 && y < 1000 ? String(Math.round(y)) : n, u: `${w} ${unit}`.trim() };
}

/** Km/s. The launch counts in km/h, and so does this until that is no use; past light itself, in times light. */
export function speed(kms: number): Said { const c = kms / LIGHT; if (c >= 0.995) { const [n, w] = large(c); return { n, u: `${w} × light`.trim() }; } if (c >= 0.1) return { n: `${Math.round(c * 100)}%`, u: 'of light' }; if (kms * 3600 < 1e6) return { n: Math.round(kms * 3600 / 100) * 100 >= 1000 ? (Math.round((kms * 3600) / 100) * 100).toLocaleString('en-US') : String(Math.round(kms * 3600)), u: 'km/h' }; return { n: few(kms), u: 'km/s' }; }
/** Seconds, for a signal from the Earth to get to her. */
export function delay(s: number): Said {
  if (s < 0.095) return { n: Math.max(0.01, s).toFixed(2), u: 's' }; if (s < 59.5) return { n: s.toFixed(1), u: 's' }; const m = s / 60; if (m < 59.5) return { n: String(Math.round(m)), u: 'min' };
  if (m < 60 * 23.5) { const h = Math.floor(Math.round(m) / 60), min = Math.round(m) % 60; return min ? { n: `${h} h ${min}`, u: 'min' } : { n: String(h), u: 'h' }; } const d = m / 1440; if (d < 700) { const [n, w] = large(d); return { n, u: `${w} days`.trim() }; } return years(d / 365.25, 'years');
}
/** Km either way. */
export function within(km: number): Said { if (km < 0.995) return { n: `±${few(Math.max(1, Math.round(km * 1000)))}`, u: 'm' }; const ly = km / LIGHT_YEAR; if (ly < 0.0995) { const [n, w] = large(km); return { n: `±${n}`, u: `${w} km`.trim() }; } return { n: `±${few(ly)}`, u: 'light-years' }; }
