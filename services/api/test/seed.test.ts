import { execSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { prisma } from './helpers.js';

/** Runs the real seed against the test database and checks its shape (§11) and history integrity. */
describe('seed', () => {
  it('loads the §11 data set with every status, a balanced ledger and a clean event history', async () => {
    execSync('npx tsx prisma/seed.ts', { env: { ...process.env }, stdio: 'pipe', timeout: 120_000 });
    const statuses = await prisma.booking.groupBy({ by: ['status'], _count: { _all: true } });
    expect(statuses).toHaveLength(19);
    expect(await prisma.booking.count()).toBeGreaterThanOrEqual(55);
    expect(await prisma.provider.count({ where: { kind: 'doctor' } })).toBe(12);
    expect(await prisma.provider.count({ where: { kind: 'dietitian' } })).toBe(2);
    expect(await prisma.labTest.count()).toBe(25);
    expect(await prisma.dietVideo.count()).toBe(20);
    expect(await prisma.specialty.count()).toBe(8);
    // Columns are naive UTC; compare with UTC now (the DB session time zone may be Asia/Kolkata).
    // No event in the future; each event starts where the previous one ended; nothing before the booking existed.
    const [h] = await prisma.$queryRaw<{ future: bigint; broken: bigint; early: bigint; created_future: bigint }[]>`
      SELECT (SELECT count(*) FROM "BookingEvent" WHERE at > (now() AT TIME ZONE 'UTC')) AS future,
             (SELECT count(*) FROM (SELECT "from"::text AS f, lag("to"::text) OVER (PARTITION BY "bookingId" ORDER BY at, id) AS prev,
                     row_number() OVER (PARTITION BY "bookingId" ORDER BY at, id) AS rn FROM "BookingEvent") x
               WHERE (rn = 1 AND f IS NOT NULL) OR (rn > 1 AND f IS DISTINCT FROM prev)) AS broken,
             (SELECT count(*) FROM "BookingEvent" e JOIN "Booking" b ON b.id = e."bookingId" WHERE e.at < b."createdAt" - interval '1 second') AS early,
             (SELECT count(*) FROM "Booking" WHERE "createdAt" > (now() AT TIME ZONE 'UTC')) AS created_future`;
    expect(h).toEqual({ future: 0n, broken: 0n, early: 0n, created_future: 0n });
    const [l] = await prisma.$queryRaw<{ bad: bigint }[]>`
      SELECT count(*) AS bad FROM "Booking" b WHERE
        coalesce((SELECT sum("amountPaise") FROM "LedgerEntry" l WHERE l."bookingId" = b.id), 0) <>
        coalesce((SELECT sum("amountPaise") FROM "Payment" p WHERE p."bookingId" = b.id AND p."capturedAt" IS NOT NULL), 0)
        - coalesce((SELECT sum("amountPaise") FROM "Refund" r WHERE r."bookingId" = b.id AND r.status <> 'failed'), 0)`;
    expect(l!.bad).toBe(0n);
    // Settled lines: TDS exactly tds_bps of gross; placeholder videos are clearly marked.
    for (const s of await prisma.settlement.findMany()) expect(s.tdsPaise).toBe(Math.round((s.grossPaise * 10) / 10000));
    expect((await prisma.dietVideo.findMany()).every((v) => v.youtubeId.startsWith('PLACEHOLD') && v.steps[0]!.includes('PLACEHOLDER'))).toBe(true);
  }, 180_000);
});
