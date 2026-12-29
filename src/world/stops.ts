/**
 * One world, and one line through it: the launch pad, the Earth with everything
 * that circles it, the Moon and its base, Roman, and then NASA's pictures, each
 * further away than the last. This is what there is along that line, in order,
 * and the address each of them has. Nothing here is a page: an address only says
 * where in the world somebody is, so that it can be sent, reloaded and gone back to.
 */

import { placeById } from '../voyage/places';

export type StopId = 'pad' | 'earth' | 'moon' | 'roman' | 'deep';
/** Somewhere to be: a stop, and what is open there. */
export interface Spot {
  stop: StopId;
  /** The pad: 'catch' or 'free'. The Moon: 'land'. Roman: 'story' or 'path'. Deep space: the picture gone into. */
  at?: string;
  /** Deep space, with what people have found in the pictures. */
  people?: boolean;
  /** Deep space: the picture that is in front, when none is gone into. */
  near?: string;
}

export const STOPS: { id: StopId; name: string }[] = [
  { id: 'pad', name: 'Launch pad' },
  { id: 'earth', name: 'Earth' },
  { id: 'moon', name: 'The Moon' },
  { id: 'roman', name: 'Roman' },
  { id: 'deep', name: 'Deep space' },
];
export const order = (id: StopId) => STOPS.findIndex((s) => s.id === id);

/** NASA's pictures by how far away what they show is. (`far` in src/voyage/places.ts says it in words.) */
export const LINE: { id: string; ly: number }[] = [
  { id: 'betacar', ly: 113 },
  { id: 'orion', ly: 1_500 },
  { id: 'tree', ly: 2_500 },
  { id: 'pillars', ly: 6_500 },
  { id: 'carina', ly: 7_600 },
  { id: 'core', ly: 26_000 },
  { id: 'lmc', ly: 160_000 },
  { id: 'fornax', ly: 65_000_000 },
  { id: 'abell', ly: 800_000_000 },
];
/** The ones people have found something in (src/voyage/found.json). */
export const FOUND_IN = ['orion', 'carina', 'core', 'lmc', 'fornax', 'abell'];
export const line = (people = false) => (people ? LINE.filter((p) => FOUND_IN.includes(p.id)) : LINE);
/** The picture to be in front: the one asked for, or the nearest to it of those there are. */
export const closest = (id: string, people = false) => {
  const list = line(people), at = LINE.findIndex((p) => p.id === id), off = (p: { id: string }) => Math.abs(LINE.findIndex((x) => x.id === p.id) - at);
  return at < 0 ? firstInLine(people) : list.reduce((a, b) => (off(b) < off(a) ? b : a)).id;
};
/** Which picture is in front when deep space is gone to without choosing one: the tree at Christmas, or else the brightest near one. */
export const firstInLine = (people = false, d = new Date()) => (!people && (d.getMonth() === 11 || (d.getMonth() === 0 && d.getDate() < 7)) ? 'tree' : 'orion');

/** A gallery visit remembers its own selection without a new URL per picture. */
export function spotOf(path: string, search = '', gallery?: unknown): Spot {
  const q = new URLSearchParams(search), is = (name: string) => new RegExp(`^/${name}(?![a-z0-9-])`, 'i').test(path);
  if (is('starship')) return { stop: 'pad', at: 'free' };
  if (is('catch')) return { stop: 'pad', at: 'catch' };
  if (is('moon')) return q.has('land') ? { stop: 'moon', at: 'land' } : { stop: 'moon' };
  // A retired slug (including hyphens or extra segments) belongs to its
  // gallery. Only an exact picture ID may open the viewer.
  const deep = path.match(/^\/(sky|found)(?:\/(.*?))?\/?$/i);
  if (deep) {
    const people = deep[1].toLowerCase() === 'found', id = deep[2]?.toLowerCase(), known = line(people).some((p) => p.id === id);
    const near = !id && typeof gallery === 'string' && line(people).some(p => p.id === gallery) ? gallery : undefined;
    return { stop: 'deep', ...(known && { at: id }), ...(near && { near }), ...(people && { people }) };
  }
  if (is('command') || is('earth') || ['command', 'm', 'd'].some((k) => q.has(k)) || q.get('story') === '0') return { stop: 'earth' };
  if (is('roman')) return { stop: 'roman' };
  if (q.has('story') || q.has('record')) return { stop: 'roman', at: q.get('story') === 'path' ? 'path' : 'story' };
  return { stop: 'pad' };
}

/** Take the incoming address before a successful import shortens it.
 * A shared spacecraft or mission gets the first use of the tracker. */
export const opensTrackerTool = (() => {
  if (typeof location === 'undefined') return false;
  const q = new URLSearchParams(location.search);
  return !!q.get('d') || q.has('command') || q.has('m') || /^\/command(?![a-z0-9-])/i.test(location.pathname);
})();

/** Give the tab and browser history the name of the visit. Camera
 * coordinates and gallery swipes don't create new destinations. */
export function visitTitle(path: string, search: string) {
  const { stop, at, people } = spotOf(path, search);
  const site = ' · Orbital Works';
  if (stop === 'deep') {
    const collection = people ? 'Found by people' : 'Deep space';
    return (at ? placeById(at)!.name + ' · ' : '') + collection + site;
  }
  if (stop === 'earth') {
    const q = new URLSearchParams(search);
    if (/^\/command(?![a-z0-9-])/i.test(path) || q.has('m') || q.has('command')) return 'Command' + site;
  }
  if (at === 'land') return 'Moon landing' + site;
  if (at === 'catch') return 'Catch' + site;
  if (at === 'free') return 'Starship Evolution' + site;
  if (at === 'story') return 'Roman’s story' + site;
  if (at === 'path') return 'Roman’s path to L2' + site;
  return STOPS[order(stop)].name + site;
}

/** And write one. */
export function addressOf(s: Spot): string {
  if (s.stop === 'pad') return s.at === 'catch' ? '/catch' : s.at === 'free' ? '/starship' : '/';
  if (s.stop === 'moon') return s.at === 'land' ? '/moon?land' : '/moon';
  if (s.stop === 'roman') return s.at === 'path' ? '/?story=path' : s.at === 'story' ? '/?story' : '/roman';
  if (s.stop === 'deep') return `/${s.people ? 'found' : 'sky'}${s.at ? `/${s.at}` : ''}`;
  return '/earth';
}
export const sameSpot = (a: Spot | null, b: Spot | null) => !!a && !!b && a.stop === b.stop && a.at === b.at && !!a.people === !!b.people && (a.at !== undefined || a.near === b.near || !b.near);
