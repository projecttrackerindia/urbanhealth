import { Prisma } from '@prisma/client';
import { prisma } from '../db.js';
import { clock } from '../lib/clock.js';
import { istDate } from '../lib/time.js';
import { nextSlots } from './slots.js';

/** Keep the denormalised search text in sync (feeds the generated tsvector + trigram indexes). */
export async function refreshProviderSearch(providerId: string) {
  const p = await prisma.provider.findUnique({ where: { id: providerId }, include: { hospital: true } });
  if (!p) return;
  const specs = await prisma.specialty.findMany({ where: { id: { in: p.specialtyIds } } });
  const text = [p.name, p.qualification, ...specs.map((s) => s.name), p.hospital.name, p.hospital.area, p.hospital.city, p.kind === 'dietitian' ? 'dietitian nutritionist diet' : 'doctor']
    .join(' ').toLowerCase();
  await prisma.provider.update({ where: { id: providerId }, data: { searchText: text } });
}

export async function refreshLabTestSearch(id: string) {
  const t = await prisma.labTest.findUnique({ where: { id }, include: { hospital: true } });
  if (!t) return;
  await prisma.labTest.update({ where: { id }, data: { searchText: [t.name, t.code, ...t.includes, t.sampleType, t.hospital.name].join(' ').toLowerCase() } });
}

export async function refreshHospitalSearch(id: string) {
  const h = await prisma.hospital.findUnique({ where: { id }, include: { providers: { select: { id: true } }, labTests: { select: { id: true } } } });
  if (!h) return;
  await prisma.hospital.update({ where: { id }, data: { searchText: [h.name, h.area, h.city, h.type].join(' ').toLowerCase() } });
  for (const p of h.providers) await refreshProviderSearch(p.id);
  for (const t of h.labTests) await refreshLabTestSearch(t.id);
}

export type SearchParams = {
  q?: string;
  type: 'doctor' | 'lab' | 'diet' | 'all';
  lat?: number;
  lng?: number;
  specialty?: string;
  mode?: 'clinic' | 'video';
  gender?: 'male' | 'female' | 'other';
  language?: string;
  feeMax?: number;
  availableToday?: boolean;
  sort?: 'relevance' | 'distance' | 'next_slot' | 'rating' | 'fee';
  city?: string;
  cursor?: string;
  limit: number;
};

function tsQuery(q: string) {
  const toks = q.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 0).slice(0, 6);
  return toks.length ? toks.map((t) => `${t}:*`).join(' & ') : null;
}

const haversine = (lat: number, lng: number) => Prisma.sql`(6371 * 2 * asin(sqrt(power(sin(radians(h.lat - ${lat}) / 2), 2) + cos(radians(${lat})) * cos(radians(h.lat)) * power(sin(radians(h.lng - ${lng}) / 2), 2))))`;

type Hit = {
  kind: 'doctor' | 'dietitian' | 'lab_test';
  id: string;
  rank: number;
  distanceKm: number | null;
  nextSlotAt: string | null;
  rating: number | null;
  feePaise: number;
  [k: string]: unknown;
};

/** Search (CONTRACT §4): rank by text, then distance (Haversine), then next free slot, then rating. */
export async function search(p: SearchParams) {
  const q = (p.q ?? '').trim().slice(0, 80);
  const tq = q ? tsQuery(q) : null;
  const geo = p.lat !== undefined && p.lng !== undefined;
  const hits: Hit[] = [];

  if (p.type !== 'lab') {
    const kinds = p.type === 'doctor' ? ['doctor'] : p.type === 'diet' ? ['dietitian'] : ['doctor', 'dietitian'];
    const conds: Prisma.Sql[] = [Prisma.sql`h.status = 'live'`, Prisma.sql`pr.status <> 'inactive'`, Prisma.sql`pr.kind::text = ANY(${kinds})`];
    if (q) conds.push(Prisma.sql`(${tq ? Prisma.sql`pr."searchVector" @@ to_tsquery('simple', ${tq}) OR ` : Prisma.empty} word_similarity(${q.toLowerCase()}, pr."searchText") > 0.35)`);
    if (p.specialty) conds.push(Prisma.sql`EXISTS (SELECT 1 FROM "Specialty" s WHERE (s.slug = ${p.specialty} OR s.id = ${p.specialty}) AND s.id = ANY(pr."specialtyIds"))`);
    if (p.mode) conds.push(Prisma.sql`EXISTS (SELECT 1 FROM "Schedule" sc WHERE sc."providerId" = pr.id AND sc.mode::text = ${p.mode})`);
    if (p.gender) conds.push(Prisma.sql`pr.gender::text = ${p.gender}`);
    if (p.language) conds.push(Prisma.sql`${p.language} = ANY(pr.languages)`);
    if (p.city) conds.push(Prisma.sql`lower(h.city) = ${p.city.toLowerCase()}`);
    if (p.feeMax !== undefined) {
      conds.push(p.mode === 'video' ? Prisma.sql`pr."videoFeePaise" <= ${p.feeMax}` : p.mode === 'clinic' ? Prisma.sql`pr."clinicFeePaise" <= ${p.feeMax}` : Prisma.sql`LEAST(pr."clinicFeePaise", pr."videoFeePaise") <= ${p.feeMax}`);
    }
    const rank = q
      ? Prisma.sql`(${tq ? Prisma.sql`ts_rank(pr."searchVector", to_tsquery('simple', ${tq})) + ` : Prisma.empty} word_similarity(${q.toLowerCase()}, pr."searchText") + similarity(${q.toLowerCase()}, lower(pr.name)))`
      : Prisma.sql`0`;
    const rows = await prisma.$queryRaw<any[]>`
      SELECT pr.id, pr.kind::text AS kind, pr.name, pr.qualification, pr."experienceYears", pr.gender::text AS gender, pr.languages, pr."specialtyIds",
             pr."photoUrl", pr."clinicFeePaise", pr."videoFeePaise", pr."ratingAvg", pr."ratingCount",
             h.id AS "hospitalId", h.name AS "hospitalName", h.area, h.city,
             ${rank}::float8 AS rank,
             ${geo ? haversine(p.lat!, p.lng!) : Prisma.sql`NULL`}::float8 AS "distanceKm",
             ARRAY(SELECT DISTINCT sc.mode::text FROM "Schedule" sc WHERE sc."providerId" = pr.id) AS modes
      FROM "Provider" pr JOIN "Hospital" h ON h.id = pr."hospitalId"
      WHERE ${Prisma.join(conds, ' AND ')}
      ORDER BY rank DESC, pr."ratingAvg" DESC
      LIMIT 200`;
    const next = await nextSlots(rows.map((r) => r.id), 7, p.mode);
    const specs = await prisma.specialty.findMany();
    const specName = new Map(specs.map((s) => [s.id, s.name]));
    for (const r of rows) {
      hits.push({
        kind: r.kind,
        id: r.id,
        name: r.name,
        qualification: r.qualification,
        experienceYears: r.experienceYears,
        gender: r.gender,
        languages: r.languages,
        specialties: (r.specialtyIds as string[]).map((id) => specName.get(id)).filter(Boolean),
        photoUrl: r.photoUrl,
        clinicFeePaise: r.clinicFeePaise,
        videoFeePaise: r.videoFeePaise,
        modes: r.modes,
        hospital: { id: r.hospitalId, name: r.hospitalName, area: r.area, city: r.city },
        rank: Number(r.rank),
        distanceKm: r.distanceKm === null ? null : Math.round(Number(r.distanceKm) * 10) / 10,
        nextSlotAt: next.get(r.id) ?? null,
        rating: r.ratingCount ? Number(r.ratingAvg) : null,
        ratingCount: r.ratingCount,
        feePaise: p.mode === 'video' ? r.videoFeePaise : r.clinicFeePaise,
      });
    }
  }

  if (p.type === 'lab' || p.type === 'all') {
    const conds: Prisma.Sql[] = [Prisma.sql`h.status = 'live'`, Prisma.sql`t.active`];
    if (q) conds.push(Prisma.sql`(${tq ? Prisma.sql`t."searchVector" @@ to_tsquery('simple', ${tq}) OR ` : Prisma.empty} word_similarity(${q.toLowerCase()}, t."searchText") > 0.35)`);
    if (p.feeMax !== undefined) conds.push(Prisma.sql`t."priceP" <= ${p.feeMax}`);
    if (p.city) conds.push(Prisma.sql`lower(h.city) = ${p.city.toLowerCase()}`);
    const rank = q ? Prisma.sql`(${tq ? Prisma.sql`ts_rank(t."searchVector", to_tsquery('simple', ${tq})) + ` : Prisma.empty} word_similarity(${q.toLowerCase()}, t."searchText") + similarity(${q.toLowerCase()}, lower(t.name)))` : Prisma.sql`0`;
    const rows = await prisma.$queryRaw<any[]>`
      SELECT t.id, t.name, t.code, t.includes, t."sampleType", t."fastingHours", t."priceP", t."homeCollection", t."tatHours",
             h.id AS "hospitalId", h.name AS "hospitalName", h.area, h.city,
             ${rank}::float8 AS rank,
             ${geo ? haversine(p.lat!, p.lng!) : Prisma.sql`NULL`}::float8 AS "distanceKm"
      FROM "LabTest" t JOIN "Hospital" h ON h.id = t."hospitalId"
      WHERE ${Prisma.join(conds, ' AND ')}
      ORDER BY rank DESC LIMIT 200`;
    for (const r of rows) {
      hits.push({
        kind: 'lab_test', id: r.id, name: r.name, code: r.code, includes: r.includes, sampleType: r.sampleType, fastingHours: r.fastingHours,
        homeCollection: r.homeCollection, tatHours: r.tatHours, hospital: { id: r.hospitalId, name: r.hospitalName, area: r.area, city: r.city },
        rank: Number(r.rank), distanceKm: r.distanceKm === null ? null : Math.round(Number(r.distanceKm) * 10) / 10, nextSlotAt: null, rating: null, feePaise: r.priceP,
      });
    }
  }

  let list = hits;
  if (p.availableToday) {
    const today = istDate(clock.now());
    list = list.filter((h) => h.kind === 'lab_test' || (h.nextSlotAt && istDate(new Date(h.nextSlotAt)) === today));
  }
  const nullsLast = (a: number | null, b: number | null) => (a === null ? (b === null ? 0 : 1) : b === null ? -1 : a - b);
  const bySlot = (a: Hit, b: Hit) => nullsLast(a.nextSlotAt ? Date.parse(a.nextSlotAt) : null, b.nextSlotAt ? Date.parse(b.nextSlotAt) : null);
  const byRating = (a: Hit, b: Hit) => (b.rating ?? -1) - (a.rating ?? -1);
  const byDist = (a: Hit, b: Hit) => nullsLast(a.distanceKm, b.distanceKm);
  const byRank = (a: Hit, b: Hit) => Math.round(b.rank * 10) - Math.round(a.rank * 10);
  const sorters: Record<string, ((a: Hit, b: Hit) => number)[]> = {
    relevance: [byRank, byDist, bySlot, byRating],
    distance: [byDist, byRank, bySlot, byRating],
    next_slot: [bySlot, byRank, byDist, byRating],
    rating: [byRating, byRank, byDist, bySlot],
    fee: [(a, b) => a.feePaise - b.feePaise, byRank, byDist],
  };
  const chain = sorters[p.sort ?? 'relevance']!;
  list.sort((a, b) => {
    for (const f of chain) { const d = f(a, b); if (d) return d; }
    return a.id.localeCompare(b.id);
  });
  const offset = p.cursor ? Number(p.cursor) || 0 : 0;
  const page = list.slice(offset, offset + p.limit);
  return { items: page, total: list.length, nextCursor: offset + p.limit < list.length ? String(offset + p.limit) : null };
}
