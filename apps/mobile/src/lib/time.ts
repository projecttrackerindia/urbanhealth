// Times are stored in UTC and shown in Asia/Kolkata (CONTRACT §1). IST is a fixed +05:30 with no DST,
// so plain offset maths is exact and does not depend on Intl time-zone support in the JS engine.
export const IST_OFFSET_MS = 330 * 60_000;
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

const toDate = (d: Date | string | number) => (d instanceof Date ? d : new Date(d));
const pad = (n: number) => String(n).padStart(2, '0');

export function istParts(d: Date | string | number) {
  const x = new Date(toDate(d).getTime() + IST_OFFSET_MS);
  return { y: x.getUTCFullYear(), m: x.getUTCMonth(), d: x.getUTCDate(), hh: x.getUTCHours(), mm: x.getUTCMinutes(), wd: x.getUTCDay() };
}

/** 'YYYY-MM-DD' of the IST calendar day. */
export function istDateKey(d: Date | string | number) {
  const p = istParts(d);
  return `${p.y}-${pad(p.m + 1)}-${pad(p.d)}`;
}

/** UTC Date for an IST wall-clock time on an IST date key. */
export function fromIst(dateKey: string, hhmm = '00:00') {
  const [y, m, d] = dateKey.split('-').map(Number);
  const [hh, mm] = hhmm.split(':').map(Number);
  return new Date(Date.UTC(y, m - 1, d, hh, mm) - IST_OFFSET_MS);
}

export function addDaysKey(dateKey: string, n: number) {
  return istDateKey(fromIst(dateKey, '12:00').getTime() + n * 86_400_000);
}

export function weekdayOfKey(dateKey: string) {
  return istParts(fromIst(dateKey, '12:00')).wd;
}

/** '11:30 AM' */
export function fmtTime(d: Date | string | number) {
  const { hh, mm } = istParts(d);
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  return `${h12}:${pad(mm)} ${hh < 12 ? 'AM' : 'PM'}`;
}
/** '11:30' (12-hour, no suffix) for compact slot grids. */
export function fmtClock(d: Date | string | number) {
  const { hh, mm } = istParts(d);
  return `${hh % 12 === 0 ? 12 : hh % 12}:${pad(mm)}`;
}
/** 'Sat 19 Dec' */
export function fmtDay(d: Date | string | number) {
  const p = istParts(d);
  return `${DAYS[p.wd]} ${p.d} ${MONTHS[p.m]}`;
}
/** '17 Dec 2026' */
export function fmtDateLong(d: Date | string | number) {
  const p = istParts(d);
  return `${p.d} ${MONTHS[p.m]} ${p.y}`;
}
/** '2 Dec' */
export function fmtShort(d: Date | string | number) {
  const p = istParts(d);
  return `${p.d} ${MONTHS[p.m]}`;
}
export const weekdayShort = (d: Date | string | number) => DAYS[istParts(d).wd];
export const monthShort = (d: Date | string | number) => MONTHS[istParts(d).m];

/** 'TODAY' | 'TOMORROW' | 'SAT' | '19 DEC' relative to now (IST calendar days). */
export function relativeDayLabel(d: Date | string | number, now: Date = new Date()) {
  const diff = Math.round((fromIst(istDateKey(d)).getTime() - fromIst(istDateKey(now)).getTime()) / 86_400_000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  if (diff > 1 && diff < 7) return DAYS[istParts(d).wd];
  return fmtShort(d);
}

/** Notification-style time: '6:52' today, 'Yesterday', else '16 Dec'. */
export function fmtWhen(d: Date | string | number, now: Date = new Date()) {
  const rel = relativeDayLabel(d, now);
  if (rel === 'Today') return fmtTime(d);
  if (rel === 'Yesterday') return rel;
  return fmtShort(d);
}

export function minutesUntil(d: Date | string | number, now: Date = new Date()) {
  return Math.round((toDate(d).getTime() - now.getTime()) / 60_000);
}

export function ageFromDob(dob: string | null | undefined, now: Date = new Date()): number | null {
  if (!dob) return null;
  const [y, m, d] = dob.split('-').map(Number);
  const p = istParts(now);
  let age = p.y - y;
  if (p.m + 1 < m || (p.m + 1 === m && p.d < d)) age -= 1;
  return age;
}

/** Next n IST date keys starting today. */
export function nextDays(n: number, now: Date = new Date()) {
  const start = istDateKey(now);
  return Array.from({ length: n }, (_, i) => addDaysKey(start, i));
}

export function slotPeriod(d: Date | string | number): 'morning' | 'afternoon' | 'evening' {
  const { hh } = istParts(d);
  return hh < 12 ? 'morning' : hh < 17 ? 'afternoon' : 'evening';
}
