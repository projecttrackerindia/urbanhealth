import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { prisma } from '../db.js';
import { deps } from '../deps.js';
import { clock } from '../lib/clock.js';
import { reminders, noShowSweep, videoDoctorLate, paymentExpiry, settlementWeekly, followUpDue, outbox } from '../jobs/index.js';
import { invalidateSettings } from '../services/settings.js';

/**
 * Test-only hooks for end-to-end runs. Registered only when NODE_ENV is not production AND OTP_MODE=test AND
 * PAYMENTS_MODE=test (config.testHooks); otherwise these paths 404.
 */
const JOB_FNS = {
  reminders: () => reminders(),
  'no-show-sweep': () => noShowSweep(),
  'video-doctor-late': () => videoDoctorLate(),
  'payment-expiry': () => paymentExpiry(),
  'settlement-weekly': () => settlementWeekly(),
  'follow-up-due': () => followUpDue(),
  outbox: () => outbox(),
} as const;

export const testHookRoutes: FastifyPluginAsyncZod = async (app) => {
  app.post('/test/clock', { schema: { hide: true, tags: ['test'], security: [], description: 'TEST MODE ONLY. Move the server clock (jobs, OTP expiry, slots, refund windows). Send {now: null} or {} to reset.', body: z.object({ now: z.string().datetime({ offset: true }).nullable().optional() }).nullish() } }, async (req) => {
    if (req.body?.now) clock.set(new Date(req.body.now));
    else clock.reset();
    return { now: clock.now().toISOString() };
  });
  app.get('/test/clock', { schema: { hide: true, tags: ['test'], security: [] } }, async () => ({ now: clock.now().toISOString() }));

  app.post('/test/jobs/:name/run', { schema: { hide: true, tags: ['test'], security: [], description: 'TEST MODE ONLY. Run a background job now, at the (possibly moved) clock.', params: z.object({ name: z.enum(Object.keys(JOB_FNS) as [keyof typeof JOB_FNS, ...(keyof typeof JOB_FNS)[]]) }) } }, async (req) => {
    return { job: req.params.name, now: clock.now().toISOString(), result: await JOB_FNS[req.params.name]() };
  });

  app.post('/test/reset-rate-limits', { schema: { hide: true, tags: ['test'], security: [], description: 'TEST MODE ONLY. Clears OTP send counters (per number and per IP) and HTTP rate-limit buckets.' } }, async () => {
    // Pending codes stay valid; only the hour-window counters forget them.
    // Select through Prisma (timestamps are naive UTC columns; raw now() would apply the session time zone), shift by ids.
    const cutoff = new Date(Math.min(Date.now(), clock.now().getTime()) - 2 * 3_600_000);
    const ids = (await prisma.otpChallenge.findMany({ where: { createdAt: { gt: cutoff } }, select: { id: true } })).map((r) => r.id);
    const otp = ids.length ? await prisma.$executeRaw`UPDATE "OtpChallenge" SET "createdAt" = "createdAt" - interval '3 hours' WHERE id = ANY(${ids})` : 0;
    let buckets = 0;
    const r = deps().redis;
    if (r) {
      const keys = await r.keys('uh-rl:*');
      if (keys.length) buckets = await r.del(...keys);
    }
    invalidateSettings();
    return { ok: true, otpChallengesAged: otp, rateLimitBuckets: buckets };
  });
};
