/** Are the planets where they are? Against dates and distances that are known.   npx tsx scripts/world/heavens-check.ts */
import { AU, LIGHT, LIGHT_YEAR, NORTH, round, seen, unsure } from '../../src/world/heavens';
import { delay, distance, lineDistance, speed, within } from '../../src/world/say';
import { LINE } from '../../src/world/stops';
let bad = 0; const ok = (name: string, good: boolean, say: string) => { console.log((good ? 'ok   ' : 'WRONG ') + name.padEnd(40) + say); if (!good) bad++; };
const lon = (v: { x: number; y: number; z: number }) => { const e = 23.43928 * Math.PI / 180, X = v.x, Y = -v.z, Z = v.y; return Math.atan2(Y * Math.cos(e) + Z * Math.sin(e), X) * 180 / Math.PI; };
const apart = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
/** The day a planet stands opposite the Sun, looked for round about a date. */
const opposite = (p: 'mars' | 'jupiter' | 'saturn' | 'uranus' | 'neptune', near: string) => { const t0 = Date.parse(near); let best = 0, off = 9; for (let d = -20; d <= 20; d += 0.1) { const t = t0 + d * 864e5, q = apart(lon(seen(p, t)), lon(seen('sun', t)) + 180); if (q < off) { off = q; best = t; } } return best; };
for (const [p, day] of [['mars', '2027-02-19'], ['jupiter', '2027-02-10'], ['saturn', '2026-10-04'], ['uranus', '2026-11-25'], ['neptune', '2026-09-26'], ['mars', '2025-01-16'], ['jupiter', '2026-01-10']] as const) { const at = opposite(p, day), d = (at - Date.parse(day)) / 864e5; ok(`${p} opposite the Sun`, Math.abs(d) < 1.6, `${new Date(at).toISOString().slice(0, 10)}, almanac ${day}`); }
const now = Date.parse('2026-12-25T21:00Z'); ok('Earth from the Sun near perihelion', Math.abs(round('earth', Date.parse('2027-01-03T02:00Z')).length() / AU - 0.9833) < 0.0004, (round('earth', Date.parse('2027-01-03T02:00Z')).length() / AU).toFixed(4));
{ const s = seen('sun', Date.parse('2026-12-21T20:50Z')); ok('the Sun lowest at the solstice', Math.abs(Math.asin(s.y / s.length()) * 180 / Math.PI + 23.436) < 0.02, (Math.asin(s.y / s.length()) * 180 / Math.PI).toFixed(3)); } ok('north is off the plane', Math.abs(NORTH.dot(seen('sun', now).normalize())) < 1e-3, NORTH.dot(seen('sun', now).normalize()).toExponential(1));
let was = 0; for (const p of ['mars', 'jupiter', 'saturn', 'uranus', 'neptune'] as const) { const d = seen(p, now).length(); console.log('      ' + p.padEnd(9), (d / AU).toFixed(2), 'au', (d / 299792.458 / 60).toFixed(1), 'light-minutes'); ok(`${p} further than the one before`, d > was, ''); was = d; }
// ── The numbers, as they are said ──
const say = (q: { n: string; u: string }) => `${q.n} ${q.u}`, eq = (is: string, want: string) => ok(`“${want}”`, is === want, is === want ? '' : is);
eq(say(speed(7.8)), '28,100 km/h'); eq(say(speed(2000)), '2,000 km/s'); eq(say(speed(LIGHT * 0.5)), '50% of light'); eq(say(speed(LIGHT * 220)), '220 × light'); eq(say(speed(LIGHT * 1.42e6)), '1.4 million × light');
eq(say(delay(0.02)), '0.02 s'); eq(say(delay(1.282)), '1.3 s'); eq(say(delay(479)), '8 min'); eq(say(delay(4638)), '1 h 17 min'); eq(say(delay(14924)), '4 h 9 min'); eq(say(delay(113 * 365.25 * 86400)), '113 years'); eq(say(delay(65e6 * 365.25 * 86400)), '65 million years');
eq(say(within(unsure(200))), '±1 m'); eq(say(within(unsure(384_400))), '±2 m'); eq(say(within(unsure(0.96 * AU))), '±720 m'); eq(say(within(unsure(29.9 * AU))), '±22 km'); eq(say(within(unsure(113 * LIGHT_YEAR))), '±5.3 million km'); eq(say(within(unsure(8e8 * LIGHT_YEAR))), '±4 light-years');
{ let last = 0; for (const p of LINE) { const e = unsure(p.ly * LIGHT_YEAR); ok(`${p.id}: ${say(delay(p.ly * 365.25 * 86400))}, ${say(within(e))}`, e > last, ''); last = e; } }
eq(say(delay(200 / LIGHT)), '0.7 ms');
eq(say(delay(2 * 200 / LIGHT)), '1.3 ms');
eq(say(delay(3600)), '1 h');
eq(say(delay(86400)), '1 day');
eq(say(delay(2 * 86400)), '2 days');
eq(say(delay(LIGHT_YEAR / LIGHT)), '1 year');
eq(say(delay(1e6 * LIGHT_YEAR / LIGHT)), '1 million years');
eq(say(within(LIGHT_YEAR)), '±1 light-year');
eq(say(within(unsure(700e6, 1))), '±700 m');
eq(say(within(unsure(700e6, 5))), '±3.5 km');
eq(say(within(unsure(700e6, 10))), '±7 km');
eq(say(within(unsure(8600, 1))), '±1 m');
eq(say(distance(113 * LIGHT_YEAR)), '113 ly');
{
  const departure = 60 * AU;
  let previous = departure, smooth = true;
  for (let step = -100; step <= 100 * (LINE.length - 1); step++) {
    const km = lineDistance(step / 100, departure);
    smooth &&= Number.isFinite(km) && km >= previous && km / previous < 1.2;
    previous = km;
    if (step >= 0 && step % 100 === 0) {
      const p = LINE[step / 100];
      ok(p.id + ' distance and light time', km === p.ly * LIGHT_YEAR && distance(km).n === delay(km / LIGHT).n, say(distance(km)));
    }
  }
  ok('continuous distance from the planets', lineDistance(-1, departure) === departure && smooth, '');
}
console.log(bad ? `${bad} wrong` : 'all good'); process.exit(bad ? 1 : 0);
