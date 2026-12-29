/** Pass filter edits and persistence, using isolated preferences and the real UI store. */
import assert from 'node:assert/strict';
import { formatMHz, formatMHzRange } from '../../src/format';
import { ui } from '../world/ui-fixture';
import { elevationLimit, filterValue, frequencyBand, horizonAt, maskPoints } from '../../src/passes/pass-filters';

const values = new Map<string, string>();
Object.assign(globalThis, { localStorage: {
  getItem(key: string) { return values.get(key) ?? null; },
  setItem(key: string, value: string) { values.set(key, value); },
  removeItem(key: string) { values.delete(key); },
} });

// Old builds persisted null when one direction was cleared. Recover the
// other seven by compass bearing, even if the points were out of order.
const heights = [20, 8, null, 3.5, 90, -5, 15, 40];
const oldMask = heights.map((minEl, i) => ({ az: i * 45, minEl })).reverse();
values.set('orbital_pass_horizon_mask', JSON.stringify(oldMask));
values.set('orbital_pass_az_from', '-1');
values.set('orbital_pass_az_to', '1e8');
values.set('orbital_pass_min_el', '100');
values.set('orbital_pass_max_el', '-1');
values.set('orbital_pass_min_dur', '10000');
values.set('orbital_pass_freq_min_mhz', '430.25');
values.set('orbital_pass_freq_max_mhz', '145.825');
ui.loadPassFilters();
const recovered = [20, 8, 0, 3.5, 80, 0, 15, 40];
assert.deepEqual(ui.passHorizonMask.map(p => p.minEl), recovered);
assert.deepEqual(ui.passHorizonMask.map(p => p.az), [0, 45, 90, 135, 180, 225, 270, 315]);
assert.deepEqual([ui.passAzFrom, ui.passAzTo, ui.passMinEl, ui.passMaxEl], [0, 360, 89, 90]);
assert.equal(ui.passMinDuration, 3600);
assert.deepEqual([ui.passFreqMinMHz, ui.passFreqMaxMHz], [145.825, 430.25]);
console.log('ok   a cleared direction preserves the rest of a saved mask and chart bounds stay finite');

assert.deepEqual(maskPoints(heights), ui.passHorizonMask);
assert.deepEqual(maskPoints([null, NaN, 0, 0, 0, 0, 0, 0]), []);
assert.equal(horizonAt(12, []), 0);
assert.equal(horizonAt(160, [14.5]), 14.5);
for (const [az, expected] of [[-22.5, 30], [337.5, 30], [360, 20], [382.5, 14], [90, 0]]) {
  assert.equal(horizonAt(az, recovered), expected);
}
assert.equal(filterValue(NaN, 0, 360, 360), 360);
assert.equal(filterValue(null, 0, 80), 0);
assert.equal(filterValue(1e8, 0, 360), 360);
assert.equal(elevationLimit('min', 70, 60), 59);
assert.equal(elevationLimit('max', 20, 30), 31);
assert.deepEqual(frequencyBand(145.825, 0), [145.825, 0]);
console.log('ok   north interpolation, empty fields, crossed limits and open frequency ranges');

ui.setPassHorizonMask(maskPoints([20, 8, 16, NaN, 80, 0, 15, 40]));
ui.setPassAzRange(359.5, 0.5);
ui.setPassMinEl(20);
ui.setPassMaxEl(20.5);
ui.loadPassFilters();
assert.deepEqual(ui.passHorizonMask.map(p => p.minEl), [20, 8, 16, 0, 80, 0, 15, 40]);
assert.deepEqual([ui.passAzFrom, ui.passAzTo, ui.passMinEl, ui.passMaxEl], [359.5, 0.5, 20, 20.5]);
ui.resetPassFilters();
ui.loadPassFilters();
assert.equal(ui.hasActivePassFilters, false);
assert.equal(values.size, 0);
console.log('ok   narrow windows and edited directions survive a reload and reset cleanly');

assert.equal(formatMHz(145.825), '145.825 MHz');
assert.equal(formatMHzRange(145.825, 145.826), '145.825–145.826 MHz');
assert.equal(formatMHzRange(1024.003, 1024.003001), '1.024003–1.024003001 GHz');
assert.equal(formatMHzRange(999.999, 1000), '999.999 MHz–1 GHz');
assert.equal(formatMHzRange(1240, 1300), '1.24–1.3 GHz');
console.log('ok   narrow filter bands keep distinct MHz and GHz limits down to a single hertz');
