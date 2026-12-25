/** What has been found in Roman's pictures, kept in this browser, and what it pays toward the player's program. */
import { PLACES } from '../voyage/places';
import { programStore } from './program.svelte';
import { careerStore } from './career.svelte';
import { total } from '../game/program';

const KEY = 'orbital_voyage';
/** In millions: for each thing found, and for finding all of a picture's. */
export const FIND_PAY = 3, PLACE_PAY = 10;

class VoyageStore {
  found = $state<Record<string, string[]>>({});
  /** Pictures flown into at least once. */
  seen = $state<string[]>([]);

  load() {
    try {
      const v = JSON.parse(localStorage.getItem(KEY) || '{}');
      const f: Record<string, string[]> = {};
      for (const p of PLACES) if (Array.isArray(v.found?.[p.id])) f[p.id] = p.finds.map((x) => x.id).filter((id) => v.found[p.id].includes(id));
      this.found = f; this.seen = Array.isArray(v.seen) ? v.seen.filter((id: unknown) => PLACES.some((p) => p.id === id)) : [];
    } catch { /* fresh start */ }
  }
  private save() { try { localStorage.setItem(KEY, JSON.stringify({ found: this.found, seen: this.seen })); } catch { /* private window */ } }

  count(place: string) { return this.found[place]?.length ?? 0; }
  get all() { return PLACES.reduce((n, p) => n + this.count(p.id), 0); }
  get outOf() { return PLACES.reduce((n, p) => n + p.finds.length, 0); }
  complete(place: string) { const p = PLACES.find((x) => x.id === place); return !!p && this.count(place) >= p.finds.length; }

  enter(place: string) {
    if (!this.seen.includes(place)) { this.seen = [...this.seen, place]; this.save(); }
    careerStore.mark('voyage');
    if (this.seen.length >= PLACES.length) careerStore.mark('voyage-all');
  }
  /** Found something. What it earned, in millions: nothing the second time. */
  find(place: string, id: string): number {
    if (this.found[place]?.includes(id)) return 0;
    this.found = { ...this.found, [place]: [...(this.found[place] ?? []), id] }; this.save();
    const done = this.complete(place), pay = FIND_PAY + (done ? PLACE_PAY : 0);
    programStore.earn(total([{ what: 'Found in Roman’s pictures', pay }]));
    if (done) careerStore.mark('voyage-place');
    return pay;
  }
}
export const voyageStore = new VoyageStore();
if (typeof window !== 'undefined') voyageStore.load();
