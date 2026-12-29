// Storage can be blocked, or readable but too full for a write. Retain
// failed changes for this tab only. Never mask failures in the caller.
const temporary = new Map<string, string | null>();

export const preferences = {
  getItem(key: string): string | null {
    if (temporary.has(key)) return temporary.get(key) ?? null;
    try { return localStorage.getItem(key); }
    catch { return null; }
  },

  // Only actions that reload the page need to know whether the write stuck.
  setItem(key: string, value: string): boolean {
    try { localStorage.setItem(key, value); }
    catch { temporary.set(key, value); return false; }
    temporary.delete(key);
    return true;
  },

  removeItem(key: string) {
    try { localStorage.removeItem(key); }
    catch { temporary.set(key, null); return; }
    temporary.delete(key);
  },
};

/** Older one-time hints use 1, while toggles use true. */
export function savedFlag(key: string): boolean {
  const value = preferences.getItem(key);
  return value === '1' || value === 'true';
}

export function savedNumber(key: string): number | null {
  const raw = preferences.getItem(key);
  if (!raw?.trim()) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}
