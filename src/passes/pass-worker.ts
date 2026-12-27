/**
 * Web Worker for satellite pass prediction.
 * Runs SGP4 propagation and az/el computation off the main thread.
 */
import { twoline2satrec, json2satrec, propagate } from 'satellite.js';
import { epochToUnix, epochToGmst } from '../astro/epoch';
import { getAzEl } from '../astro/az-el';
import { geodeticToEcef } from '../astro/geodetic';
import { sunDirectionECI } from '../astro/sun-core';
import { earthShadowFactor, isSolarEclipsed, solarEclipsePossible, sunAltitude, solarElongation } from '../astro/eclipse';
import { moonPositionECI } from '../astro/moon-observer';
import { computePhaseAngle, observerEci, slantRange, estimateVisualMagnitude } from '../astro/magnitude';
import type { PassRequest, PassResponse, PassPartial, SatellitePass, PassProgress } from './pass-types';

const DEG2RAD = Math.PI / 180;

const EARTH_RATE = 360.98564736629 * DEG2RAD / 86400; // derivative of GMST in rad/s

function stateAtEpoch(satrec: ReturnType<typeof twoline2satrec>, epoch: number) {
  return propagate(satrec, new Date(epochToUnix(epoch) * 1000));
}

function propagateAtEpoch(satrec: ReturnType<typeof twoline2satrec>, epoch: number) {
  return stateAtEpoch(satrec, epoch)?.position ?? null;
}

/**
 * Binary search to refine the horizon crossing time.
 * 12 iterations gives ~0.06 second precision on a 1-minute bracket.
 */
function refineCrossing(
  satrec: ReturnType<typeof twoline2satrec>,
  tLow: number, tHigh: number,
  obsLat: number, obsLon: number, obsAlt: number,
  findRising: boolean,
): number {
  for (let i = 0; i < 12; i++) {
    const tMid = (tLow + tHigh) / 2;
    const pos = propagateAtEpoch(satrec, tMid);
    if (!pos) break;
    const gmst = epochToGmst(tMid) * DEG2RAD;
    const { el } = getAzEl(pos.x, pos.y, pos.z, gmst, obsLat, obsLon, obsAlt);
    if (findRising) {
      if (el >= 0) tHigh = tMid; else tLow = tMid;
    } else {
      if (el < 0) tHigh = tMid; else tLow = tMid;
    }
  }
  return findRising ? tHigh : tLow;
}

interface PassFilters {
  maxElevation: number;
  visibility: 'all' | 'observable' | 'visible';
  azFrom: number;
  azTo: number;
  horizonMask: { az: number; minEl: number }[];
  minDuration: number;
}

function interpolateHorizonMask(az: number, mask: { az: number; minEl: number }[]): number {
  if (mask.length === 0) return 0;
  const n = mask.length;
  let a = ((az % 360) + 360) % 360;
  for (let i = 0; i < n; i++) {
    const cur = mask[i];
    const nxt = mask[(i + 1) % n];
    const az0 = cur.az;
    let az1 = nxt.az;
    if (az1 <= az0) az1 += 360;
    let testAz = a;
    if (testAz < az0) testAz += 360;
    if (testAz >= az0 && testAz <= az1) {
      const frac = (az1 === az0) ? 0 : (testAz - az0) / (az1 - az0);
      return cur.minEl + frac * (nxt.minEl - cur.minEl);
    }
  }
  return 0;
}

/** Test the same elevation band, azimuth sector and local horizon shown
 * on the filter plot. Interpolate elevation where a segment crosses a limit,
 * so even a narrow band between two 10-second samples can be counted. */
function inViewingWindow(
  path: { az: number; el: number; t: number }[], minEl: number, filters: PassFilters,
): boolean {
  const { azFrom, azTo, horizonMask, maxElevation, minDuration } = filters;
  let seconds = 0;
  for (let i = 1; i < path.length; i++) {
    const p = path[i - 1], q = path[i];
    const inAz = azFrom <= azTo ? p.az >= azFrom && p.az <= azTo : p.az >= azFrom || p.az <= azTo;
    if (!inAz) continue;
    const low = Math.min(p.el, q.el), high = Math.max(p.el, q.el);
    const floor = Math.max(low, minEl, interpolateHorizonMask(p.az, horizonMask));
    const ceiling = Math.min(high, maxElevation);
    if (floor > ceiling) continue;
    const fraction = high > low ? (ceiling - floor) / (high - low) : 1;
    seconds += (q.t - p.t) * 86400 * fraction;
    if (seconds + 1e-5 >= minDuration) return true;
  }
  return false;
}

function computePassesForSat(
  noradId: number, name: string, colorIndex: number,
  stdMag: number | null,
  obsLat: number, obsLon: number, obsAlt: number,
  startEpoch: number, durationDays: number, minEl: number,
  stepMinutes: number = 1,
  filters?: PassFilters,
  line1?: string, line2?: string,
  omm?: Record<string, unknown>,
): SatellitePass[] {
  if (!omm && (!line1 || !line2)) return [];
  const satrec = omm ? json2satrec(omm as any) : twoline2satrec(line1!, line2!);
  const passes: SatellitePass[] = [];
  const minuteStep = stepMinutes / 1440.0;
  const endEpoch = startEpoch + durationDays;

  let t = startEpoch;

  // If currently in a pass, back up to find the true AOS
  {
    const pos = propagateAtEpoch(satrec, t);
    if (pos) {
      const gmst = epochToGmst(t) * DEG2RAD;
      let { el } = getAzEl(pos.x, pos.y, pos.z, gmst, obsLat, obsLon, obsAlt);
      if (el > 0) {
        for (let i = 0; i < 30 && el > 0; i++) {
          t -= minuteStep;
          const p2 = propagateAtEpoch(satrec, t);
          if (!p2) break;
          const g2 = epochToGmst(t) * DEG2RAD;
          ({ el } = getAzEl(p2.x, p2.y, p2.z, g2, obsLat, obsLon, obsAlt));
        }
      }
    }
  }

  let inPass = false;
  let currentMaxEl = -90;
  let currentMaxElEpoch = t;
  let currentMaxElAz = 0;
  let currentAosEpoch = 0;
  let currentAosAz = 0;

  function beginPass(below: number, above: number, sample: { az: number; el: number }) {
    inPass = true;
    currentAosEpoch = refineCrossing(satrec, below, above, obsLat, obsLon, obsAlt, true);
    currentAosAz = currentMaxElAz = sample.az;
    currentMaxEl = sample.el;
    currentMaxElEpoch = above;
  }

  // Project onto the observer's geodetic vertical. Its sign gives the same
  // horizon as getAzEl, without computing angles for every point below it.
  const observer = geodeticToEcef(obsLat, obsLon, obsAlt);
  const lon = obsLon * DEG2RAD;
  const cosLat = Math.cos(obsLat * DEG2RAD), sinLat = Math.sin(obsLat * DEG2RAD);
  const observerUp = cosLat * (observer.x * Math.cos(lon) + observer.y * Math.sin(lon)) + sinLat * observer.z;
  let previousRate = 0;
  let previousEpoch = t - minuteStep;

  // Include the last partial interval. Finish an active pass past the end,
  // with a bound for objects that remain continuously visible.
  while (previousEpoch < endEpoch || (inPass && t < endEpoch + 30 * minuteStep)) {
    if (!inPass && t > endEpoch) t = endEpoch;
    const before = previousEpoch;
    previousEpoch = t;
    const state = stateAtEpoch(satrec, t);
    if (!state) { previousRate = 0; t += minuteStep; continue; }
    const { position: pos, velocity } = state;
    const gmstRad = epochToGmst(t) * DEG2RAD;
    const nx = cosLat * Math.cos(gmstRad + lon), ny = cosLat * Math.sin(gmstRad + lon);
    const up = nx * pos.x + ny * pos.y + sinLat * pos.z - observerUp;
    const sample = up >= 0 ? getAzEl(pos.x, pos.y, pos.z, gmstRad, obsLat, obsLon, obsAlt) : null;

    if (sample && sample.el >= 0) {
      previousRate = 0;
      if (!inPass) beginPass(before, t, sample);
      if (sample.el > currentMaxEl) {
        currentMaxEl = sample.el;
        currentMaxElEpoch = t;
        currentMaxElAz = sample.az;
      }
    } else {
      // A short pass can rise and set between two negative samples. Include
      // Earth's rotation in the vertical speed, then probe its zero crossing.
      // Only an actual SGP4 position above the horizon starts a pass.
      const rate = nx * velocity.x + ny * velocity.y + sinLat * velocity.z
        + EARTH_RATE * (nx * pos.y - ny * pos.x);
      let lastAbove = before;
      if (!inPass && previousRate > 0 && rate <= 0) {
        const probe = before + (t - before) * previousRate / (previousRate - rate);
        const p = propagateAtEpoch(satrec, probe);
        if (p) {
          const candidate = getAzEl(p.x, p.y, p.z, epochToGmst(probe) * DEG2RAD, obsLat, obsLon, obsAlt);
          if (candidate.el > 0) {
            beginPass(before, probe, candidate);
            lastAbove = probe;
          }
        }
      }
      previousRate = rate;
      if (inPass) {
        inPass = false;
        const losEpoch = refineCrossing(satrec, lastAbove, t, obsLat, obsLon, obsAlt, false);

        // A three-minute sample can miss the peak by tens of degrees. Locate
        // it within a second before deciding whether the pass clears the mask.
        for (let delta = minuteStep / 2; delta >= 0.5 / 86400; delta /= 2) {
          const center = currentMaxElEpoch;
          for (const test of [center - delta, center + delta]) {
            if (test <= currentAosEpoch || test >= losEpoch) continue;
            const p = propagateAtEpoch(satrec, test);
            if (!p) continue;
            const ae = getAzEl(p.x, p.y, p.z, epochToGmst(test) * DEG2RAD, obsLat, obsLon, obsAlt);
            if (ae.el > currentMaxEl) {
              currentMaxEl = ae.el;
              currentMaxElEpoch = test;
              currentMaxElAz = ae.az;
            }
          }
        }

        if (currentAosEpoch < endEpoch && currentMaxEl >= minEl) {
          // Re-sample sky path at ~10s intervals for accurate filtering
          // Sun/Moon barely move during a pass — compute once at midpoint
          const midEpoch = (currentAosEpoch + losEpoch) / 2;
          const passSunDir = sunDirectionECI(midEpoch);
          const passMoonPos = moonPositionECI(midEpoch);
          const passSolarEcl = solarEclipsePossible(passMoonPos, passSunDir);
          // Re-sample sky path at ~10s intervals AND compute per-point magnitude.
          // We track the best (brightest = lowest) magnitude across the pass.
          let bestMag = Infinity;
          let anySunlit = false;
          const subStep = 10 / 86400;
          const currentSkyPath: SatellitePass['skyPath'] = [];
          // Include the refined peak and exact horizon crossings.
          for (let st = currentAosEpoch; ; ) {
            const sp = propagateAtEpoch(satrec, st);
            if (sp) {
              const sg = epochToGmst(st) * DEG2RAD;
              const sae = getAzEl(sp.x, sp.y, sp.z, sg, obsLat, obsLon, obsAlt);
              let sf = earthShadowFactor(sp.x, sp.y, sp.z, passSunDir);
              if (sf >= 1.0 && passSolarEcl && isSolarEclipsed(sp.x, sp.y, sp.z, passMoonPos, passSunDir)) sf = 0.0;
              currentSkyPath.push({ az: sae.az, el: sae.el, t: st, shadowFactor: sf });
              // Magnitude at this point (only if sunlit and stdMag known)
              if (sf > 0) {
                anySunlit = true;
                if (stdMag !== null) {
                  const obs = observerEci(obsLat, obsLon, obsAlt, sg);
                  const range = slantRange(sp, obs);
                  const phase = computePhaseAngle(sp, passSunDir, obs);
                  const mag = estimateVisualMagnitude(stdMag, range, phase, sae.el);
                  if (mag < bestMag) bestMag = mag;
                }
              }
            }
            if (st >= losEpoch) break;
            const next = Math.min(st + subStep, losEpoch);
            st = st < currentMaxElEpoch && currentMaxElEpoch < next ? currentMaxElEpoch : next;
          }
          currentAosAz = currentSkyPath[0]?.az ?? currentAosAz;
          const losAz = currentSkyPath[currentSkyPath.length - 1]?.az
            ?? getAzEl(pos.x, pos.y, pos.z, gmstRad, obsLat, obsLon, obsAlt).az;
          const eclipsed = !anySunlit;
          const peakMag = bestMag < Infinity ? Math.round(bestMag * 100) / 100 : null;

          if (!filters || inViewingWindow(currentSkyPath, minEl, filters)) {
            // Sun context at max elevation (sunAlt/elongation barely change during a pass)
            let sunAlt = 0;
            let elongation = 180;
            const maxElPos = propagateAtEpoch(satrec, currentMaxElEpoch);
            if (maxElPos) {
              const gmstMaxEl = epochToGmst(currentMaxElEpoch) * DEG2RAD;
              sunAlt = sunAltitude(currentMaxElEpoch, obsLat, obsLon, obsAlt, gmstMaxEl);
              const sunDirMaxEl = sunDirectionECI(currentMaxElEpoch);
              const obsMaxEl = observerEci(obsLat, obsLon, obsAlt, gmstMaxEl);
              elongation = solarElongation(maxElPos, sunDirMaxEl, obsMaxEl);
            }

            // Visibility filter (after sun/eclipse are computed)
            let visOk = true;
            if (filters && filters.visibility !== 'all') {
              const observable = sunAlt < -6 && !eclipsed;
              if (filters.visibility === 'observable') visOk = observable;
              else visOk = observable && peakMag !== null && peakMag <= 5;
            }

            if (visOk) passes.push({
              satNoradId: noradId,
              satName: name,
              satColorIndex: colorIndex,
              aosEpoch: currentAosEpoch,
              losEpoch,
              maxElEpoch: currentMaxElEpoch,
              maxEl: currentMaxEl,
              aosAz: currentAosAz,
              losAz,
              maxElAz: currentMaxElAz,
              durationSec: (losEpoch - currentAosEpoch) * 86400,
              skyPath: currentSkyPath,
              eclipsed,
              peakMag,
              sunAlt,
              elongation,
            });
          }
        }
      }
    }
    t += minuteStep;
  }
  return passes;
}

// Send partial results on a time interval, not per-satellite count
const PARTIAL_MS = 500;

// Worker message handler
self.onmessage = (e: MessageEvent<PassRequest>) => {
  const req = e.data;
  if (req.type !== 'compute') return;

  const step = req.stepMinutes ?? 1;
  const filters: PassFilters = {
    maxElevation: req.maxElevation ?? 90,
    visibility: req.visibility ?? 'all',
    azFrom: req.azFrom ?? 0,
    azTo: req.azTo ?? 360,
    horizonMask: req.horizonMask ?? [],
    minDuration: req.minDuration ?? 0,
  };
  const hasFilters = filters.maxElevation < 90 || filters.visibility !== 'all' ||
    filters.azFrom !== 0 || filters.azTo !== 360 ||
    filters.horizonMask.length > 0 || filters.minDuration > 0;
  let batch: SatellitePass[] = [];
  let previousCount = 0;
  let lastFlush = performance.now();

  for (let i = 0; i < req.satellites.length; i++) {
    const sat = req.satellites[i];
    const passes = computePassesForSat(
      sat.noradId, sat.name, sat.colorIndex,
      sat.stdMag,
      req.observerLat, req.observerLon, req.observerAlt,
      req.startEpoch, req.durationDays, req.minElevation,
      step,
      hasFilters ? filters : undefined,
      sat.line1, sat.line2, sat.omm,
    );
    batch.push(...passes);

    const now = performance.now();
    const last = i === req.satellites.length - 1;
    if (now - lastFlush >= PARTIAL_MS || last) {
      lastFlush = now;
      self.postMessage({
        type: 'progress',
        percent: ((i + 1) / req.satellites.length) * 100,
      } as PassProgress);

      // Each sky path crosses the worker boundary once. Release the batch
      // after sending and leave the last one for the completion message.
      if (req.streamPartials && !last && batch.length) {
        self.postMessage({ type: 'partial', passes: batch } as PassPartial);
        previousCount += batch.length;
        batch = [];
      }
    }
  }

  if (previousCount) {
    self.postMessage({ type: 'result', passes: batch, previousCount } as PassResponse);
  } else {
    // Short scans and selected-only jobs deliver one complete sorted result.
    batch.sort((a, b) => a.aosEpoch - b.aosEpoch);
    self.postMessage({ type: 'result', passes: batch } as PassResponse);
  }
};
