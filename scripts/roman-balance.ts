/**
 * The Roman mission's balance check: fly it headless with players of every
 * kind over many seeds, on the real ephemeris, and print how it goes. It is
 * fair when good play always arrives and takes gold, ordinary play gets there
 * with less to spare, careless play usually scrapes in or loses, and doing
 * little or nothing loses. Exits 1 if any of that stops being true.
 *
 *   npx tsx scripts/roman-balance.ts          200 flights each
 *   LOG=good npx tsx scripts/roman-balance.ts print one flight
 */
import { readFileSync } from 'node:fs';
import { RomanSim, ROMAN_LAUNCH } from '../src/game/roman';
import { extendRoman, romanSky } from '../src/game/roman-track';
import { wayOut } from '../src/roman/ephem';
import { fly, PILOTS, type Pilot } from '../src/game/roman-pilot';
import { FLAGSHIP, medalFor } from '../src/game/sim';

const published = wayOut(JSON.parse(readFileSync(new URL('../public/data/deep-space.json', import.meta.url), 'utf8')));
const sky = romanSky(extendRoman(published), published);
const N = Number(process.env.N) || 200;
const random = (seed: number) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

function run(who: Pilot, seed: number) {
  const sim = new RomanSim(sky, seed);
  return { sim, ...fly(sim, who, random(seed * 7919 + 13)) };
}

if (process.env.LOG) {
  const { sim, orders, stops } = run(process.env.LOG as Pilot, Number(process.env.SEED) || 3);
  for (const l of sim.log) console.log(`day ${((l.t - ROMAN_LAUNCH) / 86400).toFixed(2).padStart(6)}  ${l.tone.padEnd(5)} ${l.text}`);
  console.log(sim.outcome, `${sim.score} years, ${sim.dv.toFixed(1)} m/s, optics ${sim.optics.toFixed(0)}%, ${orders} orders, ${stops} stops`);
  process.exit();
}

const share: Record<string, Record<string, number>> = {};
console.log('player     won  gold silver bronze | power optics  L2 | years (low, middle, high) | orders stops');
for (const who of PILOTS) {
  const runs = Array.from({ length: N }, (_, i) => run(who, i + 1));
  const won = runs.filter((r) => r.sim.outcome === 'won');
  const of = (f: (r: (typeof runs)[number]) => boolean) => runs.filter(f).length / N;
  const medal = (m: string) => of((r) => r.sim.outcome === 'won' && medalFor(FLAGSHIP, r.sim.score) === m);
  const s = share[who] = {
    won: won.length / N, gold: medal('gold'), silver: medal('silver'), bronze: medal('bronze'),
    power: of((r) => r.sim.outcome === 'lost-power'), optics: of((r) => r.sim.outcome === 'lost-optics'), l2: of((r) => r.sim.outcome === 'lost-l2' || r.sim.outcome === 'lost-dry'),
    stuck: of((r) => !r.sim.outcome),
  };
  const y = won.map((r) => r.sim.score).sort((a, b) => a - b), pc = (v: number) => `${Math.round(v * 100)}%`.padStart(5);
  const mean = (k: 'orders' | 'stops') => (runs.reduce((n, r) => n + r[k], 0) / N).toFixed(0);
  console.log(`${who.padEnd(9)} ${pc(s.won)} ${pc(s.gold)} ${pc(s.silver)} ${pc(s.bronze)}  | ${pc(s.power)} ${pc(s.optics)} ${pc(s.l2)} | ${y.length ? `${y[0]}, ${y[y.length >> 1]}, ${y.at(-1)}`.padEnd(25) : '-'.padEnd(25)} | ${mean('orders')} ${mean('stops')}${s.stuck ? `  STUCK ${pc(s.stuck)}` : ''}`);
}

const checks: [string, boolean][] = [
  ['good play always arrives', share.good.won === 1],
  ['good play takes gold at least four times in five', share.good.gold >= 0.8],
  ['ordinary play arrives, and rarely with gold', share.okay.won >= 0.95 && share.okay.gold <= 0.2],
  ['careless play loses often, and never takes gold', share.careless.won <= 0.8 && share.careless.gold === 0],
  ['lazy play mostly loses', share.lazy.won <= 0.4],
  ['doing nothing always loses', share.absent.won === 0],
  ['no picture comes home without the antenna', share.nodish.won === 0],
  ['an antenna left for L2 still gets there, for less than ordinary play', share.latedish.won > 0.5 && share.latedish.gold + share.latedish.silver < share.okay.gold + share.okay.silver],
  ['every flight ends', PILOTS.every((p) => p === 'nodish' || !share[p].stuck)],
];
for (const [what, ok] of checks) console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
process.exit(checks.every((c) => c[1]) ? 0 : 1);
