/** Run with npx tsx scripts/passes/forecast-check.ts. Exercise Command's
 * orbital elements in the actual pass worker with a deterministic clock. */
import assert from 'node:assert/strict';
import { epochToGmst, epochToUnix, normalizeEpoch, unixToEpoch } from '../../src/astro/epoch';
import { sunDirectionECI } from '../../src/astro/sun-core';
import { launchOrbit, orbitOmm } from '../../src/game/sim';
import { ForecastClock, nextPassIndex, passEpoch } from '../../src/passes/pass-time';
import type { PassRequest, PassResponse, SatellitePass } from '../../src/passes/pass-types';

let rows: SatellitePass[] = [];
Object.assign(globalThis, {
  self: { postMessage(message: PassResponse) { if (message.type === 'result') rows = message.passes; } },
});
await import('../../src/passes/pass-worker');

const start = 26365.5; // Dec 31, 2026, noon UTC
const env = {
  sun: (unix: number) => sunDirectionECI(unixToEpoch(unix)),
  gmst: (unix: number) => epochToGmst(unixToEpoch(unix)) * Math.PI / 180,
};
function lookout(km: number) {
  const orbit = launchOrbit(km, 97, epochToUnix(start), env);
  return { noradId: 99001, name: 'LOOKOUT-1', colorIndex: 0, stdMag: null, omm: orbitOmm(orbit, 'LOOKOUT-1', 99001) };
}
function predict(overrides: Partial<PassRequest> = {}) {
  const data: PassRequest = {
    type: 'compute', satellites: [lookout(525)], startEpoch: start,
    observerLat: 51.4769, observerLon: 0, observerAlt: 0,
    durationDays: 1, minElevation: 0, stepMinutes: 3, ...overrides,
  };
  rows = [];
  self.onmessage!({ data } as MessageEvent);
  return rows;
}
function near(a: number, b: number, tolerance: number) {
  assert.ok(Math.abs(a - b) < tolerance, a + ' vs ' + b);
}

const nearby = predict();
const fine = predict({ stepMinutes: 0.1 });
assert.equal(nearby.length, 6);
assert.equal(fine.length, nearby.length);
for (const [i, pass] of nearby.entries()) {
  near((pass.aosEpoch - fine[i].aosEpoch) * 86400, 0, 0.1);
  near((pass.maxElEpoch - fine[i].maxElEpoch) * 86400, 0, 1);
  near(pass.maxEl, fine[i].maxEl, 0.02);
  near(pass.maxEl, Math.max(...pass.skyPath.map(p => p.el)), 0.02);
  near(pass.aosAz, fine[i].aosAz, 0.05);
  near(pass.losAz, fine[i].losAz, 0.05);
}
const peaks = (overrides: Partial<PassRequest>) => predict(overrides).map(p => Math.round(p.maxEl));
assert.deepEqual(peaks({ minElevation: 44 }), [66, 53]);
assert.deepEqual(peaks({ maxElevation: 30, minDuration: 300 }), [14, 9, 66, 13, 5, 53]);
assert.deepEqual(peaks({ maxElevation: 30, minDuration: 540 }), [14, 13]);
assert.deepEqual(peaks({ maxElevation: 30, horizonMask: [{ az: 0, minEl: 40 }] }), []);
assert.ok(peaks({ azFrom: 340, azTo: 20 }).length > 0, 'wraparound north sector');
console.log('ok   three-minute scan agrees with a six-second scan, including peaks and elevation bands');

const current = nearby[0];
const endDuringPass = predict({ durationDays: current.maxElEpoch - start });
assert.equal(endDuringPass.length, 1);
near(endDuringPass[0].losEpoch, current.losEpoch, 1 / 86400);
const startsDuringPass = predict({ startEpoch: current.maxElEpoch, durationDays: 1 / 1440 });
near(startsDuringPass[0].aosEpoch, current.aosEpoch, 1 / 86400);
near(startsDuringPass[0].losEpoch, current.losEpoch, 1 / 86400);
console.log('ok   forecast boundaries preserve the full rise and set of an active pass');

const jan = nearby[4];
const live = normalizeEpoch(jan.maxElEpoch);
assert.ok(live > 27001 && jan.aosEpoch < 26367);
assert.equal(nextPassIndex(nearby, live, 99001), 4);
assert.equal(nextPassIndex(nearby, live, 99002), -1);
near(passEpoch(live, jan.aosEpoch), jan.maxElEpoch, 0.01 / 86400);
const remaining = (jan.losEpoch - passEpoch(live, jan.aosEpoch)) * 86400;
assert.ok(remaining > 200 && remaining < 230);
const recomputed = predict({ startEpoch: live });
near(epochToUnix(recomputed[0].aosEpoch), epochToUnix(jan.aosEpoch), 0.1);
assert.equal(nextPassIndex(recomputed, jan.maxElEpoch), 0);
console.log('ok   the same pass is live on both sides of a year rollover recalculation');

const selected = new ForecastClock(3);
const local = new ForecastClock(1);
selected.begin(start, 0);
local.begin(start, 0);
assert.equal(selected.due(start + 0.4, 1, false), false);
assert.equal(local.due(start + 0.4, 1, false), false);
assert.equal(local.due(start + 0.51, 1, false), true);
assert.equal(selected.due(start + 0.51, 1, false), false);
assert.equal(selected.due(live, 1, false), true);
assert.equal(selected.covers(live), true);
assert.equal(selected.due(start - 0.1, 0, false), true);
const dayFour = normalizeEpoch(start + 4);
assert.equal(selected.covers(dayFour), false);
assert.equal(selected.due(dayFour, 65536, true, 4000), false);
assert.equal(selected.due(dayFour, 65536, false, 500), false);
assert.equal(selected.due(dayFour, 0, true, 500), true);
assert.equal(nextPassIndex(nearby, dayFour), -1);
assert.ok(predict({ startEpoch: dayFour, durationDays: 3 }).length > 0);
const changed = predict({ satellites: [lookout(550)] });
assert.ok(Math.abs(nearby[5].aosEpoch - changed[5].aosEpoch) * 86400 > 400);
local.clear();
assert.equal(local.covers(start), false);
assert.equal(local.due(dayFour, 1, false), false);
console.log('ok   forecasts refresh on jumps, age out during long sessions and avoid rapid worker churn');
