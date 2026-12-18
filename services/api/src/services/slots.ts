import type { Schedule, Leave, Hospital, Branch } from '@prisma/client';
import { prisma, type Db } from '../db.js';
import { HOLDS_SLOT } from '../lib/statuses.js';
import { deps } from '../deps.js';
import { clock } from '../lib/clock.js';
import { addDays, hhmmToMin, istDate, istDayBounds, istToUtc, istWeekday } from '../lib/time.js';

/**
 * Slots are never stored (CONTRACT §4): Schedule − Leave − booked capacity, cached in Redis for 60 s.
 */
/** Bookings that hold their slot; derived from the shared state machine. */
export const LIVE_STATUSES = HOLDS_SLOT;

export type Slot = {
  startsAt: string;
  endsAt: string;
  mode: 'clinic' | 'video' | 'home' | 'lab_visit';
  branchId: string | null;
  capacity: number;
  booked: number;
  available: boolean;
};

export const providerSlotKey = (providerId: string, startsAt: Date) => `p:${providerId}:${startsAt.toISOString()}`;
export const labSlotKey = (hospitalId: string, mode: string, startsAt: Date) => `l:${hospitalId}:${mode}:${startsAt.toISOString()}`;

/** Pure: generate a provider's slots for an IST date. */
export function generateProviderSlots(
  providerId: string,
  date: string,
  schedules: Pick<Schedule, 'weekday' | 'start' | 'end' | 'mode' | 'slotMinutes' | 'perSlot' | 'branchId'>[],
  leaves: Pick<Leave, 'from' | 'to'>[],
  bookedByKey: Map<string, number>,
  now: Date,
  mode?: 'clinic' | 'video',
): Slot[] {
  const wd = istWeekday(date);
  const out: Slot[] = [];
  for (const s of schedules) {
    if (s.weekday !== wd || (mode && s.mode !== mode)) continue;
    const startMin = hhmmToMin(s.start);
    const endMin = hhmmToMin(s.end);
    for (let m = startMin; m + s.slotMinutes <= endMin; m += s.slotMinutes) {
      const start = istToUtc(date, `${Math.floor(m / 60)}:${m % 60}`);
      const end = new Date(start.getTime() + s.slotMinutes * 60_000);
      if (leaves.some((l) => l.from < end && l.to > start)) continue;
      const booked = bookedByKey.get(providerSlotKey(providerId, start)) ?? 0;
      out.push({
        startsAt: start.toISOString(),
        endsAt: end.toISOString(),
        mode: s.mode,
        branchId: s.branchId,
        capacity: s.perSlot,
        booked,
        available: start > now && booked < s.perSlot,
      });
    }
  }
  return dedupe(out);
}

/** Overlapping hours must not list a time twice (capacity is not additive): keep the largest capacity per start. */
function dedupe(slots: Slot[]): Slot[] {
  const by = new Map<string, Slot>();
  for (const s of slots) {
    const k = `${s.mode}|${s.startsAt}`;
    const prev = by.get(k);
    if (!prev || s.capacity > prev.capacity) by.set(k, s);
  }
  return [...by.values()].sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}

type OpenHours = Record<string, [string, string][]>;
const DEFAULT_LAB_HOURS: [string, string][] = [['07:00', '18:00']];

export function labHoursFor(branch: Pick<Branch, 'openHours'> | null | undefined, weekday: number): [string, string][] {
  const oh = (branch?.openHours ?? {}) as OpenHours;
  const v = oh[String(weekday)];
  if (Array.isArray(v)) return v;
  return Object.keys(oh).length ? [] : DEFAULT_LAB_HOURS;
}

/** Pure: generate lab slots (home collection or lab visit) for a hospital on an IST date. */
export function generateLabSlots(
  hospital: Pick<Hospital, 'id' | 'labSlotMinutes' | 'labPerSlot' | 'homePerSlot'>,
  branch: Pick<Branch, 'id' | 'openHours'> | null,
  date: string,
  mode: 'home' | 'lab_visit',
  bookedByKey: Map<string, number>,
  now: Date,
): Slot[] {
  const hours = labHoursFor(branch, istWeekday(date));
  const step = hospital.labSlotMinutes;
  const cap = mode === 'home' ? hospital.homePerSlot : hospital.labPerSlot;
  const out: Slot[] = [];
  for (const [a, b] of hours) {
    for (let m = hhmmToMin(a); m + step <= hhmmToMin(b); m += step) {
      const start = istToUtc(date, `${Math.floor(m / 60)}:${m % 60}`);
      const end = new Date(start.getTime() + step * 60_000);
      const booked = bookedByKey.get(labSlotKey(hospital.id, mode, start)) ?? 0;
      out.push({ startsAt: start.toISOString(), endsAt: end.toISOString(), mode, branchId: branch?.id ?? null, capacity: cap, booked, available: start > now && booked < cap });
    }
  }
  return dedupe(out);
}

async function bookedCounts(db: Db, where: { providerId?: { in: string[] }; hospitalId?: string; type?: 'lab' }, from: Date, to: Date) {
  const rows = await db.booking.groupBy({
    by: ['slotKey'],
    where: { ...where, startsAt: { gte: from, lt: to }, status: { in: [...LIVE_STATUSES] } },
    _count: { _all: true },
  });
  return new Map(rows.map((r) => [r.slotKey, r._count._all]));
}

async function cacheVersion(scope: string) {
  return (await deps().cache.get(`slotsv:${scope}`)) ?? '0';
}

/** Bump the cache version for a provider or a lab so cached slots are dropped at once. */
export async function invalidateSlots(scope: { providerId?: string | null; hospitalId?: string | null }) {
  const c = deps().cache;
  if (scope.providerId) await c.incr(`slotsv:p:${scope.providerId}`);
  if (scope.hospitalId) await c.incr(`slotsv:l:${scope.hospitalId}`);
}

export async function providerSlots(providerId: string, date: string, mode?: 'clinic' | 'video', opts: { fresh?: boolean; db?: Db } = {}): Promise<Slot[]> {
  const db = opts.db ?? prisma;
  const key = `slots:p:${providerId}:${await cacheVersion(`p:${providerId}`)}:${date}:${mode ?? 'all'}`;
  const now = clock.now();
  if (!opts.fresh) {
    const hit = await deps().cache.get(key);
    if (hit) return (JSON.parse(hit) as Slot[]).map((s) => ({ ...s, available: s.available && new Date(s.startsAt) > now }));
  }
  const { from, to } = istDayBounds(date);
  const [schedules, leaves, booked] = await Promise.all([
    db.schedule.findMany({ where: { providerId } }),
    db.leave.findMany({ where: { providerId, from: { lt: to }, to: { gt: from } } }),
    bookedCounts(db, { providerId: { in: [providerId] } }, from, to),
  ]);
  const slots = generateProviderSlots(providerId, date, schedules, leaves, booked, now, mode);
  if (!opts.fresh) await deps().cache.set(key, JSON.stringify(slots), 60);
  return slots;
}

export async function labSlots(hospitalId: string, date: string, mode: 'home' | 'lab_visit', opts: { fresh?: boolean; db?: Db } = {}): Promise<Slot[]> {
  const db = opts.db ?? prisma;
  const key = `slots:l:${hospitalId}:${await cacheVersion(`l:${hospitalId}`)}:${date}:${mode}`;
  const now = clock.now();
  if (!opts.fresh) {
    const hit = await deps().cache.get(key);
    if (hit) return (JSON.parse(hit) as Slot[]).map((s) => ({ ...s, available: s.available && new Date(s.startsAt) > now }));
  }
  const hospital = await db.hospital.findUniqueOrThrow({ where: { id: hospitalId }, include: { branches: { take: 1, orderBy: { name: 'asc' } } } });
  const { from, to } = istDayBounds(date);
  const booked = await bookedCounts(db, { hospitalId, type: 'lab' }, from, to);
  const slots = generateLabSlots(hospital, hospital.branches[0] ?? null, date, mode, booked, now);
  if (!opts.fresh) await deps().cache.set(key, JSON.stringify(slots), 60);
  return slots;
}

/** Next available slot for many providers over the next `days` days (search ranking). */
export async function nextSlots(providerIds: string[], days = 7, mode?: 'clinic' | 'video'): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!providerIds.length) return out;
  const now = clock.now();
  const today = istDate(now);
  const from = istDayBounds(today).from;
  const to = istDayBounds(addDays(today, days)).from;
  const [schedules, leaves, booked] = await Promise.all([
    prisma.schedule.findMany({ where: { providerId: { in: providerIds } } }),
    prisma.leave.findMany({ where: { providerId: { in: providerIds }, from: { lt: to }, to: { gt: from } } }),
    bookedCounts(prisma, { providerId: { in: providerIds } }, from, to),
  ]);
  const byP = new Map<string, typeof schedules>();
  for (const s of schedules) byP.set(s.providerId, [...(byP.get(s.providerId) ?? []), s]);
  for (const pid of providerIds) {
    const sch = byP.get(pid) ?? [];
    if (!sch.length) continue;
    const lv = leaves.filter((l) => l.providerId === pid);
    for (let d = 0; d < days; d++) {
      const slot = generateProviderSlots(pid, addDays(today, d), sch, lv, booked, now, mode).find((s) => s.available);
      if (slot) { out.set(pid, slot.startsAt); break; }
    }
  }
  return out;
}

export async function nextFreeProviderSlot(providerId: string, after: Date, mode?: 'clinic' | 'video', db: Db = prisma): Promise<Slot | null> {
  const start = istDate(after);
  for (let d = 0; d < 14; d++) {
    const slots = await providerSlots(providerId, addDays(start, d), mode, { fresh: true, db });
    const s = slots.find((x) => x.available && new Date(x.startsAt) > after);
    if (s) return s;
  }
  return null;
}
