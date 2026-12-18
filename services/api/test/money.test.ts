import { beforeEach, describe, expect, it } from 'vitest';
import { api, at, day, clock, prisma, resetDb, getApp, makeWorld, doctorBooking, labBooking, assertLedgerBalanced, fakeGw, type World } from './helpers.js';
import { runSettlements, previousWeek, totals } from '../src/services/settlements.js';
import { istWeekStart } from '../src/lib/time.js';
import { bps } from '@uh/shared';

let w: World;
beforeEach(async () => { await resetDb(); await getApp(); w = await makeWorld(); });

const complete = async (id: string, doc = w.docA.u, desk = w.sA.desk) => {
  await api(desk).post(`/v1/desk/bookings/${id}/check-in`, {});
  await api(doc).post(`/v1/doctor/bookings/${id}/start`);
  await api(doc).post(`/v1/doctor/bookings/${id}/complete`);
};

describe('ledger (§6)', () => {
  it('online capture: partner fee, commission 10%, GST 18% on it, no TCS, no per-booking TDS; platform fee to Urban Health', async () => {
    const b = await doctorBooking(w);
    const e = await prisma.ledgerEntry.findMany({ where: { bookingId: b.id } });
    const sum = (acct: string, kind: string) => e.filter((x) => x.account === acct && x.kind === kind).reduce((s, x) => s + x.amountPaise, 0);
    expect(sum('partner', 'fee')).toBe(50000);
    expect(sum('partner', 'commission')).toBe(-5000);
    expect(sum('platform', 'commission')).toBe(5000);
    expect(sum('partner', 'gst_on_commission')).toBe(-900);
    expect(sum('tax', 'gst_on_commission')).toBe(900);
    expect(sum('partner', 'tds')).toBe(0); // TDS is withheld per settlement line
    expect(sum('tax', 'tds')).toBe(0);
    expect(sum('partner', 'tcs')).toBe(0);
    expect(sum('platform', 'fee')).toBe(1900);
    expect(e.filter((x) => x.account === 'partner').reduce((s, x) => s + x.amountPaise, 0)).toBe(44100);
  });

  it('per-hospital commission is applied per booking', async () => {
    const b = await doctorBooking(w, { provider: w.docB.p });
    const e = await prisma.ledgerEntry.findMany({ where: { bookingId: b.id, account: 'partner' } });
    expect(e.find((x) => x.kind === 'commission')!.amountPaise).toBe(-7200); // 12% of 60000
  });

  it('pay at clinic: partner owes commission + GST, gateway total 0, still balanced', async () => {
    const b = await doctorBooking(w, { payMode: 'at_clinic' });
    const r = await api(w.sA.desk).post(`/v1/desk/bookings/${b.id}/check-in`, { paidAtClinic: true });
    expect(r.body.booking.paidAtClinic).toBe(true);
    expect(await assertLedgerBalanced(b.id)).toEqual({ ledger: 0, gateway: 0 });
    const partner = await prisma.ledgerEntry.aggregate({ where: { bookingId: b.id, account: 'partner' }, _sum: { amountPaise: true } });
    expect(partner._sum.amountPaise).toBe(-5900);
  });

  it('every booking in a mixed day balances: captures, partial and full refunds, clinic cancels, at-clinic, follow-ups', async () => {
    const ids: string[] = [];
    const a = await doctorBooking(w); ids.push(a.id);
    clock.set(new Date(a.startsAt.getTime() - 2 * 3_600_000));
    await api(w.c1.u).post(`/v1/bookings/${a.id}/cancel`, {});
    clock.reset();
    const b = await doctorBooking(w, { time: '10:30' }); ids.push(b.id);
    await api(w.sA.admin).post(`/v1/hospital/bookings/${b.id}/cancel`, {});
    const c = await labBooking(w, { tests: [w.tests[0]!.id, w.tests[1]!.id] }); ids.push(c.id);
    await api(w.uh.finance).post('/v1/admin/refunds', { bookingId: c.id, amountPaise: 12345, reason: 'goodwill' });
    await api(w.uh.finance).post('/v1/admin/refunds', { bookingId: c.id, amountPaise: 1900 + 95000 - 12345, reason: 'rest' });
    const d = await doctorBooking(w, { time: '11:00', payMode: 'at_clinic' }); ids.push(d.id);
    await api(w.sA.desk).post(`/v1/desk/bookings/${d.id}/check-in`, { paidAtClinic: true });
    const e = await doctorBooking(w, { time: '11:30', mode: 'clinic', provider: w.docB.p }); ids.push(e.id);
    for (const id of ids) {
      const bal = await assertLedgerBalanced(id);
      expect(bal.ledger, id).toBe(bal.gateway);
    }
    // Over-refund is refused.
    const over = await api(w.uh.finance).post('/v1/admin/refunds', { bookingId: c.id, amountPaise: 1, reason: 'more' });
    expect(over.body.error.code).toBe('refund_exceeds_paid');
  });

  it('ledger rows cannot be deleted (append-only)', async () => {
    const b = await doctorBooking(w);
    await expect(prisma.ledgerEntry.deleteMany({ where: { bookingId: b.id } })).rejects.toThrow(/append-only/);
  });

  it('completion releases the Route transfer hold', async () => {
    const b = await doctorBooking(w);
    await complete(b.id);
    expect(fakeGw().calls.filter((c) => c.op === 'release')).toHaveLength(1);
    expect((await prisma.payment.findFirstOrThrow({ where: { bookingId: b.id } })).transferOnHold).toBe(false);
  });
});

describe('refund caps by role (§6)', () => {
  it('uh_support up to ₹2,000; finance and super no cap; ops and partners none', async () => {
    const b = await doctorBooking(w, { provider: w.docA2.p }); // ₹900 + ₹19
    const big = await labBooking(w, { tests: [w.tests[0]!.id, w.tests[1]!.id] });
    await prisma.payment.updateMany({ where: { bookingId: big.id }, data: { amountPaise: 400000 } }); // pretend ₹4,000 was captured
    const s = api(w.uh.support);
    expect((await s.post('/v1/admin/refunds', { bookingId: big.id, amountPaise: 200001, reason: 'too much' })).body.error.code).toBe('refund_cap_exceeded');
    expect((await s.post('/v1/admin/refunds', { bookingId: b.id, amountPaise: 50000, reason: 'goodwill' })).statusCode).toBe(201);
    expect((await api(w.uh.ops).post('/v1/admin/refunds', { bookingId: b.id, amountPaise: 100, reason: 'x x' })).statusCode).toBe(403);
    expect((await api(w.sA.admin).post('/v1/admin/refunds', { bookingId: b.id, amountPaise: 100, reason: 'x x' })).statusCode).toBe(403);
    expect((await api(w.uh.finance).post('/v1/admin/refunds', { bookingId: big.id, amountPaise: 300000, reason: 'big' })).statusCode).toBe(201);
    expect((await api(w.uh.super).post('/v1/admin/refunds', { bookingId: big.id, amountPaise: 100000, reason: 'rest' })).statusCode).toBe(201);
  });

  it('the support cap follows the setting', async () => {
    await prisma.setting.create({ data: { key: 'support_refund_cap_paise', value: 1000 } });
    const b = await doctorBooking(w);
    expect((await api(w.uh.support).post('/v1/admin/refunds', { bookingId: b.id, amountPaise: 1001, reason: 'x x' })).statusCode).toBe(403);
  });

  it('failed gateway refunds stay pending, retry, then fail; finance can retry', async () => {
    fakeGw().failRefunds = true;
    const b = await doctorBooking(w);
    const r = await api(w.uh.finance).post('/v1/admin/refunds', { bookingId: b.id, amountPaise: 1000, reason: 'retry me' });
    expect(r.body.status).toBe('pending');
    const { processRefund } = await import('../src/services/refunds.js');
    for (let i = 0; i < 4; i++) await processRefund(r.body.id);
    expect((await prisma.refund.findUniqueOrThrow({ where: { id: r.body.id } })).status).toBe('failed');
    fakeGw().failRefunds = false;
    const retry = await api(w.uh.finance).post(`/v1/admin/refunds/${r.body.id}/retry`);
    expect(retry.body.status).toBe('processed');
  });
});

describe('settlements (§6)', () => {
  /** Put the clock in last week, make bookings, complete them, then come back. */
  const lastWeekDay = (n: number) => new Date(previousWeek().from.getTime() + n * 86_400_000 + 4 * 3_600_000);

  async function weekOfActivity() {
    const pw = previousWeek();
    clock.set(new Date(lastWeekDay(0).getTime() - 2 * 86_400_000));
    const date = (n: number) => new Date(pw.from.getTime() + n * 86_400_000 + 6 * 3_600_000).toISOString().slice(0, 10);
    const b1 = await doctorBooking(w, { date: date(1), time: '10:00' });
    const b2 = await doctorBooking(w, { date: date(2), time: '10:00' });
    const b3 = await doctorBooking(w, { date: date(3), time: '10:00' });
    const b4 = await doctorBooking(w, { date: date(3), time: '11:00', payMode: 'at_clinic' });
    const bB = await doctorBooking(w, { date: date(2), time: '10:00', provider: w.docB.p });
    clock.set(new Date(b1.startsAt.getTime())); await complete(b1.id);
    clock.set(new Date(b2.startsAt.getTime() - 5 * 3_600_000)); await api(w.c1.u).post(`/v1/bookings/${b2.id}/cancel`, {});
    clock.set(new Date(b3.startsAt.getTime() - 2 * 3_600_000)); await api(w.c1.u).post(`/v1/bookings/${b3.id}/cancel`, {});
    clock.set(new Date(b4.startsAt.getTime()));
    await api(w.sA.desk).post(`/v1/desk/bookings/${b4.id}/check-in`, { paidAtClinic: true });
    await api(w.docA.u).post(`/v1/doctor/bookings/${b4.id}/start`);
    await api(w.docA.u).post(`/v1/doctor/bookings/${b4.id}/complete`);
    clock.set(new Date(bB.startsAt.getTime())); await complete(bB.id, w.docB.u, w.sB.desk);
    // Confirmed but not done yet: must not settle.
    const open = await doctorBooking(w, { date: date(5), time: '10:00' });
    clock.reset();
    return { b1, b2, b3, b4, bB, open };
  }

  it('run computes from the ledger; totals add up; open bookings wait', async () => {
    const x = await weekOfActivity();
    const r = await api(w.uh.finance).post('/v1/admin/settlements/run', {});
    expect(r.statusCode).toBe(200);
    expect(r.body.created).toHaveLength(2);
    const sA = r.body.created.find((s: any) => s.hospitalId === w.A.h.id);
    // b1 completed (50000), b2 full refund (50000-50000), b3 half refund (50000-25000), b4 at clinic (fee 50000, adjustment -50000).
    expect(sA).toMatchObject({ grossPaise: 200000, refundsPaise: 75000, adjustmentsPaise: -50000, bookingCount: 4, status: 'draft' });
    expect(sA.commissionPaise).toBe(5000 + 0 + 2500 + 5000);
    expect(sA.tdsPaise).toBe(bps(sA.grossPaise, 10)); // exactly tds_bps of gross
    expect(sA.netPaise).toBe(sA.grossPaise - sA.commissionPaise - sA.gstPaise - sA.tcsPaise - sA.tdsPaise - sA.refundsPaise + sA.adjustmentsPaise);
    const entries = await prisma.ledgerEntry.findMany({ where: { settlementId: sA.id } });
    expect(totals(entries).netPaise).toBe(sA.netPaise);
    expect(await prisma.ledgerEntry.count({ where: { bookingId: x.open.id, settlementId: { not: null } } })).toBe(0);
    // Running again creates nothing.
    expect((await api(w.uh.finance).post('/v1/admin/settlements/run', {})).body.created).toHaveLength(0);
  });

  it('approve → pay writes a payout entry, notifies the hospital admin, zeroes the partner balance for the week', async () => {
    await weekOfActivity();
    const { created } = (await api(w.uh.finance).post('/v1/admin/settlements/run', {})).body;
    const s = created.find((x: any) => x.hospitalId === w.A.h.id);
    expect((await api(w.uh.finance).post(`/v1/admin/settlements/${s.id}/pay`)).body.error.code).toBe('invalid_settlement_state');
    expect((await api(w.uh.finance).post(`/v1/admin/settlements/${s.id}/approve`)).body.status).toBe('approved');
    const paid = await api(w.uh.finance).post(`/v1/admin/settlements/${s.id}/pay`);
    expect(paid.body).toMatchObject({ status: 'paid', utr: expect.stringMatching(/^UTR/) });
    expect((await api(w.uh.finance).post(`/v1/admin/settlements/${s.id}/pay`)).statusCode).toBe(409);
    const all = await prisma.ledgerEntry.aggregate({ where: { settlementId: s.id }, _sum: { amountPaise: true } });
    expect(all._sum.amountPaise).toBe(0);
    expect(await prisma.notification.count({ where: { userId: w.sA.admin.id, kind: 'payout_sent' } })).toBe(1);
    expect(fakeGw().calls.find((c) => c.op === 'payout')!.args).toMatchObject({ amountPaise: s.netPaise });
  });

  it('hold and re-approve; only finance/super may act', async () => {
    await weekOfActivity();
    const { created } = (await api(w.uh.finance).post('/v1/admin/settlements/run', {})).body;
    const s = created[0];
    expect((await api(w.uh.ops).post(`/v1/admin/settlements/${s.id}/approve`)).statusCode).toBe(403);
    expect((await api(w.uh.support).post('/v1/admin/settlements/run', {})).statusCode).toBe(403);
    expect((await api(w.uh.finance).post(`/v1/admin/settlements/${s.id}/hold`, { reason: 'GST mismatch' })).body).toMatchObject({ status: 'on_hold', holdReason: 'GST mismatch' });
    expect((await api(w.uh.super).post(`/v1/admin/settlements/${s.id}/approve`)).body.status).toBe('approved');
  });

  it('TDS: every line is exactly tds_bps of its gross (refunds, at-clinic and the TDS setting included)', async () => {
    await weekOfActivity();
    await prisma.setting.create({ data: { key: 'tds_bps', value: 100 } });
    const { invalidateSettings } = await import('../src/services/settings.js');
    invalidateSettings();
    const { created } = (await api(w.uh.finance).post('/v1/admin/settlements/run', {})).body;
    expect(created.length).toBe(2);
    for (const s of created) {
      expect(s.tdsPaise).toBe(bps(s.grossPaise, 100));
      const tax = await prisma.ledgerEntry.aggregate({ where: { account: 'tax', kind: 'tds', memo: { contains: s.id } }, _sum: { amountPaise: true } });
      expect(tax._sum.amountPaise).toBe(s.tdsPaise);
    }
    const tds = await api(w.uh.finance).get('/v1/admin/settlements/tds.csv');
    for (const line of tds.body.trim().split('\n').slice(1, -1)) expect(line).toContain(',1.00%,');
  });

  it('a refund after payout lands in the next settlement', async () => {
    const x = await weekOfActivity();
    const { created } = (await api(w.uh.finance).post('/v1/admin/settlements/run', {})).body;
    const s = created.find((c: any) => c.hospitalId === w.A.h.id);
    await api(w.uh.finance).post(`/v1/admin/settlements/${s.id}/approve`);
    await api(w.uh.finance).post(`/v1/admin/settlements/${s.id}/pay`);
    await api(w.uh.finance).post('/v1/admin/refunds', { bookingId: x.b1.id, amountPaise: 10000, reason: 'late complaint' });
    const next = await runSettlements({ from: istWeekStart(new Date()), to: new Date(istWeekStart(new Date()).getTime() + 7 * 86_400_000) }, { hospitalId: w.A.h.id });
    expect(next).toHaveLength(1);
    expect(next[0]!.refundsPaise).toBe(10000);
    expect(next[0]!.netPaise).toBeLessThan(0);
  });

  it('hospital sees its payouts and the CSV statement; other hospitals cannot', async () => {
    await weekOfActivity();
    const { created } = (await api(w.uh.finance).post('/v1/admin/settlements/run', {})).body;
    const s = created.find((c: any) => c.hospitalId === w.A.h.id);
    const p = await api(w.sA.admin).get('/v1/hospital/payouts');
    expect(p.body.items.map((x: any) => x.id)).toEqual([s.id]);
    const csv = await api(w.sA.admin).get(`/v1/hospital/settlements/${s.id}/statement.csv`);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.body).toContain('booking,date,type');
    expect(csv.body).toContain('TOTAL');
    expect((await api(w.sB.admin).get(`/v1/hospital/settlements/${s.id}/statement.csv`)).statusCode).toBe(403);
    expect((await api(w.sA.desk).get(`/v1/hospital/settlements/${s.id}/statement.csv`)).statusCode).toBe(403);
    expect((await api(w.uh.finance).get(`/v1/admin/settlements/${s.id}/statement.csv`)).statusCode).toBe(200);
    const list = await api(w.uh.finance).get('/v1/admin/settlements', { query: { period: new Date(previousWeek().from.getTime() + 330 * 60_000).toISOString().slice(0, 10) } });
    expect(list.body.items).toHaveLength(2);
    expect((await api(w.uh.finance).get(`/v1/admin/settlements/${s.id}`)).body.entries.length).toBeGreaterThan(5);
  });

  it('pay needs a linked account and a positive net', async () => {
    await weekOfActivity();
    await prisma.hospital.update({ where: { id: w.B.h.id }, data: { bankAccountRef: null } });
    const { created } = (await api(w.uh.finance).post('/v1/admin/settlements/run', {})).body;
    const sB = created.find((c: any) => c.hospitalId === w.B.h.id);
    await api(w.uh.finance).post(`/v1/admin/settlements/${sB.id}/approve`);
    expect((await api(w.uh.finance).post(`/v1/admin/settlements/${sB.id}/pay`)).body.error.code).toBe('no_bank_account');
  });
});

export { at, day };
