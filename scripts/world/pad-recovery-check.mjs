// Run the frame callbacks without a renderer. A real iframe fires load even
// for a network error page and may report an initial about:blank first.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';

const component = readFileSync('src/ui/StarshipFilm.svelte', 'utf8');
const script = component.split('<script lang="ts">')[1].split('</script>')[0].replace(/^  import .*$/gm, '');
const { code } = transformSync(script, { loader: 'ts' });

for (const mode of ['free', 'pad', 'launch']) {
  const uiStore = { starship: mode };
  const worldStore = { still: true, scene: 'pad', go() { throw Error('Lost the requested destination'); } };
  let launches = 0;
  const api = runInNewContext(code + `
    ({ load(target, currentTarget = target) { frame = target; frameLoaded({ currentTarget }); },
      retryFrame, get failed() { return failed; }, get phase() { return phase; } })`, {
    uiStore, worldStore, gameStore: { launch() { launches++; } },
    document: { documentElement: { dataset: {} } }, clearTimeout,
    $state: x => x, $derived: x => x, $effect() {}, onMount() {},
  });
  if (mode === 'pad') await worldStore.pad.open('catch');
  const missing = { contentDocument: null, style: {} };
  api.load({ contentDocument: { URL: 'about:blank' } });
  api.load(missing, {});
  assert(!api.failed && launches === 0);
  api.load(missing);
  if (mode === 'launch') {
    assert.equal(launches, 1, 'a broken optional launch still starts the mission');
    assert.equal(uiStore.starship, null);
    continue;
  }
  assert(api.failed);
  api.retryFrame();
  assert(!api.failed);
  api.load({ contentDocument: { URL: '/starship-evolution/index.html' }, contentWindow: {} });
  assert(api.failed, 'an HTTP error document is not a usable pad');
  api.retryFrame();
  api.load({ contentDocument: { URL: '/starship-evolution/index.html' }, contentWindow: { __starship: {} } });
  assert(!api.failed);
  assert.equal(api.phase, mode === 'free' ? 'ready' : '', 'Catch waits for the real pad message');
  assert.equal(uiStore.starship, mode);
}
// Catch can tick between the browser committing its own network error page
// and the parent handling the frame's load event.
{
  const source = readFileSync('src/ui/CatchGame.svelte', 'utf8')
    .split('<script lang="ts">')[1].split('</script>')[0].replace(/^  import .*$/gm, '');
  const { code } = transformSync(source, { loader: 'ts', define: { 'import.meta.env.DEV': 'false' } });
  const frame = { contentDocument: null, contentWindow: { get __starship() { throw new DOMException('Offline', 'SecurityError'); } } };
  const tick = runInNewContext(code + '\nloop', {
    $props: () => ({ frame, ready: false }), $state: x => x, $derived: x => x, $effect() {}, onMount() {},
    HeldControls: class {}, ShareFeedback: class {}, navigator: {}, gamepadReader: () => () => { throw Error('Catch is still loading'); },
    matchMedia: () => ({ matches: false }), requestAnimationFrame: () => 1, document: { hidden: false },
  });
  tick(10);
  const g3 = { v: { progress: 0.5 } };
  frame.contentWindow = { __starship: { g3 } };
  frame.contentDocument = { defaultView: frame.contentWindow };
  tick(30);
  assert(g3.etx && g3.spPre, 'a readable Catch frame can warm its models after recovery');
}
console.log('Passed Starship and Catch frame recovery and optional launch fallback.');
