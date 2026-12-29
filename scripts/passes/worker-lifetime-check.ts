/** Count allocations and worker starts with real pass scans and a controlled clock. */
import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { orbitOmm } from '../../src/game/sim';
import { PassForecasts } from '../../src/passes/pass-forecasts';
import type { PassRequest, SatellitePass } from '../../src/passes/pass-types';

const page = Object.assign(new EventTarget(), { hidden: false });
const satellites = Array.from({ length: 24 }, (_, i) => {
  const noradId = 99001 + i, name = 'Fixture ' + i;
  const orbit = { altKm: 525, incDeg: 97, t0: Date.UTC(2026, 11, 31, 12) / 1000, raanDeg: 15 * i, u0Deg: 25 * i };
  return { noradId, name, omm: orbitOmm(orbit, name, noradId), colorIndex: 0, stdMag: null };
});
const request: PassRequest = {
  type: 'compute', startEpoch: 26365.5, durationDays: 3, minElevation: 0,
  observerLat: 51.4769, observerLon: 0, observerAlt: 0, satellites,
};
let dates = 0, starts = 0, live = 0;
const replies: (() => void)[] = [];
function deliver() { while (replies.length) replies.shift()!(); }
class LocalWorker {
  onmessage?: (event: MessageEvent) => void;
  stopped = false;
  constructor() { starts++; live++; }
  terminate() { assert.ok(!this.stopped); this.stopped = true; live--; }
  postMessage(data: PassRequest) {
    assert.ok(!this.stopped);
    self.postMessage = reply => replies.push(() => this.onmessage?.({ data: reply } as MessageEvent));
    self.onmessage!({ data } as MessageEvent);
  }
}
Object.assign(globalThis, { Worker: LocalWorker, self: {}, document: page });
Object.defineProperty(globalThis, 'performance', { value: { now: () => 0 } });
await import('../../src/passes/pass-worker');
const forecasts = new PassForecasts({} as never);
const { selected, nearby } = forecasts;
let latest: SatellitePass[] = [];
selected.onResult = rows => { latest = rows; };
const NativeDate = Date;
mock.timers.enable({ apis: ['setTimeout'] });
try {
  globalThis.Date = new Proxy(NativeDate, {
    construct(target, args) { dates++; return Reflect.construct(target, args); },
  });
  let count = 0;
  for (const sat of satellites) {
    selected.compute({ ...request, satellites: [sat] });
    deliver();
    assert.ok(latest.length && latest.every(pass => pass.satNoradId === sat.noradId));
    count += latest.length;
    forecasts.clearSelected();
    mock.timers.tick(2000);
  }
  globalThis.Date = NativeDate;
  const selectionStarts = starts;
  selected.compute({ ...request, satellites: satellites.slice(0, 1) });
  nearby.compute({ ...request, durationDays: 1, stepMinutes: 3 });
  deliver();
  assert.equal(live, 2);
  mock.timers.tick(30_000);
  console.log(`     ${satellites.length} selections, ${count} passes, ${dates} Date objects, workers started ${selectionStarts}, idle after 30s ${live}`);
  assert.ok(dates <= 10 * satellites.length, 'no Date per orbit sample');
  assert.equal(selectionStarts, 1);
  assert.equal(live, 0);

  // An earlier result's idle deadline must never kill a new scan or a parked request.
  const one = { ...request, satellites: satellites.slice(0, 1) };
  selected.compute(one);
  deliver();
  const expected = latest;
  mock.timers.tick(29_000);
  latest = [];
  selected.compute(one);
  mock.timers.tick(2000);
  assert.equal(live, 1);
  assert.ok(selected.isComputing());
  deliver();
  assert.deepEqual(latest, expected);
  page.hidden = true;
  latest = [];
  selected.compute(one);
  mock.timers.tick(60_000);
  assert.equal(live, 0);
  assert.ok(selected.isComputing());
  page.hidden = false;
  page.dispatchEvent(new Event('visibilitychange'));
  deliver();
  assert.ok(!selected.isComputing());
  assert.deepEqual(latest, expected);
  // A result queued before hiding still belongs to the user. Release the worker.
  latest = [];
  selected.compute(one);
  page.hidden = true;
  deliver();
  assert.deepEqual(latest, expected);
  assert.equal(live, 0);
  console.log('ok   idle workers retire, active and parked scans survive prior idle deadlines');
} finally {
  globalThis.Date = NativeDate;
  mock.timers.reset();
}
