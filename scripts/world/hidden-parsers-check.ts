/** Real parser handlers and local data, with a controllable worker queue. */
import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { orbitOmm } from '../../src/game/sim';

Object.defineProperty(globalThis, 'navigator', { value: { hardwareConcurrency: 8, deviceMemory: 4 } });
Object.assign(globalThis, {
  self: globalThis, __DATA_MIRROR__: '', __CELESTRAK_BASE__: '', __TLE_CACHE_EVICT_AGE_H__: 24,
});
await import('../../src/data/tle-parse-worker');
class Parser {
  static live = new Set<Parser>();
  static starts = 0;
  static blocked = false;
  queue: MessageEvent[] = [];
  onmessage?: (event: MessageEvent) => void;
  constructor() {
    if (Parser.blocked) throw new Error('Workers unavailable');
    Parser.starts++;
    Parser.live.add(this);
  }
  postMessage(data: { entries?: unknown[]; ommRecords?: unknown[] }) {
    assert.ok((data.entries ?? data.ommRecords)!.length <= 1500);
    this.queue.push({ data } as MessageEvent);
  }
  deliver(index: number) {
    const [event] = this.queue.splice(index, 1);
    assert.ok(event && Parser.live.has(this));
    self.postMessage = data => this.onmessage?.({ data } as MessageEvent);
    self.onmessage!(event);
  }
  terminate() { Parser.live.delete(this); }
}
Object.assign(globalThis, { Worker: Parser });
const { parseSatelliteGroup } = await import('../../src/data/tle-loader');
const tle = (i: number) => 'ISS ' + i + '\n' +
  '1 25544U 98067A   24001.51868056  .00013135  00000-0  24232-3 0  9996\n' +
  '2 25544  51.6433 338.7196 0002454  10.2299  71.9405 15.50029376432393\n';
const text = Array.from({ length: 3000 }, (_, i) => tle(i)).join('');
const orbit = { altKm: 525, incDeg: 97, t0: Date.UTC(2026, 11, 31, 12) / 1000, raanDeg: 43, u0Deg: 25 };
const json = JSON.stringify(Array.from({ length: 3001 }, (_, i) => orbitOmm(orbit, 'Local ' + i, 90000 + i)));

mock.timers.enable({ apis: ['setTimeout'] });
try {
  assert.equal((await parseSatelliteGroup(tle(0).repeat(100))).length, 100);
  assert.equal(Parser.starts, 0);
  const first = parseSatelliteGroup(text);
  const second = parseSatelliteGroup(json);
  assert.equal(Parser.live.size, 2);
  const [a, b] = Parser.live;
  b.deliver(1); // The first available worker gets the remaining OMM rows.
  await Promise.resolve();
  b.deliver(1);
  a.deliver(1);
  const omm = await second;
  assert.ok(omm.length === 3001 && omm.every((s, i) => s.noradId === 90000 + i));
  for (const worker of [...Parser.live].reverse()) worker.deliver(0);
  const parsed = await first;
  assert.ok(parsed.length === 3000 && parsed.every((s, i) => s.name === 'ISS ' + i && s.currentPos.length() === 0));
  console.log('ok   no parsers for 100 entries, two on a 4 GB device share concurrent TLE and OMM jobs in source order');

  mock.timers.tick(29_000);
  const reuse = parseSatelliteGroup(text);
  mock.timers.tick(2_000);
  assert.equal(Parser.starts, 2);
  for (const worker of Parser.live) worker.deliver(0);
  assert.equal((await reuse).length, 3000);
  mock.timers.tick(30_000);
  assert.equal(Parser.live.size, 0);
  const stalled = parseSatelliteGroup(text);
  assert.equal(Parser.live.size, 2);
  mock.timers.tick(15_000);
  assert.equal((await stalled).length, 3000);
  assert.equal(Parser.live.size, 0);
  Parser.blocked = true;
  assert.equal((await parseSatelliteGroup(text)).length, 3000);
  assert.equal(Parser.live.size, 0);
  console.log('ok   pending chunks survive reuse, idle parsers retire, stalled and blocked workers fall back locally');
} finally {
  mock.timers.reset();
}
