/**
 * A Super Heavy booster coming home to the tower that launched it. What it
 * does, 120 times a second; nothing in here draws, reads a clock or rolls a
 * die, so the same flight flown the same way ends the same way.
 *
 * Metres and seconds, in the launch site's own directions: x east, y up, z
 * south, from the ground under the launch mount. The tower stands at x = -25
 * and holds out its arms toward the sea.
 *
 * One hand steers, the other burns. Falling, the fins steer: she leans away
 * from where she is going. Under power the engines do: she leans into it.
 * Whoever flies says only where to; what to lean is worked out here.
 */
export const HULL = { long: 69, wide: 4.5 }, ARMS = 96.5, /** Where her base hangs when she is held. */ HELD = 36.3, STEP = 1 / 120;
const G = 9.81, FALL = 215, /** What 13 engines give, 3 give, and 3 give at their least. */ FULL = 33, SOFT = 17, LEAST = 7.2;
/** Which way the camera looks over the ground, and what is right of that: a push on the stick goes that way on the screen. */
export const AHEAD: [number, number] = [-0.8, -0.6], RIGHT: [number, number] = [0.6, -0.8];

export interface Flight {
  /** Which it is: the first is 1. */ n: number; /** Starship herself, and not her booster. */ ship: boolean;
  /** The light: 0 morning, 1 midday, 2 low sun, 3 afternoon, 4 sunrise, 5 night. */ light: number;
  /** Where she comes in: metres off, how high above the arms, how fast across. */ from: [number, number]; high: number; drift: [number, number];
  wind: [number, number]; gust: number;
  /** Seconds of a full burn aboard. */ fuel: number;
  /** What the engines give, of what they should. */ push: number;
  /** Seconds the arms take to close. */ arms: number;
  /** Rings of light down to the tower. */ rings: boolean; /** Seconds into the burn that one engine gives up; 0, and none does. */ out: number; /** Cloud lying over the tower. */ low: boolean;
  /** 1 forgives nearly everything, 0 nothing. */ ease: number;
  /** What is different about this one, in a word or two. */ twist: string;
  seed: number;
}
export interface Hand { /** Right, and away: -1 to 1. */ x: number; y: number; burn: boolean }
export type End = 'caught' | 'fast' | 'missed' | 'tower' | 'arms' | 'ground' | 'dry' | 'wreck' | /** Starship, still on her belly. */ 'flat';
export interface Ring { y: number; x: number; z: number; r: number; /** Burn from here. */ burn: boolean; got: boolean | null }
/** What is left of one that did not make it: where it stands, how it leans, how much of it. */
export interface Wreck { x: number; z: number; lean: [number, number]; tall: number }

/** What is flown, whichever it is: the booster here, or Starship herself (ship.ts). */
export interface Craft {
  readonly ship: boolean; f: Flight; t: number; x: number; y: number; z: number; vx: number; vy: number; vz: number; lx: number; lz: number; push: number; lit: number; fuel: number; arms: number; end: End | null; off: number; fast: number; rings: Ring[]; touch: number;
  /** That engine has gone. */ dead: boolean;
  readonly h: number; readonly down: number; readonly wide: number; brake(v: number): number; line(h: number): [number, number]; step(hand: Hand): void; wreck(): Wreck;
}

export function dice(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v), lerp = (a: number, b: number, k: number) => a + (b - a) * k, smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export class Return implements Craft {
  readonly ship = false; t = 0; x: number; y: number; z: number; vx: number; vy: number; vz: number;
  /** How far she leans, radians: east, and south. */ lx = 0; lz = 0; private rx = 0; private rz = 0;
  /** What the engines are giving, m/s2; how many are lit. */ push = 0; lit = 0; private on = false; private spark = 0;
  fuel: number; /** 1 wide open, 0 round her. */ arms = 1; end: End | null = null; /** Off the middle and how fast, when she was taken. */ off = 0; fast = 0;
  dead = false; private burnt = 0; rings: Ring[] = []; private gx = 0; private gz = 0; private roll: () => number; private past = false; /** Seconds of help left out: a hand on the stick. */ private hold = 0; /** The arms have touched her. */ touch = 0;
  constructor(public f: Flight, public wrecks: Wreck[] = []) {
    this.x = f.from[0]; this.z = f.from[1]; this.y = HELD + f.high; this.vx = f.drift[0]; this.vz = f.drift[1]; this.vy = -Math.min(200, FALL * 0.93); this.fuel = f.fuel; this.roll = dice(f.seed ^ 0x5bd1e995);
    const at = this.brake(198); for (const h of [f.high * 0.88, (f.high * 0.88 + at) / 2 + 30, at, at * 0.66, at * 0.40, at * 0.21, at * 0.09]) { const [x, z] = this.line(h), burn = h === at; this.rings.push({ y: HELD + h, x, z, r: burn ? 26 : lerp(11, 24, smooth(40, 700, h)), burn, got: null }); }
  }
  /** Metres above where she is held. */
  get h() { return this.y - HELD; }
  /** Metres a second, down. */
  get down() { return -this.vy; }
  /** Off the middle. */
  get wide() { return Math.hypot(this.x, this.z); }
  /** How high above the arms the burn has to begin, falling at v. */
  brake(v: number) { const a = FULL * this.f.push - G + 4; return (v * v - 38 * 38) / (2 * a) + 215; }
  /** The way in: where she should be at a height. */
  line(h: number): [number, number] { const k = Math.pow(clamp(h / this.f.high, 0, 1), 1.2); return [this.f.from[0] * k, this.f.from[1] * k]; }

  step(hand: Hand) {
    if (this.end) return; const f = this.f, dt = STEP, h = this.h, s = this.down; this.t += dt;
    // Engines. Thirteen while she is too fast for three to stop her in time; let go high up and they are out, lower down they idle.
    if (hand.burn && this.fuel > 0 && !this.on) { this.on = true; this.spark = 0.22; } if (this.on && !hand.burn && s > 70) this.on = false; if (this.fuel <= 0) this.on = false;
    // One of the middle three can go: a knock to the side, and what is left is only just enough to hold her.
    if (this.on) this.burnt += dt; if (f.out && !this.dead && this.burnt > f.out) { this.dead = true; const a = this.roll() * 6.283; this.rx += Math.cos(a) * 0.4; this.rz += Math.sin(a) * 0.4; } const soft = SOFT * (this.dead ? 0.88 : 1);
    if (this.on) { const need = s > 0 ? (s * s) / (2 * Math.max(7, h - 3)) : 0, can = soft * f.push - G; this.lit = this.lit === 13 ? (s > (this.dead ? 19 : 30) && need > 0.6 * can ? 13 : 3) : s > 32 && need > 0.9 * can ? 13 : 3; } else this.lit = 0;
    if (this.spark > 0) this.spark -= dt; let give = !this.on || this.spark > 0 ? 0 : (hand.burn ? (this.lit === 13 ? FULL : soft) : LEAST) * f.push;
    // The first flights: held down, she burns just hard enough to come down to the arms at the speed they like. The later ones, she burns.
    if (give > LEAST && f.ease > 0) { const like = Math.sqrt(36 + 2 * 5 * Math.max(0, h - 16)), wise = clamp(G - G * (s / FALL) ** 2 + 5 + (s - like) * 1.5, LEAST, this.lit === 13 ? FULL * 1.32 : soft * 1.1) * f.push; give = lerp(give, wise, f.ease * f.ease); } this.push += (give - this.push) * (1 - Math.exp(-dt / 0.16)); this.fuel = Math.max(0, this.fuel - (this.push / FULL) * dt);
    // Where to: what the hand says; and, left alone, back to the way in. Close to the arms she is helped more.
    const m = Math.min(1, Math.hypot(hand.x, hand.y)), ax = RIGHT[0] * hand.x + AHEAD[0] * hand.y, az = RIGHT[1] * hand.x + AHEAD[1] * hand.y; this.hold = m > 0.12 ? Math.min(1, this.hold + dt * 5) : Math.max(0, this.hold - dt * 2.2);
    const blow = 0.075, fins = 54 * (Math.max(0, s) / 200) ** 2 * (this.push > 3 ? 0.26 : 1), gain = this.push > 3 ? this.push - fins * 0.5 : -fins, most = this.push > 3 ? (this.lit === 13 ? 0.18 : 0.26) : 0.175, able = Math.max(0.35, Math.abs(gain) * most);
    const [cx, cz] = this.line(h), [dx, dz] = this.line(h - 4), near = smooth(260, 60, h), kp = lerp(0.16, 0.62, near), kd = lerp(0.8, 1.6, near), pull = lerp(0.55, 1, f.ease) * (1 - 0.8 * this.hold), lee = -blow * lerp(0.7, 1, f.ease);
    let wx = ax * able + lee * f.wind[0] + pull * (kp * (cx - this.x) + kd * (((dx - cx) / 4) * s - this.vx)), wz = az * able + lee * f.wind[1] + pull * (kp * (cz - this.z) + kd * (((dz - cz) / 4) * s - this.vz)); const w = Math.hypot(wx, wz); if (w > able) { wx *= able / w; wz *= able / w; }
    const quick = this.push > 3 ? 3.4 : 2.8, tx = Math.abs(gain) > 1 ? clamp(wx / gain, -most, most) : 0, tz = Math.abs(gain) > 1 ? clamp(wz / gain, -most, most) : 0;
    this.rx += ((tx - this.lx) * quick * quick - 2 * quick * this.rx) * dt; this.rz += ((tz - this.lz) * quick * quick - 2 * quick * this.rz) * dt; this.lx += this.rx * dt; this.lz += this.rz * dt;
    // Air: it holds her back, and blows.
    const g = Math.sqrt((2 * dt) / 1.8); this.gx += -this.gx * (dt / 1.8) + f.gust * g * (this.roll() * 2 - 1) * 1.7; this.gz += -this.gz * (dt / 1.8) + f.gust * g * (this.roll() * 2 - 1) * 1.7;
    this.vx += (gain * this.lx + (f.wind[0] + this.gx - this.vx) * blow) * dt; this.vz += (gain * this.lz + (f.wind[1] + this.gz - this.vz) * blow) * dt; this.vy += (-G + (s > 0 ? G * (s / FALL) ** 2 : 0) + this.push * Math.cos(Math.hypot(this.lx, this.lz))) * dt;
    this.x += this.vx * dt; this.y += this.vy * dt; this.z += this.vz * dt; this.meet(s);
  }

  /** What she flies through, and into. */
  private meet(s: number) {
    const f = this.f, h = this.h, wide = this.wide; for (const r of this.rings) if (r.got === null && this.y <= r.y) r.got = Math.hypot(this.x - r.x, this.z - r.z) < r.r + 3;
    if (h < 26 && wide < 14) this.arms = Math.max(0, this.arms - STEP / f.arms); else if (h > 34) this.arms = Math.min(1, this.arms + STEP / 2);
    // The tower is 12 m square and 152 high.
    if (this.x - HULL.wide < -19 && this.x > -40 && Math.abs(this.z) < 6 + HULL.wide && this.y < 152) return this.lose('tower');
    // The arms: a little is a scrape, and pushes her back; more is a crash.
    if (h < 60 && !this.past && this.x < 12) { const gap = lerp(5.2, 14.5, this.arms) - HULL.wide, over = Math.abs(this.z) - gap; if (over > 0) { if (over > lerp(2.2, 5, f.ease)) return this.lose('arms'); this.touch = Math.max(this.touch, over); this.vz -= Math.sign(this.z) * over * 7 * STEP + this.vz * 1.6 * STEP; } }
    for (const q of this.wrecks) { const y = clamp(this.y, 0, q.tall), d = Math.hypot(this.x - q.x - q.lean[0] * y, this.z - q.z - q.lean[1] * y); if (this.y < q.tall && d < HULL.wide + 4) return this.lose('wreck'); }
    if (h <= 0 && !this.past) {
      this.past = true; this.off = wide; this.fast = s; const lean = Math.hypot(this.lx, this.lz), across = Math.hypot(this.vx, this.vz);
      if (wide < lerp(3.2, 7.5, f.ease) && this.arms < 0.45) { if (s < lerp(7.5, 17, f.ease) && across < lerp(3, 7, f.ease) && lean < lerp(0.21, 0.27, f.ease)) { this.end = 'caught'; return; } return this.lose('fast'); }
    }
    if (this.y <= (Math.abs(this.x) < 16 && Math.abs(this.z) < 16 ? 22 : 1.5)) return this.lose(this.past && this.wide < 40 ? 'missed' : this.fuel <= 0 ? 'dry' : 'ground');
    if (this.t > 80 || this.y > HELD + f.high + 260) return this.lose('dry');
  }
  private lose(why: End) { if (!this.past) { this.off = this.wide; this.fast = Math.hypot(this.vx, this.vy, this.vz); } this.end = why; }
  /** What stays behind of her: near enough to matter, never quite in the way. */
  wreck(): Wreck { const a = Math.atan2(this.z, this.x), d = clamp(this.wide, 17, 60), r = dice(Math.round(this.x * 97 + this.z * 31 + this.t * 1009)); return { x: Math.cos(a) * d, z: Math.sin(a) * d, lean: [(r() - 0.3) * 0.5 * Math.cos(a), (r() - 0.3) * 0.5 * Math.sin(a)], tall: 26 + r() * 40 }; }
}

/** The flights, in order: the same for everybody. Each asks a little more, or something else. */
export function flight(n: number, seed = 7919 * n + 13): Flight {
  const r = dice(seed), a = r() * Math.PI * 2, ease = clamp(1 - (n - 1) / 11, 0, 1), off = lerp(70, 160, smooth(1, 12, n)), turn = (k: number): [number, number] => { const b = r() * Math.PI * 2; return [Math.cos(b) * k, Math.sin(b) * k]; };
  // She comes in from the sea more often than not, and never through the tower.
  const f: Flight = { n, ship: false, seed, light: [2, 1, 0, 4, 5, 3, 2, 5, 0, 4][(n - 1) % 10], from: [Math.abs(Math.cos(a)) * off * 0.9 + 12, Math.sin(a) * off], high: lerp(1950, 1700, smooth(1, 12, n)), drift: turn(lerp(2, 7, smooth(1, 8, n))), wind: [0, 0], gust: 0, fuel: lerp(15, 12.8, smooth(1, 12, n)), push: 1, arms: 1.9, rings: true, out: 0, low: false, ease, twist: '' };
  const wind = (k: number) => { f.wind = turn(k); f.gust = k * 0.45; }, what = n === 3 ? 'wind' : n === 5 ? 'night' : n === 6 ? 'wind' : n === 7 ? 'engines' : n === 9 ? 'arms' : n === 10 ? 'dark' : n === 11 ? 'out' : n === 13 ? 'low' : n > 11 ? ['wind', 'engines', 'dark', 'arms', 'thirst', 'out', 'low'][Math.floor(r() * 7)] : '';
  if (what === 'wind') { wind(lerp(8, 15, smooth(3, 14, n))); f.twist = 'Wind'; } else if (what === 'engines') { f.push = lerp(0.9, 0.84, smooth(7, 16, n)); f.twist = 'Weak engines'; } else if (what === 'arms') { f.arms = 3.4; f.twist = 'Slow arms'; } else if (what === 'dark') { f.rings = false; f.twist = 'No rings'; } else if (what === 'thirst') { f.fuel = 11.2; f.twist = 'Low fuel'; } else if (what === 'night') f.twist = 'Night'; else if (what === 'out') { f.out = lerp(1.6, 3.2, r()); f.twist = 'Engine out'; } else if (what === 'low') { f.low = true; f.twist = 'Low cloud'; }
  if (what !== 'wind') wind(lerp(1.5, 8.5, smooth(1, 18, n))); return f;
}
