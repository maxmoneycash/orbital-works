// Command progress across lost storage access and a second tab. Exercise
// the stores with real Svelte effects and storage maps only.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixture } from './command-fixture.mjs';

const career = 'orbital_career', wins = 'orbital_command_wins', program = 'orbital_program';

for (const mode of ['denied reads', 'blocked', 'full']) test('recover both tabs’ progress (' + mode + ')', () => {
  const data = new Map([
    [career, JSON.stringify({ done: ['launch'], bonus: 100, dailies: { '2026-01-31': 10000 } })],
    [program, JSON.stringify({ funds: 150, levels: { optics: 1 }, craft: 'vault' })],
    [wins, JSON.stringify({ refuel: 5500 })],
  ]);
  const get = data.get.bind(data), set = data.set.bind(data);
  const original = [...data];
  const blocked = key => [career, program, wins].includes(key);
  data.get = key => {
    if (mode !== 'full' && blocked(key)) throw new DOMException('denied', 'SecurityError');
    return get(key);
  };
  data.set = (key, value) => {
    if (mode !== 'denied reads' && blocked(key)) throw new DOMException('full', 'QuotaExceededError');
    return set(key, value);
  };
  const a = fixture(true, false, { data });
  a.career.mark('observer');
  a.game.recordWin(a.game.scenario, 22000);
  a.program.earn({ total: 40, lines: [] });
  assert.ok(a.career.done.includes('observer'));
  assert.equal(a.game.wins['first-watch'], 22000);
  if (mode === 'full') assert.ok(a.program.buy('propellant'));
  for (const [key, value] of original) assert.equal(get(key), value);

  delete data.get;
  delete data.set;
  const b = fixture(false, false, { data });
  b.career.mark('follow');
  b.game.recordWin(b.game.scenario, 20000);
  assert.ok(b.program.buy('optics')); // $75M
  b.program.choose('wide-eye');
  b.destroy();

  a.career.mark('find-iss');
  a.game.recordWin(a.game.scenario, 23000);
  a.program.earn({ total: 10, lines: [] });
  assert.equal(a.program.craft.id, 'wide-eye');
  a.destroy();
  const back = fixture(false, false, { data });
  back.career.load();
  assert.deepEqual([...back.career.done].sort(), ['find-iss', 'follow', 'launch', 'observer']);
  assert.equal(back.career.bonus, 100);
  assert.equal(back.career.dailies['2026-01-31'], 10000);
  assert.equal(back.game.wins.refuel, 5500);
  assert.equal(back.game.wins['first-watch'], 20000);
  assert.equal(back.program.levels.optics, 2);
  assert.equal(back.program.levels.propellant, mode === 'full' ? 1 : 0);
  assert.equal(back.program.funds, 150 + 40 + 10 - 75 - (mode === 'full' ? 30 : 0));
  back.destroy();
});

test('two tabs win the same daily while one cannot save', () => {
  const data = new Map(), a = fixture(true, false, { data });
  a.career.start();
  const d = a.dailyFor();
  const win = { id: d.id, t0: d.t, took: 24000, fair: true };
  data.set = () => { throw new DOMException('full', 'QuotaExceededError'); };
  a.game.lastWin = win;
  a.flushSync();
  assert.equal(a.program.funds, 30);
  assert.ok(a.program.buy('propellant'));
  delete data.set;
  const b = fixture(false, false, { data });
  b.career.start();
  b.game.lastWin = { ...win, took: 25000 };
  b.flushSync();
  assert.ok(b.program.buy('propellant'));
  b.destroy();
  a.career.mark('launch');
  a.program.earn({ total: 5, lines: [] });
  assert.equal(a.career.dailies[d.key], 24000);
  assert.equal(a.career.bonus, 100);
  assert.equal(a.program.levels.propellant, 1);
  assert.equal(a.program.funds, 5, 'one daily reward, one upgrade');
  a.destroy();
});

for (const edit of [false, true]) test('a concurrent first win pays its premium only once on ' +
    (edit ? 'another edit' : 'suspend'), () => {
  const data = new Map(), a = fixture(true, false, { data });
  data.set = () => { throw new DOMException('full', 'QuotaExceededError'); };
  a.career.mark('observer');
  a.program.earn(a.game.recordWin(a.game.scenario, 50950));
  assert.ok(a.program.buy('propellant'));
  delete data.set;
  const b = fixture(false, false, { data });
  b.career.mark('follow');
  b.program.earn(b.game.recordWin(b.game.scenario, 50949));
  assert.ok(b.program.buy('propellant'));
  b.program.choose('wide-eye');
  b.destroy();
  if (edit) a.program.earn({ total: 5, lines: [] });
  a.suspendCommand();
  a.suspendCommand();
  a.destroy();

  const back = fixture(false, false, { data });
  back.career.load();
  assert.deepEqual([...back.career.done].sort(), ['follow', 'observer']);
  assert.equal(back.game.wins['first-watch'], 50949);
  assert.equal(back.program.craft.id, 'wide-eye');
  assert.equal(back.program.levels.propellant, 1);
  assert.equal(back.program.funds, 55 + 33 - 30 + (edit ? 5 : 0));
  back.destroy();
});

test('older daily values leave the real win and first payday available', () => {
  const invalid = [0, -1, false, 'legacy', {}, []];
  let credited = 0;
  for (const value of invalid) {
    const key = '2026-12-29';
    const dailies = { [key]: value, '2026-01-31': 20000, obsolete: 23, '2026-02-31': 1 };
    const data = new Map([[career, JSON.stringify({ done: ['launch'], bonus: 100, dailies })],
      [wins, JSON.stringify({ 'first-watch': -50 })]]);
    const f = fixture(true, false, { data });
    f.page.Date = class extends Date {
      constructor(...args) { super(...(args.length ? args : [key + 'T12:00Z'])); }
    };
    f.career.start();
    const d = f.dailyFor();
    const before = f.program.funds;
    f.game.lastWin = { id: d.id, t0: d.t, took: 12000, fair: true };
    f.flushSync();
    if (before === 30 && f.program.funds === 60 && f.career.bonus === 200 &&
        f.career.dailies[d.key] === 12000 && f.career.dailies['2026-01-31'] === 20000) credited++;
    f.destroy();
  }
  assert.equal(credited, invalid.length);
});

test('malformed upgrades do not block startup, other upgrades or landing credit', () => {
  const data = new Map([[program, JSON.stringify({ funds: 150, levels: {
    optics: { toString: null }, memory: [1], armour: true, burns: '2',
  } })]]);
  const f = fixture(false, false, { data });
  assert.equal(f.program.bought, 2);
  assert.equal(f.program.levels.burns, 2);
  assert.equal(f.program.funds, 150);
  const landed = f.STEPS.find(s => s.id === 'moon-land').check;
  for (const count of [true, [1], '2', 0.5, 1e20, 0, -1, 1, 12]) {
    data.set('mbe:land', JSON.stringify({ landed: count }));
    assert.equal(landed(), count === 1 || count === 12);
  }
  f.destroy();
});

test('choosing First watch from Career retires the previous invitation on both layouts', () => {
  let correct = 0;
  for (const mobile of [false, true]) {
    const path = '/command?m=assembly&alt=525&st=svalbard,inuvik&t=1798718400';
    const f = fixture(mobile, false, { path });
    f.world.trackerReady(() => {});
    f.loadCommand();
    f.career.start();
    f.tabs.showCareer();
    f.flushSync();
    f.career.guide('first-watch');
    f.flushSync();
    assert.equal(f.game.scenario.id, 'first-watch');
    const back = fixture(mobile, false, { path: f.page.location.href });
    back.world.trackerReady(() => {});
    if (back.game.scenario.id === 'first-watch' && !back.game.fair) correct++;
    back.destroy();
    f.destroy();
  }
  assert.equal(correct, 2);
});
