import { formatDatetimeTz, getDateComponentsTz } from '../../format';

export type ClockParts = ReturnType<typeof getDateComponentsTz>;
export type TimeChoice =
  | { ok: true; unix: number; alternate?: number }
  | { ok: false; error: string };

// Orbital epochs use a two-digit UTC year, split at 57.
const firstUnix = Date.UTC(1957, 0, 1) / 1000;
const endUnix = Date.UTC(2057, 0, 1) / 1000;
const rangeError = { ok: false, error: 'Choose a time from 1957 through 2056 UTC.' } as const;
const dateError = { ok: false, error: 'Enter a valid date and time.' } as const;

function inRange(unix: number): boolean {
  return Number.isInteger(unix) && unix >= firstUnix && unix < endUnix;
}

export function parseUnixInput(value: string): TimeChoice {
  if (!/^[+-]?\d+$/.test(value.trim())) return { ok: false, error: 'Enter Unix time in whole seconds.' };
  const unix = Number(value);
  return inRange(unix) ? { ok: true, unix } : rangeError;
}

function asUtc({ year, month, day, hour, minute, second }: ClockParts): number {
  return Date.UTC(year, month - 1, day, hour, minute, second) / 1000;
}

/** Resolve a local clock reading by testing the real offsets on both sides of any transition. */
export function resolveClock(parts: ClockParts, tz: string, reference?: number): TimeChoice {
  if (!Object.values(parts).every(Number.isInteger)) return dateError;
  if (parts.year < 1956 || parts.year > 2057) return rangeError;
  const wall = asUtc(parts);
  if (!Number.isFinite(wall)) return dateError;
  const normalized = getDateComponentsTz(wall, 'UTC');
  if ((Object.keys(normalized) as (keyof ClockParts)[]).some(key => parts[key] !== normalized[key])) return dateError;

  // Try the prior UI's approximate offset first, but only accept exact round trips.
  const local = (unix: number) => asUtc(getDateComponentsTz(unix, tz));
  const offsets = new Set([wall, wall - 86400, wall + 86400].map(probe => local(probe) - probe));
  const matches = [...offsets].map(offset => wall - offset).filter(unix => local(unix) === wall);
  if (!matches.length) return { ok: false, error: 'This local time is skipped when the clocks change.' };
  const valid = matches.filter(inRange);
  if (!valid.length) return rangeError;
  if (valid.length === 1) return { ok: true, unix: valid[0] };

  // Editing the later occurrence of a repeated hour must not jump back to the first.
  if (reference !== undefined) {
    const referenceWall = local(reference);
    if (Math.floor(referenceWall / 3600) === Math.floor(wall / 3600) && wall - referenceWall + reference === valid[1]) {
      valid.reverse();
    }
  }
  return { ok: true, unix: valid[0], alternate: valid[1] };
}

// If playback continues while a choice is visible, switching occurrences
// should preserve the current seconds. Hide the choice outside that overlap.
export function otherOccurrence(unix: number, tz: string, choice: { unix: number; alternate: number }): number | null {
  const delta = choice.alternate - choice.unix;
  if (Math.abs(unix - choice.unix) >= Math.abs(delta)) return null;
  return formatDatetimeTz(unix, tz) === formatDatetimeTz(unix + delta, tz) ? unix + delta : null;
}

export function parseLocalInput(value: string, tz: string, reference: number): TimeChoice {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  if (!m) return dateError;
  return resolveClock({ year: +m[1], month: +m[2], day: +m[3], hour: +m[4], minute: +m[5], second: +(m[6] ?? 0) }, tz, reference);
}

export function nudgeClock(unix: number, tz: string, field: keyof ClockParts, delta: number): TimeChoice {
  if (field === 'second' || field === 'minute' || field === 'hour') {
    const next = unix + delta * { second: 1, minute: 60, hour: 3600 }[field];
    return inRange(next) ? { ok: true, unix: next } : rangeError;
  }
  // Calendar controls retain the local time, even on 23- and 25-hour days.
  const parts = getDateComponentsTz(unix, tz);
  if (field === 'day') return resolveClock(getDateComponentsTz(asUtc(parts) + delta * 86400, 'UTC'), tz);
  if (field === 'month') {
    const first = new Date(Date.UTC(parts.year, parts.month - 1 + delta, 1));
    parts.year = first.getUTCFullYear();
    parts.month = first.getUTCMonth() + 1;
  } else {
    parts.year += delta;
  }
  return resolveClock(parts, tz);
}
