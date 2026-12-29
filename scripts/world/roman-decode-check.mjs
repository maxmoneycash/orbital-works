// Decode the shipping geometry with Three and the local Draco worker code.
// Only the network, worker message transport, canvas and clock are simulated.
import assert from 'node:assert/strict';
import { resolveObjectURL } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: ['src/roman/model.ts'], bundle: true, format: 'cjs', write: false,
  define: { 'import.meta.env.BASE_URL': '"/"', __FORCED_TEXTURE_QUALITY__: '"lite"' },
});
const glb = '/models/roman.glb', js = '/draco/draco_wasm_wrapper.js', wasm = '/draco/draco_decoder.wasm';
const files = new Map([glb, js, wasm].map(path => [path, readFileSync('public' + path)]));
const document = Object.assign(new EventTarget(), {
  hidden: false,
  createElementNS: () => new EventTarget(),
  createElement: () => ({ getContext: () => ({
    createLinearGradient: () => ({ addColorStop() {} }),
    fillRect() {}, beginPath() {}, roundRect() {}, fill() {},
  }) }),
});
const started = Promise.withResolvers();
let workers = 0, terminated = 0, silent = true;
class Worker {
  constructor(url) {
    workers++;
    this.ready = resolveObjectURL(url).text().then(code => {
      const realm = { console, TextDecoder, setTimeout, clearTimeout, postMessage: data => this.onmessage({ data }) };
      runInNewContext('self = globalThis;\n' + code, realm);
      return realm;
    });
  }
  postMessage(data) {
    if (silent) { started.resolve(); return; }
    const message = structuredClone(data);
    this.ready.then(realm => realm.onmessage({ data: message }));
  }
  terminate() { terminated++; }
}

let now = 0, timer, fault;
const requests = [], urls = [];
const page = {
  module: {}, document, console, Worker, Blob, ArrayBuffer, TextDecoder, TextEncoder, Request, Headers, Response, AbortController,
  performance: { now: () => now },
  setTimeout(fn, ms) { timer = { fn, ms }; return timer; },
  clearTimeout(id) { if (id === timer) timer = undefined; },
  URL: class extends URL {
    static createObjectURL(blob) { const url = URL.createObjectURL(blob); urls.push(url); return url; }
  },
  fetch(url, options) {
    if (url instanceof Request) {
      assert(urls.includes(url.url), 'only locally prepared decoder blobs');
      return fetch(url);
    }
    assert(files.has(url), url);
    requests.push(url);
    return fault?.(url, options.signal) ?? new Response(files.get(url));
  },
};
runInNewContext(outputFiles[0].text, page);
const { loadRomanModel } = page.module.exports;
assert.equal(requests.length, 0);

for (const [path, response] of [
  [glb, new Response(null, { status: 503 })],
  [glb, new Response(files.get(glb).subarray(0, 24))],
  [js, new Response('<html>', { headers: { 'Content-Type': 'text/html' } })],
  [js, new Response('unavailable')],
  [wasm, new Response(files.get(wasm).subarray(0, 100))],
]) {
  fault = url => url === path ? response : null;
  await assert.rejects(loadRomanModel(), /Roman|Draco/);
  assert.equal(workers, 0);
  assert(!timer);
}

let transfer;
fault = (url, signal) => {
  if (url === glb) return new Promise((_, reject) => {
    transfer = signal;
    signal.addEventListener('abort', () => reject(signal.reason));
  });
};
requests.length = 0;
const pending = loadRomanModel();
assert.equal(pending, loadRomanModel());
assert.deepEqual(requests, [glb, js, wasm], 'one parallel batch, even with a stalled model');
now += 5000;
document.hidden = true;
document.dispatchEvent(new Event('visibilitychange'));
assert(!timer);
now += 100_000;
document.hidden = false;
document.dispatchEvent(new Event('visibilitychange'));
assert.equal(timer.ms, 40_000);
now += timer.ms;
timer.fn();
await assert.rejects(pending, /timed out/);
assert(transfer.aborted);

fault = null;
const stuck = loadRomanModel();
await started.promise;
now += timer.ms;
timer.fn();
await assert.rejects(stuck, /timed out/);
assert(workers > 0 && terminated === workers);
assert(urls.every(url => !resolveObjectURL(url)));

silent = false;
requests.length = 0;
const model = await loadRomanModel();
assert.equal(model.meshes.length, 188);
assert.equal(model.detectors.length, 18);
assert(model.byPart.has('HGA.Dish'));
assert.equal(await loadRomanModel(), model);
assert.deepEqual(requests, [glb, js, wasm]);
assert(!timer && terminated === workers);
assert(urls.every(url => !resolveObjectURL(url)));
console.log('Roman: 5 bad responses, stalled transfer and silent decoder recovered;', model.meshes.length,
  'primitives,', model.detectors.length, 'detectors,', terminated, 'workers retired.');
