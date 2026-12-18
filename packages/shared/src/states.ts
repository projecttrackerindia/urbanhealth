// Booking state machines. Every lane imports this; the API enforces it.
export const ROLES = [
  'customer', 'hospital_admin', 'front_desk', 'doctor', 'dietitian', 'lab_staff', 'collector',
  'uh_ops', 'uh_support', 'uh_finance', 'uh_super', 'system',
] as const;
export type Role = (typeof ROLES)[number];
export const UH_ROLES: Role[] = ['uh_ops', 'uh_support', 'uh_finance', 'uh_super'];

export const BOOKING_TYPES = ['doctor', 'lab', 'diet'] as const;
export type BookingType = (typeof BOOKING_TYPES)[number];
export const BOOKING_MODES = ['clinic', 'video', 'home', 'lab_visit'] as const;
export type BookingMode = (typeof BOOKING_MODES)[number];

export const BOOKING_STATUSES = [
  'pending_payment', 'payment_failed', 'confirmed',
  'checked_in', 'with_doctor', 'waiting_room', 'in_call', 'completed',
  'collector_assigned', 'collector_on_way', 'collector_arrived', 'sample_collected', 'processing', 'report_ready', 'sample_rejected',
  'cancelled_by_patient', 'cancelled_by_clinic', 'no_show', 'rescheduled',
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const TERMINAL: BookingStatus[] = [
  'payment_failed', 'completed', 'report_ready', 'sample_rejected',
  'cancelled_by_patient', 'cancelled_by_clinic', 'no_show', 'rescheduled',
];
export const CANCELLED: BookingStatus[] = ['cancelled_by_patient', 'cancelled_by_clinic', 'no_show', 'payment_failed'];

type Edge = { to: BookingStatus; by: Role[] };
type Flow = Partial<Record<BookingStatus, Edge[]>>;

const CANCEL_EDGES = (extraClinic: Role[]): Edge[] => [
  { to: 'cancelled_by_patient', by: ['customer'] },
  { to: 'cancelled_by_clinic', by: ['hospital_admin', 'front_desk', 'system', ...extraClinic] },
  { to: 'rescheduled', by: ['customer', 'front_desk', 'hospital_admin'] },
];

const clinic: Flow = {
  pending_payment: [{ to: 'confirmed', by: ['system'] }, { to: 'payment_failed', by: ['system'] }, { to: 'cancelled_by_patient', by: ['customer'] }],
  confirmed: [
    { to: 'checked_in', by: ['front_desk', 'hospital_admin'] },
    { to: 'no_show', by: ['front_desk', 'hospital_admin', 'system'] },
    ...CANCEL_EDGES(['doctor', 'dietitian']),
  ],
  checked_in: [{ to: 'with_doctor', by: ['doctor', 'dietitian', 'front_desk'] }, { to: 'no_show', by: ['front_desk'] }],
  with_doctor: [{ to: 'completed', by: ['doctor', 'dietitian'] }],
};

const video: Flow = {
  pending_payment: clinic.pending_payment,
  confirmed: [
    { to: 'waiting_room', by: ['system', 'customer'] },
    { to: 'in_call', by: ['doctor', 'dietitian'] },
    { to: 'no_show', by: ['system', 'doctor', 'dietitian'] },
    ...CANCEL_EDGES(['doctor', 'dietitian']),
  ],
  waiting_room: [
    { to: 'in_call', by: ['doctor', 'dietitian'] },
    { to: 'cancelled_by_clinic', by: ['system', 'doctor', 'dietitian'] },
    { to: 'no_show', by: ['system', 'doctor', 'dietitian'] },
  ],
  in_call: [{ to: 'completed', by: ['doctor', 'dietitian'] }],
};

const labHome: Flow = {
  pending_payment: clinic.pending_payment,
  confirmed: [{ to: 'collector_assigned', by: ['lab_staff', 'hospital_admin'] }, ...CANCEL_EDGES(['lab_staff'])],
  collector_assigned: [
    { to: 'collector_on_way', by: ['collector', 'lab_staff'] },
    { to: 'collector_assigned', by: ['lab_staff', 'hospital_admin'] },
    ...CANCEL_EDGES(['lab_staff']),
  ],
  collector_on_way: [
    { to: 'collector_arrived', by: ['collector', 'lab_staff'] },
    { to: 'sample_collected', by: ['collector', 'lab_staff'] },
    { to: 'no_show', by: ['collector', 'lab_staff'] },
  ],
  // Optional step: the collector marks arrival at the door before collecting.
  collector_arrived: [
    { to: 'sample_collected', by: ['collector', 'lab_staff'] },
    { to: 'no_show', by: ['collector', 'lab_staff'] },
  ],
  sample_collected: [{ to: 'processing', by: ['lab_staff'] }, { to: 'sample_rejected', by: ['lab_staff'] }],
  processing: [{ to: 'report_ready', by: ['lab_staff'] }, { to: 'sample_rejected', by: ['lab_staff'] }],
};

const labVisit: Flow = {
  pending_payment: clinic.pending_payment,
  confirmed: [
    { to: 'checked_in', by: ['lab_staff', 'front_desk', 'hospital_admin'] },
    { to: 'no_show', by: ['lab_staff', 'system'] },
    ...CANCEL_EDGES(['lab_staff']),
  ],
  checked_in: [{ to: 'sample_collected', by: ['lab_staff'] }],
  sample_collected: labHome.sample_collected,
  processing: labHome.processing,
};

export function flowFor(type: BookingType, mode: BookingMode): Flow {
  if (type === 'lab') return mode === 'home' ? labHome : labVisit;
  return mode === 'video' ? video : clinic;
}

export type TransitionCheck = { ok: true } | { ok: false; code: 'invalid_transition' | 'forbidden' };

/** UH roles may force any non-terminal move (API must require a reason and audit it). */
export function canTransition(type: BookingType, mode: BookingMode, from: BookingStatus, to: BookingStatus, role: Role): TransitionCheck {
  if (UH_ROLES.includes(role)) {
    return TERMINAL.includes(from) ? { ok: false, code: 'invalid_transition' } : { ok: true };
  }
  const edge = flowFor(type, mode)[from]?.find((e) => e.to === to);
  if (!edge) return { ok: false, code: 'invalid_transition' };
  return edge.by.includes(role) ? { ok: true } : { ok: false, code: 'forbidden' };
}

export function nextStatuses(type: BookingType, mode: BookingMode, from: BookingStatus, role: Role): BookingStatus[] {
  return (flowFor(type, mode)[from] ?? []).filter((e) => e.by.includes(role)).map((e) => e.to);
}

/** Customer-facing label for every status. */
export const STATUS_LABEL: Record<BookingStatus, string> = {
  pending_payment: 'Waiting for payment', payment_failed: 'Payment failed', confirmed: 'Confirmed',
  checked_in: 'Checked in', with_doctor: 'With doctor', waiting_room: 'In waiting room', in_call: 'In call',
  completed: 'Completed', collector_assigned: 'Collector assigned', collector_on_way: 'Collector on the way', collector_arrived: 'Collector arrived',
  sample_collected: 'Sample collected', processing: 'Processing', report_ready: 'Report ready',
  sample_rejected: 'Sample needs re-collection', cancelled_by_patient: 'Cancelled', cancelled_by_clinic: 'Cancelled by clinic',
  no_show: 'Missed', rescheduled: 'Rescheduled',
};

export const CODE_PREFIX: Record<BookingType, string> = { doctor: 'B', lab: 'L', diet: 'D' };
