/** Boosters and ships brought home: the most in one run, today's one try, and what it pays. Kept in this browser. */
import type { End } from '../catch/flight';
import { programStore } from './program.svelte';
import { careerStore } from './career.svelte';
import { total } from '../game/program';

const KEY = 'orbital_catch';
/** In millions, the first time each flight is caught; and for the day's. */
export const CATCH_PAY = 2, DAY_PAY = 5;
export interface Day { date: string; end: End; off: number; fast: number }
export const today = () => new Date().toISOString().slice(0, 10);

class CatchStore {
  /** The most caught in one run. */ best = $state(0);
  /** All of them. */ all = $state(0);
  /** The furthest flight that has paid. */ private paid = 0;
  day = $state<Day | null>(null);
  // Another tab may have finished a run since this one opened. Never roll
  // back a record held in memory if storage was full on the last finish.
  private writable = false;
  load() {
    try {
      const raw = localStorage.getItem(KEY);
      this.writable = true;
      if (!raw) return;
      const v = JSON.parse(raw);
      const count = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) ? n : 0;
      this.best = Math.max(this.best, count(v.best));
      this.all = Math.max(this.all, count(v.all));
      this.paid = Math.max(this.paid, count(v.paid));
      if (typeof v.day?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.day.date) &&
          typeof v.day.end === 'string' && (!this.day || this.day.date < v.day.date)) this.day = v.day;
    } catch { this.writable = false; }
  }
  private save() {
    if (!this.writable) return;
    try { localStorage.setItem(KEY, JSON.stringify({ best: this.best, all: this.all, paid: this.paid, day: this.day })); }
    catch { /* this tab keeps its progress */ }
  }
  private pay(what: string, pay: number) { if (pay) programStore.earn(total([{ what, pay }])); return pay; }
  /** One caught: which flight, and how many that makes in this run. What it earned, in millions. */
  caught(n: number, run: number, ship: boolean): number {
    this.load();
    this.all += 1;
    this.best = Math.max(this.best, run);
    const pay = n > this.paid ? CATCH_PAY : 0;
    this.paid = Math.max(this.paid, n);
    this.save();
    careerStore.mark(ship ? 'catch-ship' : 'catch');
    if (run >= 5) careerStore.mark('catch-5');
    return this.pay('Caught', pay);
  }
  /** The day's one try is over. */
  flew(d: Day, ship: boolean): number {
    this.load();
    if (this.day && this.day.date >= d.date) return 0;
    this.day = d;
    if (d.end === 'caught') this.all += 1;
    this.save();
    if (d.end !== 'caught') return 0;
    careerStore.mark(ship ? 'catch-ship' : 'catch');
    return this.pay('Today’s catch', DAY_PAY);
  }
  get flownToday() { return this.day?.date === today() ? this.day : null; }
}
export const catchStore = new CatchStore();
if (typeof window !== 'undefined') catchStore.load();
