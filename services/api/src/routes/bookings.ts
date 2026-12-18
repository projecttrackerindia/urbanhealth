import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { BookingBody, QuoteDTO, BookingCreateResponse, BookingDTO, BookingListQuery, CancelBody, CancelQuery, RefundPreview, RescheduleBody, ReviewBody, STATUS_LABEL, type BookingStatus } from '@uh/shared';
import { prisma } from '../db.js';
import { deps } from '../deps.js';
import { authenticate, actor, requireRoles, isUh } from '../lib/auth.js';
import { AppError, notFound, conflict, unprocessable, forbidden } from '../lib/errors.js';
import { IdParam, paginate, cursorArgs } from '../lib/http.js';
import { bookingDTO, bookingInclude } from '../lib/dto.js';
import { withTx } from '../lib/effects.js';
import { ACTIVE, UNDER_WAY } from '../lib/statuses.js';
import { clock } from '../lib/clock.js';
import { quoteBooking, createBooking, cancelPreview, reschedule, assertCustomerOwns } from '../services/bookings.js';
import { transition } from '../services/transition.js';

const customer = requireRoles('customer');
const UPCOMING: BookingStatus[] = ACTIVE;

export async function bookingDetail(id: string, role: import('@uh/shared').Role) {
  const b = await prisma.booking.findUnique({
    where: { id },
    include: {
      ...bookingInclude,
      events: { orderBy: { at: 'asc' } },
      payments: { orderBy: { createdAt: 'asc' } },
      refunds: { orderBy: { createdAt: 'asc' } },
      prescription: { select: { id: true } },
      dietPlan: { select: { id: true } },
      labReport: { select: { id: true, status: true, summary: true } },
      review: true,
      address: true,
      branch: true,
    },
  });
  if (!b) throw notFound('Booking');
  const labTests = b.labTestIds.length ? await prisma.labTest.findMany({ where: { id: { in: b.labTestIds } }, select: { id: true, name: true, priceP: true } }) : undefined;
  return {
    ...bookingDTO(b, { role, labTests }),
    timeline: b.events.map((e) => ({ from: e.from, to: e.to, label: STATUS_LABEL[e.to as BookingStatus], actorRole: e.actorRole, reason: e.reason, at: e.at.toISOString() })),
    payments: b.payments.map((p) => ({ id: p.id, status: p.status, amountPaise: p.amountPaise, refundedPaise: p.refundedPaise, method: p.method, orderId: p.orderId, capturedAt: p.capturedAt?.toISOString() ?? null })),
    refunds: b.refunds.map((r) => ({ id: r.id, amountPaise: r.amountPaise, status: r.status, reason: r.reason, rule: r.rule, utr: r.utr, createdAt: r.createdAt.toISOString(), processedAt: r.processedAt?.toISOString() ?? null })),
    prescriptionId: b.prescription?.id ?? null,
    dietPlanId: b.dietPlan?.id ?? null,
    labReport: b.labReport ? { id: b.labReport.id, status: b.labReport.status, summary: b.labReport.summary } : null,
    review: b.review ? { rating: b.review.rating, text: b.review.text } : null,
    address: b.address ? { id: b.address.id, label: b.address.label, line1: b.address.line1, area: b.address.area, city: b.address.city, pincode: b.address.pincode } : null,
    branch: b.branch ? { id: b.branch.id, name: b.branch.name, line1: b.branch.line1, area: b.branch.area, city: b.branch.city, lat: b.branch.lat, lng: b.branch.lng, phone: b.branch.phone } : null,
  };
}

export const bookingRoutes: FastifyPluginAsyncZod = async (app) => {
  app.post('/bookings/quote', { onRequest: customer, schema: { tags: ['bookings'], body: BookingBody, response: { 200: QuoteDTO } } }, async (req) => {
    return quoteBooking(actor(req).userId!, req.body);
  });

  app.post('/bookings', { onRequest: customer, schema: { tags: ['bookings'], body: BookingBody, response: { 201: BookingCreateResponse } } }, async (req, reply) => {
    const a = actor(req);
    const { booking, payment } = await createBooking(a, a.userId!, req.body);
    const full = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id }, include: bookingInclude });
    return reply.code(201).send({ booking: bookingDTO(full, { role: 'customer' }), payment });
  });

  app.get('/bookings', { onRequest: customer, schema: { tags: ['bookings'], querystring: BookingListQuery, response: { 200: z.object({ items: z.array(BookingDTO), nextCursor: z.string().nullable() }) } } }, async (req) => {
    const a = actor(req);
    const q = req.query;
    const now = clock.now();
    const where = {
      customerId: a.userId!,
      ...(q.patientId ? { patientId: q.patientId } : {}),
      // Upcoming = active and either not long past its slot, or already under way (a lab sample in processing stays current).
      ...(q.status === 'upcoming' ? { status: { in: UPCOMING }, OR: [{ endsAt: { gte: new Date(now.getTime() - 6 * 3_600_000) } }, { status: { in: UNDER_WAY } }] } : {}),
      ...(q.status === 'past' ? { OR: [{ status: { notIn: UPCOMING } }, { endsAt: { lt: new Date(now.getTime() - 6 * 3_600_000) }, status: { notIn: UNDER_WAY } }] } : {}),
    };
    const rows = await prisma.booking.findMany({
      where, include: { ...bookingInclude, prescription: { select: { id: true } }, dietPlan: { select: { id: true } }, labReport: { select: { id: true, status: true } } },
      orderBy: q.status === 'upcoming' ? [{ startsAt: 'asc' }, { id: 'asc' }] : [{ startsAt: 'desc' }, { id: 'desc' }],
      ...cursorArgs(q.cursor, q.limit),
    });
    const page = paginate(rows, q.limit);
    return {
      items: page.items.map((b) => ({
        ...bookingDTO(b, { role: 'customer' }),
        prescriptionId: b.prescription?.id ?? null,
        dietPlanId: b.dietPlan?.id ?? null,
        labReportId: b.labReport && b.labReport.status === 'ready' ? b.labReport.id : null,
      })),
      nextCursor: page.nextCursor,
    };
  });

  app.get('/bookings/:id', { onRequest: customer, schema: { tags: ['bookings'], params: IdParam } }, async (req) => {
    const a = actor(req);
    const b = await prisma.booking.findUnique({ where: { id: req.params.id } });
    if (!b) throw notFound('Booking');
    assertCustomerOwns(a, b);
    return bookingDetail(b.id, 'customer');
  });

  app.post('/bookings/:id/cancel', { onRequest: customer, schema: { tags: ['bookings'], params: IdParam, querystring: CancelQuery, body: CancelBody.nullish(), response: { 200: z.union([z.object({ preview: RefundPreview }), z.object({ booking: BookingDTO, refundPaise: z.number() })]) } } }, async (req) => {
    const a = actor(req);
    const b = await prisma.booking.findUnique({ where: { id: req.params.id } });
    if (!b) throw notFound('Booking');
    assertCustomerOwns(a, b);
    if (req.query.preview) return { preview: await cancelPreview(b, 'patient') };
    const updated = await withTx((tx, fx) => transition(tx, fx, b.id, 'cancelled_by_patient', a, { reason: req.body?.reason ?? 'Cancelled by patient' }));
    const refund = await prisma.refund.aggregate({ where: { bookingId: b.id }, _sum: { amountPaise: true } });
    const full = await prisma.booking.findUniqueOrThrow({ where: { id: updated.id }, include: bookingInclude });
    return { booking: bookingDTO(full, { role: 'customer' }), refundPaise: refund._sum.amountPaise ?? 0 };
  });

  app.post('/bookings/:id/reschedule', { onRequest: customer, schema: { tags: ['bookings'], params: IdParam, body: RescheduleBody, response: { 200: z.object({ booking: BookingDTO }) } } }, async (req) => {
    const a = actor(req);
    const b = await prisma.booking.findUnique({ where: { id: req.params.id } });
    if (!b) throw notFound('Booking');
    assertCustomerOwns(a, b);
    const nb = await reschedule(a, b.id, req.body.startsAt);
    const full = await prisma.booking.findUniqueOrThrow({ where: { id: nb.id }, include: bookingInclude });
    return { booking: bookingDTO(full, { role: 'customer' }) };
  });

  app.post('/bookings/:id/review', { onRequest: customer, schema: { tags: ['bookings'], params: IdParam, body: ReviewBody } }, async (req, reply) => {
    const a = actor(req);
    const b = await prisma.booking.findUnique({ where: { id: req.params.id }, include: { review: true } });
    if (!b) throw notFound('Booking');
    assertCustomerOwns(a, b);
    if (b.status !== 'completed' && b.status !== 'report_ready') throw unprocessable('not_completed', 'You can review after the visit is complete');
    if (b.review) throw conflict('already_reviewed', 'You already reviewed this booking');
    const r = await prisma.$transaction(async (tx) => {
      const r = await tx.review.create({ data: { bookingId: b.id, rating: req.body.rating, text: req.body.text } });
      if (b.providerId) {
        const agg = await tx.review.aggregate({ where: { hidden: false, booking: { providerId: b.providerId } }, _avg: { rating: true }, _count: true });
        await tx.provider.update({ where: { id: b.providerId }, data: { ratingAvg: Math.round((agg._avg.rating ?? 0) * 10) / 10, ratingCount: agg._count } });
      }
      return r;
    });
    return reply.code(201).send({ id: r.id, rating: r.rating, text: r.text });
  });

  /** Video room access from 10 minutes before the start. The customer joining moves the booking to the waiting room. */
  app.get('/bookings/:id/video-token', { onRequest: authenticate, schema: { tags: ['bookings'], params: IdParam } }, async (req) => {
    const a = actor(req);
    const b = await prisma.booking.findUnique({ where: { id: req.params.id }, include: { provider: true, patient: true } });
    if (!b) throw notFound('Booking');
    const isCustomer = a.role === 'customer' && b.customerId === a.userId;
    const isProvider = (a.role === 'doctor' || a.role === 'dietitian') && b.provider?.userId === a.userId;
    if (!isCustomer && !isProvider && !isUh(a.role)) throw notFound('Booking');
    if (b.mode !== 'video') throw unprocessable('not_video', 'This is not a video booking');
    if (!['confirmed', 'waiting_room', 'in_call'].includes(b.status)) throw unprocessable('room_closed', 'The video room is not open for this booking');
    const now = clock.now();
    if (now.getTime() < b.startsAt.getTime() - 10 * 60_000) throw new AppError(425, 'too_early', 'The room opens 10 minutes before your time', undefined, { opensAt: new Date(b.startsAt.getTime() - 10 * 60_000).toISOString() });
    if (now.getTime() > b.endsAt.getTime() + 30 * 60_000) throw unprocessable('room_closed', 'This call has ended');
    if (isCustomer && b.status === 'confirmed') await withTx((tx, fx) => transition(tx, fx, b.id, 'waiting_room', a, { reason: 'customer joined' }));
    let roomId = b.videoRoomId;
    if (!roomId) {
      roomId = (await deps().video.createRoom(b.id)).roomId;
      await prisma.booking.update({ where: { id: b.id }, data: { videoRoomId: roomId } });
    }
    const ttl = Math.max(600, Math.round((b.endsAt.getTime() + 30 * 60_000 - now.getTime()) / 1000));
    const t = await deps().video.token(roomId, { userId: a.userId!, name: isProvider ? b.provider!.name : b.patient.name, role: isProvider ? 'host' : 'guest' }, ttl);
    return { roomId, token: t.token, url: t.url, expiresAt: t.expiresAt.toISOString(), role: isProvider ? 'host' : 'guest' };
  });
};

export { forbidden };
