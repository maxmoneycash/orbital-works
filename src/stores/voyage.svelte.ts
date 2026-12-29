/** What has been found in Roman's pictures and the best lap flown through each, kept in this browser, and what it pays toward the player's program. */
import { PLACES } from '../voyage/places';
import { medalFor, timeOf, type Medal } from '../voyage/lap';
import { programStore } from './program.svelte';
import { careerStore } from './career.svelte';
import { total } from '../game/program';

const KEY = 'orbital_voyage';
/** In millions: for each thing found, and for finding all of a picture's. */
export const FIND_PAY = 3, PLACE_PAY = 10;
/** And for a lap: each medal once, the lesser ones along with it. */
export const LAP_PAY: Record<Medal, number> = { bronze: 2, silver: 3, gold: 5 };
const RANK: Medal[] = ['bronze', 'silver', 'gold'];
export interface Best { t: number; /** The flight itself, for the next one to race. */ code: string; /** The edition of the way it was flown on. */ v: number }

class VoyageStore {
  found = $state<Record<string, string[]>>({});
  /** Pictures flown into at least once. */
  seen = $state<string[]>([]);
  best = $state<Record<string, Best>>({});

  // A shared race can open in another tab. Merge before awarding, keeping
  // faster laps and finds from this tab even if the last write did not fit.
  // Undefined means the slot was unreadable: never overwrite it.
  private saved?: string | null;
  load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw === this.saved) return;
      const v = raw === null ? {} : JSON.parse(raw);
      if (!v || typeof v !== 'object' || Array.isArray(v)) { this.saved = undefined; return; }
      for (const { id, finds, lap } of PLACES) {
        if (Array.isArray(v.seen) && v.seen.includes(id) && !this.seen.includes(id)) this.seen.push(id);
        const ids = v.found?.[id];
        if (Array.isArray(ids)) {
          const kept = this.found[id] ?? [];
          this.found[id] = finds.map(f => f.id).filter(key => kept.includes(key) || ids.includes(key));
        }
        const x = v.best?.[id];
        if (lap && x?.v === lap.v && Number.isFinite(x.t) && typeof x.code === 'string' &&
            (!this.best[id] || x.t < this.best[id].t) && timeOf(x.code, lap.v) === Math.round(x.t * 1000) / 1000) {
          this.best[id] = { t: x.t, code: x.code, v: lap.v };
        }
      }
      this.saved = raw;
    } catch { this.saved = undefined; }
  }
  private save() {
    if (this.saved === undefined) return;
    try {
      const raw = JSON.stringify({ found: this.found, seen: this.seen, best: this.best });
      localStorage.setItem(KEY, raw);
      this.saved = raw;
    } catch { /* this tab keeps its progress */ }
  }

  count(place: string) { return this.found[place]?.length ?? 0; }
  get all() { return PLACES.reduce((n, p) => n + this.count(p.id), 0); }
  get outOf() { return PLACES.reduce((n, p) => n + p.finds.length, 0); }
  complete(place: string) { const p = PLACES.find((x) => x.id === place); return !!p && this.count(place) >= p.finds.length; }

  enter(place: string) {
    this.load();
    if (!this.seen.includes(place)) { this.seen = [...this.seen, place]; this.save(); }
    careerStore.mark('voyage');
    if (this.seen.length >= PLACES.length) careerStore.mark('voyage-all');
  }
  /** Found something. What it earned, in millions: nothing the second time. */
  find(place: string, id: string): number {
    this.load();
    if (this.found[place]?.includes(id)) return 0;
    this.found = { ...this.found, [place]: [...(this.found[place] ?? []), id] }; this.save();
    const done = this.complete(place), pay = FIND_PAY + (done ? PLACE_PAY : 0);
    programStore.earn(total([{ what: 'Found in Roman’s pictures', pay }]));
    if (done) careerStore.mark('voyage-place');
    return pay;
  }

  /** What the best lap through a picture has won. */
  medal(place: string): Medal | null { const g = PLACES.find((p) => p.id === place)?.lap?.gold, b = this.best[place]; return g && b ? medalFor(b.t, g) : null; }
  get golds() { return PLACES.filter((p) => this.medal(p.id) === 'gold').length; }
  /** A lap flown. What it won and earned, in millions, and the best there was before it. */
  lap(place: string, t: number, code: string): { medal: Medal; pay: number; was: number | null } {
    this.load();
    const L = PLACES.find((p) => p.id === place)!.lap!, had = this.medal(place), was = this.best[place]?.t ?? null, medal = medalFor(t, L.gold), won = RANK.slice(had ? RANK.indexOf(had) + 1 : 0, RANK.indexOf(medal) + 1), pay = won.reduce((n, m) => n + LAP_PAY[m], 0);
    if (was == null || t < was) { this.best = { ...this.best, [place]: { t, code, v: L.v } }; this.save(); }
    if (pay) programStore.earn(total([{ what: 'Laps through Roman’s pictures', pay }]));
    careerStore.mark('voyage-lap'); if (medal === 'gold') careerStore.mark('voyage-gold');
    return { medal, pay, was };
  }
}
export const voyageStore = new VoyageStore();
if (typeof window !== 'undefined') voyageStore.load();
