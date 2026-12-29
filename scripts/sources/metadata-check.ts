/** Optional brightness and radio data should recover along with the orbits. */
import assert from 'node:assert/strict';
import {
  browser, cache, clock, HOUR, loadStdmag, loadSatnogs, onCatalogRefresh, requested, setResponse,
  getSatnogsSearchIndex, getTransmitters, getSatellitesByFreqRange,
} from './fixture';

const mag = 'threescope_catalog_stdmag', tx = 'threescope_catalog_satnogs';
const saved = { ts: clock.now - 8 * 24 * HOUR, data: '{"25544":-1.3}' };
const radio = { ts: clock.now - 2 * 24 * HOUR, data: '{"25544":{"sat":["Station"],"tx":[]}}' };
cache.set(mag, saved);
cache.set(tx, radio);
const updates: string[] = [];
onCatalogRefresh((name: string) => updates.push(name));

browser.onLine = false;
assert.equal((await loadStdmag()).get(25544), -1.3);
await loadSatnogs();
assert.equal(getSatnogsSearchIndex()[0].name, 'Station');
requested();
assert.deepEqual(updates, ['stdmag', 'satnogs']);

browser.onLine = true;
for (const data of ['{}', '{"25544":null}', '{"25544":-1.7,"25545":"bad"}']) {
  setResponse(() => new Response(data));
  assert.equal((await loadStdmag()).get(25544), -1.3);
  assert.equal(cache.get(mag), saved);
}
for (const data of ['[]', '{"25544":{"tx":[null]}}', '{"25544":{"sat":["Partial"]}}']) {
  setResponse(() => new Response(data));
  await loadSatnogs();
  assert.equal(getSatnogsSearchIndex()[0].name, 'Station');
  assert.equal(cache.get(tx), radio);
}
requested(...Array(6).fill('mirror.test'));
assert.deepEqual(updates, ['stdmag', 'satnogs']);
console.log('ok   older metadata remains available offline and six broken responses leave both caches intact');

setResponse(() => new Response('{"25544":-1.7}'));
assert.equal((await loadStdmag()).get(25544), -1.7);
setResponse(() => new Response('{"25544":{"sat":["Updated"],"tx":[["FM",145825000,"FM","Amateur"],["Test",1024003000],["Test",2048001000]]}}'));
await Promise.all([loadSatnogs(), loadSatnogs()]);
assert.equal(getSatnogsSearchIndex()[0].name, 'Updated');
assert.equal(getTransmitters(25544)[0].frequencyHz, 145825000);
assert.deepEqual(updates, ['stdmag', 'satnogs', 'stdmag', 'satnogs']);
await Promise.all([loadStdmag(), loadSatnogs()]);
requested('mirror.test', 'mirror.test');
console.log('ok   successful recovery publishes each dataset once and invalidates the search index');

for (const mhz of [145.825, 1024.003, 2048.001]) {
  assert(getSatellitesByFreqRange(mhz * 1e6, mhz * 1e6).has(25544), 'exact match at ' + mhz + ' MHz');
  assert(!getSatellitesByFreqRange((mhz - 1e-6) * 1e6, (mhz - 1e-6) * 1e6).has(25544));
}
console.log('ok   exact transmitter matches include both band edges and exclude a 1 Hz miss');
