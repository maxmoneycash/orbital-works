import type { FetchResult } from '../data/tle-loader';
import { TLE_SOURCES, tleCacheMaxAgeMs } from '../data/tle-sources';
import { cacheGetRaw, cachePutRaw, cacheGet, cacheDelete } from '../data/cache-db';
import { preferences } from '../data/preferences';

export type SourceType = 'celestrak' | 'url' | 'text';

export interface TLESourceConfig {
  id: string;
  name: string;
  type: SourceType;
  group?: string;   // CelesTrak group slug
  url?: string;     // fetch URL (type='url')
  builtin: boolean; // true = CelesTrak, can't delete
  /** While a text edit is tab-only, keep the previous source on disk. */
  pending?: { previous: CustomSourceDef | null };
}

export interface EpochAgeStats {
  measuredAt: number;  // wall time in ms when the distribution was computed
  avgMs: number;       // average epoch age in ms
  oldestMs: number;    // oldest (max age) epoch in ms
  newestMs: number;    // newest (min age) epoch in ms
  p25Ms: number;       // 25th percentile
  p50Ms: number;       // median
  p75Ms: number;       // 75th percentile
}

export interface SourceLoadState {
  satCount: number;
  status: 'idle' | 'loading' | 'loaded' | 'error';
  source?: FetchResult['source'];
  fetchedAt?: number;
  rateLimited?: boolean;
  partial?: boolean;
  epochAge?: EpochAgeStats;
  error?: string;
}

interface CustomSourceDef {
  id: string;
  name: string;
  type: 'url' | 'text';
  url?: string;
}

const ENABLED_KEY = 'orbital_sources_enabled';
const CUSTOM_KEY = 'orbital_sources_custom';
const TEXT_KEY_PREFIX = 'orbital_source_text_';
const LEGACY_GROUP_KEY = 'orbital_tle_group';

function savedList(raw: string | null): unknown[] | null {
  if (!raw) return null;
  try {
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list : null;
  } catch { return null; }
}

function isCustomSource(value: unknown): value is CustomSourceDef {
  const def = value as Partial<CustomSourceDef> | null;
  return typeof def?.id === 'string' && def.id.startsWith('custom:') && def.id.length > 'custom:'.length &&
    typeof def.name === 'string' && !!def.name.trim() &&
    (def.type === 'text' || (def.type === 'url' && typeof def.url === 'string' && !!def.url.trim()));
}

class SourcesStore {
  sources = $state<TLESourceConfig[]>([]);
  enabledIds = $state<Set<string>>(new Set());
  loadStates = $state<Map<string, SourceLoadState>>(new Map());
  totalSats = $state(0);
  dupsRemoved = $state(0);
  loading = $state(false);

  onSourcesChange: ((editedId?: string) => void) | null = null;

  get enabledSources(): TLESourceConfig[] {
    return this.sources.filter(s => this.enabledIds.has(s.id));
  }

  // The tracker samples wall time at its existing stats cadence and on resume.
  // Publish only minute changes, exact cache boundaries, or a clock reversal.
  private sampledAt = $state(Date.now());
  private nextSampleAt = 0;

  sampleAge(): boolean {
    const now = Date.now();
    if (!this.loadStates.size || (now >= this.sampledAt && now < this.nextSampleAt)) return false;
    this.sampledAt = now;
    this.nextSampleAt = now + 60_000;
    for (const { fetchedAt, source } of this.loadStates.values()) {
      if (fetchedAt == null) continue;
      if (fetchedAt > now) this.nextSampleAt = Math.min(this.nextSampleAt, fetchedAt);
      else if (source !== 'url' && source !== 'stale-cache') {
        const expires = fetchedAt + tleCacheMaxAgeMs() + 1;
        if (expires > now) this.nextSampleAt = Math.min(this.nextSampleAt, expires);
      }
    }
    return true;
  }

  staleReason(state: SourceLoadState): 'clock' | 'fallback' | 'expired' | null {
    if (state.status !== 'loaded' || state.fetchedAt == null) return null;
    const age = this.sampledAt - state.fetchedAt;
    if (age < 0) return 'clock';
    if (state.source === 'stale-cache') return 'fallback';
    // User-supplied feeds have no fixed expiry. Text imports have no fetch time.
    return state.source !== 'url' && age > tleCacheMaxAgeMs() ? 'expired' : null;
  }

  ageSince(timestamp: number): number {
    return this.sampledAt - timestamp;
  }

  get loadState() {
    const states = this.enabledSources.map(src => this.loadStates.get(src.id));
    if (states.some(s => s && this.staleReason(s))) return 'stale';
    if (states.some(s => s?.status === 'error')) return 'failed';
    if (states.some(s => s?.partial)) return 'partial';
    if (states.some(s => s?.source === 'cache')) return 'cached';
    return states.some(s => s?.status === 'loaded') ? 'fresh' : 'none';
  }

  get oldestStaleAt(): number | null {
    let oldest: number | null = null;
    for (const src of this.enabledSources) {
      const state = this.loadStates.get(src.id);
      if (state?.fetchedAt == null || !this.staleReason(state)) continue;
      oldest = Math.min(oldest ?? Infinity, state.fetchedAt);
    }
    return oldest;
  }

  load() {
    // Build builtin CelesTrak sources
    const sources: TLESourceConfig[] = TLE_SOURCES
      .filter(s => s.group !== 'none')
      .map(s => ({
        id: `celestrak:${s.group}`,
        name: s.name,
        type: 'celestrak' as SourceType,
        group: s.group,
        builtin: true,
      }));

    // A damaged entry must not hide neighboring imports or share a loader
    // with another source. Keep the first usable definition of each ID.
    const available = new Set(sources.map(src => src.id));
    for (const def of savedList(preferences.getItem(CUSTOM_KEY)) ?? []) {
      if (!isCustomSource(def) || available.has(def.id)) continue;
      available.add(def.id);
      sources.push({
        id: def.id, name: def.name, type: def.type, builtin: false,
        url: def.type === 'url' ? def.url : undefined,
      });
    }
    this.sources = sources;

    // Only an explicit empty list means "globe only". A list of retired
    // IDs would leave the tracker waiting for satellites it cannot load.
    const saved = preferences.getItem(ENABLED_KEY);
    const ids = savedList(saved);
    if (ids) {
      const enabled = ids.filter((id): id is string => typeof id === 'string' && available.has(id));
      if (!ids.length || enabled.length) {
        this.enabledIds = new Set(enabled);
        return;
      }
    }

    const oldGroup = preferences.getItem(LEGACY_GROUP_KEY);
    const oldId = `celestrak:${oldGroup}`;
    if (oldGroup === 'none' || available.has(oldId)) {
      this.enabledIds = new Set(oldGroup === 'none' ? [] : [oldId]);
      // Never overwrite a newer list we could not read. If storage is
      // full the next visit still needs the original key.
      if (saved == null && this.persistEnabled()) preferences.removeItem(LEGACY_GROUP_KEY);
    } else {
      this.enabledIds = new Set(['celestrak:visual']);
    }
  }

  toggleSource(id: string) {
    const next = new Set(this.enabledIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    this.enabledIds = next;
    this.persistEnabled();
    this.onSourcesChange?.();
  }

  enableAllSources(ids: string[]) {
    this.enabledIds = new Set(ids);
    this.persistEnabled();
    this.onSourcesChange?.();
  }

  disableAllSources() {
    this.enabledIds = new Set();
    this.persistEnabled();
    this.onSourcesChange?.();
  }

  addCustomUrl(name: string, url: string): string {
    const id = 'custom:' + crypto.randomUUID();
    this.sources = [...this.sources, {
      id, name, type: 'url', url, builtin: false,
    }];
    this.persistCustom();
    // Enable it
    const next = new Set(this.enabledIds);
    next.add(id);
    this.enabledIds = next;
    this.persistEnabled();
    this.onSourcesChange?.();
    return id;
  }

  async addCustomFile(name: string, text: string): Promise<string> {
    const id = 'custom:' + crypto.randomUUID();
    const saved = await cachePutRaw(TEXT_KEY_PREFIX + id, text);
    this.sources = [...this.sources, {
      id, name, type: 'text', builtin: false, pending: saved ? undefined : { previous: null },
    }];
    this.persistCustom();
    const next = new Set(this.enabledIds);
    next.add(id);
    this.enabledIds = next;
    this.persistEnabled();
    this.onSourcesChange?.();
    return id;
  }

  removeCustom(id: string) {
    this.sources = this.sources.filter(s => s.id !== id);
    const next = new Set(this.enabledIds);
    next.delete(id);
    this.enabledIds = next;
    this.persistCustom();
    this.persistEnabled();
    // A failed metadata write leaves the old file in the saved list.
    if (this.customSaved) {
      cacheDelete(TEXT_KEY_PREFIX + id);
      cacheDelete('orbital_tle_custom_' + id);
    }
    this.onSourcesChange?.();
  }

  renameCustom(id: string, newName: string) {
    this.sources = this.sources.map(s =>
      s.id === id ? { ...s, name: newName } : s
    );
    this.persistCustom();
  }

  setLoadState(id: string, state: SourceLoadState) {
    const next = new Map(this.loadStates);
    next.set(id, state);
    this.loadStates = next;
    if (state.status === 'loaded') {
      this.sampledAt = Date.now();
      this.nextSampleAt = 0;
    }
  }

  /** Get raw TLE text for a text-type custom source */
  async getCustomText(id: string): Promise<string> {
    return (await cacheGetRaw(TEXT_KEY_PREFIX + id)) ?? '';
  }

  /** Get raw data text (OMM JSON or TLE) for any source type from its cache/storage */
  async getRawText(src: TLESourceConfig): Promise<string | null> {
    if (src.type === 'text') {
      return (await cacheGetRaw(TEXT_KEY_PREFIX + src.id)) || null;
    }
    if (src.type === 'celestrak' && src.group) {
      const entry = await cacheGet('orbital_tle_' + src.group);
      return entry?.data ?? null;
    }
    if (src.type === 'url') {
      const entry = await cacheGet('orbital_tle_custom_' + src.id);
      return entry?.data ?? null;
    }
    return null;
  }

  /** A failed conversion must not replace a working URL with an empty
   * file on reload. A later successful edit can promote the local copy. */
  async updateCustomText(id: string, text: string) {
    const saved = await cachePutRaw(TEXT_KEY_PREFIX + id, text);
    const source = this.sources.find(s => s.id === id);
    if (!source || source.builtin) return;
    const previous: CustomSourceDef = { id, name: source.name, type: source.type === 'url' ? 'url' : 'text', url: source.url };
    const pending = saved ? undefined : source.pending ?? { previous };
    const wasUrl = source.type === 'url' || source.pending?.previous?.type === 'url';
    if (pending || source.pending || wasUrl) {
      this.sources = this.sources.map(s => s.id === id ? { ...s, type: 'text', url: undefined, pending } : s);
      if (saved) {
        this.persistCustom();
        this.persistEnabled();
        if (wasUrl && this.customSaved) cacheDelete('orbital_tle_custom_' + id);
      }
    }
    this.onSourcesChange?.(id);
  }

  private persistEnabled() {
    const ids = new Set(this.enabledIds);
    for (const s of this.sources) if (s.pending?.previous === null) ids.delete(s.id);
    return preferences.setItem(ENABLED_KEY, JSON.stringify([...ids]));
  }

  customSaved = $state(true);
  private persistCustom() {
    const defs: CustomSourceDef[] = this.sources
      .filter(s => !s.builtin)
      .flatMap(s => s.pending ? s.pending.previous ?? [] :
        { id: s.id, name: s.name, type: s.type as 'url' | 'text', url: s.url });
    this.customSaved = preferences.setItem(CUSTOM_KEY, JSON.stringify(defs));
  }
}

export const sourcesStore = new SourcesStore();
