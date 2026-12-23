/**
 * Command's close shots, checked without a screen: which moments of a real
 * mission start which shot, what cuts one short, and that the clock always
 * goes back to the player's speed.
 *
 *   npx tsx scripts/command-shots.ts
 *
 * Missions are flown by the real `Sim`, on a stand-in for the app's clock and
 * frame loop (sixty frames a second, stopping at each alert as the app does).
 */
import { Sim, SCENARIOS, SITES, burnsBetween, type Config } from '../src/game/sim';
import { EncounterDirector, DURATION, WATCHABLE, PER_PASS, PATIENCE, LET_GO, STILL, type Cue } from '../src/scene/encounter-director';

const T0 = Date.UTC(2026, 11, 19, 6) / 1000;
let failed = 0;
function check(name: string, ok: boolean, got: unknown = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${got === '' ? '' : `  (${String(got)})`}`);
}
const clock = (multiplier = 60) => ({ multiplier, paused: false, warping: false });
const mission = (id: string, cfg: Config = { altKm: 550, incDeg: 75, stations: ['svalbard', 'awarua'] }) =>
  new Sim(cfg, T0, undefined, true, SCENARIOS.find((s) => s.id === id)!);

interface Shown { cue: Cue; game: number; wall: number }
/** Fly a mission to its end at `speed`, `act` playing it, and list the shots. */
function fly(sim: Sim, speed: number, act: (sim: Sim) => void) {
  const c = clock(speed), d = new EncounterDirector(c), shown: Shown[] = [];
  let wall = 0, resume = 0, fastest = 0, stuck = 0, longest = 0, began = 0;
  const dt = 1 / 60;
  while (wall < 40000 && (!sim.outcome || d.active || d.pending)) {
    wall += dt;
    // The player gets going again two seconds after a stop, once the shot is over.
    if (resume && wall > resume && !d.active && !d.pending) { c.multiplier = speed; resume = 0; }
    d.update(dt, wall);
    if (!sim.outcome) {
      const alert = sim.alert, to = sim.t + dt * c.multiplier;
      while (sim.t < to && sim.alert === alert && !sim.outcome) sim.advanceTo(Math.min(to, sim.t + 10));
      if (sim.alert !== alert || sim.outcome) { c.multiplier = 1; resume = wall + 2; if (sim.outcome) c.paused = true; }
      act(sim);
    }
    const cue = d.observe(sim, wall, true, 9);
    if (cue) { shown.push({ cue, game: sim.t, wall }); began = wall; }
    if (d.active) { fastest = Math.max(fastest, c.multiplier); longest = Math.max(longest, wall - began); }
    else if (!d.pending && !resume && !sim.outcome && c.multiplier !== speed) stuck++;
  }
  return { shown, fastest, stuck, longest };
}
const kinds = (s: Shown[]) => s.map((x) => x.cue.kind + (x.cue.target ? `:${x.cue.target}` : '') + (x.cue.chased ? ':chased' : '')).join(' ');
const spaced = (s: Shown[]) => s.every((x, i) => x.cue.kind === 'dock' || s.slice(0, i).every((y) => y.cue.kind !== x.cue.kind || x.game - y.game >= PER_PASS));

/* A passive imaging mission: pictures, then the inspector, then its light. */
{
  const r = fly(mission('first-watch'), 60, () => {});
  const k = r.shown.map((x) => x.cue.kind);
  check('first watch, doing nothing: pictures, then it arrives, then it dazzles', k.includes('picture') && k.includes('arrival') && k.indexOf('dazzle') > k.indexOf('arrival'), kinds(r.shown));
  check('  every shot is over inside 7 s', r.longest <= 7.1, r.longest.toFixed(2));
  check(`  the clock never runs past ${WATCHABLE}x in a shot`, r.fastest <= WATCHABLE, r.fastest);
  check('  the clock is at the player\'s speed whenever no shot is on', r.stuck === 0, r.stuck);
  check('  no kind twice inside one trip round the Earth', spaced(r.shown));
}
/* Running from it: the burn leaves it behind. */
{
  const r = fly(mission('first-watch'), 600, (sim) => { if (sim.inspector.mode === 'shadow' && !sim.orders.length && sim.dv > 14) sim.order('raise'); });
  check('burning away from it, at 600x: a burn with the inspector left behind', r.shown.some((x) => x.cue.kind === 'burn' && x.cue.chased && x.cue.up), kinds(r.shown));
  check('  600x comes back after each', r.stuck === 0 && r.fastest <= WATCHABLE);
}
/* Rendezvous, following the plan. */
const follow = (sim: Sim) => {
  if (sim.orders.length || !sim.rv) return;
  const p = sim.contact ? sim.plan(sim.lookahead(16, 30)) : null;
  if (p) for (const b of burnsBetween(sim.orbit.altKm, p.altKm, sim.r)) for (let i = 0; i < b.n; i++) sim.order(b.kind);
};
for (const [id, want] of [['refuel', ['dock:depot']], ['assembly', ['dock:module', 'dock:core']], ['intercept', ['evade:object-b', 'dock:object-b']]] as const) {
  let best: Shown[] = [], stuck = 0;
  for (const altKm of [500, 450, 550]) {
    const sim = mission(id, { altKm, incDeg: 82, stations: ['svalbard', 'inuvik'] });
    const r = fly(sim, 600, follow);
    stuck += r.stuck;
    if (sim.outcome === 'won') { best = r.shown; break; }
    best = best.length > r.shown.length ? best : r.shown;
  }
  const k = kinds(best);
  check(`${id}: ${want.join(', ')}`, want.every((w) => k.includes(w)) && stuck === 0, k);
  if (id === 'assembly') check('  CORE is met with the module aboard', !!best.find((x) => x.cue.target === 'core')?.cue.carrying);
}

/* One moment at a time, on a sim nudged by hand. */
function stage(speed = 60) {
  const sim = mission('first-watch'), c = clock(speed), d = new EncounterDirector(c);
  let wall = 100;
  const run = (s: number, quiet = 9, allowed = true) => { let cue: Cue | null = null; for (let i = 0; i < Math.round(s * 60); i++) { wall += 1 / 60; d.update(1 / 60, wall); cue = d.observe(sim, wall, allowed, quiet) ?? cue; } return cue; };
  run(0.1);
  return { sim, c, d, run, burn: () => { sim.dv -= 14; } };
}
{
  const s = stage();
  s.burn();
  check('a burn starts a shot, and slows 60x to 10x', s.run(0.05)?.kind === 'burn' && s.c.multiplier === WATCHABLE, s.c.multiplier);
  s.run(2);
  check('  two seconds in, the camera is all the shot\'s', s.d.weight === 1);
  s.d.interrupt();
  check('  a touch gives the clock back at once', s.c.multiplier === 60);
  s.run(LET_GO + 0.05);
  check('  and the camera inside a third of a second', !s.d.active && s.d.weight === 0);
  s.run(30); s.burn();
  check('  another burn in the same pass shows nothing', s.run(1) === null && s.c.multiplier === 60);
  s.sim.t += PER_PASS; s.burn();
  check('  one a trip later does', s.run(1)?.kind === 'burn');
  s.d.interrupt(); s.run(40); s.sim.t += PER_PASS; s.burn();
  check('  but cut short twice, that kind rests for the mission', s.run(1) === null);
}
{
  const s = stage();
  s.burn(); s.run(1); s.c.multiplier = 1; s.run(DURATION.burn);
  check('if the game sets the clock during a shot, its setting stands', !s.d.active && s.c.multiplier === 1);
}
{
  const s = stage();
  s.burn(); s.run(DURATION.burn + 0.1);
  check('left alone, a shot ends by itself and restores the speed', !s.d.active && s.c.multiplier === 60);
}
{
  const s = stage(1);
  s.burn(); s.run(0.1);
  check('a clock at 1x is left alone', s.d.active && s.c.multiplier === 1);
  s.d.cut();
  const p = stage(60); p.c.paused = true; p.burn(); p.run(0.1); p.run(8);
  check('a stopped clock stays stopped', p.c.paused && p.c.multiplier === 60);
}
{
  const s = stage();
  s.burn();
  check('with a finger down it waits', s.run(1, 0) === null && s.d.pending?.kind === 'burn' && s.c.multiplier === WATCHABLE);
  check('  and starts when the hand comes off', s.run(0.1, 1)?.kind === 'burn');
  const p = stage(); p.burn(); p.run(PATIENCE + 0.2, 0);
  check('  but not for ever, and the clock is given back', !p.d.pending && !p.d.active && p.c.multiplier === 60);
}
{
  const s = stage();
  s.burn();
  check('with the globe hidden (a story, Starship, the map) nothing starts', s.run(1, 9, false) === null && s.c.multiplier === 60);
  check('  nor late, when it comes back', s.run(1) === null);
  s.sim.t += PER_PASS; s.burn(); s.run(1); s.d.cut();
  check('  a shot under way is cut, clock restored', !s.d.active && s.d.weight === 0 && s.c.multiplier === 60);
}
{
  const s = stage();
  s.c.warping = true; s.burn();
  check('nothing starts during a time jump', s.run(1) === null && s.c.multiplier === 60);
}
{
  const s = stage();
  s.sim.imaging = SITES[0]; s.sim.imagingUntil = s.sim.t + 90;
  check('a picture starts its shot', s.run(0.05)?.kind === 'picture');
  s.run(1); s.sim.hits++;
  check('  being dazzled takes over from it', s.run(0.05)?.kind === 'dazzle' && s.d.active);
  s.run(1); s.sim.imaging = SITES[1]; s.sim.imagingUntil += 200;
  check('  a picture does not take over from that', s.run(1) === null && s.d.cue?.kind === 'dazzle');
  s.run(6);
  check('  and the player\'s speed survives both', s.c.multiplier === 60);
}
{
  const sim = mission('first-watch'), c = clock(), d = new EncounterDirector(c, true);
  d.observe(sim, 0, true, 9); sim.dv -= 14; d.observe(sim, 0.1, true, 9);
  const w0 = d.weight; d.update(1, 1.1); const w1 = d.weight; d.update(STILL, 5);
  check('reduced motion: a cut in, a still, a cut out', w0 === 1 && w1 === 1 && !d.active && c.multiplier === 60);
}
console.log(failed ? `\n${failed} failed` : '\nall good');
process.exit(failed ? 1 : 0);
