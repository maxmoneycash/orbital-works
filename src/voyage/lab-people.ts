/**
 * How easy is she to fly? People, for the bench (lab.ts): they see where the next ring is on the
 * screen, a little late, and move a mouse, a thumb or keys toward it with a hand that is not quite
 * steady. `map` is what the screen makes of that (hands.ts, as VoyageView.svelte uses it), so what is
 * measured is all of it: the hand, the steering, the help and the camera.
 */
import type { Voyage, Steer } from './engine';
export interface Person { name: string; /** Seconds behind what is seen. */ late: number; /** How far the hand wanders, share of the screen's height. */ shake: number; /** Holds the boost down: all the time, when it is about ahead, or never. */ boost: 'always' | 'ahead' | 'never'; by: 'mouse' | 'thumb' | 'keys' }
export const PEOPLE: Person[] = [
  { name: 'careful', late: 0.24, shake: 0.03, boost: 'ahead', by: 'mouse' }, { name: 'flat out', late: 0.26, shake: 0.04, boost: 'always', by: 'mouse' }, { name: 'beginner', late: 0.36, shake: 0.08, boost: 'always', by: 'mouse' },
  { name: 'thumb', late: 0.30, shake: 0.06, boost: 'always', by: 'thumb' }, { name: 'keys', late: 0.26, shake: 0.0, boost: 'always', by: 'keys' },
];
type Push = Pick<Steer, 'x' | 'y' | 'to'>;
export interface Hands { mouse(x: number, y: number, w: number, h: number): Push; thumb(dx: number, dy: number, w: number, h: number): Push; keys(x: number, y: number, dt: number): Push }
type Any = Record<string, any>;
/** Seconds to a step: as a slow screen would have it. */
const DT = 1 / 40;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v)), dice = (seed: number) => { let s = (seed * 7919 + 13) % 2147483647; return () => (s = (s * 16807) % 2147483647) / 2147483647; };

/** One hand: what it does about something seen at (x, y) on the page, or only known to be that way (turn), off it. */
export function hand(p: Person, map: Hands, w: number, h: number, seed: number) {
  const rnd = dice(seed), past: { x: number; y: number }[] = []; let c = { x: w / 2, y: h / 2 }, wob = [0, 0], hold = { x: 0, y: 0 }, wait = 0;
  return (v: Voyage, dt: number, see: { x: number; y: number; on: boolean; turn: number }): Steer => {
    const R = Math.min(w, h) * 0.40; past.push(see.on ? { x: see.x, y: see.y } : { x: w / 2 + Math.cos(see.turn) * R * 1.15, y: h / 2 - Math.sin(see.turn) * R }); const at = past[Math.max(0, past.length - 1 - Math.round(p.late / dt))];
    wob = wob.map((q) => q * Math.exp(-dt * 2.2) + (rnd() - 0.5) * Math.sqrt(dt) * 4.2 * p.shake); const to = { x: at.x + wob[0] * h, y: at.y + wob[1] * h }, k = 1 - Math.exp(-dt / 0.10), step = { x: (to.x - c.x) * k, y: (to.y - c.y) * k }, far = Math.hypot(step.x, step.y), most = 2.2 * h * dt; if (far > most) { step.x *= most / far; step.y *= most / far; } c = { x: clamp(c.x + step.x, 0, w), y: clamp(c.y + step.y, 0, h) };
    let s: Push;
    if (p.by === 'mouse') s = map.mouse(c.x, c.y, w, h);
    else if (p.by === 'thumb') s = map.thumb((c.x - w / 2) * 0.5, (c.y - h / 2) * 0.5, w, h);
    else { if ((wait -= dt) <= 0) { wait = 0.09 + rnd() * 0.08; const dx = (at.x - w / 2) / w, dy = (h / 2 - at.y) / h; hold = { x: Math.abs(dx) > 0.055 ? Math.sign(dx) : 0, y: Math.abs(dy) > 0.075 ? Math.sign(dy) : 0 }; } s = map.keys(hold.x, hold.y, dt); }
    const ahead = see.on && Math.abs(at.x - w / 2) < w * 0.16 && Math.abs(at.y - h / 2) < h * 0.3; return { ...s, boost: p.boost === 'always' || (p.boost === 'ahead' && ahead), active: true };
  };
}
/** A lap by somebody. */
export function lapBy(v: Voyage, p: Person, map: Hands, w: number, h: number, seed = 1, most = 110) {
  const e = v as unknown as Any, dt = DT, was = v.onLap, news: string[] = []; let end: { t: number } | null = null, off = 0; v.onLap = (n) => { news.push(n.what); if (n.what === 'done') end = n; if (n.what === 'off') off++; }; v.race(Math.floor(dice(seed)() * v.way!.gates.length)); const go = hand(p, map, w, h, seed); let t = 0, rough = 0, last = 0;
  for (; t < most && !end; t += dt) { const o = v.readout.target ?? { x: w / 2, y: h / 2, on: true, turn: 0 }; v.steer = go(v, dt, o); v.frame(dt, false); const r = e.rate.yaw; rough += Math.abs(r - last); last = r; }
  v.onLap = was; return { t: end ? +(end as { t: number }).t.toFixed(1) : null, missed: v.lap!.missed, off, rough: +(rough / t).toFixed(2) };
}
/** Going to see things, one after another, wherever they are: seconds each, and how many were never got to. */
export function tourBy(v: Voyage, p: Person, map: Hands, w: number, h: number, seed = 1, n = 8) {
  const e = v as unknown as Any, dt = DT, rnd = dice(seed), took: number[] = []; let lost = 0; v.race(0); v.frame(dt, false); e.goal = -1; const go = hand({ ...p, boost: 'ahead' }, map, w, h, seed), things = e.finds as { q: any; id: string }[]; let had = -1;
  for (let i = 0; i < n; i++) {
    let j = 0; do j = Math.floor(rnd() * things.length); while (j === had); had = j; let t = 0; const at = () => e.there(things[j].q), goal = at(), own = goal.clone();
    for (; t < 24; t += dt) { e.goal = -1; e.goalWait = 9; const q = e.seen(at()), s = e.px(q), c = q.clone().applyMatrix4(v.cam.matrixWorldInverse); v.steer = go(v, dt, { x: s.x, y: s.y, on: c.z < 0 && s.x > 0 && s.x < w && s.y > 0 && s.y < h, turn: Math.atan2(c.y, c.x) }); v.frame(dt, false); own.copy(at()); if (Math.hypot(own.x - e.pos.x, own.y - e.pos.y) < 0.16 && Math.abs(own.z - e.pos.z) < 0.4) break; }
    if (t >= 24) lost++; else took.push(t);
  }
  return { each: took.length ? +(took.reduce((a, b) => a + b, 0) / took.length).toFixed(1) : null, lost, of: n };
}
/** Up or down for a while and then let go: how long until she is level again, seconds. */
export function levelBy(v: Voyage, map: Hands, w: number, h: number, up: number) {
  const e = v as unknown as Any, dt = DT; v.race(0); e.pos.z += 0.5; for (let t = 0; t < 1.6; t += dt) { e.goal = -1; e.goalWait = 9; const s = map.mouse(w * 0.5, h * (0.5 - 0.34 * up), w, h); v.steer = { ...s, boost: false, active: true }; v.frame(dt, false); } const top = e.pitch; let t = 0; for (; t < 12 && Math.abs(e.pitch) > 0.1; t += dt) { e.goal = -1; e.goalWait = 9; const s = map.mouse(w / 2, h / 2, w, h); v.steer = { ...s, boost: false, active: true }; v.frame(dt, false); } return { from: +top.toFixed(2), secs: t >= 12 ? null : +t.toFixed(1) };
}
