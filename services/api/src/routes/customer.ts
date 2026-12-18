import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  PatientBody, AddressBody, SearchQuery, ProviderSlotsQuery, LabSlotsQuery, SlotDTO, DeviceBody, NotificationsReadBody, PageQuery,
  DietPreferenceBody, DietVideosQuery, ReportsQuery,
} from '@uh/shared';
import { prisma } from '../db.js';
import { deps } from '../deps.js';
import { authenticate, actor, requireRoles, isUh } from '../lib/auth.js';
import { notFound, forbidden } from '../lib/errors.js';
import { IdParam, paginate, cursorArgs } from '../lib/http.js';
import { bookingDTO, bookingInclude } from '../lib/dto.js';
import { search } from '../services/search.js';
import { providerSlots, labSlots, nextSlots } from '../services/slots.js';
import { clock } from '../lib/clock.js';
import { ACTIVE, UNDER_WAY } from '../lib/statuses.js';
import { audit } from '../lib/audit.js';

const customer = requireRoles('customer');
const PatientDTO = z.object({ id: z.string(), name: z.string(), relation: z.string(), gender: z.string().nullable(), dob: z.string().nullable(), bloodGroup: z.string().nullable() });
const patientDTO = (p: any) => ({ id: p.id, name: p.name, relation: p.relation, gender: p.gender, dob: p.dob ? p.dob.toISOString().slice(0, 10) : null, bloodGroup: p.bloodGroup });
const AddressDTO = AddressBody.extend({ id: z.string(), line2: z.string().nullable().optional(), lat: z.number().nullable().optional(), lng: z.number().nullable().optional() });
const addressDTO = (a: any) => ({ id: a.id, label: a.label, line1: a.line1, line2: a.line2, area: a.area, city: a.city, pincode: a.pincode, lat: a.lat, lng: a.lng });

export const customerRoutes: FastifyPluginAsyncZod = async (app) => {
  // ---------- Family members ----------
  app.get('/patients', { onRequest: customer, schema: { tags: ['customer'], response: { 200: z.object({ items: z.array(PatientDTO), nextCursor: z.null() }) } } }, async (req) => {
    const rows = await prisma.patient.findMany({ where: { ownerUserId: actor(req).userId!, deletedAt: null }, orderBy: { createdAt: 'asc' } });
    return { items: rows.map(patientDTO), nextCursor: null };
  });
  app.post('/patients', { onRequest: customer, schema: { tags: ['customer'], body: PatientBody, response: { 201: PatientDTO } } }, async (req, reply) => {
    const a = actor(req);
    if (req.body.relation === 'self') {
      const self = await prisma.patient.findFirst({ where: { ownerUserId: a.userId!, relation: 'self', deletedAt: null } });
      if (self) throw forbidden('You already have a self profile; edit it instead', 'self_exists');
    }
    const p = await prisma.patient.create({ data: { ownerUserId: a.userId!, ...req.body, dob: req.body.dob ? new Date(req.body.dob) : null } });
    return reply.code(201).send(patientDTO(p));
  });
  const ownPatient = async (userId: string, id: string) => {
    const p = await prisma.patient.findUnique({ where: { id } });
    if (!p || p.ownerUserId !== userId || p.deletedAt) throw notFound('Patient');
    return p;
  };
  app.patch('/patients/:id', { onRequest: customer, schema: { tags: ['customer'], params: IdParam, body: PatientBody.partial(), response: { 200: PatientDTO } } }, async (req) => {
    await ownPatient(actor(req).userId!, req.params.id);
    const p = await prisma.patient.update({ where: { id: req.params.id }, data: { ...req.body, dob: req.body.dob ? new Date(req.body.dob) : undefined } });
    return patientDTO(p);
  });
  app.delete('/patients/:id', { onRequest: customer, schema: { tags: ['customer'], params: IdParam } }, async (req) => {
    const p = await ownPatient(actor(req).userId!, req.params.id);
    if (p.relation === 'self') throw forbidden('The self profile cannot be removed', 'self_profile');
    await prisma.patient.update({ where: { id: p.id }, data: { deletedAt: clock.now() } });
    return { ok: true };
  });

  // ---------- Addresses ----------
  app.get('/addresses', { onRequest: customer, schema: { tags: ['customer'], response: { 200: z.object({ items: z.array(AddressDTO), nextCursor: z.null() }) } } }, async (req) => {
    const rows = await prisma.address.findMany({ where: { userId: actor(req).userId!, deletedAt: null }, orderBy: { createdAt: 'asc' } });
    return { items: rows.map(addressDTO), nextCursor: null };
  });
  app.post('/addresses', { onRequest: customer, schema: { tags: ['customer'], body: AddressBody, response: { 201: AddressDTO } } }, async (req, reply) => {
    const a = await prisma.address.create({ data: { userId: actor(req).userId!, ...req.body } });
    return reply.code(201).send(addressDTO(a));
  });
  const ownAddress = async (userId: string, id: string) => {
    const a = await prisma.address.findUnique({ where: { id } });
    if (!a || a.userId !== userId || a.deletedAt) throw notFound('Address');
    return a;
  };
  app.patch('/addresses/:id', { onRequest: customer, schema: { tags: ['customer'], params: IdParam, body: AddressBody.partial(), response: { 200: AddressDTO } } }, async (req) => {
    await ownAddress(actor(req).userId!, req.params.id);
    return addressDTO(await prisma.address.update({ where: { id: req.params.id }, data: req.body }));
  });
  app.delete('/addresses/:id', { onRequest: customer, schema: { tags: ['customer'], params: IdParam } }, async (req) => {
    await ownAddress(actor(req).userId!, req.params.id);
    await prisma.address.update({ where: { id: req.params.id }, data: { deletedAt: clock.now() } });
    return { ok: true };
  });

  // ---------- Hospital access to my family list (granted by desk consent OTP) ----------
  app.get('/me/hospital-access', { onRequest: customer, schema: { tags: ['me'], description: 'Hospitals whose front desk may see and add to your family list.' } }, async (req) => {
    const rows = await prisma.hospitalPatientAccess.findMany({ where: { customerUserId: actor(req).userId!, OR: [{ expiresAt: null }, { expiresAt: { gt: clock.now() } }] }, orderBy: { createdAt: 'desc' } });
    const hs = new Map((await prisma.hospital.findMany({ where: { id: { in: rows.map((r) => r.hospitalId) } }, select: { id: true, name: true, area: true, city: true } })).map((h) => [h.id, h]));
    return { items: rows.map((r) => ({ id: r.id, hospital: hs.get(r.hospitalId) ?? { id: r.hospitalId, name: 'Unknown', area: '', city: '' }, grantedAt: r.createdAt.toISOString(), expiresAt: r.expiresAt?.toISOString() ?? null })), nextCursor: null };
  });
  app.delete('/me/hospital-access/:id', { onRequest: customer, schema: { tags: ['me'], params: IdParam, description: 'Revoke at once; the desk goes back to masked name + own bookings only.' } }, async (req) => {
    const a = actor(req);
    const g = await prisma.hospitalPatientAccess.findUnique({ where: { id: req.params.id } });
    if (!g || g.customerUserId !== a.userId) throw notFound('Access');
    await prisma.hospitalPatientAccess.delete({ where: { id: g.id } });
    await audit(prisma, a, req, 'patient_access.revoke', 'User', a.userId, { hospitalId: g.hospitalId, grantedAt: g.createdAt }, { revoked: true });
    return { ok: true };
  });

  // ---------- Home ----------
  app.get('/home', { onRequest: customer, schema: { tags: ['customer'] } }, async (req) => {
    const a = actor(req);
    const [user, upcoming, specialties, pref, unread] = await Promise.all([
      prisma.user.findUniqueOrThrow({ where: { id: a.userId! } }),
      prisma.booking.findFirst({
        // Active per the shared state machine; past its slot only while already under way (e.g. collector arrived late, sample processing).
        where: { customerId: a.userId!, status: { in: ACTIVE }, OR: [{ endsAt: { gte: clock.now() } }, { status: { in: UNDER_WAY } }] },
        orderBy: { startsAt: 'asc' }, include: bookingInclude,
      }),
      prisma.specialty.findMany({ orderBy: { name: 'asc' }, take: 8 }),
      prisma.dietPreference.findUnique({ where: { userId: a.userId! } }),
      prisma.notification.count({ where: { userId: a.userId!, channel: 'inapp', readAt: null } }),
    ]);
    const video = await prisma.dietVideo.findFirst({ where: { published: true, ...(pref ? { dietTags: { has: pref.type } } : {}) }, orderBy: { createdAt: 'desc' } });
    return {
      greetingName: user.name,
      upcoming: upcoming ? bookingDTO(upcoming, { role: 'customer' }) : null,
      quickActions: [
        { key: 'book_doctor', label: 'Book a doctor', route: '/search?type=doctor' },
        { key: 'video_consult', label: 'Video consult', route: '/search?type=doctor&mode=video' },
        { key: 'lab_test', label: 'Book a lab test', route: '/search?type=lab' },
        { key: 'dietitian', label: 'Talk to a dietitian', route: '/search?type=diet' },
      ],
      specialties: specialties.map((s) => ({ id: s.id, name: s.name, slug: s.slug, icon: s.icon })),
      dietCard: { hasPreferences: !!pref, goal: pref?.goal ?? null, video: video ? { id: video.id, title: video.title, youtubeId: video.youtubeId, durationSec: video.durationSec } : null },
      unreadNotifications: unread,
    };
  });

  // ---------- Search & discovery (public) ----------
  app.get('/search', { schema: { tags: ['search'], security: [], querystring: SearchQuery } }, async (req) => search(req.query));
  app.get('/specialties', { schema: { tags: ['search'], security: [] } }, async () => {
    const rows = await prisma.specialty.findMany({ orderBy: { name: 'asc' } });
    return { items: rows.map((s) => ({ id: s.id, name: s.name, slug: s.slug, icon: s.icon })), nextCursor: null };
  });
  app.get('/providers/:id', { schema: { tags: ['search'], security: [], params: IdParam } }, async (req) => {
    const p = await prisma.provider.findUnique({ where: { id: req.params.id }, include: { hospital: { include: { branches: true } }, schedules: true } });
    if (!p || p.status === 'inactive' || p.hospital.status !== 'live') throw notFound('Provider');
    const [specs, reviews, next] = await Promise.all([
      prisma.specialty.findMany({ where: { id: { in: p.specialtyIds } } }),
      prisma.review.findMany({ where: { hidden: false, booking: { providerId: p.id } }, orderBy: { createdAt: 'desc' }, take: 5, include: { booking: { select: { patient: { select: { name: true } } } } } }),
      nextSlots([p.id]),
    ]);
    return {
      id: p.id, kind: p.kind, name: p.name, qualification: p.qualification, registrationNo: p.registrationNo, experienceYears: p.experienceYears,
      gender: p.gender, languages: p.languages, about: p.about, photoUrl: p.photoUrl, clinicFeePaise: p.clinicFeePaise, videoFeePaise: p.videoFeePaise,
      freeFollowUpDays: p.freeFollowUpDays, status: p.status, rating: p.ratingCount ? p.ratingAvg : null, ratingCount: p.ratingCount,
      specialties: specs.map((s) => ({ id: s.id, name: s.name, slug: s.slug })),
      modes: [...new Set(p.schedules.map((s) => s.mode))],
      nextSlotAt: next.get(p.id) ?? null,
      hospital: { id: p.hospital.id, name: p.hospital.name, area: p.hospital.area, city: p.hospital.city, lat: p.hospital.lat, lng: p.hospital.lng,
        branches: p.hospital.branches.map((b) => ({ id: b.id, name: b.name, line1: b.line1, area: b.area, city: b.city, pincode: b.pincode, lat: b.lat, lng: b.lng, phone: b.phone })) },
      reviews: reviews.map((r) => ({ rating: r.rating, text: r.text, by: r.booking.patient.name.split(' ')[0], at: r.createdAt.toISOString() })),
    };
  });
  app.get('/providers/:id/slots', { schema: { tags: ['search'], security: [], params: IdParam, querystring: ProviderSlotsQuery, response: { 200: z.object({ date: z.string(), slots: z.array(SlotDTO) }) } } }, async (req) => {
    const p = await prisma.provider.findUnique({ where: { id: req.params.id } });
    if (!p || p.status === 'inactive') throw notFound('Provider');
    return { date: req.query.date, slots: await providerSlots(p.id, req.query.date, req.query.mode) };
  });
  app.get('/labs/tests', { schema: { tags: ['search'], security: [], querystring: z.object({ q: z.string().max(80).optional(), hospitalId: z.string().optional(), homeCollection: z.coerce.boolean().optional() }).merge(PageQuery) } }, async (req) => {
    if (req.query.q) {
      const r = await search({ q: req.query.q, type: 'lab', limit: req.query.limit, cursor: req.query.cursor });
      return { items: r.items.filter((i) => !req.query.hospitalId || (i.hospital as any).id === req.query.hospitalId), nextCursor: r.nextCursor };
    }
    const rows = await prisma.labTest.findMany({
      where: { active: true, hospital: { status: 'live' }, hospitalId: req.query.hospitalId, ...(req.query.homeCollection ? { homeCollection: true } : {}) },
      include: { hospital: { select: { id: true, name: true, area: true, city: true } } }, orderBy: [{ name: 'asc' }, { id: 'asc' }], ...cursorArgs(req.query.cursor, req.query.limit),
    });
    const page = paginate(rows, req.query.limit);
    return { items: page.items.map((t) => ({ kind: 'lab_test', id: t.id, name: t.name, code: t.code, includes: t.includes, sampleType: t.sampleType, fastingHours: t.fastingHours, feePaise: t.priceP, homeCollection: t.homeCollection, tatHours: t.tatHours, hospital: t.hospital })), nextCursor: page.nextCursor };
  });
  app.get('/labs/tests/:id', { schema: { tags: ['search'], security: [], params: IdParam } }, async (req) => {
    const t = await prisma.labTest.findUnique({ where: { id: req.params.id }, include: { hospital: { select: { id: true, name: true, area: true, city: true, status: true, homePincodes: true } } } });
    if (!t || !t.active || t.hospital.status !== 'live') throw notFound('Lab test');
    return { id: t.id, name: t.name, code: t.code, includes: t.includes, sampleType: t.sampleType, fastingHours: t.fastingHours, feePaise: t.priceP, homeCollection: t.homeCollection, tatHours: t.tatHours, hospital: t.hospital };
  });
  app.get('/labs/tests/:id/slots', { schema: { tags: ['search'], security: [], params: IdParam, querystring: LabSlotsQuery, response: { 200: z.object({ date: z.string(), served: z.boolean(), slots: z.array(SlotDTO) }) } } }, async (req) => {
    const t = await prisma.labTest.findUnique({ where: { id: req.params.id }, include: { hospital: true } });
    if (!t || !t.active || t.hospital.status !== 'live') throw notFound('Lab test');
    if (req.query.mode === 'home') {
      const served = t.homeCollection && (!req.query.pincode || !t.hospital.homePincodes.length || t.hospital.homePincodes.includes(req.query.pincode));
      if (!served) return { date: req.query.date, served: false, slots: [] };
    }
    return { date: req.query.date, served: true, slots: await labSlots(t.hospitalId, req.query.date, req.query.mode) };
  });

  // ---------- Reports & prescriptions ----------
  const canSeePatient = async (a: ReturnType<typeof actor>, patientId: string) => {
    const p = await prisma.patient.findUnique({ where: { id: patientId } });
    if (!p) throw notFound('Patient');
    if (a.role === 'customer' && p.ownerUserId !== a.userId) throw notFound('Patient');
    return p;
  };
  app.get('/reports', { onRequest: customer, schema: { tags: ['customer'], querystring: ReportsQuery } }, async (req) => {
    const a = actor(req);
    const patients = req.query.patientId ? [await canSeePatient(a, req.query.patientId)] : await prisma.patient.findMany({ where: { ownerUserId: a.userId!, deletedAt: null } });
    const ids = patients.map((p) => p.id);
    const [labs, rx, diet] = await Promise.all([
      prisma.labReport.findMany({ where: { patientId: { in: ids }, status: 'ready' }, include: { booking: { select: { code: true, labTestIds: true, startsAt: true, hospital: { select: { name: true } } } } } }),
      prisma.prescription.findMany({ where: { patientId: { in: ids } }, include: { provider: { select: { name: true } }, booking: { select: { code: true, startsAt: true } } } }),
      prisma.dietPlan.findMany({ where: { patientId: { in: ids } }, include: { provider: { select: { name: true } }, booking: { select: { code: true, startsAt: true } } } }),
    ]);
    const testNames = new Map((await prisma.labTest.findMany({ where: { id: { in: labs.flatMap((l) => l.booking.labTestIds) } }, select: { id: true, name: true } })).map((t) => [t.id, t.name]));
    const items = [
      ...labs.map((l) => ({ id: l.id, kind: 'lab_report' as const, patientId: l.patientId, title: l.booking.labTestIds.map((i) => testNames.get(i)).filter(Boolean).join(', ') || 'Lab report', source: l.booking.hospital.name, bookingCode: l.booking.code, date: (l.releasedAt ?? l.createdAt).toISOString(), summary: l.summary, hasFile: !!l.fileKey })),
      ...rx.map((r) => ({ id: r.id, kind: 'prescription' as const, patientId: r.patientId, title: r.diagnosis, source: r.provider.name, bookingCode: r.booking.code, date: r.signedAt.toISOString(), summary: { medicines: (r.medicines as unknown[]).length, followUpInDays: r.followUpInDays }, hasFile: !!r.pdfKey })),
      ...diet.map((d) => ({ id: d.id, kind: 'diet_plan' as const, patientId: d.patientId, title: d.goals, source: d.provider.name, bookingCode: d.booking.code, date: d.createdAt.toISOString(), summary: { videos: d.videoIds.length }, hasFile: !!d.pdfKey })),
    ].sort((x, y) => y.date.localeCompare(x.date));
    return { items, nextCursor: null };
  });
  app.get('/reports/:id/file', { onRequest: authenticate, schema: { tags: ['customer'], params: IdParam, response: { 200: z.object({ url: z.string(), expiresInSec: z.number() }) } } }, async (req) => {
    const a = actor(req);
    const id = req.params.id;
    const [lab, rx, diet] = await Promise.all([
      prisma.labReport.findUnique({ where: { id }, include: { booking: true } }),
      prisma.prescription.findUnique({ where: { id }, include: { booking: true } }),
      prisma.dietPlan.findUnique({ where: { id }, include: { booking: true } }),
    ]);
    const doc = lab ?? rx ?? diet;
    if (!doc) throw notFound('Report');
    const key = lab ? lab.fileKey : rx ? rx.pdfKey : diet!.pdfKey;
    const b = doc.booking;
    const allowed = (a.role === 'customer' && b.customerId === a.userId) || isUh(a.role) || (a.hospitalId && a.hospitalId === b.hospitalId && ['hospital_admin', 'lab_staff', 'doctor', 'dietitian'].includes(a.role));
    if (!allowed) throw notFound('Report');
    if (lab && lab.status !== 'ready' && a.role === 'customer') throw notFound('Report');
    if (!key) throw notFound('Report file');
    return { url: await deps().storage.signedGetUrl(key), expiresInSec: 300 };
  });
  app.get('/prescriptions/:id', { onRequest: authenticate, schema: { tags: ['customer'], params: IdParam } }, async (req) => {
    const a = actor(req);
    const r = await prisma.prescription.findUnique({ where: { id: req.params.id }, include: { booking: true, provider: { include: { hospital: true } }, patient: true } });
    if (!r) throw notFound('Prescription');
    const ok = (a.role === 'customer' && r.booking.customerId === a.userId) || isUh(a.role) || (a.hospitalId === r.booking.hospitalId && ['hospital_admin', 'doctor', 'dietitian', 'front_desk'].includes(a.role));
    if (!ok) throw notFound('Prescription');
    return {
      id: r.id, bookingId: r.bookingId, bookingCode: r.booking.code, diagnosis: r.diagnosis, medicines: r.medicines, advice: r.advice, tests: r.tests,
      followUpInDays: r.followUpInDays, signedAt: r.signedAt.toISOString(), hasPdf: !!r.pdfKey,
      provider: { id: r.provider.id, name: r.provider.name, qualification: r.provider.qualification, registrationNo: r.provider.registrationNo },
      hospital: { id: r.provider.hospital.id, name: r.provider.hospital.name, area: r.provider.hospital.area, city: r.provider.hospital.city },
      patient: { id: r.patient.id, name: r.patient.name, gender: r.patient.gender, dob: r.patient.dob?.toISOString().slice(0, 10) ?? null },
    };
  });

  // ---------- Notifications & devices ----------
  app.get('/notifications', { onRequest: authenticate, schema: { tags: ['me'], querystring: PageQuery } }, async (req) => {
    const rows = await prisma.notification.findMany({ where: { userId: actor(req).userId!, channel: 'inapp' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], ...cursorArgs(req.query.cursor, req.query.limit) });
    const page = paginate(rows, req.query.limit);
    const unread = await prisma.notification.count({ where: { userId: actor(req).userId!, channel: 'inapp', readAt: null } });
    return { items: page.items.map((n) => ({ id: n.id, kind: n.kind, title: n.title, body: n.body, data: n.data, readAt: n.readAt?.toISOString() ?? null, createdAt: n.createdAt.toISOString() })), nextCursor: page.nextCursor, unread };
  });
  app.post('/notifications/read', { onRequest: authenticate, schema: { tags: ['me'], body: NotificationsReadBody } }, async (req) => {
    const r = await prisma.notification.updateMany({ where: { userId: actor(req).userId!, readAt: null, ...(req.body.all ? {} : { id: { in: req.body.ids ?? [] } }) }, data: { readAt: clock.now() } });
    return { ok: true, updated: r.count };
  });
  app.post('/devices', { onRequest: authenticate, schema: { tags: ['me'], body: DeviceBody } }, async (req) => {
    const a = actor(req);
    await prisma.deviceToken.upsert({ where: { expoToken: req.body.expoToken }, create: { userId: a.userId!, expoToken: req.body.expoToken, platform: req.body.platform }, update: { userId: a.userId!, platform: req.body.platform } });
    return { ok: true };
  });
  app.delete('/devices/:token', { onRequest: authenticate, schema: { tags: ['me'], params: z.object({ token: z.string() }) } }, async (req) => {
    await prisma.deviceToken.deleteMany({ where: { expoToken: req.params.token, userId: actor(req).userId! } });
    return { ok: true };
  });

  // ---------- Diet ----------
  const prefDTO = (p: any) => (p ? { goal: p.goal, type: p.type, region: p.region, allergies: p.allergies, mealsPerDay: p.mealsPerDay } : null);
  app.get('/diet/preferences', { onRequest: customer, schema: { tags: ['diet'] } }, async (req) => ({ preferences: prefDTO(await prisma.dietPreference.findUnique({ where: { userId: actor(req).userId! } })) }));
  app.put('/diet/preferences', { onRequest: customer, schema: { tags: ['diet'], body: DietPreferenceBody } }, async (req) => {
    const p = await prisma.dietPreference.upsert({ where: { userId: actor(req).userId! }, create: { userId: actor(req).userId!, ...req.body }, update: req.body });
    return { preferences: prefDTO(p) };
  });
  app.get('/diet/plan', { onRequest: customer, schema: { tags: ['diet'], querystring: z.object({ patientId: z.string().optional() }) } }, async (req) => {
    const a = actor(req);
    const plan = await prisma.dietPlan.findFirst({
      where: { booking: { customerId: a.userId! }, ...(req.query.patientId ? { patientId: req.query.patientId } : {}) },
      orderBy: { createdAt: 'desc' }, include: { provider: { select: { id: true, name: true, photoUrl: true } }, booking: { select: { code: true } } },
    });
    if (!plan) return { plan: null };
    const videos = await prisma.dietVideo.findMany({ where: { id: { in: plan.videoIds }, published: true } });
    return { plan: { id: plan.id, patientId: plan.patientId, bookingCode: plan.booking.code, goals: plan.goals, weekPlan: plan.weekPlan, provider: plan.provider, createdAt: plan.createdAt.toISOString(), hasPdf: !!plan.pdfKey, videos: videos.map(videoDTO) } };
  });
  app.get('/diet/videos', { schema: { tags: ['diet'], security: [], querystring: DietVideosQuery } }, async (req) => {
    const q = req.query.q?.trim();
    const rows = await prisma.dietVideo.findMany({
      where: {
        published: true,
        ...(req.query.tag ? { dietTags: { has: req.query.tag } } : {}),
        ...(req.query.region ? { region: { equals: req.query.region, mode: 'insensitive' } } : {}),
        ...(q ? { OR: [{ title: { contains: q, mode: 'insensitive' } }, { dishName: { contains: q, mode: 'insensitive' } }, { region: { contains: q, mode: 'insensitive' } }] } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], ...cursorArgs(req.query.cursor, req.query.limit),
    });
    const page = paginate(rows, req.query.limit);
    return { items: page.items.map(videoDTO), nextCursor: page.nextCursor };
  });
  app.get('/diet/videos/:id', { schema: { tags: ['diet'], security: [], params: IdParam } }, async (req) => {
    const v = await prisma.dietVideo.findUnique({ where: { id: req.params.id } });
    if (!v || !v.published) throw notFound('Video');
    return videoDTO(v);
  });
};

export const videoDTO = (v: any) => ({ id: v.id, title: v.title, dishName: v.dishName, region: v.region, dietTags: v.dietTags, youtubeId: v.youtubeId, youtubeUrl: `https://www.youtube.com/watch?v=${v.youtubeId}`, thumbnailUrl: `https://i.ytimg.com/vi/${v.youtubeId}/hqdefault.jpg`, durationSec: v.durationSec, steps: v.steps, published: v.published });
