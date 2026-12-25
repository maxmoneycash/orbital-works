/**
 * A newcomer's first mission, headless: First watch from the build the game
 * suggests, played with Next event alone, by someone who does only what the
 * window highlights (and by one who burns when told but never finds the
 * cover). Flown from launch times around the clock on several dates.
 *
 *   npx tsx scripts/command-first-flight.ts
 *   RULES='{"chases":1}' npx tsx scripts/command-first-flight.ts   try other rules
 */
import { Sim, SCENARIOS, burnsBetween, forecast, type Config } from '../src/game/sim';
import { craftRules, firstFlight } from '../src/game/program';

const sc = SCENARIOS.find((x) => x.id === 'first-watch')!;
const own = process.env.RULES ? JSON.parse(process.env.RULES) : null;
const rulesOf = (first: boolean) => ({ ...(first ? firstFlight(craftRules(sc)) : craftRules(sc)), ...(first ? own : null) });
const PRESETS: Config[] = [
  { altKm: 550, incDeg: 75, stations: ['svalbard', 'awarua'] }, { altKm: 700, incDeg: 98, stations: ['svalbard', 'punta'] },
  { altKm: 650, incDeg: 85, stations: ['inuvik', 'awarua'] }, { altKm: 600, incDeg: 98, stations: ['svalbard', 'awarua'] },
  { altKm: 650, incDeg: 75, stations: ['svalbard', 'punta'] }, { altKm: 700, incDeg: 85, stations: ['inuvik', 'punta'] },
];

type Player = 'marked' | 'no cover' | 'idle';
function play(rules: ReturnType<typeof craftRules>, t0: number, who: Player) {
  const cfg = PRESETS.map((c) => ({ c, f: forecast(c, t0, undefined, sc, rules) })).sort((a, b) => (b.f.sites.length * 1e5 - b.f.longestGapMin) - (a.f.sites.length * 1e5 - a.f.longestGapMin))[0].c;
  const sim = new Sim(cfg, t0, undefined, true, sc, rules);
  let presses = 0;
  while (!sim.outcome && presses++ < 80) {
    // What the window marks here (CommandWindow's advice), done once each.
    for (let k = 0; k < 2 && who !== 'idle'; k++) {
      const ins = sim.inspector, burns = Math.floor(sim.dv / sim.r.burnDv), on = sim.inspectorActive && ins.mode !== 'dry';
      const near = on && ins.rangeKm <= sim.r.dazzleKm, pending = sim.orders.some((o) => o.kind === 'raise' || o.kind === 'lower');
      const queued = sim.orders.find((o) => o.kind === 'shutter-close' || o.kind === 'shutter-open')?.kind;
      const closed = queued ? queued === 'shutter-close' : !sim.shutterOpen;
      let mark = '';
      if (on && pending) mark = near && !sim.contact && !closed ? 'cover' : '';
      else if (near) mark = ins.mode === 'shadow' && !ins.retask && burns ? 'burn' : closed ? '' : 'cover';
      else if (on && ins.mode === 'chase' && !ins.retask && burns && sim.contact) mark = 'burn';
      else if (closed) mark = 'cover';
      if (mark === 'burn') {
        const go = sim.bestCourses(sim.courseHeights().map((a) => sim.outlook(a))).slice(1).sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity))[0];
        if (go) for (const b of burnsBetween(sim.orbit.altKm, go.altKm, sim.r)) for (let i = 0; i < b.n; i++) sim.order(b.kind);
      } else if (mark === 'cover' && who === 'marked') sim.order(closed ? 'shutter-open' : 'shutter-close');
      else break;
    }
    const to = Math.min(sim.nextStop(sim.lookahead(16, 30)), sim.deadline) + 10, a = sim.alert;
    while (!sim.outcome && sim.alert === a && sim.t < to) sim.advanceTo(Math.min(to, sim.t + 10));
  }
  return { won: sim.outcome === 'won', why: sim.outcome, home: sim.home, presses, h: (sim.t - t0) / 3600 };
}

const times = [19, 27, 41].flatMap((d) => Array.from({ length: 24 }, (_, h) => Date.UTC(2026, 11, d, h) / 1000));
const SAYS: Record<Player, string> = { marked: 'does what is marked', 'no cover': 'never uses the cover', idle: 'only presses Next event' };
let ok = true;
for (const first of [true, false]) for (const who of Object.keys(SAYS) as Player[]) {
  const r = times.map((t) => play(rulesOf(first), t, who)), won = r.filter((x) => x.won), pct = Math.round((100 * won.length) / r.length);
  const lost = r.filter((x) => x.why === 'lost-sensor').length;
  // Doing what the window says wins a first flight; doing nothing never wins any.
  if ((first && who === 'marked' && pct < 98) || (who === 'idle' && pct > 5)) ok = false;
  console.log(`${(first ? 'first flight' : 'later flights').padEnd(14)} ${SAYS[who].padEnd(24)} won ${String(pct).padStart(3)}%  camera lost ${lost}  out of time ${r.length - won.length - lost}  presses ${(r.reduce((n, x) => n + x.presses, 0) / r.length).toFixed(0)}`);
}
console.log(ok ? 'all good' : 'FAIL');
process.exit(ok ? 0 : 1);
