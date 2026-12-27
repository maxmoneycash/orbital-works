import { epochToUnix } from '../astro/epoch';
import type { Satellite } from '../types';
import type { sourcesStore, EpochAgeStats, TLESourceConfig } from '../stores/sources.svelte';
import { fetchCustomTLE, fetchTLEData, parseSatelliteGroup } from './tle-loader';

interface Entry {
  satellites: Satellite[];
  fetchedAt?: number;
  pending?: Promise<void>;
  controller?: AbortController;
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
        this.entries.delete(id);
        entry.controller?.abort();
        if (entry.pending || id === editedId) {
          this.store.setLoadState(id, { status: 'idle', satCount: 0 });
        }
      }
    }
  }

  /** Only the latest set of enabled sources may be applied to the scene. */
  async load(refresh = false, progress?: (done: number, total: number) => void) {
    this.invalidate();
    const revision = this.revision;
    const enabled = this.store.enabledSources;
    let done = 0;
    this.store.loading = true;
    await Promise.all(enabled.map(async src => {
      let entry = this.entries.get(src.id);
      if (!entry || (refresh && !entry.pending && src.type !== 'text')) {
        entry ??= { satellites: [] };
        this.entries.set(src.id, entry);
        entry.controller = new AbortController();
        entry.pending = this.fetch(src, entry, refresh, entry.controller.signal);
      }
      await entry.pending;
      if (this.revision === revision) progress?.(++done, enabled.length);
    }));
    if (this.revision !== revision) return null;
    this.store.loading = false;
    return new Map(enabled.map(src => [src.id, this.entries.get(src.id)!.satellites]));
  }

  private async fetch(src: TLESourceConfig, entry: Entry, refresh: boolean, signal: AbortSignal) {
    this.store.setLoadState(src.id, { satCount: 0, status: 'loading' });
    try {
      const remote = src.type === 'celestrak' ? await fetchTLEData(src.group!, undefined, refresh, signal)
        : src.type === 'url' ? await fetchCustomTLE(src.id, src.url!, refresh, signal) : null;
      const satellites = remote?.satellites ?? await parseSatelliteGroup(await this.store.getCustomText(src.id));
      if (signal.aborted) return;
      // A failed cache write can leave an older copy on disk than the one in memory.
      if (remote?.source !== 'stale-cache' || entry.fetchedAt == null || remote.fetchedAt > entry.fetchedAt) {
        entry.satellites = satellites;
        entry.fetchedAt = remote?.fetchedAt;
      }
      this.store.setLoadState(src.id, {
        satCount: entry.satellites.length, status: 'loaded', epochAge: this.computeEpochAge(entry.satellites),
        source: remote?.source, fetchedAt: entry.fetchedAt, rateLimited: remote?.rateLimited,
      });
    } catch (error) {
      if (signal.aborted) return;
      // Private browsing or a disk quota may have prevented the last cache write.
      if (entry.fetchedAt != null) {
        this.store.setLoadState(src.id, {
          satCount: entry.satellites.length, status: 'loaded', epochAge: this.computeEpochAge(entry.satellites),
          source: 'stale-cache', fetchedAt: entry.fetchedAt,
        });
      } else {
        this.store.setLoadState(src.id, { satCount: 0, status: 'error', error: String(error) });
      }
    } finally {
      entry.pending = undefined;
      entry.controller = undefined;
    }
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
