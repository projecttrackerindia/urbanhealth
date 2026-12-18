import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { Prisma } from '@prisma/client';
import { QueueQuery, WalkInBody, CheckInBody, ReasonBody, RescheduleBody } from '@uh/shared';
import { z } from 'zod';
import { prisma } from '../db.js';
import { bookingDetail } from './bookings.js';
import { actor, requireRoles, requireHospitalId, assertHospital } from '../lib/auth.js';
import { conflict, forbidden, notFound, unprocessable } from '../lib/errors.js';
import { IdParam } from '../lib/http.js';
import { bookingDTO, bookingInclude } from '../lib/dto.js';
import { clock } from '../lib/clock.js';
import { istDate, istDayBounds } from '../lib/time.js';
import { withTx } from '../lib/effects.js';
import { transition } from '../services/transition.js';
import { createBooking, reschedule } from '../services/bookings.js';
import { providerSlots } from '../services/slots.js';
import { recordPaidAtClinic } from '../services/ledger.js';

const desk = requireRoles('front_desk', 'hospital_admin');

async function scoped(req: any) {
  const a = actor(req);
  const b = await prisma.booking.findUnique({ where: { id: req.params.id } });
  if (!b) throw notFound('Booking');
  assertHospital(a, b.hospitalId);
  return { a, b };
}

export const deskRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get('/desk/queue', { onRequest: desk, schema: { tags: ['desk'], querystring: QueueQuery } }, async (req) => {
    const a = actor(req);
    const hid = requireHospitalId(a);
    const date = req.query.date ?? istDate(clock.now());
    const { from, to } = istDayBounds(date);
    const where: Prisma.BookingWhereInput = {
      hospitalId: hid, startsAt: { gte: from, lt: to }, providerId: req.query.providerId ?? { not: null },
      status: { notIn: ['payment_failed', 'rescheduled', 'pending_payment'] },
    };
    const rows = await prisma.booking.findMany({ where, include: { ...bookingInclude, customer: { select: { phone: true } } }, orderBy: [{ startsAt: 'asc' }, { tokenNo: 'asc' }] });
    const counts = rows.reduce<Record<string, number>>((m, b) => ((m[b.status] = (m[b.status] ?? 0) + 1), m), {});
    return { date, counts, items: rows.map((b) => ({ ...bookingDTO(b, { role: a.role }), customerPhone: b.customer.phone })), nextCursor: null };
  });

  /** Walk-in: find or create the customer by phone, then book the next free clinic slot today (or the given time). */
  app.post('/desk/bookings', { onRequest: desk, schema: { tags: ['desk'], body: WalkInBody } }, async (req, reply) => {
    const a = actor(req);
    const hid = requireHospitalId(a);
    const p = await prisma.provider.findUnique({ where: { id: req.body.providerId } });
    if (!p) throw notFound('Provider');
    if (p.hospitalId !== hid) throw forbidden('This belongs to another hospital', 'out_of_scope');
    const phone = `+${req.body.phone.replace(/[^\d]/g, '')}`;
    let user = await prisma.user.findUnique({ where: { phone } });
    if (user && user.role !== 'customer') throw conflict('not_a_customer', 'That phone belongs to a staff account');
    if (!user) user = await prisma.user.create({ data: { phone, name: req.body.name, gender: req.body.gender, role: 'customer' } });
    let patient = req.body.patientId
      ? await prisma.patient.findFirst({ where: { id: req.body.patientId, ownerUserId: user.id, deletedAt: null } })
      : await prisma.patient.findFirst({ where: { ownerUserId: user.id, deletedAt: null, name: { equals: req.body.name, mode: 'insensitive' } } });
    if (req.body.patientId && !patient) throw notFound('Patient');
    if (!patient) {
      const hasSelf = await prisma.patient.findFirst({ where: { ownerUserId: user.id, relation: 'self', deletedAt: null } });
      patient = await prisma.patient.create({ data: { ownerUserId: user.id, name: req.body.name, relation: hasSelf ? 'other' : 'self', gender: req.body.gender } });
    }
    let startsAt = req.body.startsAt;
    if (!startsAt) {
      const slot = (await providerSlots(p.id, istDate(clock.now()), 'clinic', { fresh: true })).find((s) => s.available);
      if (!slot) throw unprocessable('no_slot_today', 'No free clinic slot left today for this doctor');
      startsAt = slot.startsAt;
    }
    const { booking, payment } = await createBooking(a, user.id, {
      type: p.kind === 'dietitian' ? 'diet' : 'doctor', mode: 'clinic', patientId: patient.id, providerId: p.id, startsAt, payMode: req.body.payMode, notes: req.body.notes ?? 'Walk-in',
    });
    const full = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id }, include: bookingInclude });
    return reply.code(201).send({ booking: bookingDTO(full, { role: a.role }), payment, customerCreated: !user.name || user.createdAt > new Date(clock.now().getTime() - 5000) });
  });

  /**
   * Walk-in lookup by phone: the customer and their family members, so the desk can pick who is visiting.
   * Visit history is limited to this hospital.
   */
  app.get('/desk/patients', { onRequest: desk, schema: { tags: ['desk'], querystring: z.object({ phone: z.string().regex(/^\+?[1-9][\d\s-]{9,16}$/) }) } }, async (req) => {
    const hid = requireHospitalId(actor(req));
    const phone = `+${req.query.phone.replace(/[^\d]/g, '')}`;
    const user = await prisma.user.findUnique({ where: { phone }, include: { patients: { where: { deletedAt: null }, orderBy: { createdAt: 'asc' } } } });
    if (!user || user.role !== 'customer' || user.status !== 'active') return { customer: null, items: [], nextCursor: null };
    const visits = await prisma.booking.groupBy({ by: ['patientId'], where: { hospitalId: hid, customerId: user.id, status: { in: ['completed', 'report_ready'] } }, _count: { _all: true }, _max: { startsAt: true } });
    const v = new Map(visits.map((x) => [x.patientId, x]));
    return {
      customer: { id: user.id, name: user.name, phone: user.phone },
      items: user.patients.map((p) => ({ id: p.id, name: p.name, relation: p.relation, gender: p.gender, dob: p.dob?.toISOString().slice(0, 10) ?? null, visitsHere: v.get(p.id)?._count._all ?? 0, lastVisitHere: v.get(p.id)?._max.startsAt?.toISOString() ?? null })),
      nextCursor: null,
    };
  });

  /** Check-in QR: the app shows `UH:<bookingCode>` (e.g. UH:B4521); a bare code works too. */
  app.get('/desk/bookings/by-code/:code', { onRequest: requireRoles('front_desk', 'hospital_admin', 'lab_staff'), schema: { tags: ['desk'], params: z.object({ code: z.string().min(2).max(40) }) } }, async (req) => {
    const a = actor(req);
    const code = decodeURIComponent(req.params.code).trim().replace(/^UH:/i, '').toUpperCase();
    const b = await prisma.booking.findUnique({ where: { code }, include: { customer: { select: { phone: true } } } });
    if (!b) throw notFound('Booking');
    assertHospital(a, b.hospitalId);
    return { ...(await bookingDetail(b.id, a.role)), customerPhone: b.customer.phone };
  });

  app.post('/desk/bookings/:id/check-in', { onRequest: requireRoles('front_desk', 'hospital_admin', 'lab_staff'), schema: { tags: ['desk'], params: IdParam, body: CheckInBody } }, async (req) => {
    const { a, b } = await scoped(req);
    const collect = b.payMode === 'at_clinic' && !!req.body.paidAtClinic && !b.paidAtClinic && b.totalPaise > 0;
    const u = await withTx(async (tx, fx) => {
      const u = await transition(tx, fx, b.id, 'checked_in', a, { reason: collect ? 'checked in, paid at clinic' : 'checked in', patch: collect ? { paidAtClinic: true } : undefined });
      if (collect) {
        const h = await tx.hospital.findUniqueOrThrow({ where: { id: b.hospitalId } });
        await recordPaidAtClinic(tx, u, h);
      }
      return u;
    });
    return { booking: bookingDTO(u, { role: a.role }) };
  });

  app.post('/desk/bookings/:id/send-in', { onRequest: desk, schema: { tags: ['desk'], params: IdParam } }, async (req) => {
    const { a, b } = await scoped(req);
    return { booking: bookingDTO(await withTx((tx, fx) => transition(tx, fx, b.id, 'with_doctor', a, { reason: 'sent in by desk' })), { role: a.role }) };
  });

  app.post('/desk/bookings/:id/no-show', { onRequest: desk, schema: { tags: ['desk'], params: IdParam, body: ReasonBody.nullish() } }, async (req) => {
    const { a, b } = await scoped(req);
    return { booking: bookingDTO(await withTx((tx, fx) => transition(tx, fx, b.id, 'no_show', a, { reason: req.body?.reason ?? 'did not arrive' })), { role: a.role }) };
  });

  app.post('/desk/bookings/:id/reschedule', { onRequest: desk, schema: { tags: ['desk'], params: IdParam, body: RescheduleBody } }, async (req) => {
    const { a, b } = await scoped(req);
    const nb = await reschedule(a, b.id, req.body.startsAt);
    return { booking: bookingDTO(await prisma.booking.findUniqueOrThrow({ where: { id: nb.id }, include: bookingInclude }), { role: a.role }) };
  });
};
