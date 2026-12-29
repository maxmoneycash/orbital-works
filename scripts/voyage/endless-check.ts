/**
 * Do NASA's pictures really go on for ever? That no copy leaves a gap or sticks out of its neighbour; that what is laid
 * out for flying can be turned back into the picture as it was taken, and a flight in a link into the same flight; that the
 * whole of it can be moved by whole copies, and turned, without anything looking different; and that whichever way somebody
 * looks, from wherever they are, there is a sheet of it.   npx tsx scripts/voyage/endless-check.ts      (sharp reads the maps)
 */
import fs from 'node:fs';
import sharp from 'sharp';
import * as THREE from 'three';
import { APART, layOut, ROUND, type FreeMap, type Slot } from '../../src/voyage/endless';
import { Way } from '../../src/voyage/lap';
import { PLACES } from '../../src/voyage/places';

const dir = 'public/voyage', V = THREE.Vector3; let bad = 0; const is = (ok: unknown, what: string) => { if (!ok) { bad++; console.log('  NOT', what); } };
let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647, between = (a: number, b: number) => a + (b - a) * rnd();
const grey = async (f: string) => { const { data, info } = await sharp(f).greyscale().raw().toBuffer({ resolveWithObject: true }); return { w: info.width, h: info.height, px: (i: number) => data[i * info.channels] }; };

for (const p of PLACES) {
  const was = bad, M = JSON.parse(fs.readFileSync(`${dir}/${p.id}/place.json`, 'utf8')), F = M.free, G = M.ground; if (M.glare) { console.log('ok  ', p.id.padEnd(8), 'towers, side by side'); continue; }
  is(F, `${p.id}: "free" in place.json (scripts/voyage/endless.py)`); if (!F) continue; const m = await grey(`${dir}/${p.id}/free.webp`), h = m.h / 8, n = m.w * h, r = await grey(`${dir}/${p.id}/relief.webp`), rh = r.h / 2;
  const map: FreeMap = { ...F, w: m.w, h, flat: Float32Array.from({ length: n }, (_, i) => F.lo + (m.px(i) / 255) * (F.hi - F.lo)), over: new Uint8Array(n * 4), gain: new Uint8Array(n * 4) }; for (let i = 0; i < n; i++) for (let c = 0; c < 4; c++) map.over[i * 4 + c] = m.px((1 + c) * n + i);
  const relief = { nx: r.w - 1, ny: rh - 1, deep: Float32Array.from({ length: r.w * rh }, (_, i) => G.lo + (r.px(i) / 255) * (G.hi - G.lo)), edge: new Float32Array(r.w * rh) }, A = M.aspect, spot = ([x, y, z]: number[]) => { const k = (2.4 + z) / 2.4; return new V((x * 2 - 1) * A * k, (1 - y * 2) * k, -z); }, points = p.lap!.way.map(spot), lay = () => layOut(A, relief, map, points), E = lay(), W = E.A;

  // ── Whole: every point of a sheet covered, and by copies that lie at one height where they meet ──
  const kinds = [3, 0, 1, 2], o4 = new Uint8Array(4); let thin = 1, out = 0, most = 0;
  for (let q = 0; q < 6000; q++) {
    const X = between(-2 * F.px, 2 * F.px), Y = between(-2 * F.py, 2 * F.py); let cover = 0, top = -9, k = 0;
    for (let kind = 0; kind < 4; kind++) for (let j = -4; j <= 4; j++) for (let i = -8; i <= 8; i++) {
      if ((i & 1) + 2 * (j & 1) !== kind) continue; const cx = i * F.px + j * F.ox, cy = j * F.py, t = (F.turn[0] * i + F.turn[1] * j) % 2 ? -1 : 1, u = 0.5 + (t * (X - cx)) / (2 * A), v = 0.5 - (t * (Y - cy)) / 2; if (u < 0 || u > 1 || v < 0 || v > 1) continue;
      E.edge(map.over, u, v, o4, 0); const a = o4[kinds[kind]] / 255; if (a < 0.02) continue; const z = E.flat(u, v) + kind * 0.0045; if (top - z > 0.0025 && a > 0.1) { out++; most = Math.max(most, top - z); } top = Math.max(top, z); cover += (1 - cover) * a; k++;
    }
    thin = Math.min(thin, cover); is(k < 5, `${p.id}: four copies at most in one place`);
  }
  is(thin > 0.94, `${p.id}: no gap between copies (${thin.toFixed(3)})`); is(out < 12, `${p.id}: no copy sticks out of the next (${out} of 6000 places, by up to ${most.toFixed(4)})`);

  // ── Laid out and as it was taken: there and back ──
  let off = 0, off2 = 0; const a = new V(), b = new V(); for (let q = 0; q < 2000; q++) { a.set(between(-A, A), between(-1, 1), between(-0.6, 1.4)); off = Math.max(off, E.taken(E.laid(a, b), b).distanceTo(a)); a.set(between(-W, W), between(-E.B, E.B), between(-0.4, 1.4)); off2 = Math.max(off2, E.laid(E.taken(a, b), b).distanceTo(a)); }
  is(off < 1e-6 && off2 < 1e-6, `${p.id}: laid out and taken back (${off.toExponential(1)}, ${off2.toExponential(1)})`);
  const way = new Way(points), laid = way.moved((q) => E.laid(q, q)); is(laid.gates.length === way.gates.length && Math.abs(laid.long / way.long - 1) < 0.02 && laid.at.every((q, i) => q.distanceTo(laid.at[(i + 1) % laid.at.length]) < 0.08), `${p.id}: the way round is still one, with its rings`);
  is(laid.at.every((q) => q.z - E.high(0, q.x, q.y) > 0.03), `${p.id}: and it is over the ground all the way`);

  // ── Moved and turned as a whole, nothing looks different ──
  const seen = (e: typeof E, eye: THREE.Vector3, d: THREE.Vector3) => { const g = e.gap(eye), q = new V(); for (let l = 0.02; l < 30; l += 0.02) { q.copy(eye).addScaledVector(d, l); const lo = e.high(g, q.x, q.y), hi = e.high(g + 1, q.x, q.y); if (q.z < lo || q.z > hi) { const c = e.copy(q.z < lo ? g : g + 1, q.x, q.y); return [c.u, c.v, l]; } } return [0, 0, 30]; };
  for (let q = 0; q < 60; q++) {
    const e = lay(), eye = new V(between(-6, 6), between(-6, 6), between(-6, 6)), d = new V().randomDirection(); if (Math.abs(d.z) < 0.15) d.z = 0.3; d.normalize(); const g = e.gap(eye), k = g % 2 ? g + 1 : g, before = seen(e, eye, d), c = e.copy(k, eye.x, eye.y), go = q % 2 ? e.rehome(c, k) : e.wrap(eye.clone().multiplyScalar(3)); if (!go) continue; go.move(eye); if (go.turn < 0) d.set(-d.x, -d.y, d.z); const after = seen(e, eye, d);
    is(before.every((x, i) => Math.abs(x - after[i]) < 0.02), `${p.id}: the same after ${q % 2 ? 'coming home' : 'being carried back'} (${before.map((x) => x.toFixed(2))} and ${after.map((x) => x.toFixed(2))})`);
  }

  // ── Whichever way: for any look from anywhere, a sheet of it. (A bend by angle is worth 1.57 round to the eye's level.) ──
  const cam = new THREE.PerspectiveCamera(64, 1.6, 0.0015, 60); let holes = 0, copies = 0;
  const records = new Set(), origins = new Set();
  let peak = 0;
  for (let q = 0; q < 300; q++) {
    const eye = new V(between(-5, 5), between(-5, 5), between(-5, 5)), d = new V().randomDirection(); { const g = E.gap(eye), lo = E.high(g, eye.x, eye.y) + 0.06, hi = E.high(g + 1, eye.x, eye.y) - 0.06; eye.z = Math.min(hi, Math.max(lo, eye.z)); } cam.position.copy(eye); cam.up.set(0, 0, 1); cam.lookAt(eye.clone().add(d)); cam.updateMatrixWorld(); const slots = E.see(eye, cam, 1, 0.95); copies = Math.max(copies, ...slots.map((x) => x.copies.length));
    // Every visible copy needs its own shader inputs for the entire frame.
    // A turn should reuse them up to the greatest demand seen so far.
    const visible = slots.flatMap(slot => slot.copies);
    peak = Math.max(peak, visible.length);
    is(new Set(visible.map(c => c.o)).size === visible.length, p.id + ': distinct origins across sheets');
    for (const c of visible) { records.add(c); origins.add(c.o); }
    // Which part of a sheet is seen straight along the look: the bend undone, for the level of the sheet.
    const at = (x: Slot) => { const level = x.k * APART - eye.z, up = Math.atan2(d.z, Math.hypot(d.x, d.y)); let lo = 0, hi = 2.15; for (let i = 0; i < 40; i++) { const psi = (lo + hi) / 2, e = Math.atan2(level * Math.cos(psi), ROUND * Math.sin(psi)); if (level < 0 ? e < up : e > up) lo = psi; else hi = psi; } const l = Math.hypot(d.x, d.y) || 1, rad = lo * ROUND, X = eye.x + (d.x / l) * rad, Y = eye.y + (d.y / l) * rad, c = E.copy(x.k, X, Y), cx = c.x - eye.x, cy = c.y - eye.y; return { psi: lo, there: x.copies.some((o) => Math.hypot(o.o.x - cx, o.o.y - cy) < 1e-3), hit: Math.abs(Math.atan2(level * Math.cos(lo), ROUND * Math.sin(lo)) - up) < 0.03 }; };
    let dark = 1; for (const x of slots) { const h = at(x); if (!h.hit || h.psi > 2.1 || !h.there) continue; const own = Math.atan2(Math.abs(x.v) * Math.cos(h.psi), ROUND * Math.sin(h.psi)), f = Math.min(1, Math.max(0, (own - x.edge[0]) / (x.edge[1] - x.edge[0]))); dark *= 1 - (1 - (1 - x.firm) * (1 - f * f * (3 - 2 * f))); } if (dark > 0.12) holes++;
  }
  is(records.size === peak && origins.size === peak, `${p.id}: ${records.size} records, ${origins.size} origins for ${peak} copies at peak`);
  is(holes === 0, `${p.id}: something to see whichever way (${holes} of 300 looks went nowhere)`); is(copies <= 4 * 48, `${p.id}: no more copies than can be drawn (${copies})`);
  console.log(bad === was ? 'ok  ' : 'BAD ', p.id.padEnd(8), `a copy every ${E.map.px.toFixed(2)} by ${E.map.py.toFixed(2)}, covered to ${(thin * 100).toFixed(0)}% at the thinnest, up to ${copies} in sight on a sheet`);
}
console.log(bad ? `${bad} wrong` : 'all good'); process.exit(bad ? 1 : 0);
