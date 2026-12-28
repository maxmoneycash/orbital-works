// node scripts/world/sharing-check.mjs. Isolated Svelte handlers, clock,
// clipboard and share sheet. Nothing leaves the test.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { build, transformSync } from 'esbuild';
import { compileModule, parse } from 'svelte/compiler';

const js = text => transformSync(text, { loader: 'ts', target: 'es2022' }).code;
const filename = 'src/ui/shared/share-feedback.svelte.ts';
const { outputFiles } = await build({
  stdin: { resolveDir: 'src/ui/shared', contents: compileModule(js(readFileSync(filename, 'utf8')), { filename }).js.code },
  platform: 'browser', bundle: true, write: false, format: 'cjs', target: 'es2022',
});
let id = 0;
const timers = new Map();
const api = {
  module: { exports: {} }, navigator: {}, queueMicrotask,
  setTimeout(fn) { timers.set(++id, fn); return id; },
  clearTimeout(key) { timers.delete(key); },
};
runInNewContext(outputFiles[0].text, api);
const links = new api.module.exports.ShareFeedback();

function handlers(file, names, context) {
  const filename = 'src/ui/' + file + '.svelte';
  const source = readFileSync(filename, 'utf8');
  const declarations = parse(source, { filename, modern: true }).instance.content.body;
  for (const name of names) {
    const fn = declarations.find(node => node.type === 'FunctionDeclaration' && node.id?.name === name);
    runInNewContext(js(source.slice(fn.start, fn.end)), context);
  }
  return context;
}
const dialog = handlers('shared/CopyLink', ['show'], {});
const order = [];
const mounted = dialog.show({
  showModal() { order.push('open'); },
  querySelector(selector) {
    assert.equal(selector, 'textarea');
    return { select() { order.push('select'); } };
  },
  close() { order.push('close'); },
});
mounted.destroy();
assert.deepEqual(order, ['open', 'select', 'close']);

const common = { links, touch: true, location: { origin: 'https://test.local' } };
const sky = handlers('VoyageView', ['share', 'dare', 'onKey'], {
  ...common, mode: 'orion', worldStore: { scene: 'place' }, place: { id: 'orion', name: 'The Orion Nebula' },
  engine: { stage: 'explore' }, address: () => '/sky/orion?at=1,2,3&r=1', won: { t: 45, code: 'demo' }, clock: () => '45s',
});
const game = handlers('CatchGame', ['send', 'onKey'], {
  ...common, lift: 0, stage: 'end', end: { how: 'caught' }, day: false, g: {}, got: 3, today: () => '2026-12-28',
});

const command = handlers('CommandWindow', ['send', 'share'], {
  links, uiStore: { isMobile: true }, g: {
    scenario: { name: 'First watch' }, craft: { id: 'standard' }, levels: {},
    challengeUrl: () => 'https://test.local/command?m=first&alt=500',
  },
  s: { outcome: 'lost-sensor', home: 2 }, R: { goal: 4 },
});

for (const [send, expected] of [
  [command.share, '2 of 4 targets home before a hostile inspector blinded my satellite. Can you do better? https://test.local/command?m=first&alt=500'],
  [sky.share, 'https://test.local/sky/orion?at=1,2,3&r=1'],
  [sky.dare, 'I flew through the Orion Nebula in 45s. My Starship is waiting for you there. https://test.local/sky/orion?lap=demo'],
  [game.send, 'I caught 3 in one run. Your turn. https://test.local/catch'],
]) {
  const writes = [];
  let sheets = 0;
  api.navigator = {
    share: async () => { sheets++; throw { name: 'AbortError' }; },
    clipboard: { writeText: async text => writes.push(text) },
  };
  await send();
  assert.equal(sheets, 1);
  assert.equal(writes.length, 0);
  assert.ok(!links.manual && !links.copied && !timers.size);

  api.navigator.canShare = () => false;
  await send();
  assert.equal(sheets, 1);
  assert.deepEqual(writes, [expected]);
  assert.ok(links.copied && !links.manual && timers.size === 1);

  api.navigator.canShare = () => true;
  api.navigator.share = async () => { throw new DOMException('Not permitted', 'NotAllowedError'); };
  await send();
  assert.equal(links.manual, expected);
  assert.deepEqual(writes, [expected], 'no clipboard write after opening the native sheet');
  assert.ok(!links.copied && !timers.size);

  links.clear();
  api.navigator = { clipboard: { writeText() { throw new DOMException('Failed', 'AbortError'); } } };
  await send();
  assert.equal(links.manual, expected);
  for (const view of [sky, game]) {
    // Escape belongs to the copy dialog, never to the game underneath.
    view.onKey({ type: 'keydown', key: 'Escape', stopImmediatePropagation() {}, preventDefault() { assert.fail(); } });
  }
  links.clear();
}
console.log('Command, Voyage, race and Catch links preserve the result through cancellation and fallback.');

const replies = [];
api.navigator = { share: () => new Promise((ok, fail) => replies.push({ ok, fail })) };
const old = game.send();
await game.send();
assert.equal(replies.length, 1, 'ignore duplicate taps');
links.clear();
const fresh = sky.share();
replies[0].fail(new Error('Old flight'));
await old;
assert.ok(!links.manual && !links.copied);
replies[1].ok();
await fresh;
assert.ok(!links.manual && !links.copied && !timers.size);
console.log('Leaving a result invalidates its pending share and preserves the next attempt.');
