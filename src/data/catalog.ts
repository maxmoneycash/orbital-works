/** Optional brightness and radio metadata. Neither blocks the tracker. */
import { getMirrorCatalogUrl, type CatalogName } from './tle-sources';
import { cacheGet, cachePut } from './cache-db';
import { fetchCatalogText } from './catalog-request';

const DAY = 24 * 60 * 60 * 1000;
const listeners = new Set<(name: CatalogName) => void>();

/** Cached or newly fetched metadata can arrive after the first prediction. */
export function onCatalogRefresh(cb: (name: CatalogName) => void) {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

function catalog<T extends object>(name: CatalogName, parse: (text: string) => T, empty: T) {
  const key = 'threescope_catalog_' + name;
  let current: T | null = null;
  let initial: Promise<T> | undefined;
  let pending: Promise<T> | undefined;
  let needsRefresh = false;

  function publish(value: T) {
    current = value;
    for (const listener of listeners) listener(name);
    return value;
  }

  async function download(saved?: T): Promise<T> {
    needsRefresh = true;
    if (navigator.onLine !== false) {
      let text: string, value: T;
      try {
        text = await fetchCatalogText(getMirrorCatalogUrl(name));
        value = parse(text);
      } catch {
        return current ?? (saved ? publish(saved) : empty);
      }
      needsRefresh = false;
      void cachePut(key, { ts: Date.now(), data: text });
      return publish(value);
    }
    return current ?? (saved ? publish(saved) : empty);
  }

  async function read() {
    const entry = await cacheGet(key);
    let saved: T | undefined;
    if (entry) {
      try { saved = parse(entry.data); } catch { /* Try the mirror instead. */ }
      const age = Date.now() - entry.ts;
      if (saved && age >= 0 && age < 7 * DAY) {
        publish(saved);
        // Show recent data immediately. A day-old copy can update in place.
        if (age > DAY) void refresh();
        return saved;
      }
    }
    // Even a week-old copy is preferable to an empty catalogue on failure.
    return refresh(saved);
  }

  function refresh(saved?: T) {
    return pending ??= download(saved).finally(() => { pending = undefined; });
  }

  return {
    get: () => current,
    load() {
      if (needsRefresh) return refresh();
      if (current) return Promise.resolve(current);
      return initial ??= read().finally(() => { initial = undefined; });
    },
  };
}

function parseStdmag(text: string): Map<number, number> {
  const raw = JSON.parse(text);
  const map = new Map<number, number>();
  for (const [key, value] of Object.entries(raw)) {
    const id = Number(key);
    if (!Number.isSafeInteger(id) || id <= 0 || typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error('Invalid magnitude');
    }
    map.set(id, value);
  }
  if (!map.size) throw new Error('Empty magnitude catalogue');
  return map;
}

const magnitudes = catalog('stdmag', parseStdmag, new Map<number, number>());
export const getStdmagMap = magnitudes.get;
export const loadStdmag = magnitudes.load;

export function getStdmag(noradId: number): number | null {
  return getStdmagMap()?.get(noradId) ?? null;
}

/** Backfill satellites parsed before the magnitude catalogue arrived. */
export function applyStdmag(satellites: { noradId: number; stdMag: number | null }[]) {
  const map = getStdmagMap();
  if (!map) return false;
  let changed = false;
  for (const sat of satellites) {
    const magnitude = map.get(sat.noradId);
    if (magnitude != null && magnitude !== sat.stdMag) {
      sat.stdMag = magnitude;
      changed = true;
    }
  }
  return changed;
}

type RawSatnogsData = Record<string, { sat?: (string | null)[]; tx: (string | number | null)[][] }>;

function parseSatnogs(text: string): RawSatnogsData {
  const raw: RawSatnogsData = JSON.parse(text);
  const ids = Object.keys(raw);
  if (!ids.length || Array.isArray(raw)) throw new Error('Empty satellite database');
  for (const id of ids) {
    const row = raw[id];
    if (!row || !Array.isArray(row.tx) || !row.tx.every(Array.isArray) ||
        (row.sat != null && !Array.isArray(row.sat)) ||
        (row.sat?.[0] != null && typeof row.sat[0] !== 'string')) throw new Error('Invalid satellite metadata');
  }
  return raw;
}

const satnogs = catalog<RawSatnogsData>('satnogs', parseSatnogs, {});
export const getSatnogsRaw = satnogs.get;
export const loadSatnogs = satnogs.load;
