/** Run with tsx scripts/passes/grazing-check.ts. The local reference samples
 * actual SGP4 elevations without using the pass worker. */
import assert from 'node:assert/strict';
import { json2satrec, propagate } from 'satellite.js';
import { getAzEl } from '../../src/astro/az-el';
import { epochToGmst, epochToUnix } from '../../src/astro/epoch';
import { orbitOmm } from '../../src/game/sim';
import type { PassRequest, PassResponse, SatellitePass } from '../../src/passes/pass-types';

let rows: SatellitePass[] = [];
Object.assign(globalThis, {
  self: { postMessage(message: PassResponse) { if (message.type === 'result') rows = message.passes; } },
});
await import('../../src/passes/pass-worker');

const start = 26365.5; // 2026-12-31 12:00 UTC
const t0 = epochToUnix(start);
const seconds = (t: number) => (t - start) * 86400;
type Case = { plane: number; lat: number; center: number; duration: number; lon?: number; alt?: number };
const cases: Case[] = [
  { plane: 0, lat: 51.991, center: 6840, duration: 19 },
  { plane: 1, lat: 50.47845, center: 17820, duration: 64 },
  { plane: 3, lat: 51.23532, center: 56700, duration: 104 },
];

function satellite({ plane, lon = 0 }: Case, incDeg = 97) {
  // Same orbits as stream-check. Rotate observer and orbit together to
  // exercise the observer normal away from the Greenwich meridian too.
  const orbit = { altKm: 525, incDeg, t0, raanDeg: 43 * plane + lon, u0Deg: 25 * plane };
  return { noradId: 99001, name: 'local', colorIndex: 0, stdMag: null, omm: orbitOmm(orbit, 'local', 99001) };
}

function reference(test: Case) {
  const rec = json2satrec(satellite(test).omm as never);
  function elevation(t: number) {
    const { x, y, z } = propagate(rec, new Date(Math.round((t0 + t) * 1000)))!.position;
    const gmst = epochToGmst(start + t / 86400) * Math.PI / 180;
    return getAzEl(x, y, z, gmst, test.lat, test.lon ?? 0, test.alt ?? 0).el;
  }
  let peak = -90, peakTime = 0, first: number | undefined, last: number | undefined;
  for (let t = test.center - 300; t <= test.center + 300; t++) {
    const el = elevation(t);
    if (el > peak) { peak = el; peakTime = t; }
    if (el > 0) { first ??= t; last = t; }
  }
  if (first == null || last == null) return { peak, pass: null };
  function crossing(below: number, above: number) {
    for (let i = 0; i < 10; i++) {
      const mid = (below + above) / 2;
      if (elevation(mid) < 0) below = mid;
      else above = mid;
    }
    return above;
  }
  return { peak, pass: { rise: crossing(first - 1, first), set: crossing(last + 1, last), peakTime } };
}

function scan(test: Case, overrides: Partial<PassRequest> = {}) {
  const data: PassRequest = {
    type: 'compute', satellites: [satellite(test)], startEpoch: start + (test.center - 360) / 86400,
    durationDays: 720 / 86400, minElevation: 0, stepMinutes: 3,
    observerLat: test.lat, observerLon: test.lon ?? 0, observerAlt: test.alt ?? 0, ...overrides,
  };
  rows = [];
  self.onmessage!({ data } as MessageEvent);
  return rows;
}

function near(a: number, b: number, tolerance: number) {
  assert.ok(Math.abs(a - b) < tolerance, a + ' vs ' + b);
}

for (const test of [...cases, { ...cases[0], lon: -73.2 }]) {
  const { peak, pass } = reference(test);
  assert.ok(pass);
  near(pass.set - pass.rise, test.duration, 0.1);
  for (const stepMinutes of [1, 3]) {
    for (let offset = 0; offset < stepMinutes * 60; offset += 10) {
      const startEpoch = start + (test.center - 360 + offset) / 86400;
      const result = scan(test, { startEpoch, stepMinutes });
      assert.equal(result.length, 1, 'one pass regardless of scan phase');
      const row = result[0];
      near(seconds(row.aosEpoch), pass.rise, 0.06);
      near(seconds(row.losEpoch), pass.set, 0.06);
      near(seconds(row.maxElEpoch), pass.peakTime, 1);
      near(row.maxEl, peak, 0.0001);
      near(row.durationSec, test.duration, 0.12);
      assert.equal(row.skyPath[0].t, row.aosEpoch);
      assert.equal(row.skyPath.at(-1)?.t, row.losEpoch);
      assert.ok(row.skyPath.some(p => p.t === row.maxElEpoch));
    }
  }
}
console.log('ok   19, 64 and 104 second passes agree with independent SGP4 across scan phases and longitudes');

const short = cases[0];
for (const miss of [{ ...short, lat: 51.97863 }, { ...short, alt: 500 }]) {
  const { peak, pass } = reference(miss);
  assert.equal(pass, null);
  assert.ok(peak < 0 && peak > -0.01);
  for (let offset = 0; offset < 180; offset += 10) {
    const startEpoch = start + (miss.center - 360 + offset) / 86400;
    assert.equal(scan(miss, { startEpoch }).length, 0);
  }
}
assert.equal(scan(short, { minElevation: 0.01 }).length, 0);
assert.equal(scan(short, { minElevation: 0.005 }).length, 1);
assert.equal(scan(short, { minDuration: 20 }).length, 0);
assert.equal(scan(short, { minDuration: 18 }).length, 1);
assert.equal(scan(short, { horizonMask: [{ az: 0, minEl: 0.01 }] }).length, 0);
console.log('ok   sub-horizon approaches stay excluded and duration, elevation and horizon masks still apply');

// The 19 s pass rises at +6754 s and sets at +6773 s. Its peak can lie
// inside the only interval, including a shortened final interval.
const startEpoch = start + 6660 / 86400;
for (const end of [6840, 6780, 6760]) {
  const result = scan(short, { startEpoch, durationDays: (end - 6660) / 86400 });
  assert.equal(result.length, 1);
  near(result[0].durationSec, 19, 0.1);
}
assert.equal(scan(short, { startEpoch, durationDays: 90 / 86400 }).length, 0);
console.log('ok   the first and final forecast intervals respect rise time and retain the full set');

// Compare the sharp turn at zenith against independent millisecond samples.
// Shifting the job by one second must not make a high pass disappear.
const polar = satellite(cases[0], 90);
const rec = json2satrec(polar.omm as never);
function polarScan(lat: number, stepMinutes: number, offset: number, filters: Partial<PassRequest>) {
  return scan(cases[0], {
    satellites: [polar], observerLat: lat, stepMinutes, ...filters,
    startEpoch: start + ((lat > 0 ? 0 : 2800) + offset) / 86400, durationDays: 2500 / 86400,
  });
}
for (const lat of [89.919, 89.92, 89.93, 90, -89.92, -90]) {
  const center = lat > 0 ? 1428 : 4285;
  const sectors = new Set<number>();
  let peak = -90, peakTime = 0, peakAz = 0, above = 0, east = 0, west = 0;
  for (let ms = -8000; ms <= 8000; ms++) {
    const t = center + ms / 1000;
    const { x, y, z } = propagate(rec, new Date((t0 + center) * 1000 + ms))!.position;
    const { az, el } = getAzEl(x, y, z, epochToGmst(start + t / 86400) * Math.PI / 180, lat, 0, 0);
    if (el > peak) { peak = el; peakTime = t; peakAz = az; }
    if (el >= 89) above++;
    if (el >= 85) sectors.add(Math.floor(az / 10) * 10);
    if (el >= 85 && az >= 70 && az <= 80) east++;
    if (el >= 85 && az >= 290 && az <= 300) west++;
  }
  for (const step of [1, 3]) {
    for (let offset = 0; offset < step * 60; offset += lat === 89.92 ? 1 : 17) {
      const pass = polarScan(lat, step, offset, { minElevation: 89 });
      assert.equal(pass.length, Number(peak >= 89), JSON.stringify({ lat, step, offset, peak }));
      if (pass.length) {
        near(pass[0].maxEl, peak, 0.001);
        near(seconds(pass[0].maxElEpoch), peakTime, 0.003);
        // At exact zenith the azimuth is undefined.
        if (Math.abs(lat) < 90) near(pass[0].maxElAz, peakAz, 0.1);
      }
    }
    for (const [minElevation, azFrom, azTo, ms] of [
      [89, 0, 360, above], [85, 70, 80, east], [85, 290, 300, west],
    ]) {
      const rows = polarScan(lat, step, 0, { minElevation, azFrom, azTo, minDuration: 1 });
      assert.equal(rows.length, Number(ms >= 1000), JSON.stringify({ lat, step, minElevation, azFrom, ms }));
    }
    if (Math.abs(lat) === 90) {
      assert.equal(sectors.size, 2, 'a direct overhead pass occupies two opposite sectors');
      for (let azFrom = 0; azFrom < 360; azFrom += 10) {
        const rows = polarScan(lat, step, 0, { minElevation: 85, azFrom, azTo: azFrom + 10 });
        assert.equal(rows.length, Number(sectors.has(azFrom)), JSON.stringify({ lat, step, azFrom }));
      }
    }
  }
}
console.log('ok   both poles and near-zenith elevation and azimuth filters agree with millisecond SGP4');
