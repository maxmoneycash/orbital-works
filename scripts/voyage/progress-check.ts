/** Real stores in isolated tabs, real invitation and rival selection without a renderer. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Script } from 'node:vm';
import { transformSync } from 'esbuild';
import { Vector3 } from 'three';
import { fixture } from '../world/command-fixture.mjs';
import { PLACES } from '../../src/voyage/places';
import { Rival, Way, pack, silver, timeOf, unpack } from '../../src/voyage/lap';

const key = 'orbital_voyage';
const view = readFileSync('src/ui/VoyageView.svelte', 'utf8');
const part = (start: string, end: string) => view.slice(view.indexOf(start), view.indexOf(end, view.indexOf(start)));
const race = new Script(transformSync(`
  let sent;
  const p = place;
  ${part('const code = new URLSearchParams(search)', 'held = false')}
  ${part('function rival(', 'function line(')}
  ({ sent, rival: rival({ way }) })
`, { loader: 'ts', target: 'es2022' }).code);

for (const place of PLACES) {
  const { id, finds } = place, { v, pace, gold, way: course } = place.lap!;
  const { aspect } = JSON.parse(readFileSync(`public/voyage/${id}/place.json`, 'utf8'));
  const way = new Way(course.map(([x, y, z]) => {
    const scale = (2.4 + z) / 2.4;
    return new Vector3((x * 2 - 1) * aspect * scale, (1 - y * 2) * scale, -z);
  }));
  const fast = unpack(pace, 'Guide', way, v)!;
  const invitation = pack(fast.at, fast.first, gold, v), older = pack(fast.at, fast.first, gold, v - 1);
  const data = new Map<string, string>();
  const a = fixture(true, false, { data, path: '/sky/' + id });
  const b = fixture(false, false, { data, path: '/sky/' + id + '?lap=' + invitation });
  a.voyage.enter(id);
  for (const find of finds) a.voyage.find(id, find.id);
  assert.equal(a.voyage.lap(id, fast.time, pace).pay, 10);
  b.voyage.enter(id);
  assert.equal(b.voyage.find(id, finds[0].id), 0);
  const result = b.voyage.lap(id, gold, invitation);
  assert.equal(result.pay, 0);
  assert.equal(result.was, fast.time);
  const saved = JSON.parse(data.get(key)!);
  assert.equal(saved.best[id].t, fast.time);
  assert.deepEqual(saved.found[id], finds.map(f => f.id));

  // A slower invite still takes precedence over a personal gold. A valid
  // old course keeps the time alone. A broken track must not hold the camera.
  const open = (code: string) => race.runInNewContext({
    place, way, search: '?lap=' + code, best: b.voyage.best[id], URLSearchParams, timeOf, unpack, Rival, silver,
  });
  const current = open(invitation).rival, historical = open(older).rival;
  assert.equal(current.name, 'Theirs');
  assert.equal(current.time, gold);
  assert.ok(current.at.length);
  assert.equal(historical.time, gold);
  assert.equal(historical.at.length, 0);
  const damaged = Buffer.from(pace, 'base64url');
  damaged[3] = 255;
  damaged.fill(127, 13);
  const broken = damaged.toString('base64url');
  const ordinary = open(broken);
  assert.equal(ordinary.sent, null);
  assert.equal(ordinary.rival.name, 'Your best');
  a.destroy();
  b.destroy();

  data.set(key, JSON.stringify({
    seen: Array(PLACES.length).fill(id), found: { [id]: [finds[0].id, finds[0].id, 'retired'] },
    best: { [id]: { v, t: fast.time, code: broken } },
  }));
  const c = fixture(true, false, { data });
  c.voyage.enter(id);
  assert.equal(c.voyage.count(id), 1);
  assert.ok(!c.career.done.includes('voyage-all'));
  assert.equal(c.voyage.medal(id), null);
  c.destroy();
}

// The save keeps full precision. A recording rounds to a millisecond and
// carries its own edition, which must agree with the saved course.
{
  const [a, b, c, d] = PLACES;
  const record = ({ lap }: typeof a) => ({ v: lap!.v, code: lap!.pace, t: timeOf(lap!.pace)! + 0.0004 });
  const old = Buffer.from(c.lap!.pace, 'base64url');
  old[0]--;
  const best = {
    [a.id]: record(a),
    [b.id]: { ...record(b), t: 0 },
    [c.id]: { ...record(c), code: old.toString('base64url') },
    [d.id]: { ...record(d), v: d.lap!.v - 1 },
  };
  const f = fixture(true, false, { data: new Map([[key, JSON.stringify({ best })]]) });
  assert.deepEqual(Object.keys(f.voyage.best), [a.id]);
  assert.equal(f.voyage.best[a.id].t, best[a.id].t);
  f.destroy();
}

// Merge unrelated discoveries while writes fail, then keep the whole visit
// on the next successful write.
{
  const data = new Map<string, string>();
  const a = fixture(false, false, { data }), b = fixture(true, false, { data });
  const storage = a.page.localStorage;
  Object.defineProperty(a.page, 'localStorage', { configurable: true, value: {
    ...storage, setItem() { throw new DOMException('Full', 'QuotaExceededError'); },
  } });
  a.voyage.enter('carina');
  a.voyage.find('carina', 'jet');
  b.voyage.enter('orion');
  b.voyage.find('orion', 'm43');
  assert.equal(a.voyage.find('carina', 'jet'), 0);
  assert.equal(a.voyage.all, 2);
  Object.defineProperty(a.page, 'localStorage', { value: storage });
  a.voyage.find('carina', 'gum31');
  b.voyage.load();
  assert.equal(b.voyage.all, 3);
  assert.equal(b.voyage.seen.length, 2);
  a.destroy();
  b.destroy();
}

for (const raw of [null, 'null', '[]', '{"seen":']) {
  const data = new Map<string, string>();
  if (raw !== null) data.set(key, raw);
  const f = fixture(false, raw === null, { data });
  f.voyage.enter('orion');
  assert.equal(f.voyage.find('orion', 'm43'), 3);
  assert.equal(f.voyage.find('orion', 'm43'), 0);
  assert.equal(data.get(key) ?? null, raw);
  f.destroy();
}
console.log(`Progress and shared races passed for ${PLACES.length} courses, including blocked, full and damaged saves.`);
