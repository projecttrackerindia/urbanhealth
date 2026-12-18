// Customer-facing timeline derived from the shared state machine and STATUS_LABEL.
import { CANCELLED, STATUS_LABEL, TERMINAL, type BookingMode, type BookingStatus, type BookingType } from '@uh/shared';
import type { Booking, BookingEvent, BookingSummary } from '@/api/types';
import { fmtTime } from './time';

export type TimelineStep = { key: string; label: string; state: 'done' | 'current' | 'todo' | 'failed'; time?: string; sub?: string };

/** Happy path for each flow (CONTRACT §5). */
export function happyPath(type: BookingType, mode: BookingMode): BookingStatus[] {
  if (type === 'lab') return mode === 'home'
    ? ['confirmed', 'collector_assigned', 'collector_on_way', 'collector_arrived', 'sample_collected', 'processing', 'report_ready']
    : ['confirmed', 'checked_in', 'sample_collected', 'processing', 'report_ready'];
  return mode === 'video' ? ['confirmed', 'waiting_room', 'in_call', 'completed'] : ['confirmed', 'checked_in', 'with_doctor', 'completed'];
}

const SUCCESS_END: BookingStatus[] = ['completed', 'report_ready'];
/** Steps the flow may skip (e.g. the collector goes straight from "on the way" to "sample collected"). */
const OPTIONAL: BookingStatus[] = ['collector_arrived'];

export function buildTimeline(b: Pick<Booking, 'type' | 'mode' | 'status'> & { events: BookingEvent[] }, labels: Partial<Record<BookingStatus, string>> = {}): TimelineStep[] {
  const reached = new Set(b.events.map((e) => e.to));
  // Optional steps appear only once they actually happen.
  const path = happyPath(b.type, b.mode).filter((s) => !OPTIONAL.includes(s) || reached.has(s) || b.status === s);
  const timeOf = (s: BookingStatus) => {
    const ev = [...b.events].reverse().find((e) => e.to === s);
    return ev ? fmtTime(ev.at) : undefined;
  };
  const label = (s: BookingStatus) => labels[s] ?? STATUS_LABEL[s];
  const booked: TimelineStep = { key: 'booked', label: 'Booked', state: 'done', time: b.events[0] ? fmtTime(b.events[0].at) : undefined };

  if (b.status === 'pending_payment') {
    return [{ ...booked, label: STATUS_LABEL.pending_payment, state: 'current' }, ...path.map((s) => ({ key: s, label: label(s), state: 'todo' as const }))];
  }
  const idx = path.indexOf(b.status);
  if (idx >= 0) {
    return [booked, ...path.map((s, i) => ({
      key: s, label: label(s), time: i <= idx ? timeOf(s) : undefined,
      state: (i < idx || (i === idx && SUCCESS_END.includes(s)) ? 'done' : i === idx ? 'current' : 'todo') as TimelineStep['state'],
    }))];
  }
  // Side exit (cancelled, no-show, rescheduled, payment failed, sample rejected): show what was reached, then the exit.
  const done = path.filter((s) => reached.has(s));
  return [booked, ...done.map((s) => ({ key: s, label: label(s), state: 'done' as const, time: timeOf(s) })), { key: b.status, label: STATUS_LABEL[b.status], state: 'failed', time: timeOf(b.status) }];
}

export const isTerminal = (s: BookingStatus) => TERMINAL.includes(s);
export const isCancelledLike = (s: BookingStatus) => CANCELLED.includes(s) || s === 'rescheduled';
export const modeLabel = (b: Pick<BookingSummary, 'type' | 'mode'>) =>
  b.mode === 'video' ? 'Video call' : b.mode === 'clinic' ? 'Clinic visit' : b.mode === 'home' ? 'Home collection' : 'Lab visit';

export function statusTone(s: BookingStatus): 'green' | 'blue' | 'orange' | 'red' | 'muted' {
  if (s === 'completed' || s === 'report_ready' || s === 'confirmed') return 'green';
  if (CANCELLED.includes(s) || s === 'sample_rejected') return 'red';
  if (s === 'pending_payment' || s === 'rescheduled') return 'orange';
  return 'blue';
}
