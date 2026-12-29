/**
 * Is the world in one piece? Every address leads somewhere and back, and the page, the app and the server read it the
 * same way; the pictures stand in the order of their distances; the camera's way from one thing to another starts and
 * ends where it should; and travellers who keep changing their minds always end up where they last wanted to be, with
 * nothing left on that they are not at.   npx tsx scripts/world/check.ts [SEEDS]
 */
import fs from 'node:fs';
import vm from 'node:vm';
import { transformSync } from 'esbuild';
import * as THREE from 'three';
import { latLonToSurface } from '../../src/astro/coordinates';
import { DRAW_SCALE, EARTH_RADIUS_KM, MOON_RADIUS_KM } from '../../src/constants';
import { CameraController } from '../../src/interaction/camera-controller';
import { STARBASE } from '../../src/scene/starbase';
import { PLACES } from '../../src/voyage/places';
import { Arc, glide, settle, turnTo } from '../../src/world/arc';
import { addressOf, closest, firstInLine, FOUND_IN, LINE, line, spotOf, STOPS, visitTitle, type Spot, type StopId } from '../../src/world/stops';
import { ROMAN_AT, Ways, type Host, type SceneId } from '../../src/world/ways';

let bad = 0;
const is = (ok: unknown, what: string) => { if (!ok) { bad++; console.log('  NOT', what); } };
const part = (name: string, was: number) => console.log(bad === was ? 'ok  ' : 'BAD ', name);

// ── Addresses ──
{
  const was = bad;
  const spots: Spot[] = [{ stop: 'pad' }, { stop: 'pad', at: 'catch' }, { stop: 'pad', at: 'free' }, { stop: 'earth' }, { stop: 'moon' }, { stop: 'moon', at: 'land' }, { stop: 'roman' }, { stop: 'roman', at: 'story' }, { stop: 'roman', at: 'path' }, { stop: 'deep' }, { stop: 'deep', people: true },
    ...LINE.map((p) => ({ stop: 'deep' as const, at: p.id })), ...FOUND_IN.map((id) => ({ stop: 'deep' as const, at: id, people: true }))];
  for (const s of spots) { const u = new URL(addressOf(s), 'https://x.test'), b = spotOf(u.pathname, u.search); is(b.stop === s.stop && b.at === s.at && !!b.people === !!s.people, `${addressOf(s)} and back (${JSON.stringify(b)})`); }
  // What has been sent around before.
  const old: [string, StopId, string?][] = [['/?story=0', 'earth'], ['/?story', 'roman', 'story'], ['/?record', 'roman', 'story'], ['/command', 'earth'], ['/command?roman=storm', 'earth'], ['/?command', 'earth'], ['/?m=refuel&alt=550', 'earth'], ['/?d=abc', 'earth'], ['/sky/orion?at=0,0,0&r=1', 'deep', 'orion'], ['/sky/pillars?lap=AQ', 'deep', 'pillars'], ['/found/lmc', 'deep', 'lmc'], ['/found/tree', 'deep'], ['/sky/nowhere', 'deep'], ['/moon/', 'moon'], ['/starship', 'pad', 'free'], ['/catch/', 'pad', 'catch'], ['/', 'pad'], ['/anything', 'pad'], ['/commander', 'pad'], ['/moonshine', 'pad']];
  old.push(['/sky/old-name', 'deep'], ['/found/orion/obsolete', 'deep'], ['/sky/old%20place', 'deep'],
    ['/catch?story', 'pad', 'catch'], ['/starship?m=assembly', 'pad', 'free'], ['/earth?story', 'earth'],
    ['/roman?story=0', 'earth'], ['/command?record', 'earth'], ['/roman?d=test', 'earth']);
  for (const [u, stop, at] of old) { const x = new URL(u, 'https://x.test'), b = spotOf(x.pathname, x.search); is(b.stop === stop && b.at === at, `${u}: ${stop} ${at ?? ''} (${JSON.stringify(b)})`); }
  const titles = spots.map(s => {
    const url = new URL(addressOf(s), 'https://x.test');
    return visitTitle(url.pathname, url.search);
  });
  is(new Set(titles).size === spots.length, 'distinct titles across the browser history, including Sky and Found');
  is(visitTitle('/command', '') === visitTitle('/', '?m=refuel') && !titles.includes(visitTitle('/command', '')), 'Command has its own title');
  // The few lines in index.html that read the address before any code is there.
  const html = fs.readFileSync('index.html', 'utf8'), inline = html.match(/<script>(\(function\(\)\{var q=new URLSearchParams[\s\S]*?)<\/script>/)![1];
  for (const u of [...spots.map(addressOf), ...old.map((o) => o[0])]) {
    const x = new URL(u, 'https://x.test'), dataset: Record<string, string> = {}, s = spotOf(x.pathname, x.search);
    vm.runInNewContext(inline, { URLSearchParams, RegExp, location: { search: x.search, pathname: x.pathname }, window: {}, document: { documentElement: { dataset }, createElement: () => ({}), head: { appendChild() {} } }, matchMedia: () => ({ matches: false }) });
    is(dataset.at === s.stop, `index.html takes ${u} for ${s.stop} (${dataset.at})`); is((dataset.door ?? '') === (s.stop === 'pad' && s.at !== 'free' ? (s.at === 'catch' ? 'catch' : 'open') : ''), `index.html: the pad's picture for ${u} (${dataset.door})`);
  }
  for (const s of STOPS) is(html.includes(`data-go="${s.id}"`) && html.includes(`href="${addressOf({ stop: s.id })}" data-go="${s.id}"`), `${s.name} is on the strip`);
  is(spotOf('/sky', '', 'orion').near === 'orion' && spotOf('/found', '', 'carina').near === 'carina', 'Back restores each gallery visit');
  is(!spotOf('/found', '', 'tree').near && !spotOf('/sky', '', 'unknown').near && !spotOf('/sky/orion', '', 'core').near, 'only a gallery can restore one of its own pictures');
  // What the server answers each with.
  const { rewrites } = JSON.parse(fs.readFileSync('vercel.json', 'utf8')) as { rewrites: { source: string; destination: string }[] };
  const served = (path: string) => { for (const r of rewrites) { const m = path.match(new RegExp(`^${r.source.replace(/:place\(([^)]*)\)/, '($1)')}$`)); if (m) return r.destination.replace(':place', m[1]); } return null; };
  for (const s of spots) { const path = addressOf(s).split('?')[0], to = path === '/' ? '/index.html' : served(path); is(to?.endsWith('.html') && !to.includes('/moon/'), `${path} is served by the app (${to})`); }
  part(`${spots.length + old.length} addresses, the same to the page, the app and the server`, was);
}

// ── The line ──
{
  const was = bad, words: Record<string, number> = { thousand: 1e3, million: 1e6, billion: 1e9 };
  is(LINE.length === PLACES.length && LINE.every((l) => PLACES.some((p) => p.id === l.id)), 'every picture is on the line');
  is(LINE.every((l, i) => !i || l.ly > LINE[i - 1].ly), 'each further than the last');
  for (const l of LINE) { const m = PLACES.find((p) => p.id === l.id)!.far.match(/^([\d,.]+)(?: (thousand|million|billion))? light-years/); is(m && +m[1].replace(/,/g, '') * (words[m[2]] ?? 1) === l.ly, `${l.id}: ${l.ly} light-years, as its words say (${PLACES.find((p) => p.id === l.id)!.far})`); }
  const found = Object.keys((JSON.parse(fs.readFileSync('src/voyage/found.json', 'utf8')) as { places: object }).places); is(found.length === FOUND_IN.length && found.every((f) => FOUND_IN.includes(f)), 'the pictures people found something in');
  is(closest('tree', true) === 'orion' && closest('betacar', true) === 'orion' && closest('abell', true) === 'abell' && closest('nowhere') === firstInLine(), 'the nearest picture there is');
  is(firstInLine(false, new Date(2026, 11, 25)) === 'tree' && firstInLine(false, new Date(2026, 5, 1)) === 'orion' && firstInLine(true, new Date(2026, 11, 25)) === 'orion', 'the tree at Christmas');
  for (const f of ['coast-far', 'coast-mid', 'coast-near', 'pole']) for (const s of ['', '.lite']) is(fs.existsSync(`public/world/${f}${s}.webp`), `public/world/${f}${s}.webp`);
  is(fs.existsSync('public/places.webp'), 'public/places.webp');
  part(`${LINE.length} pictures, ${LINE[0].ly} to ${(LINE[8].ly / 1e6).toFixed(0)} million light-years`, was);
}

// ── The camera's way ──
{
  const was = bad;
  for (const [a, b, r] of [[11, 1.35, 128], [0.014, 8.9, 0], [11, 0.4, 500], [0.022, 0.6, 480], [1.35, 0.012, 0], [1000, 11, 0], [0.4, 1000, 480], [11, 11, 0]]) {
    const x = new Arc(a, b, r); let last = -1, back = false; for (let k = 0; k <= 1.0001; k += 0.01) { const u = x.across(k); if (u < last - 1e-9) back = true; last = u; }
    is(Math.abs(x.distance(0) / a - 1) < 1e-6 && Math.abs(x.distance(1) / b - 1) < 1e-6 && Math.abs(x.across(1) - 1) < 1e-6 && (!r || x.across(0) < 1e-9) && !back && Number.isFinite(x.length), `a way from ${a} to ${b} across ${r}`);
    if (r) is(Math.max(...Array.from({ length: 101 }, (_, i) => x.distance(i / 100))) > r * 0.4, `both ends in sight on the way across ${r}`);
  }
  part('the camera starts and ends where it should', was);
}

// ── Travellers ──
/** The world with nothing in it: scenes that take their time, and complain when they are asked for something that makes no sense. */
class Fake extends Ways {
  stop: StopId; scene: SceneId; going = false; riding = false; slow = false; near = firstInLine(); people = false; shown; baseless = false;
  said: string[] = [];
  steps: string[] = [];
  history: string[] = [];
  constructor(start: Spot, private rnd: () => number, moonless: boolean, public addr = { now: addressOf(start), story: false }) {
    super({ address: () => addr.now, setAddress: (n, push) => { if (push) this.history.push(addr.now); addr.now = n; }, release: () => {}, wake: () => { log('wake'); }, storyOn: () => addr.story, openStory: (from) => { this.need(this.scene === 'space' && (from === 0 || from === ROMAN_AT), 'a story in space'); addr.story = true; }, closeStory: () => { addr.story = false; } } as Host, start, 2);
    this.stop = start.stop; this.scene = start.stop === 'pad' ? 'pad' : start.stop === 'moon' ? 'base' : start.stop === 'deep' ? (start.at ? 'place' : 'line') : 'space';
    this.shown = { pad: start.stop === 'pad', base: start.stop === 'moon', place: !!start.at && start.stop === 'deep' };
    const t = (k = 1) => new Promise<void>((done) => setTimeout(done, this.rnd() * 9 * k)), log = (s: string) => { this.steps.push(s); };
    const guest = (id: 'pad' | 'base', scene: SceneId) => {
      const st = { there: start.stop === (id === 'pad' ? 'pad' : 'moon'), high: start.stop === 'moon' && id === 'base', open: undefined as string | undefined, fail: id === 'base' && moonless };
      return { st, load: () => { log(`${id} load`); st.there = true; }, ready: async () => { await t(3); return st.there && !st.fail; },
        up: async () => { log(`${id} up`); this.need(this.scene === scene, `${id} leaves while it is on screen`); st.open = undefined; await t(); st.high = true; }, down: async () => { log(`${id} down`); this.need(st.there, `${id} comes down while it is there`); await t(); st.high = false; },
        off: () => { st.there = false; st.high = true; st.open = undefined; this.need(this.scene !== scene, `${id} is not switched off while it is on screen`); }, open: async (at?: string) => { log(`${id} open ${at ?? ''}`); this.need(this.scene === scene && st.there && !st.high, `${id} opens something once it is there and down`); st.open = at; } };
    };
    this.pad = this.P = guest('pad', 'pad'); this.base = this.B = guest('base', 'base');
    let fly = 0; const wakes = new Set<() => void>(), nap = (k: number) => new Promise<void>((done) => { const end = () => { wakes.delete(end); done(); }; wakes.add(end); setTimeout(end, this.rnd() * 9 * k); }), halt = () => { for (const w of [...wakes]) w(); };
    this.attach({ ready: t(4), put: (w) => { log(`put ${w}`); this.where = w; }, prepare: () => t(), fly: async (to) => { const n = ++fly; log(`fly ${to}`); this.need(this.scene === 'space', `flies in space (${to}, on ${this.scene})`); if (to === 'pole') this.need(this.where === 'moon' || this.where === 'pole', 'down from in front of the Moon'); let early = false; const was = this.halts; await nap(2); early = this.halts !== was; if (n === fly) this.where = !early ? to : to === 'pole' ? 'moon' : 'between'; }, halt: () => { this.halts++; halt(); } });
    this.wantOut = () => {
      this.out ??= {
        ready: t(), atHome: false, now: { km: 0, speed: 0 }, next: null, steer: { x: 0, y: 0, boost: false }, lean: () => {},
        enter: from => log(`out ${from}`),
        sail: async () => { const was = this.halts; await nap(2); return this.halts === was; },
        rush: async () => { log('rush'); return true; }, halt, home: async () => { await t(); Object.assign(this.out!, { atHome: true }); }, leave: () => log('out off'),
      };
    };
    const L = this.L; this.wantLine = () => { this.line ??= {
      ready: t(3), people: false, along: 0, nearestId: 'orion',
      prepareExit: id => log(`prepare exit ${id}`),
      arrive: () => { L.on = true; L.in = 0; log('past planets'); },
      through: id => { L.on = true; L.at = id; L.in = 0; },
      sail: async id => { const was = this.halts; await nap(2); L.at = id; return this.halts === was; },
      enter: (f) => { log(`line enter ${f}`); L.on = true; L.at = f; L.in = f === 'space' || f === 'home' ? 0 : 1; }, go: async (id) => { if (!L.on) { L.on = true; L.in = 0; } this.need(L.in === 0, 'goes along the line from outside a picture'); const was = this.halts; await nap(2); L.at = this.halts !== was ? 'between' : id; }, halt: () => {}, back: async () => { this.need(L.in === 0, 'back from outside a picture'); await t(); L.at = 'home'; }, into: async (id) => { this.need(L.at === id, `into the picture in front (${L.at}, ${id})`); await t(); L.in = 1; }, outOf: async (id) => { this.need(L.at === id, `out of the picture it is in (${L.at}, ${id})`); await t(); L.in = 0; }, leave: () => { L.on = false; } }; };
    const V = this.V; this.place = {
      halt: () => {},
      sail: async (last) => { log(`tour ${V.id}`); await t(); return !last; },
      open: async (id, people) => { log(`place ${id}`); V.id = id; V.people = people; await t(3); return !this.unavailable.has(id); }, fold: async () => { this.need(this.scene === 'place', 'folds what is on screen'); await t(); }, close: () => { V.id = ''; } }; if (start.stop === 'deep' && start.at) V.id = start.at;
  }
  P!: ReturnType<typeof Object> & { st: { there: boolean; high: boolean; open?: string; fail: boolean } }; B!: Fake['P'];
  where = 'earth'; L = { on: false, at: 'home', in: 0 }; V = { id: '', people: false };
  unavailable = new Set<string>();
  halts = 0;
  need(ok: boolean, what: string) { if (!ok) this.said.push(what); }
  get resting() { return !this.going && !this.goal; }
}
// The gallery uses the same renderer as Earth. Run the real handoff from
// App.init with a slow tracker, without loading maps, catalogues or a GPU.
{
  const was = bad;
  const app = fs.readFileSync('src/app.ts', 'utf8');
  const start = app.indexOf('if (worldStore.toFly)');
  const end = app.indexOf('cleanupLocalStorage();', start);
  if (start < 0 || end < 0) throw Error('Missing tracker startup');
  const boot = app.slice(start, end);
  const turn = () => new Promise<void>(done => setImmediate(done));
  for (const path of ['/sky', '/found', '/sky/tree', '/found/lmc']) {
    const spot = spotOf(path), w = new Fake(spot, () => 0, false);
    w.near = spot.at ?? firstInLine(spot.people);
    const release = Promise.withResolvers<void>(), ready = Promise.withResolvers<void>();
    w.space!.ready = ready.promise;
    const timers: (() => void)[] = [];
    let renderer = false, tracker = false;
    const wake = () => {
      if (renderer) return;
      renderer = true;
      const loaded = vm.runInNewContext('(async () => {' + boot + '})()', {
        worldStore: w, uiStore: { trackerReleased: release.promise }, liteMode: !!spot.people,
        get line() { return w.line; }, loadingScreen: { style: {} }, document: { hidden: false },
        setTimeout(fn: () => void) { timers.push(fn); },
      });
      void loaded.then(() => { tracker = true; });
    };
    w['host'].wake = wake;
    w['host'].release = () => { wake(); release.resolve(); };
    const arrive = () => new Promise<Spot>(done => w.onArrive = done);
    const gallery: Spot = { stop: 'deep', near: w.near, people: spot.people };
    const opened = arrive();
    if (spot.at) w.go(gallery);
    else { wake(); w.begin(); }
    await opened;
    await turn();
    for (const run of timers) run();
    await turn();
    is(renderer && w.L.on && !tracker, path + ' keeps Earth asleep while browsing the gallery');

    // A return via history can refer to Command. Back during a cold load
    // must still move the camera immediately, and preserve the final URL.
    const target = spot.people ? '/command' : '/earth';
    const exit = () => { w.addr.now = target; w.go(spotOf(target), false); };
    exit();
    await turn();
    is(tracker, path + ' starts the tracker when leaving for ' + target);
    const reversed = arrive();
    w.addr.now = addressOf(gallery);
    w.go(gallery, false);
    await reversed;
    is(w.L.on && !w.steps.includes('put far'), path + ' cancels a cold return to Earth');
    ready.resolve();
    const landed = arrive();
    exit();
    is((await landed).stop === 'earth' && w.where === 'earth' && w.addr.now === target && !w.said.length, 'return to ' + target + ' from ' + path);
  }
  const early = new Fake(spotOf('/found'), () => 0, false);
  const firstCard = Promise.withResolvers<void>();
  early.wantLine!();
  early.line!.ready = firstCard.promise;
  let requested = false;
  early['host'].release = () => { requested = true; };
  const arrival = new Promise<Spot>(done => early.onArrive = done);
  early.begin();
  early.addr.now = '/command';
  early.go(spotOf(early.addr.now), false);
  await turn();
  is(requested, 'Back to Command starts Earth without waiting for a stalled first card');
  firstCard.resolve();
  is((await arrival).stop === 'earth' && !early.L.on && !early.said.length, 'no late preview after Back to Command');
  part('defer the tracker during Sky, Found and Back out until a trip to Earth', was);
}
// A direct picture may still be folding or waiting for the matching gallery
// preview when Back asks for Command. Load Earth in parallel with that exit.
{
  const was = bad;
  for (const stage of ['fold', 'preview', 'fade']) {
    const w = new Fake(spotOf('/sky/orion'), () => 0, false);
    const fold = Promise.withResolvers<void>(), card = Promise.withResolvers<void>();
    const landed = new Promise<Spot>(done => w.onArrive = done);
    w.place!.fold = () => fold.promise;
    w.wantLine!();
    w.line!.ready = card.promise;
    let requested = false;
    w['host'].release = () => { requested = true; };
    w.go({ stop: 'deep', near: 'orion' });
    if (stage !== 'fold') fold.resolve();
    if (stage === 'fade') card.resolve();
    await new Promise<void>(done => setImmediate(done));
    is(!requested && w.shown.place && w.L.on === (stage === 'fade'), 'stay in the picture during ' + stage);
    is(w.steps.includes('prepare exit orion') === (stage !== 'fold'), 'prepare the handoff only once the picture is flat');
    w.addr.now = '/command';
    w.go(spotOf(w.addr.now), false);
    is(requested && w.shown.place && !w.steps.includes('put far'), 'start Earth during ' + stage + ' without cutting away');
    fold.resolve();
    card.resolve();
    is((await landed).stop === 'earth' && w.where === 'earth' && w.addr.now === '/command', 'finish the return during ' + stage);
    is(!w.said.length && !w.L.on && !w.shown.place && w.steps.includes('line enter orion'), 'handoff through the same photograph after ' + stage);
  }
  part('start the tracker during a redirected picture exit', was);
}
// Run the actual camera from the far handoff. Command and shared designs
// keep their own starting view only when the page opened on Earth.
{
  const was = bad, app = fs.readFileSync('src/app.ts', 'utf8');
  const constants = app.slice(app.indexOf('const EARTH_R ='), app.indexOf('const NONE:'));
  const focusAt = app.indexOf('    if (commandOn && lookoutAt');
  const focus = app.slice(focusAt, app.indexOf('    if (this.viewMode === ViewMode.VIEW_3D || isSkyView)', focusAt));
  const methods = app.slice(app.indexOf('private over('), app.indexOf('private lit(')) +
    app.slice(app.indexOf('private get travelWidth'), app.indexOf('private zoomed(')) +
    app.slice(app.indexOf('private enterCensus()'), app.indexOf('private leaveCensus()')) +
    'wire() {' + app.slice(app.indexOf('uiStore.onLockCameraToSat ='), app.indexOf('uiStore.onReleaseSatLock =')) + '}\n' +
    'focus(commandOn, lookoutAt, gmstDeg) {\n' + focus + '\n}';
  const code = transformSync(constants + '\nclass Flight {\n' + methods + '\n}\nFlight', { loader: 'ts', target: 'es2022' }).code;
  for (const [innerWidth, innerHeight] of [[1366, 768], [390, 844]]) for (const still of [false, true]) {
    for (const path of ['/command', '/?d=fixture', '/earth']) for (const direct of [false, true]) {
      const location = new URL(path, 'https://x.test');
      const worldStore = { start: direct ? spotOf(location.pathname, location.search) : spotOf('/sky/orion'), still, k: 4 };
      // A fast Designer module can save a shared spacecraft and replace
      // the invitation with /earth before the tracker has its first frame.
      const imported = path === '/earth', phone = innerWidth < 760;
      const uiStore = { designerOpen: imported && !phone, activeMobileSheet: imported && phone ? 'designer' : null };
      const Flight = vm.runInNewContext(code, {
        uiStore,
        THREE, Arc, glide, settle, turnTo, DRAW_SCALE, EARTH_RADIUS_KM, MOON_RADIUS_KM,
        innerWidth, innerHeight, worldStore, gameStore: { phase: path === '/command' ? 'build' : 'off' },
        timeStore: { epoch: 0 }, TargetLock: { EARTH: 'earth' }, URLSearchParams, location,
      });
      const camera = new CameraController(new THREE.PerspectiveCamera(45, innerWidth / innerHeight), new THREE.OrthographicCamera());
      const flight = Object.assign(new Flight(), {
        camera, farPose: { x: 0, y: 0.42 }, tmpVec3: new THREE.Vector3(), timeSystem: {},
        plain() {}, catchUp() {}, hold(lock: string) { this.activeLock = lock; }, lit() { return 0; },
      });
      const expected = direct ? camera.distance : 11 / Math.min(1, innerWidth / innerHeight * 1.25);
      if (!direct) flight.put('far');
      const done = flight.fly('earth');
      let frames = 0;
      while (flight.trip && frames < 600) { flight.advance(1 / 60); frames++; }
      if (flight.trip) throw Error('Earth flight did not finish');
      await done;
      is(Math.abs(camera.distance - expected) < 1e-5 && worldStore.k === 1, `${path} at ${innerWidth}, ${direct ? 'direct' : 'return'} Earth framing`);
      is(direct ? frames === 0 : still ? frames === 1 : frames > 1, 'honour motion on arrival at ' + path);
    }
  }
  part('Command and shared designs reach the globe on a first flight home', was);

  // On a slow GPU the approach still needs to reach each handoff at speed.
  // Measure only the globe camera, excluding frame loading and the pad's own lift.
  const before = bad;
  for (const [innerWidth, innerHeight] of [[1366, 768], [358, 780]]) {
    const worldStore = { start: spotOf('/earth'), stop: 'earth', still: false, k: 1 };
    const gameStore = { phase: 'ops', focus: 7, isFlagship: false };
    const uiStore = { isMobile: innerWidth < 768, hiddenSelectedSats: new Set(), onLockCameraToSat: null as null | ((n: number) => void) };
    const Flight = vm.runInNewContext(code, {
      THREE, Arc, glide, settle, turnTo, DRAW_SCALE, EARTH_RADIUS_KM, MOON_RADIUS_KM,
      window: { innerWidth, innerHeight }, uiStore, ViewMode: { VIEW_SKY: 2, VIEW_2D: 1 },
      gameStore, RAD2DEG: 180 / Math.PI,
      STARBASE, latLonToSurface, innerWidth, innerHeight, worldStore, timeStore: { epoch: 0 }, TargetLock: { EARTH: 'earth', SAT: 'sat' },
    });
    const camera = new CameraController(new THREE.PerspectiveCamera(45, innerWidth / innerHeight), new THREE.OrthographicCamera());
    const flight = Object.assign(new Flight(), {
      camera, landedOnce: true, activeLock: 'earth', tmpVec3: new THREE.Vector3(), timeSystem: {},
      plain() {}, prepare() {}, catchUp() {}, hold() {},
    });
    const earth = 11 / flight.travelWidth;
    // An expensive draw alternating with a cheap one is not an isolated
    // stall on every other frame. Both take time on screen.
    const steady = [60, 30, 15, 5, 4, 3, 2].map(fps => [1 / fps]);
    for (const cadence of [...steady, [0.016, 0.384], [0.30, 0.02], [0.016, 0.12]]) {
      const rate = cadence.length === 1 ? 1 / cadence[0] + 'fps' : 'alternating ' + cadence + 's';
      camera.snapDistance(earth);
      const time = async (to: string) => {
        const done = flight.fly(to), trip = flight.trip;
        let frames = 0, seconds = 0;
        while (trip.t < trip.soon && frames < 600) {
          const dt = cadence[frames++ % cadence.length];
          flight.advance(dt);
          seconds += dt;
        }
        if (trip.t < trip.soon) throw Error('Flight never reached ' + to);
        await done;
        const expected = trip.dur * trip.soon;
        is(seconds >= expected - 1e-8 && seconds <= expected + 2 * Math.max(...cadence), `${to} at ${rate} took ${seconds}s, expected ${expected}s`);
        return seconds;
      };
      const down = await time('coast') + await time('pad');
      is(flight.trip?.t < 1, 'pad takes over during the dive');
      flight.put('pad');
      const up = await time('earth');
      is(Math.abs(camera.distance - earth) < 1e-5 && worldStore.k === 1, 'return to Earth at ' + rate);
      console.log(`     ${innerWidth}px ${rate}: coast + dive ${down.toFixed(3)}s, back ${up.toFixed(3)}s`);
    }
    const down = flight.fly('pad');
    for (let n = 0; n < 60; n++) flight.advance(1 / 60);
    const trip = flight.trip, prev = trip.t;
    flight.advance(0.5); // a single long stall on an otherwise smooth flight
    is(Math.abs((trip.t - prev) * trip.dur - 0.05) < 1e-8, 'one stall still advances at most 50ms');
    const height = camera.distance;
    const back = flight.fly('earth');
    await down;
    is(camera.distance === height, 'reverse from the current height');
    for (let n = 0; flight.trip && n < 600; n++) flight.advance(1 / 60);
    if (flight.trip) throw Error('Reversal never reached Earth');
    await back;
    is(Math.abs(camera.distance - earth) < 1e-5, 'interrupted descent returns to Earth');

    // Continue on the pad reopens a paused flight. It has no new launch or
    // mission event to turn the globe back towards LOOKOUT-1.
    const lookout = new THREE.Vector3(7, 1, 0.5);
    flight.cfg = { earthRotationOffset: 0 };
    flight.commandFocus = gameStore.focus;
    for (const fps of [60, 4]) for (const still of [false, true]) {
      worldStore.still = still;
      worldStore.k = 0;
      flight.put('orbit');
      flight.focus(true, new THREE.Vector3(), 0);
      is(!flight.trip, 'wait for a real satellite position');
      flight.focus(true, lookout, 0);
      let frames = 0;
      while (flight.trip && frames < 600) { flight.advance(1 / fps); frames++; }
      is(Math.abs(camera.distance - 9 / flight.travelWidth) < 1e-5 && worldStore.k === 1 &&
        (still ? frames === 1 : frames >= 4.6 * fps && frames <= 4.6 * fps + 2),
        `Continue frames the paused flight at ${innerWidth}px ${fps}fps still=${still} (${frames} frames)`);
      camera.snapDistance(10);
      flight.focus(true, lookout, 0);
      is(!flight.trip && camera.targetDistance === 10, 'Continue hands back the camera after one pullback');
    }
    flight.put('orbit');
    flight.activeLock = 'sat';
    flight.focus(true, lookout, 0);
    flight.activeLock = 'earth';
    flight.focus(true, lookout, 0);
    is(!flight.trip, 'a player-selected satellite takes precedence over the pending pullback');
    gameStore.isFlagship = true;
    flight.put('orbit');
    flight.focus(true, lookout, 0);
    is(!flight.trip, 'Continue leaves Roman in control of its own camera');

    // The dock is live on approach, even before the first camera frame.
    // Taking control must release the route waiting on that camera.
    const iss = { noradId: 25544 };
    Object.assign(flight, {
      camera3d: { fov: 45 }, satByNorad: new Map([[iss.noradId, iss]]), selectedSats: new Set([iss]),
      hold(lock: string) { this.activeLock = lock; },
    });
    flight.wire();
    for (const still of [false, true]) for (const tool of ['Census', 'Follow']) {
      const w = new Fake({ stop: 'earth' }, () => 0, false);
      Object.assign(worldStore, { still, k: 0 });
      flight.lockedSat = null;
      flight.put('pad');
      w.space!.ready = Promise.resolve();
      const next = w.space!.fly;
      w.space!.fly = to => flight.fly(to);
      w.go({ stop: 'earth' });
      await new Promise<void>(done => setImmediate(done));
      if (!flight.trip) throw Error('Missing approach');
      if (!still) flight.advance(1 / 60);
      if (tool === 'Census') flight.enterCensus();
      else uiStore.onLockCameraToSat!(iss.noradId);
      await new Promise<void>(done => setImmediate(done));
      const label = `${tool} at ${innerWidth}px still=${still}`;
      is(w.resting && !flight.trip && !flight.overPad, label + ' releases the flight');
      is(tool === 'Census' ? camera.targetDistance > 11 :
        flight.lockedSat === iss && Math.abs(camera.targetDistance - earth) < 1e-5 &&
        (!still || Math.abs(camera.distance - earth) < 1e-5), label + ' keeps the chosen view');
      w.space!.fly = next;
      w.go({ stop: 'roman' });
      await new Promise<void>(done => setImmediate(done));
      is(w.steps.includes('fly roman'), label + ' can leave Earth again');
    }
  }
  part('Earth and pad handoffs at low frame rates, after a stall, on reversal and on Continue', before);
}
{
  const was = bad, w = new Fake({ stop: 'earth' }, () => 0.1, false);
  const first = w.ride();
  await Promise.all([first, w.ride()]);
  is(w.steps.filter(s => s === 'out earth').length === 1 && !w.steps.includes('pad load'), 'one direct start from Earth, even after a double tap');
  is(w.steps.includes('past planets') && w.addr.now === '/sky/abell' && !w.said.length, 'from orbit through deep space');
  part('fly directly from the Earth tracker', was);
}
{
  const was = bad, w = new Fake({ stop: 'deep', near: 'carina' }, () => 0.1, false);
  w.near = 'carina';
  w.wantLine!();
  await w.line!.go('carina');
  await w.ride();
  const target = LINE.slice(LINE.findIndex(p => p.id === 'carina'));
  is(w.history.length === 1 && w.history[0] === '/sky', 'one way back to the gallery after the tour');
  is(w.steps.filter(s => s.startsWith('tour ')).join() === target.map(p => 'tour ' + p.id).join(), 'start with the photograph in front');
  is(!w.steps.includes('out earth') && !w.said.length && w.addr.now === '/sky/abell', 'no detour from the gallery');
  part('start autopilot from a selected photograph', was);
}
{
  const was = bad;
  for (const redirect of [false, true]) {
    const w = new Fake({ stop: 'earth' }, () => 0.1, false);
    const moving = new Promise<void>(ready => {
      const fly = w.space!.fly;
      w.space!.fly = to => to !== 'earth' ? fly(to) : new Promise(done => { w.space!.halt = done; ready(); });
    });
    const done = new Promise<string>(finish => {
      w.onArrive = at => { if (at.stop === 'roman') finish('roman'); };
      w.wantOut!();
      w.out!.sail = async () => { finish('out'); return false; };
    });
    w.begin();
    await moving;
    void w.ride();
    if (redirect) w.go({ stop: 'roman' });
    const next = await Promise.race([done, new Promise<string>(resolve => setTimeout(() => resolve('timeout'), 1000))]);
    is(next === (redirect ? 'roman' : 'out'), 'launch while Earth is settling unless redirected');
    is(w.steps.includes('out earth') === !redirect && !w.said.length, 'the latest choice wins');
  }
  part('launch during the approach to Earth', was);
}
// Back during launch must reopen the pad before the old renderer is ready.
// A late tracker or planet download must never take the camera back.
{
  const was = bad;
  for (const kind of ['orbit', 'tour']) {
    const w = new Fake({ stop: 'pad' }, () => 0, false);
    let ready!: () => void, returned = false;
    const pending = new Promise<void>(done => ready = done);
    if (kind === 'orbit') { w.addr.now = '/earth'; w.space!.ready = pending; }
    else { w.wantOut!(); w.out!.ready = pending; }
    let reopened = false;
    w.onArrive = at => reopened = at.stop === 'pad';
    const transition = (kind === 'orbit' ? w.orbit() : w.ride()).then(() => returned = true);
    w.addr.now = '/';
    w.go({ stop: 'pad' }, false);
    await new Promise<void>(done => setImmediate(done));
    is(returned && reopened && w.resting, `Back interrupts ${kind} without waiting for the renderer`);
    ready();
    await transition;
    await new Promise<void>(done => setImmediate(done));
    is(w.scene === 'pad' && w.stop === 'pad' && w.at.stop === 'pad' && w.shown.pad && w.addr.now === '/', `late ${kind} cannot hide the reopened pad`);
    is(!w.steps.includes('put orbit') && !w.steps.includes('out earth') && !w.riding && !w.said.length, `no stale ${kind} camera handoff`);
  }
  part('Back while the launch is waiting for Earth or the planets', was);
}
{
  const was = bad, w = new Fake({ stop: 'pad' }, () => 0, false);
  w.addr.now = '/command';
  await w.orbit();
  is(w.scene === 'space' && w.where === 'orbit' && w.at.stop === 'earth' && !w.shown.pad && w.addr.now === '/command', 'finish an uninterrupted mission without rewriting its address');
  part('uninterrupted launch to orbit', was);
}
{
  const was = bad;
  for (const picture of [false, true]) {
    const w = new Fake(picture ? { stop: 'deep', at: 'tree' } : { stop: 'earth' }, () => 0, false);
    w.wantLine!();
    let ready!: () => void, returned = false;
    w.line!.ready = new Promise<void>(done => ready = done);
    const waiting = new Promise<void>(done => w.wantLine = done);
    const arrived = new Promise<Spot>(done => w.onArrive = done);
    const tour = w.ride().then(() => returned = true);
    await waiting;
    const next: Spot = picture ? { stop: 'deep', at: 'lmc' } : { stop: 'earth' };
    w.go(next);
    await new Promise<void>(done => setImmediate(done));
    is(returned, `leaving for ${addressOf(next)} does not wait for the gallery`);
    ready();
    await tour;
    is(addressOf(await arrived) === addressOf(next) && !w.L.on && !w.riding && !w.said.length, 'the abandoned gallery does not take over');
  }
  part('cancel the gallery transfer after the planets or a picture', was);
}
// A cancellation can arrive before the original flight has even started.
{
  const was = bad;
  for (const gallery of [false, true]) {
    const w = new Fake(gallery ? { stop: 'deep' } : { stop: 'earth' }, () => 0, false);
    let ready!: () => void;
    const pending = new Promise<void>(done => ready = done), visits: string[] = [];
    if (gallery) {
      w.near = 'tree';
      w.wantLine!();
      const line = w.line!, go = line.go;
      line.ready = pending;
      line.go = id => { visits.push(id); return go(id); };
    } else w.space!.ready = pending;
    const arrived = new Promise<Spot>(done => w.onArrive = done);
    w.begin();
    w.go(gallery ? { stop: 'deep', near: 'orion' } : { stop: 'roman' });
    ready();
    const final = await arrived;
    is(gallery ? visits.join() === 'orion' && final.near === 'orion' : !w.steps.includes('fly earth') && final.stop === 'roman', 'only start the latest move once ' + (gallery ? 'the gallery' : 'Earth') + ' loads');
  }
  const w = new Fake({ stop: 'earth' }, () => 0, false);
  let ready!: (live: boolean) => void;
  const requested = new Promise<void>(done => {
    w.pad!.ready = () => new Promise<boolean>(finish => { ready = finish; done(); });
  });
  const arrived = new Promise<Spot>(done => w.onArrive = done);
  w.go({ stop: 'pad' });
  await requested;
  w.go({ stop: 'roman' });
  ready(false);
  is((await arrived).stop === 'roman' && !w.steps.includes('fly coast') && !w.steps.includes('pad load'), 'no flight to the coast after the pad was cancelled');
  part('changes of destination before the camera moves', was);
}
// The last picture normally keeps flying. Fake.sail ends it so we can inspect the whole route.
{
  const was = bad, w = new Fake({ stop: 'pad' }, () => 0.1, false);
  await w.ride();
  is(w.steps.includes('out earth') && w.steps.includes('past planets'), 'from the pad past the planets');
  is(w.steps.filter(s => s.startsWith('tour ')).join() === LINE.map(p => 'tour ' + p.id).join(), 'every picture in order');
  is(w.scene === 'place' && w.at.at === LINE[LINE.length - 1].id && w.addr.now === addressOf(w.at), 'arrived in the last picture');
  is(w.shown.place && !w.shown.pad && !w.L.on && !w.said.length, w.said.join(', ') || 'only the last picture is shown');
  part('one flight from the pad through the whole sky', was);
}
{
  const was = bad, w = new Fake({ stop: 'pad' }, () => 0.1, false);
  w.wantOut!();
  // Change destination in mid-flight. Halt must release the pending flight promise.
  const flying = new Promise<void>(ready => {
    w.out!.sail = () => new Promise(done => { w.out!.halt = () => done(false); ready(); });
  });
  const arrived = new Promise<Spot>(done => w.onArrive = done);
  const tour = w.ride();
  await flying;
  w.go({ stop: 'earth' });
  await tour;
  is((await arrived).stop === 'earth' && w.scene === 'space' && !w.riding && w.addr.now === '/earth', 'Earth takes priority over the next flyby');
  is(!w.steps.includes('past planets') && !w.said.length, 'no unrequested transition to the sky');
  part('choosing Earth interrupts the tour', was);
}
{
  const was = bad, w = new Fake({ stop: 'deep', at: 'orion' }, () => 0.1, false);
  w.near = 'orion';
  w.place!.sail = () => new Promise(done => { w.place!.halt = () => done(false); });
  const tour = w.ride();
  w.rest();
  await tour;
  is(!w.riding && w.scene === 'place' && w.V.id === 'orion' && w.addr.now === '/sky/orion' && !w.L.on, 'keep the same picture under manual control');
  part('taking control in a picture', was);
}
{
  const was = bad;
  const view = '/sky/orion?at=0.45,-0.39,-0.2&r=0.1&az=0.6&el=0.1';
  const w = new Fake({ stop: 'deep', at: 'orion' }, () => 0, false);
  w.near = 'orion';
  w.addr.now = view;
  const loads: string[] = [];
  const open = w.place!.open, sail = w.place!.sail;
  w.place!.open = (id, found) => { loads.push(w.addr.now); return open(id, found); };
  w.place!.sail = () => new Promise(done => { w.place!.halt = () => done(false); });
  const flight = w.ride();
  w.rest();
  await flight;
  is(!w.history.length && w.addr.now === view, 'taking the controls stays on the same visit');
  w.place!.sail = sail;
  await w.ride();
  is(loads.length === LINE.length - 2 && loads.every(url => url === '/sky'), 'no previous camera or race parameters when loading the next picture');
  is(w.history.length === 1 && w.history[0] === view && w.addr.now === '/sky/abell', 'one Back step to the view where autopilot started');
  let remembered = '';
  w.place!.remember = () => remembered = w.addr.now;
  const arrived = new Promise<Spot>(done => w.onArrive = done);
  w.go({ stop: 'deep', near: 'abell' });
  await arrived;
  is(remembered === '/sky/abell', 'record the last camera movement before changing the address');
  part('take over, resume, leave and return to the same photograph', was);
}
{
  const was = bad, w = new Fake({ stop: 'pad' }, () => 0, false);
  const arrived = new Promise<Spot>(done => w.onArrive = done);
  w.go({ stop: 'earth' });
  w.go({ stop: 'deep', near: 'orion' });
  await arrived;
  is(w.steps.filter(step => step === 'pad up').length === 1 && w.near === 'orion', 'choosing the gallery on the way up must not repeat the climb');
  part('one pad departure when the destination changes', was);
}
{
  const was = bad;
  async function beforeLoad(arrived: Promise<Spot>, finish: () => void) {
    let timer!: ReturnType<typeof setTimeout>;
    const limit = new Promise<null>(done => { timer = setTimeout(() => done(null), 500); });
    const first = await Promise.race([arrived, limit]);
    clearTimeout(timer);
    finish();
    await arrived;
    return first;
  }
  for (const direct of [true, false]) {
    const moon = { stop: 'moon', at: 'land' } as const;
    const w = new Fake(direct ? moon : { stop: 'earth' }, () => 0, false);
    let ready!: (ok: boolean) => void;
    const loading = new Promise<void>(done => {
      w.base!.ready = () => new Promise<boolean>(finish => { ready = finish; done(); });
    });
    const arrived = new Promise<Spot>(done => w.onArrive = done);
    if (direct) w.begin(); else w.go(moon);
    await loading;
    w.go({ stop: 'earth' });
    const first = await beforeLoad(arrived, () => ready(true));
    is(first?.stop === 'earth' && !w.steps.includes('base down') && !w.steps.includes('base open land'), 'leave a pending Moon base without a late landing');
    is(!w.baseless && !w.said.length && w.where === 'earth', 'cancelling a landing keeps the next trip available');
  }
  for (const scene of ['out', 'line', 'pad'] as const) {
    const w = new Fake({ stop: scene === 'line' ? 'deep' : 'pad' }, () => 0, false);
    w.wantLine!();
    w.scene = scene;
    if (scene === 'out') { w.shown.pad = false; w.wantOut!(); }
    if (scene === 'line') w.L.on = true;
    let ready!: () => void;
    w.space!.ready = new Promise<void>(done => ready = done);
    // The camera finishes before the tracker is ready.
    const camera = new Promise<void>(done => {
      if (scene === 'out') {
        const home = w.out!.home;
        w.out!.home = async () => { await home(); done(); };
      } else if (scene === 'line') {
        const back = w.line!.back;
        w.line!.back = async () => { await back(); done(); };
      } else {
        const up = w.pad!.up;
        w.pad!.up = async () => { await up(); done(); };
      }
    });
    const arrived = new Promise<Spot>(done => w.onArrive = done);
    w.go({ stop: 'earth' });
    await camera;
    await Promise.resolve();
    const next: Spot = scene === 'pad' ? { stop: 'pad' } : { stop: 'deep', near: 'orion' };
    w.go(next);
    const first = await beforeLoad(arrived, ready);
    is(first?.stop === next.stop && !w.said.length && !w.riding, `${scene} can abandon a pending Earth load`);
    is(!w.steps.includes('put far') && !w.steps.includes('rush') && (scene !== 'out' || w.steps.includes('line enter home')), `${scene} continues from the last view without replaying the planets`);
  }
  for (const scene of ['out', 'space'] as const) {
    const w = new Fake({ stop: 'earth' }, () => 0, false);
    w.scene = scene;
    if (scene === 'out') w.wantOut!();
    w.wantLine!();
    let ready!: () => void;
    w.line!.ready = new Promise<void>(done => ready = done);
    // The tracker starts loading pictures once before flying and again on arrival.
    let requests = scene === 'space' ? 2 : 1;
    const loading = new Promise<void>(done => w.wantLine = () => { if (!--requests) done(); });
    const arrived = new Promise<Spot>(done => w.onArrive = done);
    w.go({ stop: 'deep' });
    await loading;
    w.go({ stop: 'earth' });
    const first = await beforeLoad(arrived, ready);
    is(first?.stop === 'earth' && !w.steps.includes('past planets') && !w.said.length, `${scene} can cancel a pending gallery load`);
  }
  part('turn back during a slow transfer without waiting for the abandoned scene', was);
}
{
  const was = bad;
  const moon = { stop: 'moon', at: 'land' } as const;
  const w = new Fake(moon, () => 0, true);
  const fallback = new Promise<Spot>(done => w.onArrive = done);
  w.begin();
  await fallback;
  is(w.baseless && w.scene === 'space' && !w.shown.base && !w.B.st.there && w.addr.now === '/moon?land', 'failed direct landing keeps the Moon in view and the link intact');
  is(w.where === 'moon', 'show the whole Moon when the base and its close-up are unavailable');
  is(w.steps.filter(step => step === 'base load').length === 1, 'no automatic retry of an unavailable base');
  w.B.st.fail = false;
  const landed = new Promise<Spot>(done => w.onArrive = done);
  w.go(w.at, false);
  await landed;
  is(!w.baseless && w.scene === 'base' && w.B.st.open === 'land' && !w.history.length && !w.said.length, 'retry the same landing without reloading or adding a history step');
  part('Moon fallback and explicit retry', was);
}
{
  const was = bad, w = new Fake({ stop: 'pad' }, () => 0.1, false);
  w.unavailable = new Set(['betacar', 'tree', 'pillars']);
  await w.ride();
  is(w.steps.filter(s => s.startsWith('place ')).length === LINE.length, 'try each picture once');
  is(w.steps.filter(s => s.startsWith('tour ')).join() === LINE.filter(p => !w.unavailable.has(p.id)).map(p => 'tour ' + p.id).join(), 'continue to the next available picture');
  is(w.scene === 'place' && w.addr.now === '/sky/abell' && !w.slow && !w.said.length, 'no missed destination after unavailable pictures');
  part('pass an unavailable picture and two in a row', was);
}
{
  const was = bad, w = new Fake({ stop: 'pad' }, () => 0.1, false);
  w.unavailable = new Set(LINE.map(p => p.id));
  await w.ride();
  is(w.steps.filter(s => s.startsWith('place ')).length === LINE.length && !w.steps.some(s => s.startsWith('tour ')), 'no repeated loads when all pictures fail');
  is(w.scene === 'line' && w.L.on && w.L.in === 0 && !w.riding && !w.slow && !w.shown.place && !w.V.id && w.addr.now === '/sky', 'the gallery remains usable after the last picture');
  const arrived = new Promise<Spot>(done => w.onArrive = done);
  w.go({ stop: 'deep', at: 'orion' });
  is((await arrived).at === 'orion' && w.shown.place && w.V.id === 'orion' && w.addr.now === '/sky/orion' && !w.said.length, 'a requested picture stays open for retry');
  part('gallery fallback and explicit retry', was);
}
async function travel(seed: number) {
  let s = seed * 7919 + 1; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647, pick = <T,>(a: readonly T[]) => a[Math.floor(rnd() * a.length)];
  const any = (): Spot => { const stop = pick(STOPS).id, people = stop === 'deep' && rnd() < 0.3; return stop === 'deep' ? { stop, people, ...(rnd() < 0.5 ? { at: pick(line(people)).id } : { near: pick(LINE).id }) } : { stop, at: stop === 'pad' ? pick([undefined, undefined, 'catch']) : stop === 'moon' ? pick([undefined, 'land']) : stop === 'roman' ? pick([undefined, 'story']) : undefined }; };
  const w = new Fake(any(), rnd, seed % 5 === 0), sleep = (ms: number) => new Promise((done) => setTimeout(done, ms)); let last = w.start; w.begin();
  for (let n = 0; n < 9; n++) { if (rnd() < 0.7) await sleep(rnd() * 60); last = any(); w.go(last); }
  for (let n = 0; n < 400 && !w.resting; n++) await sleep(5);
  // (What fades out takes its time to be gone: a busy computer, longer.)
  await sleep(200); for (let n = 0; n < 200 && (w.P.st.there !== (w.scene === 'pad') || w.B.st.there !== (w.scene === 'base')); n++) await sleep(5);
  const want: SceneId = last.stop === 'pad' ? 'pad' : last.stop === 'moon' ? (w.baseless ? 'space' : 'base') : last.stop === 'deep' ? (w.at.at ? 'place' : 'line') : 'space', told = [...w.said];
  const need = (ok: unknown, what: string) => { if (!ok) told.push(what); };
  need(w.resting, 'comes to rest'); need(w.stop === last.stop && w.at.stop === last.stop, `ends at ${last.stop} (${w.stop}, ${w.at.stop})`); need(w.scene === want, `on ${want} (${w.scene})`); if (last.stop === 'deep' && last.at) need(w.at.at === last.at && w.V.id === last.at && w.V.people === !!last.people, `inside ${last.at} (${w.V.id})`);
  need(w.shown.pad === (w.scene === 'pad') && w.shown.base === (w.scene === 'base') && w.shown.place === (w.scene === 'place'), `only what is on screen is shown (${JSON.stringify(w.shown)})`);
  need(w.P.st.there === (w.scene === 'pad') && w.B.st.there === (w.scene === 'base'), `nothing is left on (${w.P.st.there} ${w.B.st.there})`); need(w.L.on === (w.scene === 'line'), 'the line is on only where it is'); need(w.scene === 'place' || !w.V.id, 'no picture left open');
  if (last.stop === 'pad') need(w.P.st.open === last.at, `${last.at ?? 'nothing'} open on the pad`); if (last.stop === 'moon' && !w.baseless) need(w.B.st.open === last.at, `${last.at ?? 'nothing'} open on the Moon`);
  need(w.addr.story === (last.at === 'story'), 'the story, where it was asked for'); need(w.addr.now === addressOf(w.at), `the address says so (${w.addr.now}, ${addressOf(w.at)})`); if (last.stop === 'earth' || last.stop === 'roman') if (last.at !== 'story') need(w.where === last.stop, `the view is at ${last.stop} (${w.where})`);
  return told.length ? { seed, last, told: [...new Set(told)], steps: w.steps } : null;
}
{
  const was = bad, warn = console.warn; let warned = 0; console.warn = () => { warned++; };
  const N = +(process.argv[2] ?? 400), all = (await Promise.all(Array.from({ length: N }, (_, i) => travel(i + 1)))).filter((r) => r !== null); console.warn = warn;
  for (const r of all.slice(0, 6)) console.log(`  traveller ${r.seed}, to ${JSON.stringify(r.last)}: ${r.told.join('; ')}\n    ${r.steps.slice(-14).join(', ')}`);
  is(!all.length, `${all.length} of ${N} travellers ended up in trouble`); is(!warned, `${warned} legs failed`);
  part(`${N} travellers, nine changes of mind each`, was);
}
console.log(bad ? `${bad} wrong` : 'all good'); process.exit(bad ? 1 : 0);
