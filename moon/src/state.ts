import type { CategoryId, StatusId } from './data/types';

export type BuildMode = 'year' | 'full';
export type SortMode = 'arrival' | 'name' | 'status';
export type PlaySpeed = 0.5 | 1 | 2;

export interface AppState {
  year: number;
  buildMode: BuildMode;
  holograms: boolean;
  category: CategoryId | 'all';
  /** Multi-select status filter; empty means "any status". */
  statuses: StatusId[];
  /** Multi-select phase filter; empty means "any phase". */
  phases: number[];
  search: string;
  sort: SortMode;
  /** The asset or place that is open. */
  selectedId: string | null;
  hoveredId: string | null;
  labels: boolean;
  grid: boolean;
  playing: boolean;
  speed: PlaySpeed;
  loop: boolean;
  updatesOpen: boolean;
  explorerOpen: boolean;
  /** Index into the guided tour, or -1 when no tour is running. */
  tourStep: number;
}

type Listener = (s: AppState, prev: AppState) => void;

function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => v === b[i]);
  return false;
}

export class Store {
  private listeners = new Set<Listener>();
  constructor(public state: AppState) {}

  set(patch: Partial<AppState>) {
    const prev = this.state;
    let changed = false;
    for (const k of Object.keys(patch) as (keyof AppState)[]) {
      if (!same(prev[k], patch[k])) changed = true;
    }
    if (!changed) return;
    const next = { ...prev, ...patch };
    this.state = next;
    for (const l of this.listeners) l(next, prev);
  }

  subscribe(l: Listener) {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
}
