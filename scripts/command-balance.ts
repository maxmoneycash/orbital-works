/**
 * Command's balance check: fly every mission headless across launch hours and
 * builds, the way a passive player and a careful one would, and print how
 * often each wins. A mission is fair when passive play loses, careful play
 * wins at every launch hour, and the ladder gets harder as it goes up. Then
 * the same careful player on each ready-made satellite, on the oddest designs
 * the AI Designer could make, and with every upgrade bought.
 *
 *   npx tsx scripts/command-balance.ts                    every mission, every satellite
 *   npx tsx scripts/command-balance.ts refuel hunted      just these missions
 *   ONLY=standard,full npx tsx scripts/command-balance.ts  just these satellites
 *   STOPS=1 npx tsx scripts/command-balance.ts            Next event, press by press: how many hold a decision
 *   LOG=hunted npx tsx scripts/command-balance.ts hunted  and print one game
 *
 * Imaging missions use an evasive bot (burn when the inspector closes, cover
 * the camera while it is near), and a guided one that also takes the course
 * the Mission window recommends; rendezvous missions follow Sim.plan(), the
 * same plan the window offers.
 */
import { Sim, SCENARIOS, burnsBetween, medalFor, type Config, type Scenario, type Rules } from '../src/game/sim';
import { CRAFT, FULL_LEVELS, NO_LEVELS, STANDARD, craftRules, specFor, stationsFor, type Craft, type Levels } from '../src/game/program';
import { FLEET, PART_BY_ID } from '../src/data/spacecraft';

const BASE = Date.UTC(2026, 11, 19, 0, 0, 0) / 1000;
const HOURS = [0, 3, 6, 9, 12, 15, 18, 21];

const IMAGING: Config[] = [
  { altKm: 550, incDeg: 75, stations: ['svalbard', 'awarua', 'inuvik'] },
  { altKm: 700, incDeg: 98, stations: ['svalbard', 'punta', 'inuvik'] },
  { altKm: 650, incDeg: 85, stations: ['inuvik', 'awarua', 'svalbard'] },
];
const RENDEZVOUS: Config[] = [['svalbard', 'inuvik', 'awarua'], ['svalbard', 'punta', 'inuvik'], ['inuvik', 'awarua', 'svalbard'], ['svalbard', 'awarua', 'inuvik']]
  .flatMap((stations) => [450, 500, 550].map((altKm) => ({ altKm, incDeg: 82, stations })));

type Style = 'passive' | 'careful' | 'guided';
const burnQueued = (sim: Sim) => sim.orders.some((o) => o.kind === 'raise' || o.kind === 'lower');

/** The course the window would mark: the one that has everything home first, if it beats holding by over an hour. */
function bestCourse(sim: Sim, keep = 0) {
  const [hold, ...burns] = sim.bestCourses(sim.courseHeights().filter((a) => sim.costBetween(sim.orbit.altKm, a) <= sim.dv - keep).map((a) => sim.outlook(a)));
  const score = (c: typeof hold) => c.at ?? sim.deadline + (sim.r.goal - c.home) * 36 * 3600;
  const best = burns.sort((a, b) => score(a) - score(b))[0];
  return { hold, best, better: !!best && score(best) < score(hold) - 3600 };
}

function flyImaging(sc: Scenario, cfg: Config, t0: number, style: Style, rules: Rules) {
  const sim = new Sim(cfg, t0, undefined, true, sc, rules);
  let dir: 'raise' | 'lower' = 'raise', looked = -1;
  for (let t = t0; t < sim.deadline + 60 && !sim.outcome; t += 60) {
    sim.advanceTo(t);
    if (style === 'passive' || sim.outcome) continue;
    const ins = sim.inspector;
    if ((ins.mode === 'shadow' || (ins.mode === 'chase' && ins.rangeKm < 400)) && !ins.retask && !burnQueued(sim) && sim.dv >= sim.r.burnDv) {
      if (style === 'guided') { const { best } = bestCourse(sim, sim.dv - 2 * sim.r.burnDv + 1); if (best) goTo(sim, best.altKm); }
      else { sim.order(dir); dir = dir === 'raise' ? 'lower' : 'raise'; }
    }
    // Steering: when a picture comes home and nobody is closing, take the better course, keeping a burn in hand for each chase to come.
    if (style === 'guided' && looked !== sim.alert && !burnQueued(sim) && (ins.mode === 'dry' || ins.mode === 'dormant')) {
      looked = sim.alert;
      const keep = ins.mode === 'dry' ? 0 : 2;
      const { best, better } = bestCourse(sim, keep * sim.r.burnDv);
      if (better) goTo(sim, best.altKm);
    }
    const near = sim.inspectorActive && ins.mode !== 'dry' && ins.rangeKm < 200;
    if (near && sim.shutterOpen && !sim.orders.some((o) => o.kind === 'shutter-close')) sim.order('shutter-close');
    if (!near && !sim.shutterOpen && !sim.orders.some((o) => o.kind === 'shutter-open')) sim.order('shutter-open');
  }
  return sim;
}

const goTo = (sim: Sim, km: number) => { for (const b of burnsBetween(sim.orbit.altKm, km, sim.r)) for (let i = 0; i < b.n; i++) sim.order(b.kind); };

function flyRendezvous(sc: Scenario, cfg: Config, t0: number, rules: Rules) {
  const sim = new Sim(cfg, t0, undefined, true, sc, rules);
  let last = -Infinity;
  for (let t = t0; t < sim.deadline + 60 && !sim.outcome; t += 60) {
    sim.advanceTo(t);
    if (sim.outcome || sim.orders.length || t - last < 600) continue;
    last = t;
    const p = sim.plan(sim.lookahead(16, 30));
    if (p && (p.kind === 'match' || Math.abs(sim.orbit.altKm - p.altKm) >= 1)) goTo(sim, p.altKm);
  }
  return sim;
}

/** The oddest satellites the Designer could hand over: every real vehicle in the catalogue, read as if it were a design. Their extremes on each quality. */
const ODD: Craft[] = (() => {
  const all = FLEET.map((f): Craft => { const parts = f.parts.map((id) => PART_BY_ID[id]).filter(Boolean); return { id: f.id, name: f.name, note: '', parts, spec: specFor(parts) }; });
  const ends = (['dv', 'reach', 'memory', 'burn'] as const).flatMap((k) => { const s = [...all].sort((a, b) => a.spec[k] - b.spec[k]); return [s[0], s[s.length - 1]]; });
  return ends.filter((c, i) => ends.findIndex((x) => JSON.stringify(x.spec) === JSON.stringify(c.spec)) === i);
})();

const only = process.argv.slice(2), craftOnly = process.env.ONLY?.split(',');
const missions = SCENARIOS.filter((x) => !only.length || only.includes(x.id));
const fleet: { name: string; craft: Craft; levels: Levels }[] = [
  ...CRAFT.map((c) => ({ name: c.id, craft: c, levels: NO_LEVELS })),
  { name: 'full', craft: STANDARD, levels: FULL_LEVELS },
  ...CRAFT.slice(1).map((c) => ({ name: `full:${c.id}`, craft: c, levels: FULL_LEVELS })),
  ...ODD.map((c) => ({ name: `ai:${c.id}`, craft: c, levels: NO_LEVELS })),
].filter((x) => !craftOnly || craftOnly.some((o) => o === x.name || (o === 'ai' && x.name.startsWith('ai:'))));

function tally(sc: Scenario, style: Style, rules: Rules, levels: Levels) {
  const rv = sc.kind === 'rendezvous', n = stationsFor(sc, levels);
  let won = 0, runs = 0, hours = 0; const times: number[] = [];
  for (const h of HOURS) {
    let any = false;
    for (const c of rv ? RENDEZVOUS : IMAGING) {
      const cfg = { ...c, stations: c.stations.slice(0, n) }, t0 = BASE + h * 3600;
      const sim = rv ? flyRendezvous(sc, cfg, t0, rules) : flyImaging(sc, cfg, t0, style, rules);
      runs++;
      if (sim.outcome === 'won') { won++; any = true; times.push((sim.t - sim.t0) / 3600); }
    }
    if (any) hours++;
  }
  times.sort((a, b) => a - b);
  return { pct: Math.round((100 * won) / runs), won, runs, hours, median: times[Math.floor(times.length / 2)], gold: Math.round((100 * times.filter((t) => medalFor(sc, t * 3600) === 'gold').length) / runs) };
}

/** Play with Next event alone, deciding at each stop, and count the presses that lead nowhere new. */
function stops(sc: Scenario, cfg: Config, t0: number, verbose = false) {
  const sim = new Sim(cfg, t0, undefined, true, sc, craftRules(sc));
  let presses = 0, choices = 0, idle = 0, worst = 0, seen = '';
  while (!sim.outcome && presses < 80) {
    const w = sim.lookahead(16, 30), at = (sim.t - t0) / 3600, ins = sim.inspector;
    let what = '';
    if (sim.rv) {
      const [p, ...others] = sim.orders.length ? [] : sim.plans(w);
      if (p && (p.kind === 'match' || Math.abs(p.altKm - sim.orbit.altKm) >= 1)) { what = `${p.kind} ${p.altKm}`; goTo(sim, p.altKm); }
      else if (others.length) what = `hold or ${others.map((o) => o.altKm).join('/')}`;
    } else {
      const { hold, best, better } = bestCourse(sim), hunted = ins.mode === 'chase' || ins.mode === 'shadow';
      const near = hunted && ins.rangeKm <= sim.r.dazzleKm;
      if (near && sim.shutterOpen && !sim.orders.some((o) => o.kind === 'shutter-close')) { sim.order('shutter-close'); what += 'cover '; }
      if (!near && !sim.shutterOpen && !sim.orders.some((o) => o.kind === 'shutter-open')) { sim.order('shutter-open'); what += 'uncover '; }
      if (best && !burnQueued(sim)) {
        const key = `${sim.home}|${sim.stored.length}|${sim.orbit.altKm}|${ins.mode}`;
        if (hunted && !ins.retask && (ins.mode === 'shadow' || ins.rangeKm < 1500)) { what += 'burn '; goTo(sim, best.altKm); }
        else if (!hunted && better && sim.dv >= sim.r.burnDv * (ins.mode === 'dry' ? 1 : 3)) { what += 'steer '; goTo(sim, best.altKm); }
        // Holding is a decision too when a burn would change when the last target comes home, the first time it is asked.
        else if (key !== seen && Math.abs((best.at ?? sim.deadline) - (hold.at ?? sim.deadline)) > 1800) what += hunted ? 'burn now or wait ' : 'weigh a burn ';
        seen = key;
      }
    }
    if (what) { choices++; idle = 0; } else worst = Math.max(worst, ++idle);
    presses++;
    const to = sim.nextStop(w), a = sim.alert, n = sim.log.length;
    while (sim.t < to && sim.alert === a && !sim.outcome) sim.advanceTo(Math.min(to, sim.t + 10));
    if (verbose) console.log(`${at.toFixed(1).padStart(5)} h  ${(what || '-').padEnd(18)} ${sim.log.slice(Math.min(n, sim.log.length - 1)).filter((l) => l.tone !== 'quiet').map((l) => l.text.slice(0, 80)).join(' | ')}`);
  }
  return { presses, choices, worst, outcome: sim.outcome };
}

if (process.env.STOPS) {
  for (const sc of missions) {
    const all = HOURS.flatMap((h) => (sc.kind === 'rendezvous' ? RENDEZVOUS.slice(0, 3) : IMAGING).map((c) => stops(sc, { ...c, stations: c.stations.slice(0, stationsFor(sc)) }, BASE + h * 3600)));
    const mean = (f: (x: typeof all[number]) => number) => (all.reduce((n, x) => n + f(x), 0) / all.length).toFixed(1);
    console.log(`${sc.id.padEnd(13)} presses ${mean((x) => x.presses).padStart(5)}  with a decision ${mean((x) => x.choices).padStart(5)}  won ${all.filter((x) => x.outcome === 'won').length}/${all.length}  longest run without: mean ${mean((x) => x.worst)}, worst ${Math.max(...all.map((x) => x.worst))}`);
  }
} else if (process.env.LOG) {
  const sc = SCENARIOS.find((x) => x.id === process.env.LOG)!;
  const cfg = sc.kind === 'rendezvous' ? RENDEZVOUS[1] : IMAGING[0];
  console.log(stops(sc, { ...cfg, stations: cfg.stations.slice(0, stationsFor(sc)) }, BASE + 6 * 3600, true));
} else {
  const sums = new Map<string, number[]>();
  for (const sc of missions) {
    const rv = sc.kind === 'rendezvous';
    console.log(`${sc.id}  L${sc.level}`);
    for (const f of fleet) {
      const rules = craftRules(sc, f.craft, f.levels), c = tally(sc, 'careful', rules, f.levels), g = rv ? null : tally(sc, 'guided', rules, f.levels);
      const passive = !rv && (f.name === 'standard' || f.name === 'full') ? `  passive ${String(tally(sc, 'passive', rules, f.levels).pct).padStart(3)}%` : '';
      console.log(`  ${f.name.padEnd(16)} careful ${String(c.pct).padStart(3)}% (${c.won}/${c.runs}, hours ${c.hours}/${HOURS.length}, median ${c.median?.toFixed(1) ?? '-'} h, gold ${c.gold}%)${g ? `  guided ${String(g.pct).padStart(3)}% (hours ${g.hours}, median ${g.median?.toFixed(1) ?? '-'} h, gold ${g.gold}%)` : ''}${passive}`);
      sums.set(f.name, [...(sums.get(f.name) ?? []), g?.pct ?? c.pct]);
    }
  }
  if (missions.length > 1) for (const [name, v] of sums) console.log(`mean  ${name.padEnd(16)} ${Math.round(v.reduce((a, b) => a + b, 0) / v.length)}%`);
}
