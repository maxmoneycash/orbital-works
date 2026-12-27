/** Local UTC and SGP4 references across the two-digit TLE year pivot.
 * Run with tsx scripts/time/epoch-check.ts. No browser or data downloads. */
import assert from 'node:assert/strict';
import { propagate } from 'satellite.js';
import { dateToEpoch, epochToDate, epochToDatetimeStr, epochToUnix, normalizeEpoch, unixToEpoch } from '../../src/astro/epoch';
import { orbitOmm } from '../../src/game/sim';
import { ForecastClock, nextPassIndex, passEpoch } from '../../src/passes/pass-time';
import type { PassRequest, SatellitePass } from '../../src/passes/pass-types';
import { TimeSystem } from '../../src/simulation/time-system';

const yearEnds = [1955, 1956, 1957, 1999, 2000, 2024, 2026, 2055, 2056, 2057];
for (const year of yearEnds) {
  const midnight = Date.UTC(year + 1, 0, 1) / 1000;
  const canonical = unixToEpoch(midnight);
  for (const delta of [-400 * 86400, -2 * 86400, -60, -1, 1, 60, 2 * 86400, 400 * 86400]) {
    const system = new TimeSystem();
    system.currentEpoch = unixToEpoch(midnight - delta);
    system.timeMultiplier = Math.sign(delta);
    system.update(Math.abs(delta));
    assert.equal(system.currentEpoch, canonical, 'midnight after ' + year + ' with step ' + delta);
    assert.equal(system.getDatetimeStr(), (year + 1) + '-01-01 00:00:00 UTC');
  }
  for (const delta of [-3600, -1, 0, 1, 3600]) {
    const date = new Date((midnight + delta) * 1000);
    assert.equal(epochToDate(dateToEpoch(date)).getTime(), date.getTime());
    const raw = unixToEpoch(midnight - 43200) + (43200 + delta) / 86400;
    assert.equal(epochToDate(raw).getTime(), date.getTime());
    assert.equal(epochToDatetimeStr(normalizeEpoch(raw)), epochToDatetimeStr(dateToEpoch(date)));
  }
}
assert.equal(epochToDatetimeStr(57001), '1957-01-01 00:00:00 UTC');
assert.equal(epochToDatetimeStr(56001), '2056-01-01 00:00:00 UTC');
assert.equal(epochToDatetimeStr(56367), '2057-01-01 00:00:00 UTC');
assert.equal(epochToDatetimeStr(57000), '1956-12-31 00:00:00 UTC');
console.log('ok   signed simulation steps, year ends, leap days and the 1957–2056 TLE pivot');

const messages: any[] = [];
Object.assign(globalThis, {
  __DATA_MIRROR__: '', __CELESTRAK_BASE__: '',
  self: globalThis, postMessage(message: unknown) { messages.push(message); },
});
const { calculatePosition, parseOMM, parseTLE } = await import('../../src/astro/propagator');
await import('../../src/data/tle-parse-worker');
function parsedEpoch(data: object) {
  messages.length = 0;
  self.onmessage!({ data } as MessageEvent);
  return messages[0].results[0].epochDays;
}
for (const [yy, year] of [['56', 2056], ['57', 1957], ['99', 1999], ['00', 2000]] as const) {
  const line1 = '1 25544U 98067A   ' + yy + '001.50000000  .00013135  00000-0  24232-3 0  9996';
  const line2 = '2 25544  51.6433 338.7196 0002454  10.2299  71.9405 15.50029376432393';
  const sat = parseTLE('test', line1, line2)!;
  assert.equal(sat.epochDays, +yy * 1000 + 1.5);
  assert.equal(parsedEpoch({ entries: [['test', line1, line2]] }), sat.epochDays);
  assert.equal(epochToUnix(sat.epochDays), Date.UTC(year, 0, 1, 12) / 1000);
}
function elements(year: number) {
  const orbit = { t0: Date.UTC(year, 11, 31, 12) / 1000, altKm: 525, incDeg: 97, raanDeg: 43, u0Deg: 25 };
  return orbitOmm(orbit, 'local', 99001);
}
for (const year of [1956, 1957, 1999, 2000, 2056, 2057]) {
  const omm = elements(year);
  const sat = parseOMM(omm)!;
  assert.equal(epochToUnix(sat.epochDays), Date.UTC(year, 11, 31, 12) / 1000);
  assert.equal(parsedEpoch({ ommRecords: [omm] }), sat.epochDays);
  const date = new Date(Date.UTC(year + 1, 0, 1, 0, 0, 2));
  const expected = propagate(sat.satrec, date)!.position;
  const point = calculatePosition(sat, sat.epochDays + 0.5 + 2 / 86400);
  assert.ok(Math.hypot(point.x - expected.x, point.y - expected.z, point.z + expected.y) < 1e-6);
}
console.log('ok   worker and direct parsers retain TLE history and full OMM years, positions match UTC SGP4');

await import('../../src/passes/pass-worker');
function forecast(startEpoch: number, omm: Record<string, unknown>, durationDays: number): SatellitePass[] {
  const data: PassRequest = {
    type: 'compute', satellites: [{ noradId: 99001, name: 'local', colorIndex: 0, stdMag: null, omm }],
    startEpoch, durationDays, stepMinutes: 3, minElevation: 0, observerLat: 51.4769, observerLon: 0, observerAlt: 0,
  };
  messages.length = 0;
  self.onmessage!({ data } as MessageEvent);
  return messages.find(reply => reply.type === 'result').passes;
}
for (const year of [1956, 1999, 2026, 2056]) {
  const midnight = Date.UTC(year + 1, 0, 1) / 1000;
  const start = unixToEpoch(midnight - 43200), jan = unixToEpoch(midnight);
  const omm = elements(year);
  const rows = forecast(start, omm, 1);
  const newYearRows = forecast(jan, omm, 0.5);
  const clock = new ForecastClock(1);
  clock.begin(start);
  assert.equal(clock.covers(jan), true);
  assert.ok(rows.some(p => epochToUnix(p.aosEpoch) < midnight));
  assert.ok(newYearRows.length > 0);
  for (const p of rows) {
    const rise = epochToUnix(p.aosEpoch), set = epochToUnix(p.losEpoch);
    assert.ok(rise >= midnight - 43200 && rise < midnight + 43200 && set > rise);
    assert.ok(Math.abs(set - rise - p.durationSec) < 0.001);
  }
  const continued = rows.filter(p => epochToUnix(p.losEpoch) > midnight);
  assert.equal(continued.length, newYearRows.length);
  for (const [index, p] of newYearRows.entries()) {
    const original = continued[index];
    assert.ok(Math.abs(epochToUnix(original.aosEpoch) - epochToUnix(p.aosEpoch)) < 0.1);
    assert.equal(rows[nextPassIndex(rows, p.maxElEpoch)], original);
    const aligned = passEpoch(p.maxElEpoch, original.aosEpoch);
    assert.ok(aligned > original.aosEpoch && aligned < original.losEpoch);
  }
}
console.log('ok   a one-day forecast matches a fresh January scan at both endpoints and ordinary rollovers');
