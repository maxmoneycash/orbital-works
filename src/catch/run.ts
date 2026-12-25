/**
 * What comes home, and in what order: a booster, then the ship it carried, then
 * the next booster, each asking a little more than the last of its kind. And
 * today's: one of either, the same for everyone.
 */
import { Return, dice, flight, type Craft, type Flight, type Wreck } from './flight';
import { ShipReturn, homecoming } from './ship';

export const sortie = (n: number): Flight => (n % 2 ? flight(n) : homecoming(n));
export const craft = (f: Flight, wrecks: Wreck[] = []): Craft => (f.ship ? new ShipReturn(f, wrecks) : new Return(f, wrecks));
export function daily(day: string): Flight {
  let h = 2166136261; for (const c of day) h = Math.imul(h ^ c.charCodeAt(0), 16777619); const r = dice(h), ship = r() < 0.5, f = ship ? homecoming(4 + 2 * Math.floor(r() * 5), h >>> 0) : flight(4 + Math.floor(r() * 9), h >>> 0);
  f.ease = 0.5; f.light = Math.floor(r() * 6); if (f.twist === 'Starship') f.twist = ''; return f;
}
