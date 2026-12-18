import { beforeEach, describe, expect, it } from 'vitest';
import { api, clock, prisma, resetDb, getApp, makeWorld, doctorBooking, fakeMsg, type World } from './helpers.js';
import { reminders, settlementWeekly, outbox, followUpDue, accountDeletion, JOBS } from '../src/jobs/index.js';
import { previousWeek } from '../src/services/settlements.js';

let w: World;
beforeEach(async () => { await resetDb(); await getApp(); w = await makeWorld(); });

describe('jobs (§8)', () => {
  it('every job is registered', () => {
    expect(Object.keys(JOBS).sort()).toEqual(['account-deletion', 'follow-up-due', 'no-show-sweep', 'outbox', 'payment-expiry', 'reminders', 'settlement-weekly', 'video-doctor-late'].sort());
  });

  it('reminders: 24h, 1h and video room open — each once', async () => {
    const b = await doctorBooking(w, { mode: 'video' });
    const t = b.startsAt.getTime();
    expect((await reminders(new Date(t - 25 * 3_600_000))).sent).toBe(0);
    expect((await reminders(new Date(t - 23 * 3_600_000))).sent).toBe(1);
    expect((await reminders(new Date(t - 22 * 3_600_000))).sent).toBe(0);
    expect((await reminders(new Date(t - 50 * 60_000))).sent).toBe(1);
    expect((await reminders(new Date(t - 8 * 60_000))).sent).toBe(1);
    expect((await reminders(new Date(t - 2 * 60_000))).sent).toBe(0);
    const kinds = (await prisma.notification.findMany({ where: { userId: w.c1.u.id }, orderBy: { createdAt: 'asc' } })).map((n) => n.kind);
    expect(kinds).toEqual(['booking_confirmed', 'reminder_24h', 'reminder_1h', 'video_room_open']);
    expect(await prisma.outbox.count({ where: { template: 'uh_reminder_24h' } })).toBe(1);
  });

  it('no WhatsApp when the customer switched it off (in-app still stored)', async () => {
    await api(w.c1.u).put('/v1/me/consents', { whatsapp: false });
    await doctorBooking(w);
    expect(await prisma.outbox.count({ where: { channel: 'whatsapp' } })).toBe(0);
    expect(await prisma.notification.count({ where: { userId: w.c1.u.id } })).toBe(1);
  });

  it('outbox delivers WhatsApp, push and email with retries and backoff', async () => {
    await api(w.c1.u).post('/v1/devices', { expoToken: 'ExponentPushToken[abc123]', platform: 'android' });
    await doctorBooking(w);
    fakeMsg().failNext = 1;
    const r1 = await outbox();
    expect(r1.failed).toBe(1);
    const failed = await prisma.outbox.findFirstOrThrow({ where: { lastError: { not: null } } });
    expect(failed.status).toBe('pending');
    expect(failed.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
    clock.set(new Date(Date.now() + 2 * 60_000));
    await outbox();
    expect(await prisma.outbox.count({ where: { status: 'sent' } })).toBe(2); // customer WhatsApp + push (desk alert is in-app only)
    expect(fakeMsg().sent.map((m) => m.channel).sort()).toEqual(['push', 'whatsapp']);
  });

  it('outbox gives up after 6 attempts', async () => {
    await doctorBooking(w);
    for (let i = 0; i < 7; i++) {
      fakeMsg().failNext = 100;
      clock.set(new Date(Date.now() + (i + 1) * 40 * 60_000));
      await outbox();
    }
    expect(await prisma.outbox.count({ where: { status: 'failed' } })).toBeGreaterThan(0);
  });

  it('settlement-weekly builds drafts for the previous Mon–Sun', async () => {
    const r = await settlementWeekly();
    expect(r.created).toBe(0);
    const pw = previousWeek();
    expect(pw.to.getTime() - pw.from.getTime()).toBe(7 * 86_400_000);
    expect(new Date(pw.from.getTime() + 330 * 60_000).getUTCDay()).toBe(1);
  });

  it('follow-up due: reminds 2 days before the date, once', async () => {
    const b = await doctorBooking(w);
    await prisma.booking.update({ where: { id: b.id }, data: { status: 'completed' } });
    await prisma.prescription.create({ data: { bookingId: b.id, providerId: w.docA.p.id, patientId: w.c1.self.id, diagnosis: 'x', medicines: [], followUpInDays: 7, signedAt: new Date() } });
    expect((await followUpDue(new Date(Date.now() + 4 * 86_400_000))).sent).toBe(0);
    expect((await followUpDue(new Date(Date.now() + 5.5 * 86_400_000))).sent).toBe(1);
    expect((await followUpDue(new Date(Date.now() + 6 * 86_400_000))).sent).toBe(0);
    expect(await prisma.notification.count({ where: { kind: 'follow_up_due' } })).toBe(1);
  });

  it('account deletion anonymises after 30 days', async () => {
    await api(w.c1.u).del('/v1/me');
    expect((await accountDeletion(new Date(Date.now() + 29 * 86_400_000))).anonymised).toBe(0);
    expect((await accountDeletion(new Date(Date.now() + 31 * 86_400_000))).anonymised).toBe(1);
    const u = await prisma.user.findUniqueOrThrow({ where: { id: w.c1.u.id } });
    expect(u).toMatchObject({ phone: null, name: 'Deleted user', status: 'disabled' });
  });
});
