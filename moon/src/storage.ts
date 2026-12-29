/** Tiny namespaced wrappers around Web Storage that never throw (private mode, disabled storage). */

const PREFIX = 'mbe:';
// A full store can still return an older survey. Keep failed writes ahead
// of that copy for as long as the base stays loaded, including a saved null.
const pending = new Map<string, string>();

export function loadSetting<T>(key: string, fallback: T): T {
  try {
    const raw = pending.get(key) ?? window.localStorage.getItem(PREFIX + key);
    if (raw === null) return fallback;
    const value = JSON.parse(raw);
    // Callers with a null fallback validate their own record or list.
    if (value === null || (fallback !== null &&
      (typeof value !== typeof fallback || Array.isArray(value) !== Array.isArray(fallback)))) return fallback;
    return value;
  } catch {
    return fallback;
  }
}

export function saveSetting(key: string, value: unknown): void {
  let text: string;
  try { text = JSON.stringify(value); } catch { return; }
  if (text === undefined) return;
  try {
    window.localStorage.setItem(PREFIX + key, text);
    pending.delete(key);
  } catch {
    pending.set(key, text);
  }
}
