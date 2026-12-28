import { Vector3 } from 'three';
import { isLite } from '../lite';
import type { Satellite } from '../types';
import type { TLESourceConfig } from '../stores/sources.svelte';
import { parseTLE, parseOMM } from '../astro/propagator';
import { getMirrorUrl, getCelestrakUrl, getSourceByGroup, tleCacheMaxAgeMs } from './tle-sources';
import { applyStdmag } from './catalog';
import { detectFormat, normalizeToOMM } from './omm-formats';
import { cacheGet, cacheGetRaw, cachePut, cacheDelete, cacheKeys } from './cache-db';

const CACHE_KEY_PREFIX = 'orbital_tle_';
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
const MAX_CHUNK_ROWS = 1500;
const PARSE_TIMEOUT_MS = 15000;
const PARSER_IDLE_MS = 30000;
type ParseChunk = (chunk: unknown[], isOMM: boolean) => Promise<any[]>;
const parsers = new Set<ParseChunk>();

function startParser() {
  const worker = new Worker(
    new URL('./tle-parse-worker.ts', import.meta.url),
    { type: 'module' },
  );
  let nextId = 0;
  let idle: ReturnType<typeof setTimeout> | undefined;
  const pending = new Map<number, {
    resolve: (results: any[]) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }>();

  // A failed worker can own chunks from several loads. Release all of them
  // to the synchronous fallback, without disturbing other workers.
  function retire() {
    clearTimeout(idle);
    parsers.delete(parse);
    worker.onmessage = worker.onerror = worker.onmessageerror = null;
    worker.terminate();
    for (const { reject, timer } of pending.values()) {
      clearTimeout(timer);
      reject(new Error('Satellite parser unavailable'));
    }
    pending.clear();
  }

  const parse: ParseChunk = (chunk, isOMM) => new Promise((resolve, reject) => {
    clearTimeout(idle);
    const id = nextId++;
    pending.set(id, { resolve, reject, timer: setTimeout(retire, PARSE_TIMEOUT_MS) });
    try {
      worker.postMessage(isOMM ? { ommRecords: chunk, id } : { entries: chunk, id });
    } catch { retire(); }
  });
  worker.onerror = worker.onmessageerror = retire;
  worker.onmessage = ({ data }: MessageEvent<{ id: number; results: any[] }>) => {
    const call = pending.get(data.id);
    if (!call) return;
    pending.delete(data.id);
    clearTimeout(call.timer);
    call.resolve(data.results);
    if (!pending.size) idle = setTimeout(retire, PARSER_IDLE_MS);
  };
  parsers.add(parse);
}

/** Small lists (including the default 100 Brightest) need no workers.
 * Larger lists share a bounded pool. Messages posted during module startup
 * queue in the worker, so even a cold cache hit stays off the UI thread. */
function parserPool(chunks: number) {
  const count = Math.min(navigator.hardwareConcurrency || 4, isLite ? 2 : 8, chunks);
  try {
    while (parsers.size < count) startParser();
  } catch { /* Keep any parsers created before reaching the browser limit. */ }
  return [...parsers].slice(0, count);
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

/** Parse satellite data, dispatching to web workers for large datasets. */
export async function parseSatelliteDataParallel(text: string): Promise<Satellite[]> {
  const fmt = detectFormat(text);
  const isOMM = fmt !== 'tle';

  // Normalize CSV/XML/KVN upfront into OMM records (lightweight text parsing)
  // For JSON, parse once; for TLE, use cheap line scan
  let items: unknown[] | null = null;
  if (fmt === 'json') {
    try { items = JSON.parse(text); } catch { return []; }
  } else if (fmt === 'csv' || fmt === 'xml' || fmt === 'kvn') {
    items = normalizeToOMM(text);
    if (!items?.length) return [];
  } else if (typeof Worker !== 'undefined' && countTleLines(text) >= PARALLEL_THRESHOLD) {
    items = extractTLEEntries(text);
  }

  const local = () => isOMM && items ? parseOMMRecords(items as Record<string, unknown>[]) : parseTLEText(text);
  if (!items || items.length < PARALLEL_THRESHOLD || typeof Worker === 'undefined') return local();

  // Limit both the number of workers and the size of each message. With a
  // small pool, copying half a constellation at once can stall the UI.
  const rows = items;
  const count = Math.ceil(rows.length / MAX_CHUNK_ROWS);
  const size = Math.ceil(rows.length / count);
  const pool = parserPool(count);
  if (!pool.length) return local();
  const chunks: Satellite[][] = [];
  let next = 0;
  try {
    await Promise.all(pool.map(async parse => {
      while (next < count) {
        const i = next++;
        const result = await parse(rows.slice(i * size, (i + 1) * size), isOMM);
        for (const sat of result) sat.currentPos = new Vector3();
        chunks[i] = result;
      }
    }));
    const satellites = chunks.flat();
    applyStdmag(satellites);
    return satellites;
  } catch {
    next = count; // Don't send more chunks once another worker has failed.
    return local();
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
  if (!stale && (age < 0 || age > tleCacheMaxAgeMs())) return null;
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
