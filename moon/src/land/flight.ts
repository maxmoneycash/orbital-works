/**
 * Starship coming down to her pad at the Moon base. What she does, 120 times a
 * second; nothing in here draws, reads a clock or rolls a die, so the same
 * flight flown the same way ends the same way.
 *
 * Metres and seconds, from the middle of the pad: x and z as on the map, y up
 * from where she stands. One sixth of the Earth's gravity, and no air: nothing
 * slows her but her engines, and nothing steers her but leaning on them.
 *
 * One hand steers, the other burns, as in the catch at home (src/catch). Whoever
 * flies says only where to; what to lean is worked out here.
 */
export const STEP = 1 / 120;
/** The way in: the Earth and the base ahead of her, the Sun to the right. */
const WAY = (205 * Math.PI) / 180;
export const AHEAD: readonly [number, number] = [Math.sin(WAY), Math.cos(WAY)];
export const RIGHT: readonly [number, number] = [-AHEAD[1], AHEAD[0]];
const G = 1.62;
/** What the engines give, m/s2, and what the small thrusters give without them. */
const FULL = 4.6;
const SIDE = 0.45;
/** How far she may lean, radians. */
const MOST = 0.52;
/** Below this she only comes straight down. */
const PLUMB = 24;

export interface Descent {
  /** Which it is: the first is 1. */
  n: number;
  /** Where it begins: metres up, and metres to go along the way in. */
  high: number;
  far: number;
  /** Metres to the side of the way in. */
  beside: number;
  /** Seconds of a full burn aboard. */
  fuel: number;
  /** Rings of light down to the pad. */
  rings: boolean;
  /** 1 forgives nearly everything, 0 nothing. */
  ease: number;
  /** What is different about this one, in a word or two. */
  twist: string;
}
export interface Hand {
  /** Right, and away: -1 to 1. */
  x: number;
  y: number;
  burn: boolean;
}
export type End = 'landed' | 'fast' | 'tipped' | 'missed' | 'dry' | 'away';
export interface Ring {
  x: number;
  y: number;
  z: number;
  r: number;
  got: boolean | null;
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
export const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

export class Lander {
  t = 0;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** How far she leans, radians: east, and south. */
  lx = 0;
  lz = 0;
  /** What the engines are giving, m/s2. */
  push = 0;
  fuel: number;
  end: End | null = null;
  /** Off the middle, and how fast, when she touched. */
  off = 0;
  fast = 0;
  rings: Ring[] = [];
  private rx = 0;
  private rz = 0;
  /** What the engines have been giving lately: burnt in pulses, she leans for all of them, and keeps leaning between. */
  private mean = G;
  /** Seconds of help left out: a hand on the stick. */
  private hold = 0;

  constructor(
    readonly d: Descent,
    /** Height of the ground, from where she stands. */
    private readonly ground: (x: number, z: number) => number = () => 0,
  ) {
    const [x, z] = this.line(d.high);
    this.x = x + RIGHT[0] * d.beside;
    this.z = z + RIGHT[1] * d.beside;
    this.y = d.high;
    this.fuel = d.fuel;
    this.vy = -0.9 * this.like(d.high);
    const [x2, z2] = this.line(d.high - 2);
    this.vx = ((x2 - x) / 2) * -this.vy;
    this.vz = ((z2 - z) / 2) * -this.vy;
    for (const h of [0.8, 0.6, 0.42, 0.26, 0.12]) {
      const [rx, rz] = this.line(d.high * h);
      this.rings.push({ x: rx, y: d.high * h, z: rz, r: lerp(17, 34, h), got: null });
    }
  }

  get down() {
    return -this.vy;
  }
  /** Off the middle. */
  get wide() {
    return Math.hypot(this.x, this.z);
  }
  /** How fast she should be coming down at a height, to stop at the pad without hurry. */
  like(h: number) {
    return Math.sqrt(2.2 + 2 * 0.72 * Math.max(0, h - 3));
  }
  /** The way in: where she should be at a height. */
  line(h: number): [number, number] {
    const to = this.d.far * Math.pow(clamp((h - PLUMB) / (this.d.high - PLUMB), 0, 1), 1.16);
    return [-AHEAD[0] * to, -AHEAD[1] * to];
  }

  step(hand: Hand) {
    if (this.end) return;
    const { d } = this;
    const dt = STEP;
    const h = this.y;
    const s = this.down;
    this.t += dt;
    const burning = hand.burn && this.fuel > 0;
    let give = burning ? FULL : 0;
    // The first of them: held down, she burns just hard enough to come down at the speed that is asked for.
    if (burning && d.ease > 0) {
      const wise = clamp((G + 0.72 + (s - this.like(h)) * 0.9) / Math.cos(Math.hypot(this.lx, this.lz)), 0.5, FULL);
      give = lerp(give, wise, Math.sqrt(d.ease));
    }
    this.push += (give - this.push) * (1 - Math.exp(-dt / 0.14));
    this.fuel = Math.max(0, this.fuel - (this.push / FULL) * dt);

    // Where to: what the hand says; and, left alone, back to the way in.
    const m = Math.min(1, Math.hypot(hand.x, hand.y));
    this.hold = m > 0.12 ? Math.min(1, this.hold + dt * 5) : Math.max(0, this.hold - dt * 1.6);
    this.mean += (this.push - this.mean) * (1 - Math.exp(-dt / 1.5));
    const engine = Math.max(1.3, this.mean);
    const able = SIDE + engine * Math.sin(MOST);
    const [cx, cz] = this.line(h);
    const [dx, dz] = this.line(h - 3);
    const near = smooth(180, 30, h);
    const kp = lerp(0.03, 0.16, near);
    const kd = lerp(0.42, 0.85, near);
    const pull = lerp(0.6, 1, d.ease) * (1 - 0.8 * this.hold);
    let wx = (RIGHT[0] * hand.x + AHEAD[0] * hand.y) * able + pull * (kp * (cx - this.x) + kd * (((dx - cx) / 3) * s - this.vx));
    let wz = (RIGHT[1] * hand.x + AHEAD[1] * hand.y) * able + pull * (kp * (cz - this.z) + kd * (((dz - cz) / 3) * s - this.vz));
    const w = Math.hypot(wx, wz);
    if (w > able) {
      wx *= able / w;
      wz *= able / w;
    }
    // Low down she stands up straight, whatever is asked: there is only so much room under her.
    const most = lerp(0.09, MOST, smooth(1, 30, h));
    const tx = clamp(wx / engine, -most, most);
    const tz = clamp(wz / engine, -most, most);
    const quick = 1.9;
    this.rx += ((tx - this.lx) * quick * quick - 2 * quick * this.rx) * dt;
    this.rz += ((tz - this.lz) * quick * quick - 2 * quick * this.rz) * dt;
    this.lx += this.rx * dt;
    this.lz += this.rz * dt;

    // The engines push along her; the small thrusters push where she is asked to go.
    const small = Math.min(1, SIDE / Math.max(SIDE, Math.hypot(wx, wz)));
    this.vx += (this.push * Math.sin(this.lx) + wx * small) * dt;
    this.vz += (this.push * Math.sin(this.lz) + wz * small) * dt;
    this.vy += (this.push * Math.cos(Math.hypot(this.lx, this.lz)) - G) * dt;
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.z += this.vz * dt;
    this.meet(s);
  }

  /** What she flies through, and onto. */
  private meet(s: number) {
    const { d } = this;
    for (const r of this.rings) {
      if (r.got === null && this.y <= r.y) r.got = Math.hypot(this.x - r.x, this.z - r.z) < r.r + 4;
    }
    if (this.y > d.high + 160 || this.t > 170) return this.lose('away');
    if (this.y > this.ground(this.x, this.z)) return;
    const across = Math.hypot(this.vx, this.vz);
    this.off = this.wide;
    this.fast = Math.hypot(across, s);
    if (s > lerp(3.2, 6.5, d.ease)) return this.lose(this.fuel <= 0 ? 'dry' : 'fast');
    if (this.off > 40) return this.lose('missed');
    if (across > lerp(1.7, 3.4, d.ease) || Math.hypot(this.lx, this.lz) > 0.22) return this.lose('tipped');
    this.end = 'landed';
  }

  private lose(why: End) {
    if (why === 'away') this.fast = Math.hypot(this.vx, this.vy, this.vz);
    this.end = why;
  }
}

/** The descents, in order: the same for everybody. Each leaves a little more to the pilot. */
export function descent(n: number): Descent {
  const ease = clamp(1 - (n - 1) / 5, 0, 1);
  const d: Descent = { n, high: 560, far: 640, beside: (n % 2 ? 1 : -1) * lerp(20, 90, smooth(1, 6, n)), fuel: lerp(34, 27, smooth(1, 6, n)), rings: true, ease, twist: '' };
  const what = n === 3 ? 'far' : n === 5 ? 'dark' : n > 6 ? ['thirst', 'dark', 'far', 'wide'][(n * 7) % 4] : '';
  if (what === 'far') {
    d.far = 740;
    d.twist = 'Coming in long';
    d.fuel += 3;
  } else if (what === 'dark') {
    d.rings = false;
    d.twist = 'No rings';
  } else if (what === 'thirst') {
    d.fuel = 24.5;
    d.twist = 'Low fuel';
  } else if (what === 'wide') {
    d.beside *= 1.9;
    d.twist = 'Off course';
  }
  return d;
}
