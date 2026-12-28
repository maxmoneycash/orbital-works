/** Exercise both ends of the pass worker protocol without wall-clock races. */
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { orbitOmm } from '../../src/game/sim';
import { PassForecasts } from '../../src/passes/pass-forecasts';
import type { PassRequest, SatellitePass } from '../../src/passes/pass-types';

const page = Object.assign(new EventTarget(), { hidden: true });
function hide(hidden: boolean) {
  page.hidden = hidden;
  page.dispatchEvent(new Event('visibilitychange'));
}
const listeners = () => getEventListeners(page, 'visibilitychange').length;
const request: PassRequest = {
  type: 'compute', startEpoch: 26365.5, durationDays: 1, stepMinutes: 3, minElevation: 0,
  observerLat: 51.4769, observerLon: 0, observerAlt: 0,
  satellites: Array.from({ length: 32 }, (_, i) => {
    const noradId = 99001 + i, name = 'Fixture ' + i;
    const orbit = { altKm: 525, incDeg: 97, t0: Date.UTC(2026, 11, 31, 12) / 1000, raanDeg: 43 * (i % 4), u0Deg: 25 * (i % 4) };
    return { noradId, name, omm: orbitOmm(orbit, name, noradId), colorIndex: i, stdMag: null };
  }),
};
let clock = 0;
Object.defineProperty(globalThis, 'performance', { value: { now: () => (clock += 50) } });
Object.assign(globalThis, { document: page, self: {} });
await import('../../src/passes/pass-worker');
let full: SatellitePass[] = [];
self.postMessage = data => { if (data.type === 'result') full = data.passes; };
self.onmessage!({ data: request } as MessageEvent);
assert.ok(full.length);

// Keep replies queued until the test delivers them, as in a real worker.
let starts = 0, catalogues = 0, inspected = 0;
const pending: (() => void)[] = [];
function deliver() { while (pending.length) pending.shift()!(); }
class LocalWorker {
  onmessage?: (event: MessageEvent) => void;
  stopped = false;
  constructor() { starts++; }
  terminate() { this.stopped = true; }
  postMessage(job: PassRequest | { type: 'resume' }) {
    assert.ok(!this.stopped);
    const data = structuredClone(job);
    if (data.type === 'compute') {
      catalogues++;
      data.satellites = new Proxy(data.satellites, { get(list, key) {
        if (typeof key === 'string' && /^\d+$/.test(key)) inspected++;
        return Reflect.get(list, key);
      } });
    }
    self.postMessage = reply => pending.push(() => this.onmessage?.({ data: reply } as MessageEvent));
    self.onmessage!({ data } as MessageEvent);
  }
}
Object.assign(globalThis, { Worker: LocalWorker });
let background = false;
const { selected, nearby } = new PassForecasts({} as never, () => background);
const partials: SatellitePass[][] = [], results: SatellitePass[][] = [];
nearby.onPartial = rows => {
  partials.push(rows);
  if (partials.length === 1) hide(true);
};
nearby.onResult = selected.onResult = rows => results.push(rows);
nearby.compute(request);
hide(true);
assert.ok(nearby.isComputing() && starts === 0 && inspected === 0 && listeners() === 1);
hide(false);
deliver();
const paused = inspected;
assert.ok(paused > 0 && paused < request.satellites.length);
assert.ok(partials.length === 1 && !results.length && listeners() === 1);
hide(true);
assert.equal(inspected, paused);
hide(false);
hide(false);
deliver();
assert.equal(inspected, request.satellites.length);
assert.deepEqual(results, [full]);
assert.ok(catalogues === 1 && listeners() === 0 && !nearby.isComputing());
console.log(`ok   no hidden startup, parked after ${paused} of ${inspected} orbits, ${full.length} passes after resume without rework`);

nearby.compute(request);
hide(true);
deliver();
assert.equal(listeners(), 1);
nearby.compute(request);
assert.equal(listeners(), 1);
nearby.dispose();
hide(false);
deliver();
assert.ok(starts === 1 && results.length === 1 && listeners() === 0);
hide(true);
background = true;
selected.compute(request);
deliver();
assert.deepEqual(results, [full, full]);
assert.ok(!selected.isComputing() && listeners() === 0);
selected.dispose();
console.log('ok   replacement and disposal release pending work, active tracking continues in the background');
