/**
 * Booking status groups, all derived from the shared state machine (packages/shared/src/states.ts), so a new
 * status (e.g. collector_arrived) is classified everywhere without touching hard-coded lists.
 */
import { BOOKING_STATUSES, TERMINAL, BOOKING_TYPES, BOOKING_MODES, flowFor, canTransition, type BookingStatus, type BookingType, type BookingMode, type Role } from '@uh/shared';

const all = [...BOOKING_STATUSES] as BookingStatus[];
const not = (xs: readonly BookingStatus[]) => all.filter((s) => !xs.includes(s));

/** Statuses that give the slot back. Must match the partial unique index predicate in the search_and_slot_safety migration. */
export const FREES_SLOT: BookingStatus[] = ['cancelled_by_patient', 'cancelled_by_clinic', 'payment_failed', 'rescheduled'];
/** Bookings that hold their slot (everything else). */
export const HOLDS_SLOT: BookingStatus[] = not(FREES_SLOT);
/** Non-terminal: the booking is still going somewhere. */
export const ACTIVE: BookingStatus[] = not(TERMINAL);
/** Terminal statuses after which the partner's money is released for settlement. */
export const RELEASES_MONEY: BookingStatus[] = TERMINAL.filter((s) => !['payment_failed', 'rescheduled'].includes(s));
/** Never shown on operational boards (desk queue, doctor queue, dashboard): unpaid or replaced bookings. */
export const OFF_BOARD: BookingStatus[] = ['pending_payment', 'payment_failed', 'rescheduled'];

type Flow = { type: BookingType; mode: BookingMode };
const FLOWS: Flow[] = BOOKING_TYPES.flatMap((type) => BOOKING_MODES.filter((mode) => (type === 'lab') === (mode === 'home' || mode === 'lab_visit')).map((mode) => ({ type, mode })));

/** Statuses reached once the service itself has begun (the patient is with the provider or the sample is in). */
export const IN_SERVICE: BookingStatus[] = ['checked_in', 'with_doctor', 'in_call', 'sample_collected', 'processing'];
/** Active and the visit has not begun yet: reminders apply. */
export const BEFORE_VISIT: BookingStatus[] = ACTIVE.filter((s) => s !== 'pending_payment' && !IN_SERVICE.includes(s));
/** Active and already under way: still "current" even after the slot's end time. */
export const UNDER_WAY: BookingStatus[] = ACTIVE.filter((s) => s !== 'pending_payment' && s !== 'confirmed');

/** Statuses a role can act on or has just produced in some flow (non-terminal), e.g. a collector's day list. */
export function statusesFor(role: Role): BookingStatus[] {
  const out = new Set<BookingStatus>();
  for (const f of FLOWS) {
    for (const [from, edges] of Object.entries(flowFor(f.type, f.mode))) {
      for (const e of edges ?? []) {
        if (!e.by.includes(role)) continue;
        out.add(from as BookingStatus);
        if (!TERMINAL.includes(e.to)) out.add(e.to);
      }
    }
  }
  return all.filter((s) => out.has(s));
}
export const COLLECTOR_VISIBLE: BookingStatus[] = statusesFor('collector').filter((s) => s !== 'confirmed');

/** Can the system (a job) make this move for this kind of booking? */
export const systemMay = (type: BookingType, mode: BookingMode, from: BookingStatus, to: BookingStatus) => canTransition(type, mode, from, to, 'system').ok;
/** Can the customer cancel from here? */
export const customerMayCancel = (type: BookingType, mode: BookingMode, from: BookingStatus) => canTransition(type, mode, from, 'cancelled_by_patient', 'customer').ok;
