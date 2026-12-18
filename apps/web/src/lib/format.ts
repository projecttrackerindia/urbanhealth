// All times are stored in UTC and shown in Asia/Kolkata (§1).
import { formatInTimeZone, fromZonedTime, toZonedTime } from 'date-fns-tz';
import { addDays } from 'date-fns';
import { rupees, STATUS_LABEL, type BookingStatus } from '@uh/shared';

export const TZ = 'Asia/Kolkata';
export const money = (p: number | null | undefined) => (p == null ? '—' : rupees(p));
export const fmt = (iso: string | Date, pattern: string) => formatInTimeZone(iso, TZ, pattern);
export const time = (iso: string | Date) => fmt(iso, 'HH:mm');
export const time12 = (iso: string | Date) => fmt(iso, 'h:mm a');
export const date = (iso: string | Date) => fmt(iso, 'd MMM yyyy');
export const dateShort = (iso: string | Date) => fmt(iso, 'd MMM');
export const dateTime = (iso: string | Date) => fmt(iso, 'd MMM, HH:mm');
export const longDay = (iso: string | Date) => fmt(iso, 'EEEE d MMMM');
/** yyyy-MM-dd of a moment, in IST. */
export const ymd = (d: string | Date = new Date()) => fmt(d, 'yyyy-MM-dd');
export const todayYmd = () => ymd(new Date());
export const shiftYmd = (day: string, n: number) => ymd(addDays(fromZonedTime(`${day}T12:00:00`, TZ), n));
/** IST wall-clock (yyyy-MM-dd + HH:mm) → UTC ISO. */
export const istToUtc = (day: string, hhmm: string) => fromZonedTime(`${day}T${hhmm}:00`, TZ).toISOString();
/** Start/end of an IST day as UTC instants. */
export const dayRange = (day: string) => ({ from: fromZonedTime(`${day}T00:00:00`, TZ), to: fromZonedTime(`${day}T23:59:59.999`, TZ) });
export const istWeekday = (iso: string | Date) => toZonedTime(iso, TZ).getDay();
export const minutesSince = (iso: string, now = Date.now()) => Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000));
export const statusLabel = (s: BookingStatus) => STATUS_LABEL[s] ?? s;
export const paiseFromRupees = (v: string | number) => Math.round(Number(String(v).replace(/[₹,\s]/g, '')) * 100);
export const rupeesFromPaise = (p: number) => (p / 100).toString();
export const maskPhone = (p?: string | null) => (p ? p.replace(/^(\+?\d{2,3})?(\d{2})\d{5}(\d{3})$/, (_m, cc = '', a, b) => `${cc}${a}•••••${b}`) : '—');
export const initials = (name: string) => name.replace(/^(Dr\.?\s+)/i, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');
export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const pct = (bpsVal: number) => `${(bpsVal / 100).toFixed(bpsVal % 100 ? 1 : 0)}%`;
