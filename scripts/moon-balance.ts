/** Can Starship be landed at the Moon base, and lost? Bots fly every descent.   npx tsx scripts/moon-balance.ts */
import { AHEAD, Lander, RIGHT, STEP, descent, type Hand } from '../moon/src/land/flight';
const rnd = (s: number) => { let a = s; return () => ((a = (a * 16807) % 2147483647) / 2147483647); };
/** late: seconds behind; sloppy: how badly the speed is judged; steers: whether it steers at all; -1 holds the burn down, -2 does nothing. */
interface Bot { name: string; late: number; sloppy: number; steers: number }
const BOTS: Bot[] = [{ name: 'steady', late: 0.12, sloppy: 0.05, steers: 1 }, { name: 'person', late: 0.26, sloppy: 0.22, steers: 0.7 }, { name: 'beginner', late: 0.36, sloppy: 0.4, steers: 0 }, { name: 'holds it down', late: 0.3, sloppy: 0, steers: -1 }, { name: 'nobody', late: 0, sloppy: 0, steers: -2 }];
export function fly(n: number, b: Bot, seed: number) {
  const r = rnd(seed * 7919 + 17), d = descent(n), g = new Lander(d), late = Math.round(b.late / STEP), past: Hand[] = []; let wob = 0, burn = false;
  while (!g.end && g.t < 180) {
    wob += (r() - 0.5) * 0.012 * b.sloppy - wob * 0.002; const h: Hand = { x: 0, y: 0, burn: false };
    if (b.steers === -1) h.burn = true; else if (b.steers > -2) {
      const want = Math.max(1.6, g.like(g.y) * (1 + wob * 6)); burn = burn ? g.down > want - 0.6 : g.down > want + 0.6; h.burn = burn;
      if (b.steers > 0) { const [x, z] = g.line(g.y), [x2, z2] = g.line(g.y - 3), ex = x - g.x, ez = z - g.z, e = Math.hypot(ex, ez) || 1, v = Math.min(e * 0.2, Math.sqrt(1.2 * e)), wx = ((x2 - x) / 3) * g.down + (ex / e) * v - g.vx, wz = ((z2 - z) / 3) * g.down + (ez / e) * v - g.vz, q = Math.hypot(wx, wz); if (q > 0.7) { const k = (Math.min(1, q / 4) * b.steers) / q, a = wx * k, c = wz * k; h.x = a * RIGHT[0] + c * RIGHT[1]; h.y = a * AHEAD[0] + c * AHEAD[1]; } }
    }
    past.push(h); g.step(past[Math.max(0, past.length - 1 - late)]);
  }
  return g;
}
const N = 60; let bad = 0; console.log('descent twist           ' + BOTS.map((b) => b.name.padEnd(28)).join(''));
for (let n = 1; n <= 12; n++) {
  const d = descent(n), cells = BOTS.map((b) => { const ends: Record<string, number> = {}; let t = 0, off = 0, left = 0, fast = 0, c = 0; for (let s = 1; s <= N; s++) { const g = fly(n, b, s); ends[g.end!] = (ends[g.end!] ?? 0) + 1; t += g.t; if (g.end === 'landed') { off += g.off; fast += g.fast; left += g.fuel / d.fuel; c++; } } const worst = Object.entries(ends).filter(([k]) => k !== 'landed').sort((a, b) => b[1] - a[1])[0]; return { rate: c / N, text: `${Math.round((c / N) * 100)}% ${c ? `${(off / c).toFixed(1)}m ${(fast / c).toFixed(1)}m/s ${Math.round((left / c) * 100)}%` : ''} ${worst ? worst[0] : ''} ${(t / N).toFixed(0)}s`.padEnd(28) }; });
  console.log(String(n).padEnd(8) + d.twist.padEnd(16) + cells.map((c) => c.text).join('')); const [steady, person, beginner, , nobody] = cells.map((c) => c.rate);
  if (steady < (n < 7 ? 0.8 : 0.5)) { bad++; console.log('  NOT fair: the steady hand'); } if (n < 3 && (beginner < 0.6 || person < 0.8)) { bad++; console.log('  NOT easy enough to begin with'); } if (nobody > 0) { bad++; console.log('  NOT a game: nobody flew it'); }
}
console.log(bad ? `${bad} wrong` : 'all good'); process.exit(bad ? 1 : 0);
