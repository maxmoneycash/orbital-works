/** npx tsx scripts/voyage/timing-check.ts
 * Real route and navigation clocks. Stub out rendering and asset loads. */
import assert from 'node:assert/strict';
import { mock } from 'node:test';
import * as THREE from 'three';
import { Voyage } from '../../src/voyage/engine';
import type { Lead } from '../../src/world/lead';
import { Out } from '../../src/world/out';
import { Line } from '../../src/world/line';
import { LINE } from '../../src/world/stops';
import { VisibleFrames } from '../../src/world/visible-frames';

const w = 390, h = 844;
const flightPage = Object.assign(new EventTarget(), { hidden: false });
Object.assign(globalThis, { innerWidth: w, innerHeight: h, document: flightPage });
const vector = () => new THREE.Vector3();

// Back or End flight can arrive between the camera handoff and the first frame.
mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.UTC(2026, 11, 26) });
const clock = mock.method(performance, 'now', () => Date.now());
try {
  // An unavailable context keeps the real camera and route but skips map downloads.
  const renderer = { getContext: () => ({ isContextLost: () => true }) } as unknown as THREE.WebGLRenderer;
  const ship = Promise.withResolvers<void>();
  const lead = { group: new THREE.Group(), ready: ship.promise, update() {} } as unknown as Lead;
  const out = new Out(renderer, Promise.resolve(new THREE.Texture()), lead, new THREE.Quaternion(), true, false, {
    onPass() {}, onMove(k) { assert(Number.isFinite(k)); },
  });
  // A stalled asset gets four visible seconds even if the launch is interrupted.
  let ready = false;
  void out.ready.then(() => { ready = true; });
  mock.timers.tick(1500);
  flightPage.hidden = true;
  flightPage.dispatchEvent(new Event('visibilitychange'));
  mock.timers.tick(3_600_000);
  flightPage.hidden = false;
  flightPage.dispatchEvent(new Event('visibilitychange'));
  mock.timers.tick(2499);
  await Promise.resolve();
  assert(!ready, 'the handoff deadline must pause while hidden');
  mock.timers.tick(1);
  await Promise.resolve();
  assert(ready, 'resume with the remaining time, without restarting the deadline');
  ship.resolve();
  out['draw'] = () => {};
  for (const from of ['earth', 'moon']) {
    out.enter(from);
    assert.equal(out.atHome, false);
    assert.equal(out.now.at, from);
    assert(out.cam.quaternion.toArray().every(Number.isFinite));
    const flight = out.sail();
    out.halt();
    assert.equal(await flight, false);
    const home = out.home();
    for (let i = 0; i < 4; i++) {
      out.frame(0.45);
      assert(Number.isFinite(out.now.km) && out.now.km > 6300, 'return stays outside Earth');
    }
    await home;
    assert(out.atHome && out['pos'].distanceTo(out.homeward().p) < 1e-6);
    const repeated = out.home();
    assert.equal(out['way'], null, 'a new choice at the handoff must not replay the return');
    await repeated;
    out.leave();
  }
  console.log('ok   immediate return before the first planet frame and a repeated handoff');
} finally { clock.mock.restore(); mock.timers.reset(); }

for (const hz of [2, 5, 15, 30, 60]) {
  let now = 0, count = 0, draws = 0;
  const page = Object.assign(new EventTarget(), { hidden: false });
  const frames = new VisibleFrames(page, () => now);
  function frame(scene: Out | Line | Voyage) {
    // Repeated hides between callbacks must not eat a partial frame.
    now += 500 / hz;
    if (++count % 7 === 0) {
      page.hidden = true;
      page.dispatchEvent(new Event('visibilitychange'));
      now += 3_600_000;
      page.hidden = false;
      page.dispatchEvent(new Event('visibilitychange'));
    }
    now += 500 / hz;
    scene.frame(frames.take());
    assert.equal(draws, count, 'one draw per visible frame');
  }
  function duration(scene: Out | Line | Voyage, active: () => boolean, target: number) {
    const start = count;
    while (active() && (count - start) / hz < target + 1) frame(scene);
    const seconds = (count - start) / hz;
    assert(!active(), hz + ' fps stalled at ' + seconds);
    assert(seconds >= target - 1e-5 && seconds <= target + 1 / hz + 1e-5,
      hz + ' fps took ' + seconds + 's for ' + target + 's');
  }
  const surface = { w, h, draw() { draws++; }, report() {} };

  const out: Out = Object.create(Out.prototype);
  Object.assign(out, surface, {
    time: 0, leg: 0, t: 0, haste: 1, steer: { x: 0, y: 0 }, off: { x: 0, y: 0 },
    pos: vector(), dir: vector(), up: vector().setY(1), now: {}, fetch() {},
    pose(dt: number) {
      assert(dt <= 0.05 + 1e-9);
      assert(out['pos'].toArray().every(Number.isFinite));
    },
  });
  out.chart(Date.UTC(2026, 11, 26));
  const flight = out.sail();
  duration(out, () => !out['ended'], out.long);
  assert.equal(await flight, true);
  assert.equal(out['leg'], out['legs'].length - 1);

  const line: Line = Object.create(Line.prototype);
  Object.assign(line, surface, {
    on: true, s: -0.9, clock: 0, in: 0, dock: vector(),
    cards: LINE.map(({ id }, i) => ({ id, i, at: vector(), aspect: 1.5, fine: 'in' })),
    events: { onNear() {}, onMove() {} }, pose() {}, light() {}, fly() {}, sharpen() {},
  });
  const approach = line.sail(LINE[0].id);
  duration(line, () => !!line['go_'], 5.2);
  assert.equal(await approach, true);
  const dive = line.into(LINE[0].id);
  duration(line, () => !!line['inTo'], 2.1);
  await dive;
  assert.equal(line['in'], 1);
  const exit = line.outOf(LINE[0].id);
  duration(line, () => !!line['inTo'], 1.5);
  await exit;
  const next = line.sail(LINE[1].id);
  duration(line, () => !!line['go_'], 4.6);
  assert.equal(await next, true);

  // The last named picture is still Orion until the camera is within
  // 0.32 stops of the Tree. Exit must use the actual camera position.
  const crossing = line.sail('tree');
  for (let i = 0; i < 5 * hz && line['s'] < 1.5; i++) frame(line);
  assert.equal(line.nearestId, 'tree');
  line.halt();
  assert.equal(await crossing, false);
  const settle = line.go(line.nearestId);
  for (let i = 0; i < 5 * hz && line['go_']; i++) frame(line);
  assert(!line['go_'], 'settle at the nearest picture');
  await settle;
  const entering = line.into('tree');
  frame(line);
  line.halt();
  await entering;
  const depth = line['in'];
  assert(depth > 0 && depth < 1);
  const leaving = line.outOf('tree');
  frame(line);
  assert(line['in'] < depth, 'reverse a partial approach without completing it');
  for (let i = 0; i < 2 * hz && line['inTo']; i++) frame(line);
  assert(!line['inTo'], 'finish reversing the approach');
  await leaving;
  const back = line.back();
  frame(line);
  const before = line['s'];
  line.halt();
  await back;
  frame(line);
  assert.equal(line['s'], before, 'turn back to the gallery before reaching Earth');

  const sky: Voyage = Object.create(Voyage.prototype);
  let turns = 0, terrain = 0, stops = 0;
  Object.assign(sky, surface, {
    data: {}, place: {}, stage: 'fly', control: 'auto', alone: 0, until: 26,
    free: 0, t: 0, clock: 0, fade: 0, open: 1, dim: 1, chase: 0,
    finds: [], yaw: 0, pos: vector(), anchor: vector(), dir: vector, ground_: () => 0,
    toward: () => [0, 0], move: vector(), last: vector(), cam: new THREE.PerspectiveCamera(),
    u: { uOpen: {}, uFade: {} }, ship: { group: {} }, now: { az: 0, el: 0, d: 1 },
    renderer: { getPixelRatio: () => 1 }, ground: { update() { terrain++; }, stopRequests() { stops++; } },
    pace() {}, survey() {}, marshal() {}, halo() {}, look() {}, onStage() {}, onArrive() {},
    pilot(dt: number) {
      turns++;
      if (!sky.auto) return;
      assert(dt <= 0.05 + 1e-9, 'bounded autopilot correction');
      sky['solo'](dt);
    },
  });
  const start = count;
  duration(sky, () => !sky['diving'], 26);
  assert.equal(terrain, count - start, 'one terrain pass per frame');
  assert(turns >= count - start && turns <= 10 * (count - start));
  const t = sky['clock'];
  sky.take();
  sky.frame(100);
  assert(Math.abs(sky['clock'] - t - 0.1) < 1e-8, 'manual racing retains its cap');
  count++;
  sky.stage = 'explore';
  assert.equal(stops, 0, 'keep terrain active during flight');
  const fold = sky.fold();
  assert.equal(stops, 1, 'stop streaming before the first frame of the fold');
  duration(sky, () => sky.stage !== 'picture', 1.25);
  await fold;
  frames.dispose();
  console.log('ok  ', hz, 'fps, planet route, gallery, autopilot and fold with hour-long hides');
}
