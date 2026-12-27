import { Vector3 } from 'three';
import type { Satellite } from '../types';
import type { TLESourceConfig } from '../stores/sources.svelte';
import { parseTLE, parseOMM } from '../astro/propagator';
import { getMirrorUrl, getCelestrakUrl, getSourceByGroup } from './tle-sources';
import { applyStdmag } from './catalog';
import { detectFormat, normalizeToOMM } from './omm-formats';
import { cacheGet, cacheGetRaw, cachePut, cacheDelete, cacheKeys } from './cache-db';

const CACHE_KEY_PREFIX = 'orbital_tle_';
const CACHE_MAX_AGE_MS = __TLE_CACHE_MAX_AGE_H__ * 60 * 60 * 1000;
const CACHE_EVICT_AGE_MS = __TLE_CACHE_EVICT_AGE_H__ * 60 * 60 * 1000;
type Provider = 'mirror' | 'network' | 'url';
export interface FetchResult {
  satellites: Satellite[];
  source: 'cache' | Provider | 'stale-cache';
  fetchedAt: number;
  cacheAge?: number;
  rateLimited?: boolean;
}

// A CelesTrak cooldown must not block the independent mirror, or vice versa.
// Cooldowns for user-supplied feeds are scoped to their origin in memory.
const cooldowns = new Map<string, number>();
const HOUR = 60 * 60 * 1000;
function cooldownKey(provider: Provider, url: string): string {
  return provider === 'url' ? new URL(url, location.href).origin : 'orbital_retry_after_' + provider;
}

function coolingDown(provider: Provider, key: string): boolean {
  let until = cooldowns.get(key) ?? 0;
  if (provider !== 'url') {
    try {
      until = Math.max(until, Number(localStorage.getItem(key)) || 0);
      // Previous releases stored the time of the direct provider's 403.
      if (provider === 'network') {
        const previous = Number(localStorage.getItem('orbital_ratelimited'));
        if (previous > 0) until = Math.max(until, previous + HOUR);
      }
    } catch { /* In-memory cooldowns work without storage. */ }
  }
  return Date.now() < until;
}

function setCooldown(provider: Provider, key: string, retryAfter: string | null) {
  const now = Date.now();
  const retryAt = retryAfter && /^\d+$/.test(retryAfter)
    ? now + Number(retryAfter) * 1000 : Date.parse(retryAfter ?? '');
  const until = Math.max(cooldowns.get(key) ?? 0, Number.isFinite(retryAt) && retryAt > now ? retryAt : now + HOUR);
  cooldowns.set(key, until);
  if (provider !== 'url') {
    try {
      const previous = Number(localStorage.getItem(key)) || 0;
      if (until > previous) localStorage.setItem(key, String(until));
    } catch { /* Private browsing. */ }
  }
}

// ── Format auto-detection ──

/** Detect if text is OMM JSON (starts with '[') or TLE text. */
function isOMMJson(text: string): boolean {
  return text.trimStart()[0] === '[';
}

// ── Unified parsing (auto-detects JSON, CSV, XML, KVN, TLE) ──

/** Parse OMM records (already-parsed objects) via satellite.js json2satrec. */
function parseOMMRecords(records: Record<string, unknown>[]): Satellite[] {
  const satellites: Satellite[] = [];
  for (const omm of records) {
    const sat = parseOMM(omm);
    if (sat) satellites.push(sat);
  }
  return satellites;
}

/** Parse OMM JSON text directly. */
function parseOMMJson(text: string): Satellite[] {
  return parseOMMRecords(JSON.parse(text));
}

/** Parse satellite data from any supported format (JSON, CSV, XML, KVN, TLE). */
export function parseSatelliteData(text: string): Satellite[] {
  const fmt = detectFormat(text);
  if (fmt === 'tle') return parseTLEText(text);
  if (fmt === 'json') return parseOMMJson(text);
  // CSV, XML, KVN: normalize to OMM records, then parse
  const records = normalizeToOMM(text);
  return records ? parseOMMRecords(records) : [];
}

// ── TLE text parsing ──

export function parseTLEText(text: string): Satellite[] {
  const lines = text.split('\n').map(l => l.trimEnd()).filter(l => l.length > 0);
  const satellites: Satellite[] = [];

  let i = 0;
  while (i < lines.length) {
    if (i + 2 < lines.length && lines[i + 1].startsWith('1 ') && lines[i + 2].startsWith('2 ')) {
      const sat = parseTLE(lines[i], lines[i + 1], lines[i + 2]);
      if (sat) satellites.push(sat);
      i += 3;
    } else if (i + 1 < lines.length && lines[i].startsWith('1 ') && lines[i + 1].startsWith('2 ')) {
      const noradId = lines[i].substring(2, 7).trim();
      const sat = parseTLE(noradId, lines[i], lines[i + 1]);
      if (sat) satellites.push(sat);
      i += 2;
    } else {
      i++;
    }
  }

  return satellites;
}

// ── Parallel parsing via Web Workers ──

const PARALLEL_THRESHOLD = 3000;
const PARSE_TIMEOUT_MS = 15000;
type ParseChunk = (chunk: unknown[], isOMM: boolean) => Promise<any[]>;
const readyParsers = new Set<ParseChunk>();
let parsersStarted = false;

function startParser() {
  const worker = new Worker(
    new URL('./tle-parse-worker.ts', import.meta.url),
    { type: 'module' },
  );
  let nextId = 0;
  const pending = new Map<number, {
    resolve: (results: any[]) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }>();

  // A failed worker can own chunks from several loads. Release all of them
  // to the synchronous fallback, without disturbing other workers.
  function retire() {
    readyParsers.delete(parse);
    worker.onmessage = worker.onerror = worker.onmessageerror = null;
    worker.terminate();
    for (const { reject, timer } of pending.values()) {
      clearTimeout(timer);
      reject(new Error('Satellite parser unavailable'));
    }
    pending.clear();
  }

  const parse: ParseChunk = (chunk, isOMM) => new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject, timer: setTimeout(retire, PARSE_TIMEOUT_MS) });
    try {
      worker.postMessage(isOMM ? { ommRecords: chunk, id } : { entries: chunk, id });
    } catch { retire(); }
  });
  worker.onerror = worker.onmessageerror = retire;
  worker.onmessage = ({ data }: MessageEvent<{ ready: true } | { id: number; results: any[] }>) => {
    if ('ready' in data) {
      readyParsers.add(parse);
      return;
    }
    const call = pending.get(data.id);
    if (!call) return;
    pending.delete(data.id);
    clearTimeout(call.timer);
    call.resolve(data.results);
  };
}

/** Pre-create workers so module compilation overlaps with texture downloads. */
export function warmupTLEWorkers() {
  if (parsersStarted || typeof Worker === 'undefined') return;
  parsersStarted = true;
  try {
    const count = Math.min(navigator.hardwareConcurrency || 4, 8);
    for (let i = 0; i < count; i++) startParser();
  } catch { /* Keep any parsers created before reaching the browser limit. */ }
}

/** Extract [name, line1, line2] triplets from TLE text without running twoline2satrec. */
function extractTLEEntries(text: string): [string, string, string][] {
  const lines = text.split('\n').map(l => l.trimEnd()).filter(l => l.length > 0);
  const entries: [string, string, string][] = [];
  let i = 0;
  while (i < lines.length) {
    if (i + 2 < lines.length && lines[i + 1].startsWith('1 ') && lines[i + 2].startsWith('2 ')) {
      entries.push([lines[i], lines[i + 1], lines[i + 2]]);
      i += 3;
    } else if (i + 1 < lines.length && lines[i].startsWith('1 ') && lines[i + 1].startsWith('2 ')) {
      entries.push([lines[i].substring(2, 7).trim(), lines[i], lines[i + 1]]);
      i += 2;
    } else {
      i++;
    }
  }
  return entries;
}

/** Count satellites in data text (auto-detects format). */
function countSatellites(text: string): number {
  if (isOMMJson(text)) {
    // Quick count without full parse — count array elements
    try {
      return JSON.parse(text).length;
    } catch {
      return 0;
    }
  }
  return countTleLines(text);
}

function countTleLines(text: string): number {
  let count = text.startsWith('1 ') ? 1 : 0;
  let pos = 0;
  while ((pos = text.indexOf('\n1 ', pos)) !== -1) {
    count++;
    pos += 3;
  }
  return count;
}

/** Parse satellite data, dispatching to web workers for large datasets (>3000 sats). */
export async function parseSatelliteDataParallel(text: string): Promise<Satellite[]> {
  const fmt = detectFormat(text);
  const isOMM = fmt !== 'tle';

  // Normalize CSV/XML/KVN upfront into OMM records (lightweight text parsing)
  // For JSON, parse once; for TLE, use cheap line scan
  let items: unknown[] | null = null;
  let satCount: number;
  if (fmt === 'json') {
    try { items = JSON.parse(text); } catch { return []; }
    satCount = items!.length;
  } else if (fmt === 'csv' || fmt === 'xml' || fmt === 'kvn') {
    items = normalizeToOMM(text);
    satCount = items?.length ?? 0;
    if (!satCount) return [];
  } else {
    satCount = countTleLines(text);
  }

  if (satCount < PARALLEL_THRESHOLD || readyParsers.size < 2) {
    // Sync path — reuse already-parsed OMM items if available
    if (isOMM && items) {
      return parseOMMRecords(items as Record<string, unknown>[]);
    }
    return parseSatelliteData(text);
  }

  try {
    // Workers may finish loading out of order. Use only those that signalled ready.
    const pool = [...readyParsers];
    const useCount = pool.length;

    // For OMM formats, items already parsed; for TLE, extract [name, line1, line2] triplets
    if (!items) items = extractTLEEntries(text);
    const chunkSize = Math.ceil(items.length / useCount);

    const promises: Promise<any[]>[] = [];
    for (let i = 0; i < useCount; i++) {
      const chunk = items.slice(i * chunkSize, (i + 1) * chunkSize);
      if (chunk.length === 0) break;
      promises.push(pool[i](chunk, isOMM));
    }

    const results = await Promise.all(promises);

    const satellites: Satellite[] = [];
    for (const chunk of results) {
      for (const raw of chunk) {
        raw.currentPos = new Vector3();
        satellites.push(raw as Satellite);
      }
    }
    applyStdmag(satellites);
    return satellites;
  } catch {
    return parseSatelliteData(text);
  }
}

// ── Cache (IndexedDB) ──

// A truncated list can parse to zero satellites and missing elements can produce
// NaN even when satellite.js returns a record. Treat only an explicit [] as empty.
// Apply the same check to groups cached by older versions.
export async function parseSatelliteGroup(text: string): Promise<Satellite[]> {
  const satellites = (await parseSatelliteDataParallel(text)).filter(s =>
    Number.isFinite(s.noradId) && Number.isFinite(s.epochDays) &&
    Number.isFinite(s.meanMotion) && s.meanMotion > 0 && Number.isFinite(s.semiMajorAxis) &&
    Number.isFinite(s.eccentricity) && Number.isFinite(s.inclination) &&
    Number.isFinite(s.raan) && Number.isFinite(s.argPerigee) && Number.isFinite(s.meanAnomaly)
  );
  if (!satellites.length && !/^\s*\[\s*\]\s*$/.test(text)) throw new Error('No readable satellite data');
  return satellites;
}

async function loadFromCache(key: string, stale = false): Promise<FetchResult | null> {
  const entry = await cacheGet(key);
  if (!entry || !Number.isFinite(entry.ts) || typeof entry.data !== 'string') return null;
  const age = Date.now() - entry.ts;
  if (!stale && (age < 0 || age > CACHE_MAX_AGE_MS)) return null;
  try {
    const satellites = await parseSatelliteGroup(entry.data);
    return { satellites, fetchedAt: entry.ts, cacheAge: age, source: stale ? 'stale-cache' : 'cache' };
  } catch { return null; } // A damaged entry must not prevent a network fetch.
}

export async function getCacheAge(group: string): Promise<number | null> {
  const entry = await cacheGet(CACHE_KEY_PREFIX + group);
  if (!entry) return null;
  return Date.now() - entry.ts;
}

/**
 * Evict old entries for inactive sources. Keep enabled groups as a last
 * resort even when navigator.onLine is true but the providers are down.
 * Set VITE_TLE_CACHE_EVICT_AGE_H=0 to disable eviction.
 */
export async function evictExpiredTLECaches(enabled: TLESourceConfig[] = []) {
  if (!CACHE_EVICT_AGE_MS || !navigator.onLine) return;
  const keep = new Set(enabled.filter(src => src.type !== 'text')
    .map(src => CACHE_KEY_PREFIX + (src.type === 'url' ? 'custom_' + src.id : src.group)));
  const now = Date.now();
  for (const key of await cacheKeys()) {
    if (!key.startsWith(CACHE_KEY_PREFIX) || keep.has(key)) continue;
    const entry = await cacheGet(key);
    if (entry && now - entry.ts > CACHE_EVICT_AGE_MS) await cacheDelete(key);
  }
}

/** Read cached data text from IndexedDB (supports both CacheEntry and raw string). */
async function readCachedText(cacheKey: string): Promise<string | null> {
  // Try CacheEntry first (JSON-wrapped), then raw string
  const entry = await cacheGet(cacheKey);
  if (entry?.data) return entry.data;
  const raw = await cacheGetRaw(cacheKey);
  return raw;
}

/** Check if a NORAD ID exists in cached data (auto-detects format). */
export async function cachedTleHasNorad(cacheKey: string, noradId: number): Promise<boolean> {
  const text = await readCachedText(cacheKey);
  if (!text) return false;
  // JSON/CSV: search for NORAD ID as value
  if (text.includes(`"NORAD_CAT_ID":${noradId}`) || text.includes(`"NORAD_CAT_ID": ${noradId}`)) return true;
  // TLE: search for line-1 pattern
  const padded = String(noradId).padStart(5, '0');
  const needle = '1 ' + padded;
  if (text.includes('\n' + needle) || text.startsWith(needle)) return true;
  // CSV (unquoted): NORAD ID appears as a bare value after comma
  if (text.includes(`,${noradId},`) || text.includes(`,${noradId}\n`)) return true;
  return false;
}

/** Get satellite count from a cached source. */
export async function cachedTleSatCount(cacheKey: string): Promise<number> {
  const entry = await cacheGet(cacheKey);
  if (entry) {
    if (typeof entry.count === 'number') return entry.count;
    return countSatellites(entry.data);
  }
  // Raw string (text-type sources)
  const raw = await cacheGetRaw(cacheKey);
  if (raw) return countSatellites(raw);
  return 0;
}

// ── Fetching with mirror-first chain ──

async function fetchGroup(
  key: string, source: Provider, url: string, refresh: boolean, signal?: AbortSignal,
): Promise<FetchResult> {
  const host = cooldownKey(source, url);
  if (coolingDown(source, host)) throw Object.assign(new Error('Rate limited'), { rateLimited: true });
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = setTimeout(abort, 10000);
  signal?.addEventListener('abort', abort);
  let text: string;
  try {
    const resp = await fetch(url, { signal: controller.signal, cache: refresh ? 'no-cache' : 'default' });
    if (resp.status === 429 || (source === 'network' && resp.status === 403)) {
      setCooldown(source, host, resp.headers.get('Retry-After'));
      throw Object.assign(new Error('HTTP ' + resp.status + ' — rate limited'), { rateLimited: true });
    }
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    text = await resp.text(); // The body can stall after the headers arrive.
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }

  const satellites = await parseSatelliteGroup(text);
  signal?.throwIfAborted();
  const fetchedAt = Date.now();
  await cachePut(key, { ts: fetchedAt, data: text, count: satellites.length });
  return { satellites, source, fetchedAt };
}

export async function fetchTLEData(
  group: string, onStatus?: (msg: string) => void, refresh = false, signal?: AbortSignal,
): Promise<FetchResult> {
  const key = CACHE_KEY_PREFIX + group;
  if (!refresh) {
    const cached = await loadFromCache(key);
    if (cached) {
      onStatus?.('Loading cached data...');
      return cached;
    }
  }

  const special = !!getSourceByGroup(group)?.special;
  return fetchWithFallback(key, [
    ['mirror', getMirrorUrl(group, special)],
    ['network', getCelestrakUrl(group, special)],
  ], refresh, signal, onStatus);
}

// Custom URLs have no fixed expiry. Continue checking them on each load.
export function fetchCustomTLE(id: string, url: string, refresh: boolean, signal: AbortSignal) {
  return fetchWithFallback(CACHE_KEY_PREFIX + 'custom_' + id, [['url', url]], refresh, signal);
}

async function fetchWithFallback(
  key: string, providers: [Provider, string][], refresh: boolean,
  signal?: AbortSignal, onStatus?: (msg: string) => void,
): Promise<FetchResult> {
  let lastError: unknown = new Error('Offline');
  let rateLimited = false;
  if (refresh || navigator.onLine !== false) {
    for (const [source, url] of providers) {
      signal?.throwIfAborted();
      try {
        onStatus?.(source === 'mirror' ? 'Fetching from mirror...' : 'Fetching from CelesTrak...');
        return await fetchGroup(key, source, url, refresh, signal);
      } catch (error) {
        rateLimited ||= !!(error as { rateLimited?: boolean })?.rateLimited;
        lastError = error;
      }
    }
  }
  signal?.throwIfAborted();
  const stale = await loadFromCache(key, true);
  if (stale) {
    onStatus?.('Unavailable, using cached data');
    return { ...stale, rateLimited };
  }
  onStatus?.('Unavailable, no cached data');
  throw lastError;
}
