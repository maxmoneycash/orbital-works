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
  /** The most caught in one run. */ best = $state(0); /** All of them. */ all = $state(0); /** The furthest flight that has paid. */ private paid = 0;
  day = $state<Day | null>(null);
  load() { try { const v = JSON.parse(localStorage.getItem(KEY) || '{}'), n = (x: unknown) => (Number.isFinite(x) && (x as number) > 0 ? Math.floor(x as number) : 0); this.best = n(v.best); this.all = n(v.all); this.paid = n(v.paid); if (v.day && typeof v.day.date === 'string' && typeof v.day.end === 'string') this.day = v.day; } catch { /* fresh start */ } }
  private save() { try { localStorage.setItem(KEY, JSON.stringify({ best: this.best, all: this.all, paid: this.paid, day: this.day })); } catch { /* private window */ } }
  private pay(what: string, pay: number) { if (pay) programStore.earn(total([{ what, pay }])); return pay; }
  /** One caught: which flight, and how many that makes in this run. What it earned, in millions. */
  caught(n: number, run: number, ship: boolean): number {
    this.all += 1; this.best = Math.max(this.best, run); const pay = n > this.paid ? CATCH_PAY : 0; this.paid = Math.max(this.paid, n); this.save(); careerStore.mark(ship ? 'catch-ship' : 'catch'); if (run >= 5) careerStore.mark('catch-5'); return this.pay('Caught', pay);
  }
  /** The day's one try is over. */
  flew(d: Day): number { this.day = d; if (d.end === 'caught') this.all += 1; this.save(); if (d.end !== 'caught') return 0; careerStore.mark('catch'); return this.pay('Today’s catch', DAY_PAY); }
  get flownToday() { return this.day?.date === today() ? this.day : null; }
}
export const catchStore = new CatchStore();
if (typeof window !== 'undefined') catchStore.load();
