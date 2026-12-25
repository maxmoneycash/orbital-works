/**
 * Starship herself, coming home to the same tower. She falls on her belly, as
 * slow as a skydiver, steering with her four flaps; low down her engines light,
 * swing her upright, and carry her in between the arms.
 *
 * The same two hands fly her as the booster (flight.ts): one says where to, the
 * other burns. Burning stands her up. Let go at once and she lies down again;
 * after that she is on her engines for good.
 *
 * Same metres, same directions. She comes in from the sea with her nose to the
 * tower, so the push that stands her up also brings her in.
 */
import { AHEAD, ARMS, HULL, RIGHT, STEP, clamp, dice, lerp, smooth, type Craft, type End, type Flight, type Hand, type Ring, type Wreck } from './flight';

export const SHIP = { long: 50.3, wide: HULL.wide, /** From her base to the middle of her weight. */ mid: 20, /** Where her base hangs when she is held. */ held: ARMS - 38.2 };
const G = 9.81, /** How fast she falls flat, and end on. */ FLAT = 82, SLIM = 240, /** What three engines give, and two; what three give while they swing her up; and the least. */ FULL = 30, SOFT = 18, SWING = 14.5, LEAST = 6.5, FLOP = Math.PI / 2;
/** Where she makes for once she is on her engines: the middle of the arms, but a little out to sea of it until she is low. */
const berth = (h: number) => 9 * smooth(46, 210, h);

export class ShipReturn implements Craft {
  readonly ship = true; t = 0; x: number; y: number; z: number; vx: number; vy: number; vz: number; lx = 0; lz = 0; private rx = 0; private rz = 0;
  /** How far from upright: a quarter turn on her belly, nothing on her engines. */ tilt = FLOP; private turn = 0;
  push = 0; lit = 0; private on = false; private spark = 0; fuel: number; arms = 1; end: End | null = null; off = 0; fast = 0; touch = 0;
  dead = false; private burnt = 0; rings: Ring[] = []; private gx = 0; private gz = 0; private roll: () => number; private past = false; private hold = 0; private in: { from: number; side: number };
  /** Where her flaps are: aft left and right, forward left and right; radians folded back. */ flaps = [0.5, 0.5, 0.5, 0.5];
  constructor(public f: Flight, public wrecks: Wreck[] = [], way = true) {
    this.in = way ? wayIn(f.push, f.out) : { from: 0, side: 0 }; this.x = f.from[0] + this.in.side; this.z = f.from[1]; this.y = SHIP.held + f.high; this.vx = f.drift[0]; this.vz = f.drift[1]; this.vy = -FLAT * 0.98; this.fuel = f.fuel; this.roll = dice(f.seed ^ 0x2545f491);
    const at = this.in.from; if (way) for (const h of [f.high * 0.86, (f.high * 0.86 + at) / 2, at, at * 0.5, at * 0.27, at * 0.12]) { const [x, z] = this.line(h); this.rings.push({ y: SHIP.held + h, x, z, r: h === at ? 28 : h > at ? 27 : lerp(12, 22, h / at), burn: h === at, got: null }); }
  }
  get h() { return this.y - SHIP.held; }
  get down() { return -this.vy; }
  get wide() { return Math.hypot(this.x, this.z); }
  /** How fast she is swinging up. */
  get swing() { return this.turn; }
  /** The way her nose points. */
  get nose(): [number, number, number] { const p = this.tilt - this.lx, c = Math.cos(p); return [-Math.sin(p), c * Math.cos(this.lz), c * Math.sin(this.lz)]; }
  /** How high above the arms to light the engines. */
  brake() { return this.in.from; }
  line(h: number): [number, number] { const { from, side } = this.in; if (h <= from) return [berth(h) + (side - 9) * smooth(0.40, 0.98, h / from), 0]; const k = clamp((h - from) / (this.f.high - from), 0, 1) ** 1.9; return [side + this.f.from[0] * k, this.f.from[1] * k]; }

  step(hand: Hand) {
    if (this.end) return; this.fly(hand, true); if (!this.end) this.meet(this.down);
  }
  /** One step of it, with nothing in the way. Not led, only her sideways speed is taken off, once she stands. */
  fly(hand: Hand, lead: boolean) {
    const f = this.f, dt = STEP, h = this.h, s = this.down; this.t += dt; const up = smooth(1.15, 0.3, this.tilt);
    if (hand.burn && this.fuel > 0 && !this.on) { this.on = true; this.spark = 0.3; } if (this.on && !hand.burn && this.tilt > 1.2) this.on = false; if (this.fuel <= 0) this.on = false;
    // One can go while she swings: a knock, and two to do the work of three.
    if (this.on) this.burnt += dt; if (f.out && !this.dead && this.burnt > f.out) { this.dead = true; const a = this.roll() * 6.283; this.rx += Math.cos(a) * 0.45; this.rz += Math.sin(a) * 0.45; }
    // Three engines while she is too fast for two to stop her in time.
    const need = s > 0 ? (s * s) / (2 * Math.max(7, h - 3)) : 0, can = SOFT * f.push - G; this.lit = !this.on ? 0 : this.tilt > 0.62 || (this.lit === 3 ? s > 28 && need > 0.6 * can : s > 32 && need > 0.9 * can) ? 3 : 2; const hard = this.lit === 3 ? FULL * (this.dead ? 0.7 : 1) : SOFT; if (this.spark > 0) this.spark -= dt;
    // While she swings they only idle along: what they push then, they push sideways. All of it once she stands.
    const stood = smooth(0.62, 0.14, this.tilt); let give = !this.on || this.spark > 0 ? 0 : (this.tilt > 0.62 ? SWING : hand.burn ? lerp(SWING, hard, stood) : lerp(SWING, LEAST, stood)) * f.push;
    // The first of them: held down, she burns just hard enough to reach the arms at the speed they like.
    if (give > 0 && this.tilt <= 0.62 && hand.burn && f.ease > 0) { const like = Math.sqrt(64 + 2 * 7 * Math.max(0, h - 12)), wise = clamp(G + 7 + (s - like) * 1.5, LEAST, lerp(SWING, this.lit === 3 ? hard * 1.3 : SOFT * 1.15, stood)) * f.push; give = lerp(give, wise, f.ease * f.ease); }
    this.push += (give - this.push) * (1 - Math.exp(-dt / 0.16)); this.fuel = Math.max(0, this.fuel - (this.push / FULL) * dt);
    // Standing up, or lying down again. Out of fuel past halfway, she stays as she is.
    const want = this.on && this.spark <= 0 ? 0 : this.fuel <= 0 && this.tilt < 0.7 ? this.tilt : FLOP, w = this.on ? 1.72 : 1.15; this.turn += ((want - this.tilt) * w * w - 1.74 * w * this.turn) * dt; this.tilt += this.turn * dt;

    // Where to: what the hand says; and, left alone, back to the way in.
    const m = Math.min(1, Math.hypot(hand.x, hand.y)), ax = RIGHT[0] * hand.x + AHEAD[0] * hand.y, az = RIGHT[1] * hand.x + AHEAD[1] * hand.y; this.hold = m > 0.12 ? Math.min(1, this.hold + dt * 5) : Math.max(0, this.hold - dt * 2.2);
    const flat = Math.min(1.3, (Math.max(0, s) / FLAT) ** 2), blow = lerp(0.1, 0.075, up), gain = Math.max(3, lerp(G * 1.65 * flat, this.push, up)), most = lerp(0.36, 0.3, up), able = Math.max(0.35, gain * most);
    // (On her belly, down the way in. On her engines, straight for the middle of the arms.)
    const home = this.on && this.tilt < 1.35, [cx, cz] = home ? [berth(h), 0] : this.line(Math.max(h, this.in.from)), [dx, dz] = home ? [berth(h - 4), 0] : this.line(Math.max(h - 4, this.in.from)), near = smooth(220, 50, h), kp = lerp(0.2, 0.62, near), kd = lerp(0.9, 1.6, near), pull = lerp(0.4, 1, f.ease) * (1 - lerp(0.8, 0.5, up) * this.hold), lee = -blow * lerp(0.7, 1, f.ease);
    let wx = !lead ? -1.1 * this.vx * up : ax * able + lee * f.wind[0] + pull * (kp * (cx - this.x) + kd * (((dx - cx) / 4) * s - this.vx)), wz = az * able + lee * f.wind[1] + pull * (kp * (cz - this.z) + kd * (((dz - cz) / 4) * s - this.vz)); const l = Math.hypot(wx, wz); if (l > able) { wx *= able / l; wz *= able / l; }
    const quick = lerp(2.6, 3.4, up), tx = clamp(wx / gain, -most, most), tz = clamp(wz / gain, -most, most);
    this.rx += ((tx - this.lx) * quick * quick - 2 * quick * this.rx) * dt; this.rz += ((tz - this.lz) * quick * quick - 2 * quick * this.rz) * dt; this.lx += this.rx * dt; this.lz += this.rz * dt;

    // The engines push along her, and the air on whatever she shows it: her belly, then less and less.
    const g = Math.sqrt((2 * dt) / 1.8); this.gx += -this.gx * (dt / 1.8) + f.gust * g * (this.roll() * 2 - 1) * 1.7; this.gz += -this.gz * (dt / 1.8) + f.gust * g * (this.roll() * 2 - 1) * 1.7;
    const sn = Math.sin(this.tilt), cs = Math.cos(this.tilt), belly = s > 0 ? G * ((s * sn) / FLAT) ** 2 : 0, end = s > 0 ? G * ((s * cs) / SLIM) ** 2 : 0;
    this.vx += (-this.push * sn + belly * cs + gain * this.lx + (f.wind[0] + this.gx - this.vx) * blow) * dt; this.vz += (gain * this.lz + (f.wind[1] + this.gz - this.vz) * blow) * dt; this.vy += (-G + this.push * cs * Math.cos(Math.hypot(this.lx, this.lz)) + belly * sn + end * cs) * dt;
    this.x += this.vx * dt; this.y += this.vy * dt; this.z += this.vz * dt;
    // Her flaps: together to pitch, against each other to roll; folded away once she stands, but for the pair she is held by.
    const a = 0.62 - this.lx * 1.5 - (this.on ? 0.5 * (1 - up) : 0), b = 0.62 + this.lx * 1.5 + (this.on ? 0.5 * (1 - up) : 0), r = this.lz * 1.7, to = [lerp(a + r, 1.15, up), lerp(a - r, 1.15, up), lerp(b + r, 0.06, up), lerp(b - r, 0.06, up)]; for (let i = 0; i < 4; i++) this.flaps[i] += (clamp(to[i], 0, 1.25) - this.flaps[i]) * Math.min(1, dt * 7);
  }

  private meet(s: number) {
    const f = this.f, h = this.h, wide = this.wide, [nx, ny] = this.nose, mid = this.y + SHIP.mid; for (const r of this.rings) if (r.got === null && this.y <= r.y) r.got = Math.hypot(this.x - r.x, this.z - r.z) < r.r + 4;
    if (h < 24 && wide < 14 && this.tilt < 0.6) this.arms = Math.max(0, this.arms - STEP / f.arms); else if (h > 32) this.arms = Math.min(1, this.arms + STEP / 2);
    // The tower, with whichever end of her is nearer.
    const tip = Math.min(this.x + nx * (SHIP.long - SHIP.mid), this.x - nx * SHIP.mid); if (tip - SHIP.wide < -19 && this.x > -44 && Math.abs(this.z) < 6 + SHIP.wide && mid < 152) return this.lose('tower');
    if (h < 34 && h > -30 && this.tilt > 0.75 && wide < 40) return this.lose('flat');
    if (h < 42 && !this.past && this.x < 12 && this.tilt < 0.75) { const gap = lerp(5.2, 14.5, this.arms) - SHIP.wide, over = Math.abs(this.z) - gap; if (over > 0) { if (over > lerp(2.2, 5, f.ease)) return this.lose('arms'); this.touch = Math.max(this.touch, over); this.vz -= Math.sign(this.z) * over * 7 * STEP + this.vz * 1.6 * STEP; } }
    for (const q of this.wrecks) { const y = clamp(this.y, 0, q.tall), d = Math.hypot(this.x - q.x - q.lean[0] * y, this.z - q.z - q.lean[1] * y); if (this.y < q.tall && d < SHIP.wide + 4) return this.lose('wreck'); }
    if (h <= 0 && !this.past) {
      this.past = true; this.off = wide; this.fast = s; const lean = Math.hypot(this.lx, this.lz) + this.tilt, across = Math.hypot(this.vx, this.vz);
      if (wide < lerp(3.2, 7.5, f.ease) && this.arms < 0.45) { if (s < lerp(7.5, 17, f.ease) && across < lerp(3, 7, f.ease) && lean < lerp(0.3, 0.36, f.ease)) { this.end = 'caught'; return; } return this.lose('fast'); }
    }
    const low = mid - SHIP.mid * Math.max(0, ny) - SHIP.wide * Math.abs(nx); if (low <= (Math.abs(this.x) < 16 && Math.abs(this.z) < 16 ? 22 : 1.5)) return this.lose(this.tilt > 0.75 ? 'flat' : this.past && this.wide < 40 ? 'missed' : this.fuel <= 0 ? 'dry' : 'ground');
    if (this.t > 80 || this.y > SHIP.held + f.high + 260) return this.lose('dry');
  }
  private lose(why: End) { if (!this.past) { this.off = this.wide; this.fast = Math.hypot(this.vx, this.vy, this.vz); } this.end = why; }
  wreck(): Wreck { const a = Math.atan2(this.z, this.x), d = clamp(this.wide, 17, 60), r = dice(Math.round(this.x * 97 + this.z * 31 + this.t * 1009)); return { x: Math.cos(a) * d, z: Math.sin(a) * d, lean: [(r() - 0.3) * 0.5 * Math.cos(a), (r() - 0.3) * 0.5 * Math.sin(a)], tall: 18 + r() * 24 }; }
}

/**
 * For engines that give this much of what they should: how high above the arms
 * to light them, and how far out to sea she has to be by then, so that what
 * swings her up also brings her in. Found by falling, once, and kept.
 */
const WAYS = new Map<string, { from: number; side: number }>();
function wayIn(push: number, out: number) {
  const key = `${push} ${out}`, kept = WAYS.get(key); if (kept) return kept; const f: Flight = { n: 0, ship: true, light: 0, from: [0, 0], high: 1400, drift: [0, 0], wind: [0, 0], gust: 0, fuel: 99, push, arms: 1.9, rings: false, out, low: false, ease: 0, twist: '', seed: 1 };
  const fall = (from: number) => { const g = new ShipReturn(f, [], false); g.y = SHIP.held + from; g.vy = -FLAT; let burn = true; while (g.h > 0 && g.t < 40 && g.down > 2) { const like = Math.sqrt(30 + 2 * 7.5 * Math.max(0, g.h - 10)); burn = burn ? g.down > like - 1 : g.down > like + 1; g.fly({ x: 0, y: 0, burn: burn || g.tilt > 0.5 }, false); } return g; };
  // As low as it can be and still stop her, and then some for the hand that does it.
  let lo = 200, hi = 900; for (let i = 0; i < 12; i++) { const mid = (lo + hi) / 2, g = fall(mid); if (g.h > 1 || g.down < 9) hi = mid; else lo = mid; }
  const way = { from: Math.round(hi + 60), side: 11 - fall(hi + 60).x }; WAYS.set(key, way); return way;
}

/** Her flights: what the booster before her was up against, a little kinder, for there is more to her. The same for everybody. */
export function homecoming(n: number, seed = 6151 * n + 29): Flight {
  const k = Math.max(1, Math.round(n / 2)), r = dice(seed), a = r() * Math.PI * 2, ease = clamp(1 - (k - 1) / 5, 0, 1), off = lerp(55, 130, smooth(1, 7, k)), turn = (m: number): [number, number] => { const b = r() * Math.PI * 2; return [Math.cos(b) * m, Math.sin(b) * m]; };
  const f: Flight = { n, ship: true, seed, light: [0, 2, 5, 4, 1, 3, 2, 0][(k - 1) % 8], from: [Math.abs(Math.cos(a)) * off * 0.9 + 8, Math.sin(a) * off], high: lerp(1250, 1120, smooth(1, 7, k)), drift: turn(lerp(1, 5, smooth(1, 6, k))), wind: [0, 0], gust: 0, fuel: lerp(13, 9.6, smooth(1, 7, k)), push: 1, arms: 1.9, rings: true, out: 0, low: false, ease, twist: k === 1 ? 'Starship' : '' };
  const wind = (m: number) => { f.wind = turn(m); f.gust = m * 0.45; }, what = k === 3 ? 'wind' : k === 4 ? 'low' : k === 5 ? 'out' : k === 6 ? 'dark' : k > 6 ? ['wind', 'engines', 'dark', 'arms', 'thirst', 'out', 'low'][Math.floor(r() * 7)] : '';
  if (what === 'wind') { wind(lerp(6, 12, smooth(3, 8, k))); f.twist = 'Wind'; } else if (what === 'engines') { f.push = lerp(0.95, 0.9, smooth(5, 9, k)); f.twist = 'Weak engines'; } else if (what === 'arms') { f.arms = 3.2; f.twist = 'Slow arms'; } else if (what === 'dark') { f.rings = false; f.twist = 'No rings'; } else if (what === 'thirst') { f.fuel = 8.6; f.twist = 'Low fuel'; } else if (what === 'out') { f.out = 0.9; f.twist = 'Engine out'; } else if (what === 'low') { f.low = true; f.twist = 'Low cloud'; }
  if (what !== 'wind') wind(lerp(1, 7, smooth(1, 9, k))); return f;
}
