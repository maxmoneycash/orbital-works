/** Run with npx tsx scripts/passes/forecast-check.ts. Exercise Command's
 * orbital elements in the actual pass worker with a deterministic clock. */
import assert from 'node:assert/strict';
import { json2satrec, propagate } from 'satellite.js';
import { getAzEl } from '../../src/astro/az-el';
import { earthShadowFactor, sunAltitude } from '../../src/astro/eclipse';
import { epochToGmst, epochToUnix, normalizeEpoch, unixToEpoch } from '../../src/astro/epoch';
import { computePhaseAngle, estimateVisualMagnitude, observerEci, slantRange } from '../../src/astro/magnitude';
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

// The 66° pass turns from 97° to 79° in a single sky-path sample. Use
// independent, tenth-second SGP4 positions to measure time inside each view.
const high = nearby[2];
const rec = json2satrec(lookout(525).omm as never);
const reference = Array.from({ length: Math.floor(high.durationSec * 10) }, (_, i) => {
  const t = high.aosEpoch + (i + 0.5) / 864000;
  const { x, y, z } = propagate(rec, new Date(Math.round(epochToUnix(t) * 1000)))!.position;
  return getAzEl(x, y, z, epochToGmst(t) * Math.PI / 180, 51.4769, 0, 0);
});
for (const test of [
  { from: 80, to: 85 },
  { from: 359, to: 1 },
  { from: 0, to: 10 },
  { from: 0, to: 360, mask: [80, 0, 0, 0, 0, 0, 0, 0] },
  { from: 0, to: 360, mask: [0, 80, 80, 0, 0, 0, 0, 0] },
  { from: 45, to: 135, mask: [80, 80, 0, 80, 80, 80, 80, 80], ceiling: 65 },
]) {
  const { from, to, mask, ceiling = 90 } = test;
  const visible = reference.filter(({ az, el }) => {
    if (el > ceiling || (from <= to ? az < from || az > to : az < from && az > to)) return false;
    if (!mask) return true;
    const i = Math.floor(az / 45), f = az / 45 - i;
    return el >= mask[i] * (1 - f) + mask[(i + 1) % 8] * f;
  }).length / 10;
  assert.ok(visible >= 2);
  for (const stepMinutes of [1, 3]) {
    const matches = (minDuration: number) => predict({
      startEpoch: high.aosEpoch - 60 / 86400, durationDays: 900 / 86400, stepMinutes,
      azFrom: from, azTo: to, maxElevation: ceiling,
      horizonMask: mask?.map((minEl, i) => ({ az: i * 45, minEl })), minDuration,
    }).length;
    const description = JSON.stringify({ ...test, stepMinutes, visible });
    assert.equal(matches(0), 1, description);
    assert.equal(matches(Math.floor(visible - 0.5)), 1, description);
    assert.equal(matches(Math.ceil(visible + 0.5)), 0, description);
  }
}
assert.equal(predict({ azFrom: 96, azTo: 97, minElevation: 66 }).length, 0,
  'crossing the azimuth and reaching the elevation at separate times must not qualify');
console.log('ok   narrow azimuth sectors, north crossings and sloped masks count only the time in view');

const current = nearby[0];
const endDuringPass = predict({ durationDays: current.maxElEpoch - start });
assert.equal(endDuringPass.length, 1);
near(endDuringPass[0].losEpoch, current.losEpoch, 1 / 86400);
const startsDuringPass = predict({ startEpoch: current.maxElEpoch, durationDays: 1 / 1440 });
near(startsDuringPass[0].aosEpoch, current.aosEpoch, 1 / 86400);
near(startsDuringPass[0].losEpoch, current.losEpoch, 1 / 86400);
console.log('ok   forecast boundaries preserve the full rise and set of an active pass');

// Refresh an hour past the peak on Jan 1, with the true rise still on Dec 31.
const medium = [lookout(20200)];
const long = predict({ satellites: medium })[1];
assert.ok(long.durationSec > 6 * 3600);
for (const stepMinutes of [1, 3]) {
  for (const durationDays of [1, 1 / 1440]) {
    const [active] = predict({
      satellites: medium, startEpoch: normalizeEpoch(long.maxElEpoch + 1 / 24), durationDays, stepMinutes,
    });
    assert.ok(active, 'active medium-orbit pass must be retained');
    near(epochToUnix(active.aosEpoch), epochToUnix(long.aosEpoch), 0.1);
    near(epochToUnix(active.losEpoch), epochToUnix(long.losEpoch), 0.1);
    near(epochToUnix(active.maxElEpoch), epochToUnix(long.maxElEpoch), 1);
    near(active.maxEl, long.maxEl, 0.01);
    assert.ok(active.skyPath.length < 250, 'a multi-hour pass should not retain thousands of points');
    assert.ok(active.skyPath[0].el < 0.01 && active.skyPath.at(-1)!.el < 0.01);
  }
}
console.log('ok   active multi-hour passes retain their full orbit across a year boundary and a short forecast');

// Full passes sampled independently every second in medium orbit or every
// tenth of a second in low orbit. Include dusk, dawn, and a shadow entry
// that leaves the spacecraft lit only while it is low above the horizon.
for (const [altKm, plane, offsetSec] of [
  [20200, 14, 0], [20200, 9, 66000], [525, 13, 25200], [525, 21, 16400],
  [525, 20, 16650], [525, 21, 22200], [525, 0, 23500],
]) {
  const low = altKm === 525;
  const orbit = { altKm, incDeg: low ? 97 : 55, t0: epochToUnix(start), raanDeg: 43 * plane, u0Deg: 25 * plane };
  const sat = { ...lookout(altKm), stdMag: low ? 1.5 : -1.4, omm: orbitOmm(orbit, 'local', 99001) };
  const job = { satellites: [sat], startEpoch: start + offsetSec / 86400, durationDays: 1 / 1440, observerAlt: 46 };
  const [pass] = predict(job);
  const orbitRec = json2satrec(sat.omm as never);
  const step = low ? 0.1 : 1;
  const lit = [];
  for (let s = step / 2; s < pass.durationSec; s += step) {
    const t = pass.aosEpoch + s / 86400, gmst = epochToGmst(t) * Math.PI / 180;
    if (sunAltitude(t, 51.4769, 0, 46, gmst) >= -6) continue;
    const pos = propagate(orbitRec, new Date(Math.round(epochToUnix(t) * 1000)))!.position;
    const dir = sunDirectionECI(t);
    if (earthShadowFactor(pos.x, pos.y, pos.z, dir) <= 0) continue;
    const { az, el } = getAzEl(pos.x, pos.y, pos.z, gmst, 51.4769, 0, 46);
    const obs = observerEci(51.4769, 0, 46, gmst);
    const mag = estimateVisualMagnitude(sat.stdMag, slantRange(pos, obs), computePhaseAngle(pos, dir, obs), el);
    lit.push({ az, el, mag });
  }
  assert.ok(lit.length);
  if (!low) assert.ok(pass.sunAlt > 0 && lit.length > 3600, 'over an hour in darkness despite a daylight peak');
  for (const visibility of ['observable', 'visible'] as const) {
    for (const [minElevation, maxElevation, azFrom, azTo] of [[0, 90, 0, 360], [15, 90, 0, 360], [2, 90, 315, 45], [5, 20, 0, 360]]) {
      const view = lit.filter(({ az, el, mag }) => el >= minElevation && el <= maxElevation
        && (azFrom === 0 || az >= azFrom || az <= azTo) && (visibility === 'observable' || mag <= 5));
      const seconds = view.length * step;
      for (const stepMinutes of [1, 3]) {
        const scan = (minDuration: number) => predict({ ...job, visibility, minElevation, maxElevation, azFrom, azTo, stepMinutes, minDuration });
        const description = JSON.stringify({ altKm, plane, offsetSec, visibility, minElevation, seconds, stepMinutes });
        const [row] = scan(0);
        assert.equal(!!row, !!view.length, description);
        if (!row) continue;
        near(row.durationSec, pass.durationSec, 0.1);
        near(row.peakMag!, Math.min(...view.map(p => p.mag)), 0.08);
        if (seconds > 2) assert.equal(scan(Math.min(3600, Math.floor(seconds - 2))).length, 1, description);
        if (seconds < 3598) assert.equal(scan(Math.ceil(seconds + 2)).length, 0, description);
      }
    }
  }
  const unknown = { ...job, satellites: [{ ...sat, stdMag: null }] };
  assert.equal(predict({ ...unknown, visibility: 'observable' })[0].peakMag, null);
  assert.equal(predict({ ...unknown, visibility: 'visible' }).length, 0);
}
console.log('ok   sunlight, dark sky, magnitude and the allowed angles must overlap for the requested duration');

// One satellite stays up. The other sets during the scan after more than a
// full day above the horizon. Neither has a rise inside the search bound.
for (const altKm of [35786, 33000]) {
  const orbit = { altKm, incDeg: 0.1, t0: epochToUnix(start), raanDeg: epochToGmst(start) + 60, u0Deg: 0 };
  const sat = { ...lookout(altKm), omm: orbitOmm(orbit, 'LOOKOUT-1', 99001) };
  assert.equal(predict({ satellites: [sat] }).length, 0);
}
console.log('ok   continuously visible and slow-drifting satellites never get an artificial rise');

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
