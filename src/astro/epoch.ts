import { DELTA_T_S } from '../constants';

// Keep YYDDD.fraction for the TLE century (57 = 1957, 56 = 2056).
// Calculated dates can cross either edge. Only those use YYYYDDD.fraction,
// so an unambiguous 2057 never becomes the historical TLE year 57.
function encodeEpoch(year: number, day: number): number {
  const code = year >= 1957 && year <= 2056 ? year % 100 : year;
  return code * 1000 + day;
}

function epochYear(epoch: number): number {
  const code = Math.trunc(epoch / 1000);
  if (code >= 100) return code;
  return code < 57 ? 2000 + code : 1900 + code;
}

/** satellite.js retains only two year digits in epochyr, even for an OMM. */
export function elementEpoch(yy: number, day: number, ommEpoch?: unknown): number {
  if (typeof ommEpoch === 'string') {
    const year = Number(ommEpoch.slice(0, 4));
    if (year >= 1000) return encodeEpoch(year, day);
  }
  return yy * 1000 + day;
}

export function dateToEpoch(date: Date): number {
  const year = date.getUTCFullYear();
  const day = (date.getTime() - Date.UTC(year, 0, 1)) / 86400000 + 1;
  return encodeEpoch(year, day);
}

export function getCurrentRealTimeEpoch(): number {
  return dateToEpoch(new Date());
}

/** Apply a signed day offset before re-encoding the year. A reverse step
 * longer than one day must not borrow from the packed year digits. */
export function normalizeEpoch(epoch: number, deltaDays = 0): number {
  let year = epochYear(epoch);
  // Subtract the original year prefix after addition. This keeps exact
  // whole-second steps onto midnight at the precision of the packed value.
  let day = (epoch + deltaDays) - Math.trunc(epoch / 1000) * 1000;
  if (!Number.isFinite(day)) return NaN;
  if (Math.abs(deltaDays) > 366) return unixToEpoch(epochToUnix(epoch) + deltaDays * 86400);
  while (day < 1) {
    year--;
    day += daysInYear(year);
  }
  while (day >= daysInYear(year) + 1) {
    day -= daysInYear(year);
    year++;
  }
  return encodeEpoch(year, day);
}

function daysInYear(y: number): number {
  return y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 366 : 365;
}

export function epochToUnix(epoch: number): number {
  // A forecast keeps counting days from its starting January, even when
  // the live time has already been normalized to the following year.
  const jan1 = Date.UTC(epochYear(epoch), 0, 1);
  return jan1 / 1000 + (epoch % 1000 - 1) * 86400;
}

export function epochToDate(epoch: number): Date {
  return new Date(Math.round(epochToUnix(epoch) * 1000));
}

export function unixToEpoch(unixSeconds: number): number {
  return dateToEpoch(new Date(Math.round(unixSeconds * 1000)));
}

export function epochToJulianDate(epoch: number): number {
  const unix = epochToUnix(epoch);
  return unix / 86400.0 + 2440587.5;
}

/** Julian Date in Terrestrial Time (TT). Use for Meeus ephemeris formulas. */
export function epochToJulianDateTT(epoch: number): number {
  const unix = epochToUnix(epoch);
  return (unix + DELTA_T_S) / 86400.0 + 2440587.5;
}

export function epochToGmst(epoch: number): number {
  const jd = epochToJulianDate(epoch);
  let gmst = (280.46061837 + 360.98564736629 * (jd - 2451545.0)) % 360.0;
  if (gmst < 0) gmst += 360.0;
  return gmst;
}

export function epochToDatetimeStr(epoch: number): string {
  return epochToDate(epoch).toISOString().slice(0, 19).replace('T', ' ') + ' UTC';
}
