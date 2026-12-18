import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { Prisma } from '@prisma/client';
import { QueueQuery, WalkInBody, CheckInBody, ReasonBody, RescheduleBody } from '@uh/shared';
import { z } from 'zod';
import { sendOtp, verifyOtp } from '../services/otp.js';
import { audit } from '../lib/audit.js';
import { prisma } from '../db.js';
import { OFF_BOARD, ACTIVE } from '../lib/statuses.js';
import { bookingDetail } from './bookings.js';
import { actor, requireRoles, requireHospitalId, assertHospital } from '../lib/auth.js';
import { AppError, badRequest, conflict, forbidden, notFound, unprocessable } from '../lib/errors.js';
import { IdParam } from '../lib/http.js';
import { bookingDTO, bookingInclude } from '../lib/dto.js';
import { clock } from '../lib/clock.js';
import { istDate, istDayBounds } from '../lib/time.js';
import { withTx } from '../lib/effects.js';
import { transition } from '../services/transition.js';
import { createBooking, createExtraBooking, reschedule } from '../services/bookings.js';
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
      status: { notIn: OFF_BOARD },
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
    const createdNow = !user;
    if (!user) user = await prisma.user.create({ data: { phone, name: req.body.name, gender: req.body.gender, role: 'customer' } });
    let patient = req.body.patientId
      ? await prisma.patient.findFirst({ where: { id: req.body.patientId, ownerUserId: user.id, deletedAt: null } })
      : await prisma.patient.findFirst({ where: { ownerUserId: user.id, deletedAt: null, name: { equals: req.body.name, mode: 'insensitive' } } });
    if (req.body.patientId && !patient) throw notFound('Patient');
    // An existing account's family is private: without consent the desk may only book patients who visited here before.
    if (!createdNow) {
      const v = await visibility(hid, user.id);
      const ok = v.all || (patient && v.bookedHere.has(patient.id));
      if (!ok) throw new AppError(403, 'consent_required', 'Ask the customer for a code (POST /desk/patients/consent) to book a new or unlisted family member');
    }
    if (!patient) {
      const hasSelf = await prisma.patient.findFirst({ where: { ownerUserId: user.id, relation: 'self', deletedAt: null } });
      patient = await prisma.patient.create({ data: { ownerUserId: user.id, name: req.body.name, relation: hasSelf ? 'other' : 'self', gender: req.body.gender } });
    }
    let booking: Awaited<ReturnType<typeof createBooking>>['booking'];
    let payment: Awaited<ReturnType<typeof createBooking>>['payment'] = null;
    try {
    if (req.body.extraToken) {
      if (req.body.payMode !== 'at_clinic') throw unprocessable('extra_pay_at_clinic', 'Extra tokens are paid at the clinic', 'payMode');
      booking = await createExtraBooking(a, user.id, { providerId: p.id, patientId: patient.id, startsAt: req.body.startsAt, notes: req.body.notes });
    } else {
      let startsAt = req.body.startsAt;
      if (!startsAt) {
        const slot = (await providerSlots(p.id, istDate(clock.now()), 'clinic', { fresh: true })).find((s) => s.available);
        if (!slot) throw unprocessable('no_slot_today', 'No free clinic slot left today for this doctor. Add an extra token instead.');
        startsAt = slot.startsAt;
      }
      ({ booking, payment } = await createBooking(a, user.id, {
        type: p.kind === 'dietitian' ? 'diet' : 'doctor', mode: 'clinic', patientId: patient.id, providerId: p.id, startsAt, payMode: req.body.payMode, notes: req.body.notes ?? 'Walk-in',
      }));
    }
    } catch (e) {
      // Do not leave an empty account behind when the walk-in could not be booked (a retry must not need consent).
      if (createdNow) {
        await prisma.patient.deleteMany({ where: { ownerUserId: user.id } });
        await prisma.user.delete({ where: { id: user.id } }).catch(() => undefined);
      }
      throw e;
    }
    const full = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id }, include: bookingInclude });
    return reply.code(201).send({ booking: bookingDTO(full, { role: a.role }), payment, customerCreated: createdNow });
  });

  /**
   * Walk-in lookup by phone. Without the customer's consent the desk learns only that the number has an account
   * (masked name) and sees the family members who have booked at THIS hospital before. Anyone else needs
   * POST /desk/patients/consent (an OTP to the customer).
   */
  app.get('/desk/patients', { onRequest: desk, schema: { tags: ['desk'], querystring: z.object({ phone: z.string().regex(/^\+?[1-9][\d\s-]{9,16}$/) }) } }, async (req) => {
    const hid = requireHospitalId(actor(req));
    const phone = normPhone(req.query.phone);
    const user = await prisma.user.findUnique({ where: { phone } });
    if (!user || user.role !== 'customer' || user.status !== 'active') return { exists: false, customer: null, consent: false, items: [], nextCursor: null };
    const v = await visibility(hid, user.id);
    const patients = await prisma.patient.findMany({ where: { ownerUserId: user.id, deletedAt: null, ...(v.all ? {} : { id: { in: [...v.bookedHere.keys()] } }) }, orderBy: { createdAt: 'asc' } });
    const known = v.all || v.bookedHere.size > 0;
    return {
      exists: true,
      consent: v.all,
      customer: { maskedName: maskName(user.name), ...(known ? { id: user.id, name: user.name, phone: user.phone } : {}) },
      items: patients.map((p) => ({ id: p.id, name: p.name, relation: p.relation, gender: p.gender, dob: p.dob?.toISOString().slice(0, 10) ?? null, visitsHere: v.bookedHere.get(p.id)?.visits ?? 0, lastVisitHere: v.bookedHere.get(p.id)?.last ?? null })),
      hiddenFamilyMembers: v.all ? 0 : (await prisma.patient.count({ where: { ownerUserId: user.id, deletedAt: null } })) - patients.length,
      nextCursor: null,
    };
  });

  /** Ask the customer (WhatsApp, or their email on file) for a code that lets this hospital see and add to their family list. */
  app.post('/desk/patients/consent', { onRequest: desk, config: { rateLimit: { max: 20, timeWindow: '1 minute' } }, schema: { tags: ['desk'], body: z.object({ phone: z.string().regex(/^\+?[1-9][\d\s-]{9,16}$/), channel: z.enum(['whatsapp', 'email']).default('whatsapp') }) } }, async (req) => {
    const a = actor(req);
    const hid = requireHospitalId(a);
    const phone = normPhone(req.body.phone);
    const user = await prisma.user.findUnique({ where: { phone } });
    if (!user || user.role !== 'customer' || user.status !== 'active') throw notFound('Customer');
    const h = await prisma.hospital.findUniqueOrThrow({ where: { id: hid }, select: { name: true } });
    const r = await sendOtp({ target: phone, channel: req.body.channel }, req.ip, { purpose: 'desk_consent', hospitalId: hid, hospitalName: h.name, requestedBy: a.userId! });
    await audit(prisma, a, req, 'patient_access.request', 'User', user.id, undefined, { channel: req.body.channel, challengeId: r.challengeId });
    return r;
  });

  app.post('/desk/patients/consent/verify', { onRequest: desk, schema: { tags: ['desk'], body: z.object({ challengeId: z.string().min(1), code: z.string().regex(/^\d{6}$/) }) } }, async (req) => {
    const a = actor(req);
    const hid = requireHospitalId(a);
    const phone = await verifyOtp(req.body.challengeId, req.body.code, { purpose: 'desk_consent', hospitalId: hid });
    const user = await prisma.user.findUniqueOrThrow({ where: { phone } });
    const expiresAt = new Date(clock.now().getTime() + 365 * 86_400_000);
    await prisma.hospitalPatientAccess.upsert({
      where: { hospitalId_customerUserId: { hospitalId: hid, customerUserId: user.id } },
      create: { hospitalId: hid, customerUserId: user.id, requestedBy: a.userId, expiresAt },
      update: { requestedBy: a.userId, expiresAt, createdAt: clock.now() },
    });
    await audit(prisma, a, req, 'patient_access.grant', 'User', user.id, undefined, { hospitalId: hid, via: 'otp', expiresAt });
    const patients = await prisma.patient.findMany({ where: { ownerUserId: user.id, deletedAt: null }, orderBy: { createdAt: 'asc' } });
    return {
      exists: true, consent: true,
      customer: { id: user.id, name: user.name, phone: user.phone, maskedName: maskName(user.name) },
      items: patients.map((p) => ({ id: p.id, name: p.name, relation: p.relation, gender: p.gender, dob: p.dob?.toISOString().slice(0, 10) ?? null })),
      nextCursor: null,
    };
  });

  /** Calendar: this hospital's consult bookings in a date range (≤ 31 days, IST) with each doctor's weekly schedule. */
  app.get('/desk/calendar', { onRequest: desk, schema: { tags: ['desk'], description: 'Returns { from, to, items: Booking[] (desk DTO), schedules: [{ providerId, week }] }.', querystring: z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), providerId: z.string().optional() }) } }, async (req) => {
    const a = actor(req);
    const hid = requireHospitalId(a);
    const { from, to } = req.query;
    if (to < from) throw badRequest('invalid_range', 'to must be on or after from', 'to');
    if ((Date.parse(to) - Date.parse(from)) / 86_400_000 > 30) throw badRequest('range_too_long', 'At most 31 days', 'to');
    if (req.query.providerId) {
      const p = await prisma.provider.findUnique({ where: { id: req.query.providerId } });
      if (!p) throw notFound('Provider');
      if (p.hospitalId !== hid) throw forbidden('This belongs to another hospital', 'out_of_scope');
    }
    const rows = await prisma.booking.findMany({
      where: { hospitalId: hid, providerId: req.query.providerId ?? { not: null }, startsAt: { gte: istDayBounds(from).from, lt: istDayBounds(to).to }, status: { notIn: OFF_BOARD } },
      include: { ...bookingInclude, customer: { select: { phone: true } } }, orderBy: [{ startsAt: 'asc' }, { tokenNo: 'asc' }],
    });
    const providers = await prisma.provider.findMany({ where: { hospitalId: hid, status: { not: 'inactive' }, ...(req.query.providerId ? { id: req.query.providerId } : {}) }, include: { schedules: { orderBy: [{ weekday: 'asc' }, { start: 'asc' }] } }, orderBy: { name: 'asc' } });
    return {
      from, to,
      items: rows.map((b) => ({ ...bookingDTO(b, { role: a.role }), customerPhone: b.customer.phone })),
      schedules: providers.map((p) => ({ providerId: p.id, providerName: p.name, week: p.schedules.map((x) => ({ id: x.id, weekday: x.weekday, start: x.start, end: x.end, mode: x.mode, slotMinutes: x.slotMinutes, perSlot: x.perSlot, branchId: x.branchId })) })),
    };
  });

  /** Patients who booked at THIS hospital, most recent first; ?q= matches name, phone or booking code. */
  app.get('/desk/patients/recent', { onRequest: desk, schema: { tags: ['desk'], querystring: z.object({ q: z.string().max(80).optional(), cursor: z.string().regex(/^\d+$/).optional(), limit: z.coerce.number().int().min(1).max(100).default(20) }) } }, async (req) => {
    const hid = requireHospitalId(actor(req));
    const offset = Number(req.query.cursor ?? 0);
    const q = req.query.q?.trim().toLowerCase();
    const now = clock.now();
    const bookings = await prisma.booking.findMany({
      where: { hospitalId: hid, status: { notIn: OFF_BOARD }, patient: { deletedAt: null } },
      select: { patientId: true, startsAt: true, status: true, code: true, patient: { select: { id: true, name: true, relation: true, gender: true, dob: true } }, customer: { select: { phone: true } } },
    });
    const by = new Map<string, { p: (typeof bookings)[number]['patient']; phone: string | null; visits: number; last: Date | null; next: Date | null; codes: string[] }>();
    for (const b of bookings) {
      const e = by.get(b.patientId) ?? { p: b.patient, phone: b.customer.phone, visits: 0, last: null, next: null, codes: [] };
      e.codes.push(b.code.toLowerCase());
      const done = b.status === 'completed' || b.status === 'report_ready';
      if (done) e.visits++;
      if (b.startsAt <= now && !['cancelled_by_patient', 'cancelled_by_clinic'].includes(b.status)) { if (!e.last || b.startsAt > e.last) e.last = b.startsAt; }
      if (b.startsAt > now && ACTIVE.includes(b.status as any)) { if (!e.next || b.startsAt < e.next) e.next = b.startsAt; }
      by.set(b.patientId, e);
    }
    let list = [...by.values()];
    if (q) list = list.filter((e) => e.p.name.toLowerCase().includes(q) || (e.phone ?? '').includes(q) || e.codes.some((c) => c.includes(q)));
    // Seen before: most recent visit first; then patients with only an upcoming booking, soonest first.
    list.sort((x, y) => {
      if (x.last && y.last) return y.last.getTime() - x.last.getTime() || x.p.id.localeCompare(y.p.id);
      if (x.last || y.last) return x.last ? -1 : 1;
      return (x.next?.getTime() ?? 0) - (y.next?.getTime() ?? 0) || x.p.id.localeCompare(y.p.id);
    });
    const page = list.slice(offset, offset + req.query.limit);
    return {
      items: page.map((e) => ({ id: e.p.id, name: e.p.name, relation: e.p.relation, gender: e.p.gender, dob: e.p.dob?.toISOString().slice(0, 10) ?? null, customerPhone: e.phone, visits: e.visits, lastVisitAt: e.last?.toISOString() ?? null, nextBookingAt: e.next?.toISOString() ?? null })),
      nextCursor: offset + req.query.limit < list.length ? String(offset + req.query.limit) : null,
    };
  });

  /** Billing for a day: money collected at the clinic (by method), still due, and online payments for reference. */
  app.get('/desk/billing', { onRequest: desk, schema: { tags: ['desk'], querystring: z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }) } }, async (req) => {
    const hid = requireHospitalId(actor(req));
    const date = req.query.date ?? istDate(clock.now());
    const { from, to } = istDayBounds(date);
    const rows = await prisma.booking.findMany({
      where: { hospitalId: hid, startsAt: { gte: from, lt: to }, status: { notIn: [...OFF_BOARD, 'cancelled_by_patient', 'cancelled_by_clinic'] } },
      include: {
        patient: { select: { name: true } }, provider: { select: { name: true } },
        payments: { where: { capturedAt: { not: null } }, select: { amountPaise: true, method: true, capturedAt: true } },
        events: { where: { to: 'checked_in' }, select: { at: true }, take: 1 },
      },
      orderBy: [{ startsAt: 'asc' }],
    });
    const t = { collectedPaise: 0, cashPaise: 0, upiPaise: 0, cardPaise: 0, pendingPaise: 0, onlinePaise: 0 };
    const items = rows.map((b) => {
      const atClinic = b.payMode === 'at_clinic';
      let status: 'collected' | 'due' | 'not_due' | 'free' | 'paid_online';
      let method: string | null = null;
      let collectedAt: string | null = null;
      if (b.totalPaise === 0) status = 'free';
      else if (atClinic && b.paidAtClinic) {
        status = 'collected';
        method = b.clinicPayMethod ?? 'cash';
        collectedAt = b.events[0]?.at.toISOString() ?? null;
        t.collectedPaise += b.totalPaise;
        if (method === 'upi') t.upiPaise += b.totalPaise; else if (method === 'card') t.cardPaise += b.totalPaise; else t.cashPaise += b.totalPaise;
      } else if (atClinic) {
        status = b.status === 'no_show' ? 'not_due' : 'due';
        if (status === 'due') t.pendingPaise += b.totalPaise;
      } else {
        status = 'paid_online';
        const paid = b.payments.reduce((s2, p) => s2 + p.amountPaise, 0);
        t.onlinePaise += paid;
        method = b.payments[0]?.method ?? 'online';
        collectedAt = b.payments[0]?.capturedAt?.toISOString() ?? null;
      }
      return { bookingId: b.id, code: b.code, patient: b.patient.name, doctor: b.provider?.name ?? null, amountPaise: b.totalPaise, method, collectedAt, status, bookingStatus: b.status, payMode: b.payMode, startsAt: b.startsAt.toISOString(), tokenNo: b.tokenNo };
    });
    return { date, totals: t, items, nextCursor: null };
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
      const method = req.body.method ?? 'cash';
      const u = await transition(tx, fx, b.id, 'checked_in', a, { reason: collect ? `checked in, paid at clinic (${method})` : 'checked in', patch: collect ? { paidAtClinic: true, clinicPayMethod: method } : undefined });
      if (collect) {
        const h = await tx.hospital.findUniqueOrThrow({ where: { id: b.hospitalId } });
        await recordPaidAtClinic(tx, u, h, method);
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

const normPhone = (p: string) => `+${p.replace(/[^\d]/g, '')}`;

/** "Priya Menon" → "P*** M***". */
export const maskName = (n: string | null) => (n ?? '').trim().split(/\s+/).filter(Boolean).map((w) => `${w[0]}***`).join(' ') || null;

/** What this hospital may see of a customer's family: everyone (consent) or patients with a booking here. */
async function visibility(hospitalId: string, customerUserId: string) {
  const grant = await prisma.hospitalPatientAccess.findUnique({ where: { hospitalId_customerUserId: { hospitalId, customerUserId } } });
  const all = !!grant && (!grant.expiresAt || grant.expiresAt > clock.now());
  const rows = await prisma.booking.groupBy({ by: ['patientId'], where: { hospitalId, customerId: customerUserId }, _count: { _all: true }, _max: { startsAt: true } });
  const visits = await prisma.booking.groupBy({ by: ['patientId'], where: { hospitalId, customerId: customerUserId, status: { in: ['completed', 'report_ready'] } }, _count: { _all: true } });
  const vmap = new Map(visits.map((x) => [x.patientId, x._count._all]));
  const bookedHere = new Map(rows.map((r) => [r.patientId, { visits: vmap.get(r.patientId) ?? 0, last: r._max.startsAt?.toISOString() ?? null }]));
  return { all, bookedHere };
}
