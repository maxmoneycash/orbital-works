/**
 * Web Worker for satellite pass prediction.
 * Runs SGP4 propagation and az/el computation off the main thread.
 */
import { twoline2satrec, json2satrec } from 'satellite.js';
import { epochToUnix, epochToGmst } from '../astro/epoch';
import { propagateAtMillis } from '../astro/sgp4';
import { getAzEl } from '../astro/az-el';
import { geodeticToEcef } from '../astro/geodetic';
import { sunDirectionECI } from '../astro/sun-core';
import { earthShadowFactor, isSolarEclipsed, solarEclipsePossible, sunAltitude, solarElongation } from '../astro/eclipse';
import { moonPositionECI } from '../astro/moon-observer';
import { computePhaseAngle, observerEci, slantRange, estimateVisualMagnitude } from '../astro/magnitude';
import { horizonAt, MASK_AZIMUTHS } from './pass-filters';
import type { PassRequest, PassResponse, PassPartial, SatellitePass, PassProgress } from './pass-types';

const DEG2RAD = Math.PI / 180;

const EARTH_RATE = 360.98564736629 * DEG2RAD / 86400; // derivative of GMST in rad/s
const EDGE_DAYS = 1; // allow long passes, but bound searches for continuously visible satellites
const NEAR_ZENITH = 80; // degrees above the horizon

function stateAtEpoch(satrec: ReturnType<typeof twoline2satrec>, epoch: number) {
  return propagateAtMillis(satrec, epochToUnix(epoch) * 1000);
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
  horizon: number[];
  azEdges: number[];
  minDuration: number;
}

function azDelta(from: number, to: number) {
  return (to - from + 540) % 360 - 180;
}

/** Clip each sky segment to the elevation band, then split it at the
 * sector edges and horizon handles. Within each part, the clearance
 * above the sloping horizon is linear and can cross zero at most once. */
function inViewingWindow(
  path: { az: number; el: number; t: number }[], minEl: number, filters: PassFilters,
): boolean {
  const { azFrom, azTo, azEdges, horizon, maxElevation, minDuration } = filters;
  const cuts: number[] = [];
  let seconds = 0;
  for (let i = 1; i < path.length; i++) {
    const p = path[i - 1], q = path[i];
    if (Math.max(p.el, q.el) < minEl || Math.min(p.el, q.el) > maxElevation) continue;
    const rise = q.el - p.el;
    const lo = rise ? (minEl - p.el) / rise : 0;
    const hi = rise ? (maxElevation - p.el) / rise : 1;
    const start = Math.max(0, Math.min(lo, hi)), end = Math.min(1, Math.max(lo, hi));
    const sweep = azDelta(p.az, q.az);
    // A track straight through zenith flips bearing without sweeping
    // through the intervening sectors. Split its time at the crossing.
    const flip = Math.abs(sweep) > 179.99 && Math.min(p.el, q.el) > NEAR_ZENITH
      ? (90 - p.el) / (180 - p.el - q.el) : null;
    cuts.length = 0;
    cuts.push(start, end);
    if (flip !== null) {
      if (flip > start && flip < end) cuts.push(flip);
    } else if (sweep) {
      for (const edge of azEdges) {
        const f = azDelta(p.az, edge) / sweep;
        if (f > start && f < end) cuts.push(f);
      }
    }
    if (cuts.length > 2) cuts.sort((a, b) => a - b);
    for (let j = 1; j < cuts.length; j++) {
      const a = cuts[j - 1], b = cuts[j];
      const az = flip === null ? (p.az + sweep * (a + b) / 2 + 360) % 360 : (a < flip ? p.az : q.az);
      if (azFrom <= azTo ? az < azFrom || az > azTo : az < azFrom && az > azTo) continue;
      let fraction = b - a;
      if (horizon.length) {
        const left = p.el + rise * a - horizonAt(p.az + sweep * a, horizon);
        const right = p.el + rise * b - horizonAt(p.az + sweep * b, horizon);
        if (left < 0 && right < 0) continue;
        if (left < 0 || right < 0) fraction *= Math.max(left, right) / Math.abs(right - left);
      }
      seconds += (q.t - p.t) * 86400 * fraction;
      if (seconds + 1e-5 >= minDuration) return true;
    }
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

  let inPass = false;
  let currentMaxEl = -90;
  let currentMaxElEpoch = t;
  let currentMaxElAz = 0;
  let currentAosEpoch = 0;
  let currentAosAz = 0;

  function beginPass(below: number, above: number, sample: { az: number; el: number }) {
    inPass = true;
    currentAosEpoch = above === startEpoch ? NaN
      : refineCrossing(satrec, below, above, obsLat, obsLon, obsAlt, true);
    currentAosAz = currentMaxElAz = sample.az;
    currentMaxEl = sample.el;
    currentMaxElEpoch = above;
  }

  function updatePeak(epoch: number, sample: { az: number; el: number }) {
    if (sample.el <= currentMaxEl) return;
    currentMaxEl = sample.el;
    currentMaxElEpoch = epoch;
    currentMaxElAz = sample.az;
  }

  // Retain the best real sample and return squared distance from zenith.
  function samplePeak(epoch: number) {
    const p = propagateAtEpoch(satrec, epoch);
    if (!p) return NaN;
    const ae = getAzEl(p.x, p.y, p.z, epochToGmst(epoch) * DEG2RAD, obsLat, obsLon, obsAlt);
    updatePeak(epoch, ae);
    return (90 - ae.el) ** 2;
  }

  // A scan starting in contact has no rise bracket yet. Wait until a set
  // is found before searching backward, so a stationary satellite never
  // needs a second scan. Include the peak even when it already happened.
  function activeRise() {
    const earliest = startEpoch - EDGE_DAYS;
    for (let above = startEpoch; above > earliest;) {
      const below = Math.max(earliest, above - minuteStep);
      const pos = propagateAtEpoch(satrec, below);
      if (!pos) break;
      const sample = getAzEl(pos.x, pos.y, pos.z, epochToGmst(below) * DEG2RAD, obsLat, obsLon, obsAlt);
      if (sample.el < 0) return refineCrossing(satrec, below, above, obsLat, obsLon, obsAlt, true);
      updatePeak(below, sample);
      above = below;
    }
    return NaN; // No horizon crossing. Never report the search limit as a rise.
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
  while (previousEpoch < endEpoch || (inPass && t < endEpoch + EDGE_DAYS)) {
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
      else updatePeak(t, sample);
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
      if (inPass && Number.isNaN(currentAosEpoch)) {
        currentAosEpoch = activeRise();
        if (Number.isNaN(currentAosEpoch)) inPass = false;
      }
      if (inPass) {
        inPass = false;
        const losEpoch = refineCrossing(satrec, lastAbove, t, obsLat, obsLon, obsAlt, false);

        // A three-minute sample can miss the peak by tens of degrees.
        for (let delta = minuteStep / 2; delta >= 0.5 / 86400; delta /= 2) {
          const center = currentMaxElEpoch;
          const middle = (90 - currentMaxEl) ** 2;
          const left = center - delta > currentAosEpoch ? samplePeak(center - delta) : NaN;
          const right = center + delta < losEpoch ? samplePeak(center + delta) : NaN;

          // Near zenith even half a second can shift the bearing by tens
          // of degrees. Squared angular distance is nearly quadratic here.
          // Probe its minimum with SGP4 in the final subsecond bracket.
          if (currentMaxEl > NEAR_ZENITH && delta < 1 / 86400) {
            const offset = (left - right) / (2 * (left + right - 2 * middle));
            if (Math.abs(offset) < 1) samplePeak(center + offset * delta);
          }
        }

        if (currentAosEpoch < endEpoch && currentMaxEl >= minEl) {
          // Sun/Moon barely move during a pass — compute once at midpoint
          const midEpoch = (currentAosEpoch + losEpoch) / 2;
          const passSunDir = sunDirectionECI(midEpoch);
          const passMoonPos = moonPositionECI(midEpoch);
          const passSolarEcl = solarEclipsePossible(passMoonPos, passSunDir);
          let bestMag = Infinity;
          let anySunlit = false;
          // Use ten-second samples for short passes and limit the points
          // kept for multi-hour orbits. Refine quick turns for azimuth cuts.
          const subStep = Math.max(10 / 86400, (losEpoch - currentAosEpoch) / 240);
          const refineTurn = currentMaxEl > NEAR_ZENITH && filters && (
            filters.azEdges.length > 0 || (filters.minDuration > 0 && (minEl > 0 || filters.maxElevation < 90))
          );
          const currentSkyPath: SatellitePass['skyPath'] = [];
          // Include the refined peak and exact horizon crossings.
          for (let st = currentAosEpoch; ; ) {
            let step = subStep;
            const sp = propagateAtEpoch(satrec, st);
            if (sp) {
              const sg = epochToGmst(st) * DEG2RAD;
              const sae = getAzEl(sp.x, sp.y, sp.z, sg, obsLat, obsLon, obsAlt);
              if (filters?.azEdges.length && sae.el > 45) step /= 3;
              // Tighten sampling geometrically around a fast turn. This
              // resolves one-second viewing windows without resampling
              // the entire pass at a tenth of a second.
              if (refineTurn) step = Math.min(step, Math.max(0.1 / 86400, Math.abs(st - currentMaxElEpoch) / 5));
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
            const next = Math.min(st + step, losEpoch);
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
const CHECK_VISIBILITY_MS = 100;

// Keep the current orbit index and unsent batch in the worker while parked.
// A visibility check needs only a message in each direction, never another
// copy of the catalogue or a timer running in the background.
function* scan(req: PassRequest) {
  const step = req.stepMinutes ?? 1;
  const azFrom = req.azFrom ?? 0, azTo = req.azTo ?? 360;
  const horizon = (req.horizonMask ?? []).slice().sort((a, b) => a.az - b.az).map(point => point.minEl);
  const edges = new Set(azFrom === 0 && azTo === 360 ? [] : [azFrom % 360, azTo % 360]);
  if (horizon.length > 1) for (const az of MASK_AZIMUTHS) edges.add(az);
  const filters: PassFilters = {
    maxElevation: req.maxElevation ?? 90,
    visibility: req.visibility ?? 'all',
    azFrom, azTo, horizon, azEdges: [...edges],
    minDuration: req.minDuration ?? 0,
  };
  const hasFilters = filters.maxElevation < 90 || filters.visibility !== 'all' ||
    filters.azFrom !== 0 || filters.azTo !== 360 ||
    filters.horizon.length > 0 || filters.minDuration > 0;
  let batch: SatellitePass[] = [];
  let previousCount = 0;
  let lastFlush = performance.now();
  let sliceStart = lastFlush;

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
    if (req.checkVisibility && !last && now - sliceStart >= CHECK_VISIBILITY_MS) {
      yield;
      sliceStart = performance.now();
    }
  }

  if (previousCount) {
    self.postMessage({ type: 'result', passes: batch, previousCount } as PassResponse);
  } else {
    // Short scans and selected-only jobs deliver one complete sorted result.
    batch.sort((a, b) => a.aosEpoch - b.aosEpoch);
    self.postMessage({ type: 'result', passes: batch } as PassResponse);
  }
}

let current: Generator<void> | undefined;
self.onmessage = ({ data }: MessageEvent<PassRequest | { type: 'resume' }>) => {
  if (data.type === 'compute') current = scan(data);
  if (!current) return;
  if (current.next().done) current = undefined;
  else self.postMessage({ type: 'checkpoint' });
};
