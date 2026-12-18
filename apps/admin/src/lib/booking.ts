import { CANCELLED, TERMINAL, flowFor, STATUS_LABEL, type BookingMode, type BookingStatus, type BookingType } from '@uh/shared';

/** Every status that exists in this booking's flow (shared state machine). */
export function flowStatuses(type: BookingType, mode: BookingMode): BookingStatus[] {
  const f = flowFor(type, mode);
  const set = new Set<BookingStatus>();
  for (const [from, edges] of Object.entries(f) as [BookingStatus, { to: BookingStatus }[]][]) {
    set.add(from);
    for (const e of edges) set.add(e.to);
  }
  return [...set];
}

/** Statuses an Urban Health admin may force this booking into (any status of its flow except the current one). */
export function forceTargets(type: BookingType, mode: BookingMode, from: BookingStatus): BookingStatus[] {
  if (TERMINAL.includes(from)) return [];
  return flowStatuses(type, mode).filter((s) => s !== from && s !== 'pending_payment');
}

/** Shortest path through the flow from `start` to `target` (used by the mock seed). */
export function pathTo(type: BookingType, mode: BookingMode, start: BookingStatus, target: BookingStatus): BookingStatus[] | null {
  const f = flowFor(type, mode);
  const prev = new Map<BookingStatus, BookingStatus | null>([[start, null]]);
  const q: BookingStatus[] = [start];
  while (q.length) {
    const cur = q.shift()!;
    if (cur === target) break;
    for (const e of f[cur] ?? []) if (!prev.has(e.to)) { prev.set(e.to, cur); q.push(e.to); }
  }
  if (!prev.has(target)) return null;
  const path: BookingStatus[] = [];
  for (let s: BookingStatus | null = target; s; s = prev.get(s) ?? null) path.unshift(s);
  return path;
}

export type Tone = 'green' | 'blue' | 'orange' | 'red' | 'grey' | 'navy' | 'purple';

export function statusTone(s: BookingStatus): Tone {
  if (s === 'completed' || s === 'report_ready') return 'green';
  if (s === 'payment_failed' || s === 'sample_rejected' || s === 'cancelled_by_clinic') return 'red';
  if (s === 'no_show' || s === 'cancelled_by_patient') return 'orange';
  if (s === 'rescheduled') return 'grey';
  if (s === 'pending_payment') return 'purple';
  if (s === 'confirmed') return 'navy';
  return 'blue';
}

/** Admin label: shared label, but distinguishes patient cancellations and no-shows for ops. */
export function statusLabel(s: BookingStatus): string {
  if (s === 'cancelled_by_patient') return 'Cancelled by patient';
  if (s === 'no_show') return 'No-show';
  return STATUS_LABEL[s];
}

export const isCancelled = (s: BookingStatus) => CANCELLED.includes(s);
export const isInProgress = (s: BookingStatus) =>
  ['checked_in', 'with_doctor', 'waiting_room', 'in_call', 'collector_assigned', 'collector_on_way', 'collector_arrived', 'sample_collected', 'processing'].includes(s);

export const MODE_LABEL: Record<BookingMode, string> = { clinic: 'clinic', video: 'video', home: 'home collection', lab_visit: 'at lab' };
export const TYPE_LABEL: Record<BookingType, string> = { doctor: 'Doctor', lab: 'Lab test', diet: 'Dietitian' };
