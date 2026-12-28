/** One interrupted LOOKOUT-1 flight in this tab. The link still describes a
 * new game for anyone else. No catalogue, model geometry or forecasts here. */
import { Sim, SCENARIOS, STATIONS, type Config, type Env } from './sim';
import { craftRules, firstFlight, NO_LEVELS, STANDARD, stationsFor, UPGRADES, type Craft, type Levels } from './program';

const KEY = 'orbital_command_flight';
export const ROMAN_KEY = 'orbital_roman_flight';
type FlightKey = typeof KEY | typeof ROMAN_KEY;

export interface TrackerClock { epoch: number; now: boolean; multiplier: number; paused: boolean }
interface Launch {
  config: Config;
  craft: Pick<Craft, 'id' | 'name' | 'spec'>;
  levels: Levels;
  link: string | null;
  invitedAt: number | null;
  clock: TrackerClock;
}
interface Saved extends Launch {
  version: number;
  id: string;
  t0: number;
  first: boolean;
  speed: number;
  flight: ReturnType<Sim['checkpoint']>;
}

export function forgetFlight(key: FlightKey = KEY) {
  try { sessionStorage.removeItem(key); } catch { /* storage disabled */ }
}

/** Both missions use /command. A visit via /earth can start the other
 * without ever opening the previous one. Retire that save only once the
 * new flight has a checkpoint, never when browsing plans or resuming. */
export function writeFlight(key: FlightKey, text: string, fresh: boolean) {
  sessionStorage.setItem(key, text);
  if (fresh) forgetFlight(key === KEY ? ROMAN_KEY : KEY);
}

export function keepFlight(sim: Sim, launch: Launch, speed: number, fresh: boolean) {
  const { id, name, spec } = launch.craft;
  const saved: Saved = { ...launch, version: 1, id: sim.scenario.id, t0: sim.t0, speed,
    first: sim.scenario.id === SCENARIOS[0].id && sim.r.chases === 1,
    craft: { id, name, spec }, flight: sim.checkpoint() };
  try {
    writeFlight(KEY, JSON.stringify(saved), fresh);
    return true;
  } catch {
    // An old checkpoint would roll back the orders the player just gave.
    if (!fresh) forgetFlight();
    return false;
  }
}

export function readFlight(link: string | null, fleet: Craft[], env: Env) {
  try {
    const text = sessionStorage.getItem(KEY);
    if (!text) return null;
    const saved: Saved = JSON.parse(text);
    if (saved.version !== 1 || saved.link !== link) return null;
    const { id, config, t0, clock, speed, invitedAt } = saved;
    const sc = SCENARIOS.find(s => s.id === id);
    const levels = link ? NO_LEVELS : saved.levels;
    if (!sc || !Number.isFinite(t0) || !Number.isFinite(new Date(t0 * 1000).getTime()) ||
        !Number.isFinite(clock.epoch) || !Number.isFinite(clock.multiplier) ||
        typeof clock.now !== 'boolean' || typeof clock.paused !== 'boolean' ||
        (link && (typeof invitedAt !== 'number' || !Number.isFinite(new Date(invitedAt).getTime()))) ||
        !Number.isFinite(speed) || speed <= 0 || !UPGRADES.every(u => Number.isInteger(levels[u.id]) &&
          levels[u.id] >= 0 && levels[u.id] <= u.prices.length) ||
        !Number.isInteger(config.altKm) || config.altKm < 400 || config.altKm > 800 ||
        !Number.isInteger(config.incDeg) || config.incDeg < 30 || config.incDeg > 98 ||
        !Array.isArray(config.stations) || !config.stations.length || config.stations.length > stationsFor(sc, levels) ||
        !config.stations.every(k => STATIONS.some(p => p.id === k))) return null;
    // A saved design may have been revised or deleted since launch. Keep
    // its original performance, borrowing the model only if still available.
    const { name, spec } = saved.craft;
    const model = fleet.find(c => c.id === saved.craft.id);
    if (typeof name !== 'string' || typeof saved.craft.id !== 'string' ||
        ![spec.dv, spec.reach, spec.burn, spec.memory, spec.radio, spec.hits].every(Number.isFinite)) return null;
    const craft: Craft = link ? STANDARD : { id: saved.craft.id, name, spec, note: model?.note ?? '', parts: model?.parts ?? [] };
    const rules = craftRules(sc, craft, levels);
    const first = !link && sc === SCENARIOS[0] && saved.first;
    const sim = new Sim(config, t0, env, true, sc, first ? firstFlight(rules) : rules);
    sim.resume(saved.flight);
    return { sim, craft, levels, config, clock, speed, invitedAt };
  } catch {
    // Missing storage or an unreadable flight leaves ordinary planning usable.
    return null;
  }
}
