import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { Prisma } from '@prisma/client';
import { LabBookingsQuery, AssignBody, LabStatusBody, LabReportBody } from '@uh/shared';
import { prisma } from '../db.js';
import { deps } from '../deps.js';
import { actor, requireRoles, requireHospitalId, assertHospital } from '../lib/auth.js';
import { badRequest, forbidden, notFound, unprocessable } from '../lib/errors.js';
import { IdParam, paginate, cursorArgs } from '../lib/http.js';
import { bookingDTO, bookingInclude } from '../lib/dto.js';
import { clock } from '../lib/clock.js';
import { istDate, istDayBounds } from '../lib/time.js';
import { withTx } from '../lib/effects.js';
import { transition } from '../services/transition.js';
import { ownsKey } from './files.js';

const labStaff = requireRoles('lab_staff', 'hospital_admin');

async function labBooking(req: any) {
  const a = actor(req);
  const b = await prisma.booking.findUnique({ where: { id: req.params.id } });
  if (!b || b.type !== 'lab') throw notFound('Booking');
  assertHospital(a, b.hospitalId);
  if (a.role === 'collector' && b.collectorUserId !== a.userId) throw forbidden('This visit is assigned to another collector');
  return { a, b };
}

export const labRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get('/lab/bookings', { onRequest: labStaff, schema: { tags: ['lab'], querystring: LabBookingsQuery } }, async (req) => {
    const a = actor(req);
    const hid = requireHospitalId(a);
    const q = req.query;
    const where: Prisma.BookingWhereInput = {
      hospitalId: hid, type: 'lab',
      ...(q.status ? { status: q.status } : { status: { notIn: ['payment_failed', 'rescheduled'] } }),
      ...(q.date ? { startsAt: { gte: istDayBounds(q.date).from, lt: istDayBounds(q.date).to } } : {}),
    };
    const rows = await prisma.booking.findMany({ where, include: { ...bookingInclude, address: true, collector: { select: { id: true, name: true } } }, orderBy: [{ startsAt: 'asc' }, { id: 'asc' }], ...cursorArgs(q.cursor, q.limit) });
    const p = paginate(rows, q.limit);
    const tests = new Map((await prisma.labTest.findMany({ where: { id: { in: p.items.flatMap((b) => b.labTestIds) } }, select: { id: true, name: true, priceP: true } })).map((t) => [t.id, t]));
    return {
      items: p.items.map((b) => ({ ...bookingDTO(b, { role: a.role, labTests: b.labTestIds.map((i) => tests.get(i)!).filter(Boolean) }), collector: b.collector, address: b.address ? { line1: b.address.line1, area: b.address.area, city: b.address.city, pincode: b.address.pincode, lat: b.address.lat, lng: b.address.lng } : null })),
      nextCursor: p.nextCursor,
    };
  });

  app.get('/lab/collectors', { onRequest: labStaff, schema: { tags: ['lab'] } }, async (req) => {
    const rows = await prisma.user.findMany({ where: { hospitalId: requireHospitalId(actor(req)), role: 'collector', status: 'active' }, select: { id: true, name: true, phone: true } });
    return { items: rows, nextCursor: null };
  });

  app.post('/lab/bookings/:id/assign', { onRequest: labStaff, schema: { tags: ['lab'], params: IdParam, body: AssignBody } }, async (req) => {
    const { a, b } = await labBooking(req);
    const c = await prisma.user.findUnique({ where: { id: req.body.collectorUserId } });
    if (!c || c.role !== 'collector' || c.status !== 'active') throw badRequest('not_a_collector', 'Pick an active collector', 'collectorUserId');
    if (c.hospitalId !== b.hospitalId) throw forbidden('That collector belongs to another hospital', 'out_of_scope');
    const u = await withTx((tx, fx) => transition(tx, fx, b.id, 'collector_assigned', a, { reason: `assigned to ${c.name ?? c.id}`, patch: { collectorUserId: c.id, collectorEtaMin: req.body.etaMin ?? null } }));
    return { booking: bookingDTO(u, { role: a.role }) };
  });

  app.post('/lab/bookings/:id/status', { onRequest: requireRoles('lab_staff', 'hospital_admin', 'collector'), schema: { tags: ['lab'], params: IdParam, body: LabStatusBody } }, async (req) => {
    const { a, b } = await labBooking(req);
    if (req.body.to === 'report_ready') throw unprocessable('upload_report', 'Upload the report to mark it ready');
    const u = await withTx((tx, fx) => transition(tx, fx, b.id, req.body.to, a, { reason: req.body.reason, patch: req.body.etaMin ? { collectorEtaMin: req.body.etaMin } : undefined }));
    return { booking: bookingDTO(u, { role: a.role }) };
  });

  /** Upload the report: multipart/form-data (`file` + `summary` JSON field), or JSON with fileKey / fileBase64. */
  app.post('/lab/bookings/:id/report', { onRequest: requireRoles('lab_staff'), schema: { tags: ['lab'], params: IdParam, consumes: ['multipart/form-data', 'application/json'],
    description: 'multipart/form-data with fields `file` (PDF/JPEG/PNG) and `summary` (JSON {inRange, flagged, notes?, flaggedTests?}); or JSON matching LabReportBody.' } }, async (req) => {
    const { a, b } = await labBooking(req);
    let input: { fileKey?: string; fileBase64?: string; contentType: 'application/pdf' | 'image/jpeg' | 'image/png'; summary: { inRange: number; flagged: number } };
    let fileBuf: Buffer | null = null;
    if (req.isMultipart()) {
      const raw: Record<string, unknown> = {};
      for await (const part of req.parts()) {
        if (part.type === 'file') {
          if (part.fieldname !== 'file') { await part.toBuffer(); continue; }
          fileBuf = await part.toBuffer();
          raw.contentType = part.mimetype;
        } else {
          raw[part.fieldname] = part.value;
        }
      }
      let summary: unknown = raw.summary;
      if (typeof summary === 'string') { try { summary = JSON.parse(summary); } catch { throw badRequest('validation_error', 'summary must be JSON', 'summary'); } }
      const parsed = LabReportBody.safeParse({ fileKey: raw.fileKey, fileBase64: fileBuf ? 'x' : undefined, contentType: raw.contentType ?? 'application/pdf', summary });
      if (!parsed.success) throw badRequest('validation_error', parsed.error.issues[0]?.message ?? 'Invalid report', parsed.error.issues[0]?.path.join('.') || 'file');
      input = parsed.data;
    } else {
      const parsed = LabReportBody.safeParse(req.body);
      if (!parsed.success) throw badRequest('validation_error', parsed.error.issues[0]?.message ?? 'Invalid report', parsed.error.issues[0]?.path.join('.'));
      input = parsed.data;
      if (input.fileBase64) fileBuf = Buffer.from(input.fileBase64, 'base64');
    }
    if (b.status !== 'processing' && b.status !== 'sample_collected') throw unprocessable('not_processing', 'The sample must be collected and processing');
    let key = input.fileKey;
    if (key && !fileBuf) {
      if (!ownsKey(b.hospitalId, key)) throw forbidden('That file was not uploaded by your lab', 'out_of_scope');
    } else {
      if (!fileBuf?.length) throw badRequest('empty_file', 'The report file is empty', 'file');
      key = `lab_report/${b.hospitalId}/${b.id}.${input.contentType === 'application/pdf' ? 'pdf' : input.contentType.split('/')[1]}`;
      await deps().storage.put(key, fileBuf, input.contentType);
    }
    const u = await withTx(async (tx, fx) => {
      if (b.status === 'sample_collected') await transition(tx, fx, b.id, 'processing', a, { reason: 'report uploaded' });
      await tx.labReport.upsert({
        where: { bookingId: b.id },
        create: { bookingId: b.id, patientId: b.patientId, fileKey: key, summary: input.summary as Prisma.InputJsonValue, status: 'processing' },
        update: { fileKey: key, summary: input.summary as Prisma.InputJsonValue },
      });
      return transition(tx, fx, b.id, 'report_ready', a, { reason: 'report uploaded' });
    });
    const report = await prisma.labReport.findUniqueOrThrow({ where: { bookingId: b.id } });
    return { booking: bookingDTO(u, { role: a.role }), report: { id: report.id, status: report.status, summary: report.summary } };
  });

  app.get('/lab/collector/today', { onRequest: requireRoles('collector'), schema: { tags: ['lab'] } }, async (req) => {
    const a = actor(req);
    const { from, to } = istDayBounds(istDate(clock.now()));
    const rows = await prisma.booking.findMany({
      where: { collectorUserId: a.userId!, startsAt: { gte: from, lt: to }, status: { in: ['collector_assigned', 'collector_on_way', 'collector_arrived', 'sample_collected'] } },
      include: { ...bookingInclude, address: true, customer: { select: { phone: true } } }, orderBy: { startsAt: 'asc' },
    });
    const tests = new Map((await prisma.labTest.findMany({ where: { id: { in: rows.flatMap((b) => b.labTestIds) } } })).map((t) => [t.id, t]));
    return {
      items: rows.map((b) => ({
        ...bookingDTO(b, { role: a.role, labTests: b.labTestIds.map((i) => tests.get(i)!).filter(Boolean) }),
        customerPhone: b.customer.phone,
        fastingHours: Math.max(0, ...b.labTestIds.map((i) => tests.get(i)?.fastingHours ?? 0)),
        address: b.address ? { line1: b.address.line1, line2: b.address.line2, area: b.address.area, city: b.address.city, pincode: b.address.pincode, lat: b.address.lat, lng: b.address.lng } : null,
      })),
      nextCursor: null,
    };
  });
};
