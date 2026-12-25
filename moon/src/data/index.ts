import raw from './moonBaseData.json';
import type { MoonBaseData, MoonAsset, NewsUpdate, StatusId, CategoryId } from './types';

export const data = raw as unknown as MoonBaseData;

export const assetById = new Map<string, MoonAsset>(data.assets.map((a) => [a.id, a]));

export function statusOf(id: StatusId) {
  return data.statuses.find((s) => s.id === id)!;
}

export function categoryLabel(id: CategoryId) {
  return data.categories.find((c) => c.id === id)?.label ?? id;
}

export function phaseLabel(phases: number[]): string {
  if (phases.length === 0) return '';
  const min = Math.min(...phases);
  const max = Math.max(...phases);
  return min === max ? `Phase ${min}` : `Phase ${min}–${max}`;
}

export function phaseColor(phase: number): string {
  return data.phases.find((p) => p.id === phase)?.color ?? '#ffffff';
}

export function phaseForYear(year: number) {
  const phases = data.phases;
  for (let i = phases.length - 1; i >= 0; i--) {
    if (year >= phases[i].startYear) return phases[i];
  }
  return phases[0];
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** "YYYY-MM" key of a "YYYY-MM" or "YYYY-MM-DD" date, for grouping the feed by month. */
export function monthKey(date: string): string {
  return date.slice(0, 7);
}

export function formatMonth(key: string): string {
  const [y, m] = key.split('-').map(Number);
  return m ? `${MONTHS_LONG[m - 1]} ${y}` : String(y);
}

/** Decimal year of a "YYYY-MM" (mid-month) or "YYYY-MM-DD" date, for placing it on the timeline. */
export function dateToYear(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  if (!m) return y;
  return y + (m - 1) / 12 + ((d || 15) - 1) / 365;
}

/** Decimal year of a JS Date. */
export function yearOfDate(d: Date): number {
  const start = Date.UTC(d.getUTCFullYear(), 0, 1);
  const end = Date.UTC(d.getUTCFullYear() + 1, 0, 1);
  return d.getUTCFullYear() + (d.getTime() - start) / (end - start);
}

/** Every update that mentions an asset, newest first (the data file is already newest-first). */
export function updatesForAsset(id: string): NewsUpdate[] {
  return data.updates.filter((u) => u.assetIds.includes(id));
}

/** Formats "YYYY-MM" or "YYYY-MM-DD" for display. */
export function formatDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  if (!m) return String(y);
  return d ? `${MONTHS[m - 1]} ${d}, ${y}` : `${MONTHS[m - 1]} ${y}`;
}

export function formatYear(year: number, end: number): string {
  if (year >= end - 0.001) return `${Math.floor(end - 1)}+`;
  const y = Math.floor(year);
  const q = Math.min(4, Math.floor((year - y) * 4) + 1);
  return `${y} · Q${q}`;
}
