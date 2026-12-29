// Progress can advance in another tab while writes here are failing. Read
// the durable record each time, keeping unsaved changes in the stores.
export const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

/** null means empty. Never replace an unreadable record (undefined). */
export function parseProgress(text: string | null): Record<string, unknown> | null | undefined {
  if (text === null) return null;
  try {
    const v = JSON.parse(text);
    if (isRecord(v)) return v;
  } catch { /* unreadable */ }
}

export function readProgress(key: string) {
  try { return parseProgress(localStorage.getItem(key)); }
  catch { return undefined; }
}

export function writeProgress(key: string, record: object) {
  try {
    const text = JSON.stringify(record);
    localStorage.setItem(key, text);
    return text;
  } catch { return undefined; }
}

export const validScore = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

/** Only real UTC days with a recorded time can count for XP or back pay. */
export function dailyTimes(value: unknown): Record<string, number> {
  const times: Record<string, number> = {};
  if (isRecord(value)) for (const [day, time] of Object.entries(value)) {
    if (validScore(time) && /^\d{4}-\d\d-\d\d$/.test(day) &&
        new Date(day).toJSON()?.slice(0, 10) === day) times[day] = time;
  }
  return times;
}
