import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import {
  PartnerSignupBody, OnboardingStep1, OnboardingStep2, OnboardingStep3, OnboardingStep4, OnboardingStep5, OnboardingStep6,
  ProviderBody, ScheduleBody, LeaveBody, ApplyQuery, LabTestBody, StaffInviteBody, HospitalBookingsQuery, ReasonBody, PageQuery, AddressBody,
} from '@uh/shared';
import { prisma } from '../db.js';
import { OFF_BOARD } from '../lib/statuses.js';
import { actor, requireRoles, requireHospitalId, assertHospital } from '../lib/auth.js';
import { AppError, badRequest, conflict, forbidden, notFound, unprocessable } from '../lib/errors.js';
import { IdParam, paginate, cursorArgs } from '../lib/http.js';
import { audit } from '../lib/audit.js';
import { bookingDTO, bookingInclude } from '../lib/dto.js';
import { clock } from '../lib/clock.js';
import { istDate, istDayBounds, istWeekStart } from '../lib/time.js';
import { withTx } from '../lib/effects.js';
import { refreshProviderSearch, refreshLabTestSearch, refreshHospitalSearch } from '../services/search.js';
import { invalidateSlots } from '../services/slots.js';
import { bookingsOutsideSchedule, bookingsInLeave, affectedDTO, cancelAsClinic } from '../services/affected.js';
import { transition } from '../services/transition.js';
import { statementCsv } from '../services/settlements.js';
import { bookingDetail } from './bookings.js';
import { ownsKey } from './files.js';
import { revokeAllSessions } from '../services/sessions.js';
import { deps } from '../deps.js';

const admin = requireRoles('hospital_admin');
const staffRead = requireRoles('hospital_admin', 'front_desk', 'lab_staff');

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
async function uniqueSlug(name: string) {
  const base = slugify(name) || 'hospital';
  for (let i = 0; i < 50; i++) {
    const slug = i ? `${base}-${i + 1}` : base;
    if (!(await prisma.hospital.findUnique({ where: { slug } }))) return slug;
  }
  return `${base}-${Date.now().toString(36)}`;
}

export const providerDTO = (p: any) => ({
  id: p.id, hospitalId: p.hospitalId, userId: p.userId, kind: p.kind, name: p.name, qualification: p.qualification, registrationNo: p.registrationNo,
  experienceYears: p.experienceYears, gender: p.gender, languages: p.languages, specialtyIds: p.specialtyIds, about: p.about, photoUrl: p.photoUrl,
  clinicFeePaise: p.clinicFeePaise, videoFeePaise: p.videoFeePaise, freeFollowUpDays: p.freeFollowUpDays, status: p.status, ratingAvg: p.ratingAvg, ratingCount: p.ratingCount,
});
const scheduleDTO = (s: any) => ({ id: s.id, weekday: s.weekday, start: s.start, end: s.end, mode: s.mode, slotMinutes: s.slotMinutes, perSlot: s.perSlot, branchId: s.branchId });
const labTestDTO = (t: any) => ({ id: t.id, name: t.name, code: t.code, includes: t.includes, sampleType: t.sampleType, fastingHours: t.fastingHours, priceP: t.priceP, homeCollection: t.homeCollection, tatHours: t.tatHours, active: t.active });

async function onboardingState(hospitalId: string) {
  const h = await prisma.hospital.findUniqueOrThrow({ where: { id: hospitalId }, include: { documents: true, branches: true, providers: { select: { id: true } }, labTests: { select: { id: true } } } });
  const ob = (h.onboarding ?? {}) as Record<string, unknown>;
  const has = (k: string) => h.documents.some((d) => d.kind === k && d.status !== 'rejected');
  const steps = [
    { step: 1, key: 'details', title: 'Hospital details', done: !!ob['1'] && h.branches.length > 0 },
    { step: 2, key: 'licences', title: 'Licences and registrations', done: has('clinical_establishment') || (h.type === 'lab' && has('lab_accreditation')) },
    { step: 3, key: 'doctors', title: 'Doctors', done: h.type === 'lab' ? true : h.providers.length > 0 },
    { step: 4, key: 'lab', title: 'Lab', done: !!ob['4'] },
    { step: 5, key: 'bank', title: 'Bank and GST', done: !!(h.gstin && h.pan) },
    { step: 6, key: 'agreement', title: 'Agreement', done: !!h.agreementAcceptedAt },
  ];
  return {
    hospital: { id: h.id, name: h.name, slug: h.slug, type: h.type, status: h.status, city: h.city, area: h.area, gstin: h.gstin, pan: h.pan, bankLinked: !!h.bankAccountRef, bankName: h.bankName, bankLast4: h.bankLast4, rejectReason: h.rejectReason, commissionBps: h.commissionBps },
    steps,
    drafts: (ob.drafts ?? {}) as Record<string, unknown>,
    documents: h.documents.map((d) => ({ id: d.id, kind: d.kind, fileName: d.fileName, status: d.status, expiresAt: d.expiresAt?.toISOString() ?? null, note: d.note })),
  };
}

export const hospitalRoutes: FastifyPluginAsyncZod = async (app) => {
  /** Public partner sign-up: creates a draft hospital and its admin, who then signs in by OTP. */
  app.post('/partners/signup', { config: { rateLimit: { max: 20, timeWindow: '1 minute', keyGenerator: (req: any) => `auth-ip:${req.ip}` } }, schema: { tags: ['hospital'], security: [], body: PartnerSignupBody } }, async (req, reply) => {
    const b = req.body;
    const phone = `+${b.phone.replace(/[^\d]/g, '')}`;
    const existing = await prisma.user.findUnique({ where: { phone } });
    if (existing && (existing.role !== 'customer' || existing.hospitalId)) throw conflict('phone_taken', 'This phone already belongs to a partner account');
    if (b.email && (await prisma.user.findFirst({ where: { email: b.email, NOT: { phone } } }))) throw conflict('email_taken', 'That email is used by another account');
    const h = await prisma.$transaction(async (tx) => {
      const h = await tx.hospital.create({ data: { name: b.hospitalName, slug: await uniqueSlug(b.hospitalName), type: b.type, city: b.city, area: b.area, status: 'draft', email: b.email } });
      if (existing) await tx.user.update({ where: { id: existing.id }, data: { role: 'hospital_admin', hospitalId: h.id, name: existing.name ?? b.adminName, email: existing.email ?? b.email } });
      else await tx.user.create({ data: { phone, email: b.email, name: b.adminName, role: 'hospital_admin', hospitalId: h.id, profileComplete: true } });
      return h;
    });
    await refreshHospitalSearch(h.id);
    return reply.code(201).send({ hospitalId: h.id, status: h.status, next: 'Sign in with OTP on this phone to continue onboarding' });
  });

  // ---------- Onboarding ----------
  app.get('/hospital/onboarding', { onRequest: admin, schema: { tags: ['hospital'] } }, async (req) => onboardingState(requireHospitalId(actor(req))));

  app.put('/hospital/onboarding/:step', { onRequest: admin, schema: { tags: ['hospital'], description: 'Save a step (validated). With ?draft=1 the body is stored as-is for save-for-later and returned in GET /hospital/onboarding `drafts` (bank account numbers are never stored).', params: z.object({ step: z.coerce.number().int().min(1).max(6) }), querystring: z.object({ draft: z.enum(['1', 'true', '0', 'false']).optional() }), body: z.record(z.string(), z.unknown()) } }, async (req) => {
    const a = actor(req);
    const hid = requireHospitalId(a);
    const h = await prisma.hospital.findUniqueOrThrow({ where: { id: hid } });
    if (h.status === 'in_review') throw unprocessable('in_review', 'Your application is being reviewed; changes are locked');
    const ob = { ...((h.onboarding ?? {}) as Record<string, unknown>) };
    const step = req.params.step;
    const drafts = { ...((ob.drafts ?? {}) as Record<string, unknown>) };
    if (req.query.draft === '1' || req.query.draft === 'true') {
      if (JSON.stringify(req.body).length > 20_000) throw badRequest('draft_too_large', 'Draft is too large');
      drafts[String(step)] = stripBank(req.body);
      await prisma.hospital.update({ where: { id: hid }, data: { onboarding: { ...ob, drafts } as Prisma.InputJsonValue } });
      return onboardingState(hid);
    }
    delete drafts[String(step)];
    ob.drafts = drafts;
    const parse = <T extends z.ZodTypeAny>(s: T): z.infer<T> => {
      const r = s.safeParse(req.body);
      if (!r.success) throw badRequest('validation_error', r.error.issues[0]?.message ?? 'Invalid', r.error.issues[0]?.path.join('.'));
      return r.data;
    };
    if (step === 1) {
      const d = parse(OnboardingStep1);
      await prisma.$transaction(async (tx) => {
        await tx.hospital.update({ where: { id: hid }, data: { name: d.name, type: d.type, city: d.city, area: d.area, about: d.about, phone: d.phone, email: d.email, lat: d.lat, lng: d.lng, onboarding: { ...ob, 1: true } as Prisma.InputJsonValue } });
        if (d.branch) {
          const first = await tx.branch.findFirst({ where: { hospitalId: hid } });
          const data = { name: d.branch.name, line1: d.branch.line1, line2: d.branch.line2, area: d.branch.area, city: d.branch.city, pincode: d.branch.pincode, lat: d.branch.lat ?? d.lat, lng: d.branch.lng ?? d.lng, phone: d.branch.phone };
          if (first) await tx.branch.update({ where: { id: first.id }, data });
          else await tx.branch.create({ data: { hospitalId: hid, ...data } });
        }
      });
      await refreshHospitalSearch(hid);
    } else if (step === 2) {
      const d = parse(OnboardingStep2);
      for (const doc of d.documents) if (!ownsKey(hid, doc.fileKey)) throw forbidden('That file was not uploaded by your hospital', 'out_of_scope');
      await prisma.partnerDocument.createMany({ data: d.documents.map((x) => ({ hospitalId: hid, kind: x.kind, fileKey: x.fileKey, fileName: x.fileName, expiresAt: x.expiresAt ? new Date(x.expiresAt) : null })) });
      await prisma.hospital.update({ where: { id: hid }, data: { onboarding: { ...ob, 2: true } as Prisma.InputJsonValue } });
    } else if (step === 3) {
      parse(OnboardingStep3);
      await prisma.hospital.update({ where: { id: hid }, data: { onboarding: { ...ob, 3: true } as Prisma.InputJsonValue } });
    } else if (step === 4) {
      const d = parse(OnboardingStep4);
      await prisma.hospital.update({ where: { id: hid }, data: { homePincodes: d.homePincodes, labSlotMinutes: d.labSlotMinutes, labPerSlot: d.labPerSlot, homePerSlot: d.homeCollection ? d.homePerSlot : 0, onboarding: { ...ob, 4: { offersLab: d.offersLab, homeCollection: d.homeCollection } } as Prisma.InputJsonValue } });
    } else if (step === 5) {
      const d = parse(OnboardingStep5);
      const bank: Prisma.HospitalUpdateInput = {};
      if (d.bank) {
        const admin = await prisma.user.findUniqueOrThrow({ where: { id: a.userId! } });
        let linked: { accountId: string };
        try {
          linked = await deps().gateway.upsertLinkedAccount({
            existingAccountId: h.bankAccountRef, reference: h.id, legalName: h.name, email: h.email ?? admin.email ?? `partners+${h.slug}@urbanhealth.in`,
            phone: h.phone ?? admin.phone ?? '', pan: d.pan, gstin: d.gstin, bank: d.bank,
          });
        } catch (e) {
          req.log.warn({ hospitalId: hid, err: (e as Error).message }, 'linked account failed');
          throw new AppError(502, 'bank_link_failed', 'We could not link this bank account. Check the details and try again.');
        }
        Object.assign(bank, { bankAccountRef: linked.accountId, bankName: bankNameFor(d.bank.ifsc), bankLast4: d.bank.accountNumber.slice(-4), bankLinkedAt: clock.now() });
      } else if (d.bankAccountRef) bank.bankAccountRef = d.bankAccountRef;
      await prisma.hospital.update({ where: { id: hid }, data: { gstin: d.gstin, pan: d.pan, ...bank, onboarding: { ...ob, 5: true } as Prisma.InputJsonValue } });
    } else {
      const d = parse(OnboardingStep6);
      const state = await onboardingState(hid);
      const missing = state.steps.filter((s) => s.step < 6 && !s.done).map((s) => s.title);
      if (missing.length) throw new AppError(422, 'onboarding_incomplete', `Finish these first: ${missing.join(', ')}`, undefined, { missing });
      await prisma.hospital.update({ where: { id: hid }, data: { agreementAcceptedAt: clock.now(), status: 'in_review', rejectReason: null, onboarding: { ...ob, 6: { signatoryName: d.signatoryName } } as Prisma.InputJsonValue } });
    }
    await audit(prisma, a, req, `onboarding.step${step}`, 'Hospital', hid, undefined, req.body);
    return onboardingState(hid);
  });

  app.get('/hospital/documents', { onRequest: admin, schema: { tags: ['hospital'] } }, async (req) => ({ items: (await onboardingState(requireHospitalId(actor(req)))).documents, nextCursor: null }));
  app.post('/hospital/documents', { onRequest: admin, schema: { tags: ['hospital'], body: OnboardingStep2.shape.documents.element } }, async (req, reply) => {
    const hid = requireHospitalId(actor(req));
    if (!ownsKey(hid, req.body.fileKey)) throw forbidden('That file was not uploaded by your hospital', 'out_of_scope');
    const d = await prisma.partnerDocument.create({ data: { hospitalId: hid, kind: req.body.kind, fileKey: req.body.fileKey, fileName: req.body.fileName, expiresAt: req.body.expiresAt ? new Date(req.body.expiresAt) : null } });
    return reply.code(201).send({ id: d.id, kind: d.kind, status: d.status });
  });

  app.get('/hospital/branches', { onRequest: staffRead, schema: { tags: ['hospital'] } }, async (req) => ({ items: await prisma.branch.findMany({ where: { hospitalId: requireHospitalId(actor(req)) } }), nextCursor: null }));
  app.post('/hospital/branches', { onRequest: admin, schema: { tags: ['hospital'], body: AddressBody.omit({ label: true }).extend({ name: z.string().min(1), phone: z.string().optional(), openHours: z.record(z.string(), z.array(z.tuple([z.string(), z.string()]))).optional() }) } }, async (req, reply) => {
    const b = await prisma.branch.create({ data: { hospitalId: requireHospitalId(actor(req)), ...req.body, openHours: (req.body.openHours ?? {}) as Prisma.InputJsonValue } });
    return reply.code(201).send(b);
  });

  // ---------- Dashboard ----------
  app.get('/hospital/dashboard', { onRequest: staffRead, schema: { tags: ['hospital'] } }, async (req) => {
    const hid = requireHospitalId(actor(req));
    const now = clock.now();
    const { from, to } = istDayBounds(istDate(now));
    const weekFrom = istWeekStart(now);
    const [today, byStatus, weekFees, pending, lastSettlement, h] = await Promise.all([
      prisma.booking.count({ where: { hospitalId: hid, startsAt: { gte: from, lt: to }, status: { notIn: OFF_BOARD } } }),
      prisma.booking.groupBy({ by: ['status'], where: { hospitalId: hid, startsAt: { gte: from, lt: to } }, _count: { _all: true } }),
      prisma.ledgerEntry.aggregate({ where: { hospitalId: hid, account: 'partner', kind: 'fee', at: { gte: weekFrom } }, _sum: { amountPaise: true } }),
      prisma.ledgerEntry.aggregate({ where: { hospitalId: hid, account: 'partner', settlementId: null }, _sum: { amountPaise: true } }),
      prisma.settlement.findFirst({ where: { hospitalId: hid }, orderBy: { periodFrom: 'desc' } }),
      prisma.hospital.findUniqueOrThrow({ where: { id: hid }, select: { name: true, status: true, reviewFlag: true } }),
    ]);
    const rating = await prisma.provider.aggregate({ where: { hospitalId: hid, ratingCount: { gt: 0 } }, _avg: { ratingAvg: true } });
    return {
      hospital: h,
      today: { bookings: today, byStatus: Object.fromEntries(byStatus.map((s) => [s.status, s._count._all])) },
      weekGrossPaise: weekFees._sum.amountPaise ?? 0,
      unsettledPaise: pending._sum.amountPaise ?? 0,
      lastSettlement: lastSettlement ? { id: lastSettlement.id, periodFrom: lastSettlement.periodFrom.toISOString(), netPaise: lastSettlement.netPaise, status: lastSettlement.status } : null,
      rating: rating._avg.ratingAvg ? Math.round(rating._avg.ratingAvg * 10) / 10 : null,
    };
  });

  // ---------- Providers ----------
  const ownProvider = async (hid: string, id: string) => {
    const p = await prisma.provider.findUnique({ where: { id } });
    if (!p) throw notFound('Provider');
    if (p.hospitalId !== hid) throw forbidden('This belongs to another hospital', 'out_of_scope');
    return p;
  };
  app.get('/hospital/providers', { onRequest: staffRead, schema: { tags: ['hospital'], querystring: PageQuery.extend({ q: z.string().optional(), kind: z.enum(['doctor', 'dietitian']).optional(), status: z.enum(['active', 'on_leave', 'inactive']).optional() }) } }, async (req) => {
    const hid = requireHospitalId(actor(req));
    const rows = await prisma.provider.findMany({ where: { hospitalId: hid, kind: req.query.kind, status: req.query.status, ...(req.query.q ? { name: { contains: req.query.q, mode: 'insensitive' } } : {}) }, orderBy: [{ name: 'asc' }, { id: 'asc' }], ...cursorArgs(req.query.cursor, req.query.limit) });
    const p = paginate(rows, req.query.limit);
    return { items: p.items.map(providerDTO), nextCursor: p.nextCursor };
  });
  app.post('/hospital/providers', { onRequest: admin, schema: { tags: ['hospital'], body: ProviderBody } }, async (req, reply) => {
    const a = actor(req);
    const hid = requireHospitalId(a);
    const { phone, email, ...b } = req.body;
    const specs = await prisma.specialty.count({ where: { id: { in: b.specialtyIds } } });
    if (specs !== b.specialtyIds.length) throw badRequest('unknown_specialty', 'Unknown specialty', 'specialtyIds');
    const p = await prisma.$transaction(async (tx) => {
      let userId: string | null = null;
      if (phone || email) {
        const ph = phone ? `+${phone.replace(/[^\d]/g, '')}` : undefined;
        const existing = await tx.user.findFirst({ where: { OR: [...(ph ? [{ phone: ph }] : []), ...(email ? [{ email }] : [])] } });
        if (existing && (existing.hospitalId !== hid || existing.role !== b.kind)) throw conflict('user_exists', 'That phone or email belongs to another account');
        userId = existing?.id ?? (await tx.user.create({ data: { phone: ph, email, name: b.name, role: b.kind, hospitalId: hid, profileComplete: true } })).id;
      }
      return tx.provider.create({ data: { ...b, hospitalId: hid, userId } });
    });
    await refreshProviderSearch(p.id);
    await audit(prisma, a, req, 'provider.create', 'Provider', p.id, undefined, req.body);
    return reply.code(201).send(providerDTO(p));
  });
  app.get('/hospital/providers/:id', { onRequest: staffRead, schema: { tags: ['hospital'], params: IdParam } }, async (req) => {
    const p = await ownProvider(requireHospitalId(actor(req)), req.params.id);
    const schedules = await prisma.schedule.findMany({ where: { providerId: p.id }, orderBy: [{ weekday: 'asc' }, { start: 'asc' }] });
    return { ...providerDTO(p), schedule: schedules.map(scheduleDTO) };
  });
  app.patch('/hospital/providers/:id', { onRequest: admin, schema: { tags: ['hospital'], params: IdParam, body: ProviderBody.omit({ phone: true, email: true, kind: true }).partial() } }, async (req) => {
    const a = actor(req);
    const before = await ownProvider(requireHospitalId(a), req.params.id);
    const p = await prisma.provider.update({ where: { id: before.id }, data: req.body });
    await refreshProviderSearch(p.id);
    await invalidateSlots({ providerId: p.id });
    await audit(prisma, a, req, 'provider.update', 'Provider', p.id, providerDTO(before), req.body);
    return providerDTO(p);
  });
  app.delete('/hospital/providers/:id', { onRequest: admin, schema: { tags: ['hospital'], params: IdParam } }, async (req) => {
    const p = await ownProvider(requireHospitalId(actor(req)), req.params.id);
    await prisma.provider.update({ where: { id: p.id }, data: { status: 'inactive' } });
    return { ok: true };
  });

  // ---------- Schedule ----------
  app.get('/hospital/providers/:id/schedule', { onRequest: staffRead, schema: { tags: ['hospital'], params: IdParam } }, async (req) => {
    const p = await ownProvider(requireHospitalId(actor(req)), req.params.id);
    const rows = await prisma.schedule.findMany({ where: { providerId: p.id }, orderBy: [{ weekday: 'asc' }, { start: 'asc' }] });
    const leaves = await prisma.leave.findMany({ where: { providerId: p.id, to: { gt: clock.now() } }, orderBy: { from: 'asc' } });
    return { week: rows.map(scheduleDTO), leaves: leaves.map((l) => ({ id: l.id, from: l.from.toISOString(), to: l.to.toISOString(), reason: l.reason })) };
  });
  app.put('/hospital/providers/:id/schedule', { onRequest: admin, schema: { tags: ['hospital'], params: IdParam, querystring: ApplyQuery, body: ScheduleBody } }, async (req) => {
    const a = actor(req);
    const hid = requireHospitalId(a);
    const p = await ownProvider(hid, req.params.id);
    const week = req.body.week.map((w) => ({ ...w, branchId: w.branchId ?? null }));
    const branchIds = [...new Set(week.map((w) => w.branchId).filter(Boolean))] as string[];
    if (branchIds.length && (await prisma.branch.count({ where: { id: { in: branchIds }, hospitalId: hid } })) !== branchIds.length) throw forbidden('Unknown branch', 'out_of_scope');
    for (const d of [0, 1, 2, 3, 4, 5, 6]) {
      const rows = week.filter((w) => w.weekday === d).sort((x, y) => x.start.localeCompare(y.start));
      for (let i = 1; i < rows.length; i++) if (rows[i]!.start < rows[i - 1]!.end) throw badRequest('overlapping_hours', `Hours overlap on weekday ${d}`, 'week');
    }
    const affected = await bookingsOutsideSchedule(p.id, week);
    if (affected.length && !req.query.apply) throw new AppError(409, 'affected_bookings', `${affected.length} booking(s) fall outside the new hours`, undefined, { bookings: affected.map(affectedDTO) });
    const before = await prisma.schedule.findMany({ where: { providerId: p.id } });
    await prisma.$transaction([prisma.schedule.deleteMany({ where: { providerId: p.id } }), prisma.schedule.createMany({ data: week.map((w) => ({ ...w, providerId: p.id })) })]);
    const cancelled = affected.length ? await cancelAsClinic(affected.map((b) => b.id), a, 'Doctor schedule changed') : [];
    await invalidateSlots({ providerId: p.id });
    await audit(prisma, a, req, 'schedule.replace', 'Provider', p.id, before.map(scheduleDTO), { week, cancelled });
    const rows = await prisma.schedule.findMany({ where: { providerId: p.id }, orderBy: [{ weekday: 'asc' }, { start: 'asc' }] });
    return { week: rows.map(scheduleDTO), cancelledBookingIds: cancelled };
  });

  // ---------- Leave ----------
  app.post('/hospital/providers/:id/leave', { onRequest: admin, schema: { tags: ['hospital'], params: IdParam, querystring: ApplyQuery, body: LeaveBody } }, async (req, reply) => {
    const a = actor(req);
    const p = await ownProvider(requireHospitalId(a), req.params.id);
    return reply.code(201).send(await addLeave(a, p.id, req.body, !!req.query.apply, req));
  });
  app.get('/hospital/providers/:id/leave', { onRequest: staffRead, schema: { tags: ['hospital'], description: 'Current and upcoming leave.', params: IdParam } }, async (req) => {
    const p = await ownProvider(requireHospitalId(actor(req)), req.params.id);
    const now = clock.now();
    const rows = await prisma.leave.findMany({ where: { providerId: p.id, to: { gt: now } }, orderBy: { from: 'asc' } });
    return { items: rows.map((l) => ({ id: l.id, from: l.from.toISOString(), to: l.to.toISOString(), reason: l.reason, started: l.from <= now, createdAt: l.createdAt.toISOString() })), nextCursor: null };
  });
  /** Only leave that has not started can be removed (past or running leave stays for the record). */
  app.delete('/hospital/providers/:id/leave/:leaveId', { onRequest: admin, schema: { tags: ['hospital'], params: IdParam.extend({ leaveId: z.string() }) } }, async (req) => {
    const p = await ownProvider(requireHospitalId(actor(req)), req.params.id);
    const l = await prisma.leave.findUnique({ where: { id: req.params.leaveId } });
    if (!l || l.providerId !== p.id) throw notFound('Leave');
    if (l.from <= clock.now()) throw conflict('leave_started', 'This leave has already started and cannot be removed');
    await prisma.leave.delete({ where: { id: l.id } });
    await invalidateSlots({ providerId: p.id });
    return { ok: true };
  });

  // ---------- Lab tests ----------
  const ownTest = async (hid: string, id: string) => {
    const t = await prisma.labTest.findUnique({ where: { id } });
    if (!t) throw notFound('Lab test');
    if (t.hospitalId !== hid) throw forbidden('This belongs to another hospital', 'out_of_scope');
    return t;
  };
  app.get('/hospital/lab-tests', { onRequest: staffRead, schema: { tags: ['hospital'], querystring: PageQuery.extend({ q: z.string().optional() }) } }, async (req) => {
    const hid = requireHospitalId(actor(req));
    const rows = await prisma.labTest.findMany({ where: { hospitalId: hid, ...(req.query.q ? { name: { contains: req.query.q, mode: 'insensitive' } } : {}) }, orderBy: [{ name: 'asc' }, { id: 'asc' }], ...cursorArgs(req.query.cursor, req.query.limit) });
    const p = paginate(rows, req.query.limit);
    return { items: p.items.map(labTestDTO), nextCursor: p.nextCursor };
  });
  app.post('/hospital/lab-tests', { onRequest: admin, schema: { tags: ['hospital'], body: LabTestBody } }, async (req, reply) => {
    const hid = requireHospitalId(actor(req));
    const t = await prisma.labTest.create({ data: { ...req.body, hospitalId: hid } });
    await refreshLabTestSearch(t.id);
    return reply.code(201).send(labTestDTO(t));
  });
  app.get('/hospital/lab-tests/:id', { onRequest: staffRead, schema: { tags: ['hospital'], params: IdParam } }, async (req) => labTestDTO(await ownTest(requireHospitalId(actor(req)), req.params.id)));
  app.patch('/hospital/lab-tests/:id', { onRequest: admin, schema: { tags: ['hospital'], params: IdParam, body: LabTestBody.partial() } }, async (req) => {
    const t = await ownTest(requireHospitalId(actor(req)), req.params.id);
    const u = await prisma.labTest.update({ where: { id: t.id }, data: req.body });
    await refreshLabTestSearch(u.id);
    return labTestDTO(u);
  });
  app.delete('/hospital/lab-tests/:id', { onRequest: admin, schema: { tags: ['hospital'], params: IdParam } }, async (req) => {
    const t = await ownTest(requireHospitalId(actor(req)), req.params.id);
    await prisma.labTest.update({ where: { id: t.id }, data: { active: false } });
    return { ok: true };
  });

  // ---------- Staff ----------
  const staffDTO = (u: any) => ({ id: u.id, name: u.name, phone: u.phone, email: u.email, role: u.role, status: u.status, createdAt: u.createdAt.toISOString() });
  app.get('/hospital/staff', { onRequest: admin, schema: { tags: ['hospital'], querystring: PageQuery.extend({ role: z.string().optional() }) } }, async (req) => {
    const hid = requireHospitalId(actor(req));
    const rows = await prisma.user.findMany({ where: { hospitalId: hid, ...(req.query.role ? { role: req.query.role as any } : {}) }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], ...cursorArgs(req.query.cursor, req.query.limit) });
    const p = paginate(rows, req.query.limit);
    return { items: p.items.map(staffDTO), nextCursor: p.nextCursor };
  });
  app.post('/hospital/staff', { onRequest: admin, schema: { tags: ['hospital'], body: StaffInviteBody } }, async (req, reply) => {
    const a = actor(req);
    const hid = requireHospitalId(a);
    const b = req.body;
    const phone = b.phone ? `+${b.phone.replace(/[^\d]/g, '')}` : undefined;
    const existing = await prisma.user.findFirst({ where: { OR: [...(phone ? [{ phone }] : []), ...(b.email ? [{ email: b.email }] : [])] } });
    if (existing) throw conflict('user_exists', 'That phone or email already has an account');
    if (b.providerId) {
      const p = await ownProvider(hid, b.providerId);
      if (p.userId) throw conflict('provider_linked', 'This provider already has a login');
    }
    const u = await prisma.$transaction(async (tx) => {
      const u = await tx.user.create({ data: { name: b.name, phone, email: b.email, role: b.role, hospitalId: hid, profileComplete: true } });
      if (b.providerId) await tx.provider.update({ where: { id: b.providerId }, data: { userId: u.id } });
      return u;
    });
    await audit(prisma, a, req, 'staff.invite', 'User', u.id, undefined, { role: b.role });
    return reply.code(201).send(staffDTO(u));
  });
  const setStaffStatus = (status: 'active' | 'disabled') => async (req: any) => {
    const a = actor(req);
    const hid = requireHospitalId(a);
    const u = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!u) throw notFound('User');
    if (u.hospitalId !== hid) throw forbidden('This belongs to another hospital', 'out_of_scope');
    if (u.id === a.userId) throw unprocessable('self', 'You cannot change your own access');
    const updated = await prisma.user.update({ where: { id: u.id }, data: { status } });
    if (status === 'disabled') await revokeAllSessions(u.id);
    await audit(prisma, a, req, `staff.${status === 'active' ? 'enable' : 'disable'}`, 'User', u.id, { status: u.status }, { status });
    return staffDTO(updated);
  };
  app.post('/hospital/staff/:id/disable', { onRequest: admin, schema: { tags: ['hospital'], params: IdParam } }, setStaffStatus('disabled'));
  app.post('/hospital/staff/:id/enable', { onRequest: admin, schema: { tags: ['hospital'], params: IdParam } }, setStaffStatus('active'));

  // ---------- Bookings ----------
  app.get('/hospital/bookings', { onRequest: staffRead, schema: { tags: ['hospital'], querystring: HospitalBookingsQuery } }, async (req) => {
    const hid = requireHospitalId(actor(req));
    const q = req.query;
    const where: Prisma.BookingWhereInput = {
      hospitalId: hid,
      ...(q.status ? { status: q.status } : {}),
      ...(q.type ? { type: q.type } : {}),
      ...(q.providerId ? { providerId: q.providerId } : {}),
      ...(q.date ? { startsAt: { gte: istDayBounds(q.date).from, lt: istDayBounds(q.date).to } } : {}),
      ...(q.q ? { OR: [{ code: { contains: q.q, mode: 'insensitive' } }, { patient: { name: { contains: q.q, mode: 'insensitive' } } }, { customer: { phone: { contains: q.q } } }] } : {}),
    };
    const rows = await prisma.booking.findMany({ where, include: bookingInclude, orderBy: [{ startsAt: 'desc' }, { id: 'desc' }], ...cursorArgs(q.cursor, q.limit) });
    const p = paginate(rows, q.limit);
    return { items: p.items.map((b) => bookingDTO(b, { role: actor(req).role })), nextCursor: p.nextCursor };
  });
  app.get('/hospital/bookings/:id', { onRequest: staffRead, schema: { tags: ['hospital'], params: IdParam } }, async (req) => {
    const a = actor(req);
    const b = await prisma.booking.findUnique({ where: { id: req.params.id } });
    if (!b) throw notFound('Booking');
    assertHospital(a, b.hospitalId);
    return bookingDetail(b.id, a.role);
  });
  app.post('/hospital/bookings/:id/cancel', { onRequest: requireRoles('hospital_admin', 'front_desk', 'lab_staff'), schema: { tags: ['hospital'], params: IdParam, body: ReasonBody } }, async (req) => {
    const a = actor(req);
    const b = await prisma.booking.findUnique({ where: { id: req.params.id } });
    if (!b) throw notFound('Booking');
    assertHospital(a, b.hospitalId);
    const u = await withTx((tx, fx) => transition(tx, fx, b.id, 'cancelled_by_clinic', a, { reason: req.body.reason ?? 'Cancelled by clinic' }));
    return { booking: bookingDTO(u, { role: a.role }) };
  });

  // ---------- Payouts ----------
  app.get('/hospital/payouts', { onRequest: admin, schema: { tags: ['hospital'], querystring: PageQuery } }, async (req) => {
    const hid = requireHospitalId(actor(req));
    const rows = await prisma.settlement.findMany({ where: { hospitalId: hid }, orderBy: [{ periodFrom: 'desc' }, { id: 'desc' }], ...cursorArgs(req.query.cursor, req.query.limit) });
    const p = paginate(rows, req.query.limit);
    const unsettled = await prisma.ledgerEntry.aggregate({ where: { hospitalId: hid, account: 'partner', settlementId: null }, _sum: { amountPaise: true } });
    return { unsettledPaise: unsettled._sum.amountPaise ?? 0, items: p.items.map(settlementDTO), nextCursor: p.nextCursor };
  });
  app.get('/hospital/settlements/:id/statement.csv', { onRequest: admin, schema: { tags: ['hospital'], params: IdParam } }, async (req, reply) => {
    const s = await prisma.settlement.findUnique({ where: { id: req.params.id } });
    if (!s) throw notFound('Settlement');
    assertHospital(actor(req), s.hospitalId);
    return reply.header('content-disposition', `attachment; filename="statement-${istDate(s.periodFrom)}.csv"`).type('text/csv').send(await statementCsv(s.id));
  });
};

export const settlementDTO = (s: any) => ({
  id: s.id, hospitalId: s.hospitalId, periodFrom: s.periodFrom.toISOString(), periodTo: s.periodTo.toISOString(), grossPaise: s.grossPaise, commissionPaise: s.commissionPaise,
  gstPaise: s.gstPaise, tcsPaise: s.tcsPaise, tdsPaise: s.tdsPaise, refundsPaise: s.refundsPaise, adjustmentsPaise: s.adjustmentsPaise, netPaise: s.netPaise, bookingCount: s.bookingCount,
  status: s.status, holdReason: s.holdReason, utr: s.utr, paidAt: s.paidAt?.toISOString() ?? null, ...(s.hospital ? { hospital: { id: s.hospital.id, name: s.hospital.name } } : {}),
  hospitalName: s.hospital?.name ?? null, bookings: s.bookingCount, transferId: s.transferId, approvedBy: s.approvedBy, createdAt: s.createdAt.toISOString(),
  clinicCollections: s.clinicCollections ?? {}, gstin: s.gstin ?? '', pan: s.pan ?? '', taxablePaise: s.taxablePaise, taxableRefundsPaise: s.taxableRefundsPaise, invoiceNo: s.invoiceNo ?? '',
});

/** Leave for a provider. Without apply, affected bookings come back as 409; with apply they are cancelled as clinic cancellations. */
export async function addLeave(a: ReturnType<typeof actor>, providerId: string, body: { from: string; to: string; reason?: string }, apply: boolean, req: any) {
  const from = new Date(body.from);
  const to = new Date(body.to);
  const affected = await bookingsInLeave(providerId, from, to);
  if (affected.length && !apply) throw new AppError(409, 'affected_bookings', `${affected.length} booking(s) fall in this leave`, undefined, { bookings: affected.map(affectedDTO) });
  const leave = await prisma.leave.create({ data: { providerId, from, to, reason: body.reason } });
  const cancelled = affected.length ? await cancelAsClinic(affected.map((b) => b.id), a, `Doctor on leave${body.reason ? `: ${body.reason}` : ''}`) : [];
  await invalidateSlots({ providerId });
  await audit(prisma, a, req, 'leave.create', 'Provider', providerId, undefined, { from: body.from, to: body.to, cancelled });
  return { id: leave.id, from: leave.from.toISOString(), to: leave.to.toISOString(), reason: leave.reason, cancelledBookingIds: cancelled };
}

/** Drafts never keep a bank account number; only its last 4 digits, so the form can show "ending 1234". */
function stripBank(body: Record<string, unknown>) {
  const b = JSON.parse(JSON.stringify(body)) as Record<string, any>;
  if (b.bank && typeof b.bank === 'object') {
    const num = String(b.bank.accountNumber ?? '');
    delete b.bank.accountNumber;
    if (num) b.bank.accountLast4 = num.replace(/\D/g, '').slice(-4);
  }
  for (const k of Object.keys(b)) if (/account.?number/i.test(k)) delete b[k];
  return b;
}

const BANKS: Record<string, string> = {
  HDFC: 'HDFC Bank', ICIC: 'ICICI Bank', SBIN: 'State Bank of India', UTIB: 'Axis Bank', KKBK: 'Kotak Mahindra Bank', FDRL: 'Federal Bank',
  SIBL: 'South Indian Bank', CNRB: 'Canara Bank', BARB: 'Bank of Baroda', PUNB: 'Punjab National Bank', IDIB: 'Indian Bank', UBIN: 'Union Bank of India',
  YESB: 'Yes Bank', IDFB: 'IDFC FIRST Bank', INDB: 'IndusInd Bank', KARB: 'Karnataka Bank', CSBK: 'CSB Bank', ESAF: 'ESAF Small Finance Bank',
};
export const bankNameFor = (ifsc: string) => BANKS[ifsc.slice(0, 4)] ?? `${ifsc.slice(0, 4)} bank`;
