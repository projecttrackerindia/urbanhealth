import { rupees } from '@uh/shared';

/**
 * Notification templates (CONTRACT §10). WhatsApp templates must be approved in Meta Business Manager
 * with the same names and parameter order. Every message is also stored as an in-app Notification row.
 */
export type NotifyEvent =
  | 'booking_confirmed'
  | 'reminder_24h'
  | 'reminder_1h'
  | 'video_room_open'
  | 'collector_on_way'
  | 'collector_arrived'
  | 'report_ready'
  | 'prescription_ready'
  | 'diet_plan_ready'
  | 'refund_sent'
  | 'booking_cancelled_by_clinic'
  | 'booking_cancelled'
  | 'payment_failed'
  | 'follow_up_due'
  | 'partner_approved'
  | 'partner_invited'
  | 'partner_rejected'
  | 'payout_sent'
  | 'desk_new_booking'
  | 'support_reply';

type D = Record<string, any>;
export type Template = {
  title: (d: D) => string;
  body: (d: D) => string;
  whatsapp?: { template: string; params: (d: D) => string[] };
  push?: boolean;
  email?: boolean;
};

export const TEMPLATES: Record<NotifyEvent, Template> = {
  booking_confirmed: {
    title: () => 'Booking confirmed',
    body: (d) => `${d.what} on ${d.when}. Booking ${d.code}.`,
    whatsapp: { template: 'uh_booking_confirmed', params: (d) => [d.patientName, d.what, d.when, d.code] },
    push: true,
  },
  reminder_24h: {
    title: () => 'Reminder: tomorrow',
    body: (d) => `${d.what} tomorrow at ${d.time}. Booking ${d.code}.`,
    whatsapp: { template: 'uh_reminder_24h', params: (d) => [d.patientName, d.what, d.time, d.code] },
    push: true,
  },
  reminder_1h: {
    title: () => 'Starting in 1 hour',
    body: (d) => `${d.what} at ${d.time}. Booking ${d.code}.`,
    whatsapp: { template: 'uh_reminder_1h', params: (d) => [d.patientName, d.what, d.time, d.code] },
    push: true,
  },
  video_room_open: {
    title: () => 'Your video room is open',
    body: (d) => `Join your call with ${d.providerName} now. Booking ${d.code}.`,
    whatsapp: { template: 'uh_video_room_open', params: (d) => [d.providerName, d.code] },
    push: true,
  },
  collector_on_way: {
    title: () => 'Collector on the way',
    body: (d) => `${d.collectorName} is on the way and will reach in about ${d.etaMin} min. Booking ${d.code}.`,
    whatsapp: { template: 'uh_collector_on_way', params: (d) => [d.collectorName, String(d.etaMin), d.code] },
    push: true,
  },
  collector_arrived: {
    title: () => 'Collector has arrived',
    body: (d) => `${d.collectorName} is at your door for booking ${d.code}. Please keep your ID ready.`,
    whatsapp: { template: 'uh_collector_arrived', params: (d) => [d.collectorName, d.code] },
    push: true,
  },
  report_ready: {
    title: () => 'Your report is ready',
    body: (d) => `The report for ${d.what} is ready to view. Booking ${d.code}.`,
    whatsapp: { template: 'uh_report_ready', params: (d) => [d.patientName, d.what, d.code] },
    push: true,
  },
  prescription_ready: {
    title: () => 'Prescription ready',
    body: (d) => `${d.providerName} has shared your prescription. Booking ${d.code}.`,
    whatsapp: { template: 'uh_prescription_ready', params: (d) => [d.providerName, d.code] },
    push: true,
  },
  diet_plan_ready: {
    title: () => 'Diet plan ready',
    body: (d) => `${d.providerName} has shared your diet plan. Booking ${d.code}.`,
    whatsapp: { template: 'uh_diet_plan_ready', params: (d) => [d.providerName, d.code] },
    push: true,
  },
  refund_sent: {
    title: () => 'Refund sent',
    body: (d) => `${rupees(d.amountPaise)} refunded for booking ${d.code}${d.utr ? `. UTR ${d.utr}` : ''}. It can take 5–7 working days to reach your account.`,
    whatsapp: { template: 'uh_refund_sent', params: (d) => [rupees(d.amountPaise), d.code, d.utr ?? '-'] },
    push: true,
  },
  booking_cancelled_by_clinic: {
    title: () => 'Booking cancelled by clinic',
    body: (d) => `Sorry, ${d.hospitalName} cancelled booking ${d.code}. You get a full refund.${d.nextSlot ? ` Next free slot: ${d.nextSlot}.` : ''}`,
    whatsapp: { template: 'uh_cancelled_by_clinic', params: (d) => [d.code, d.hospitalName, d.nextSlot ?? 'none this week'] },
    push: true,
  },
  booking_cancelled: {
    title: () => 'Booking cancelled',
    body: (d) => `Booking ${d.code} is cancelled.${d.refundPaise ? ` Refund: ${rupees(d.refundPaise)}.` : ''}`,
    push: true,
  },
  payment_failed: {
    title: () => 'Payment not completed',
    body: (d) => `We could not confirm payment for booking ${d.code}, so the slot was released.`,
    push: true,
  },
  follow_up_due: {
    title: () => 'Follow-up due',
    body: (d) => `${d.providerName} asked to see ${d.patientName} again around ${d.dueDate}. Book your follow-up.`,
    whatsapp: { template: 'uh_follow_up_due', params: (d) => [d.patientName, d.providerName, d.dueDate] },
    push: true,
  },
  partner_invited: {
    title: () => 'You are invited to Urban Health',
    body: (d) => `Hi ${d.name}, Urban Health invited ${d.hospitalName} to join as a partner. Sign in at ${d.url} with this ${d.channel} to finish onboarding.`,
    whatsapp: { template: 'uh_partner_invite', params: (d) => [d.name, d.hospitalName, d.url] },
    email: true,
  },
  partner_approved: {
    title: () => 'Application approved',
    body: (d) => `${d.hospitalName} is now live on Urban Health.`,
    whatsapp: { template: 'uh_partner_approved', params: (d) => [d.hospitalName] },
    email: true,
  },
  partner_rejected: {
    title: () => 'Application needs changes',
    body: (d) => `We could not approve ${d.hospitalName} yet: ${d.reason}`,
    whatsapp: { template: 'uh_partner_rejected', params: (d) => [d.hospitalName, d.reason] },
    email: true,
  },
  payout_sent: {
    title: () => 'Weekly payout sent',
    body: (d) => `${rupees(d.amountPaise)} paid for ${d.period}. UTR ${d.utr}.`,
    whatsapp: { template: 'uh_payout_sent', params: (d) => [rupees(d.amountPaise), d.period, d.utr] },
    email: true,
  },
  desk_new_booking: {
    title: () => 'New booking',
    body: (d) => `${d.patientName} booked ${d.providerName} at ${d.time}. Booking ${d.code}.`,
  },
  support_reply: {
    title: () => 'Support replied',
    body: (d) => d.preview,
    push: true,
  },
};
