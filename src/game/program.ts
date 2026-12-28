/**
 * The space program: which satellite flies a mission, what has been bought for
 * it, and what a mission pays. All of it reaches the game one way, as a set of
 * `Rules` for the sim, so what the bars show is what the mission flies.
 *
 * No storage and no rendering here: the stores keep it, the window draws it,
 * and scripts/command-balance.ts flies it.
 */
import { medalFor, rulesFor, type Medal, type Rules, type Scenario } from './sim';
import { PART_BY_ID, analyze, type Part } from '../data/spacecraft';
import { customToPart, type Design } from '../data/design-parts';

/** What a satellite changes from the standard bus. */
export interface Spec {
  /** Propellant, times the mission's. */
  dv: number;
  /** Camera reach, degrees more or less off straight down. */
  reach: number;
  /** Pictures of memory, more or less. */
  memory: number;
  /** Dazzles the camera survives, more or less. */
  hits: number;
  /** What a burn costs, times the usual. */
  burn: number;
  /** Radio: how much lower on the horizon a station can still hear it, degrees. */
  radio: number;
}

export interface Craft {
  id: string;
  name: string;
  /** Distinguishes designs with the same name in the satellite picker. */
  label?: string;
  /** One line: what it is good at and what it gives up. */
  note: string;
  spec: Spec;
  /** Its hardware, for anything that draws it. */
  parts: Part[];
  /** Made by the player in the AI Designer. */
  own?: boolean;
}

const lib = (...ids: string[]) => ids.map((id) => PART_BY_ID[id]).filter((p): p is Part => !!p);
const STANDARD_SPEC: Spec = { dv: 1, reach: 0, memory: 0, hits: 0, burn: 1, radio: 0 };

/** The satellites everyone has. Each beats the standard bus somewhere and pays for it somewhere else. */
export const CRAFT: Craft[] = [
  { id: 'standard', name: 'Standard bus', note: 'Even at everything. What dailies and challenges fly.', spec: STANDARD_SPEC,
    parts: lib('bus-smallsat', 'wing-rigid', 'batt-liion', 'prop-xe-hall', 'adcs-wheels', 'adcs-startracker', 'adcs-gnss', 'pay-dove', 'xband-down', 'ttc-sband', 'avi-computer', 'th-mli') },
  { id: 'long-haul', name: 'Long Haul', note: 'Extra tanks for more burns. A narrower camera.', spec: { dv: 1.3, reach: -4, memory: 0, hits: 0, burn: 1, radio: 0 },
    parts: lib('bus-microgeo', 'wing-rigid', 'batt-liion', 'prop-mono', 'tank-cots', 'adcs-wheels', 'adcs-startracker', 'pay-dove', 'xband-down', 'ttc-sband', 'avi-computer', 'th-mli') },
  { id: 'wide-eye', name: 'Wide Eye', note: 'A big swinging telescope that reaches further. Less propellant, and a delicate sensor.', spec: { dv: 0.85, reach: 5, memory: 0, hits: -1, burn: 1, radio: 0 },
    parts: lib('bus-eo', 'wing-eo', 'batt-liion', 'prop-xe-hall', 'adcs-wheels', 'adcs-startracker', 'adcs-finepoint', 'pay-hires', 'xband-down', 'ttc-sband', 'avi-computer', 'th-radiator', 'th-mli') },
  { id: 'vault', name: 'Vault', note: 'More memory, a tougher sensor and a stronger radio. Heavy, so burns cost more, and a narrower camera.', spec: { dv: 1.1, reach: -3, memory: 2, hits: 1, burn: 1.1, radio: 3 },
    parts: lib('bus-sarmicro', 'wing-micro', 'batt-hicap', 'prop-xe-hall', 'adcs-wheels', 'adcs-startracker', 'pay-dove', 'ka-gateway', 'xband-down', 'ttc-sband', 'avi-computer', 'th-radiator', 'th-mli') },
];
export const STANDARD = CRAFT[0];

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Designer and Command must assemble the same vehicle. The first structure
 * is the assembly datum, so put the heaviest one ahead of any smaller boom.
 * Move only that occurrence, preserving repeated components and the source. */
export function designParts(d: Design): Part[] {
  const own = (Array.isArray(d.customParts) ? d.customParts : []).filter((c) => c && typeof c === 'object').map((c) => customToPart(c) as unknown as Part);
  const parts = [...lib(...(Array.isArray(d.libraryParts) ? d.libraryParts : [])), ...own];
  let bus = -1;
  for (const [i, part] of parts.entries()) {
    if (part.cat === 'STRUCTURE' && (bus < 0 || part.mass > parts[bus].mass)) bus = i;
  }
  if (bus > 0) parts.unshift(...parts.splice(bus, 1));
  return parts;
}

/**
 * What a player's own design flies like, from its parts and its budgets. Each
 * quality is scored from -1 to 1 against an ordinary small satellite, and the
 * scores are then shifted so they add up to about what a ready-made design's do:
 * whatever a design is best at, it pays for elsewhere.
 */
export function specFor(parts: Part[]): Spec {
  const clean = parts.map((p) => ({ ...p, mass: Math.max(0, num(p.mass)), power: num(p.power), prop: Math.max(0, num(p.prop)), isp: Math.max(0, num(p.isp)), thrust: Math.max(0, num(p.thrust)) }));
  const a = analyze(clean);
  const of = (cat: string) => clean.filter((p) => p.cat === cat);
  const massOf = (ps: Part[]) => ps.reduce((n, p) => n + p.mass, 0);
  const lg = (v: number, mid: number, per: number) => clamp(Math.log2(Math.max(v, mid / 1e3) / mid) / per, -1, 1);
  const eyes = clean.filter((p) => p.geom?.kind === 'telescope' || (p.cat === 'PAYLOAD' && /camera|imag|telescope|optic|sar\b|radar/i.test(`${p.name} ${p.spec}`)));
  const s = {
    // Metres a second its own propulsion makes; the usual electric smallsat has several hundred.
    dv: lg(a.dv, 500, 2.5),
    // How big its best instrument is, and whether it can hold it still.
    reach: eyes.length ? clamp(lg(Math.max(...eyes.map((p) => p.mass)), 25, 6) + (num(a.pointing) >= 4 ? 0.25 : 0), -1, 1) : -1,
    // Computers and high-rate radios.
    memory: clamp(lg(massOf(of('AVIONICS')) + massOf(of('BACKHAUL')) + massOf(of('OPTICAL')), 25, 2.5), -1, 1),
    // Thermal protection and structure around the sensor.
    hits: lg(massOf(of('THERMAL')) + massOf(of('BRIGHTNESS')) + 0.1 * massOf(of('STRUCTURE')), 14, 2),
    // A light satellite is cheap to move.
    burn: -lg(a.mass, 300, 3),
  };
  const keys = Object.keys(s) as (keyof typeof s)[];
  // No design may add up to much more, or much less, than the ready-made ones.
  const LIMIT = 0.5;
  for (let i = 0; i < 8; i++) {
    const sum = keys.reduce((n, k) => n + s[k], 0), off = sum - clamp(sum, -LIMIT, LIMIT);
    if (Math.abs(off) <= 0.01) break;
    const free = keys.filter((k) => (off > 0 ? s[k] > -1 : s[k] < 1));
    for (const k of free) s[k] = clamp(s[k] - off / free.length, -1, 1);
  }
  const up = (v: number, hi: number, lo: number) => v * (v > 0 ? hi : lo);
  return {
    dv: Math.round((1 + up(s.dv, 0.3, 0.15)) * 20) / 20,
    reach: Math.round(up(s.reach, 5, 5)),
    memory: Math.round(up(s.memory, 2, 1)),
    hits: Math.round(up(s.hits, 1, 1)),
    burn: Math.round((1 - up(s.burn, 0.15, 0.15)) * 20) / 20,
    radio: Math.round(up(s.memory, 3, 1)),
  };
}

/** What an own design is known for, against the standard bus. */
function specNote(x: Spec): string {
  const good: string[] = [], bad: string[] = [];
  const say = (v: number, more: string, less: string) => { if (v > 0) good.push(more); else if (v < 0) bad.push(less); };
  say(x.dv - 1, 'more propellant', 'less propellant');
  say(x.reach, 'a wider camera', 'a narrower camera');
  say(x.memory, 'more memory', 'less memory');
  say(x.hits, 'a tougher sensor', 'a delicate sensor');
  say(1 - x.burn, 'cheaper burns', 'dearer burns');
  const list = (a: string[]) => a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;
  const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
  if (!good.length && !bad.length) return 'Your design. It flies like the standard bus.';
  return [good.length ? `${cap(list(good))}.` : '', bad.length ? `${cap(list(bad))}.` : ''].filter(Boolean).join(' ');
}

/** The id a design keeps through revisions, which are saved under its name. */
export const ownId = (name: string) => `own:${name}`;

/** A saved AI design as a satellite the game can fly, or null if it cannot be read. */
export function craftFromDesign(d: Design): Craft | null {
  try {
    const parts = designParts(d);
    if (!parts.length) return null;
    const spec = specFor(parts);
    return { id: ownId(d.name), name: d.name, note: specNote(spec), spec, parts, own: true };
  } catch { return null; }
}

/* ------------------------------------------------------------- upgrades --- */

export type UpgradeId = 'propellant' | 'optics' | 'memory' | 'armour' | 'burns' | 'station';
export type Levels = Record<UpgradeId, number>;
export interface Upgrade {
  id: UpgradeId;
  name: string;
  /** The unit its button shows after the number. */
  unit: string;
  /** What each level adds, and its price in millions. The first propellant tank is a whole burn, so the first buy is felt. */
  adds: number[];
  prices: number[];
}

export const UPGRADES: Upgrade[] = [
  { id: 'propellant', name: 'Propellant', unit: ' m/s', adds: [14, 7, 7], prices: [30, 85, 130] },
  { id: 'optics', name: 'Camera reach', unit: '°', adds: [2, 1, 1], prices: [40, 75, 120] },
  { id: 'memory', name: 'Memory', unit: '', adds: [1, 1], prices: [45, 100] },
  { id: 'armour', name: 'Sensor armour', unit: '', adds: [1, 1], prices: [60, 110] },
  { id: 'burns', name: 'Burn cost', unit: ' m/s', adds: [-1, -1], prices: [50, 110] },
  { id: 'station', name: 'Ground stations', unit: '', adds: [1], prices: [150] },
];
const BY_ID = Object.fromEntries(UPGRADES.map((u) => [u.id, u])) as Record<UpgradeId, Upgrade>;
/** What the levels bought add up to. */
const added = (id: UpgradeId, levels: Levels) => BY_ID[id].adds.slice(0, levels[id]).reduce((n, v) => n + v, 0);
/** What a degree of camera reach adds to how far off a rendezvous takes hold, degrees. */
const DOCK_PER_REACH = 0.02;
/** What the next level adds, as its button says it: +14 m/s. On a rendezvous the camera is a docking camera, and says what it adds there. */
export function nextStep(u: Upgrade, levels: Levels, docking = false): string {
  const v = u.adds[levels[u.id]] ?? 0;
  if (docking && u.id === 'optics') return `+${(v * DOCK_PER_REACH).toFixed(2)}°`;
  return `${v < 0 ? '−' : '+'}${Math.abs(v)}${u.unit}`;
}
export const NO_LEVELS: Levels = { propellant: 0, optics: 0, memory: 0, armour: 0, burns: 0, station: 0 };
export const FULL_LEVELS = Object.fromEntries(UPGRADES.map((u) => [u.id, u.prices.length])) as Levels;

/** The price of the next level, or null at the top. */
export const nextPrice = (u: Upgrade, levels: Levels): number | null => u.prices[levels[u.id]] ?? null;

/** The rules a mission is flown by with this satellite and these upgrades. */
export function craftRules(sc: Scenario, craft: Craft = STANDARD, levels: Levels = NO_LEVELS): Rules {
  const r = rulesFor(sc), x = craft.spec;
  const reach = x.reach + added('optics', levels);
  const burnDv = Math.max(8, Math.round(r.burnDv * x.burn) + added('burns', levels));
  return {
    ...r,
    startDv: Math.round(r.startDv * x.dv) + added('propellant', levels),
    burnDv,
    trimDv: Math.max(r.trimDv, Math.round((r.trimDv * burnDv) / r.burnDv)),
    offNadirDeg: r.offNadirDeg + reach,
    // The same camera guides a rendezvous: one that sees further takes hold from further off.
    dockDeg: Math.round((r.dockDeg + DOCK_PER_REACH * reach) * 100) / 100,
    memory: Math.max(1, r.memory + x.memory + added('memory', levels)),
    sensorHits: Math.max(1, r.sensorHits + x.hits + added('armour', levels)),
    maskDeg: r.maskDeg - x.radio,
  };
}

/**
 * Until a player's first win, First watch goes a little easier: OBJECT A has
 * propellant for one chase, so doing what the window says wins at any hour
 * (scripts/command-first-flight.ts). Dailies and links always fly the full rules.
 */
export const firstFlight = (r: Rules): Rules => ({ ...r, chases: 1 });

/** Ground stations a mission allows. A mission about having few of them stays that way. */
export const stationsFor = (sc: Scenario, levels: Levels = NO_LEVELS) => sc.stations ?? 2 + added('station', levels);

/* -------------------------------------------------------------- funding --- */

/** What a mission earned, in millions: the sum, and each reason for it. */
export interface Earned { total: number; lines: { what: string; pay: number }[] }

/** What winning a mission for the first time pays, before any medal. */
export const missionPay = (sc: Scenario) => sc.pay ?? 40 + 5 * sc.level;
const MEDAL_PAY: Record<Medal, number> = { gold: 20, silver: 10, bronze: 0 };
/** The first daily win of each day pays this on top. */
export const DAILY_PAY = 30;

/** What a win pays: full the first time, half after, more for a medal. */
export function winPay(sc: Scenario, seconds: number, first: boolean): Earned {
  const medal = medalFor(sc, seconds);
  const lines = [{ what: first ? 'First win' : 'Win', pay: first ? missionPay(sc) : Math.round(missionPay(sc) / 2) }];
  if (MEDAL_PAY[medal]) lines.push({ what: `${medal === 'gold' ? 'Gold' : 'Silver'} medal`, pay: MEDAL_PAY[medal] });
  return total(lines);
}

/** A loss still pays a little for what came down, so a hard mission is never a dead end. */
export function lossPay(home: number): Earned {
  return total(home > 0 ? [{ what: `${home} ${home === 1 ? 'target' : 'targets'} home`, pay: 4 * home }] : []);
}
/** A flagship that is lost still pays for how far it got. */
export const flagshipLossPay = (milestones: number): Earned => total(milestones > 0 ? [{ what: `${milestones} of 6 milestones`, pay: 10 * milestones }] : []);
export const total = (lines: Earned['lines']): Earned => ({ total: lines.reduce((n, l) => n + l.pay, 0), lines });

/** What a player who won missions before there was funding starts with: what those wins and dailies would have paid. */
export function backPay(wins: Record<string, number>, scenarios: Scenario[], dailies: number): number {
  return scenarios.reduce((n, sc) => (Number.isFinite(wins[sc.id]) ? n + winPay(sc, wins[sc.id], true).total : n), 0) + DAILY_PAY * dailies;
}

/* ---------------------------------------------------------------- stats --- */

export interface Stat {
  /** The upgrade that improves it. */
  id: UpgradeId;
  label: string;
  value: string;
  /** How long its bar is, 0 to 1; longer is always better. */
  bar: number;
  /** Where the standard bus sits on the same bar. */
  standard: number;
}

/** A satellite's qualities on a mission, as the window's bars show them. Only what the mission uses. */
export function statsFor(sc: Scenario, r: Rules, stations: number): Stat[] {
  const b = rulesFor(sc), rv = sc.kind === 'rendezvous';
  const bar = (v: number, lo: number, hi: number) => clamp((v - lo) / (hi - lo), 0.04, 1);
  const stat = (id: UpgradeId, label: string, value: string, v: number, std: number, lo: number, hi: number): Stat => ({ id, label, value, bar: bar(v, lo, hi), standard: bar(std, lo, hi) });
  const burns = Math.floor(r.startDv / r.burnDv);
  return [
    stat('propellant', 'Propellant', `${r.startDv} m/s, ${burns} burns`, r.startDv, b.startDv, 0, b.startDv * 1.3 + 28),
    stat('burns', 'Burn cost', `${r.burnDv} m/s`, -r.burnDv, -b.burnDv, -18, -10),
    rv ? stat('optics', 'Docking camera', `holds at ${r.dockDeg.toFixed(2)}°`, r.dockDeg, b.dockDeg, 0.2, 0.58)
      : stat('optics', 'Camera reach', `${r.offNadirDeg}° off centre`, r.offNadirDeg, b.offNadirDeg, 38, 59),
    ...(rv ? [] : [
      stat('memory', 'Memory', `${r.memory} ${r.memory === 1 ? 'picture' : 'pictures'}`, r.memory, b.memory, 0, b.memory + 4),
      stat('armour', 'Sensor armour', `${r.sensorHits} ${r.sensorHits === 1 ? 'dazzle' : 'dazzles'}`, r.sensorHits, b.sensorHits, 0, b.sensorHits + 3),
    ]),
    ...(sc.stations ? [] : [stat('station', 'Ground stations', `${stations}`, stations, 2, 0, 3)]),
  ];
}
