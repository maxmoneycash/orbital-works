/**
 * Command: the game's rules, with no rendering and no imports, so it runs the
 * same in the app, in a forecast and in a Node check.
 *
 * The board is the real Earth. Orbits are near-circular and flown by SGP4,
 * the propagator the tracker runs on every catalogued satellite, from element
 * sets the game writes itself; so the game's satellites are ordinary entries
 * in the tracker's catalogue and sit exactly where the rules say they are.
 * Ground stations and sites turn with the planet; a satellite can only be
 * given orders, and can only send pictures home, while one of its stations
 * sees it. The same rule binds the other side.
 */
import { json2satrec, sgp4, type SatRec } from 'satellite.js';

const RE = 6371.0;
/** Equatorial radius the catalogue uses for heights, km. */
const RE_EQ = 6378.137;
const MU = 398600.4418;
const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;

export interface Vec { x: number; y: number; z: number }
export interface Place { id: string; name: string; lat: number; lon: number; note?: string }
/** A near-circular orbit's mean elements at t0: height, tilt, where it crosses the equator going north, and where along it the satellite was. */
export interface Orbit { altKm: number; incDeg: number; raanDeg: number; u0Deg: number; t0: number }

/** Real ground-station sites the player can lease. */
export const STATIONS: Place[] = [
  { id: 'svalbard', name: 'Svalbard', lat: 78.23, lon: 15.39, note: 'Arctic' },
  { id: 'inuvik', name: 'Inuvik', lat: 68.32, lon: -133.55, note: 'Arctic Canada' },
  { id: 'hawaii', name: 'South Point', lat: 19.01, lon: -155.66, note: 'Hawaii' },
  { id: 'hartebeesthoek', name: 'Hartebeesthoek', lat: -25.89, lon: 27.69, note: 'South Africa' },
  { id: 'awarua', name: 'Awarua', lat: -46.53, lon: 168.38, note: 'New Zealand' },
  { id: 'punta', name: 'Punta Arenas', lat: -53.0, lon: -70.85, note: 'Southern Chile' },
];

/** The other side's sites: sea platforms and ice camps, far from any coast. */
export const SITES: Place[] = [
  { id: 'tern', name: 'Tern', lat: 2.0, lon: -150.0, note: 'Platform, central Pacific' },
  { id: 'gannet', name: 'Gannet', lat: -15.0, lon: 75.0, note: 'Platform, Indian Ocean' },
  { id: 'petrel', name: 'Petrel', lat: -35.0, lon: -20.0, note: 'Platform, South Atlantic' },
  { id: 'shearwater', name: 'Shearwater', lat: 40.0, lon: 170.0, note: 'Platform, North Pacific' },
  { id: 'auk', name: 'Auk', lat: 50.0, lon: -35.0, note: 'Platform, North Atlantic' },
  { id: 'skua', name: 'Skua', lat: -75.0, lon: 100.0, note: 'Ice station, Antarctica' },
  { id: 'fulmar', name: 'Fulmar', lat: 82.0, lon: -150.0, note: 'Ice camp, Arctic Ocean' },
];

/** The other side's control ships. Its inspector takes orders only over these. */
export const HOSTILE_STATIONS: Place[] = [
  { id: 'ship-a', name: 'Control ship Rook', lat: 10.0, lon: 62.0 },
  { id: 'ship-b', name: 'Control ship Jackdaw', lat: -28.0, lon: -105.0 },
];

export const RULES = {
  /** A station sees a satellite once it is this high above the horizon. */
  maskDeg: 10,
  /** The same for the other side's control ships and what they talk to. Your radio changes only yours. */
  shipMaskDeg: 10,
  /** The camera can swing this far off straight down. */
  offNadirDeg: 50,
  /** A site is lit enough to photograph when the Sun is this high there. */
  sunDeg: 5,
  /** Pictures the satellite can hold until its next contact. */
  memory: 2,
  /** Sites to bring home to win. */
  goal: 4,
  /** Mission length, hours. */
  hours: 36,
  /** Height change per burn, km, and what it costs. */
  burnKm: 25,
  burnDv: 14,
  startDv: 70,
  minAlt: 350,
  maxAlt: 900,
  /** Dazzling works inside this range, km; three hits finish the camera. */
  dazzleKm: 60,
  sensorHits: 3,
  /** The inspector: how far behind it appears, how far off your height it flies to close, how near it parks. */
  spawnGapDeg: 9,
  chaseKm: 60,
  parkDeg: 0.22,
  /** Times it can chase you again after you move. */
  chases: 2,
  /** A trim burn: a small height change for the last stretch of a rendezvous. */
  trimKm: 5,
  trimDv: 3,
  /** With a module aboard every burn costs this many times as much. */
  carry: 2,
  /** Alongside: this close along the orbit, at the same height, completes a rendezvous. */
  dockDeg: 0.4,
} as const;

export type Rules = { [K in keyof typeof RULES]: number };

/** One mission: what changes from the rules, and who is hunting how early. */
export interface Scenario {
  id: string;
  name: string;
  /** Career level that unlocks it. */
  level: number;
  /** Missions that must be won first, as well. */
  wins?: number;
  brief: string;
  rules?: Partial<Rules>;
  /** Ground stations the player may lease. */
  stations?: number;
  /** When the inspector appears: after the first pictures come down, or at the first contact. */
  spawn?: 'downlink' | 'contact';
  /** The other side's control ships, if not the usual two. */
  ships?: Place[];
  /** Imaging (the default) or rendezvous: meet the targets in your own plane, one after another. */
  kind?: 'image' | 'rendezvous' | 'flagship';
  /** The flagship: years at L2 that take gold and silver. A longer stay is a better flight, where the other missions count hours down. */
  years?: [number, number];
  /** What a first win pays, if not by its level, in millions. */
  pay?: number;
  /** Rendezvous: the plane everyone shares, degrees. */
  incDeg?: number;
  /** Rendezvous: what to meet, in order, placed at launch relative to you. */
  targets?: RendezvousTarget[];
  /** Rendezvous: times the target burns away when its control ships see you closing. */
  evade?: number;
  /** Jamming ships: while one sees your satellite, orders cannot reach it. */
  jammers?: Place[];
  /** Hours to win inside for gold and for silver; any win is bronze. Set from the balance bots' win times (about their fastest quarter, and their median). */
  medals?: [number, number];
}

/** A mission's rules on the standard bus, with nothing bought. */
export const rulesFor = (sc: Scenario): Rules => ({ ...RULES, ...sc.rules });

export type Medal = 'gold' | 'silver' | 'bronze';
/** The medal a win in so many seconds earns on a mission; on the flagship, a win worth so many years. */
export function medalFor(sc: Scenario, seconds: number): Medal {
  if (sc.years) return seconds >= sc.years[0] ? 'gold' : seconds >= sc.years[1] ? 'silver' : 'bronze';
  const [gold, silver] = sc.medals ?? [Infinity, Infinity];
  return seconds <= gold * 3600 ? 'gold' : seconds <= silver * 3600 ? 'silver' : 'bronze';
}

/** An evading target runs when you are this close along the orbit and closing. */
const EVADE_DEG = 12;

export interface RendezvousTarget {
  id: string;
  name: string;
  norad: number;
  /** How far ahead of you along the orbit it is at launch, degrees (negative: behind). */
  aheadDeg: number;
  altKm: number;
}

/** Two more control ships, for a side that means it. */
const MORE_SHIPS: Place[] = [
  { id: 'ship-c', name: 'Control ship Kestrel', lat: 38.0, lon: -42.0 },
  { id: 'ship-d', name: 'Control ship Magpie', lat: 12.0, lon: 142.0 },
];

export const SCENARIOS: Scenario[] = [
  { id: 'first-watch', medals: [14, 19], name: 'First watch', level: 1,
    brief: 'Photograph 4 of the 7 targets and bring the pictures home within 36 h. Orders go up and pictures come down only while one of your stations sees LOOKOUT-1.' },
  { id: 'refuel', medals: [8, 12], name: 'Refuel', level: 2, kind: 'rendezvous', incDeg: 82, rules: { hours: 24, startDv: 70 },
    targets: [{ id: 'depot', name: 'DEPOT-1', norad: 99003, aheadDeg: 30, altKm: 575 }],
    brief: 'DEPOT-1 is 30° ahead of you in your own plane, at 575 km. Get alongside it within 24 h: lower is faster, so drop below it to catch up, then climb to stop beside it.' },
  { id: 'short-notice', medals: [10, 13.5], name: 'Short notice', level: 3, spawn: 'contact', rules: { hours: 16, goal: 3, startDv: 56 },
    brief: '3 targets in 16 h. OBJECT A is already up: it starts hunting at your first contact, before you have a picture.' },
  { id: 'assembly', medals: [14, 18], name: 'Assembly', level: 4, kind: 'rendezvous', incDeg: 82, rules: { hours: 36, startDv: 126 },
    targets: [
      { id: 'module', name: 'MODULE-A', norad: 99004, aheadDeg: 25, altKm: 525 },
      { id: 'core', name: 'CORE', norad: 99005, aheadDeg: 60, altKm: 575 },
    ],
    brief: 'Collect MODULE-A, 25° ahead at 525 km, then bring it to CORE, 60° ahead at 575 km, within 36 h. With the module aboard every burn costs twice as much.' },
  { id: 'lone-station', medals: [15, 19], name: 'Lone station', level: 5, stations: 1, rules: { memory: 3 },
    brief: 'One ground station, and room for one more picture than usual. Bring 4 targets home within 36 h.' },
  { id: 'intercept', medals: [11.5, 17], name: 'Intercept', level: 6, kind: 'rendezvous', incDeg: 82, stations: 2, evade: 4, ships: [...HOSTILE_STATIONS, ...MORE_SHIPS], rules: { hours: 18, startDv: 112 },
    targets: [{ id: 'object-b', name: 'OBJECT B', norad: 99006, aheadDeg: 40, altKm: 550 }],
    brief: 'OBJECT B, their reconnaissance satellite, is 40° ahead at 550 km. Get alongside it within 18 h, with two stations at most. Four control ships watch it: when one sees you closing it burns away, four times at most.' },
  { id: 'hunted', medals: [14.5, 19], name: 'Hunted', level: 7, stations: 2, spawn: 'contact', ships: [...HOSTILE_STATIONS, ...MORE_SHIPS], rules: { chases: 9, sensorHits: 2, startDv: 70 },
    brief: 'Two stations at most, and four control ships, so it hears new orders often. It hunts from your first contact, and this camera stands one dazzle fewer. Bring 4 home within 36 h.' },
  { id: 'blackout', medals: [14, 23], name: 'Blackout', level: 8, rules: { chases: 4, hours: 28 },
    jammers: [{ id: 'kite', name: 'Jammer Kite', lat: 71.0, lon: 4.0 }, { id: 'shrike', name: 'Jammer Shrike', lat: -58.0, lon: -62.0 }],
    brief: 'First watch in 28 h, with two jamming ships, one off Norway and one in the Drake Passage. While either sees LOOKOUT-1 your orders cannot reach it, so time your burns and choose your stations with them in mind.' },
];

/**
 * The finale. It is flown by its own rules (roman.ts), on Roman itself, so it
 * stands apart from the missions LOOKOUT-1 flies: no build, no daily, no
 * challenge link.
 */
export const FLAGSHIP: Scenario = {
  id: 'roman-l2', name: 'Roman', level: 9, wins: 5, kind: 'flagship', years: [10, 7], pay: 200,
  brief: 'The flagship. Fly NASA’s Roman Space Telescope 1.5 million km to L2 and take its first picture.',
};
/** Everything on the mission list. */
export const MISSIONS: Scenario[] = [...SCENARIOS, FLAGSHIP];

export type Tone = 'info' | 'good' | 'bad' | 'quiet';
export interface LogEntry { t: number; text: string; tone: Tone }
export type OrderKind = 'raise' | 'lower' | 'trim-up' | 'trim-down' | 'shutter-close' | 'shutter-open';
export interface Order { kind: OrderKind; issued: number }
export type SiteState = 'open' | 'stored' | 'home';
export type InspectorMode = 'dormant' | 'chase' | 'shadow' | 'dry';
export type Outcome = 'won' | 'lost-sensor' | 'lost-time' | null;

export interface Env {
  /** Greenwich sidereal angle at a Unix time, radians. */
  gmst: (unix: number) => number;
  /** Unit vector to the Sun in the inertial frame at a Unix time. */
  sun: (unix: number) => Vec;
}

/** Good to a degree or so: enough for a check outside the app, which supplies its own. */
export const defaultEnv: Env = {
  gmst: (unix) => {
    const d = unix / 86400 - 10957.5; // days from J2000
    return (((280.46061837 + 360.98564736629 * d) % 360 + 360) % 360) * D2R;
  },
  sun: (unix) => {
    const d = unix / 86400 - 10957.5;
    const g = (357.529 + 0.98560028 * d) * D2R;
    const L = (280.459 + 0.98564736 * d + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * D2R;
    const e = 23.439 * D2R;
    return { x: Math.cos(L), y: Math.cos(e) * Math.sin(L), z: Math.sin(e) * Math.sin(L) };
  },
};

export const meanMotion = (altKm: number) => Math.sqrt(MU / Math.pow(RE_EQ + altKm, 3));
export const periodMin = (altKm: number) => (2 * Math.PI) / meanMotion(altKm) / 60;
const wrap180 = (deg: number) => ((deg + 180) % 360 + 360) % 360 - 180;
const wrap360 = (deg: number) => ((deg % 360) + 360) % 360;

/** The element set for an orbit, as an OMM record: what the catalogue loads, and what SGP4 flies. */
export function orbitOmm(o: Orbit, name: string, norad: number): Record<string, unknown> {
  return {
    OBJECT_NAME: name,
    OBJECT_ID: `2026-${String(norad % 1000).padStart(3, '0')}A`,
    EPOCH: new Date(Math.round(o.t0 * 1000)).toISOString(),
    MEAN_MOTION: (meanMotion(o.altKm) * 86400) / (2 * Math.PI),
    ECCENTRICITY: 0.0001,
    INCLINATION: o.incDeg,
    RA_OF_ASC_NODE: wrap360(o.raanDeg),
    ARG_OF_PERICENTER: 0,
    MEAN_ANOMALY: wrap360(o.u0Deg),
    EPHEMERIS_TYPE: 0,
    CLASSIFICATION_TYPE: 'U',
    NORAD_CAT_ID: norad,
    ELEMENT_SET_NO: 999,
    REV_AT_EPOCH: 0,
    BSTAR: 0,
    MEAN_MOTION_DOT: 0,
    MEAN_MOTION_DDOT: 0,
  };
}

/** Each orbit's SGP4 record and its secular rates, deg/s: how fast it runs along, and how fast its plane turns. */
interface Flown { rec: SatRec; epoch: number; uRate: number; nodeRate: number }
const flown = new WeakMap<Orbit, Flown>();
function fly(o: Orbit): Flown {
  let f = flown.get(o);
  if (!f) {
    const omm = orbitOmm(o, 'orbit', 99999);
    const rec = json2satrec(omm as never) as SatRec & { mdot: number; argpdot: number; nodedot: number };
    // SGP4's rates are radians a minute.
    f = { rec, epoch: Date.parse(omm.EPOCH as string) / 1000, uRate: ((rec.mdot + rec.argpdot) * R2D) / 60, nodeRate: (rec.nodedot * R2D) / 60 };
    flown.set(o, f);
  }
  return f;
}

/** Where along its orbit the satellite is, degrees from the northbound equator crossing (mean, unwrapped). */
export function phaseDeg(o: Orbit, t: number) { return o.u0Deg + fly(o).uRate * (t - o.t0); }
/** How fast it runs along its orbit, degrees a second. */
export const phaseRate = (o: Orbit) => fly(o).uRate;
/** Where the orbit crosses the equator going north at time t, degrees. */
export function raanDeg(o: Orbit, t: number) { return o.raanDeg + fly(o).nodeRate * (t - o.t0); }

/** The same path from time t on, with some elements changed: a burn, or a new chase. */
export function reanchor(o: Orbit, t: number, patch: Partial<Orbit> = {}): Orbit {
  return { ...o, raanDeg: wrap360(raanDeg(o, t)), u0Deg: wrap360(phaseDeg(o, t)), t0: t, ...patch };
}

export function orbitPos(o: Orbit, t: number, out: Vec = { x: 0, y: 0, z: 0 }): Vec {
  const f = fly(o);
  const r = sgp4(f.rec, (t - f.epoch) / 60);
  const p = r && typeof r.position === 'object' ? r.position : null;
  if (p) { out.x = p.x; out.y = p.y; out.z = p.z; return out; }
  // SGP4 refused (it should not, for these orbits): fall back to the circle.
  const u = phaseDeg(o, t) * D2R, i = o.incDeg * D2R, O = raanDeg(o, t) * D2R, a = RE_EQ + o.altKm;
  const cu = Math.cos(u), su = Math.sin(u), cO = Math.cos(O), sO = Math.sin(O), ci = Math.cos(i), si = Math.sin(i);
  out.x = a * (cO * cu - sO * su * ci);
  out.y = a * (sO * cu + cO * su * ci);
  out.z = a * (su * si);
  return out;
}

export function groundPos(p: Place, gmst: number, out: Vec = { x: 0, y: 0, z: 0 }): Vec {
  const th = gmst + p.lon * D2R, cl = Math.cos(p.lat * D2R);
  out.x = RE * cl * Math.cos(th);
  out.y = RE * cl * Math.sin(th);
  out.z = RE * Math.sin(p.lat * D2R);
  return out;
}

/** Height of a satellite above a place's horizon, degrees. */
export function elevationDeg(sat: Vec, g: Vec) {
  const dx = sat.x - g.x, dy = sat.y - g.y, dz = sat.z - g.z;
  const d = Math.hypot(dx, dy, dz);
  return Math.asin((dx * g.x + dy * g.y + dz * g.z) / (d * RE)) * R2D;
}

/** How far off straight down the satellite must look to see a place, degrees; 180 when the Earth is in the way. */
export function offNadirDeg(sat: Vec, g: Vec) {
  const dx = g.x - sat.x, dy = g.y - sat.y, dz = g.z - sat.z;
  // The place must have the satellite above its own horizon, or the line of sight runs through the planet.
  if (-(dx * g.x + dy * g.y + dz * g.z) <= 0) return 180;
  const d = Math.hypot(dx, dy, dz), s = Math.hypot(sat.x, sat.y, sat.z);
  return Math.acos(Math.min(1, -(dx * sat.x + dy * sat.y + dz * sat.z) / (d * s))) * R2D;
}

export const sunElevationDeg = (g: Vec, sun: Vec) => Math.asin((g.x * sun.x + g.y * sun.y + g.z * sun.z) / RE) * R2D;
export const rangeKm = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** The launch plane: crossing the equator southbound at about 10:30 local, so the day side is well lit. */
export function launchOrbit(altKm: number, incDeg: number, t0: number, env: Env): Orbit {
  const s = env.sun(t0);
  const ra = Math.atan2(s.y, s.x) * R2D;
  return { altKm, incDeg, raanDeg: ((ra + 157.5) % 360 + 360) % 360, u0Deg: 0, t0 };
}

export interface Config { altKm: number; incDeg: number; stations: string[] }

/**
 * A rendezvous plan: the orders to send at the next contact, and where they lead.
 * `match`: take the target's height now and be alongside. `arrive`: sit at
 * `altKm` until the gap closes at a later contact, then match there.
 * `approach`: no arrival in sight yet; close as fast as the propellant allows.
 */
export interface RvPlan {
  kind: 'match' | 'arrive' | 'approach';
  at: number;
  station: string;
  altKm: number;
  arriveAt: number | null;
  arriveStation: string | null;
  dv: number;
}

/** One course from here: stay, or burn at the next contact, and how the pictures go if nobody interferes. */
export interface Course {
  altKm: number;
  /** Propellant it costs. */
  dv: number;
  /** Targets home by the end. */
  home: number;
  /** When the last one needed is home, or null if it never is. */
  at: number | null;
  /** The next target it photographs. */
  next: { name: string; at: number } | null;
  /** When this was worked out. */
  asOf: number;
}

/** The burns that take a height to another: full burns, then trims. */
export function burnsBetween(fromKm: number, toKm: number, r: Pick<Rules, 'burnKm' | 'trimKm'> = RULES): { kind: 'raise' | 'lower' | 'trim-up' | 'trim-down'; n: number }[] {
  const d = toKm - fromKm, up = d > 0, k = Math.abs(d);
  const big = Math.floor((k + 1e-6) / r.burnKm), small = Math.round((k - big * r.burnKm) / r.trimKm);
  const out: { kind: 'raise' | 'lower' | 'trim-up' | 'trim-down'; n: number }[] = [];
  if (big) out.push({ kind: up ? 'raise' : 'lower', n: big });
  if (small) out.push({ kind: up ? 'trim-up' : 'trim-down', n: small });
  return out;
}

/** How fast an orbit at a given height runs along, deg/s: cached, since the planner asks a lot. */
const rateCache = new Map<string, number>();
function rateAt(o: Orbit, altKm: number) {
  const key = `${o.incDeg}|${altKm}`;
  let v = rateCache.get(key);
  if (v == null) { v = phaseRate({ ...o, altKm }); rateCache.set(key, v); }
  return v;
}

/** A rendezvous target's orbit: your plane, its height, some way ahead of (or behind) you at launch. */
export function targetOrbit(you: Orbit, x: RendezvousTarget): Orbit {
  return { ...you, altKm: x.altKm, u0Deg: wrap360(you.u0Deg + x.aheadDeg) };
}

/** A stretch of time something is in view, or the moment a picture can be taken. */
export interface Window { kind: 'contact' | 'site' | 'hostile'; id: string; name: string; start: number; end: number }

export class Sim {
  readonly env: Env;
  /** This mission's rules. */
  readonly r: Rules;
  readonly scenario: Scenario;
  /** The control ships the inspector takes orders over. */
  readonly ships: Place[];
  /** Jamming ships, if any, and the one that sees your satellite now. */
  readonly jammers: Place[];
  jammedBy: Place | null = null;
  readonly t0: number;
  readonly deadline: number;
  readonly stations: Place[];
  t: number;
  orbit: Orbit;
  dv: number;
  shutterOpen = true;
  hits = 0;
  stored: string[] = [];
  sites: Record<string, SiteState> = {};
  orders: Order[] = [];
  /** The station in view now, if any. */
  contact: Place | null = null;
  /** The site under the camera now, if any (for drawing). */
  imaging: Place | null = null;
  imagingUntil = 0;
  /** Pictures taken so far. Unlike `imaging`, which lasts 90 s, it cannot be missed by a fast clock. */
  shots = 0;
  log: LogEntry[] = [];
  outcome: Outcome = null;
  /** Counts up whenever an orbit changes, so forecasts know to refresh. */
  rev = 0;
  /** Set when something happens that the player should stop and read. */
  alert = 0;

  inspector: {
    mode: InspectorMode; orbit: Orbit; targetAlt: number; chasesLeft: number; retask: boolean;
    contact: Place | null; seen: number; rangeKm: number; closing: boolean;
  };
  threat: boolean;

  /** A rendezvous mission: which target is next, where its orbit is, how far it is, and whether you carry the last one. */
  rv: { idx: number; orbits: Orbit[]; rangeKm: number; gapDeg: number; carrying: boolean; evades: number; lastEvade: number } | null = null;

  private inRange: Record<string, boolean> = {};
  private pTgt: Vec = { x: 0, y: 0, z: 0 };
  private pSat: Vec = { x: 0, y: 0, z: 0 };
  private pIns: Vec = { x: 0, y: 0, z: 0 };
  private g: Vec = { x: 0, y: 0, z: 0 };

  constructor(cfg: Config, t0: number, env: Env = defaultEnv, threat = true, scenario: Scenario = SCENARIOS[0], rules: Rules = rulesFor(scenario)) {
    this.env = env;
    this.scenario = scenario;
    this.r = rules;
    this.ships = scenario.ships ?? HOSTILE_STATIONS;
    this.jammers = scenario.jammers ?? [];
    this.dv = this.r.startDv;
    this.t0 = this.t = t0;
    this.deadline = t0 + this.r.hours * 3600;
    this.stations = STATIONS.filter((s) => cfg.stations.includes(s.id));
    this.orbit = launchOrbit(cfg.altKm, scenario.kind === 'rendezvous' ? scenario.incDeg ?? cfg.incDeg : cfg.incDeg, t0, env);
    for (const s of SITES) { this.sites[s.id] = 'open'; this.inRange[s.id] = false; }
    this.threat = threat && scenario.kind !== 'rendezvous';
    if (scenario.kind === 'rendezvous' && scenario.targets?.length) {
      this.rv = { idx: 0, orbits: scenario.targets.map((x) => targetOrbit(this.orbit, x)), rangeKm: Infinity, gapDeg: 0, carrying: false, evades: scenario.evade ?? 0, lastEvade: -Infinity };
    }
    this.inspector = {
      mode: 'dormant', orbit: { ...this.orbit }, targetAlt: cfg.altKm, chasesLeft: this.r.chases, retask: false,
      contact: null, seen: 0, rangeKm: Infinity, closing: false,
    };
    orbitPos(this.orbit, t0, this.pSat);
    if (this.rv) { this.measureTarget(t0); this.say(`LOOKOUT-1 is in orbit, ${Math.round(this.rv.rangeKm).toLocaleString('en-US')} km from ${scenario.targets![0].name}. Catch it within ${this.r.hours} hours.`, 'info'); }
    else this.say(`LOOKOUT-1 is in orbit. Photograph ${this.r.goal} of the ${SITES.length} targets and get the pictures home within ${this.r.hours} hours.`, 'info');
  }

  get home() { return SITES.filter((s) => this.sites[s.id] === 'home').length; }
  get satPos(): Vec { return this.pSat; }
  get inspectorPos(): Vec { return this.pIns; }
  get inspectorActive() { return this.inspector.mode !== 'dormant'; }
  get targetPos(): Vec { return this.pTgt; }
  /** The rendezvous target being flown to, if any. */
  get target(): RendezvousTarget | null { return this.rv ? this.scenario.targets?.[this.rv.idx] ?? null : null; }
  get targetOrbit(): Orbit | null { return this.rv ? this.rv.orbits[this.rv.idx] ?? null : null; }

  /** Only the moving parts of the flight. Forecasts and propagation records
   * are rebuilt, while a pass already in progress must not fire twice. */
  checkpoint() {
    const { t, orbit, dv, shutterOpen, hits, stored, sites, orders, imagingUntil,
      shots, log, rev, alert, rv, inRange } = this;
    return { t, orbit, dv, shutterOpen, hits, stored, sites, orders, imagingUntil,
      shots, log, rev, alert, rv, inRange, imaging: this.imaging?.id ?? null,
      contact: this.contact?.id ?? null, jammedBy: this.jammedBy?.id ?? null,
      inspector: { ...this.inspector, contact: this.inspector.contact?.id ?? null } };
  }

  /** Apply a decoded checkpoint to a fresh launch using this version's
   * stations, targets and sky. Never assign arbitrary keys from storage. */
  resume(s: ReturnType<Sim['checkpoint']>) {
    const { t, orbit, dv, shutterOpen, hits, stored, sites, orders, imagingUntil,
      shots, log, rev, alert, rv, inRange, inspector } = s;
    const validOrbit = (o: Orbit) => o && [o.altKm, o.incDeg, o.raanDeg, o.u0Deg, o.t0].every(Number.isFinite)
      && o.altKm >= 250 && o.altKm <= 1000 && o.t0 >= this.t0 && o.t0 <= t;
    const kinds: OrderKind[] = ['raise', 'lower', 'trim-up', 'trim-down', 'shutter-open', 'shutter-close'];
    if (![t, dv, imagingUntil].every(Number.isFinite) || t < this.t0 || t >= this.deadline ||
        dv < 0 || dv > this.r.startDv || typeof shutterOpen !== 'boolean' ||
        ![hits, shots, rev, alert].every(n => Number.isInteger(n) && n >= 0) || hits >= this.r.sensorHits ||
        !validOrbit(orbit) || !validOrbit(inspector.orbit) || !Number.isFinite(inspector.targetAlt) ||
        !['dormant', 'chase', 'shadow', 'dry'].includes(inspector.mode) ||
        !Number.isInteger(inspector.chasesLeft) || !Number.isInteger(inspector.seen) ||
        (inspector.rangeKm !== null && !Number.isFinite(inspector.rangeKm)) ||
        typeof inspector.retask !== 'boolean' || typeof inspector.closing !== 'boolean' ||
        !SITES.every(p => ['open', 'stored', 'home'].includes(sites[p.id]) && typeof inRange[p.id] === 'boolean') ||
        !Array.isArray(stored) || stored.length > this.r.memory || new Set(stored).size !== stored.length ||
        SITES.filter(p => sites[p.id] === 'stored').length !== stored.length ||
        SITES.filter(p => sites[p.id] !== 'open').length !== shots ||
        !stored.every(id => SITES.some(p => p.id === id && sites[id] === 'stored')) ||
        !Array.isArray(orders) || !orders.every(o => kinds.includes(o.kind) && Number.isFinite(o.issued) && o.issued <= t) ||
        !Array.isArray(log) || !log.every(l => Number.isFinite(l.t) && typeof l.text === 'string' && ['info', 'good', 'bad', 'quiet'].includes(l.tone)) ||
        (this.rv ? !rv : rv !== null)) throw Error('Invalid mission checkpoint');
    if (rv) {
      if (!Array.isArray(rv.orbits) || rv.orbits.length !== this.rv!.orbits.length || !rv.orbits.every(validOrbit) ||
          !Number.isInteger(rv.idx) || rv.idx < 0 || rv.idx >= rv.orbits.length || !Number.isInteger(rv.evades) ||
          (rv.lastEvade !== null && !Number.isFinite(rv.lastEvade)) || typeof rv.carrying !== 'boolean') throw Error('Invalid rendezvous');
      // JSON encodes the initial -Infinity as null.
      rv.lastEvade ??= -Infinity;
    }
    const place = (places: Place[], id: string | null) => places.find(p => p.id === id) ?? null;
    Object.assign(this, { t, orbit, dv, shutterOpen, hits, stored, sites, orders, imagingUntil,
      shots, log, rev, alert, rv, inRange });
    this.contact = place(this.stations, s.contact);
    this.jammedBy = place(this.jammers, s.jammedBy);
    this.imaging = place(SITES, s.imaging);
    this.inspector = { ...inspector, contact: place(this.ships, inspector.contact), rangeKm: inspector.rangeKm ?? Infinity };
    orbitPos(orbit, t, this.pSat);
    if (this.inspectorActive) orbitPos(inspector.orbit, t, this.pIns);
    if (rv) this.measureTarget(t);
  }
  /** How fast you gain on the target along the orbit, degrees a second (negative: it gains on you). */
  get closingRate() { const o = this.targetOrbit; return o ? phaseRate(this.orbit) - phaseRate(o) : 0; }
  /** What a burn costs, including the extra weight when carrying a module. */
  burnCost(kind: 'raise' | 'lower' | 'trim-up' | 'trim-down', carrying = this.rv?.carrying) {
    const base = kind === 'raise' || kind === 'lower' ? this.r.burnDv : this.r.trimDv;
    return carrying ? Math.round(base * this.r.carry) : base;
  }

  private say(text: string, tone: Tone) {
    this.log.push({ t: this.t, text, tone });
    if (this.log.length > 60) this.log.shift();
  }

  /** Queue an order. It reaches the satellite at the next contact. */
  order(kind: OrderKind) {
    if (this.outcome) return;
    // One pending change of each sort: a second shutter order replaces the first, burns add up.
    if (kind === 'shutter-close' || kind === 'shutter-open') this.orders = this.orders.filter((o) => o.kind !== 'shutter-close' && o.kind !== 'shutter-open');
    this.orders.push({ kind, issued: this.t });
  }

  cancel(index: number) { this.orders.splice(index, 1); }

  /** Run the clock forward to `t`, in steps short enough not to miss a pass. */
  advanceTo(t: number) {
    let guard = 0;
    while (!this.outcome && this.t < t && guard++ < 20000) this.step(Math.min(10, t - this.t));
  }

  /** Carry out what was sent; false if any of it was refused. */
  private applyOrders(): boolean {
    let ok = true;
    for (const o of this.orders) {
      if (o.kind === 'shutter-close') { if (this.shutterOpen) { this.shutterOpen = false; this.say('Order received: camera cover closed.', 'info'); } }
      else if (o.kind === 'shutter-open') { if (!this.shutterOpen) { this.shutterOpen = true; this.say('Order received: camera cover open.', 'info'); } }
      else {
        const dir = o.kind === 'raise' || o.kind === 'trim-up' ? 1 : -1;
        const trim = o.kind === 'trim-up' || o.kind === 'trim-down';
        const alt = this.orbit.altKm + dir * (trim ? this.r.trimKm : this.r.burnKm);
        const cost = this.burnCost(o.kind);
        if (this.dv < cost) { this.say('Burn refused: not enough propellant.', 'bad'); ok = false; continue; }
        if (alt < this.r.minAlt || alt > this.r.maxAlt) { this.say('Burn refused: outside the safe height band.', 'bad'); ok = false; continue; }
        this.orbit = reanchor(this.orbit, this.t, { altKm: alt });
        this.dv -= cost;
        this.rev++;
        this.say(`Burn complete. Now at ${alt} km.`, 'info');
        if (this.inspector.mode === 'chase' || this.inspector.mode === 'shadow') this.inspector.retask = true;
      }
    }
    this.orders = [];
    return ok;
  }

  private step(dt: number) {
    this.t += dt;
    const t = this.t, gmst = this.env.gmst(t), sun = this.env.sun(t);
    orbitPos(this.orbit, t, this.pSat);

    // The other side's inspector.
    const ins = this.inspector;
    if (ins.mode !== 'dormant') {
      orbitPos(ins.orbit, t, this.pIns);
      const before = ins.rangeKm;
      ins.rangeKm = rangeKm(this.pSat, this.pIns);
      ins.closing = ins.rangeKm < before - 1e-6;
      // Out of dazzling range with the cover still on: the moment to open it again.
      if (!this.shutterOpen && ins.mode !== 'dry' && before <= this.r.dazzleKm && ins.rangeKm > this.r.dazzleKm) {
        this.say('OBJECT A has drifted out of dazzling range. The camera is safe to open.', 'good');
        this.alert++;
      }
      let seen: Place | null = null;
      for (const h of this.ships) if (elevationDeg(this.pIns, groundPos(h, gmst, this.g)) >= this.r.shipMaskDeg) { seen = h; break; }
      ins.contact = seen;
      if (seen && ins.retask && ins.mode !== 'dry') {
        ins.retask = false;
        if (ins.chasesLeft > 0) {
          ins.chasesLeft--;
          ins.seen++;
          this.startChase();
          const more = ins.chasesLeft === 0 ? 'That should be the last of its propellant.' : `It has propellant for ${ins.chasesLeft === 1 ? 'one more chase' : `${ins.chasesLeft} more chases`}.`;
          this.say(`OBJECT A burned over its control ship ${seen.name.replace('Control ship ', '')}. It is coming after you again. ${more}`, 'bad');
          this.alert++;
        } else {
          ins.mode = 'dry';
          this.say('OBJECT A passed its control ship and did not move. It looks out of propellant.', 'good');
          this.alert++;
        }
      }
      if (ins.mode === 'chase') {
        const gap = wrap180(phaseDeg(this.orbit, t) - phaseDeg(ins.orbit, t));
        if (Math.abs(gap) <= this.r.parkDeg && Math.abs(ins.targetAlt - this.orbit.altKm) < 1) {
          ins.orbit = reanchor(ins.orbit, t, { altKm: ins.targetAlt });
          ins.mode = 'shadow';
          this.rev++;
          this.say(`OBJECT A has matched your orbit and is holding ${Math.round(rangeKm(this.pSat, orbitPos(ins.orbit, t, this.pIns)))} km away. It will dazzle your camera over every lit site.`, 'bad');
          this.alert++;
        } else if (Math.abs(gap) <= this.r.parkDeg) {
          // It arrived where you used to be: it has to hear from its ship before it can follow.
          ins.orbit = reanchor(ins.orbit, t, { altKm: ins.targetAlt });
          ins.mode = 'shadow';
          ins.retask = true;
          this.rev++;
        }
      }
    }

    // Contact with one of your stations: orders go up, pictures come down.
    let seen: Place | null = null;
    for (const s of this.stations) if (elevationDeg(this.pSat, groundPos(s, gmst, this.g)) >= this.r.maskDeg) { seen = s; break; }
    if (seen && !this.contact) {
      this.say(`Contact: ${seen.name}.`, 'quiet');
      if (this.threat && ins.mode === 'dormant' && this.scenario.spawn === 'contact') this.spawnInspector();
    }
    if (!seen) this.jammedBy = null;
    this.contact = seen;
    if (seen) {
      // A jammer that sees the satellite blocks the uplink; pictures still come down.
      const jammer = this.jammers.find((j) => elevationDeg(this.pSat, groundPos(j, gmst, this.g)) >= 0) ?? null;
      if (jammer && !this.jammedBy && this.orders.length) this.say(`Uplink jammed over ${seen.name}: ${jammer.name} can see LOOKOUT-1. Orders wait.`, 'bad');
      this.jammedBy = jammer;
      // A burn moves the satellite onto its new orbit at once. On a rendezvous the clock stops, so
      // a follow-up can go up in the same contact; an imaging mission runs on to what it changes.
      if (this.orders.length && !jammer) {
        const landed = this.applyOrders();
        orbitPos(this.orbit, t, this.pSat);
        if (this.rv || !landed) this.alert++;
      }
      if (this.stored.length) {
        const names = this.stored.map((id) => SITES.find((s) => s.id === id)!.name);
        for (const id of this.stored) this.sites[id] = 'home';
        this.stored = [];
        this.say(`${names.join(' and ')} sent home over ${seen.name}. ${this.home} of ${this.r.goal} home.`, 'good');
        // The targets left have changed, so the best course may have too: stop and look.
        this.alert++;
        if (this.threat && ins.mode === 'dormant') this.spawnInspector();
        if (this.home >= this.r.goal) { this.outcome = 'won'; this.alert++; return; }
      }
    }

    // A rendezvous: how far the target is, and whether you are alongside.
    if (this.rv) {
      this.measureTarget(t);
      this.maybeEvade(t, gmst);
      this.checkAlongside();
      if (!this.outcome && t >= this.deadline) { this.outcome = 'lost-time'; this.alert++; }
      return;
    }

    // Sites passing under the camera.
    if (this.imaging && t > this.imagingUntil) this.imaging = null;
    for (const s of SITES) {
      const g = groundPos(s, gmst, this.g);
      const inR = offNadirDeg(this.pSat, g) <= this.r.offNadirDeg;
      const was = this.inRange[s.id];
      this.inRange[s.id] = inR;
      if (!inR || was || this.sites[s.id] !== 'open') continue;
      if (sunElevationDeg(g, sun) < this.r.sunDeg) { this.say(`Passed ${s.name} in the dark. No picture.`, 'quiet'); continue; }
      if (!this.shutterOpen) { this.say(`Passed ${s.name} with the cover closed. No picture.`, 'quiet'); continue; }
      if (this.hits >= this.r.sensorHits) continue;
      if (ins.mode !== 'dormant' && ins.rangeKm <= this.r.dazzleKm && ins.mode !== 'dry') {
        this.hits++;
        this.say(`Dazzled over ${s.name}. The picture is lost and the camera is damaged (${this.hits} of ${this.r.sensorHits}).`, 'bad');
        this.alert++;
        if (this.hits >= this.r.sensorHits) { this.outcome = 'lost-sensor'; return; }
        continue;
      }
      if (this.stored.length >= this.r.memory) { this.say(`Passed ${s.name} with memory full. No picture.`, 'bad'); continue; }
      this.stored.push(s.id);
      this.sites[s.id] = 'stored';
      this.imaging = s;
      this.imagingUntil = t + 90;
      this.shots++;
      this.say(`Picture of ${s.name} taken. Holding it until the next contact.`, 'good');
    }

    if (t >= this.deadline && !this.outcome) { this.outcome = 'lost-time'; this.alert++; }
  }

  private measureTarget(t: number) {
    const rv = this.rv!, o = rv.orbits[rv.idx];
    if (!o) return;
    orbitPos(o, t, this.pTgt);
    rv.rangeKm = rangeKm(this.pSat, this.pTgt);
    rv.gapDeg = wrap180(phaseDeg(o, t) - phaseDeg(this.orbit, t));
  }

  /** An evading target, seen by one of its ships with you closing in, burns away: lower if you are catching it from behind, higher if it is catching you. */
  private maybeEvade(t: number, gmst: number) {
    const rv = this.rv!, o = rv.orbits[rv.idx], tgt = this.target;
    if (!o || !tgt || rv.evades <= 0 || t - rv.lastEvade < 2 * 3600) return;
    const gap = rv.gapDeg;
    if (Math.abs(gap) > EVADE_DEG || gap * this.closingRate <= 0) return;
    const ship = this.ships.find((h) => elevationDeg(this.pTgt, groundPos(h, gmst, this.g)) >= this.r.shipMaskDeg);
    if (!ship) return;
    const alt = Math.min(this.r.maxAlt, Math.max(this.r.minAlt, o.altKm + (gap > 0 ? -1 : 1) * this.r.burnKm));
    if (alt === o.altKm) return;
    rv.orbits[rv.idx] = reanchor(o, t, { altKm: alt });
    rv.evades--;
    rv.lastEvade = t;
    this.rev++;
    this.alert++;
    const times = ['', 'once more', 'twice more', 'three more times', 'four more times'][rv.evades] ?? `${rv.evades} more times`;
    this.say(`${tgt.name} burned over ${ship.name}: now at ${alt} km. ${rv.evades ? `It can run ${times}.` : 'It looks out of propellant.'}`, 'bad');
  }

  /** Same height and close along the orbit: alongside. The next target, or the win. */
  private checkAlongside() {
    const rv = this.rv!, o = rv.orbits[rv.idx], tgt = this.target;
    if (!o || !tgt || Math.abs(this.orbit.altKm - o.altKm) >= 1 || Math.abs(rv.gapDeg) > this.r.dockDeg) return;
    const km = Math.round(rv.rangeKm);
    rv.idx++;
    this.rev++;
    this.alert++;
    const next = this.target;
    if (!next) {
      this.say(this.scenario.evade ? `Alongside ${tgt.name} at ${km} km. You are shadowing it now, close enough to spoil every picture it takes: mission complete.` : `Alongside ${tgt.name} at ${km} km. Docked: mission complete.`, 'good');
      this.outcome = 'won';
      return;
    }
    rv.carrying = true;
    this.say(`Alongside ${tgt.name} at ${km} km and docked. Now take it to ${next.name}; every burn costs ${this.r.carry === 2 ? 'twice' : `${this.r.carry} times`} as much.`, 'good');
    this.measureTarget(this.t);
  }

  private spawnInspector() {
    const ins = this.inspector, t = this.t;
    ins.targetAlt = this.orbit.altKm;
    ins.orbit = reanchor(this.orbit, t, { altKm: this.orbit.altKm - this.r.chaseKm, u0Deg: wrap360(phaseDeg(this.orbit, t) - this.r.spawnGapDeg) });
    ins.mode = 'chase';
    orbitPos(ins.orbit, t, this.pIns);
    ins.rangeKm = rangeKm(this.pSat, this.pIns);
    this.rev++;
    this.say('OBJECT A, an unknown satellite, is coming up behind you to blind your camera.', 'bad');
    this.alert++;
  }

  /** The inspector sets off for where you are now: lower and faster if it is behind, higher and slower if ahead. */
  private startChase() {
    const ins = this.inspector, t = this.t;
    const gap = wrap180(phaseDeg(this.orbit, t) - phaseDeg(ins.orbit, t));
    ins.targetAlt = this.orbit.altKm;
    ins.orbit = reanchor(ins.orbit, t, { altKm: this.orbit.altKm - Math.sign(gap || 1) * this.r.chaseKm });
    ins.mode = 'chase';
    this.rev++;
  }

  /** Propellant to go from one height to another. */
  costBetween(fromKm: number, toKm: number, carrying = this.rv?.carrying) {
    return burnsBetween(fromKm, toKm, this.r).reduce((a, b) => a + this.burnCost(b.kind, carrying) * b.n, 0);
  }

  /**
   * The rendezvous plan from here, given the contacts ahead (from lookahead).
   * Orders sent now go up at the next contact; the plan picks the height to
   * sit at from then so the gap closes to nothing at a later contact, where
   * matching the target's height leaves you alongside (mid-pass if the gap
   * closes during one). Each plan is scored by minutes to arrival, plus 15 a
   * m/s of propellant, plus an hour for any burn before the match, so a plan
   * that already works holds.
   */
  plan(windows: Window[]): RvPlan | null {
    const rv = this.rv, o = this.targetOrbit;
    if (!rv || !o || this.outcome) return null;
    const key = `${this.rev}|${Math.floor(this.t / 60)}|${this.orders.length}|${this.dv}|${this.contact?.id ?? ''}`;
    if (this.planCache?.key === key) return this.planCache.plan;
    const plan = this.makePlan(windows, o);
    this.planCache = { key, plan };
    return plan;
  }

  private planCache: { key: string; plan: RvPlan | null } | null = null;
  /** Other ways there worth weighing against the plan, found while making it: the soonest, and those for less propellant, cheapest first. */
  private sooner: RvPlan | null = null;
  private cheaper: RvPlan[] = [];
  private others: { plan: RvPlan; list: RvPlan[] } | null = null;

  /** The plan and its alternatives: the recommended one first, then a sooner and a cheaper way there, where they are worth it. */
  plans(windows: Window[]): RvPlan[] {
    const best = this.plan(windows);
    if (!best) return [];
    if (this.others?.plan !== best) {
      const cheaper = this.cheaper.slice(0, 4).find((x) => this.holdsUp(x));
      this.others = { plan: best, list: [this.sooner, cheaper].filter((x): x is RvPlan => !!x) };
    }
    return [best, ...this.others.list];
  }

  /** Whether the plan would stay at a height once its burn has landed, found by flying a copy there: a way that is dropped on arrival is no saving. */
  private holdsUp(x: RvPlan): boolean {
    const c = this.clone();
    for (const b of burnsBetween(c.orbit.altKm, x.altKm, c.r)) for (let i = 0; i < b.n; i++) c.order(b.kind);
    for (const end = x.at + 900; c.orders.length && c.t < end && !c.outcome;) c.advanceTo(c.t + 10);
    if (c.outcome || c.orders.length) return false;
    const p = c.plan(c.lookahead(16, 30));
    return !!p && (p.kind === 'match' || Math.abs(p.altKm - x.altKm) < 1);
  }

  /** The first moment in [from, to] a station sees an orbit, or null: checked every 30 s, which a 10-minute pass cannot slip between. */
  private firstContact(orbit: Orbit, from: number, to: number): { t: number; name: string } | null {
    const p: Vec = { x: 0, y: 0, z: 0 }, g: Vec = { x: 0, y: 0, z: 0 };
    for (let t = from; t <= to + 1e-6; t += 30) {
      orbitPos(orbit, t, p);
      const gmst = this.env.gmst(t);
      for (const s of this.stations) if (elevationDeg(p, groundPos(s, gmst, g)) >= this.r.maskDeg) return { t, name: s.name };
    }
    return null;
  }

  private makePlan(windows: Window[], o: Orbit): RvPlan | null {
    const rv = this.rv!;
    this.sooner = null;
    this.cheaper = [];
    const contacts = windows.filter((w) => w.kind === 'contact' && w.end > this.t);
    if (!contacts.length) return null;
    // Orders go up now if a station sees it now (whatever the cached passes say), else at the next pass.
    const next = contacts.find((w) => w.start > this.t) ?? contacts[0];
    const c1 = this.contact ? this.t + 15 : Math.max(this.t, next.start) + 15;
    const first = { name: this.contact?.name ?? next.name };
    const gap1 = rv.gapDeg - this.closingRate * (c1 - this.t);
    const tol = this.r.dockDeg * 0.85, alt = this.orbit.altKm, tgtRate = rateAt(o, o.altKm);
    // Check the pickup against the rest of Assembly without flying a second
    // simulation. Reserve the loaded burns to CORE. If CORE has fallen behind
    // by then, we also have to climb past it and let it catch up before time
    // runs out. Allow the camera's reach at both ends of the transfer.
    const delivery = rv.orbits[rv.idx + 1];
    const budget = this.dv - (delivery ? this.costBetween(o.altKm, delivery.altKm, true) : 0);
    const canDeliver = (at: number, spent: number) => {
      if (!delivery) return true;
      if (at >= this.deadline) return false;
      const behind = wrap180(phaseDeg(o, at) - phaseDeg(delivery, at)) - 2 * this.r.dockDeg;
      if (behind <= 0) return true;
      for (let h = delivery.altKm + this.r.trimKm; h <= this.r.maxAlt; h += this.r.trimKm) {
        const cost = this.costBetween(o.altKm, h, true) + this.costBetween(h, delivery.altKm, true);
        if (spent + cost > this.dv) {
          // Four trims can cost more than the next full burn on an upgraded
          // craft. Stop only when even the full burns exceed the budget.
          if ((h - o.altKm) % this.r.burnKm === 0 && (h - delivery.altKm) % this.r.burnKm === 0) break;
          continue;
        }
        if ((phaseRate(delivery) - rateAt(delivery, h)) * (this.deadline - at) >= behind) return true;
      }
      return false;
    };
    // Keep the forecast margin on approach. Once within reach, a match is
    // still safe if the target stays in reach through the expected uplink.
    if (Math.abs(gap1) <= tol || Math.max(Math.abs(rv.gapDeg), Math.abs(gap1)) <= this.r.dockDeg) {
      const dv = this.costBetween(alt, o.altKm);
      return dv <= budget && canDeliver(c1, dv) ? { kind: 'match', at: c1, station: first.name, altKm: o.altKm, arriveAt: c1, arriveStation: first.name, dv } : null;
    }
    const margin = 3 * 3600;
    // Every height you can afford that closes the gap, with when it gets there.
    const options: { A: number; rate: number; eta: number; dv: number }[] = [];
    for (let A = this.r.minAlt; A <= this.r.maxAlt; A += this.r.trimKm) {
      if (Math.abs(A - o.altKm) < 1) continue;
      const rate = rateAt(o, A) - tgtRate;
      if (rate * gap1 <= 0) continue;
      const dv = this.costBetween(alt, A) + this.costBetween(A, o.altKm);
      if (dv > budget) continue;
      const eta = c1 + Math.abs(gap1) / Math.abs(rate);
      if (canDeliver(eta - tol / Math.abs(rate), dv)) options.push({ A, rate, eta, dv });
    }
    if (!options.length) return null;
    // The approach: hold this height if it gets there in time; else the cheapest height that does; else the fastest.
    const asPlan = (x: typeof options[number]): RvPlan => ({ kind: 'approach', at: c1, station: first.name, altKm: x.A, arriveAt: x.eta, arriveStation: null, dv: x.dv });
    const inTime = options.filter((x) => x.eta < this.deadline - margin);
    const hold = inTime.find((x) => Math.abs(x.A - alt) < 1);
    // Nothing arrives inside the mission: no plan, and the window says so.
    if (!inTime.length && !options.some((x) => x.eta < this.deadline)) return null;
    const approach = hold ? asPlan(hold)
      : inTime.length ? asPlan(inTime.reduce((a, b) => (b.dv < a.dv || (b.dv === a.dv && b.eta < a.eta) ? b : a)))
      : asPlan(options.filter((x) => x.eta < this.deadline).reduce((a, b) => (b.eta < a.eta ? b : a)));
    // Prefer a pass within two hours of the estimate. For a fixed target,
    // try the first later match if all early ones fall in a radio gap.
    // At each height the gap closes at a fixed rate, so the earliest
    // arrival also enters docking range first.
    let best: RvPlan | null = null, bestScore = Infinity;
    const found: RvPlan[] = [];
    for (const x of options.sort((a, b) => a.eta - b.eta)) {
      const tIn = c1 + (Math.abs(gap1) - tol) / Math.abs(x.rate), tOut = c1 + (Math.abs(gap1) + tol) / Math.abs(x.rate);
      if (tIn > this.deadline || (tIn > approach.arriveAt! + 2 * 3600 && (best || this.scenario.evade))) break;
      const moved = Math.abs(x.A - alt) >= 1;
      const flown = moved ? reanchor(this.orbit, c1, { altKm: x.A }) : this.orbit;
      const hit = this.firstContact(flown, Math.max(tIn, c1), Math.min(tOut, this.deadline));
      if (!hit || !canDeliver(hit.t, x.dv)) continue;
      // Staying where you are is worth an hour over moving, so a working plan holds; spending the last trims costs two more.
      const score = (hit.t - this.t) / 60 + 15 * x.dv + (moved ? 60 : 0) + (x.dv > this.dv - 2 * this.r.trimDv ? 120 : 0);
      const p: RvPlan = { kind: 'arrive', at: c1, station: first.name, altKm: x.A, arriveAt: hit.t, arriveStation: hit.name, dv: x.dv };
      found.push(p);
      if (score < bestScore) { bestScore = score; best = p; }
    }
    const pick = best ?? approach, eta = pick.arriveAt!;
    if (!found.length) found.push(...options.filter((x) => x.eta < this.deadline).map(asPlan));
    // An hour sooner, or a burn's worth cheaper, is worth offering; less is not a choice.
    this.sooner = found.filter((x) => x.arriveAt! < eta - 3600).reduce<RvPlan | null>((a, b) => (!a || b.arriveAt! < a.arriveAt! || (b.arriveAt === a.arriveAt && b.dv < a.dv) ? b : a), null);
    this.cheaper = found.filter((x) => x.dv <= pick.dv - this.r.burnDv / 2 && x.arriveAt! > eta).sort((a, b) => a.dv - b.dv || a.arriveAt! - b.arriveAt!);
    return pick;
  }

  /**
   * How the pictures go at a height, from here to the end, if nobody interferes:
   * the burn lands at the next contact that can hear it, the camera is open from
   * then, and lit targets are shot and brought home by the rules `step` uses.
   */
  outlook(altKm = this.orbit.altKm, step = 40): Course {
    const p: Vec = { x: 0, y: 0, z: 0 }, g: Vec = { x: 0, y: 0, z: 0 };
    let orbit = this.orbit, sent = Math.abs(altKm - orbit.altKm) < 1, open = this.shutterOpen, stored = this.stored.length, home = this.home;
    const left = SITES.filter((s) => this.sites[s.id] === 'open'), was = { ...this.inRange };
    const dv = sent ? 0 : this.costBetween(orbit.altKm, altKm);
    let next: Course['next'] = null, at: number | null = null, sun = this.env.sun(this.t), sunAt = this.t;
    for (let t = this.t; t <= this.deadline; t += step) {
      if (t - sunAt > 1200) { sun = this.env.sun(t); sunAt = t; }
      const gmst = this.env.gmst(t);
      orbitPos(orbit, t, p);
      if (this.stations.some((s) => elevationDeg(p, groundPos(s, gmst, g)) >= this.r.maskDeg)) {
        if ((!sent || !open) && !this.jammers.some((j) => elevationDeg(p, groundPos(j, gmst, g)) >= 0)) {
          if (!sent) { orbit = reanchor(orbit, t, { altKm }); sent = true; }
          open = true;
        }
        home += stored; stored = 0;
        if (home >= this.r.goal) { at = t; break; }
      }
      if (this.hits >= this.r.sensorHits) continue;
      for (let i = left.length - 1; i >= 0; i--) {
        const s = left[i], inR = offNadirDeg(p, groundPos(s, gmst, g)) <= this.r.offNadirDeg, before = was[s.id];
        was[s.id] = inR;
        if (!inR || before || !open || stored >= this.r.memory || sunElevationDeg(g, sun) < this.r.sunDeg) continue;
        stored++;
        left.splice(i, 1);
        next ??= { name: s.name, at: t };
      }
    }
    return { altKm, dv, home, at, next, asOf: this.t };
  }

  /** The courses worth flying ahead: hold, then one burn and two each way (those the tank and the height band allow). */
  courseHeights(): number[] {
    const a = this.orbit.altKm, k = this.r.burnKm;
    if (this.rv) return [a];
    return [0, 1, -1, 2, -2].filter((n) => this.dv >= Math.abs(n) * this.r.burnDv && a + n * k <= this.r.maxAlt && a + n * k >= this.r.minAlt).map((n) => a + n * k);
  }

  /** The courses to choose from: hold, and the best way up and down. Two burns are offered only where they beat one by an hour. */
  bestCourses(known: Course[]): Course[] {
    const a = this.orbit.altKm, end = this.deadline;
    // One that never finishes counts as later by a day for each target short.
    const when = (c: Course) => c.at ?? end + (this.r.goal - c.home) * 86400;
    const pick = (side: number) => known.filter((c) => (c.altKm - a) * side > 0).sort((x, y) => Math.abs(x.altKm - a) - Math.abs(y.altKm - a))
      .reduce<Course | null>((best, c) => (!best || when(c) < when(best) - 3600 ? c : best), null);
    return [known.find((c) => c.altKm === a) ?? null, pick(1), pick(-1)].filter((c): c is Course => !!c);
  }

  /** A copy that can be flown ahead without touching this one. */
  clone(): Sim {
    const c = Object.assign(Object.create(Sim.prototype) as Sim, this) as Sim;
    c.stored = [...this.stored]; c.sites = { ...this.sites }; c.orders = [...this.orders]; c.log = [];
    c.inspector = { ...this.inspector };
    c.rv = this.rv && { ...this.rv, orbits: [...this.rv.orbits] };
    c.inRange = { ...this.inRange };
    c.pTgt = { ...this.pTgt }; c.pSat = { ...this.pSat }; c.pIns = { ...this.pIns }; c.g = { ...this.g };
    c.planCache = null; c.others = null; c.sooner = null; c.cheaper = [];
    return c;
  }

  /**
   * When the clock should stop next: the next moment something happens or the
   * player has something to decide, found by flying a copy ahead. A pass with
   * nothing to send, nothing to bring down and nobody closing is not a stop.
   */
  nextStop(windows: Window[]): number {
    const now = this.t, c = this.clone(), alert = c.alert;
    const run = (to: number) => { while (!c.outcome && c.alert === alert && c.t < to) c.advanceTo(Math.min(to, c.t + 10)); return c.outcome || c.alert !== alert; };
    const lead = 20, passes = windows.filter((w) => w.kind === 'contact' && w.start > now + 90);
    if (this.rv) {
      let to = this.deadline;
      const p = this.orders.length ? null : this.plan(windows);
      const next = passes[0]?.start ?? now + 1800;
      if (!this.orders.length) {
        // Nothing reaches it any more: run on to the end. With no pass in sight there is just nothing to plan from yet.
        if (!p) to = passes.length || this.contact ? this.deadline + lead : now + 6 * 3600;
        // Something to send now: the next pass, unless it can go up in this one.
        else if (p.kind === 'match' || Math.abs(p.altKm - this.orbit.altKm) >= 1) to = p.at - 15 > now + 90 ? p.at - 15 : next;
        else if (p.kind === 'arrive') to = p.arriveAt!;
        else to = (passes.find((w) => w.start >= p.arriveAt! - 3 * 3600) ?? passes.filter((w) => w.start < p.arriveAt!).pop())?.start ?? next;
        // A long coast: half way there, if there is another way worth weighing.
        if (p && to - now > 6 * 3600) {
          const mid = passes.find((w) => w.start > now + (to - now) / 2 && w.start < to - 2 * 3600);
          if (mid) {
            if (run(mid.start - lead)) return c.t;
            if (c.plans(c.lookahead(16, 30)).length > 1) return c.t;
          }
        }
        // Seconds away already: run on until the plan turns to the match.
        to = Math.max(to - lead, now + 30);
      }
      run(Math.min(to, this.deadline));
      return c.t;
    }
    const burning = this.orders.some((o) => o.kind === 'raise' || o.kind === 'lower');
    const canBurn = !burning && this.dv >= this.r.burnDv;
    const opening = this.orders.some((o) => o.kind === 'shutter-open');
    let was = !!c.contact, last = 0;
    while (!c.outcome && c.alert === alert) {
      c.advanceTo(c.t + 10);
      if (c.contact && !was && c.t > now + 90) {
        // Covered, and not yet told to open: every pass is a chance to.
        if (!c.shutterOpen && !opening && (canBurn || c.inspector.mode === 'dry' || c.inspector.rangeKm > c.r.dazzleKm)) return c.t - lead;
        last = c.t;
      }
      was = !!c.contact;
    }
    // It is about to arrive: stop at the last pass before it does, while a burn still gets away clean.
    if (last && canBurn && this.inspector.mode === 'chase' && !this.inspector.retask && c.inspector.mode === 'shadow') return last - lead;
    return c.t;
  }

  /** When the inspector will reach you if neither side changes anything, or null. */
  inspectorEta(): number | null {
    const ins = this.inspector;
    if (ins.mode !== 'chase') return null;
    const gap = wrap180(phaseDeg(this.orbit, this.t) - phaseDeg(ins.orbit, this.t));
    const rate = phaseRate(ins.orbit) - phaseRate(this.orbit); // deg/s it gains
    if (gap * rate <= 0) return null;
    return this.t + Math.max(0, (Math.abs(gap) - this.r.parkDeg)) / Math.abs(rate);
  }

  /**
   * What is coming over the next `hours`, if nothing changes: your contacts,
   * lit passes over sites still to get, and the inspector's contacts with its ships.
   */
  lookahead(hours: number, step = 20): Window[] {
    const out: Window[] = [];
    const open: Record<string, Window | undefined> = {};
    const sat: Vec = { x: 0, y: 0, z: 0 }, ins: Vec = { x: 0, y: 0, z: 0 }, g: Vec = { x: 0, y: 0, z: 0 };
    const mark = (key: string, on: boolean, t: number, make: () => Window) => {
      const w = open[key];
      if (on && !w) { open[key] = make(); out.push(open[key]!); }
      else if (on && w) w.end = t;
      else if (!on && w) open[key] = undefined;
    };
    const end = Math.min(this.t + hours * 3600, this.deadline);
    for (let t = this.t; t <= end; t += step) {
      const gmst = this.env.gmst(t), sun = this.env.sun(t);
      orbitPos(this.orbit, t, sat);
      for (const s of this.stations) {
        mark('c' + s.id, elevationDeg(sat, groundPos(s, gmst, g)) >= this.r.maskDeg, t, () => ({ kind: 'contact', id: s.id, name: s.name, start: t, end: t }));
      }
      if (!this.rv) for (const s of SITES) {
        if (this.sites[s.id] !== 'open') continue;
        groundPos(s, gmst, g);
        mark('s' + s.id, offNadirDeg(sat, g) <= this.r.offNadirDeg && sunElevationDeg(g, sun) >= this.r.sunDeg, t, () => ({ kind: 'site', id: s.id, name: s.name, start: t, end: t }));
      }
      if (this.inspector.mode === 'chase' || this.inspector.mode === 'shadow') {
        orbitPos(this.inspector.orbit, t, ins);
        for (const h of this.ships) {
          mark('h' + h.id, elevationDeg(ins, groundPos(h, gmst, g)) >= this.r.shipMaskDeg, t, () => ({ kind: 'hostile', id: h.id, name: h.name, start: t, end: t }));
        }
      }
    }
    return out.sort((a, b) => a.start - b.start);
  }
}

export interface Forecast {
  /** Sites this orbit photographs and brings home inside the mission, in order. */
  sites: { id: string; name: string; at: number }[];
  /** Sites it never photographs, and why. */
  missed: { id: string; name: string; why: 'dark' | 'out of reach' | 'not in time' }[];
  contacts: number;
  /** Longest wait between contacts, minutes. */
  longestGapMin: number;
  firstContactMin: number | null;
  /** Rendezvous: minutes to reach the first target staying at the starting height, or null if it is not closing. */
  approachMin?: number | null;
  /** Rendezvous: degrees a minute you gain on it at the starting height. */
  closingDegMin?: number;
}

/** Fly a build with nobody interfering, to show what it can do before launch. */
export function forecast(cfg: Config, t0: number, env: Env = defaultEnv, scenario: Scenario = SCENARIOS[0], rules: Rules = rulesFor(scenario)): Forecast {
  const sim = new Sim(cfg, t0, env, false, scenario, rules);
  let approachMin: number | null | undefined, closingDegMin: number | undefined;
  if (sim.rv) {
    const rate = sim.closingRate, gap = sim.rv.gapDeg;
    closingDegMin = rate * 60;
    approachMin = gap * rate > 0 ? Math.max(0, Math.abs(gap) - sim.r.dockDeg) / Math.abs(rate) / 60 : null;
  }
  const at: Record<string, number> = {};
  let contacts = 0, was = false, last = t0, gap = 0, first: number | null = null;
  const everLit: Record<string, boolean> = {}, everNear: Record<string, boolean> = {};
  const sat: Vec = { x: 0, y: 0, z: 0 }, g: Vec = { x: 0, y: 0, z: 0 };
  const goal = sim.deadline;
  for (let t = t0; t < goal; t += 30) {
    // Run without the win condition ending things early: count everything it could bring home.
    (sim as unknown as { outcome: Outcome }).outcome = null;
    sim.advanceTo(t);
    for (const s of SITES) if (sim.sites[s.id] === 'home' && at[s.id] == null) at[s.id] = t;
    const now = !!sim.contact;
    if (now && !was) { contacts++; gap = Math.max(gap, t - last); if (first == null) first = (t - t0) / 60; }
    if (now) last = t;
    was = now;
    const gmst = env.gmst(t), sun = env.sun(t);
    orbitPos(sim.orbit, t, sat);
    for (const s of SITES) {
      groundPos(s, gmst, g);
      if (sunElevationDeg(g, sun) >= sim.r.sunDeg) everLit[s.id] = true;
      if (offNadirDeg(sat, g) <= sim.r.offNadirDeg) everNear[s.id] = true;
    }
  }
  gap = Math.max(gap, goal - last);
  const sites = SITES.filter((s) => at[s.id] != null).map((s) => ({ id: s.id, name: s.name, at: at[s.id] })).sort((a, b) => a.at - b.at);
  const missed = SITES.filter((s) => at[s.id] == null).map((s) => ({
    id: s.id, name: s.name,
    why: (!everLit[s.id] ? 'dark' : !everNear[s.id] ? 'out of reach' : 'not in time') as 'dark' | 'out of reach' | 'not in time',
  }));
  return { sites, missed, contacts, longestGapMin: gap / 60, firstContactMin: first, approachMin, closingDegMin };
}
