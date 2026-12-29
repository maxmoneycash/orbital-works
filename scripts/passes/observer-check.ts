/** Local twilight, date and location fixtures. No browser or device access. */
import assert from 'node:assert/strict';
import { dateToEpoch, epochToGmst, epochToUnix } from '../../src/astro/epoch';
import { sunAltitude } from '../../src/astro/eclipse';
import { computeSunEcliptic, sunDirectionECI } from '../../src/astro/sun-core';
import { orbitOmm } from '../../src/game/sim';
import { inTwilight, observationTimes, observationWindow } from '../../src/passes/observer';
import type { PassRequest, PassResponse, SatellitePass } from '../../src/passes/pass-types';
import type { ObserverLocation } from '../../src/stores/observer.svelte';
import { fixture } from '../world/command-fixture.mjs';

const when = (iso: string) => dateToEpoch(new Date(iso));
const noon = when('2026-12-28T12:00Z');
const greenwich = { name: '', lat: 51.4769, lon: -0.0005, alt: 46 };
const sydney = { name: '', lat: -33.86, lon: 151.2, alt: 0 };

function checkInterval(epoch: number, location: ObserverLocation, entry: number, exit: number) {
  const w = observationWindow(epoch, location);
  assert(w && w.end !== null);
  const sun = (t: number) => sunAltitude(t, location.lat, location.lon, location.alt, epochToGmst(t) * Math.PI / 180);
  assert(w.start >= epoch && w.start <= epoch + 1 && w.end > w.start);
  assert(Math.abs(sun(w.start) - entry) < 0.001);
  assert(Math.abs(sun(w.end) - exit) < 0.001);
  for (let t = w.start; t < w.end; t += 1 / 1440) assert(inTwilight(sun(t)), String(sun(t)));
  return { ...w, end: w.end };
}

const evening = checkInterval(noon, greenwich, -6, -18);
const morning = checkInterval(noon, sydney, -18, -6);
assert.notEqual(evening.start, morning.start);
const current = observationWindow(evening.start + 1 / 86400, greenwich);
assert(current?.active && current.end && Math.abs(current.end - evening.end) < 1 / 86400);
assert.equal(observationTimes(current, 'UTC').start, 'Now');
const dawn = checkInterval(evening.end, greenwich, -18, -6);
assert(dawn.start > evening.end);
assert.equal(observationTimes(dawn, 'UTC').start.slice(0, 6), '29 Dec');
assert.equal(observationTimes(dawn, 'America/Los_Angeles').start.slice(0, 6), '28 Dec');

const summer = checkInterval(when('2026-06-21T12:00Z'), greenwich, -6, -6);
assert.match(observationTimes(summer, 'UTC').end!, /^22 Jun /);
checkInterval(when('2026-12-28T00:00Z'), { ...greenwich, lat: 78.22, lon: 15.64 }, -18, -18);
const pole = { ...greenwich, lat: 90 };
assert.equal(observationWindow(noon, pole), null);
assert.equal(observationWindow(when('2026-06-21T12:00Z'), pole), null);
assert.equal(observationWindow(when('2026-11-01T00:00Z'), pole)?.end, null);
const year = checkInterval(when('2026-12-31T23:59Z'), greenwich, -18, -6);
assert.match(observationTimes(year, 'UTC').start, /^1 Jan /);
assert.match(observationTimes(year, 'America/Los_Angeles').start, /^31 Dec /);
const fold = { start: when('2026-11-01T08:45Z'), end: when('2026-11-01T09:15Z'), active: false };
assert.deepEqual(observationTimes(fold, 'America/Los_Angeles'), { start: '1 Nov 01:45 PDT', end: '01:15 PST' });
console.log('ok   twilight follows the observer, active interval, local midnight, polar seasons and clock changes');

// At the equator with the Sun on the geocentric horizon the observer's
// displacement is perpendicular to the ray. Use the actual seasonal range.
for (const epoch of [noon, when('2026-06-21T12:00Z')]) {
  const dir = sunDirectionECI(epoch);
  const distanceKm = computeSunEcliptic(epoch).rAU * 149_597_870.7;
  const gmst = Math.atan2(dir.y, dir.x) + Math.PI / 2;
  const expected = -Math.atan2(6378.137, distanceKm) * 180 / Math.PI;
  assert(Math.abs(sunAltitude(epoch, 0, 0, 0, gmst) - expected) < 1e-9);
}

let rows: SatellitePass[] = [];
Object.assign(globalThis, {
  self: { postMessage(message: PassResponse) { if (message.type === 'result') rows = message.passes; } },
});
await import('../../src/passes/pass-worker');
for (const [sign, summerDay, winterDay] of [[1, '06-21', '12-21'], [-1, '12-21', '06-21']] as const) {
  const summerNoon = when(`2026-${summerDay}T12:00Z`);
  const site = { name: '', lat: sign * 60.75, lon: 0, alt: 0 };
  assert.equal(observationWindow(summerNoon, site), null, 'the Sun stays above −6° even at midnight');
  const winter = checkInterval(when(`2026-${winterDay}T00:00Z`), { ...site, lat: sign * 84.38 }, -18, -18);
  const minutes = (winter.end - winter.start) * 1440;
  assert(minutes > 117 && minutes < 120, 'a short winter window straddles noon');

  // Real SGP4 passes across local midnight must agree with that summer sky.
  const satellites = Array.from({ length: 20 }, (_, plane) => {
    const orbit = { altKm: 525, incDeg: 97, t0: epochToUnix(summerNoon), raanDeg: 43 * plane, u0Deg: 25 * plane };
    const noradId = 99001 + plane;
    return { noradId, name: 'local', colorIndex: 0, stdMag: null, omm: orbitOmm(orbit, 'local', noradId) };
  });
  function scan(visibility: 'all' | 'observable') {
    const data: PassRequest = {
      type: 'compute', satellites, visibility, startEpoch: summerNoon + 11.5 / 24, durationDays: 1 / 24,
      observerLat: site.lat, observerLon: site.lon, observerAlt: site.alt, minElevation: 0, stepMinutes: 3,
    };
    rows = [];
    self.onmessage!({ data } as MessageEvent);
    return rows;
  }
  const all = scan('all');
  assert.equal(all.length, sign === 1 ? 9 : 11);
  assert(all.every(row => !row.eclipsed && row.sunAlt > -6));
  assert.equal(scan('observable').length, 0);
}
console.log('ok   solar parallax and high-latitude twilight agree with pass visibility in both hemispheres');

const data = new Map([['orbital_observer', '{"lat":42}'], ['orbital_lite_mode', 'false']]);
const f = fixture(true, false, { data });
const { observer } = f;
observer.load();
assert.equal(observer.chosen, false);
for (const edit of [{ lat: null }, { lon: '' }, { alt: null }, { lat: -91 }, { lon: 181 }, { alt: Infinity }]) {
  assert.equal(observer.setLocation(edit), false);
}
assert.equal(observer.chosen, false);
assert.equal(observer.location.lat, greenwich.lat);
assert.equal(data.get('orbital_observer'), '{"lat":42}');

const requests: { apply: () => void; fail: () => void }[] = [];
f.page.navigator.geolocation = {
  getCurrentPosition(apply: () => void, fail: () => void) { requests.push({ apply, fail }); },
};
const locate = () => observer.requestLocation(() => observer.setLocation(sydney));
locate();
assert(observer.locating);
observer.cancelLocationRequest(); // A manual edit has started but has not blurred.
requests[0].apply();
assert.equal(observer.chosen, false);
locate();
observer.setFromLatLon(0, 0, 0);
requests[1].apply();
assert.equal(observer.location.lat, 0);
assert.equal(observer.locating, false);
locate();
locate();
requests[2].fail();
assert(observer.locating && !observer.locationFailed);
requests[3].fail();
assert(!observer.locating && observer.locationFailed);
locate();
requests[4].apply();
assert.deepEqual(JSON.parse(data.get('orbital_observer')!), sydney);
assert(!observer.locating && !observer.locationFailed);
f.page.navigator.geolocation = { getCurrentPosition() { throw new Error('blocked'); } };
locate();
assert(!observer.locating && observer.locationFailed);
assert.deepEqual(JSON.parse(data.get('orbital_observer')!), sydney);
console.log('ok   invalid edits and late location replies leave the latest observer intact');

// One synthetic terrain cell at the equator. A missing sensor altitude and
// a measured zero have different meanings even when the terrain arrives late.
const grid = new ArrayBuffer(4320 * 2160 * 2);
new DataView(grid).setInt16(1080 * 4320 * 2, 2678);
f.page.fetch = async () => ({ ok: true, arrayBuffer: async () => grid });
const pending = observer.prepareElevation();
const position = (altitude: number | null) => observer.setFromPosition({ latitude: 0, longitude: 0, altitude });
position(null);
assert.equal(observer.location.alt, 0);
await pending;
assert.equal(observer.location.alt, 2678);
for (const [sensor, expected] of [[0, 0], [456.2, 456], [null, 2678]]) {
  position(sensor);
  assert.equal(JSON.parse(data.get('orbital_observer')!).alt, expected);
}
f.destroy();
console.log('ok   missing sensor altitude uses local terrain without replacing measured metres');
