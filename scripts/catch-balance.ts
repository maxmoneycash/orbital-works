/** Can the catch game be won, and lost? Bots fly every flight.   npx tsx scripts/catch-balance.ts */
import { STEP, type Hand, type Flight } from '../src/catch/flight';
import { craft, daily, sortie } from '../src/catch/run';
const rnd = (s: number) => { let a = s; return () => ((a = (a * 16807) % 2147483647) / 2147483647); };
/** late: seconds behind; sloppy: how badly the burn is judged; steers: whether it steers at all. */
interface Bot { name: string; late: number; sloppy: number; steers: number }
const BOTS: Bot[] = [{ name: 'steady', late: 0.12, sloppy: 0.04, steers: 1 }, { name: 'person', late: 0.24, sloppy: 0.16, steers: 0.7 }, { name: 'beginner', late: 0.34, sloppy: 0.34, steers: 0 }, { name: 'holds it down', late: 0.3, sloppy: 0.3, steers: -1 }, { name: 'nobody', late: 0, sloppy: 0, steers: -2 }];
export function fly(f: Flight, b: Bot, seed: number) {
  const r = rnd(seed * 7919 + 17), g = craft(f), at = g.brake(198) * (1 + (r() - 0.45) * 2 * b.sloppy * 0.5), late = Math.round(b.late / STEP), past: Hand[] = []; let wob = 0, burn = false, lit = 0;
  while (!g.end && g.t < 90) {
    wob += (r() - 0.5) * 0.02 * b.sloppy - wob * 0.004; let h: Hand = { x: 0, y: 0, burn: false };
    if (b.steers > -2) {
      // Down as fast as can still be stopped, judged a little wrong.
      const want = Math.max(4.5, Math.sqrt(Math.max(0, 2 * 5.4 * (g.h - 12))) * (1 + wob * 4)); if (g.h < at) lit = 1; if (b.steers === -1) burn = lit > 0 && g.down > 2; else burn = lit > 0 && (burn ? g.down > want - 1.5 : g.down > want + 1.5); h.burn = burn;
if (b.steers > 0) { const [x, z] = g.line(g.h), [x2, z2] = g.line(g.h - 5), ex = x - g.x, ez = z - g.z, d = Math.hypot(ex, ez) || 1, v = Math.min(d * 0.55, Math.sqrt(3.4 * d)), wx = ((x2 - x) / 5) * g.down + (ex / d) * v - g.vx, wz = ((z2 - z) / 5) * g.down + (ez / d) * v - g.vz, q = Math.hypot(wx, wz); if (q > 1.6) { const k = (Math.min(1, q / 7) * b.steers) / q, a = wx * k + wob, c = wz * k - wob; h.x = a * 0.6 - c * 0.8; h.y = -a * 0.8 - c * 0.6; } }
    }
    past.push(h); g.step(past[Math.max(0, past.length - 1 - late)]);
  }
  return g;
}
const N = 60; console.log('flight      twist          ' + BOTS.map((b) => b.name.padEnd(24)).join(''));
let bad = 0; const line = (name: string, f: Flight) => { const cells = BOTS.map((b) => { const ends: Record<string, number> = {}; let t = 0, off = 0, left = 0, c = 0; for (let s = 1; s <= N; s++) { const g = fly(f, b, s); ends[g.end!] = (ends[g.end!] ?? 0) + 1; t += g.t; if (g.end === 'caught') { off += g.off; left += g.fuel / f.fuel; c++; } } const worst = Object.entries(ends).filter(([k]) => k !== 'caught').sort((a, b) => b[1] - a[1])[0]; return { rate: c / N, text: `${Math.round((c / N) * 100)}% ${c ? (off / c).toFixed(1) + 'm ' + Math.round((left / c) * 100) + '%' : ''} ${worst ? worst[0] : ''} ${(t / N).toFixed(0)}s`.padEnd(24) }; }); console.log(name.padEnd(12) + f.twist.padEnd(15) + cells.map((c) => c.text).join('')); return cells.map((c) => c.rate); };
for (let n = 1; n <= 20; n++) { const [steady, person, beginner, , nobody] = line((n % 2 ? 'booster ' : 'ship ') + n, sortie(n)); if (steady < (n < 12 ? 0.8 : 0.45)) { bad++; console.log('  NOT fair: the steady hand'); } if (n < 3 && beginner < 0.6) { bad++; console.log('  NOT easy enough to begin with'); } if (nobody > 0) { bad++; console.log('  NOT a game: nobody flew it'); } if (n === 1 && person < 0.85) { bad++; console.log('  NOT kind enough'); } }
for (const d of ['2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31']) { const [steady] = line((daily(d).ship ? 'ship ' : 'boost ') + d.slice(5), daily(d)); if (steady < 0.35) { bad++; console.log('  NOT fair: the steady hand'); } }
console.log(bad ? `${bad} wrong` : 'all good'); process.exit(bad ? 1 : 0);
