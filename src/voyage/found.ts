/**
 * What people have found in Roman's first pictures: discoveries posted on Skydex, each where it is in the picture. The same
 * places as in places.ts with other things to see in them. scripts/found/build.py makes the list; list.json there holds the words.
 */
import { placeById, type Find, type PlaceDef } from './places';
import type { Star } from './lights';
import data from './found.json';

interface Made { from: string; asOf: string; /** Reports on Skydex that these come from, and how many of them somebody else has looked at. */ entries: number; checked: number; places: Record<string, { line: string; count: number; stars?: number; paths?: [number, number, number, number][]; finds: Find[] }> }
const made = data as unknown as Made;
export const { entries, checked, asOf } = made;
/** In the order they are shown: the one with the most going on first. */
export const FOUND: PlaceDef[] = ['lmc', 'abell', 'core', 'carina', 'fornax', 'orion'].map((id) => { const p = placeById(id)!, m = made.places[id]; return { ...p, line: m.line, finds: m.finds, lap: undefined, people: { count: m.count, stars: !!m.stars, paths: m.paths } }; });
/** A number as it is said: 17,000, or 22. */
export const many = (n: number) => (n > 1000 ? Math.round(n / 1000) * 1000 : n).toLocaleString('en');
/** The report itself. */
export const report = (entry: string) => `https://skydex.org/${entry}`;
/** A second check made here: its part of checks/README.md. */
export const check = (part: string) => `https://github.com/maxmoneycash/orbital-works/tree/main/checks#${part}`;

const span = (h: number) => { const m = Math.round(h * 60); if (m < 60) return `${m} minutes`; const a = Math.floor(m / 60), b = m % 60; return `${a} hour${a === 1 ? '' : 's'}${b ? ` ${b} minutes` : ''}`; };
/** What there is to say about one star of the 17,000: how long its beat takes, and what the way it changes suggests. */
const WHAT = ['Probably one star that swells and shrinks, over and over.', 'Probably two stars, so close that they touch.', 'Probably two stars that take turns hiding each other.', 'Probably a star with a dark side, or one pulled out of shape by another, turning.', 'Probably an old star that pulses.', 'What makes it change, nobody can say yet.'];
export function tell(s: Star): { title: string; text: string; seen: string; /** Which of the finds stands for it: whose it is. */ of: string } {
  if (s.kind === 7) return { title: `Every ${span(s.hours)}`, text: 'An old star that pulses. Its beat says how bright it really is, and so how far away.', seen: '', of: 'ruler' };
  if (s.kind >= 6) return { title: ['It changed', '', 'It went dim', 'It changed', 'It brightened'][s.kind - 6], text: ['Its light changed within five hours.', '', 'It shone steadily for years. Now it is much fainter.', 'It dimmed or brightened between two visits by the Webb telescope.', 'Quiet for nine years, and brighter in 2026.'][s.kind - 6], seen: '', of: ['restless', '', 'eighteen', 'changed', 'thirteen'][s.kind - 6] };
  return { title: `Every ${span(s.hours)}`, text: WHAT[s.kind], seen: ['', 'Twelve days earlier its beat did not show.', 'Its beat was the same twelve days earlier.'][s.again], of: 'beat' };
}
