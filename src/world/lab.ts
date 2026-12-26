/** A bench for the way out (out.ts). Development only: /out-lab.html */
import * as THREE from 'three';
import { Out } from './out';
import { Lead } from './lead';
import { skyTurn } from './heavens';
const w = window as unknown as Record<string, unknown>, q = new URLSearchParams(location.search), c = document.querySelector('canvas')!, r = new THREE.WebGLRenderer({ canvas: c, antialias: true, preserveDrawingBuffer: true }); r.setPixelRatio(+(q.get('dpr') ?? 1)); r.setSize(innerWidth, innerHeight); r.autoClear = false;
const stars = new THREE.TextureLoader().loadAsync('/textures/stars.webp').then((t) => { t.flipY = false; t.needsUpdate = true; return t; }), lead = new Lead(r), out = new Out(r, stars, lead, skyTurn(), q.has('lite'), false, { onMove: (k) => (w.k = k), onPass: (id) => (w.passing = id) });
w.out = out; w.lead = lead; w.THREE = THREE;
/** On to so many seconds after the start, every planet that is near then loaded, and drawn. */
w.seek = async (t: number, wait = 4000) => {
  const o = out as unknown as Record<string, any>; r.setSize(innerWidth, innerHeight); if (!out.on || t < (o.sum ?? 0)) { out.enter('earth'); o.sum = 0; } const draw = o.draw; o.draw = () => {}; while (o.sum < t - 1e-6) { const d = Math.min(1 / 30, t - o.sum); out.frame(d); o.sum += d; } o.draw = draw; await o.fetch();
  for (let i = 0, t0 = performance.now(); performance.now() - t0 < wait && (i < 3 || !lead.ship.ready || [...o.balls.values()].some((b: any) => b.asked && b.lit < 1)); i++) { await new Promise((n) => setTimeout(n, 30)); for (const b of o.balls.values() as Iterable<any>) if (b.there) b.lit = 1; out.frame(1e-5); } out.frame(1e-5); const n = out.now; return { t, leg: o.leg, at: n.at, near: +n.near.toFixed(2), km: Math.round(n.km), speed: Math.round(n.speed), light: +n.light.toFixed(1), unsure: +n.unsure.toFixed(3), k: +(w.k as number).toFixed(2) };
};
w.pic = () => c.toDataURL('image/jpeg', 0.9);
stars.then(() => { out.chart(); w.long = out.long; document.title = 'ready'; });
