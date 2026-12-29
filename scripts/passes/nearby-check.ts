/** Compare the Nearby shortcut with an unscreened worker scan at the poles. */
import assert from 'node:assert/strict';
import { json2satrec } from 'satellite.js';
import { epochToGmst, epochToUnix } from '../../src/astro/epoch';
import { EARTH_RADIUS_EQ_KM } from '../../src/constants';
import { orbitOmm } from '../../src/game/sim';
import { nearbyCandidates } from '../../src/passes/pass-filters';
import type { PassRequest, PassResponse, SatellitePass } from '../../src/passes/pass-types';

let rows: SatellitePass[] = [];
Object.assign(globalThis, { self: { postMessage(message: PassResponse) {
  if (message.type === 'result') rows = message.passes;
} } });
await import('../../src/passes/pass-worker');

const startEpoch = 26365.5;
const sats = [40, 140, 65.3, 114.7, 67.3, 112.7, 90].map((incDeg, colorIndex) => {
  const noradId = 99001 + colorIndex;
  const orbit = {
    incDeg, altKm: 525, t0: epochToUnix(startEpoch), raanDeg: epochToGmst(startEpoch) - 90, u0Deg: 90,
  };
  const omm = orbitOmm(orbit, 'local', noradId);
  const rec = json2satrec(omm as never);
  return {
    noradId, name: 'local', colorIndex, stdMag: null, omm,
    inclination: rec.inclo, semiMajorAxis: rec.a * EARTH_RADIUS_EQ_KM, eccentricity: rec.ecco,
  };
});

for (const [lat, alt] of [[90, 0], [-90, 2835], [88, 0], [-88, 0]]) {
  function scan(satellites: typeof sats) {
    const data: PassRequest = {
      type: 'compute', satellites, observerLat: lat, observerLon: 0, observerAlt: alt,
      startEpoch, durationDays: 1, minElevation: 0, stepMinutes: 3,
    };
    rows = [];
    self.onmessage!({ data } as MessageEvent);
    return rows;
  }
  const candidates = nearbyCandidates(sats, { lat, alt });
  assert(!candidates.includes(sats[0]) && !candidates.includes(sats[1]), 'skip both distant orbits');
  const all = scan(sats);
  const edge = Math.abs(lat) === 90 ? sats[4] : sats[2];
  const grazing = all.filter(p => p.satNoradId === edge.noradId);
  assert(grazing.length && grazing.every(p => p.maxEl > 0 && p.maxEl < 0.5));
  assert.deepEqual(scan(candidates), all, 'all of the rises at ' + lat + '° must survive preselection');
  console.log('ok  ', lat, 'degrees,', alt, 'm,', grazing.length, 'grazing passes,', all.length, 'total');
}
