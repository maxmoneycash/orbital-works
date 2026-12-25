import type { MoonAsset } from './data/types';
import type { AppState, SortMode } from './state';
import type { VisualState } from './scene/assets';

export interface Actions {
  select(id: string | null): void;
  view(id: string): void;
  zoom(factor: number): void;
  resetNorth(): void;
  flyToPoint(x: number, z: number): void;
  home(): void;
  /** Returns false when the intro cannot be shown (the video failed to load). */
  replayIntro(): boolean;
}

export type Facets = Pick<AppState, 'category' | 'statuses' | 'phases'>;
export type Filters = Facets & Pick<AppState, 'search'>;

/** Category, status and phase chips. Assets failing these are removed from the scene. */
export function matchesFacets(a: MoonAsset, s: Facets, skip?: 'category' | 'statuses' | 'phases'): boolean {
  if (skip !== 'category' && s.category !== 'all' && a.category !== s.category) return false;
  if (skip !== 'statuses' && s.statuses.length && !s.statuses.includes(a.status)) return false;
  if (skip !== 'phases' && s.phases.length && !a.phases.some((p) => s.phases.includes(p))) return false;
  return true;
}

export function hasActiveFilters(s: Filters): boolean {
  return s.category !== 'all' || s.statuses.length > 0 || s.phases.length > 0 || s.search.trim() !== '';
}

export function isArrived(a: MoonAsset, s: Pick<AppState, 'year' | 'buildMode'>): boolean {
  return s.buildMode === 'full' || a.arrivalYear <= s.year + 1e-6;
}

export function visualState(a: MoonAsset, s: AppState): VisualState {
  if (!matchesFacets(a, s)) return 'hidden';
  if (isArrived(a, s)) return 'solid';
  return s.holograms ? 'ghost' : 'hidden';
}

const STATUS_ORDER = ['flown', 'hardware-in-test', 'contracted', 'planned'];

export function sortAssets(list: MoonAsset[], mode: SortMode): MoonAsset[] {
  const out = [...list];
  if (mode === 'name') out.sort((a, b) => a.shortName.localeCompare(b.shortName));
  else if (mode === 'status')
    out.sort(
      (a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || a.arrivalYear - b.arrivalYear,
    );
  else out.sort((a, b) => a.arrivalYear - b.arrivalYear);
  return out;
}
