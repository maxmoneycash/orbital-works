/**
 * The flagship: NASA's Roman Space Telescope, flown from the rocket to L2.
 *
 * No rendering here, like sim.ts, so it plays the same in the app and in
 * scripts/roman-balance.ts. The sky is real: the path, the Sun and the ground
 * stations come through `RomanSky`. The machine is real where it is public:
 * what unfolds and how long it takes to move, and how far from the Sun it may
 * look. What is wrong with its course, the propellant, the battery and the
 * storm are made up for play, and the brief says so.
 *
 * What it is judged on is what a real mission is: the propellant left when it
 * gets there, which is how many years it can stay.
 */
export interface Vec { x: number; y: number; z: number }

export interface RomanSky {
  /** The end of JPL's published path, Unix seconds: past it the path is simulated. */
  published: number;
  /** The moment to settle at L2. */
  arrival: number;
  distKm(t: number): number;
  l2Km(t: number): number;
  /** Unit vector from Roman to the Sun (equatorial). */
  sun(t: number): Vec;
  /** The station that hears it now, or null. */
  station(t: number): string | null;
}

/** 30 August 2026, 07:26 EDT. */
export const ROMAN_LAUNCH = Date.UTC(2026, 7, 30, 11, 26) / 1000;
/** The player takes over free of the rocket, as New Norcia first hears it. */
export const ROMAN_START = Date.UTC(2026, 7, 30, 12, 20) / 1000;

const HOUR = 3600, DAY = 86400;
export const ROMAN = {
  /** Propellant at separation, m/s. */
  startDv: 80,
  /** Holding station and turning at L2 uses this much a year, m/s. */
  yearDv: 4.4,
  /** Fewer years than this at L2 is no mission. */
  minYears: 1,
  /** What any burn costs on top: the turn there and back. */
  turnDv: 0.8,
  /** Under this, m/s off course, a burn costs about as much as it saves. */
  worth: 1.8,
  /** A burn in two legs, with the Sun kept on the shield, costs this much more. */
  split: 1.3,
  /** Push, m/s each second: a little engine on eight tonnes. */
  accel: 0.02,
  /** Settling at L2 with nothing off course, m/s. */
  insertDv: 10,
  /** The Sun down the barrel once. Two of these and the optics are gone. */
  sunHit: 60,
  /** Radiation the star trackers can see through, percent of the peak. */
  radLimit: 25,
  /** In safe mode thrusters hold it steady, m/s an hour. */
  leak: 2.4,
  /** How far from the Sun it may look, degrees. */
  look: [54, 126] as [number, number],
} as const;

export type PartId = 'array' | 'antenna' | 'visor';
export const PARTS: { id: PartId; name: string; heat: number; move: number }[] = [
  { id: 'array', name: 'Solar array and lower shade', heat: 0, move: 300 },
  // The swing took about four minutes, and the visor about eight.
  { id: 'antenna', name: 'High-gain antenna', heat: 4 * HOUR, move: 240 },
  { id: 'visor', name: 'Aperture cover', heat: 9 * HOUR, move: 480 },
];
const PART = Object.fromEntries(PARTS.map((p) => [p.id, p])) as Record<PartId, (typeof PARTS)[number]>;

export type SafeId = 'antenna' | 'trackers' | 'wheels';
/** Minutes each takes, over the low-gain antenna; the big dish halves the last two. */
export const SAFE_MIN: Record<SafeId, number> = { antenna: 8, trackers: 14, wheels: 8 };

export interface Field { id: string; name: string; ra: number; dec: number; note: string }
export const FIELDS: Field[] = [
  { id: 'bulge', name: 'Galactic bulge', ra: 267.9, dec: -29, note: 'the heart of the Milky Way' },
  { id: 'andromeda', name: 'Andromeda', ra: 10.7, dec: 41.3, note: 'the galaxy next door' },
  { id: 'cosmos', name: 'COSMOS field', ra: 150.1, dec: 2.2, note: 'a clear view of far galaxies' },
  { id: 'pleiades', name: 'Pleiades', ra: 56.8, dec: 24.1, note: 'young bright stars' },
];

export type RomanOutcome = 'won' | 'lost-power' | 'lost-optics' | 'lost-l2' | 'lost-dry' | null;
export type Tone = 'info' | 'good' | 'bad';
/** `n` counts the lines: two may be written in the same second. */
export interface RomanLog { n: number; t: number; text: string; tone: Tone }

const D2R = Math.PI / 180;
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

export class RomanSim {
  t = ROMAN_START;
  dv: number = ROMAN.startDv;
  outcome: RomanOutcome = null;
  /** Counts up when something needs reading: the clock stops there. */
  alert = 0;
  log: RomanLog[] = [];
  contact: string | null = null;

  battery = 100;
  /** Sunlight the optics have taken, percent of what ends them. */
  optics = 0;
  /** Each deployment, 0 folded to 1 latched. */
  parts: Record<PartId, number> = { array: 0, antenna: 0, visor: 0 };
  /** The one under way: heating its hinges, then moving. */
  deploy: { id: PartId; heat: number; moving: boolean } | null = null;

  /** The course correction under way. */
  burn: { split: boolean; turn: number; dv: number; done: number } | null = null;
  burns = 0;
  /** Off course: the burn that would fix it now is `off · (hours since launch + 12)^0.75`. */
  private off: number;
  /** Hours of tracking since the last burn, the dish's counting four times. */
  private tracked = 0;

  /** Safe mode, from the storm until the reaction wheels have it again. */
  safe: { since: number; half: number; dish: boolean; trackers: boolean; job: { id: SafeId; left: number; total: number } | null; rebootUntil: number } | null = null;
  storm: 'ahead' | 'on' | 'past' = 'ahead';
  stormAt: number;

  /** Settling at L2: the burn the player cuts. `shown` is tracking's estimate; what it truly `need`s is close to that. */
  insertion: { need: number; shown: number; done: number; on: boolean } | null = null;
  atL2 = false;

  field: Field | null = null;
  /** Turning to the field, 0 to 1; then what is left of the wobble, arcseconds. */
  slew = 0;
  wobble = 0;
  /** The exposure, and the picture coming down, 0 to 1. */
  expose = 0;
  home = 0;
  shooting = false;
  private smeared = false;

  /** The dice, as one number, so a flight can be put away and picked up. */
  private dice: number;
  private lines = 0;
  private marks: { t: number; id: string }[];
  private warned = new Set<string>();

  constructor(readonly sky: RomanSky, seed = 1) {
    this.dice = seed >>> 0;
    this.off = 1.25 * (0.85 + 0.35 * this.rnd());
    this.contact = sky.station(this.t);
    // The storm comes with most of an hour of contact left, on a day no two flights share.
    this.stormAt = this.passEnd(ROMAN_LAUNCH + (15 + Math.floor(this.rnd() * 5)) * DAY) - 58 * 60;
    let moon = ROMAN_START;
    while (sky.distKm(moon) < 384_400 && moon < ROMAN_START + 10 * DAY) moon += 1800;
    this.marks = [
      { t: moon, id: 'moon' }, { t: ROMAN_LAUNCH + 9 * DAY, id: 'check' }, { t: ROMAN_LAUNCH + 32 * DAY, id: 'check' },
      { t: sky.published, id: 'published' }, { t: sky.arrival, id: 'arrival' },
    ];
    this.say('Free of the rocket and running on battery. New Norcia hears it.', 'info', false);
  }

  private rnd() {
    const a = this.dice = (this.dice + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** The whole flight as text, to pick up again after a reload. */
  pack(): string { return JSON.stringify({ ...this, sky: undefined, warned: [...this.warned] }); }
  /** Check a saved flight before waiting for its sky. Only flight data can come from storage. */
  static prepareResume(text: string): (sky: RomanSky) => RomanSim {
    const v = JSON.parse(text);
    if (!Number.isFinite(v?.t) || v.t < ROMAN_START || !Number.isFinite(v.dv) ||
        !PARTS.every(p => Number.isFinite(v.parts?.[p.id])) || !Array.isArray(v.log) ||
        !Array.isArray(v.warned) || !Array.isArray(v.marks) ||
        Object.keys(v).some(key => key === 'sky' || key in RomanSim.prototype)) throw new Error('not a flight');
    return sky => Object.assign(new RomanSim(sky), v, { warned: new Set<string>(v.warned) });
  }
  static unpack(text: string, sky: RomanSky): RomanSim { return RomanSim.prepareResume(text)(sky); }

  get hours() { return (this.t - ROMAN_LAUNCH) / HOUR; }
  get day() { return Math.floor(this.hours / 24); }
  private get growth() { return Math.pow(this.hours + 12, 0.75); }
  /** The burn that would put it back on course now, m/s. It grows for as long as it is left. */
  get miss() { return this.off * this.growth; }
  /** What it would be some hours from now. */
  missIn(hours: number) { return this.off * Math.pow(this.hours + 12 + hours, 0.75); }
  /** How well tracking knows it, as a share. */
  get sigma() { return Math.max(0.03, 0.35 / (1 + this.tracked / 3)); }
  get years() { return this.dv / ROMAN.yearDv; }
  /** What it is judged on: optics that have looked at the Sun are worth fewer years, bronze at best. */
  get score() { return Math.round((this.optics >= ROMAN.sunHit ? Math.min(this.years, 6.9) : this.years) * 10) / 10; }
  get radiation() { return this.safe ? 100 * Math.pow(0.5, (this.t - this.safe.since) / 60 / this.safe.half) : 0; }
  burnCost(split: boolean) { return this.miss * (split ? ROMAN.split : 1) + ROMAN.turnDv; }
  /** Hours late (or early) for the settling burn, and what that does to its cost. */
  get lateness() { return 1 + Math.abs(this.t - this.sky.arrival) / HOUR / 40; }
  get insertCost() { return (ROMAN.insertDv + this.miss) * this.lateness; }
  /** Near enough to L2 to settle. */
  get arriving() { return !this.atL2 && this.t >= this.sky.arrival - 12 * HOUR; }
  sunAngle(f: Field) {
    const s = this.sky.sun(this.t), c = Math.cos(f.dec * D2R);
    return Math.acos(clamp(s.x * c * Math.cos(f.ra * D2R) + s.y * c * Math.sin(f.ra * D2R) + s.z * Math.sin(f.dec * D2R), -1, 1)) / D2R;
  }
  /** Milestones reached, for what a lost flight still pays. */
  get milestones() { return PARTS.filter((p) => this.parts[p.id] >= 1).length + (this.burns > 0 ? 1 : 0) + (this.storm === 'past' ? 1 : 0) + (this.atL2 ? 1 : 0); }

  /** The speed to watch what is happening at, or null when nothing is moving. */
  get pace(): number | null {
    if (this.deploy?.moving) return 55;
    if (this.burn) return this.burn.turn > 0 ? 100 : Math.max(40, this.burn.dv / ROMAN.accel / 7);
    if (this.insertion?.on) return 32;
    if (this.safe?.job) return this.contact ? 110 : null;
    if (this.field && this.slew < 1) return 70;
    if (this.shooting) return this.expose < 1 ? 45 : this.contact ? 40 : null;
    return null;
  }
  /** Whether an order can go up. */
  get canOrder() { return !this.outcome && !!this.contact; }

  /** Settling, turning to a field or taking the picture: nothing may swing out now. */
  private get occupied() { return !!this.insertion?.on || this.shooting || (!!this.field && this.slew < 1); }

  /** Seconds of heating before a part can move. Without the dish, telemetry crawls and the cover's booms take longer to check. */
  heatFor(id: PartId) { return PART[id].heat * (id === 'visor' && this.parts.antenna < 1 ? 4 / 3 : 1); }

  /* -------------------------------------------------------------- orders -- */

  unfold(id: PartId): boolean {
    if (!this.canOrder || this.safe || this.parts[id] > 0 || this.deploy?.moving || this.deploy?.id === id || this.burn || this.occupied) return false;
    if (this.deploy) this.say(`${PART[this.deploy.id].name} let go cold: its hinges will need heating again.`, 'info', false);
    const heat = this.heatFor(id);
    this.deploy = { id, heat, moving: false };
    if (heat) this.say(`Heating the ${id === 'visor' ? 'cover’s booms' : 'antenna’s hinge'}: ${Math.round(heat / HOUR)} hours.`, 'info', false);
    return true;
  }

  correct(split: boolean): boolean {
    if (!this.canOrder || this.safe || this.burn || this.deploy?.moving || this.atL2 || this.arriving) return false;
    const dv = this.burnCost(split);
    if (dv > this.dv) return false;
    this.burn = { split, turn: 300, dv, done: 0 };
    return true;
  }

  recover(id: SafeId): boolean {
    const s = this.safe;
    if (!this.canOrder || !s || s.job) return false;
    if (id === 'antenna' ? s.dish || this.parts.antenna < 1 : id === 'trackers' ? s.trackers || this.rebooting : !s.trackers) return false;
    const total = SAFE_MIN[id] * 60 * (s.dish && id !== 'antenna' ? 0.5 : 1);
    s.job = { id, left: total, total };
    return true;
  }

  /** Light the engine to settle at L2; `cut` ends it. The computer cuts it only once it is well past. */
  settle(): boolean {
    if (this.outcome || this.safe || !this.arriving || this.insertion?.on || this.burn || this.deploy?.moving) return false;
    const err = 1 + this.sigma * (this.rnd() - 0.5);
    this.insertion = { need: this.insertCost * err, shown: this.insertCost, done: 0, on: true };
    return true;
  }
  cut(): boolean {
    const b = this.insertion;
    if (!b?.on) return false;
    b.on = false;
    const short = b.need - b.done;
    if (short > b.need * 0.25) {
      // Not enough to stay: what was done counts, and the rest is still to do.
      this.off = Math.max(0.0005, (short / this.lateness - ROMAN.insertDv) / this.growth);
      this.say(`Cut too soon: ${short.toFixed(1)} m/s still to go. It is drifting past L2. Burn again.`, 'bad');
      if (short / this.lateness < ROMAN.insertDv) this.off = 0.0005;
      return true;
    }
    const mend = 1.6 * Math.abs(short);
    if (mend > this.dv) { this.dv = 0; this.end('lost-l2', 'The tanks are dry before the orbit is right. It drifts past L2.'); return true; }
    this.dv -= mend;
    if (this.years < ROMAN.minYears) { this.end('lost-l2', 'At L2 with the tanks all but dry: it cannot stay.'); return true; }
    this.atL2 = true;
    this.say(mend < 0.4 ? 'Roman is at L2, right on the mark. Choose what it looks at first.' : `Roman is at L2. Putting the cut right took ${mend.toFixed(1)} m/s. Choose what it looks at first.`, 'good');
    return true;
  }

  aim(id: string): boolean {
    const f = FIELDS.find((x) => x.id === id);
    if (!f || !this.atL2 || this.outcome || this.shooting || this.deploy?.moving || (this.field && this.slew < 1) || this.field?.id === id) return false;
    this.field = f;
    this.slew = 0;
    this.wobble = 0;
    return true;
  }
  /** Take the picture: only with the dish out, the one way to send it home. */
  shoot(): boolean {
    if (!this.field || this.slew < 1 || this.shooting || this.outcome || this.parts.antenna < 1) return false;
    this.smeared = this.wobble > 0.1;
    this.shooting = true;
    this.expose = this.home = 0;
    return true;
  }

  /* --------------------------------------------------------------- clock -- */

  /** Fly on to `t`, or to the first thing that needs reading. */
  advanceTo(t: number) {
    const a = this.alert;
    while (this.t < t && this.alert === a && !this.outcome) this.step(Math.min(t - this.t, this.stride()));
  }

  private stride() {
    if (this.insertion?.on) return 1;
    if (this.burn || this.deploy?.moving || this.safe || this.shooting || (this.field && this.slew < 1)) return 5;
    const next = this.marks[0]?.t ?? Infinity;
    let d = this.hours < 100 ? 60 : 600;
    if (this.deploy && this.deploy.heat > 0) d = Math.min(d, this.deploy.heat);
    if (next > this.t) d = Math.min(d, next - this.t);
    if (this.storm === 'ahead' && this.stormAt > this.t) d = Math.min(d, this.stormAt - this.t);
    return Math.max(1, d);
  }

  private step(dt: number) {
    this.t += dt;
    const h = dt / HOUR;
    this.contact = this.sky.station(this.t);
    if (this.contact && !this.safe) this.tracked += h * (this.parts.antenna >= 1 ? 4 : 1);

    // Power: the battery until the array is open, faster with heaters on.
    if (this.parts.array >= 1) this.battery = Math.min(100, this.battery + 40 * h);
    else {
      this.battery -= (this.deploy && this.deploy.id !== 'array' ? 55 : 30) * h;
      for (const at of [50, 20]) if (this.battery < at && this.once(`batt${at}`)) this.say(`Battery at ${at}%. Nothing charges it until the array is open.`, 'bad');
      if (this.battery <= 0) { this.battery = 0; this.end('lost-power', 'The battery is flat. Roman has gone quiet.'); return; }
    }
    // Stray sunlight, until the cover is up.
    if (this.parts.visor < 1) this.warm(0.7 * h, 'stray sunlight', true);
    if (this.outcome) return;

    this.stepDeploy(dt);
    this.stepBurn(dt);
    this.stepSafe(dt);
    this.stepInsertion(dt);
    this.stepLook(dt);
    if (this.outcome) return;

    // Tracking good enough to act on.
    if (!this.safe && !this.burn && !this.atL2 && this.sigma < 0.05 && this.miss > ROMAN.worth && this.hours > 5 && this.once(`track${this.burns}`)) {
      this.say(`Tracking is good to ${Math.round(this.sigma * 100)}%: ${this.miss.toFixed(1)} m/s off course, and growing.`, 'info');
    }
    // The storm waits for a burn to end.
    if (this.storm === 'ahead' && this.t >= this.stormAt && !this.burn && !this.deploy?.moving) {
      this.storm = 'on';
      this.safe = { since: this.t, half: 16 + 3 * this.rnd(), dish: false, trackers: false, job: null, rebootUntil: 0 };
      this.say('A solar storm has blinded the star trackers. Roman is in safe mode, holding itself on thrusters.', 'bad');
      return;
    }
    while (this.marks.length && this.t >= this.marks[0].t) this.mark(this.marks.shift()!.id);
    if (this.arriving && !this.insertion?.on && this.t > this.sky.arrival + HOUR) {
      const late = Math.floor((this.t - this.sky.arrival) / (12 * HOUR));
      if (late >= 1 && this.once(`late${late}`)) this.say(`${late * 12} hours past the mark, and the burn to stay is up to ${this.insertCost.toFixed(1)} m/s.`, 'bad');
      if (this.t > this.sky.arrival + 4 * DAY || this.insertCost > this.dv + 20) this.end('lost-l2', 'Too late to stop. It sails past L2.');
    }
  }

  private stepDeploy(dt: number) {
    const d = this.deploy;
    if (!d) return;
    if (d.heat > 0) { d.heat = Math.max(0, d.heat - dt); return; }
    // It moves only where someone can watch it, and not under thrust.
    if (!d.moving) {
      if (!this.contact || this.burn || this.safe || this.occupied) return;
      d.moving = true;
      this.alert++;
      return;
    }
    const p = this.parts[d.id] = Math.min(1, this.parts[d.id] + dt / PART[d.id].move);
    if (p < 1) return;
    this.deploy = null;
    if (d.id === 'array') this.say('Array and shade open: Roman makes its own power, with its shield to the Sun.', 'good');
    else if (d.id === 'antenna') this.say('The antenna is out and on Earth. Tracking is four times faster.', 'good');
    else this.say('The cover is up. The optics are in the dark, whichever way it turns.', 'good');
  }

  private stepBurn(dt: number) {
    const b = this.burn;
    if (!b) return;
    if (b.turn > 0) { b.turn = Math.max(0, b.turn - dt); return; }
    const use = Math.min(b.dv - b.done, ROMAN.accel * dt);
    b.done += use;
    this.dv = Math.max(0, this.dv - use);
    // Straight at it swings the barrel round to the Sun; without the cover, it looks right in.
    if (!b.split && this.parts.visor < 1) this.warm(ROMAN.sunHit * (use / b.dv), 'the Sun down the barrel');
    if (this.outcome || b.dv - b.done > 1e-6) return;
    const left = this.miss * this.sigma * (0.6 + 0.8 * this.rnd()) + 0.15;
    this.off = left / this.growth;
    this.burn = null;
    this.burns++;
    this.tracked = 0;
    const struck = !b.split && this.parts.visor < 1;
    this.say(`Burn complete: ${b.dv.toFixed(1)} m/s. About ${left.toFixed(1)} still to put right${struck ? ', and the optics looked at the Sun: bronze at best now, and not again' : '; tracking starts again'}.`, struck ? 'bad' : 'good');
  }

  private stepSafe(dt: number) {
    const s = this.safe;
    if (!s) return;
    this.dv = Math.max(0, this.dv - ROMAN.leak * (dt / HOUR));
    if (this.dv <= 0) { this.end('lost-l2', 'Safe mode has burned the last propellant. It drifts past L2.'); return; }
    if (this.radiation < ROMAN.radLimit && this.once('clear')) { this.say(`Radiation is under ${ROMAN.radLimit}%. The star trackers can see again.`, 'info'); }
    if (!this.contact && this.once(`los${Math.floor(this.t / DAY)}`)) this.say('Out of contact, still in safe mode, still spending propellant.', 'bad');
    const j = s.job;
    // Every order is sent and checked over the link.
    if (!j || !this.contact) return;
    j.left -= dt;
    if (j.left > 0) return;
    if (j.id === 'trackers' && this.radiation > ROMAN.radLimit) {
      s.job = null;
      s.rebootUntil = this.t + 12 * 60;
      this.say(`The star trackers are still blind at ${Math.round(this.radiation)}%. They reboot for 12 minutes.`, 'bad');
      return;
    }
    s.job = null;
    if (j.id === 'antenna') { s.dish = true; this.say('The dish is back on Earth. Orders now take half as long.', 'good'); }
    else if (j.id === 'trackers') { s.trackers = true; this.say('It knows where it is. Hand it to the reaction wheels.', 'good'); }
    else {
      const used = ((this.t - s.since) / HOUR) * ROMAN.leak;
      this.safe = null;
      this.storm = 'past';
      this.say(`Out of safe mode. The storm cost ${used.toFixed(1)} m/s.`, 'good');
    }
  }
  /** The star trackers tried too soon, and are starting over. */
  get rebooting() { return !!this.safe && this.safe.rebootUntil > this.t; }

  private stepInsertion(dt: number) {
    const b = this.insertion;
    if (!b?.on) return;
    const use = Math.min(this.dv, ROMAN.accel * dt);
    b.done += use;
    this.dv -= use;
    if (this.dv <= 0 && b.done < b.need * 0.75) { this.end('lost-l2', 'The tanks ran dry in the burn. It drifts past L2.'); return; }
    if (b.done >= b.shown * 1.15 || this.dv <= 0) { this.cut(); }
  }

  private stepLook(dt: number) {
    const f = this.field;
    if (!f || !this.atL2) return;
    if (this.slew < 1) {
      this.slew = Math.min(1, this.slew + dt / 360);
      const a = this.sunAngle(f);
      if (this.slew > 0.5 && a < ROMAN.look[0]) {
        this.field = null; this.slew = 0;
        this.warm(ROMAN.sunHit, 'the Sun down the barrel');
        if (!this.outcome) { this.say(`${f.name} is ${Math.round(a)}° from the Sun: sunlight reached the optics before it could turn back. Bronze at best now.`, 'bad'); this.waste(3); }
      } else if (this.slew > 0.5 && a > ROMAN.look[1]) {
        this.field = null; this.slew = 0;
        this.say(`${f.name} is ${Math.round(a)}° from the Sun: the array lost the light, and it turned back on thrusters. 3 m/s.`, 'bad');
        this.waste(3);
      } else if (this.slew >= 1) {
        this.wobble = 1.6;
        this.say(`On ${f.name}, and still swinging. It needs to hold within 0.1 arcseconds.`, 'info');
      }
      return;
    }
    if (this.wobble > 0) {
      const was = this.wobble;
      this.wobble *= Math.pow(0.5, dt / 240);
      if (was > 0.1 && this.wobble <= 0.1) this.say('Steady. Take the picture.', 'good');
    }
    if (!this.shooting) return;
    if (this.expose < 1) { this.expose = Math.min(1, this.expose + dt / 300);
      if (this.expose >= 1 && this.smeared) {
        this.shooting = false;
        this.expose = 0;
        this.say('Smeared: it was still swinging. Pointing it again cost 2 m/s.', 'bad');
        this.waste(2);
      }
      return;
    }
    // The picture comes down over the dish, to whoever can hear it.
    if (!this.contact) return;
    this.home = Math.min(1, this.home + dt / 200);
    if (this.home >= 1) this.end('won', 'First light is home.');
  }

  /** Propellant thrown away at L2; under a year of it left, there is no mission. */
  private waste(dv: number) {
    this.dv = Math.max(0, this.dv - dv);
    if (this.years < ROMAN.minYears) this.end('lost-dry', 'The tanks are all but dry. Roman cannot hold its place at L2.');
  }

  private mark(id: string) {
    const off = `${this.miss.toFixed(1)} m/s off course`;
    if (id === 'moon') this.say(`Past the Moon’s distance, ${off}.`, 'info');
    else if (id === 'check') this.say(`${off[0].toUpperCase()}${off.slice(1)}. Left alone it is ${this.missIn((this.sky.arrival - this.t) / HOUR).toFixed(0)} by arrival.`, 'info');
    else if (id === 'published') this.say(`JPL’s published path ends here. The rest is simulated. ${off[0].toUpperCase()}${off.slice(1)}.`, 'info');
    else if (id === 'arrival') this.say('Closest to L2. This is the moment to burn, and cut it on the number.', 'info');
  }

  /* -------------------------------------------------------------- lookahead -- */

  /** When the link that is up now goes down (or the next one does). */
  passEnd(from = this.t) {
    let t = from;
    while (!this.sky.station(t) && t < from + DAY) t += 300;
    while (this.sky.station(t) && t < from + 3 * DAY) t += 300;
    return t;
  }
  passStart(from = this.t) {
    let t = from;
    while (!this.sky.station(t) && t < from + 2 * DAY) t += 300;
    return t;
  }

  /** The next moment worth stopping the clock at. */
  nextStop(): number {
    const c: number[] = [];
    const s = this.safe, d = this.deploy;
    if (s) {
      if (s.job) c.push(this.contact ? this.t + s.job.left : this.passStart() + s.job.left);
      else if (!this.contact) c.push(this.passStart() + 30);
      else if (this.rebooting) c.push(s.rebootUntil);
      else if (this.radiation >= ROMAN.radLimit) c.push(s.since + s.half * 60 * Math.log2(100 / ROMAN.radLimit) + 10);
      else c.push(this.passEnd());
      return Math.min(...c);
    }
    if (this.atL2) {
      if (this.field && this.slew >= 1 && this.wobble > 0.1 && !this.shooting) return this.t + 240 * Math.log2(this.wobble / 0.1) + 5;
      if (d && !d.moving) return this.passStart(this.t + d.heat) + 10;
      return this.contact ? this.t + 600 : this.passStart() + 30;
    }
    if (d && !d.moving) c.push(this.passStart(this.t + d.heat) + 10);
    if (this.parts.array < 1 && !d) c.push(this.t + Math.max(60, ((this.battery - (this.battery > 50 ? 50 : this.battery > 20 ? 20 : 0)) / 30) * HOUR));
    // Out of contact with something to send: when the next station rises.
    if (!this.contact && !d && this.parts.visor < 1) c.push(this.passStart() + 30);
    if (!this.burn && this.sigma >= 0.05 && this.miss > ROMAN.worth && this.contact && !this.warned.has(`track${this.burns}`)) {
      c.push(this.t + Math.max(600, ((6.05 * 3 - this.tracked) / (this.parts.antenna >= 1 ? 4 : 1)) * HOUR));
    }
    if (this.storm === 'ahead') c.push(this.stormAt);
    if (this.marks.length) c.push(this.marks[0].t);
    if (this.arriving) c.push(this.t + 3 * HOUR);
    return Math.min(...c.filter((x) => x > this.t)) || this.t + HOUR;
  }

  private warm(by: number, why: string, stray = false) {
    this.optics = Math.min(100, this.optics + by);
    if (this.optics >= 100) this.end('lost-optics', `The optics are ruined: ${why}.`);
    else if (stray) for (const at of [30, 70]) if (this.optics > at && this.once(`warm${at}`)) this.say(`The optics have taken ${at}% of the sunlight they can stand. Put the cover up.`, 'bad');
  }
  private once(id: string) { if (this.warned.has(id)) return false; this.warned.add(id); return true; }
  private say(text: string, tone: Tone, stop = true) { this.log.push({ n: this.lines++, t: this.t, text, tone }); if (stop) this.alert++; }
  private end(o: RomanOutcome, text: string) {
    if (this.outcome) return;
    this.outcome = o;
    this.deploy = null; this.burn = null;
    if (this.insertion) this.insertion.on = false;
    this.say(text, o === 'won' ? 'good' : 'bad');
  }
}
