/**
 * Thin async IndexedDB wrapper for TLE/catalog data caching.
 * Keeps large entries outside the localStorage quota.
 */

const DB_NAME = 'threescope-cache';
const DB_VERSION = 1;
const STORE_NAME = 'cache';
// Imported files are the user's own data. Hold an unsaved edit ahead of
// any older copy until a later edit commits or the user removes the file.
const pendingFiles = new Map<string, string>();

// A blocked upgrade or a stalled storage backend cannot hold up orbit data.
// Let a late connection serve future requests without opening a second one.
const CACHE_WAIT_MS = 3000;
let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    const timer = setTimeout(() => reject(new Error('Cache open timed out')), CACHE_WAIT_MS);
    req.onblocked = () => {
      clearTimeout(timer);
      reject(new Error('Cache open blocked by another tab'));
    };
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => {
      clearTimeout(timer);
      const db = req.result;
      const ready = dbPromise = Promise.resolve(db);
      db.onclose = () => { if (dbPromise === ready) dbPromise = null; };
      db.onversionchange = () => {
        if (dbPromise === ready) dbPromise = null;
        db.close();
      };
      resolve(db);
    };
    req.onerror = () => {
      clearTimeout(timer);
      reject(req.error);
    };
  });
  return dbPromise;
}

function tx(mode: IDBTransactionMode): Promise<IDBObjectStore> {
  return openDB().then(db => db.transaction(STORE_NAME, mode).objectStore(STORE_NAME));
}

function wrap<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Cache request timed out')), CACHE_WAIT_MS);
    req.onsuccess = () => { clearTimeout(timer); resolve(req.result); };
    req.onerror = () => { clearTimeout(timer); reject(req.error); };
  });
}

/** Wrapped cache entry (same shape as old localStorage JSON). */
export interface CacheEntry {
  ts: number;
  data: string;
  count?: number;
}

/** Get a JSON-wrapped cache entry by key. */
export async function cacheGet(key: string): Promise<CacheEntry | null> {
  try {
    const store = await tx('readonly');
    const val = await wrap(store.get(key));
    return val ?? null;
  } catch {
    return null;
  }
}

/** Put a JSON-wrapped cache entry. */
export async function cachePut(key: string, entry: CacheEntry): Promise<void> {
  try {
    const store = await tx('readwrite');
    await wrap(store.put(entry, key));
  } catch {
    console.warn(`[cache-db] failed to write "${key}"`);
  }
}

/** Delete a single cache entry. */
export async function cacheDelete(key: string): Promise<void> {
  pendingFiles.delete(key);
  if (key.startsWith('orbital_source_text_')) {
    try { localStorage.removeItem(key); } catch { /* no legacy storage */ }
  }
  try {
    const store = await tx('readwrite');
    await wrap(store.delete(key));
  } catch {}
}

/** Get raw string value (for orbital_source_text_* entries). */
export async function cacheGetRaw(key: string): Promise<string | null> {
  if (pendingFiles.has(key)) return pendingFiles.get(key)!;
  try {
    const store = await tx('readonly');
    const val = await wrap(store.get(key));
    if (typeof val === 'string') return val;
  } catch { /* try the pre-IndexedDB copy */ }
  if (!key.startsWith('orbital_source_text_')) return null;
  try { return localStorage.getItem(key); } catch { return null; }
}

/** A successful put can still roll back on quota at transaction commit. */
export async function cachePutRaw(key: string, text: string): Promise<boolean> {
  try {
    const store = await tx('readwrite');
    const transaction = store.transaction;
    store.put(text, key);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Import timed out')), CACHE_WAIT_MS);
      transaction.oncomplete = () => { clearTimeout(timer); resolve(); };
      transaction.onabort = () => { clearTimeout(timer); reject(transaction.error); };
    });
    pendingFiles.delete(key);
    return true;
  } catch {
    pendingFiles.set(key, text);
    return false;
  }
}

/** Get all keys in the store. */
export async function cacheKeys(): Promise<string[]> {
  try {
    const store = await tx('readonly');
    const keys = await wrap(store.getAllKeys());
    return keys.map(k => String(k));
  } catch {
    return [];
  }
}

/** Delete all keys matching a prefix. */
export async function cacheDeleteByPrefix(prefix: string): Promise<void> {
  try {
    const keys = await cacheKeys();
    const db = await openDB();
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    for (const key of keys) {
      if (key.startsWith(prefix)) store.delete(key);
    }
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
  } catch {}
}

/** Clean up old localStorage cache entries (one-time migration). */
export function cleanupLocalStorage(): void {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      // Only downloaded catalogues are replaceable. A local import can
      // still be the only copy on devices that never finished migration.
      if (key?.startsWith('threescope_catalog_')) {
        localStorage.removeItem(key);
      }
    }
  } catch {}
}
