import { Vector3 } from 'three';
import { isLite } from '../lite';
import type { Satellite } from '../types';
import type { TLESourceConfig } from '../stores/sources.svelte';
import { parseTLE, parseOMM } from '../astro/propagator';
import { getMirrorUrl, getCelestrakUrl, getSourceByGroup, tleCacheMaxAgeMs } from './tle-sources';
import { applyStdmag } from './catalog';
import { fetchCatalogText } from './catalog-request';
import { detectFormat, normalizeToOMM, parseCSVLine } from './omm-formats';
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
  partial?: boolean; // Readable rows from an incomplete group, only as a last resort.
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
  return parseTLEEntries(extractTLEEntries(text));
}

type TLEEntry = [string, string, string];
function parseTLEEntries(entries: TLEEntry[]): Satellite[] {
  const satellites: Satellite[] = [];
  for (const [name, line1, line2] of entries) {
    const sat = parseTLE(name, line1, line2);
    if (sat) satellites.push(sat);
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
function extractTLEEntries(text: string, onIncomplete?: () => void): TLEEntry[] {
  const lines = text.split('\n').map(l => l.trimEnd()).filter(l => l.length > 0);
  const entries: TLEEntry[] = [];
  let i = 0;
  while (i < lines.length) {
    if (i + 2 < lines.length && lines[i + 1].startsWith('1 ') && lines[i + 2].startsWith('2 ')) {
      if (/^[12] [A-Z 0-9][ 0-9]{4}/.test(lines[i])) onIncomplete?.(); // Orphan line consumed as a name.
      entries.push([lines[i], lines[i + 1], lines[i + 2]]);
      i += 3;
    } else if (i + 1 < lines.length && lines[i].startsWith('1 ') && lines[i + 1].startsWith('2 ')) {
      entries.push([lines[i].substring(2, 7).trim(), lines[i], lines[i + 1]]);
      i += 2;
    } else {
      if (/^[12]( |$)/.test(lines[i])) onIncomplete?.();
      i++;
    }
  }
  return entries;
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

/** Track dropped rows through normalization and both parsers, without decoding JSON twice. */
export async function parseSatelliteDataParallel(text: string, onIncomplete?: () => void): Promise<Satellite[]> {
  let omm;
  try { omm = normalizeToOMM(text, onIncomplete); } catch { return []; }
  const entries = omm ? [] : extractTLEEntries(text, onIncomplete);
  const rows = omm ?? entries;
  const local = () => omm ? parseOMMRecords(omm) : parseTLEEntries(entries);
  const satellites = await parseRows(rows, omm !== null, local);
  if (satellites.length !== rows.length) onIncomplete?.();
  return satellites;
}

async function parseRows(rows: unknown[], isOMM: boolean, local: () => Satellite[]): Promise<Satellite[]> {
  if (rows.length < PARALLEL_THRESHOLD || typeof Worker === 'undefined') return local();

  // Limit both the number of workers and the size of each message. With a
  // small pool, copying half a constellation at once can stall the UI.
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

// Keep hand-entered lists permissive. Only an explicit [] represents an empty group.
export async function parseSatelliteGroup(text: string): Promise<Satellite[]> {
  const satellites = (await parseSatelliteDataParallel(text)).filter(readableOrbit);
  if (!satellites.length && !/^\s*\[\s*\]\s*$/.test(text)) throw new Error('No readable satellite data');
  return satellites;
}

function readableOrbit(s: Satellite): boolean {
  return Number.isFinite(s.noradId) && Number.isFinite(s.epochDays) &&
    Number.isFinite(s.meanMotion) && s.meanMotion > 0 && Number.isFinite(s.semiMajorAxis) &&
    Number.isFinite(s.eccentricity) && Number.isFinite(s.inclination) &&
    Number.isFinite(s.raan) && Number.isFinite(s.argPerigee) && Number.isFinite(s.meanAnomaly);
}

// The propagator turns null and empty OMM fields into zero and accepts short
// TLEs if even the first digit of mean motion survives. Neither is a complete orbit.
const requiredElements = [
  'NORAD_CAT_ID', 'MEAN_MOTION', 'INCLINATION', 'RA_OF_ASC_NODE', 'ECCENTRICITY', 'ARG_OF_PERICENTER',
  'MEAN_ANOMALY', 'MEAN_MOTION_DOT', 'BSTAR',
];
function completeOrbit(s: Satellite): boolean {
  if (!readableOrbit(s) || !Number.isSafeInteger(s.noradId) || s.noradId <= 0 ||
      !Number.isFinite(s.ndot) || !Number.isFinite(s.satrec.bstar)) return false;
  if (s.omm) {
    for (const field of requiredElements) {
      const value = s.omm[field];
      if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return false;
    }
    return true;
  }
  const { tleLine1, tleLine2 } = s;
  return !!tleLine1 && !!tleLine2 && tleLine1.length >= 61 && tleLine2.length >= 63 &&
    Number(tleLine2.slice(2, 7)) === s.noradId;
}

async function parseDownload(text: string, expectedCount?: number) {
  let partial = false;
  const parsed = await parseSatelliteDataParallel(text, () => { partial = true; });
  const satellites = parsed.filter(completeOrbit);
  partial ||= parsed.length !== satellites.length || (expectedCount != null && expectedCount !== satellites.length);
  if (!satellites.length && (partial || !/^\s*\[\s*\]\s*$/.test(text))) throw new Error('No readable satellite data');
  return { satellites, partial };
}

async function loadFromCache(key: string, stale = false, newerThan?: number): Promise<FetchResult | null> {
  const entry = await cacheGet(key);
  if (!entry || !Number.isFinite(entry.ts) || typeof entry.data !== 'string') return null;
  // A failed refresh shouldn't send an entire constellation through the
  // parser again just to discard it in favor of the same copy in memory.
  if (newerThan != null && entry.ts <= newerThan) return null;
  const age = Date.now() - entry.ts;
  if (!stale && (age < 0 || age > tleCacheMaxAgeMs())) return null;
  try {
    const { satellites, partial } = await parseDownload(entry.data, entry.count);
    // Offline, reuse these parsed rows instead of reopening an identical fallback.
    if (partial && !stale && navigator.onLine !== false) return null;
    return { satellites, fetchedAt: entry.ts, cacheAge: age, source: stale || partial ? 'stale-cache' : 'cache', partial };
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

/** Text imports are stored as strings. Avoid reopening every cache miss as text. */
async function cachedGroup(cacheKey: string): Promise<{ data: string; count?: number } | null> {
  const entry = cacheKey.startsWith('orbital_source_text_') ? await cacheGetRaw(cacheKey) : await cacheGet(cacheKey);
  if (typeof entry === 'string') return { data: entry };
  return typeof entry?.data === 'string' ? entry : null;
}

/** Match the ID field exactly, without decoding every disabled catalogue. */
export async function cachedTleHasNorad(cacheKey: string, noradId: number): Promise<boolean> {
  const text = (await cachedGroup(cacheKey))?.data;
  const id = String(noradId);
  if (!text || !Number.isSafeInteger(noradId) || noradId <= 0 || !text.includes(id)) return false;
  switch (detectFormat(text)) {
    case 'json': return new RegExp(`"NORAD_CAT_ID"\\s*:\\s*"?0*${id}"?\\s*[,}]`).test(text);
    case 'tle': return new RegExp(`^1 [ 0]*${id}(?!\\d)`, 'm').test(text);
    case 'kvn': return new RegExp(`^\\s*NORAD_CAT_ID\\s*=\\s*0*${id}\\s*$`, 'm').test(text);
    case 'xml': return new RegExp(`<NORAD_CAT_ID>\\s*0*${id}\\s*</NORAD_CAT_ID>`).test(text);
    case 'csv': {
      const lines = text.trimStart().split('\n');
      const col = parseCSVLine(lines[0].trimEnd()).indexOf('NORAD_CAT_ID');
      return col >= 0 && lines.some(line => line.includes(id) && Number(parseCSVLine(line)[col]) === noradId);
    }
  }
}

/** Get satellite count from a cached source. */
export async function cachedTleSatCount(cacheKey: string): Promise<number> {
  const entry = await cachedGroup(cacheKey);
  if (!entry) return 0;
  if (typeof entry.count === 'number') return entry.count;
  // Only matching hand-entered lists and legacy downloads lack a saved count.
  try { return normalizeToOMM(entry.data)?.length ?? countTleLines(entry.data); }
  catch { return 0; }
}

// ── Fetching with mirror-first chain ──

async function fetchGroup(
  key: string, source: Provider, url: string, refresh: boolean, signal?: AbortSignal,
): Promise<FetchResult> {
  const host = cooldownKey(source, url);
  if (coolingDown(source, host)) throw Object.assign(new Error('Rate limited'), { rateLimited: true });
  const text = await fetchCatalogText(url, refresh, signal, resp => {
    if (resp.status === 429 || (source === 'network' && resp.status === 403)) {
      setCooldown(source, host, resp.headers.get('Retry-After'));
      throw Object.assign(new Error('HTTP ' + resp.status + ' — rate limited'), { rateLimited: true });
    }
  });

  const { satellites, partial } = await parseDownload(text);
  signal?.throwIfAborted();
  const fetchedAt = Date.now();
  if (!partial) await cachePut(key, { ts: fetchedAt, data: text, count: satellites.length });
  return { satellites, source, fetchedAt, partial };
}

export async function fetchTLEData(
  group: string, onStatus?: (msg: string) => void, refresh = false, signal?: AbortSignal, newerThan?: number,
): Promise<FetchResult> {
  const key = CACHE_KEY_PREFIX + group;
  if (!refresh) {
    const cached = await loadFromCache(key);
    if (cached) {
      onStatus?.(cached.partial ? 'Unavailable, using cached data' : 'Loading cached data...');
      return cached;
    }
  }

  const special = !!getSourceByGroup(group)?.special;
  return fetchWithFallback(key, [
    ['mirror', getMirrorUrl(group, special)],
    ['network', getCelestrakUrl(group, special)],
  ], refresh, signal, newerThan, onStatus);
}

// Custom URLs have no fixed expiry. Continue checking them on each load.
export function fetchCustomTLE(id: string, url: string, refresh: boolean, signal: AbortSignal, newerThan?: number) {
  return fetchWithFallback(CACHE_KEY_PREFIX + 'custom_' + id, [['url', url]], refresh, signal, newerThan);
}

async function fetchWithFallback(
  key: string, providers: [Provider, string][], refresh: boolean,
  signal?: AbortSignal, newerThan?: number, onStatus?: (msg: string) => void,
): Promise<FetchResult> {
  let lastError: unknown = new Error('Offline');
  let rateLimited = false;
  let partial: FetchResult | undefined;
  if (refresh || navigator.onLine !== false) {
    for (const [source, url] of providers) {
      signal?.throwIfAborted();
      try {
        onStatus?.(source === 'mirror' ? 'Fetching from mirror...' : 'Fetching from CelesTrak...');
        const result = await fetchGroup(key, source, url, refresh, signal);
        if (!result.partial) return result;
        // On a first visit keep usable rows only if no complete provider
        // or saved copy can help. Never persist a partial response.
        if (!partial || result.satellites.length > partial.satellites.length) partial = result;
      } catch (error) {
        rateLimited ||= !!(error as { rateLimited?: boolean })?.rateLimited;
        lastError = error;
        if (navigator.onLine === false) break;
      }
    }
  }
  signal?.throwIfAborted();
  const stale = await loadFromCache(key, true, newerThan);
  if (stale) {
    onStatus?.('Unavailable, using cached data');
    return { ...stale, rateLimited };
  }
  if (partial) {
    onStatus?.('Incomplete satellite data');
    return { ...partial, rateLimited };
  }
  onStatus?.('Unavailable, no cached data');
  if (rateLimited) throw Object.assign(new Error('Rate limited'), { rateLimited });
  throw lastError;
}
