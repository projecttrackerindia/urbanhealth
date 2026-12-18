import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import {
  AdminBookingsQuery, ForceTransitionBody, PartnersQuery, PartnerPatch, DocumentReviewBody, SupportThreadsQuery, AssignThreadBody, SupportMessageBody,
  AdminRefundBody, SettlementsQuery, SettlementRunBody, ReasonBody, DietVideoBody, AdminUserBody, AdminUserPatch, SettingsBody, AuditQuery, UsersQuery, PageQuery,
  UH_ROLES, type Role,
} from '@uh/shared';
import { prisma } from '../db.js';
import { maskTarget } from '../lib/mask.js';
import { deps } from '../deps.js';
import { actor, requireRoles } from '../lib/auth.js';
import { AppError, badRequest, conflict, forbidden, notFound, unprocessable } from '../lib/errors.js';
import { IdParam, paginate, cursorArgs, toCsv } from '../lib/http.js';
import { audit } from '../lib/audit.js';
import { bookingDTO, bookingInclude } from '../lib/dto.js';
import { clock } from '../lib/clock.js';
import { istDate, istDayBounds, istToUtc } from '../lib/time.js';
import { withTx } from '../lib/effects.js';
import { transition } from '../services/transition.js';
import { createRefund, refundCapFor } from '../services/refunds.js';
import { runSettlements, approveSettlement, holdSettlement, paySettlement, statementCsv, previousWeek, gstr8Csv, tdsCsv, invoiceHtml } from '../services/settlements.js';
import { allSettings, SETTING_DEFAULTS, invalidateSettings } from '../services/settings.js';
import { notify, notifyHospitalRoles } from '../notify/index.js';
import { refreshHospitalSearch } from '../services/search.js';
import { revokeAllSessions } from '../services/sessions.js';
import { bookingDetail } from './bookings.js';
import { settlementDTO } from './hospital.js';
import { threadDTO } from './support.js';
import { videoDTO } from './customer.js';

const anyUh = requireRoles(...(UH_ROLES as Role[]));
const ops = requireRoles('uh_ops', 'uh_super');
const supportRole = requireRoles('uh_support', 'uh_ops', 'uh_super');
const finance = requireRoles('uh_finance', 'uh_super');
const superOnly = requireRoles('uh_super');

function bookingWhere(q: z.infer<typeof AdminBookingsQuery>): Prisma.BookingWhereInput {
  return {
    ...(q.hospital ? { hospitalId: q.hospital } : {}),
    ...(q.type ? { type: q.type } : {}),
    ...(q.status ? { status: q.status } : {}),
    ...(q.date ? { startsAt: { gte: istDayBounds(q.date).from, lt: istDayBounds(q.date).to } } : {}),
    ...(q.q ? { OR: [{ code: { contains: q.q, mode: 'insensitive' } }, { patient: { name: { contains: q.q, mode: 'insensitive' } } }, { customer: { phone: { contains: q.q } } }, { hospital: { name: { contains: q.q, mode: 'insensitive' } } }] } : {}),
  };
}

export const adminRoutes: FastifyPluginAsyncZod = async (app) => {
  // ---------- Live ----------
  app.get('/admin/live', { onRequest: anyUh, schema: { tags: ['admin'] } }, async () => {
    const now = clock.now();
    const { from, to } = istDayBounds(istDate(now));
    const dayAgo = new Date(now.getTime() - 86_400_000);
    const [payFails, clinicCancels] = await Promise.all([
      prisma.bookingEvent.findMany({ where: { to: 'payment_failed', at: { gte: dayAgo } }, select: { bookingId: true, booking: { select: { code: true, hospitalId: true } } } }),
      prisma.bookingEvent.findMany({ where: { to: 'cancelled_by_clinic', at: { gte: dayAgo } }, select: { bookingId: true, reason: true, booking: { select: { code: true, hospitalId: true, hospital: { select: { name: true } } } } } }),
    ]);
    const [byStatus, waiting, support, reviewFlags, failedRefunds, failedOutbox, inReview, pendingPay] = await Promise.all([
      prisma.booking.groupBy({ by: ['status'], where: { startsAt: { gte: from, lt: to } }, _count: { _all: true } }),
      prisma.booking.findMany({ where: { status: 'waiting_room', startsAt: { lt: new Date(now.getTime() - 5 * 60_000) } }, select: { id: true, code: true, startsAt: true, hospitalId: true }, take: 20 }),
      prisma.supportThread.count({ where: { status: 'waiting_human' } }),
      prisma.hospital.findMany({ where: { reviewFlag: true }, select: { id: true, name: true } }),
      prisma.refund.count({ where: { status: 'failed' } }),
      prisma.outbox.count({ where: { status: 'failed' } }),
      prisma.hospital.count({ where: { status: 'in_review' } }),
      prisma.booking.count({ where: { status: 'pending_payment' } }),
    ]);
    const alerts = [
      ...waiting.map((w) => ({ kind: 'doctor_late', severity: 'high', bookingId: w.id, message: `${w.code}: patient waiting, doctor has not joined` })),
      ...(support ? [{ kind: 'support_waiting', severity: 'medium', message: `${support} chat(s) waiting for a person` }] : []),
      ...reviewFlags.map((h) => ({ kind: 'partner_review', severity: 'medium', hospitalId: h.id, message: `${h.name}: 3+ clinic cancellations in 7 days` })),
      ...(failedRefunds ? [{ kind: 'refund_failed', severity: 'high', message: `${failedRefunds} refund(s) failed at the gateway` }] : []),
      ...(failedOutbox ? [{ kind: 'messages_failed', severity: 'low', message: `${failedOutbox} message(s) could not be delivered` }] : []),
      ...(payFails.length ? [{ kind: 'payment_failures', severity: payFails.length >= 5 ? 'high' : 'medium', count: payFails.length, bookingIds: payFails.map((p) => p.bookingId), message: `${payFails.length} payment failure(s) in the last 24 hours` }] : []),
      ...clinicCancels.map((c) => ({ kind: 'clinic_cancellation', severity: 'medium', bookingId: c.bookingId, hospitalId: c.booking.hospitalId, message: `${c.booking.code}: cancelled by ${c.booking.hospital.name}${c.reason ? ` (${c.reason})` : ''}` })),
    ];
    return { date: istDate(now), counts: Object.fromEntries(byStatus.map((s) => [s.status, s._count._all])), total: byStatus.reduce((s, x) => s + x._count._all, 0), pendingPayment: pendingPay, paymentFailures24h: payFails.length, clinicCancellations24h: clinicCancels.length, lateDoctors: waiting.length, reviewFlags: reviewFlags.length, partnersInReview: inReview, supportWaiting: support, alerts };
  });

  // ---------- Bookings ----------
  app.get('/admin/bookings', { onRequest: anyUh, schema: { tags: ['admin'], querystring: AdminBookingsQuery } }, async (req) => {
    const q = req.query;
    const role = actor(req).role;
    const rows = await prisma.booking.findMany({
      where: bookingWhere(q), include: { ...bookingInclude, customer: { select: { phone: true } }, payments: { orderBy: { createdAt: 'desc' }, take: 1, select: { status: true } } },
      orderBy: [{ startsAt: 'desc' }, { id: 'desc' }], ...cursorArgs(q.cursor, q.limit),
    });
    const p = paginate(rows, q.limit);
    const tests = new Map((await prisma.labTest.findMany({ where: { id: { in: p.items.flatMap((b) => b.labTestIds) } }, select: { id: true, name: true } })).map((t) => [t.id, t.name]));
    return {
      items: p.items.map((b) => ({
        ...bookingDTO(b, { role }),
        paymentStatus: b.payMode === 'at_clinic' ? (b.paidAtClinic ? 'paid_at_clinic' : 'pay_at_clinic') : b.payments[0]?.status ?? (b.totalPaise === 0 ? 'free' : 'none'),
        customerPhone: phoneFor(role, b.customer.phone),
        labTestNames: b.labTestIds.map((i) => tests.get(i)).filter(Boolean),
      })),
      nextCursor: p.nextCursor,
    };
  });
  app.get('/admin/bookings/export.csv', { onRequest: anyUh, schema: { tags: ['admin'], querystring: AdminBookingsQuery.omit({ cursor: true, limit: true }) } }, async (req, reply) => {
    const rows = await prisma.booking.findMany({ where: bookingWhere({ ...req.query, limit: 5000 }), include: { ...bookingInclude, payments: true, refunds: true }, orderBy: { startsAt: 'desc' }, take: 5000 });
    const csv = toCsv(['code', 'type', 'mode', 'status', 'starts_at_ist', 'patient', 'hospital', 'provider', 'pay_mode', 'fee_inr', 'platform_fee_inr', 'total_inr', 'paid_inr', 'refunded_inr', 'created_at'],
      rows.map((b) => [b.code, b.type, b.mode, b.status, `${istDate(b.startsAt)} ${new Date(b.startsAt.getTime() + 330 * 60_000).toISOString().slice(11, 16)}`, b.patient.name, b.hospital.name, b.provider?.name ?? '', b.payMode,
        b.feePaise / 100, b.platformFeePaise / 100, b.totalPaise / 100, b.payments.filter((p) => p.capturedAt).reduce((s, p) => s + p.amountPaise, 0) / 100, b.refunds.reduce((s, r) => s + r.amountPaise, 0) / 100, b.createdAt]));
    return reply.header('content-disposition', `attachment; filename="bookings-${istDate(clock.now())}.csv"`).type('text/csv').send(csv);
  });
  app.get('/admin/bookings/:id', { onRequest: anyUh, schema: { tags: ['admin'], params: IdParam } }, async (req) => {
    const role = actor(req).role;
    const d = await bookingDetail(req.params.id, role);
    const ledger = await prisma.ledgerEntry.findMany({ where: { bookingId: req.params.id }, orderBy: { at: 'asc' } });
    const cust = await prisma.user.findUniqueOrThrow({ where: { id: d.customerId }, select: { id: true, name: true, phone: true, email: true, whatsappConsent: true } });
    const notes = await prisma.notification.findMany({ where: { userId: d.customerId, data: { path: ['bookingId'], equals: d.id } }, orderBy: { createdAt: 'asc' } });
    const out = await prisma.outbox.findMany({ where: { notificationId: { in: notes.map((n) => n.id) } }, select: { notificationId: true, channel: true, status: true, sentAt: true, attempts: true, lastError: true } });
    return {
      ...d,
      customer: { id: cust.id, name: cust.name, phone: phoneFor(role, cust.phone), email: role === 'uh_finance' ? maskTarget(cust.email) || null : cust.email, whatsappConsent: cust.whatsappConsent },
      notifications: notes.map((n) => ({ id: n.id, kind: n.kind, title: n.title, body: n.body, createdAt: n.createdAt.toISOString(), readAt: n.readAt?.toISOString() ?? null,
        deliveries: out.filter((o) => o.notificationId === n.id).map((o) => ({ channel: o.channel, status: o.status, sentAt: o.sentAt?.toISOString() ?? null, attempts: o.attempts, lastError: o.lastError })) })),
      ledger: ledger.map((l) => ({ account: l.account, kind: l.kind, amountPaise: l.amountPaise, memo: l.memo, settlementId: l.settlementId, at: l.at.toISOString() })) };
  });
  /** Force any non-terminal move. Needs a reason; audited. A custom refund amount is subject to the role's refund cap. */
  app.post('/admin/bookings/:id/transition', { onRequest: requireRoles('uh_ops', 'uh_super'), schema: { tags: ['admin'], params: IdParam, body: ForceTransitionBody } }, async (req) => {
    const a = actor(req);
    const b = await prisma.booking.findUnique({ where: { id: req.params.id } });
    if (!b) throw notFound('Booking');
    if (req.body.refundPaise !== undefined) {
      const cap = await refundCapFor(a.role);
      if (cap !== null && req.body.refundPaise > cap) throw forbidden(`Your role can refund at most ${cap} paise`, 'refund_cap_exceeded');
    }
    req.audited = true;
    const u = await withTx((tx, fx) => transition(tx, fx, b.id, req.body.to, a, { reason: req.body.reason, force: true, refundOverridePaise: req.body.refundPaise }));
    // The admin console expects the booking detail; `booking` is kept for older callers.
    return { ...(await bookingDetail(u.id, a.role)), booking: bookingDTO(u, { role: a.role }) };
  });

  // ---------- Partners ----------
  app.get('/admin/partners', { onRequest: anyUh, schema: { tags: ['admin'], querystring: PartnersQuery, response: { 200: PartnerListResponse } } }, async (req) => {
    const q = req.query;
    const rows = await prisma.hospital.findMany({
      where: {
        ...(q.status === 'review' ? { reviewFlag: true } : q.status ? { status: q.status as Exclude<typeof q.status, 'review' | ''> } : {}), ...(q.review ? { reviewFlag: true } : {}),
        ...(q.q ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { city: { contains: q.q, mode: 'insensitive' } }, { area: { contains: q.q, mode: 'insensitive' } }] } : {}),
      },
      include: { _count: { select: { providers: true, labTests: true, documents: true } } }, orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }], ...cursorArgs(q.cursor, q.limit),
    });
    const p = paginate(rows, q.limit);
    const byStatus = await prisma.hospital.groupBy({ by: ['status'], _count: { _all: true } });
    const counts: Record<string, number> = Object.fromEntries(byStatus.map((x) => [x.status, x._count._all]));
    counts.review = await prisma.hospital.count({ where: { reviewFlag: true } });
    return { items: p.items.map((h) => ({ id: h.id, name: h.name, type: h.type, status: h.status, city: h.city, area: h.area, commissionBps: h.commissionBps, reviewFlag: h.reviewFlag, bankLinked: !!h.bankAccountRef, bankName: h.bankName, bankLast4: h.bankLast4, providers: h._count.providers, labTests: h._count.labTests, documents: h._count.documents, updatedAt: h.updatedAt.toISOString() })), counts, nextCursor: p.nextCursor };
  });
  app.get('/admin/partners/:id', { onRequest: anyUh, schema: { tags: ['admin'], params: IdParam } }, async (req) => partnerDetail(req.params.id));
  app.patch('/admin/partners/:id', { onRequest: requireRoles('uh_ops', 'uh_finance', 'uh_super'), schema: { tags: ['admin'], params: IdParam, body: PartnerPatch } }, async (req) => {
    await partnerAction(actor(req), req, req.params.id, req.body);
    return partnerDetail(req.params.id);
  });
  // Per-action paths used by the admin console.
  const ActionBody = z.object({ reason: z.string().max(500).optional() }).nullish();
  for (const [path, action] of [['go-live', 'go_live'], ['pause', 'pause'], ['resume', 'resume'], ['reject', 'reject'], ['clear-review', 'clear_review_flag']] as const) {
    app.post(`/admin/partners/:id/${path}`, { onRequest: ops, schema: { tags: ['admin'], params: IdParam, body: ActionBody } }, async (req) => {
      await partnerAction(actor(req), req, req.params.id, { action, reason: req.body?.reason });
      return partnerDetail(req.params.id);
    });
  }
  app.patch('/admin/partners/:id/commission', { onRequest: finance, schema: { tags: ['admin'], params: IdParam, body: z.object({ commissionBps: z.number().int().min(0).max(5000), reason: z.string().max(500).optional() }) } }, async (req) => {
    await partnerAction(actor(req), req, req.params.id, { commissionBps: req.body.commissionBps, reason: req.body.reason });
    return partnerDetail(req.params.id);
  });
  for (const verdict of ['verify', 'reject'] as const) {
    app.post(`/admin/partners/:id/documents/:docId/${verdict}`, { onRequest: ops, schema: { tags: ['admin'], params: IdParam.extend({ docId: z.string() }), body: z.object({ note: z.string().max(300).optional() }).nullish() } }, async (req) => {
      await reviewDocument(actor(req), req, req.params.id, req.params.docId, verdict === 'verify' ? 'verified' : 'rejected', req.body?.note);
      return partnerDetail(req.params.id);
    });
  }
  app.post('/admin/partners/:id/documents/:docId', { onRequest: ops, schema: { tags: ['admin'], params: IdParam.extend({ docId: z.string() }), body: DocumentReviewBody } }, async (req) => {
    const u = await reviewDocument(actor(req), req, req.params.id, req.params.docId, req.body.status, req.body.note);
    return { id: u.id, status: u.status, note: u.note };
  });

  /** Invite a partner: draft hospital + hospital_admin login, invitation by email and WhatsApp. */
  app.post('/admin/partners/invite', { onRequest: ops, schema: { tags: ['admin'], body: z.object({
    name: z.string().min(2).max(120).describe('Hospital, clinic or lab name'), contactName: z.string().min(1).max(100).optional(),
    email: z.string().email().max(200).transform((s) => s.toLowerCase()), phone: z.string().regex(/^\+?[1-9]\d{9,14}$/),
    city: z.string().min(2).max(80), area: z.string().min(2).max(100).optional(), type: z.enum(['hospital', 'clinic', 'lab', 'diet_center']),
  }) } }, async (req, reply) => {
    const a = actor(req);
    const b = req.body;
    const phone = `+${b.phone.replace(/[^\d]/g, '')}`;
    const byPhone = await prisma.user.findUnique({ where: { phone } });
    const byEmail = await prisma.user.findUnique({ where: { email: b.email } });
    if ((byPhone && (byPhone.role !== 'customer' || byPhone.hospitalId)) || (byEmail && (byEmail.role !== 'customer' || byEmail.hospitalId))) throw conflict('user_exists', 'That phone or email already belongs to a partner or staff account');
    if (byPhone && byEmail && byPhone.id !== byEmail.id) throw conflict('user_exists', 'That phone and email belong to different accounts');
    const slugBase = b.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'partner';
    let slug = slugBase;
    for (let i = 2; await prisma.hospital.findUnique({ where: { slug } }); i++) slug = `${slugBase}-${i}`;
    const out = await prisma.$transaction(async (tx) => {
      const h = await tx.hospital.create({ data: { name: b.name, slug, type: b.type, city: b.city, area: b.area ?? b.city, status: 'draft', email: b.email, phone } });
      const existing = byPhone ?? byEmail;
      const u = existing
        ? await tx.user.update({ where: { id: existing.id }, data: { role: 'hospital_admin', hospitalId: h.id, phone, email: b.email, name: existing.name ?? b.contactName ?? b.name } })
        : await tx.user.create({ data: { role: 'hospital_admin', hospitalId: h.id, phone, email: b.email, name: b.contactName ?? b.name, profileComplete: true } });
      await notify(tx, u.id, 'partner_invited', { name: u.name, hospitalName: h.name, url: `${deps().config.PUBLIC_BASE_URL.replace(/:\d+$/, '')}/partners`, channel: 'phone number or email', hospitalId: h.id });
      await audit(tx, a, req, 'partner.invite', 'Hospital', h.id, undefined, { name: h.name, type: h.type, city: h.city, adminUserId: u.id });
      return { h, u };
    });
    await refreshHospitalSearch(out.h.id);
    return reply.code(201).send({ hospitalId: out.h.id, userId: out.u.id, status: out.h.status, invited: { email: b.email, phone } });
  });

  // ---------- Support ----------
  app.get('/admin/support/threads', { onRequest: supportRole, schema: { tags: ['admin'], querystring: SupportThreadsQuery.extend({ status: z.enum(['bot', 'waiting_human', 'with_human', 'resolved', 'mine', '']).optional(), q: z.string().max(80).optional() }) } }, async (req) => {
    const q = req.query;
    const me = actor(req).userId!;
    const where: Prisma.SupportThreadWhereInput = {
      ...(q.status === 'mine' ? { assignedTo: me, status: { not: 'resolved' } } : q.status ? { status: q.status } : {}),
      ...(q.q ? { OR: [{ subject: { contains: q.q, mode: 'insensitive' } }, { user: { name: { contains: q.q, mode: 'insensitive' } } }, { booking: { code: { contains: q.q, mode: 'insensitive' } } }] } : {}),
    };
    const byStatus = await prisma.supportThread.groupBy({ by: ['status'], _count: { _all: true } });
    const counts: Record<string, number> = { bot: 0, waiting_human: 0, with_human: 0, resolved: 0, ...Object.fromEntries(byStatus.map((x) => [x.status, x._count._all])) };
    counts.mine = await prisma.supportThread.count({ where: { assignedTo: me, status: { not: 'resolved' } } });
    const rows = await prisma.supportThread.findMany({ where, include: { user: { select: { name: true, phone: true } }, booking: { select: { code: true } } }, orderBy: [{ priority: 'asc' }, { updatedAt: 'desc' }, { id: 'desc' }], ...cursorArgs(q.cursor, q.limit) });
    const p = paginate(rows, q.limit);
    return { items: p.items.map((t) => ({ ...threadDTO(t, { staff: true }), user: t.user, bookingCode: t.booking?.code ?? null })), counts, nextCursor: p.nextCursor };
  });
  const thread = async (id: string) => {
    const t = await prisma.supportThread.findUnique({ where: { id } });
    if (!t) throw notFound('Thread');
    return t;
  };
  app.get('/admin/support/threads/:id', { onRequest: supportRole, schema: { tags: ['admin'], params: IdParam } }, async (req) => {
    const t = await prisma.supportThread.findUnique({ where: { id: req.params.id }, include: { messages: { orderBy: { at: 'asc' } }, user: { select: { id: true, name: true, phone: true } }, booking: { include: bookingInclude } } });
    if (!t) throw notFound('Thread');
    return { ...threadDTO(t, { staff: true }), user: t.user, booking: t.booking ? bookingDTO(t.booking) : null, messages: t.messages.map((m) => ({ id: m.id, from: m.from, body: m.body, meta: m.meta, at: m.at.toISOString() })) };
  });
  app.post('/admin/support/threads/:id/assign', { onRequest: supportRole, schema: { tags: ['admin'], params: IdParam, body: AssignThreadBody } }, async (req) => {
    const a = actor(req);
    const t = await thread(req.params.id);
    const to = req.body.userId ?? a.userId!;
    const agent = await prisma.user.findUnique({ where: { id: to } });
    if (!agent || !UH_ROLES.includes(agent.role as Role)) throw badRequest('not_an_agent', 'Assign to an Urban Health user', 'userId');
    const u = await prisma.supportThread.update({ where: { id: t.id }, data: { assignedTo: to, status: 'with_human' } });
    await audit(prisma, a, req, 'support.assign', 'SupportThread', t.id, { status: t.status, assignedTo: t.assignedTo }, { status: u.status, assignedTo: to });
    return threadDTO(u, { staff: true });
  });
  for (const path of ['reply', 'messages'] as const) app.post(`/admin/support/threads/:id/${path}`, { onRequest: supportRole, schema: { tags: ['admin'], params: IdParam, body: SupportMessageBody } }, async (req, reply) => {
    const a = actor(req);
    const t = await thread(req.params.id);
    const m = await prisma.$transaction(async (tx) => {
      const m = await tx.supportMessage.create({ data: { threadId: t.id, from: 'agent', body: req.body.body, meta: { agentId: a.userId } } });
      await tx.supportThread.update({ where: { id: t.id }, data: { status: 'with_human', assignedTo: t.assignedTo ?? a.userId } });
      await notify(tx, t.userId, 'support_reply', { threadId: t.id, preview: req.body.body.slice(0, 120) });
      await audit(tx, a, req, 'support.reply', 'SupportThread', t.id, { status: t.status }, { status: 'with_human', messageId: m.id });
      return m;
    });
    return reply.code(201).send({ id: m.id, from: m.from, body: m.body, at: m.at.toISOString() });
  });
  app.post('/admin/support/threads/:id/resolve', { onRequest: supportRole, schema: { tags: ['admin'], params: IdParam, body: z.object({ note: z.string().max(1000).optional() }).nullish() } }, async (req) => {
    const t = await thread(req.params.id);
    const u = await prisma.supportThread.update({ where: { id: t.id }, data: { status: 'resolved' } });
    await audit(prisma, actor(req), req, 'support.resolve', 'SupportThread', t.id, { status: t.status }, { status: 'resolved', ...(req.body?.note ? { reason: req.body.note } : {}) });
    await prisma.supportMessage.create({ data: { threadId: t.id, from: 'system', body: req.body?.note ? `Marked resolved: ${req.body.note}` : 'Marked resolved' } });
    return threadDTO(u, { staff: true });
  });

  // ---------- Refunds ----------
  app.get('/admin/refunds', { onRequest: requireRoles('uh_support', 'uh_finance', 'uh_super', 'uh_ops'), schema: { tags: ['admin'], querystring: PageQuery.extend({ status: z.enum(['pending', 'processed', 'failed']).optional() }) } }, async (req) => {
    const rows = await prisma.refund.findMany({ where: req.query.status ? { status: req.query.status } : {}, include: { booking: { select: { code: true } } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], ...cursorArgs(req.query.cursor, req.query.limit) });
    const p = paginate(rows, req.query.limit);
    return { items: p.items.map((r) => ({ id: r.id, bookingId: r.bookingId, bookingCode: r.booking.code, amountPaise: r.amountPaise, reason: r.reason, rule: r.rule, status: r.status, utr: r.utr, initiatedRole: r.initiatedRole, attempts: r.attempts, lastError: r.lastError, createdAt: r.createdAt.toISOString() })), nextCursor: p.nextCursor };
  });
  /** Goodwill or correction refund. uh_support up to ₹2,000; finance and super no cap; ops none. */
  app.post('/admin/refunds', { onRequest: requireRoles('uh_support', 'uh_finance', 'uh_super', 'uh_ops'), schema: { tags: ['admin'], body: AdminRefundBody.extend({ threadId: z.string().optional() }) } }, async (req, reply) => {
    const a = actor(req);
    const cap = await refundCapFor(a.role);
    if (cap !== null && req.body.amountPaise > cap) throw forbidden(cap === 0 ? 'Your role cannot issue refunds' : `Your role can refund at most ₹${cap / 100}`, 'refund_cap_exceeded');
    const b = await prisma.booking.findUnique({ where: { id: req.body.bookingId } });
    if (!b) throw notFound('Booking');
    const r = await withTx(async (tx, fx) => {
      const r = await createRefund(tx, fx, b, { amountPaise: req.body.amountPaise, reason: req.body.reason, rule: 'manual', actor: a });
      await audit(tx, a, req, 'refund.create', 'Refund', r!.id, undefined, { bookingId: b.id, amountPaise: req.body.amountPaise, reason: req.body.reason, threadId: req.body.threadId });
      if (req.body.threadId) {
        const t = await tx.supportThread.findUnique({ where: { id: req.body.threadId } });
        if (t && t.userId === b.customerId) await tx.supportMessage.create({ data: { threadId: t.id, from: 'system', body: `Refund of ₹${(req.body.amountPaise / 100).toFixed(2)} issued for ${b.code}`, meta: { refundId: r!.id } } });
      }
      return r!;
    });
    const fresh = await prisma.refund.findUniqueOrThrow({ where: { id: r.id } });
    return reply.code(201).send({ id: fresh.id, amountPaise: fresh.amountPaise, status: fresh.status, utr: fresh.utr });
  });
  app.post('/admin/refunds/:id/retry', { onRequest: finance, schema: { tags: ['admin'], params: IdParam } }, async (req) => {
    const r = await prisma.refund.findUnique({ where: { id: req.params.id } });
    if (!r) throw notFound('Refund');
    if (r.status !== 'failed') throw unprocessable('not_failed', 'Only failed refunds can be retried');
    await prisma.refund.update({ where: { id: r.id }, data: { status: 'pending', attempts: 0 } });
    const { processRefund } = await import('../services/refunds.js');
    const u = await processRefund(r.id);
    return { id: r.id, status: u?.status };
  });

  // ---------- Settlements ----------
  app.get('/admin/settlements', { onRequest: requireRoles('uh_finance', 'uh_super', 'uh_ops'), schema: { tags: ['admin'], querystring: SettlementsQuery } }, async (req) => {
    const q = req.query;
    const periodFrom = q.period ? istToUtc(q.period) : (await prisma.settlement.findFirst({ orderBy: { periodFrom: 'desc' } }))?.periodFrom ?? null;
    return settlementPeriod(periodFrom, q);
  });
  app.post('/admin/settlements/run', { onRequest: finance, schema: { tags: ['admin'], body: SettlementRunBody } }, async (req) => {
    const a = actor(req);
    const period = req.body.periodFrom ? { from: istToUtc(req.body.periodFrom), to: req.body.periodTo ? istToUtc(req.body.periodTo) : new Date(istToUtc(req.body.periodFrom).getTime() + 7 * 86_400_000) } : previousWeek();
    if (period.to <= period.from) throw badRequest('invalid_period', 'periodTo must be after periodFrom', 'periodTo');
    const created = await runSettlements(period, { hospitalId: req.body.hospitalId });
    await audit(prisma, a, req, 'settlement.run', 'Settlement', null, undefined, { periodFrom: period.from, periodTo: period.to, created: created.length });
    const createdFull = await prisma.settlement.findMany({ where: { id: { in: created.map((c) => c.id) } }, include: { hospital: { select: { id: true, name: true } } } });
    return { ...(await settlementPeriod(period.from, { limit: 100 })), periodTo: period.to.toISOString(), created: createdFull.map(settlementDTO) };
  });
  app.get('/admin/settlements/:id', { onRequest: requireRoles('uh_finance', 'uh_super', 'uh_ops'), schema: { tags: ['admin'], params: IdParam } }, async (req) => {
    const s = await prisma.settlement.findUnique({ where: { id: req.params.id }, include: { hospital: { select: { id: true, name: true } } } });
    if (!s) throw notFound('Settlement');
    const entries = await prisma.ledgerEntry.findMany({ where: { settlementId: s.id }, include: { booking: { select: { code: true } } }, orderBy: { at: 'asc' } });
    return { ...settlementDTO(s), entries: entries.map((e) => ({ id: e.id, bookingCode: e.booking?.code ?? null, kind: e.kind, amountPaise: e.amountPaise, memo: e.memo, at: e.at.toISOString() })) };
  });
  app.get('/admin/settlements/:id/statement.csv', { onRequest: requireRoles('uh_finance', 'uh_super'), schema: { tags: ['admin'], params: IdParam } }, async (req, reply) => {
    return reply.type('text/csv').header('content-disposition', `attachment; filename="settlement-${req.params.id}.csv"`).send(await statementCsv(req.params.id));
  });
  const settle = (fn: (id: string, a: any, body: any) => Promise<any>, action: string) => async (req: any) => {
    const a = actor(req);
    const before = await prisma.settlement.findUnique({ where: { id: req.params.id } });
    const s = await fn(req.params.id, a, req.body);
    await audit(prisma, a, req, `settlement.${action}`, 'Settlement', s.id, { status: before?.status }, { status: s.status, reason: req.body?.reason, utr: s.utr });
    return settlementDTO(s);
  };
  app.post('/admin/settlements/:id/approve', { onRequest: finance, schema: { tags: ['admin'], params: IdParam } }, settle((id, a) => approveSettlement(id, a), 'approve'));
  app.post('/admin/settlements/:id/hold', { onRequest: finance, schema: { tags: ['admin'], params: IdParam, body: ReasonBody } }, settle((id, _a, b) => holdSettlement(id, b?.reason ?? 'on hold'), 'hold'));
  app.post('/admin/settlements/:id/pay', { onRequest: finance, schema: { tags: ['admin'], params: IdParam, description: 'Pays through the gateway, or records an external bank transfer when `utr` is given.', body: z.object({ utr: z.string().min(6).max(40).optional() }).nullish() } }, settle((id, _a, b) => paySettlement(id, b?.utr), 'pay'));
  const periodOf = async (period?: string) => {
    const from = period ? istToUtc(period) : (await prisma.settlement.findFirst({ orderBy: { periodFrom: 'desc' } }))?.periodFrom;
    if (!from) throw notFound('Settlement period');
    return from;
  };
  app.get('/admin/settlements/gstr8.csv', { onRequest: finance, schema: { tags: ['admin'], description: 'GSTR-8 (TCS, s.52) lines for a settlement period.', querystring: z.object({ period: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }) } }, async (req, reply) => {
    const from = await periodOf(req.query.period);
    return reply.type('text/csv').header('content-disposition', `attachment; filename="gstr8-${istDate(from)}.csv"`).send(await gstr8Csv(from));
  });
  app.get('/admin/settlements/tds.csv', { onRequest: finance, schema: { tags: ['admin'], description: 'TDS under s.194-O for a settlement period.', querystring: z.object({ period: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }) } }, async (req, reply) => {
    const from = await periodOf(req.query.period);
    return reply.type('text/csv').header('content-disposition', `attachment; filename="tds-194o-${istDate(from)}.csv"`).send(await tdsCsv(from));
  });
  app.get('/admin/settlements/:id/invoice.html', { onRequest: finance, schema: { tags: ['admin'], description: 'Printable commission tax invoice (UH/CI/<FY>/<seq>).', params: IdParam } }, async (req, reply) => {
    return reply.type('text/html; charset=utf-8').send(await invoiceHtml(req.params.id));
  });

  // ---------- Diet videos CMS ----------
  app.get('/admin/diet/videos', { onRequest: anyUh, schema: { tags: ['admin'], querystring: PageQuery.extend({ q: z.string().optional(), published: z.enum(['true', 'false', '']).optional() }) } }, async (req) => {
    const rows = await prisma.dietVideo.findMany({ where: { ...(req.query.q ? { title: { contains: req.query.q, mode: 'insensitive' } } : {}), ...(req.query.published ? { published: req.query.published === 'true' } : {}) }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], ...cursorArgs(req.query.cursor, req.query.limit) });
    const p = paginate(rows, req.query.limit);
    return { items: p.items.map(videoDTO), nextCursor: p.nextCursor };
  });
  app.post('/admin/diet/videos', { onRequest: ops, schema: { tags: ['admin'], body: DietVideoBody } }, async (req, reply) => {
    const v = await prisma.dietVideo.create({ data: req.body });
    await audit(prisma, actor(req), req, 'diet_video.create', 'DietVideo', v.id, undefined, req.body);
    return reply.code(201).send(videoDTO(v));
  });
  app.patch('/admin/diet/videos/:id', { onRequest: ops, schema: { tags: ['admin'], params: IdParam, body: DietVideoBody.partial() } }, async (req) => {
    const before = await prisma.dietVideo.findUnique({ where: { id: req.params.id } });
    if (!before) throw notFound('Video');
    const v = await prisma.dietVideo.update({ where: { id: req.params.id }, data: req.body });
    await audit(prisma, actor(req), req, req.body.published !== undefined && req.body.published !== before.published ? (req.body.published ? 'diet_video.publish' : 'diet_video.unpublish') : 'diet_video.update', 'DietVideo', v.id, videoDTO(before), req.body);
    return videoDTO(v);
  });
  app.delete('/admin/diet/videos/:id', { onRequest: ops, schema: { tags: ['admin'], params: IdParam } }, async (req) => {
    const before = await prisma.dietVideo.findUnique({ where: { id: req.params.id } });
    if (!before) throw notFound('Video');
    await prisma.dietVideo.delete({ where: { id: req.params.id } });
    await audit(prisma, actor(req), req, 'diet_video.delete', 'DietVideo', before.id, videoDTO(before), undefined);
    return { ok: true };
  });

  // ---------- Users (uh_super) ----------
  const userRow = (u: any) => ({ id: u.id, name: u.name, phone: u.phone, email: u.email, role: u.role, status: u.status, hospitalId: u.hospitalId, createdAt: u.createdAt.toISOString() });
  app.get('/admin/users', { onRequest: superOnly, schema: { tags: ['admin'], querystring: UsersQuery } }, async (req) => {
    const q = req.query;
    const rows = await prisma.user.findMany({
      where: { ...(q.role ? { role: q.role } : {}), ...(q.q ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { phone: { contains: q.q } }, { email: { contains: q.q, mode: 'insensitive' } }] } : {}) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], ...cursorArgs(q.cursor, q.limit),
    });
    const p = paginate(rows, q.limit);
    return { items: p.items.map(userRow), nextCursor: p.nextCursor };
  });
  app.post('/admin/users', { onRequest: superOnly, schema: { tags: ['admin'], body: AdminUserBody } }, async (req, reply) => {
    const a = actor(req);
    const phone = req.body.phone ? `+${req.body.phone.replace(/[^\d]/g, '')}` : undefined;
    if (await prisma.user.findFirst({ where: { OR: [...(phone ? [{ phone }] : []), ...(req.body.email ? [{ email: req.body.email }] : [])] } })) throw conflict('user_exists', 'That phone or email already has an account');
    const u = await prisma.user.create({ data: { name: req.body.name, phone, email: req.body.email, role: req.body.role, profileComplete: true } });
    await audit(prisma, a, req, 'admin_user.create', 'User', u.id, undefined, { role: u.role });
    return reply.code(201).send(userRow(u));
  });
  app.patch('/admin/users/:id', { onRequest: superOnly, schema: { tags: ['admin'], params: IdParam, body: AdminUserPatch.extend({ reason: z.string().max(500).optional() }) } }, async (req) => {
    const a = actor(req);
    const u = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!u) throw notFound('User');
    if (u.id === a.userId) throw unprocessable('self', 'You cannot change your own access');
    if (req.body.role && !UH_ROLES.includes(u.role as Role)) throw unprocessable('not_admin_user', 'Only Urban Health users can be given admin roles');
    if ((req.body.role || req.body.status) && !req.body.reason?.trim()) throw badRequest('reason_required', 'A reason is required for role or access changes', 'reason');
    const { reason: _reason, ...patch } = req.body;
    const updated = await prisma.user.update({ where: { id: u.id }, data: patch });
    if (req.body.status === 'disabled') await revokeAllSessions(u.id);
    await audit(prisma, a, req, 'admin_user.update', 'User', u.id, { role: u.role, status: u.status }, req.body);
    return userRow(updated);
  });

  // ---------- Settings ----------
  app.get('/admin/settings', { onRequest: superOnly, schema: { tags: ['admin'], description: 'uh_super only. Flat map of every setting (defaults filled in).' } }, async () => allSettings());
  app.put('/admin/settings', { onRequest: superOnly, schema: { tags: ['admin'], description: 'Body: { values: {key: number}, reason } (a flat map is also accepted).', body: z.union([z.object({ values: SettingsBody, reason: z.string().max(500).optional() }), SettingsBody]) } }, async (req) => {
    const a = actor(req);
    const body = req.body as Record<string, unknown>;
    const values = (body.values && typeof body.values === 'object' ? body.values : body) as Record<string, unknown>;
    const reason = typeof body.reason === 'string' ? body.reason : undefined;
    const known = Object.keys(SETTING_DEFAULTS);
    for (const [k, v] of Object.entries(values)) {
      if (!known.includes(k)) throw badRequest('unknown_setting', `Unknown setting ${k}`, k);
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) throw badRequest('invalid_setting', `${k} must be a whole number ≥ 0`, k);
    }
    const before = await allSettings();
    await prisma.$transaction(Object.entries(values).map(([key, value]) => prisma.setting.upsert({ where: { key }, create: { key, value: value as number }, update: { value: value as number } })));
    invalidateSettings();
    await audit(prisma, a, req, 'settings.update', 'Setting', null, Object.fromEntries(Object.keys(values).map((k) => [k, before[k]])), { ...values, ...(reason ? { reason } : {}) });
    return allSettings();
  });

  // ---------- Audit ----------
  app.get('/admin/audit', { onRequest: requireRoles('uh_super', 'uh_ops'), schema: { tags: ['admin'], querystring: AuditQuery } }, async (req) => {
    const q = req.query;
    const rows = await prisma.auditLog.findMany({
      where: { ...(q.entity ? { entity: q.entity } : {}), ...(q.actor ? { actorUserId: q.actor } : {}), ...(q.entityId ? { entityId: q.entityId } : {}) },
      orderBy: [{ at: 'desc' }, { id: 'desc' }], ...cursorArgs(q.cursor, q.limit),
    });
    const p = paginate(rows, q.limit);
    const names = new Map((await prisma.user.findMany({ where: { id: { in: p.items.map((l) => l.actorUserId).filter(Boolean) as string[] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
    return { items: p.items.map((l) => ({ id: l.id, actorUserId: l.actorUserId, actorName: (l.actorUserId && names.get(l.actorUserId)) || l.actorRole, actorRole: l.actorRole, action: l.action, entity: l.entity, entityId: l.entityId, before: l.before, after: l.after, reason: ((l.after as any)?.reason as string | undefined) ?? null, ip: l.ip, at: l.at.toISOString() })), nextCursor: p.nextCursor };
  });

  void AppError;
};

async function partnerDetail(id: string) {
  const h = await prisma.hospital.findUnique({ where: { id }, include: { documents: true, branches: true, providers: true, users: { select: { id: true, name: true, role: true, status: true, phone: true, email: true } } } });
  if (!h) throw notFound('Partner');
  const since = new Date(clock.now().getTime() - 7 * 86_400_000);
  const clinicCancels = await prisma.bookingEvent.count({ where: { to: 'cancelled_by_clinic', at: { gte: since }, booking: { hospitalId: h.id } } });
  const docs = await Promise.all(h.documents.map(async (d) => ({ id: d.id, kind: d.kind, fileName: d.fileName, status: d.status, note: d.note, expiresAt: d.expiresAt?.toISOString() ?? null, url: await deps().storage.signedGetUrl(d.fileKey) })));
  return {
    id: h.id, name: h.name, slug: h.slug, type: h.type, status: h.status, gstin: h.gstin, pan: h.pan, bankLinked: !!h.bankAccountRef, bankName: h.bankName, bankLast4: h.bankLast4, bankLinkedAt: h.bankLinkedAt?.toISOString() ?? null, commissionBps: h.commissionBps, city: h.city, area: h.area,
    about: h.about, reviewFlag: h.reviewFlag, clinicCancels7d: clinicCancels, agreementAcceptedAt: h.agreementAcceptedAt?.toISOString() ?? null, rejectReason: h.rejectReason, onboarding: h.onboarding,
    documents: docs, branches: h.branches, providers: h.providers.map((p) => ({ id: p.id, name: p.name, kind: p.kind, status: p.status, registrationNo: p.registrationNo })), users: h.users,
  };
}

async function reviewDocument(a: ReturnType<typeof actor>, req: any, hospitalId: string, docId: string, status: 'verified' | 'rejected', note?: string) {
  const d = await prisma.partnerDocument.findUnique({ where: { id: docId } });
  if (!d || d.hospitalId !== hospitalId) throw notFound('Document');
  const u = await prisma.partnerDocument.update({ where: { id: d.id }, data: { status, note } });
  await audit(prisma, a, req, `document.${status}`, 'PartnerDocument', d.id, { status: d.status }, { status: u.status, note: u.note });
  return u;
}

async function partnerAction(a: ReturnType<typeof actor>, req: any, id: string, body: { action?: 'go_live' | 'pause' | 'reject' | 'resume' | 'clear_review_flag'; commissionBps?: number; reason?: string }) {
  const h = await prisma.hospital.findUnique({ where: { id }, include: { documents: true } });
  if (!h) throw notFound('Partner');
  const data: Prisma.HospitalUpdateInput = {};
  if ((act0(body) === 'go_live' || act0(body) === 'pause' || body.commissionBps !== undefined) && !body.reason?.trim()) throw badRequest('reason_required', 'A reason is required', 'reason');
  if (body.commissionBps !== undefined) {
    if (a.role === 'uh_ops') throw forbidden('Only finance can change commission');
    data.commissionBps = body.commissionBps;
  }
  const act = body.action;
  if (act && a.role === 'uh_finance') throw forbidden('Finance can only change commission');
  if (act === 'go_live') {
    if (!['in_review', 'paused'].includes(h.status)) throw unprocessable('invalid_partner_state', `Cannot go live from ${h.status}`);
    const licence = h.documents.some((d) => (d.kind === 'clinical_establishment' || d.kind === 'lab_accreditation') && d.status === 'verified');
    if (!licence) throw unprocessable('documents_unverified', 'Verify the clinical establishment or lab accreditation first');
    if (!h.agreementAcceptedAt) throw unprocessable('agreement_missing', 'The partner has not accepted the agreement');
    data.status = 'live';
    data.rejectReason = null;
  } else if (act === 'pause') {
    if (h.status !== 'live') throw unprocessable('invalid_partner_state', 'Only live partners can be paused');
    data.status = 'paused';
  } else if (act === 'resume') {
    if (h.status !== 'paused') throw unprocessable('invalid_partner_state', 'Only paused partners can resume');
    data.status = 'live';
  } else if (act === 'reject') {
    if (!body.reason) throw badRequest('reason_required', 'Give the partner a reason', 'reason');
    if (!['in_review', 'draft'].includes(h.status)) throw unprocessable('invalid_partner_state', `Cannot reject from ${h.status}`);
    data.status = 'rejected';
    data.rejectReason = body.reason;
  } else if (act === 'clear_review_flag') data.reviewFlag = false;
  const u = await prisma.$transaction(async (tx) => {
    const u = await tx.hospital.update({ where: { id: h.id }, data });
    if (act === 'go_live' && h.status === 'in_review') await notifyHospitalRoles(tx, h.id, ['hospital_admin'], 'partner_approved', { hospitalName: h.name });
    if (act === 'reject') await notifyHospitalRoles(tx, h.id, ['hospital_admin'], 'partner_rejected', { hospitalName: h.name, reason: body.reason });
    await audit(tx, a, req, `partner.${act ?? 'update'}`, 'Hospital', h.id, { status: h.status, commissionBps: h.commissionBps }, { status: u.status, commissionBps: u.commissionBps, reason: body.reason });
    return u;
  });
  await refreshHospitalSearch(h.id);
  return u;
}

/** One settlement period as the admin console shows it: lines, totals and the list of known periods. */
async function settlementPeriod(periodFrom: Date | null, q: { status?: string; hospitalId?: string; cursor?: string; limit: number }) {
  const periods = await prisma.settlement.groupBy({ by: ['periodFrom', 'periodTo'], orderBy: { periodFrom: 'desc' }, take: 52 });
  if (!periodFrom) return { periodFrom: null, periodTo: null, items: [], totals: emptyTotals(), periods: periods.map(pdto), nextCursor: null };
  const rows = await prisma.settlement.findMany({
    where: { periodFrom, ...(q.status ? { status: q.status as any } : {}), ...(q.hospitalId ? { hospitalId: q.hospitalId } : {}) },
    include: { hospital: { select: { id: true, name: true } } }, orderBy: [{ hospital: { name: 'asc' } }, { id: 'asc' }], ...cursorArgs(q.cursor, q.limit),
  });
  const p = paginate(rows, q.limit);
  const all = await prisma.settlement.findMany({ where: { periodFrom } });
  const sum = (k: 'grossPaise' | 'commissionPaise' | 'gstPaise' | 'tcsPaise' | 'tdsPaise' | 'refundsPaise' | 'netPaise' | 'bookingCount') => all.reduce((t, s) => t + s[k], 0);
  const totals = { bookings: sum('bookingCount'), grossPaise: sum('grossPaise'), commissionPaise: sum('commissionPaise'), gstPaise: sum('gstPaise'), tcsPaise: sum('tcsPaise'), tdsPaise: sum('tdsPaise'), refundsPaise: sum('refundsPaise'), netPaise: sum('netPaise') };
  return { periodFrom: periodFrom.toISOString(), periodTo: (all[0]?.periodTo ?? new Date(periodFrom.getTime() + 7 * 86_400_000)).toISOString(), items: p.items.map(settlementDTO), totals, periods: periods.map(pdto), nextCursor: p.nextCursor };
}
const emptyTotals = () => ({ bookings: 0, grossPaise: 0, commissionPaise: 0, gstPaise: 0, tcsPaise: 0, tdsPaise: 0, refundsPaise: 0, netPaise: 0 });
const pdto = (x: { periodFrom: Date; periodTo: Date }) => ({ periodFrom: x.periodFrom.toISOString(), periodTo: x.periodTo.toISOString() });

const act0 = (b: { action?: string }) => b.action;

/** Customer phone for admin views: full for ops, support and super; masked for finance. */
function phoneFor(role: Role, phone: string | null) {
  if (!phone) return null;
  return role === 'uh_ops' || role === 'uh_support' || role === 'uh_super' ? phone : maskTarget(phone);
}

const PartnerRow = z.object({
  id: z.string(), name: z.string(), type: z.string(), status: z.string(), city: z.string(), area: z.string(), commissionBps: z.number(), reviewFlag: z.boolean(),
  bankLinked: z.boolean().describe('A Razorpay Route linked account is set'), bankName: z.string().nullable(), bankLast4: z.string().nullable().describe('Last 4 digits of the payout account'),
  providers: z.number(), labTests: z.number(), documents: z.number(), updatedAt: z.string(),
});
const PartnerListResponse = z.object({ items: z.array(PartnerRow), counts: z.record(z.string(), z.number()), nextCursor: z.string().nullable() });
