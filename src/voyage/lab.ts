/** A bench for Roman's pictures as places. Development only: /voyage-lab.html?fly=carina */
import { Voyage } from './engine';
import { placeById } from './places';
const q = new URLSearchParams(location.search), w = window as unknown as Record<string, unknown>;
if (q.get('fly')) (async () => {
  const c = document.createElement('canvas'); document.querySelector('canvas')?.remove(); document.body.prepend(c);
  const v = new Voyage(c, q.has('lite')); w.voy = v;
  const fit = () => { v.size(innerWidth, innerHeight, +(q.get('dpr') ?? 1)); c.style.width = innerWidth + 'px'; c.style.height = innerHeight + 'px'; }; fit(); w.fit = fit;
  await v.enter(placeById(q.get('fly')!)!); w.run = (s: number, dt = 1 / 30) => { for (let t = 0; t < s - 1e-6; t += dt) v.frame(dt, false); for (let i = 0; i < 40; i++) v.frame(0.0001); return [v.stage, v.chosen?.id, [...v.found].join(), JSON.stringify(v.view)].join(' | '); };
  /** Wait for the sharp squares of what is in view. */
  const settle = async (most = 5000) => { const g = (v as unknown as { ground: { settled: boolean; finish(): void } | null }).ground; if (!g) return; for (let t0 = performance.now(), still = 0; still < 9 && performance.now() - t0 < most;) { v.frame(1e-5); still = g.settled ? still + 1 : 0; await new Promise((r) => setTimeout(r, 12)); } g.finish(); v.frame(1e-5); }; w.settle = settle;
  /** Look from an angle: seconds to run first, then round, up, distance. */
  w.shot = async (t: number, az?: number, el?: number, d?: number) => { const o = v as unknown as { now: Record<string, number>; want: Record<string, number> }; if (az != null) for (const x of [o.now, o.want]) { x.az = az; x.el = el!; x.d = d!; } const say = (w.run as (s: number) => string)(t); await settle(); return [say, c.toDataURL('image/jpeg', 0.88)]; };
  /** One lap by itself: along the way with a steady hand, or (late: seconds, shake: 0 to 1) the way a person does, from ring to ring. every: a picture each so many seconds. */
  w.lap = async (o: { late?: number; shake?: number; boost?: boolean; ring?: number; every?: number; most?: number; dt?: number; keen?: number; look?: number; /** Pictures of this size, not of the screen; and none before so many seconds. */ card?: [number, number]; from?: number } = {}) => {
    const e = v as unknown as Record<string, any>, way = v.way!, dt = o.dt ?? 1 / 60, late = o.late ?? 0, pics: string[] = [], news: string[] = [], held: { x: number; y: number; b: boolean }[] = [], floor: number[] = []; let end: { t: number } | null = null, k = 0, s = 7, wob = [0, 0], fast = 0, all = 0; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647) - 0.5;
    if (e.stage === 'picture' || e.stage === 'arriving') { v.hurry(); (w.run as (s: number) => string)(5); } const was = v.onLap; v.onLap = (n) => { news.push(`${n.what}${n.n}@${n.t.toFixed(1)}${n.gap == null ? '' : `(${n.gap.toFixed(1)})`}`); if (n.what === 'done') end = n; was(n); }; v.race(o.ring ?? 0); k = way.beside(e.pos)[0];
    for (let t = 0, next = 0; t < (o.most ?? 120) && !end; t += dt) {
      [k] = way.beside(e.pos, k, 6, 60); const g = e.gate, f = e.dir().clone(), to = late ? g.p : way.point(k + ((o.look ?? 0.13) + 0.34 * e.speed) * way.per), [x, y] = e.toward(to), bend = Math.max(...[0.12, 0.24, 0.36, 0.48].map((d) => f.angleTo(way.along(k + d * way.per)))), off = g ? g.p.clone().sub(e.pos).angleTo(f) : 0;
      wob = wob.map((q) => q * 0.96 + rnd() * 0.5 * (o.shake ?? 0)); const b = o.boost === false ? false : late ? off < (o.keen ?? 0.42) : bend < (o.keen ?? 0.85); held.push({ x: Math.max(-1, Math.min(1, (late ? 1.25 : 1.6) * x + wob[0])), y: Math.max(-1, Math.min(1, (late ? 1.25 : 1.6) * y + wob[1])), b }); const h = held[Math.max(0, held.length - 1 - Math.round(late / dt))]; v.steer = { x: h.x, y: h.y, boost: h.b, active: true }; fast += h.b ? 1 : 0; all++;
      const shoot = !!o.every && t >= next; if (shoot) { if (o.card) { v.frame(dt); if (t > (o.from ?? 0)) { await settle(); pics.push(v.photo(...o.card).toDataURL('image/jpeg', 0.9)); } } else { v.frame(dt); await settle(); pics.push(c.toDataURL('image/jpeg', 0.86)); } next += o.every!; } else v.frame(dt, false); floor.push(e.pos.z);
    }
    v.onLap = was; const L = v.lap!; return { time: end ? (end as { t: number }).t : null, missed: L.missed, rings: way.gates.length, long: +way.long.toFixed(2), boosted: +(fast / all).toFixed(2), code: end ? L.code(placeById(q.get('fly')!)!.lap!.v) : '', news: news.join(' '), pics };
  };
  document.title = 'ready to fly';
})().catch((e) => { document.title = 'failed ' + e; console.error(e); });
