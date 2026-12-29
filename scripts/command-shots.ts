/**
 * Command's close shots, checked without a screen: which moments of a real
 * mission start which shot, what cuts one short, that the clock goes back to
 * the speed the shot found it at, and that nothing is left drawn afterwards.
 *
 *   npx tsx scripts/command-shots.ts
 *
 * Missions are flown by the real `Sim`, on a stand-in for the app's clock and
 * frame loop (sixty frames a second). As in the app, the game drops the clock
 * to 1x at each alert, and it stays there until the player speeds it up again:
 * the stand-in player does that two seconds later, once any shot is over.
 */
import * as THREE from 'three';
import { Sim, SCENARIOS, SITES, burnsBetween, type Config } from '../src/game/sim';
import { EncounterDirector, DURATION, WATCHABLE, PER_PASS, PATIENCE, QUIET, STALE, LET_GO, STILL, type Cue } from '../src/scene/encounter-director';

const T0 = Date.UTC(2026, 11, 19, 6) / 1000;
let failed = 0;
function check(name: string, ok: boolean, got: unknown = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${got === '' ? '' : `  (${String(got)})`}`);
}
const clock = (multiplier = 60) => ({ multiplier, paused: false, warping: false });
const mission = (id: string, cfg: Config = { altKm: 550, incDeg: 75, stations: ['svalbard', 'awarua'] }, hours = 0) =>
  new Sim(cfg, T0 + hours * 3600, undefined, true, SCENARIOS.find((s) => s.id === id)!);

/** `after`: the clock on the frame the shot ended, before the player touches it. `alerted`: the game stopped the clock for it. */
interface Shown { cue: Cue; game: number; wall: number; alerted: boolean; after: number }
/** Fly a mission to its end at `speed`, `act` playing it, and list the shots. */
function fly(sim: Sim, speed: number, act: (sim: Sim) => void) {
  const c = clock(speed), d = new EncounterDirector(c), shown: Shown[] = [];
  let wall = 0, resume = 0, fastest = 0, stuck = 0, longest = 0, began = 0;
  const dt = 1 / 60;
  while (wall < 40000 && (!sim.outcome || d.active || d.pending)) {
    wall += dt;
    // The player gets going again two seconds after a stop, once the shot is over.
    if (resume && wall > resume && !d.active && !d.pending) { c.multiplier = speed; resume = 0; }
    const was = d.active;
    d.update(dt, wall);
    if (was && !d.active) Object.assign(shown[shown.length - 1], { after: c.multiplier, alerted: resume > 0 });
    if (!sim.outcome) {
      const alert = sim.alert, to = sim.t + dt * c.multiplier;
      while (sim.t < to && sim.alert === alert && !sim.outcome) sim.advanceTo(Math.min(to, sim.t + 10));
      if (sim.alert !== alert || sim.outcome) { c.multiplier = 1; resume = wall + 2; if (sim.outcome) c.paused = true; }
      act(sim);
    }
    const cue = d.observe(sim, wall, true, 9);
    if (cue) { shown.push({ cue, game: sim.t, wall, after: NaN, alerted: false }); began = wall; }
    if (d.active) { fastest = Math.max(fastest, c.multiplier); longest = Math.max(longest, wall - began); }
    else if (!d.pending && !resume && !sim.outcome && c.multiplier !== speed) stuck++;
  }
  return { shown, fastest, stuck, longest };
}
const kinds = (s: Shown[]) => s.map((x) => x.cue.kind + (x.cue.target ? `:${x.cue.target}` : '') + (x.cue.chased ? ':chased' : '')).join(' ');
/** Each shot leaves the clock where it found it: at the game's 1x stop, or at the player's speed for a picture, or a burn the game ran on through (an imaging mission does). */
const clockAfter = (s: Shown[], speed: number) => s.every((x) => x.after === (x.alerted ? 1 : speed) && (x.cue.kind === 'picture' || x.cue.kind === 'burn' || x.alerted));
const afters = (s: Shown[]) => s.map((x) => `${x.cue.kind} ${x.after}x`).join(', ');
const spaced = (s: Shown[]) => s.every((x, i) => x.cue.kind === 'dock' || s.slice(0, i).every((y) => y.cue.kind !== x.cue.kind || x.game - y.game >= PER_PASS));

/* A passive imaging mission: pictures, then the inspector, then its light. */
{
  const r = fly(mission('first-watch'), 60, () => {});
  const k = r.shown.map((x) => x.cue.kind);
  check('first watch, doing nothing: pictures, then it arrives, then it dazzles', k.includes('picture') && k.includes('arrival') && k.indexOf('dazzle') > k.indexOf('arrival'), kinds(r.shown));
  check('  every shot is over inside 7 s', r.longest <= 7.1, r.longest.toFixed(2));
  check(`  the clock never runs past ${WATCHABLE}x in a shot`, r.fastest <= WATCHABLE, r.fastest);
  check('  a picture gives back 60x; the rest leave the game\'s stop at 1x', clockAfter(r.shown, 60) && r.shown.some((x) => x.cue.kind === 'picture' && x.after === 60), afters(r.shown));
  check('  with no shot and no stop, the clock is the player\'s', r.stuck === 0, r.stuck);
  check('  no kind twice inside one trip round the Earth', spaced(r.shown));
}
/* Running from it: the burn leaves it behind. */
{
  const r = fly(mission('first-watch'), 600, (sim) => { if (sim.inspector.mode === 'shadow' && !sim.orders.length && sim.dv > 14) sim.order('raise'); });
  check('burning away from it, at 600x: a burn with the inspector left behind', r.shown.some((x) => x.cue.kind === 'burn' && x.cue.chased && x.cue.up), kinds(r.shown));
  check('  the same at 600x', clockAfter(r.shown, 600) && r.stuck === 0 && r.fastest <= WATCHABLE, afters(r.shown));
}
/* Rendezvous, following the plan. */
const follow = (sim: Sim) => {
  if (sim.orders.length || !sim.rv) return;
  const p = sim.contact ? sim.plan(sim.lookahead(16, 30)) : null;
  if (p) for (const b of burnsBetween(sim.orbit.altKm, p.altKm, sim.r)) for (let i = 0; i < b.n; i++) sim.order(b.kind);
};
for (const [id, want] of [['refuel', ['dock:depot']], ['assembly', ['dock:module', 'dock:core']], ['intercept', ['evade:object-b', 'dock:object-b']]] as const) {
  let best: Shown[] = [], stuck = 0;
  // OBJECT B runs only if one of its ships sees you closing: most launch hours, not all of them.
  for (const [altKm, hours] of [[500, 0], [450, 0], [550, 0], [500, 6], [500, 12]]) {
    const sim = mission(id, { altKm, incDeg: 82, stations: ['svalbard', 'inuvik'] }, hours);
    const r = fly(sim, 600, follow);
    stuck += r.stuck;
    if (sim.outcome === 'won' && want.every((w) => kinds(r.shown).includes(w))) { best = r.shown; break; }
    best = best.length > r.shown.length ? best : r.shown;
  }
  check(`${id}: every shot leaves the clock where it found it`, best.length > 0 && clockAfter(best, 600), afters(best));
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
  check('with a finger down it waits', s.run(1, 0) === null && s.d.pending?.kind === 'burn');
  check('  leaving the clock alone meanwhile', s.c.multiplier === 60);
  check('  and starts when the hand comes off', s.run(0.1, 1)?.kind === 'burn' && s.c.multiplier === WATCHABLE);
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
  const p = stage();
  p.burn(); p.run(0.5, 0); p.sim.t += STALE + 1;
  check('nor once the moment is long past', p.run(0.1) === null && !p.d.pending);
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
  check('  and the speed the first one found survives both', s.c.multiplier === 60);
}
{
  const sim = mission('first-watch'), c = clock(), d = new EncounterDirector(c, true);
  d.observe(sim, 0, true, 9); sim.dv -= 14; d.observe(sim, 0.1, true, 9);
  const w0 = d.weight; d.update(1, 1.1); const w1 = d.weight; d.update(STILL, 5);
  check('reduced motion: a cut in, a still, a cut out', w0 === 1 && w1 === 1 && !d.active && c.multiplier === 60);
}
/* The app's own clock: a jump or a scrub begun while a shot waits to start. */
const G = globalThis as unknown as Record<string, unknown>;
G.$state = <T,>(x: T) => x; // Runes only run compiled; a plain value is enough here.
G.__DATA_MIRROR__ = G.__CELESTRAK_BASE__ = ''; // Vite fills these in for the app.
G.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
{
  const { timeStore } = await import('../src/stores/time.svelte');
  const { unixToEpoch } = await import('../src/astro/epoch');
  const real = performance.now;
  let now = 1e6;
  performance.now = () => now;
  const begin = () => {
    Object.assign(timeStore, { epoch: unixToEpoch(T0), multiplier: 60, paused: false });
    const sim = mission('first-watch'), d = new EncounterDirector(timeStore);
    const run = (s: number, quiet: number) => {
      let ran = 0;
      for (let i = 0; i < Math.round(s * 60); i++) {
        now += 1000 / 60;
        if (timeStore.warping) timeStore.tickWarp();
        d.update(1 / 60, now / 1000); d.observe(sim, now / 1000, true, quiet);
        if (d.active) ran++;
      }
      return ran;
    };
    run(0.1, 9);
    sim.imaging = SITES[0]; sim.imagingUntil = sim.t + 90;
    run(0.2, 0);
    return { d, run, waiting: d.pending?.kind === 'picture' };
  };
  const j = begin();
  timeStore.warpToEpoch(unixToEpoch(T0 + 7200), 2.2);
  const during = j.run(1, QUIET + 1), warping = timeStore.warping;
  j.d.interrupt();
  const after = j.run(4, 9);
  check('"Next event" pressed while a picture waits: no shot in the jump or after it', j.waiting && warping && during === 0 && after === 0, `${during}, ${after} frames`);
  check('  and 60x when it lands', !timeStore.warping && timeStore.multiplier === 60, timeStore.multiplier);
  const s = begin();
  timeStore.startMouseScrub(); timeStore.updateMouseScrub(0.5); s.run(1, 0); timeStore.stopMouseScrub();
  check('a scrub begun while one waits gives back 60x', s.waiting && timeStore.multiplier === 60, timeStore.multiplier);
  s.run(9, 9);
  check('  and so does the shot after it', !s.d.active && timeStore.multiplier === 60, timeStore.multiplier);
  performance.now = real;
}

/* The layer itself, on a renderer that only counts: once a shot is over, nothing of it is drawn. */
{
  const { CommandEncounters } = await import('../src/scene/command-encounters');
  const { EncounterLayer } = await import('../src/scene/encounter');
  const ctx: object = new Proxy({}, { get: (_, k) => k === 'createImageData' || k === 'getImageData' ? (w: number, h: number, a = w, b = h) => ({ data: new Uint8ClampedArray(a * b * 4), width: a, height: b }) : () => ({ addColorStop() {} }), set: () => true });
  const hear: Record<string, (() => void)[]> = {};
  const on = (n: string, f: () => void) => { (hear[n] ??= []).push(f); };
  let reduce = false;
  Object.assign(G, {
    window: { addEventListener: on }, matchMedia: () => ({ matches: reduce }),
    document: { hidden: false, addEventListener() {}, createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) },
  });
  const real = performance.now;
  let now = 2e6;
  performance.now = () => now;
  const layer = async (still: boolean) => {
    reduce = still;
    for (const k in hear) delete hear[k];
    const globe = new THREE.Scene(), camera = new THREE.PerspectiveCamera(45, 1.6, 0.01, 100), c = clock();
    camera.position.set(0, 0, 6);
    let target: unknown = null, drew = 0;
    const r = {
      autoClear: true, toneMapping: 0, xr: { enabled: false }, shadowMap: { enabled: false, type: 0 },
      getRenderTarget: () => target, setRenderTarget: (t: unknown) => { target = t; }, getClearColor: (x: THREE.Color) => x, getClearAlpha: () => 1,
      getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0, setClearColor() {}, clear() {}, clearDepth() {}, compile() {}, compileAsync: async () => {},
      render: () => { if (!target) drew++; },
    } as unknown as THREE.WebGLRenderer;
    const l = new CommandEncounters(Layer => new Layer(r, globe, c, true)), sim = mission('first-watch');
    l.attach(EncounterLayer);
    // The app's order: the shot's camera, the sim, the render.
    const run = (n: number) => {
      drew = 0;
      for (let i = 0; i < n; i++) {
        now += 1000 / 60;
        if (l.active) l.frame({ dt: 1 / 60, unix: T0 + i / 60, gmstDeg: 0, offsetDeg: 0, sun: new THREE.Vector3(1, 0, 0), camera, free: 1 });
        l.observe(sim, sim.scenario, true);
        (globe.onAfterRender as unknown as (r: THREE.WebGLRenderer) => void)(r);
      }
      return drew;
    };
    for (let i = 0; i < 60; i++) { run(1); await new Promise((ok) => setImmediate(ok)); }
    sim.dv -= 14;
    return { l, c, run, tap: () => { hear.pointerdown.forEach((f) => f()); hear.pointerup.forEach((f) => f()); } };
  };
  for (const [what, still, n] of [['half a second into a reduced-motion still', true, 30], ['in the first three frames', false, 4], ['two seconds in', false, 120]] as const) {
    const s = await layer(still), during = s.run(n), on = s.l.active;
    s.tap();
    const easing = s.run(Math.ceil(LET_GO * 60) + 2), after = s.run(60);
    check(`a tap ${what}: nothing drawn once it is over`, on && during > 0 && after === 0 && (n > 100 || easing === 0) && !s.l.active && !s.l.near && s.c.multiplier === 60, `${during} frames, then ${easing}, then ${after}`);
  }
  const s = await layer(false), during = s.run(60 * DURATION.burn + 10), after = s.run(60);
  check('left alone: the same', during > 300 && after === 0 && !s.l.active, `${during} frames, then ${after}`);
  performance.now = real;
}
console.log(failed ? `\n${failed} failed` : '\nall good');
process.exit(failed ? 1 : 0);
