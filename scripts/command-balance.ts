/**
 * Command's balance check: fly every mission headless across launch hours and
 * builds, the way a passive player and a careful one would, and print how
 * often each wins. A mission is fair when passive play loses, careful play
 * wins at every launch hour, and the ladder gets harder as it goes up.
 *
 *   npx tsx scripts/command-balance.ts            every mission
 *   npx tsx scripts/command-balance.ts refuel     just one
 *   LOG=hunted npx tsx scripts/command-balance.ts hunted   and print one game
 *
 * Imaging missions use an evasive bot (burn when the inspector closes, cover
 * the camera while it is near); rendezvous missions follow Sim.plan(), the
 * same plan the Mission window offers.
 */
import { Sim, SCENARIOS, burnsBetween, type Config, type Scenario } from '../src/game/sim';

const BASE = Date.UTC(2026, 11, 19, 0, 0, 0) / 1000;
const HOURS = [0, 3, 6, 9, 12, 15, 18, 21];

const IMAGING_TWO: Config[] = [
  { altKm: 550, incDeg: 75, stations: ['svalbard', 'awarua'] },
  { altKm: 700, incDeg: 98, stations: ['svalbard', 'punta'] },
  { altKm: 650, incDeg: 85, stations: ['inuvik', 'awarua'] },
];
const IMAGING_ONE: Config[] = IMAGING_TWO.map((c) => ({ ...c, stations: c.stations.slice(0, 1) }));
const RENDEZVOUS: Config[] = [['svalbard', 'inuvik'], ['svalbard', 'punta'], ['inuvik', 'awarua'], ['svalbard', 'awarua']]
  .flatMap((stations) => [450, 500, 550].map((altKm) => ({ altKm, incDeg: 82, stations })));

function flyImaging(sc: Scenario, cfg: Config, t0: number, evade: boolean) {
  const sim = new Sim(cfg, t0, undefined, true, sc);
  let dir: 'raise' | 'lower' = 'raise';
  for (let t = t0; t < sim.deadline + 60 && !sim.outcome; t += 60) {
    sim.advanceTo(t);
    if (!evade) continue;
    const ins = sim.inspector;
    const burning = sim.orders.some((o) => o.kind === 'raise' || o.kind === 'lower');
    if ((ins.mode === 'shadow' || (ins.mode === 'chase' && ins.rangeKm < 400)) && !ins.retask && !burning && sim.dv >= sim.r.burnDv) { sim.order(dir); dir = dir === 'raise' ? 'lower' : 'raise'; }
    const near = sim.inspectorActive && ins.mode !== 'dry' && ins.rangeKm < 200;
    if (near && sim.shutterOpen && !sim.orders.some((o) => o.kind === 'shutter-close')) sim.order('shutter-close');
    if (!near && !sim.shutterOpen && !sim.orders.some((o) => o.kind === 'shutter-open')) sim.order('shutter-open');
  }
  return sim;
}

function flyRendezvous(sc: Scenario, cfg: Config, t0: number) {
  const sim = new Sim(cfg, t0, undefined, true, sc);
  let last = -Infinity;
  for (let t = t0; t < sim.deadline + 60 && !sim.outcome; t += 60) {
    sim.advanceTo(t);
    if (sim.outcome || sim.orders.length || t - last < 600) continue;
    last = t;
    const p = sim.plan(sim.lookahead(16, 30));
    if (!p) continue;
    if (p.kind === 'match' || Math.abs(sim.orbit.altKm - p.altKm) >= 1) for (const b of burnsBetween(sim.orbit.altKm, p.altKm, sim.r)) for (let i = 0; i < b.n; i++) sim.order(b.kind);
  }
  return sim;
}

const only = process.argv.slice(2);
for (const sc of SCENARIOS.filter((x) => !only.length || only.includes(x.id))) {
  const rv = sc.kind === 'rendezvous';
  const builds = rv ? RENDEZVOUS : (sc.stations ?? 2) === 1 ? IMAGING_ONE : IMAGING_TWO;
  let careful = 0, passive = 0, hoursWon = 0, n = 0;
  for (const h of HOURS) {
    let any = false;
    for (const cfg of builds) {
      n++;
      const t0 = BASE + h * 3600;
      const sim = rv ? flyRendezvous(sc, cfg, t0) : flyImaging(sc, cfg, t0, true);
      if (sim.outcome === 'won') { careful++; any = true; }
      if (!rv && flyImaging(sc, cfg, t0, false).outcome === 'won') passive++;
    }
    if (any) hoursWon++;
  }
  console.log(`${sc.id.padEnd(13)} L${sc.level}  careful ${String(careful).padStart(2)}/${n}${rv ? '' : `  passive ${passive}/${n}`}  launch hours won ${hoursWon}/${HOURS.length}`);
}

if (process.env.LOG) {
  const sc = SCENARIOS.find((x) => x.id === process.env.LOG)!;
  const cfg = sc.kind === 'rendezvous' ? RENDEZVOUS[1] : IMAGING_TWO[0];
  const sim = sc.kind === 'rendezvous' ? flyRendezvous(sc, cfg, BASE) : flyImaging(sc, cfg, BASE, true);
  for (const l of sim.log) if (l.tone !== 'quiet' && !/Order received/.test(l.text)) console.log(((l.t - BASE) / 3600).toFixed(2).padStart(6), l.text);
  console.log('outcome', sim.outcome);
}
