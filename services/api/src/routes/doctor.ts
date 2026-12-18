import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { QueueQuery, PrescriptionBody, DietPlanBody, LeaveBody, ApplyQuery, ReasonBody } from '@uh/shared';
import { prisma } from '../db.js';
import { OFF_BOARD } from '../lib/statuses.js';
import { deps } from '../deps.js';
import { actor, requireRoles } from '../lib/auth.js';
import { conflict, forbidden, notFound, unprocessable } from '../lib/errors.js';
import { IdParam } from '../lib/http.js';
import { bookingDTO, bookingInclude } from '../lib/dto.js';
import { clock } from '../lib/clock.js';
import { istDate, istDayBounds, istDateLabel } from '../lib/time.js';
import { withTx } from '../lib/effects.js';
import { textPdf } from '../lib/pdf.js';
import { transition, bookingSummary } from '../services/transition.js';
import { notify } from '../notify/index.js';
import { addLeave, providerDTO } from './hospital.js';

const doc = requireRoles('doctor', 'dietitian');

async function myProvider(userId: string) {
  const p = await prisma.provider.findUnique({ where: { userId } });
  if (!p) throw forbidden('No provider profile is linked to this login');
  return p;
}
async function myBooking(req: any) {
  const a = actor(req);
  const p = await myProvider(a.userId!);
  const b = await prisma.booking.findUnique({ where: { id: req.params.id } });
  if (!b || b.providerId !== p.id) throw notFound('Booking');
  return { a, p, b };
}

export const doctorRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get('/doctor/me', { onRequest: doc, schema: { tags: ['doctor'] } }, async (req) => providerDTO(await myProvider(actor(req).userId!)));

  app.get('/doctor/queue', { onRequest: doc, schema: { tags: ['doctor'], querystring: QueueQuery.omit({ providerId: true }) } }, async (req) => {
    const a = actor(req);
    const p = await myProvider(a.userId!);
    const date = req.query.date ?? istDate(clock.now());
    const { from, to } = istDayBounds(date);
    const rows = await prisma.booking.findMany({
      where: { providerId: p.id, startsAt: { gte: from, lt: to }, status: { notIn: OFF_BOARD } },
      include: { ...bookingInclude, patient: { select: { id: true, name: true, relation: true, gender: true, dob: true } } }, orderBy: [{ startsAt: 'asc' }],
    });
    const grants = new Set((await prisma.shareGrant.findMany({ where: { providerId: p.id, patientId: { in: rows.map((r) => r.patientId) }, OR: [{ expiresAt: null }, { expiresAt: { gt: clock.now() } }] } })).map((g) => g.patientId));
    return { date, items: rows.map((b) => ({ ...bookingDTO(b, { role: a.role }), canSeeHistory: grants.has(b.patientId), patientGender: b.patient.gender, patientDob: b.patient.dob?.toISOString().slice(0, 10) ?? null })), nextCursor: null };
  });

  app.post('/doctor/bookings/:id/start', { onRequest: doc, schema: { tags: ['doctor'], params: IdParam } }, async (req) => {
    const { a, b } = await myBooking(req);
    const to = b.mode === 'video' ? 'in_call' : 'with_doctor';
    return { booking: bookingDTO(await withTx((tx, fx) => transition(tx, fx, b.id, to, a, { reason: 'consult started' })), { role: a.role }) };
  });

  app.post('/doctor/bookings/:id/complete', { onRequest: doc, schema: { tags: ['doctor'], params: IdParam } }, async (req) => {
    const { a, b } = await myBooking(req);
    return { booking: bookingDTO(await withTx((tx, fx) => transition(tx, fx, b.id, 'completed', a, { reason: 'consult completed' })), { role: a.role }) };
  });

  app.post('/doctor/bookings/:id/no-show', { onRequest: doc, schema: { tags: ['doctor'], params: IdParam, body: ReasonBody.nullish() } }, async (req) => {
    const { a, b } = await myBooking(req);
    return { booking: bookingDTO(await withTx((tx, fx) => transition(tx, fx, b.id, 'no_show', a, { reason: req.body?.reason ?? 'patient did not join' })), { role: a.role }) };
  });

  app.post('/doctor/bookings/:id/cancel', { onRequest: doc, schema: { tags: ['doctor'], params: IdParam, body: ReasonBody.nullish() } }, async (req) => {
    const { a, b } = await myBooking(req);
    return { booking: bookingDTO(await withTx((tx, fx) => transition(tx, fx, b.id, 'cancelled_by_clinic', a, { reason: req.body?.reason ?? 'Cancelled by doctor' })), { role: a.role }) };
  });

  /** Patient history: only with an active ShareGrant (consent on and the patient booked this provider). */
  app.get('/doctor/patients/:patientId/history', { onRequest: doc, schema: { tags: ['doctor'], params: z.object({ patientId: z.string() }) } }, async (req) => {
    const p = await myProvider(actor(req).userId!);
    const g = await prisma.shareGrant.findFirst({ where: { providerId: p.id, patientId: req.params.patientId, OR: [{ expiresAt: null }, { expiresAt: { gt: clock.now() } }] } });
    if (!g) throw forbidden('The patient has not shared their records with you', 'no_share_grant');
    const patient = await prisma.patient.findUniqueOrThrow({ where: { id: req.params.patientId } });
    const [visits, rx, labs, diet] = await Promise.all([
      prisma.booking.findMany({ where: { patientId: patient.id, providerId: p.id, status: 'completed' }, orderBy: { startsAt: 'desc' }, take: 20 }),
      prisma.prescription.findMany({ where: { patientId: patient.id }, orderBy: { signedAt: 'desc' }, take: 20, include: { provider: { select: { name: true } } } }),
      prisma.labReport.findMany({ where: { patientId: patient.id, status: 'ready' }, orderBy: { releasedAt: 'desc' }, take: 20, include: { booking: { select: { code: true, labTestIds: true } } } }),
      prisma.dietPlan.findMany({ where: { patientId: patient.id }, orderBy: { createdAt: 'desc' }, take: 10 }),
    ]);
    return {
      patient: { id: patient.id, name: patient.name, gender: patient.gender, dob: patient.dob?.toISOString().slice(0, 10) ?? null, bloodGroup: patient.bloodGroup },
      visits: visits.map((v) => ({ id: v.id, code: v.code, startsAt: v.startsAt.toISOString(), mode: v.mode })),
      prescriptions: rx.map((r) => ({ id: r.id, diagnosis: r.diagnosis, medicines: r.medicines, provider: r.provider.name, signedAt: r.signedAt.toISOString() })),
      labReports: labs.map((l) => ({ id: l.id, bookingCode: l.booking.code, summary: l.summary, releasedAt: l.releasedAt?.toISOString() ?? null })),
      dietPlans: diet.map((d) => ({ id: d.id, goals: d.goals, createdAt: d.createdAt.toISOString() })),
    };
  });

  app.post('/doctor/bookings/:id/prescription', { onRequest: requireRoles('doctor'), schema: { tags: ['doctor'], params: IdParam, body: PrescriptionBody } }, async (req, reply) => {
    const { a, p, b } = await myBooking(req);
    if (b.type !== 'doctor') throw unprocessable('wrong_type', 'Prescriptions are for doctor consults');
    if (!['with_doctor', 'in_call', 'completed'].includes(b.status)) throw unprocessable('not_in_consult', 'Write the prescription during or after the consult');
    const existing = await prisma.prescription.findUnique({ where: { bookingId: b.id } });
    if (existing) throw conflict('already_written', 'A prescription already exists for this booking');
    const patient = await prisma.patient.findUniqueOrThrow({ where: { id: b.patientId } });
    const hospital = await prisma.hospital.findUniqueOrThrow({ where: { id: b.hospitalId } });
    const key = `prescriptions/${b.hospitalId}/${b.id}.pdf`;
    const pdf = textPdf(`Prescription - ${hospital.name}`, [
      `${p.name}, ${p.qualification} (Reg. ${p.registrationNo})`, `Patient: ${patient.name}`, `Date: ${istDateLabel(clock.now())}   Booking: ${b.code}`, '',
      `Diagnosis: ${req.body.diagnosis}`, '', 'Medicines:',
      ...req.body.medicines.map((m, i) => `${i + 1}. ${m.name} - ${m.dose}, ${m.frequency}, ${m.days} days${m.notes ? ` (${m.notes})` : ''}`),
      '', ...(req.body.tests.length ? [`Tests: ${req.body.tests.join(', ')}`] : []), ...(req.body.advice ? [`Advice: ${req.body.advice}`] : []),
      ...(req.body.followUpInDays ? [`Follow up in ${req.body.followUpInDays} days`] : []),
    ]);
    await deps().storage.put(key, pdf, 'application/pdf');
    const rx = await prisma.$transaction(async (tx) => {
      const rx = await tx.prescription.create({ data: { bookingId: b.id, providerId: p.id, patientId: b.patientId, diagnosis: req.body.diagnosis, medicines: req.body.medicines as Prisma.InputJsonValue, advice: req.body.advice, tests: req.body.tests, followUpInDays: req.body.followUpInDays, pdfKey: key } });
      await notify(tx, b.customerId, 'prescription_ready', { ...(await bookingSummary(tx, b)), prescriptionId: rx.id });
      return rx;
    });
    void a;
    return reply.code(201).send({ id: rx.id, bookingId: b.id, signedAt: rx.signedAt.toISOString() });
  });

  app.post('/doctor/bookings/:id/diet-plan', { onRequest: requireRoles('dietitian'), schema: { tags: ['doctor'], params: IdParam, body: DietPlanBody } }, async (req, reply) => {
    const { p, b } = await myBooking(req);
    if (b.type !== 'diet') throw unprocessable('wrong_type', 'Diet plans are for dietitian calls');
    if (!['with_doctor', 'in_call', 'completed'].includes(b.status)) throw unprocessable('not_in_consult', 'Write the plan during or after the call');
    if (await prisma.dietPlan.findUnique({ where: { bookingId: b.id } })) throw conflict('already_written', 'A diet plan already exists for this booking');
    const videos = await prisma.dietVideo.count({ where: { id: { in: req.body.videoIds } } });
    if (videos !== req.body.videoIds.length) throw unprocessable('unknown_video', 'Unknown diet video');
    const patient = await prisma.patient.findUniqueOrThrow({ where: { id: b.patientId } });
    const key = `diet-plans/${b.hospitalId}/${b.id}.pdf`;
    const lines = Object.entries(req.body.weekPlan).flatMap(([day, meals]) => [`${day}:`, ...meals.map((m) => `  ${m.meal}: ${m.items.join(', ')}`)]);
    await deps().storage.put(key, textPdf(`Diet plan for ${patient.name}`, [`By ${p.name}, ${p.qualification}`, `Goals: ${req.body.goals}`, '', ...lines]), 'application/pdf');
    const plan = await prisma.$transaction(async (tx) => {
      const plan = await tx.dietPlan.create({ data: { bookingId: b.id, providerId: p.id, patientId: b.patientId, goals: req.body.goals, weekPlan: req.body.weekPlan as Prisma.InputJsonValue, videoIds: req.body.videoIds, pdfKey: key } });
      await notify(tx, b.customerId, 'diet_plan_ready', { ...(await bookingSummary(tx, b)), dietPlanId: plan.id });
      return plan;
    });
    return reply.code(201).send({ id: plan.id, bookingId: b.id });
  });

  app.post('/doctor/leave', { onRequest: doc, schema: { tags: ['doctor'], querystring: ApplyQuery, body: LeaveBody } }, async (req, reply) => {
    const a = actor(req);
    const p = await myProvider(a.userId!);
    return reply.code(201).send(await addLeave(a, p.id, req.body, !!req.query.apply, req));
  });
};
