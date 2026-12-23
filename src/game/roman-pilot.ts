/**
 * Players for the Roman mission that are not people: for the balance check
 * (scripts/roman-balance.ts), and in development to fly to any moment of it.
 * They see only what the window shows.
 */
import { FIELDS, ROMAN, type RomanSim } from './roman';

export type Pilot = 'good' | 'okay' | 'careless' | 'lazy' | 'absent' | 'nodish' | 'latedish';
/** `nodish` never swings the antenna out; `latedish` only once L2 asks for it. Otherwise they play as `okay` does. */
export const PILOTS: Pilot[] = ['good', 'okay', 'careless', 'lazy', 'absent', 'nodish', 'latedish'];

const fields = (sim: RomanSim) => FIELDS.filter((f) => { const a = sim.sunAngle(f); return a > ROMAN.look[0] && a < ROMAN.look[1]; });

/** One decision; true if an order went up. */
function decide(sim: RomanSim, who: Pilot, rnd: () => number, presses: { n: number }): boolean {
  const p = sim.parts, s = sim.safe;
  if (who === 'absent') return false;
  if (s) {
    if (who === 'good') return s.job ? false : sim.recover('antenna') || (sim.radiation < ROMAN.radLimit && sim.recover('trackers')) || sim.recover('wheels');
    if (who === 'okay') return sim.recover('trackers') || (sim.rebooting && sim.recover('antenna')) || sim.recover('wheels');
    if (who === 'careless') return sim.recover('trackers') || sim.recover('wheels');
    // Lazy: lets the clock run first.
    return presses.n++ > 1 && (sim.recover('trackers') || sim.recover('wheels'));
  }
  const dishless = who === 'nodish' || who === 'latedish';
  if (sim.atL2) {
    if (who === 'latedish' && !sim.deploy && sim.unfold('antenna')) return true;
    if (!sim.field) return sim.aim(who === 'good' || who === 'okay' || dishless ? fields(sim)[0].id : FIELDS[Math.floor(rnd() * FIELDS.length)].id);
    if (sim.slew < 1 || sim.shooting) return false;
    if (who !== 'careless' && sim.wobble > 0.1) return false;
    return sim.shoot();
  }
  if (sim.arriving) {
    if (sim.insertion?.on) return false;
    if (who === 'lazy' && sim.t < sim.sky.arrival + 12 * 3600) return false;
    return sim.t >= sim.sky.arrival && sim.settle();
  }
  if (sim.burn || sim.deploy?.moving) return false;
  const worth = sim.miss > 1.2;
  if (who === 'good') {
    if (!sim.deploy && (sim.unfold('array') || sim.unfold('antenna') || sim.unfold('visor'))) return true;
    return p.visor >= 1 && worth && sim.sigma < 0.05 && sim.miss > (sim.burns ? 1.8 : 0) && sim.correct(false);
  }
  if (dishless) {
    if (!sim.deploy && (sim.unfold('array') || sim.unfold('visor'))) return true;
    return p.visor >= 1 && worth && sim.sigma < (sim.burns ? 0.05 : 0.2) && sim.miss > (sim.burns ? 4 : 0) && sim.correct(false);
  }
  if (who === 'okay') {
    // The right order, but burns as soon as it can and corrects only when told.
    if (!sim.deploy && (sim.unfold('array') || sim.unfold('antenna') || sim.unfold('visor'))) return true;
    return p.antenna >= 1 && worth && sim.sigma < (sim.burns ? 0.05 : 0.2) && sim.miss > (sim.burns ? 4 : 0) && sim.correct(p.visor < 1);
  }
  if (who === 'careless') {
    const order = p.array < 1 && sim.battery > 50 ? (['antenna', 'visor', 'array'] as const) : (['array', 'visor', 'antenna'] as const);
    if (!sim.deploy) for (const id of order) if (sim.unfold(id)) return true;
    if (sim.battery < 50 && sim.unfold('array')) return true;
    // Burns on the first number it sees, straight at it.
    return p.array >= 1 && worth && (sim.burns === 0 || sim.miss > 5) && sim.correct(false);
  }
  // Lazy: does a thing only once it is overdue.
  if (sim.battery < 25 && p.array < 1 && sim.unfold('array')) return true;
  if (sim.hours > 30 && !sim.deploy && p.array >= 1 && (sim.unfold('visor') || sim.unfold('antenna'))) return true;
  return sim.hours > 60 && p.visor >= 1 && sim.miss > 15 && sim.correct(false);
}

/** Cut the settling burn about where the player would: a person is out by a little, a careless one by more. */
const cutAt = (sim: RomanSim, who: Pilot, rnd: () => number) => sim.insertion!.shown * (1 + (rnd() - 0.5) * (who === 'good' ? 0.02 : who === 'okay' || who === 'nodish' || who === 'latedish' ? 0.08 : 0.2));

/** Fly until `until` says stop, or the mission ends. Counts how often it pressed something. */
export function fly(sim: RomanSim, who: Pilot, rnd: () => number = Math.random, until: (sim: RomanSim) => boolean = () => false) {
  let orders = 0, stops = 0, cut = 0;
  const presses = { n: 0 };
  for (let i = 0; i < 4000 && !sim.outcome && !until(sim); i++) {
    if (decide(sim, who, rnd, presses)) { orders++; continue; }
    if (sim.insertion?.on) {
      cut ||= cutAt(sim, who, rnd);
      sim.advanceTo(sim.t + 1);
      if (sim.insertion.on && sim.insertion.done >= cut && who !== 'lazy') { sim.cut(); orders++; cut = 0; }
      if (!sim.insertion.on) cut = 0;
      continue;
    }
    // Something is moving: watch it. Otherwise, Next event.
    if (sim.pace != null) sim.advanceTo(sim.t + 20);
    else { stops++; sim.advanceTo(sim.nextStop()); }
  }
  return { orders, stops };
}
