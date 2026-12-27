/** Run with TZ=UTC tsx scripts/time/timezone-check.ts. Repeat with another host TZ. */
import assert from 'node:assert/strict';
import { epochToUnix, unixToEpoch } from '../../src/astro/epoch';
import { formatDatetimeTz, formatTimeTz, getDateComponentsTz, nextDayKeyTz, timezoneAbbrTz } from '../../src/format';
import { nudgeClock, otherOccurrence, parseLocalInput, parseUnixInput, resolveClock, type TimeChoice } from '../../src/ui/shared/time-input';

const la = 'America/Los_Angeles';
const unix = (iso: string) => Date.parse(iso + 'Z') / 1000;
const ref = unix('2026-12-26T12:00');
function accepted(value: TimeChoice) {
  assert.ok(value.ok, value.ok ? '' : value.error);
  return value;
}
function reject(value: TimeChoice, message: RegExp) {
  assert.equal(value.ok, false);
  assert.match(value.error, message);
}

const first = unix('1957-01-01T00:00');
const last = unix('2056-12-31T23:59:59');
for (const t of [first, -1, 0, 1, ref, last]) {
  assert.equal(accepted(parseUnixInput(' ' + t + ' ')).unix, t);
  for (const tz of [la, 'UTC', 'Asia/Kathmandu', 'Pacific/Kiritimati']) {
    const parts = getDateComponentsTz(t, tz);
    assert.equal(accepted(resolveClock(parts, tz, t)).unix, t);
  }
}
for (const t of [first - 1, last + 1, ref * 1000, ref * 1e6]) reject(parseUnixInput(String(t)), /1957.*2056/);
for (const value of ['', '  ', '1.1', 'NaN', 'Infinity', '1234abc', '12 30', '0x20', '1e9']) {
  reject(parseUnixInput(value), /whole seconds/);
}
reject(nudgeClock(last, 'UTC', 'second', 1), /1957/);
reject(nudgeClock(first, 'UTC', 'day', -1), /1957/);
reject(parseLocalInput('2057-01-01T00:00', 'UTC', ref), /1957/);
reject(parseLocalInput('1956-12-31T23:59:59', 'UTC', ref), /1957/);
for (const input of ['2026-02-29T12:00', '2026-02-01T24:00', '2026-01-31T07:60', '2026-02-01T12:00x', '']) {
  reject(parseLocalInput(input, la, ref), /valid date/);
}
assert.equal(accepted(parseLocalInput('2028-02-29T12:00', 'UTC', ref)).unix, unix('2028-02-29T12:00'));
reject(nudgeClock(unix('2026-01-31T12:00'), 'UTC', 'month', 1), /valid date/);
console.log('ok   Unix boundaries, milliseconds, malformed input, leap days and local dates spanning the year limit');

reject(parseLocalInput('2026-03-08T02:30', la, ref), /skipped/);
const spring = unix('2026-03-08T10:15');
const fall = unix('2026-11-01T10:15');
assert.equal(accepted(parseLocalInput('2026-03-08T03:15', la, ref)).unix, spring);
assert.equal(accepted(parseLocalInput('2026-11-01T02:15', la, ref)).unix, fall);
assert.equal(timezoneAbbrTz(spring, la), 'PDT');
assert.equal(timezoneAbbrTz(fall, la), 'PST');
const early = unix('2026-11-01T08:30');
const late = unix('2026-11-01T09:30');
assert.deepEqual(parseLocalInput('2026-11-01T01:30', la, ref), { ok: true, unix: early, alternate: late });
assert.deepEqual(parseLocalInput('2026-11-01T01:30', la, late + 120), { ok: true, unix: late, alternate: early });
const repeated = { unix: early, alternate: late };
assert.equal(otherOccurrence(early + 8, la, repeated), late + 8);
assert.equal(otherOccurrence(early + 1800, la, repeated), null);
assert.equal(otherOccurrence(early - 3601, la, repeated), null);
assert.equal(timezoneAbbrTz(early, la), 'PDT');
assert.equal(timezoneAbbrTz(late, la), 'PST');
assert.equal(accepted(nudgeClock(early, la, 'hour', 1)).unix, late);
assert.equal(accepted(nudgeClock(spring, la, 'hour', -1)).unix, spring - 3600);
assert.equal(accepted(nudgeClock(spring, la, 'day', -1)).unix, spring - 23 * 3600);
assert.equal(accepted(nudgeClock(fall, la, 'day', -1)).unix, fall - 25 * 3600);
assert.equal(nextDayKeyTz(unix('2026-03-08T07:30'), la), '2026-3-8');
assert.equal(nextDayKeyTz(unix('2026-11-01T07:30'), la), '2026-11-2');
assert.equal(nextDayKeyTz(unix('2026-12-31T23:30'), 'UTC'), '2027-1-1');
console.log('ok   US clock changes, both repeated times, elapsed hour vs calendar day, tomorrow and year rollover');

const berlin = accepted(parseLocalInput('2026-10-25T02:30', 'Europe/Berlin', ref));
assert.equal(berlin.unix, unix('2026-10-25T01:30'));
assert.equal(berlin.alternate, unix('2026-10-25T00:30'));
reject(parseLocalInput('2026-10-04T02:15', 'Australia/Lord_Howe', ref), /skipped/);
const halfHour = accepted(parseLocalInput('2026-04-05T01:45', 'Australia/Lord_Howe', ref));
assert.equal(halfHour.unix, unix('2026-04-04T15:15'));
assert.equal(halfHour.alternate, halfHour.unix - 1800);
assert.equal(accepted(parseLocalInput('2026-02-01T05:45', 'Asia/Kathmandu', ref)).unix, unix('2026-02-01T00:00'));
console.log('ok   European fold ordering, half-hour transitions and quarter-hour offsets');

for (let second = 0; second < 60; second++) {
  const t = unix('2026-03-08T10:00') + second;
  const roundTrip = epochToUnix(unixToEpoch(t));
  assert.equal(formatTimeTz(roundTrip, la), '03:00:' + String(second).padStart(2, '0'));
  assert.equal(formatDatetimeTz(roundTrip, la), formatDatetimeTz(t, la));
}
console.log('ok   integer seconds round-trip through orbital epoch display under host', Intl.DateTimeFormat().resolvedOptions().timeZone);
