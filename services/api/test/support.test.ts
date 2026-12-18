import { beforeEach, describe, expect, it } from 'vitest';
import { api, clock, prisma, resetDb, getApp, makeWorld, doctorBooking, deps, type World } from './helpers.js';
import type { SupportAgent } from '../src/adapters/support-agent.js';

let w: World;
beforeEach(async () => { await resetDb(); await getApp(); w = await makeWorld(); });
const chat = (msg: string, bookingId?: string) => api(w.c1.u).post('/v1/support/threads', { message: msg, bookingId });
const say = (id: string, body: string) => api(w.c1.u).post(`/v1/support/threads/${id}/messages`, { body });

describe('support bot', () => {
  it('answers booking status with get_booking', async () => {
    const b = await doctorBooking(w);
    const t = await chat(`What is the status of ${b.code}?`);
    expect(t.statusCode).toBe(201);
    expect(t.body.status).toBe('bot');
    expect(t.body.messages.at(-1)).toMatchObject({ from: 'bot', body: expect.stringContaining('Confirmed') });
  });

  it('never gives medical advice', async () => {
    const t = await chat('What dose of paracetamol should I take for fever?');
    expect(t.body.messages.at(-1).body).toContain('cannot help with medical questions');
    expect(t.body.status).toBe('bot');
  });

  it('"talk to a person" hands off (waiting_human)', async () => {
    const t = await chat('Can I talk to a person?');
    expect(t.body.status).toBe('waiting_human');
  });

  it('low confidence hands off', async () => {
    const t = await chat('hmm the thing from yesterday');
    expect(t.body.status).toBe('waiting_human');
  });

  it('cancel preview then refund by policy when ≤ ₹500', async () => {
    const b = await doctorBooking(w, { provider: w.docA.p, mode: 'video' }); // ₹400 fee
    const t = await chat(`Please cancel ${b.code}`, b.id);
    expect(t.body.messages.at(-1).body).toContain('₹400');
    const r = await say(t.body.id, 'yes cancel');
    expect(r.body.bot.handoff).toBe(false);
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: b.id } })).status).toBe('cancelled_by_patient');
    expect((await prisma.refund.findFirstOrThrow({ where: { bookingId: b.id } })).amountPaise).toBe(40000);
    const r2 = await say(t.body.id, `refund status for ${b.code}?`);
    expect(r2.body.bot.reply).toContain('processed');
  });

  it('refund above ₹500 goes to a human and nothing is cancelled', async () => {
    const b = await doctorBooking(w); // ₹500 + ₹19 → refund 50000 = cap; use docA2 (₹900)
    const big = await doctorBooking(w, { provider: w.docA2.p, time: '11:00' });
    const t = await chat(`yes cancel ${big.code}`);
    expect(t.body.status).toBe('waiting_human');
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: big.id } })).status).toBe('confirmed');
    // Exactly at the cap is fine.
    const t2 = await chat(`yes cancel ${b.code}`);
    expect(t2.body.status).toBe('bot');
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: b.id } })).status).toBe('cancelled_by_patient');
  });

  it('the bot follows the cap setting', async () => {
    await prisma.setting.create({ data: { key: 'support_bot_refund_cap_paise', value: 10000 } });
    const b = await doctorBooking(w, { mode: 'video' });
    const t = await chat(`yes cancel ${b.code}`);
    expect(t.body.status).toBe('waiting_human');
  });

  it('the bot cannot see other customers\' bookings', async () => {
    const b = await doctorBooking(w, { customer: w.c2 });
    const t = await chat(`status of ${b.code}`);
    expect(t.body.messages.at(-1).body).toContain('could not find');
  });

  it('a bot failure hands the chat to a person', async () => {
    const d = deps();
    const orig = d.supportAgent;
    d.supportAgent = { respond: async () => { throw new Error('boom'); } } satisfies SupportAgent;
    try {
      const t = await chat('hello');
      expect(t.body.status).toBe('waiting_human');
    } finally { d.supportAgent = orig; }
  });

  it('threads: own only; bookingId must be own; resolved threads reopen to the bot', async () => {
    const t = await chat('Can I talk to a human');
    expect((await api(w.c2.u).get(`/v1/support/threads/${t.body.id}`)).statusCode).toBe(404);
    expect((await api(w.c2.u).post(`/v1/support/threads/${t.body.id}/messages`, { body: 'x' })).statusCode).toBe(404);
    const b = await doctorBooking(w, { customer: w.c2 });
    expect((await chat('x', b.id)).statusCode).toBe(404);
    await prisma.supportThread.update({ where: { id: t.body.id }, data: { status: 'resolved' } });
    await say(t.body.id, 'what dose of crocin?');
    expect((await api(w.c1.u).get('/v1/support/threads')).body.items[0].status).toBe('bot');
    expect((await api(w.sA.admin).post('/v1/support/threads', { message: 'x' })).statusCode).toBe(403);
    void clock;
  });
});
