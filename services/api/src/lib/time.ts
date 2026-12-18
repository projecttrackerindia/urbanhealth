/** Asia/Kolkata is UTC+05:30 all year (no DST). */
export const IST_OFFSET_MIN = 330;
const MS_MIN = 60_000;

/** 'YYYY-MM-DD' (IST calendar date) for an instant. */
export function istDate(d: Date): string {
  return new Date(d.getTime() + IST_OFFSET_MIN * MS_MIN).toISOString().slice(0, 10);
}

/** UTC instant for an IST wall-clock date + 'HH:MM'. */
export function istToUtc(date: string, hhmm = '00:00'): Date {
  const [h, m] = hhmm.split(':').map(Number);
  const base = Date.parse(`${date}T00:00:00.000Z`);
  return new Date(base + ((h ?? 0) * 60 + (m ?? 0) - IST_OFFSET_MIN) * MS_MIN);
}

/** IST weekday 0 (Sunday) – 6 for an IST date string. */
export function istWeekday(date: string): number {
  return new Date(`${date}T00:00:00.000Z`).getUTCDay();
}

export function istDayBounds(date: string): { from: Date; to: Date } {
  const from = istToUtc(date);
  return { from, to: new Date(from.getTime() + 24 * 60 * MS_MIN) };
}

export function addDays(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

export function hhmmToMin(s: string): number {
  const [h, m] = s.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

export function istTimeLabel(d: Date): string {
  const t = new Date(d.getTime() + IST_OFFSET_MIN * MS_MIN);
  const h = t.getUTCHours();
  const m = t.getUTCMinutes();
  const ampm = h >= 12 ? 'pm' : 'am';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${ampm}`;
}

export function istDateLabel(d: Date): string {
  const t = new Date(d.getTime() + IST_OFFSET_MIN * MS_MIN);
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${days[t.getUTCDay()]} ${t.getUTCDate()} ${months[t.getUTCMonth()]}`;
}

/** Monday 00:00 IST of the week containing `d` (as UTC instant). */
export function istWeekStart(d: Date): Date {
  const date = istDate(d);
  const wd = istWeekday(date);
  const back = (wd + 6) % 7;
  return istToUtc(addDays(date, -back));
}
