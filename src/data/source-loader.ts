import { epochToUnix } from '../astro/epoch';
import type { Satellite } from '../types';
import type { sourcesStore, EpochAgeStats, SourceLoadState, TLESourceConfig } from '../stores/sources.svelte';
import { fetchCustomTLE, fetchTLEData, parseSatelliteGroup, type FetchResult } from './tle-loader';

interface Entry {
  satellites: Satellite[];
  loaded?: SourceLoadState;
  checked?: boolean;
  pending?: Promise<void>;
  controller?: AbortController;
}

// A failed write can leave an older copy on disk. Prefer an intact group
// over a partial fallback, then the newer of two equivalent copies.
function preferMemory(previous: SourceLoadState, fallback: FetchResult) {
  if (!!previous.partial !== !!fallback.partial) return !!fallback.partial;
  return previous.fetchedAt != null && previous.fetchedAt >= fallback.fetchedAt;
}

/** One request per source, even when another checkbox changes during a load. */
export class SourceLoader {
  private entries = new Map<string, Entry>();
  private revision = 0;

  constructor(private store: typeof sourcesStore) {}

  /** Invalidate immediately, before the UI's debounce interval. */
  invalidate(editedId?: string) {
    this.revision++;
    for (const [id, entry] of this.entries) {
      if (id === editedId || !this.store.enabledIds.has(id)) {
        entry.controller?.abort();
        if (id === editedId || !entry.loaded) {
          this.entries.delete(id);
          this.store.setLoadState(id, { status: 'idle', satCount: 0 });
        } else if (entry.pending) {
          // A reversal before the next scene update can still use the displayed
          // group. Detach the cancelled request so late cleanup cannot touch it.
          this.entries.set(id, { satellites: entry.satellites, loaded: entry.loaded });
          this.store.setLoadState(id, entry.loaded);
        }
      }
    }
  }

  /** Only the latest set of enabled sources may be applied to the scene. */
  async load(refresh: boolean | ReadonlySet<string> = false, progress?: (done: number, total: number) => void) {
    this.invalidate();
    const revision = this.revision;
    const enabled = this.store.enabledSources;
    let done = 0;
    this.store.loading = true;
    await Promise.all(enabled.map(async src => {
      let entry = this.entries.get(src.id);
      const revalidate = refresh === true || (refresh !== false && refresh.has(src.id));
      if (entry?.pending && revalidate) {
        await entry.pending;
        if (this.revision !== revision) return;
      }
      if (!entry || (revalidate && !entry.checked && (src.type !== 'text' || !entry.loaded))) {
        entry ??= { satellites: [] };
        this.entries.set(src.id, entry);
        entry.controller = new AbortController();
        entry.pending = this.fetch(src, entry, revalidate, entry.controller.signal);
      }
      await entry.pending;
      if (this.revision === revision) progress?.(++done, enabled.length);
    }));
    if (this.revision !== revision) return null;
    for (const [id, entry] of this.entries) {
      if (!this.store.enabledIds.has(id)) this.entries.delete(id);
      else entry.checked = false;
    }
    this.store.loading = false;
    return new Map(enabled.map(src => [src.id, this.entries.get(src.id)!.satellites]));
  }

  private async fetch(src: TLESourceConfig, entry: Entry, refresh: boolean, signal: AbortSignal) {
    this.store.setLoadState(src.id, { ...entry.loaded, satCount: entry.satellites.length, status: 'loading' });
    try {
      const intactAt = entry.loaded?.partial ? undefined : entry.loaded?.fetchedAt;
      const remote = src.type === 'celestrak' ? await fetchTLEData(src.group!, undefined, refresh, signal, intactAt)
        : src.type === 'url' ? await fetchCustomTLE(src.id, src.url!, refresh, signal, intactAt) : null;
      const satellites = remote?.satellites ?? await parseSatelliteGroup(await this.store.getCustomText(src.id));
      if (signal.aborted) return;
      if ((remote?.source === 'stale-cache' || remote?.partial) && entry.loaded && preferMemory(entry.loaded, remote)) {
        entry.loaded = { ...entry.loaded, source: 'stale-cache', rateLimited: remote.rateLimited };
      } else {
        entry.satellites = satellites;
        entry.loaded = {
          satCount: satellites.length, status: 'loaded', epochAge: this.computeEpochAge(satellites),
          source: remote?.source, fetchedAt: remote?.fetchedAt, rateLimited: remote?.rateLimited, partial: remote?.partial,
        };
      }
    } catch (error) {
      if (signal.aborted) return;
      const rateLimited = (error as { rateLimited?: boolean })?.rateLimited;
      // Private browsing or a disk quota may have prevented the last cache write.
      if (!entry.loaded) {
        this.store.setLoadState(src.id, { satCount: 0, status: 'error', error: String(error), rateLimited });
        return;
      }
      entry.loaded = { ...entry.loaded, source: 'stale-cache', rateLimited };
    } finally {
      // A completed request also serves overlapping refreshes until the last
      // group settles. Reading a fresh cache alone cannot satisfy Refresh.
      entry.checked = entry.loaded?.source !== 'cache';
      entry.pending = undefined;
      entry.controller = undefined;
    }
    this.store.setLoadState(src.id, entry.loaded);
  }

  private computeEpochAge(satellites: Satellite[]): EpochAgeStats | undefined {
    if (satellites.length === 0) return undefined;
    const measuredAt = Date.now();
    const ages = satellites.map(s => measuredAt - epochToUnix(s.epochDays) * 1000);
    ages.sort((a, b) => a - b);
    const sum = ages.reduce((a, b) => a + b, 0);
    const p = (frac: number) => ages[Math.min(Math.floor(frac * ages.length), ages.length - 1)];
    return {
      measuredAt,
      avgMs: sum / ages.length,
      newestMs: ages[0],
      oldestMs: ages[ages.length - 1],
      p25Ms: p(0.25),
      p50Ms: p(0.5),
      p75Ms: p(0.75),
    };
  }
}
