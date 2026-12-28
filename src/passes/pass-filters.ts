import type { uiStore } from '../stores/ui.svelte';

export const MASK_AZIMUTHS = [0, 45, 90, 135, 180, 225, 270, 315];

/** A cleared number field gives null via bind:value or NaN via valueAsNumber. */
export function filterValue(value: unknown, min: number, max: number, empty = min): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(min, Math.min(max, value)) : empty;
}

/** Keep sub-degree bands intact. Only move the edited edge if it crosses the other one. */
export function elevationLimit(side: 'min' | 'max', value: number, opposite: number): number {
  if (side === 'min' && value >= opposite) return Math.max(0, opposite - 1);
  if (side === 'max' && value <= opposite) return Math.min(90, opposite + 1);
  return value;
}

export function maskPoints(heights: readonly unknown[]) {
  const mask = MASK_AZIMUTHS.map((az, i) => ({ az, minEl: filterValue(heights[i], 0, 80) }));
  return mask.some(p => p.minEl > 0) ? mask : [];
}

/** The eight handles are evenly spaced. The final segment runs from NW back to N. */
export function horizonAt(az: number, heights: readonly number[]): number {
  if (!heights.length) return 0;
  if (heights.length === 1) return heights[0];
  const sector = ((az % 360 + 360) % 360) / 45;
  const i = Math.floor(sector);
  return heights[i] + (sector - i) * (heights[(i + 1) % 8] - heights[i]);
}

/** A zero upper limit is the unbounded end of a frequency range. */
export function frequencyBand(low: number, high: number): [number, number] {
  return high > 0 && high < low ? [high, low] : [low, high];
}

type SavedFilters = Pick<typeof uiStore,
  'passMinEl' | 'passMaxEl' | 'passAzFrom' | 'passAzTo' | 'passMinDuration' |
  'passFreqMinMHz' | 'passFreqMaxMHz' | 'passHorizonMask'>;

/** Older filters could save out-of-range values or null for a cleared direction.
 * Recover each direction independently and restore the editor's angular bounds. */
export function normalizePassFilters(saved: SavedFilters, mask: unknown = saved.passHorizonMask): SavedFilters {
  const points = Array.isArray(mask) && (mask.length === 8 || mask.length === 1) ? mask : [];
  const uniform = points.length === 1 && Number.isFinite(points[0]?.az);
  const heights = MASK_AZIMUTHS.map(az => (uniform ? points[0] : points.find(p => p?.az === az))?.minEl);
  const passMinEl = elevationLimit('min', filterValue(saved.passMinEl, 0, 90), 90);
  const [passFreqMinMHz, passFreqMaxMHz] = frequencyBand(
    filterValue(saved.passFreqMinMHz, 0, 50000), filterValue(saved.passFreqMaxMHz, 0, 50000),
  );
  return {
    passMinEl,
    passMaxEl: elevationLimit('max', filterValue(saved.passMaxEl, 0, 90, 90), passMinEl),
    passAzFrom: filterValue(saved.passAzFrom, 0, 360),
    passAzTo: filterValue(saved.passAzTo, 0, 360, 360),
    passMinDuration: Math.round(filterValue(saved.passMinDuration, 0, 3600)),
    passFreqMinMHz,
    passFreqMaxMHz,
    passHorizonMask: maskPoints(heights),
  };
}
