/** Is every one of Roman's pictures whole? Files, sizes, the same things in the same order in the app and in the scripts; and is there a lap in it that can be flown, timed and sent?   npx tsx scripts/voyage/check.ts */
import fs from 'node:fs';
import * as THREE from 'three';
import { HeldControls, IdleTimer, Keys, drag, gamepadReader, lever, thumb } from '../../src/voyage/hands';
import { PLACES, type PlaceDef } from '../../src/voyage/places';
import { Lap, MISSED, WIDE, Way, clock, mark, medalFor, silver, timeOf, unpack, type News } from '../../src/voyage/lap';

const dir = 'public/voyage', made = JSON.parse(fs.readFileSync('scripts/voyage/places.json', 'utf8')) as Record<string, { finds?: { id: string; x: number; y: number; w: number; near?: number; z?: number }[] }>;
let bad = 0; const is = (ok: boolean, what: string) => { if (!ok) { bad++; console.log('  NOT', what); } };
{
  const fine = thumb(2, -2, 390, 844), full = thumb(120, -100, 390, 844);
  is(fine.x === 0 && fine.y === 0, 'a small touch wobble is ignored');
  is(full.x > 0 && full.y > 0 && Math.hypot(full.x, full.y) <= 1, 'a diagonal swipe is bounded and up climbs');
  is(lever(0.2, 0).x < 0.2 && lever(1, 0).x === 1, 'fine stick control without losing full deflection');
  const points = new Map([[1, { x: 30, y: 80 }]]);
  let stick = drag(points, null);
  points.set(1, { x: 45, y: 50 });
  points.set(2, { x: 300, y: 60 });
  stick = drag(points, stick);
  is(stick?.dx === 15 && stick.dy === -30, 'adding a boost finger preserves steering');
  points.delete(1);
  stick = drag(points, stick);
  is(stick?.id === 2 && stick.dx === 0 && stick.dy === 0, 'lifting the first finger hands off without a turn');
  points.set(2, { x: 291, y: 70 });
  stick = drag(points, stick);
  is(stick?.dx === -9 && stick.dy === 10, 'remaining finger can steer immediately');
  points.clear();
  is(drag(points, stick) === null, 'lifting both fingers releases the stick');
  const keys = new Keys(), tap = keys.press(1, 1, 1 / 60);
  is(tap.x > 0 && tap.x < 0.1 && tap.y > 0 && tap.y < tap.x, 'a tap gives a small turn and a gentler climb');
  for (let i = 0; i < 60; i++) keys.press(1, 1, 1 / 60);
  is(keys.x === 1 && keys.y === 1, 'held keys reach full deflection');
  for (let i = 0; i < 10; i++) keys.press(0, 0, 1 / 60);
  is(keys.x === 0 && keys.y === 0, 'the controls centre after release');
}
{
  const before = bad, input = new HeldControls();
  input.fingers.set(3, { x: 44, y: 60 });
  is(!input.boosting, 'a single steering thumb never boosts, including on a hybrid laptop');
  input.fingers.set(4, { x: 164, y: 220 });
  is(input.boosting, 'a second contact adds thrust');
  input.boost(5);
  input.boost(6);
  input.lift(3);
  input.lift(6);
  input.lift(6); // lostpointercapture after pointerup
  is(input.boosting && input.fingers.has(4), 'independent boost contacts survive an unrelated release');
  input.press({ code: 'Space', repeat: false });
  input.lift(5);
  is(input.boosting, 'releasing the disc leaves held Space alone');
  input.keys.delete('Space');
  is(!input.boosting, 'releasing the last source ends thrust');
  input.press({ code: 'ArrowUp', repeat: false });
  input.boost(7);
  input.clear();
  input.press({ code: 'ArrowUp', repeat: true });
  input.press({ code: 'Space', repeat: true });
  is(!input.boosting && !input.keys.size && !input.fingers.size, 'blur or switching pilots releases every source, including repeats');
  input.press({ code: 'Space', repeat: false });
  is(input.boosting, 'a fresh key press works after taking control again');

  const idle = new IdleTimer();
  idle.tick(100);
  is(idle.tick(3100) === 3000, 'count visible time after steering');
  idle.pause();
  idle.pause();
  is(idle.tick(903100) === 3000, 'a hidden quarter hour cannot finish a nine-second countdown');
  is(idle.tick(909100) === 9000, 'resume with the remaining time');
  idle.reset();
  is(idle.tick(909200) === 0, 'new input starts a fresh countdown');

  let attempts = 0;
  const blocked = gamepadReader({ getGamepads() { attempts++; throw new Error('denied'); } });
  is(!blocked() && !blocked() && attempts === 1, 'denied gamepad access cannot break flight or throw every frame');
  const controller = { connected: true, axes: [0, 0] } as Gamepad;
  let connected = false;
  const read = gamepadReader({ getGamepads: () => [null, connected ? controller : null] });
  is(!read(), 'a controller is optional');
  connected = true;
  is(read() === controller, 'detect a controller connected during flight');
  console.log(bad === before ? 'ok   interrupted controls, autopilot countdown and gamepads' : 'BAD  flight controls');
}

const size = (f: string) => (fs.existsSync(`${dir}/${f}`) ? fs.statSync(`${dir}/${f}`).size : 0);
is(size('strip.webp') > 0 && size('og.jpg') > 0, 'the strip and the shared card');
for (const p of PLACES) {
  const before = bad, meta = JSON.parse(fs.readFileSync(`${dir}/${p.id}/place.json`, 'utf8')), list = made[p.id]?.finds;
  for (const f of ['picture.webp', 'card.webp', 'og.jpg', ...(meta.glare ? ['gas.webp'] : ['ground.webp', 'relief.webp', 'lift.webp'])]) is(size(`${p.id}/${f}`) > 0, `${p.id}/${f}`);
  const G = meta.ground as { grid: [number, number]; lo: number; hi: number; lift: number; close: string[] } | undefined; is(!!G !== !!meta.glare, `${p.id}: a ground, or a star's glare`); let squares = 0;
  if (G) {
    for (let r = 0; r < G.grid[1]; r++) for (let c = 0; c < G.grid[0]; c++) for (const at of ['md', 'hd']) { const n = size(`${p.id}/${at}/${c}_${r}.webp`); is(n > 0, `${p.id}/${at}/${c}_${r}.webp`); squares += at === 'hd' ? n : 0; }
    is(fs.readdirSync(`${dir}/${p.id}/hd`).length === G.grid[0] * G.grid[1] && fs.readdirSync(`${dir}/${p.id}/md`).length === G.grid[0] * G.grid[1], `${p.id}: no squares left over from another grid`);
    is(size(`${p.id}/lift.bin`) === G.lift * 40, `${p.id}: ${G.lift} stars and galaxies in lift.bin`); is(G.hi > G.lo && meta.finds.every((z: number) => z > G.lo - 0.05 && z < G.hi + 0.05), `${p.id}: every find on the ground`);
  }
  if (meta.glare) is(size(`${p.id}/glare.bin`) === meta.glare[0] ** 2 * meta.glare[1], `${p.id}: the coronagraph's movie`);
  is(p.finds.length === meta.finds.length || !!meta.glare, `${p.id}: a depth for every find`);
  p.finds.forEach((f, i) => {
    is(f.x > 0 && f.x < 1 && f.y > 0 && f.y < 1 && f.w > 0, `${f.id} inside the picture`); is(f.text.length < 210, `${f.id}: short enough to read (${f.text.length})`);
    is(!!f.near === !!G?.close.includes(f.id) && (!f.near || size(`${p.id}/${f.id}-true.webp`) > 0), `${f.id}: its full-size picture`);
    const m = list?.[i]; if (list) is(m?.id === f.id && Math.abs(m.x - f.x) < 0.02 && Math.abs(m.y - f.y) < 0.02 && m.w === f.w, `${p.id}: ${f.id} the same in places.json (${JSON.stringify(m)})`);
  });
  is(p.wide.length > 4 && p.ly > 0, `${p.id}: how wide`);
  const total = (fs.readdirSync(`${dir}/${p.id}`, { recursive: true }) as string[]).reduce((n, f) => n + (fs.statSync(`${dir}/${p.id}/${f}`).isFile() ? size(`${p.id}/${f}`) : 0), 0), first = ['place.json', 'gas.webp', 'ground.webp', 'relief.webp', 'lift.webp', 'lift.bin', 'glare.bin', 'picture.webp'].reduce((n, f) => n + size(`${p.id}/${f}`), 0);
  is(first < 2.6e6, `${p.id}: light enough to open on a phone (${(first / 1e6).toFixed(1)} MB)`);
  console.log(bad === before ? 'ok  ' : 'BAD ', p.id.padEnd(8), `${p.finds.length} finds${G ? `, ${G.grid[0] * G.grid[1]} squares of ${Math.round(squares / 1024 / (G.grid[0] * G.grid[1]))} KB, ${G.lift} stars and galaxies cut out` : ''}, ${(first / 1e6).toFixed(2)} MB to open, ${(total / 1e6).toFixed(1)} MB in all`);
}

/** Fly along a flight that was packed into letters, by the rules of a lap. off: how far to one side; skip: rings to go round instead. */
function flown(way: Way, at: (t: number) => THREE.Vector3, time: number, off = 0, skip: number[] = [], back = 0.4) {
  const L = new Lap(way), news: News[] = [], dt = 1 / 60; let was: THREE.Vector3 | null = null;
  const round = skip.map((i) => { const g = way.gates[i], a = way.along(g.k - 24), b = way.along(g.k + 24); return { g, side: a.x * b.y - a.y * b.x > 0 ? -1 : 1 }; });      // on the outside of the bend
  for (let t = -back; t < time + back && !L.done; t += dt) { const p = at(t), [k] = way.beside(p), near = round.map((r) => ({ ...r, d: r.g.p.distanceTo(p) })).filter((r) => r.d < 0.3)[0], f = near?.g.f ?? way.along(k); p.addScaledVector(new THREE.Vector3(-f.y, f.x, 0).normalize(), near ? 0.15 * (1 + Math.cos((Math.PI * near.d) / 0.3)) * near.side : off); if (was) { const n = L.step(dt, was, p); if (n) news.push(n); } was = p.clone(); }
  return { L, news };
}
function lap(p: PlaceDef) {
  const l = p.lap; is(!!l, `${p.id}: a lap`); if (!l) return ''; const A = JSON.parse(fs.readFileSync(`${dir}/${p.id}/place.json`, 'utf8')).aspect, spot = ([x, y, z]: number[]) => { const s = (2.4 + z) / 2.4; return new THREE.Vector3((x * 2 - 1) * A * s, (1 - y * 2) * s, -z); }, way = new Way(l.way.map(spot)), n = way.gates.length;
  is(n >= 6 && n <= 20, `${p.id}: a fair number of rings (${n})`); is(way.at.every((q, i) => q.distanceTo(way.at[(i + 1) % way.at.length]) < 0.05), `${p.id}: a way without a break`);
  const r = unpack(l.pace, 'Guide', way, l.v); is(!!r && r.at.length > 0, `${p.id}: a flight to follow`); if (!r) return '';
  is(r.time < l.gold && r.time > l.gold * 0.55 && silver(l.gold) > l.gold, `${p.id}: gold can be won (${l.gold} s; the steady hand took ${r.time})`);
  const one = flown(way, (t) => r.place(t), r.time), end = one.news[one.news.length - 1]; is(end?.what === 'done' && !one.L.missed && Math.abs(end.t - r.time) < 0.4, `${p.id}: that flight goes through every ring (${end?.what} ${end?.t.toFixed(2)}, ${one.L.missed} missed)`);
  // Gone wide at two rings: each one missed is two seconds. (Where the way doubles back, going wide of one can take the next with it.)
  const two = flown(way, (t) => r.place(t), r.time, 0, [(r.first + 2) % n, (r.first + 5) % n]); is(two.L.done && two.L.missed >= 1 && two.L.missed <= 3 && Math.abs(two.L.time - r.time - two.L.missed * MISSED) < 0.5, `${p.id}: a missed ring costs ${MISSED} s (${two.L.missed} missed, ${two.L.time.toFixed(2)})`);
  // Begun at another ring, it is as long.
  const other = flown(way, (t) => r.place(t + r.mark((r.first + 3) % n)), r.time); is(other.L.done && other.L.first === (r.first + 3) % n && Math.abs(other.L.time - r.time) < 0.5, `${p.id}: as long from any ring (${other.L.time.toFixed(2)})`);
  // Packed and read again, it is the same flight.
  const code = one.L.code(l.v), again = unpack(code, 'x', way, l.v)!; let far = 0; for (let t = 0; t < r.time; t += 0.1) far = Math.max(far, again.place(t).distanceTo(r.place(t))); is(far < WIDE / 3 && Math.abs(again.time - one.L.time) < 0.002 && Math.abs((timeOf(code) ?? 0) - again.time) < 0.002, `${p.id}: the same flight out of a link (${far.toFixed(3)} off)`); is(code.length < 420, `${p.id}: short enough for a link (${code.length})`);
  is(unpack(code, 'x', way, l.v + 1)?.at.length === 0 && unpack(code.slice(0, -3), 'x', way, l.v) === null && unpack('hello', 'x', way, l.v) === null && timeOf('hello') === null, `${p.id}: links that do not fit are turned away`);
  for (const broken of [code.slice(0, -3), code + 'abcd']) {
    is(timeOf(broken) === null && unpack(broken, 'x', way, l.v) === null,
      `${p.id}: a damaged link cannot hold the camera for a missing race`);
  }
  return `${n} rings, gold under ${mark(l.gold)}`;
}
is(clock(31.44) === '0:31.4' && clock(59.96) === '1:00.0' && clock(75) === '1:15.0' && mark(29) === '0:29' && medalFor(29, 29) === 'gold' && medalFor(34.9, 29) === 'silver' && medalFor(35.1, 29) === 'bronze', 'the clock and the medals');
for (const p of PLACES) { const before = bad, say = lap(p); console.log(bad === before ? 'ok  ' : 'BAD ', p.id.padEnd(8), say); }
console.log(bad ? `${bad} wrong` : 'all good'); process.exit(bad ? 1 : 0);
