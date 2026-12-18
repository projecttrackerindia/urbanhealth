// Shapes recorded from services/api (seeded) — the normalisers must turn them into the console's view types.
import { nSummary, nBookingDetail, nBookingRow, nLive, nOtpSend, nPartnerDetail, nPartnerList, nRefund, nSettings, nSettlementPeriod, nThreadDetail, nThreadRow, nAudit } from '@/api/normalize';
import { lineBalances } from '@/lib/settlement';

const apiBooking = {
  id: 'b1', code: 'B4520', type: 'doctor', mode: 'video', status: 'cancelled_by_clinic', patientId: 'p1', customerId: 'c1', hospitalId: 'h1', providerId: 'v1',
  labTestIds: [], startsAt: '2026-12-14T14:00:00.000Z', endsAt: '2026-12-14T14:15:00.000Z', payMode: 'online', feePaise: 70000, platformFeePaise: 1900, discountPaise: 0,
  totalPaise: 71900, cancelReason: 'Doctor did not join', cancelledBy: 'system', tokenNo: null, createdAt: '2026-12-12T14:00:00.042Z',
  patient: { id: 'p1', name: 'Arjun Iyer', relation: 'self' }, provider: { id: 'v1', name: 'Dr. Kavya Reddy', kind: 'doctor' },
  hospital: { id: 'h1', name: 'Jayanagar Family Clinic', area: 'Jayanagar', city: 'Bengaluru' },
  timeline: [
    { from: 'pending_payment', to: 'confirmed', actorRole: 'system', reason: 'payment captured', at: '2026-12-12T14:01:00.067Z' },
    { from: 'waiting_room', to: 'cancelled_by_clinic', actorRole: 'system', reason: 'Doctor did not join', at: '2026-12-14T14:02:00.007Z' },
    { from: null, to: 'pending_payment', actorRole: 'customer', reason: 'created', at: '2026-12-18T11:51:11.570Z' },
  ],
  payments: [{ id: 'pay1', status: 'refunded', amountPaise: 71900, refundedPaise: 71900, method: 'netbanking', orderId: 'order_x', capturedAt: '2026-12-12T14:01:00.056Z' }],
  refunds: [{ id: 'r1', amountPaise: 71900, status: 'processed', reason: 'Doctor did not join', rule: 'clinic_cancel_full', utr: 'UTR1', createdAt: '2026-12-18T11:51:11.680Z' }],
  ledger: [{ account: 'partner', kind: 'commission', amountPaise: -8400 }],
};

describe('API normalisers', () => {
  it('OTP send', () => {
    expect(nOtpSend({ challengeId: 'x', channel: 'whatsapp', deliveredTo: '*****0001', resendAfterSec: 30, expiresAt: new Date(Date.now() + 300_000).toISOString() }))
      .toMatchObject({ challengeId: 'x', resendInSec: 30, maskedTarget: '*****0001' });
  });

  it('booking row and detail', () => {
    expect(nBookingRow(apiBooking)).toMatchObject({ patientName: 'Arjun Iyer', hospitalName: 'Jayanagar Family Clinic', providerName: 'Dr. Kavya Reddy', paymentStatus: 'refunded' });
    const d = nBookingDetail(apiBooking);
    expect(d.events[0].from).toBeNull(); // creation first even when its timestamp is later
    expect(d.events[0].reason).toBeNull();
    expect(d.booking.commissionBps).toBe(1200); // 8400 / 70000, from the ledger
    expect(d.refundablePaise).toBe(0);
    expect(d.refunds[0]).toMatchObject({ bookingCode: 'B4520', initiatedBy: { role: 'system' } });
    // force-transition responses carry an extra `booking` key; still the API shape
    expect(nBookingDetail({ ...apiBooking, booking: { id: 'b1' } }).booking.patientName).toBe('Arjun Iyer');
  });

  it('live snapshot', () => {
    const l = nLive({ date: '2026-12-18', counts: { checked_in: 3, in_call: 1, completed: 2, no_show: 1 }, total: 7, pendingPayment: 2, partnersInReview: 1, supportWaiting: 1,
      alerts: [{ kind: 'support_waiting', severity: 'medium', message: '1 chat(s) waiting for a person' }, { kind: 'partner_review', severity: 'medium', hospitalId: 'h1', message: 'X: 3+' }] });
    expect(l.counts).toMatchObject({ today: 7, inProgress: 4, completedToday: 2, noShowToday: 1, needAttention: 2 });
    expect(l.alerts.map((a) => a.kind)).toEqual(['support_sla', 'review_flag']);
    expect(l.partners.reviewFlags).toBe(1);
  });

  it('new API fields: notifications deliveries, payment-failure alerts, row payment and tests', () => {
    const d = nBookingDetail({ ...apiBooking, customer: { id: 'c1', name: 'Arjun Iyer', phone: '+919876500003', email: null },
      notifications: [{ id: 'n', kind: 'booking_confirmed', title: 'Booking confirmed', body: 'x', createdAt: '2026-12-18T12:21:52.491Z', readAt: null,
        deliveries: [{ channel: 'whatsapp', status: 'sent', sentAt: '2026-12-18T12:21:52.903Z' }, { channel: 'email', status: 'failed', sentAt: null, lastError: 'smtp' }] }] });
    expect(d.customer).toMatchObject({ name: 'Arjun Iyer', phone: '+919876500003' });
    expect(d.notifications[0]).toMatchObject({ channel: 'whatsapp', sentAt: '2026-12-18T12:21:52.903Z' });
    expect(d.notifications[0].deliveries?.[1]).toMatchObject({ channel: 'email', status: 'failed' });
    const l = nLive({ counts: {}, total: 0, paymentFailures24h: 1, clinicCancellations24h: 0, lateDoctors: 0, reviewFlags: 2,
      alerts: [{ kind: 'payment_failures', severity: 'medium', count: 1, bookingIds: ['b9'], message: '1 payment failure(s)' }] });
    expect(l.alerts[0]).toMatchObject({ kind: 'payment_failed', bookingId: 'b9' });
    expect(l.counts.paymentFailures24h).toBe(1);
    expect(l.partners.reviewFlags).toBe(2);
    expect(nBookingRow({ ...apiBooking, paymentStatus: 'captured', customerPhone: '+91•••••00003', labTestNames: ['HbA1c'] }))
      .toMatchObject({ paymentStatus: 'captured', customerPhone: '+91•••••00003', labTestNames: ['HbA1c'] });
  });

  it('thread summary in any of its shapes', () => {
    expect(nSummary({})).toBeNull();
    expect(nSummary('Collector late')).toMatchObject({ summary: 'Collector late' });
    expect(nSummary({ summary: 'Wrong strength', handoffReason: 'medicine error', confidence: 0.4 })).toMatchObject({ handoffReason: 'medicine error', confidence: 0.4 });
  });

  it('partners', () => {
    const l = nPartnerList({ items: [{ id: 'h1', name: 'A', type: 'lab', status: 'live', city: 'Kochi', area: 'E', commissionBps: 1500, reviewFlag: false, providers: 0, documents: 6 }], counts: { live: 3, in_review: 1, review: 0 } });
    expect(l.counts.all).toBe(4);
    expect(l.items[0].docsTotal).toBe(6);
    const d = nPartnerDetail({ id: 'h2', name: 'B', type: 'clinic', status: 'in_review', commissionBps: 1000, city: 'Kochi', area: 'M', bankLinked: false, clinicCancels7d: 0, agreementAcceptedAt: null,
      documents: [{ id: 'd1', kind: 'clinical_establishment', fileName: 'ce.pdf', status: 'uploaded', note: null, expiresAt: null, url: 'http://x/f' }], branches: [], providers: [] });
    expect(d.documents[0]).toMatchObject({ fileUrl: 'http://x/f', uploadedAt: null });
    expect(d.goLiveBlockers).toHaveLength(2);
    expect(d.hospital.bankAccountRef).toBeNull();
  });

  it('support threads', () => {
    const row = nThreadRow({ id: 't1', status: 'waiting_human', bookingId: null, subject: 'Late', priority: 1, assignedTo: null, createdAt: '2026-12-18T11:00:00Z', updatedAt: '2026-12-18T11:00:00Z', user: { name: 'Deepa', phone: '+91' }, bookingCode: null });
    expect(row).toMatchObject({ userName: 'Deepa', priority: 'high', slaDueAt: '2026-12-18T11:15:00.000Z' });
    const d = nThreadDetail({ id: 't1', status: 'waiting_human', priority: 1, createdAt: 'x', updatedAt: 'x', user: { id: 'u', name: 'Deepa' }, booking: null,
      messages: [{ id: 'm', from: 'bot', body: 'hi', meta: {}, at: '2026-12-18T11:00:00Z' }] }, null);
    expect(d.messages[0]).toMatchObject({ threadId: 't1', authorName: 'Claude support agent' });
  });

  it('settlement periods use inclusive IST dates and balance with adjustments', () => {
    const p = nSettlementPeriod({
      periodFrom: '2026-12-06T18:30:00.000Z', periodTo: '2026-12-13T18:30:00.000Z', periods: [{ periodFrom: '2026-12-06T18:30:00.000Z', periodTo: '2026-12-13T18:30:00.000Z' }],
      items: [{ id: 's', hospitalId: 'h', periodFrom: '2026-12-06T18:30:00.000Z', periodTo: '2026-12-13T18:30:00.000Z', grossPaise: 610000, commissionPaise: 52000, gstPaise: 9360, tcsPaise: 0, tdsPaise: 470,
        refundsPaise: 90000, adjustmentsPaise: -50000, netPaise: 408170, bookingCount: 9, status: 'paid', hospital: { id: 'h', name: 'Periyar' } }],
      totals: { bookings: 9, grossPaise: 610000, commissionPaise: 52000, gstPaise: 9360, tcsPaise: 0, tdsPaise: 470, refundsPaise: 90000, netPaise: 408170 },
    });
    expect(p).toMatchObject({ periodFrom: '2026-12-07', periodTo: '2026-12-13' });
    expect(p.items[0]).toMatchObject({ hospitalName: 'Periyar', bookings: 9, periodFrom: '2026-12-07', periodTo: '2026-12-13' });
    expect(lineBalances(p.items[0])).toBe(true);
  });

  it('refunds, audit and settings', () => {
    expect(nRefund({ id: 'r', bookingId: 'b', bookingCode: 'B1', amountPaise: 100, reason: 'x', rule: 'manual', status: 'processed', utr: null, initiatedRole: 'uh_support', createdAt: 'x' }).initiatedBy)
      .toMatchObject({ role: 'uh_support', name: 'Support' });
    expect(nAudit({ id: 'a', actorUserId: 'u', actorName: 'N', actorRole: 'uh_super', action: 'document.verified', entity: 'PartnerDocument', entityId: 'd', before: null, after: { reason: 'ok' }, ip: '1', at: 'x' }))
      .toMatchObject({ entity: 'partner_document', reason: 'ok' });
    expect(nSettings({ platform_fee_paise: 1900, commission_default_bps: 1000, tds_bps: 10, full_refund_hours: 4, half_refund_hours: 1, free_reschedule_hours: 2, support_refund_cap_paise: 200000, bot_refund_cap_paise: 50000, payment_expiry_minutes: 15 }))
      .not.toHaveProperty('payment_expiry_minutes');
  });
});
