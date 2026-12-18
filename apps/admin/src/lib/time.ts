import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';
import { formatDistanceStrict } from 'date-fns';

export const TZ = 'Asia/Kolkata';
const d = (v: string | Date | number) => (v instanceof Date ? v : new Date(v));

export const fmtTime = (v: string | Date) => formatInTimeZone(d(v), TZ, 'HH:mm');
export const fmtDate = (v: string | Date) => formatInTimeZone(d(v), TZ, 'd MMM yyyy');
export const fmtDay = (v: string | Date) => formatInTimeZone(d(v), TZ, 'EEEE d MMMM');
export const fmtDateTime = (v: string | Date) => formatInTimeZone(d(v), TZ, 'd MMM, HH:mm');
export const fmtShort = (v: string | Date) => formatInTimeZone(d(v), TZ, 'd MMM');
/** yyyy-MM-dd for a moment, as seen in India. */
export const istDate = (v: string | Date | number = Date.now()) => formatInTimeZone(d(v), TZ, 'yyyy-MM-dd');
/** UTC instant of 00:00 IST on yyyy-MM-dd. */
export const istStartOfDay = (ymd: string) => fromZonedTime(`${ymd}T00:00:00`, TZ);
export const addDaysYmd = (ymd: string, n: number) => {
  const t = new Date(`${ymd}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};
/** Monday (yyyy-MM-dd) of the IST week containing ymd. */
export const mondayOf = (ymd: string) => {
  const t = new Date(`${ymd}T00:00:00Z`);
  const wd = (t.getUTCDay() + 6) % 7;
  return addDaysYmd(ymd, -wd);
};
export const ago = (v: string | Date, now: Date = new Date()) => formatDistanceStrict(d(v), now, { addSuffix: true });
/** mm:ss or h:mm:ss between two instants (absolute). */
export const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(Math.abs(ms) / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(ss)}` : `${m}:${p(ss)}`;
};
