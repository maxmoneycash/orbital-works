/** A bench for Roman's pictures as places. Development only: /voyage-lab.html?fly=carina */
import { Voyage } from './engine';
import { HANDS } from './hands';
import { PEOPLE, lapBy, tourBy, levelBy, type Hands } from './lab-people';
import { placeById } from './places';
import { FOUND } from './found';
import * as THREE from 'three';
const q = new URLSearchParams(location.search), w = window as unknown as Record<string, unknown>;
if (q.get('fly')) (async () => {
  const c = document.createElement('canvas'); document.querySelector('canvas')?.remove(); document.body.prepend(c);
  const v = new Voyage(c, q.has('lite')); w.voy = v;
  /** What the screen made of a hand until December 2026. */
  const share = (d: number, r: number, dead = 0.07) => { const k = d / r; return Math.abs(k) < dead ? 0 : Math.max(-1, Math.min(1, k - Math.sign(k) * dead)); }, one = (x: number, y: number) => { const l = Math.hypot(x, y); return l > 1 ? { x: x / l, y: y / l } : { x, y }; };
  const BEFORE: Hands = { mouse: (x, y, W, H) => one(share(x - W / 2, W * 0.34), share(H / 2 - y, H * 0.38)), thumb: (dx, dy, W, H) => { const r = Math.min(W, H) * 0.16; return one(dx / r, -dy / r); }, keys: (x, y) => one(x, y) };
  // Compare the two input mappings against the same flight model.
  const NOW: Hands = q.has('before') ? BEFORE : HANDS;
  /** People fly: laps, going to see things, and letting go. seeds: how many times each. */
  w.people = async (o: { seeds?: number; who?: string[]; w?: number; h?: number; tours?: boolean; most?: number } = {}) => {
    const W = o.w ?? 1440, H = o.h ?? 900, t0 = performance.now(), rest = () => new Promise((r) => setTimeout(r)), full = () => performance.now() - t0 > (o.most ?? 40) * 1000; v.size(W, H, 1); if (v.stage === 'picture' || v.stage === 'arriving') { v.hurry(); (w.run as (s: number) => string)(5); } const out: Record<string, unknown> = {};
    for (const p of PEOPLE.filter((p) => !o.who || o.who.includes(p.name))) {
      const laps: ReturnType<typeof lapBy>[] = []; for (let i = 0; i < (o.seeds ?? 4) && !full(); i++) { laps.push(lapBy(v, p, NOW, W, H, i + 1)); await rest(); } const ok = laps.filter((l) => l.t != null), mean = (f: (l: (typeof laps)[0]) => number, l = laps) => +(l.reduce((s, x) => s + f(x), 0) / Math.max(1, l.length)).toFixed(1);
      out[p.name] = { lap: ok.length ? mean((l) => l.t!, ok) : null, missed: mean((l) => l.missed), gaveUp: laps.length - ok.length, lost: mean((l) => l.off), rough: mean((l) => l.rough), of: laps.length }; if (o.tours !== false && !full()) { (out[p.name] as Record<string, unknown>).tour = tourBy(v, p, NOW, W, H, 3, 6); await rest(); }
    }
    out.level = [levelBy(v, NOW, W, H, 1), levelBy(v, NOW, W, H, -1)]; out.secs = +((performance.now() - t0) / 1000).toFixed(0); return out;
  };
  const fit = () => { v.size(innerWidth, innerHeight, +(q.get('dpr') ?? 1)); c.style.width = innerWidth + 'px'; c.style.height = innerHeight + 'px'; }; fit(); w.fit = fit;
  await v.enter(q.has('found') ? FOUND.find((p) => p.id === q.get('fly'))! : placeById(q.get('fly')!)!); w.run = (s: number, dt = 1 / 30) => { for (let t = 0; t < s - 1e-6; t += dt) v.frame(dt, false); for (let i = 0; i < 40; i++) v.frame(0.0001); return [v.stage, v.chosen?.id, [...v.found].join(), JSON.stringify(v.view)].join(' | '); };
  /** Fly through the same starting gate twice. Touching the controls during
   * a tour must leave autopilot available. A manual start still counts. */
  w.checkTakeover = () => {
    if (!v.way || !v.lap) throw new Error('Pick a picture with a race course');
    const cross = (temporary: boolean) => {
      v.race(0);
      v.sail();
      v.take(temporary);
      v.steer = { x: 0, y: 0, boost: false, active: false };
      for (let i = 0; i < 9 * 60; i++) {
        v.frame(1 / 60, false);
        if (v.lap!.on) return true;
      }
      return false;
    };
    const borrowed = cross(true);
    v.sail();
    const resumed = v.auto;
    const manual = cross(false);
    if (borrowed || !resumed || !manual) throw new Error('Tour and race controls interfered');
    return { borrowed, resumed, manual };
  };
  /** Wait for the sharp squares of what is in view. */
  const settle = async (most = 5000) => { const g = (v as unknown as { ground: { settled: boolean; finish(): void } | null }).ground; if (!g) return; for (let t0 = performance.now(), still = 0; still < 9 && performance.now() - t0 < most;) { v.frame(1e-5); still = g.settled ? still + 1 : 0; await new Promise((r) => setTimeout(r, 12)); } g.finish(); v.frame(1e-5); }; w.settle = settle;
  /** Look from an angle: seconds to run first, then round, up, distance. */
  w.shot = async (t: number, az?: number, el?: number, d?: number) => { const o = v as unknown as { now: Record<string, number>; want: Record<string, number> }; if (az != null) for (const x of [o.now, o.want]) { x.az = az; x.el = el!; x.d = d!; } const say = (w.run as (s: number) => string)(t); await settle(); return [say, c.toDataURL('image/jpeg', 0.88)]; };
  /** One lap by itself: along the way with a steady hand, or (late: seconds, shake: 0 to 1) the way a person does, from ring to ring. every: a picture each so many seconds. */
  w.lap = async (o: { late?: number; shake?: number; boost?: boolean; ring?: number; every?: number; most?: number; dt?: number; keen?: number; look?: number; /** Pictures of this size, not of the screen; and none before so many seconds. */ card?: [number, number]; from?: number } = {}) => {
    const e = v as unknown as Record<string, any>, way = e.round as NonNullable<typeof v.way>, dt = o.dt ?? 1 / 60, late = o.late ?? 0, pics: string[] = [], news: string[] = [], held: { x: number; y: number; b: boolean }[] = [], floor: number[] = []; let end: { t: number } | null = null, k = 0, s = 7, wob = [0, 0], fast = 0, all = 0; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647) - 0.5;
    if (e.stage === 'picture' || e.stage === 'arriving') { v.hurry(); (w.run as (s: number) => string)(5); } const was = v.onLap; v.onLap = (n) => { news.push(`${n.what}${n.n}@${n.t.toFixed(1)}${n.gap == null ? '' : `(${n.gap.toFixed(1)})`}`); if (n.what === 'done') end = n; was(n); }; v.race(o.ring ?? 0); k = way.beside(e.pos)[0];
    for (let t = 0, next = 0; t < (o.most ?? 120) && !end; t += dt) {
      [k] = way.beside(e.pos, k, 6, 60); const g = e.gate, f = e.dir().clone(), to = late ? g.p : way.point(k + ((o.look ?? 0.13) + 0.34 * e.speed) * way.per), [x, y] = e.toward(to), bend = Math.max(...[0.12, 0.24, 0.36, 0.48].map((d) => f.angleTo(way.along(k + d * way.per)))), off = g ? g.p.clone().sub(e.pos).angleTo(f) : 0;
      wob = wob.map((q) => q * 0.96 + rnd() * 0.5 * (o.shake ?? 0)); const b = o.boost === false ? false : late ? off < (o.keen ?? 0.42) : bend < (o.keen ?? 0.85); held.push({ x: Math.max(-1, Math.min(1, (late ? 1.25 : 1.6) * x + wob[0])), y: Math.max(-1, Math.min(1, y + 0.4 * wob[1])), b }); const h = held[Math.max(0, held.length - 1 - Math.round(late / dt))]; v.steer = { x: h.x, y: h.y, boost: h.b, active: true }; fast += h.b ? 1 : 0; all++;
      const shoot = !!o.every && t >= next; if (shoot) { if (o.card) { v.frame(dt); if (t > (o.from ?? 0)) { await settle(); pics.push(v.photo(...o.card).toDataURL('image/jpeg', 0.9)); } } else { v.frame(dt); await settle(); pics.push(c.toDataURL('image/jpeg', 0.86)); } next += o.every!; } else v.frame(dt, false); floor.push(e.pos.z);
    }
    v.onLap = was; const L = v.lap!; return { time: end ? (end as { t: number }).t : null, missed: L.missed, rings: way.gates.length, long: +way.long.toFixed(2), boosted: +(fast / all).toFixed(2), code: end ? L.code(placeById(q.get('fly')!)!.lap!.v) : '', news: news.join(' '), pics };
  };
  /** So many seconds of somebody who cannot make up their mind where to fly: how far they got, and everything that went wrong on the way. */
  w.wander = (secs: number, seed = 1, o: { still?: boolean; boost?: number } = {}) => {
    const e = v as unknown as Record<string, any>, dt = 1 / 30, bad: Record<string, number> = {}, say = (k: string) => (bad[k] = (bad[k] ?? 0) + 1); const notes: string[] = []; let s = seed * 7919 + 1; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    if (e.stage !== 'fly') { v.hurry(); (w.run as (t: number) => string)(9); v.fly(); } const to = { x: 0, y: 0, b: false, t: 0 }; let far = 0, gone = 0, sheets = 0, over = e.over, most = 0, low = 9, apart = 0, spin = 0, t = 0; const was = e.pos.clone(), start = new THREE.Vector3(), out = new THREE.Vector3();
    for (; t < secs; t += dt) {
      if ((to.t -= dt) <= 0) { to.t = 0.4 + rnd() * 5; to.x = o.still ? 0 : (rnd() * 2 - 1) * (rnd() < 0.4 ? 0.15 : 1); to.y = o.still ? 0 : (rnd() * 2 - 1) * (rnd() < 0.4 ? 0.15 : 1); to.b = rnd() < (o.boost ?? 0.5); }
      v.steer = { x: to.x, y: to.y, boost: to.b, active: true }; was.copy(e.pos); const k0 = e.over, y0 = e.yaw; v.frame(dt, false); const E = e.endless, p = e.pos, c = v.cam.position; most = Math.max(most, Math.abs(p.x), Math.abs(p.y), Math.abs(p.z));
      // (Carried back to the middle by whole copies: that is no movement.)
      const step = p.distanceTo(was); if (step < 1) { gone += step; out.add(p).sub(was); far = Math.max(far, out.length()); if (e.over !== k0) sheets++; } else if (e.over % 2 !== k0 % 2) say('carried to the other sort of sheet');
      if (![p.x, p.y, p.z, c.x, c.y, c.z, e.yaw, e.pitch, e.speed].every(Number.isFinite)) { say('not a number'); break; } if (step < 1 && step > (e.speed + 0.35) * dt + 0.02) say('jumps');
      const f = E.high(e.over, p.x, p.y), r = E.high(e.over + 1, p.x, p.y); if (e.hole < 0.5 && (p.z < f - 0.02 || p.z > r + 0.02)) say('in the ground'); if (e.hole < 0.3) low = Math.min(low, c.z - E.high(e.eyeOver, c.x, c.y), E.high(e.eyeOver + 1, c.x, c.y) - c.z); if (e.eyeOver !== e.over && (apart += dt) > 2.5) say('the camera left behind'); if (e.eyeOver === e.over) apart = 0;
      if (c.distanceTo(p) > 1.1) say('far from the ship'); const q = p.clone().project(v.cam); if (t > 3 && (q.z > 1 || Math.abs(q.x) > 1 || Math.abs(q.y) > 1)) { say('off the screen'); if ((bad['off the screen'] ?? 0) % 40 === 1 && notes.length < 12) notes.push([t.toFixed(1), 'at', q.x.toFixed(2), q.y.toFixed(2), q.z.toFixed(2), 'pitch', e.pitch.toFixed(2), 'speed', e.speed.toFixed(2), 'push', e.push.toFixed(1), 'over', e.over, e.eyeOver, 'held', e.held_.toFixed(1), 'eye off', c.distanceTo(p).toFixed(2), 'steer', to.x.toFixed(1), to.y.toFixed(1), 'rest', e.rest].join(' ')); } if (Math.abs(Math.atan2(Math.sin(e.yaw - y0), Math.cos(e.yaw - y0))) > 0.2 && step < 1) say('spun round'); spin = Math.max(spin, e.speed);
    }
    void start; void over; return { minutes: +(t / 60).toFixed(1), flown: +gone.toFixed(1), away: +far.toFixed(1), pictures: +(gone / (2 * v.aspect)).toFixed(0), sheets, 'largest number': +most.toFixed(1), 'camera clear of the ground by': +low.toFixed(3), 'top speed': +spin.toFixed(2), bad, ...(notes.length ? { notes } : {}) };
  };
  document.title = 'ready to fly';
})().catch((e) => { document.title = 'failed ' + e; console.error(e); });
