// Real progress, XP and program stores, isolated storage, and the game's
// daily launch and finish handlers on either side of UTC midnight.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import { parse } from 'svelte/compiler';
import { fixture } from './command-fixture.mjs';

const file = readFileSync('src/ui/CatchGame.svelte', 'utf8');
const handlers = parse(file, { modern: true }).instance.content.body
  .filter(node => node.type === 'FunctionDeclaration' && ['todays', 'finish', 'send'].includes(node.id.name))
  .map(node => file.slice(node.start, node.end)).join('\n');
const { code } = transformSync(handlers, { loader: 'ts' });
const key = 'orbital_catch';
const result = (date, end = 'caught') => ({ date, end, fast: 4, off: 0.1 });

function open(data = new Map(), blocked = false) {
  const tab = fixture(true, blocked, { data, path: '/catch' });
  const { catchStore, daily, today, page } = tab;
  let date = '2026-12-30', message;
  page.Date = class extends Date {
    constructor(...args) { super(...(args.length ? args : [date + 'T12:00Z'])); }
  };
  const state = {
    SHIP: { mid: 25 }, catchStore, daily, today, stage: 'end', over: true, revealed: true, since: 2, day: '', timer: 0,
    touch: true, calm: true, lift: 0, location: page.location, clearTimeout, window: page,
    soundStore: { lap() {} }, site() {}, release() {}, buzz() {},
    links: { send({ text }) { message = text; } }, SAY: { fast: 'Too fast' },
    begin(flight) { state.g = flight; state.stage = 'fly'; },
  };
  runInNewContext(code, state);
  return {
    ...tab, state, get message() { return message; },
    start(d) { date = d; state.todays(); return state.g; },
    finish(d, end) {
      date = d;
      state.finish({ ...state.g, ...result(d, end), y: 0, x: 0, z: 0, lx: 0, lz: 0 });
      return state.end.pay;
    },
  };
}

test('daily career credit belongs to the vehicle caught', () => {
  let correct = 0;
  for (let day = 1; day <= 31; day++) {
    const t = open(), d = '2026-12-' + String(day).padStart(2, '0');
    const { ship } = t.start(d);
    assert.equal(t.finish(d), 5);
    if (t.career.done.includes(ship ? 'catch-ship' : 'catch') && !t.career.done.includes(ship ? 'catch' : 'catch-ship')) correct++;
    t.destroy();
  }
  assert.equal(correct, 31);
});

for (const outcome of ['caught', 'fast']) test('a midnight ' + outcome + ' belongs to the day it started', async () => {
  const t = open();
  t.start('2026-12-29');
  t.finish('2026-12-30', outcome);
  assert.equal(t.catchStore.day.date, '2026-12-29');
  assert.equal(t.catchStore.flownToday, null);
  await t.state.send();
  assert.match(t.message, /December 29/);
  assert.equal(t.start('2026-12-30').ship, true);
  assert.equal(t.finish('2026-12-30'), 5);
  t.destroy();
});

test('a stale tab keeps the best run and pays only for new flights', () => {
  const data = new Map(), a = open(data), b = open(data);
  for (let n = 1; n <= 5; n++) assert.equal(a.catchStore.caught(n, n, n % 2 === 0), 2);
  assert(a.career.done.includes('catch-5'));
  assert.equal(b.catchStore.caught(1, 1, false), 0);
  assert.equal(JSON.parse(data.get('orbital_program')).funds, 10);
  const kept = JSON.parse(data.get(key));
  assert.deepEqual([kept.best, kept.paid, kept.all], [5, 5, 6]);
  a.destroy(); b.destroy();
});

test('a second finish cannot replace a daily result or pay twice', () => {
  const data = new Map(), a = open(data), b = open(data);
  const d = '2026-12-30';
  a.start(d); b.start(d);
  assert.equal(a.finish(d), 5);
  assert.equal(b.finish(d), 0);
  assert.equal(b.catchStore.flew(result(d, 'fast'), true), 0);
  assert.equal(b.catchStore.day.end, 'caught');
  assert.equal(b.catchStore.all, 1);
  a.destroy(); b.destroy();
});

test('changing destinations and stale tabs cannot start another daily flight', () => {
  const data = new Map(), a = open(data), b = open(data);
  const d = '2026-12-30';
  b.state.lift = 0.1;
  assert.equal(b.start(d), undefined);
  b.state.lift = 0;
  a.start(d);
  a.finish(d, 'fast');
  assert.equal(b.start(d), undefined);
  assert.equal(b.catchStore.flownToday.end, 'fast');
  a.destroy(); b.destroy();
});

test('older finishes cannot replace a later daily result', () => {
  const data = new Map(), a = open(data), b = open(data);
  a.start('2026-12-29');
  b.start('2026-12-30');
  b.finish('2026-12-30', 'fast');
  assert.equal(a.finish('2026-12-30'), 0);
  assert.deepEqual(JSON.parse(data.get(key)).day, result('2026-12-30', 'fast'));
  a.destroy(); b.destroy();
});

test('blocked storage keeps one try and run progress within the tab', () => {
  const t = open(new Map(), true);
  const d = '2026-12-30';
  assert.equal(t.catchStore.flew(result(d, 'fast'), true), 0);
  assert.equal(t.catchStore.flew(result(d), true), 0);
  assert.equal(t.catchStore.caught(1, 1, false), 2);
  assert.equal(t.catchStore.caught(1, 1, false), 0);
  assert.equal(t.catchStore.all, 2);
  t.destroy();
});
