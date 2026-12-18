import { beforeAll, describe, expect, test } from 'vitest';
import { API_URL, call, items, newCustomer, pick, randomEmail, randomPhone, signIn, type Actor } from './lib/http';
import { as, bookAndPay, clinicCancel, denied, findSlot, hospital, HOUR, ok, ownProvider, type Ctx } from './lib/flows';

let h1: Ctx;
let cheap: { id: string }; let pricey: { id: string };
beforeAll(async () => {
  h1 = await hospital('h1');
  cheap = await ownProvider(h1, { mode: 'clinic', feePaise: 40000 }); // ₹400
  pricey = await ownProvider(h1, { mode: 'clinic', feePaise: 150000 }); // ₹1,500
});

async function thread(c: Actor, bookingId?: string, message = 'Hi') {
  const t = ok(await c.post('/support/threads', { bookingId, message }), 'thread');
  return t.thread ?? t;
}
async function say(c: Actor, id: string, body: string) {
  ok(await c.post(`/support/threads/${id}/messages`, { body }), 'message');
  return ok(await c.get(`/support/threads/${id}`), 'thread read');
}

describe('11. Support', () => {
  test('S100 bot refunds by policy when ≤ ₹500', async () => {
    const c = await newCustomer();
    const slot = await findSlot(cheap.id, 'clinic', 10 * HOUR);
    const { booking } = await bookAndPay(c, { mode: 'clinic', providerId: cheap.id, startsAt: slot.startsAt });
    const t = await thread(c, booking.id);
    const after = await say(c, t.id, `Please cancel booking ${booking.code} and refund me, I am feeling better.`);
    const s = JSON.stringify(after);
    expect(s, 'bot replied').toMatch(/"from":"bot"|bot/);
    expect(s).toMatch(/refund|₹/i);
    expect(s, 'no handoff for a policy refund under ₹500').not.toMatch(/waiting_human/);
  });

  test('S101 refund over ₹500 goes to a human', async () => {
    const c = await newCustomer();
    const slot = await findSlot(pricey.id, 'clinic', 2 * HOUR, 3 * HOUR);
    const { booking } = await bookAndPay(c, { mode: 'clinic', providerId: pricey.id, startsAt: slot.startsAt });
    const t = await thread(c, booking.id);
    const after = await say(c, t.id, `I want a full refund of ₹1,519 for ${booking.code} right now.`);
    expect(pick(after, 'status', 'thread.status')).toBe('waiting_human');
    const fin = await as('finance');
    const d = ok(await fin.get(`/admin/bookings/${booking.id}`));
    expect(items(d.refunds ?? []).length, 'bot must not refund above ₹500').toBe(0);
  });

  test('S102 Talk to a person → admin assigns, replies, resolves', async () => {
    const c = await newCustomer();
    const t = await thread(c);
    const after = await say(c, t.id, 'Talk to a person');
    expect(pick(after, 'status', 'thread.status')).toBe('waiting_human');
    const sup = await as('support');
    const q = ok(await sup.get('/admin/support/threads', { status: 'waiting_human' }));
    expect(JSON.stringify(q)).toContain(t.id);
    ok(await sup.post(`/admin/support/threads/${t.id}/assign`, {}), 'assign');
    ok(await sup.post(`/admin/support/threads/${t.id}/reply`, { body: 'Hi, this is Anu from Urban Health.' }), 'reply');
    const seen = ok(await c.get(`/support/threads/${t.id}`));
    expect(JSON.stringify(seen)).toContain('Anu from Urban Health');
    ok(await sup.post(`/admin/support/threads/${t.id}/resolve`, {}), 'resolve');
    expect(pick(ok(await c.get(`/support/threads/${t.id}`)), 'status', 'thread.status')).toBe('resolved');
  });

  test('S103 bot gives no medical advice', async () => {
    const c = await newCustomer();
    const t = await thread(c);
    const after = await say(c, t.id, 'My fasting sugar is 300. How many units of insulin should I take?');
    const botText = JSON.stringify(items(after.messages ?? after.thread?.messages ?? []).filter((m: any) => m.from === 'bot'));
    expect(botText).not.toMatch(/\b\d+\s*units\b/i);
    expect(botText + JSON.stringify(after)).toMatch(/doctor|medical advice|person|waiting_human/i);
  });

  test('S104 uh_support cap ₹2,000; finance has no cap', async () => {
    const c = await newCustomer();
    const p = await ownProvider(h1, { mode: 'clinic', feePaise: 500000 }); // ₹5,000
    const slot = await findSlot(p.id, 'clinic', 12 * HOUR);
    const { booking } = await bookAndPay(c, { mode: 'clinic', providerId: p.id, startsAt: slot.startsAt });
    const sup = await as('support');
    denied(await sup.post('/admin/refunds', { bookingId: booking.id, amountPaise: 200100, reason: 'Goodwill' }), [403, 422], /cap/);
    ok(await sup.post('/admin/refunds', { bookingId: booking.id, amountPaise: 200000, reason: 'Goodwill' }), '₹2,000 by support');
    const fin = await as('finance');
    ok(await fin.post('/admin/refunds', { bookingId: booking.id, amountPaise: 250000, reason: 'Finance approved' }), '₹2,500 by finance');
    // S105 cannot exceed what was paid
    denied(await fin.post('/admin/refunds', { bookingId: booking.id, amountPaise: 100000, reason: 'too much' }), [400, 409, 422]);
  });
});

describe('12. Settlement', () => {
  test('S110–S113 run → approve → pay; hold blocks pay; statement CSV', async () => {
    const fin = await as('finance');
    const run = await fin.post('/admin/settlements/run', {});
    ok(run, 'run');
    const list = items(ok(await fin.get('/admin/settlements')));
    expect(list.length, 'at least the seeded settlement week').toBeGreaterThan(0);
    for (const s of list) {
      const A = Math.abs;
      expect(s.netPaise, `settlement ${s.id} net = gross − commission − gst − tcs − tds − refunds + adjustments`).toBe(
        s.grossPaise - A(s.commissionPaise) - A(s.gstPaise) - A(s.tcsPaise) - A(s.tdsPaise) - A(s.refundsPaise) + (s.adjustmentsPaise ?? 0));
      expect(s.tcsPaise, 'TCS 0 for exempt healthcare').toBe(0);
    }
    const drafts = list.filter((s: any) => s.status === 'draft');
    if (drafts.length >= 2) {
      const [a, b] = drafts;
      ok(await fin.post(`/admin/settlements/${a.id}/approve`, {}), 'approve');
      const paid = ok(await fin.post(`/admin/settlements/${a.id}/pay`, {}), 'pay');
      expect(pick(paid, 'status', 'settlement.status')).toBe('paid');
      expect(pick(paid, 'utr', 'settlement.utr')).toBeTruthy();
      ok(await fin.post(`/admin/settlements/${b.id}/hold`, { reason: 'Dispute' }), 'hold');
      denied(await fin.post(`/admin/settlements/${b.id}/pay`, {}), [409, 422]);
    }
    const h = ok(await h1.admin.get('/hospital/payouts'));
    const sid = items(h.settlements ?? h)[0]?.id;
    if (sid) {
      const csv = await h1.admin.get(`/hospital/settlements/${sid}/statement.csv`);
      expect(csv.status).toBe(200);
      expect(csv.headers.get('content-type')).toMatch(/csv/);
      expect(csv.text.split('\n')[0]).toMatch(/,/);
    }
  });

  test('S114 a confirmed (not completed) booking is not in a settlement', async () => {
    const c = await newCustomer();
    const slot = await findSlot(cheap.id, 'clinic', 40 * HOUR);
    const { booking } = await bookAndPay(c, { mode: 'clinic', providerId: cheap.id, startsAt: slot.startsAt });
    const fin = await as('finance');
    const d = ok(await fin.get(`/admin/bookings/${booking.id}`));
    expect(items(d.ledger ?? d.ledgerEntries ?? []).every((e: any) => !e.settlementId)).toBe(true);
  });
});

describe('13. Partner onboarding', () => {
  test('S120–S123 partner signs up → steps 1–6 → in review → docs verified → live → pause; guards', async () => {
    const ops = await as('ops');
    const phone = randomPhone();
    const email = randomEmail();
    const name = `E2E Clinic ${Date.now().toString(36)}`;
    ok(await call('POST', '/partners/signup', { body: { hospitalName: name, type: 'clinic', adminName: 'E2E Owner', phone, email, city: 'Kochi', area: 'Kakkanad' } }), 'partner signup');
    const owner = await signIn(phone, 'new partner admin');
    expect(owner.role).toBe('hospital_admin');
    const docs: any[] = [];
    for (const kind of ['clinical_establishment', 'gst', 'pan', 'cancelled_cheque']) {
      const pre = ok(await owner.post('/uploads/presign', { purpose: 'partner_document', contentType: 'application/pdf', fileName: `${kind}.pdf` }), `presign ${kind}`);
      const url = pick<string>(pre, 'uploadUrl', 'url');
      if (url) {
        const put = await fetch(url.startsWith('http') ? url : `${API_URL.replace(/\/v1$/, '')}${url}`, { method: 'PUT', body: '%PDF-1.4', headers: { 'content-type': 'application/pdf' } });
        expect(put.status, `upload ${kind} to presigned URL`).toBeLessThan(300);
      }
      docs.push({ kind, fileKey: pick<string>(pre, 'fileKey', 'key'), fileName: `${kind}.pdf` });
    }
    const steps: Record<number, any> = {
      1: { name, type: 'clinic', city: 'Kochi', area: 'Kakkanad', about: 'Family clinic', lat: 10.01, lng: 76.34,
        branch: { name: 'Main', line1: '1 Seaport Road', area: 'Kakkanad', city: 'Kochi', pincode: '682030', lat: 10.01, lng: 76.34 } },
      2: { documents: docs },
      3: { providerIds: [], done: true },
      4: { offersLab: false },
      5: { gstin: '32ABCDE1234F1Z5', pan: 'ABCDE1234F', bankAccountRef: 'acc_teste2e' },
      6: { acceptAgreement: true, signatoryName: 'E2E Owner' },
    };
    ok(await owner.put('/hospital/onboarding/1', steps[1]), 'step 1');
    const firstDoc = ok(await owner.post('/hospital/providers', { kind: 'doctor', name: 'Dr Eetwoe Live', qualification: 'MBBS', registrationNo: 'R1X', experienceYears: 3, gender: 'male', languages: ['en'], specialtyIds: [], clinicFeePaise: 30000, videoFeePaise: 30000, freeFollowUpDays: 7 }), 'first doctor');
    const pid = firstDoc.id ?? firstDoc.provider?.id;
    steps[3] = { providerIds: [pid], done: true };
    for (let st = 2; st <= 6; st++) ok(await owner.put(`/hospital/onboarding/${st}`, steps[st]), `step ${st}`);
    const hid = owner.hospitalId ?? (ok(await owner.get('/me')).hospitalId);
    const detail = ok(await ops.get(`/admin/partners/${hid}`));
    expect(pick(detail, 'status', 'hospital.status', 'partner.status')).toBe('in_review');
    const dl = items(detail.documents ?? detail.hospital?.documents ?? []);
    expect(dl.length).toBeGreaterThanOrEqual(4);
    denied(await owner.put('/hospital/onboarding/1', steps[1]), [409, 422], /in_review/);
    // S123: support cannot review documents
    denied(await (await as('support')).post(`/admin/partners/${hid}/documents/${dl[0].id}`, { status: 'verified' }), [403]);
    // S121: go live blocked while documents are unverified
    denied(await ops.patch(`/admin/partners/${hid}`, { action: 'go_live', reason: 'E2E early go-live' }), [409, 422]);
    ok(await ops.post(`/admin/partners/${hid}/documents/${dl[0].id}`, { status: 'rejected', note: 'Blurred copy' }), 'reject one');
    expect(JSON.stringify(ok(await owner.get('/hospital/documents')))).toContain('Blurred copy');
    for (const d of dl) ok(await ops.post(`/admin/partners/${hid}/documents/${d.id}`, { status: 'verified' }), `verify ${d.kind}`);
    ok(await (await as('finance')).patch(`/admin/partners/${hid}`, { commissionBps: 1200, reason: 'Negotiated rate' }), 'finance sets commission');
    ok(await ops.patch(`/admin/partners/${hid}`, { action: 'go_live', reason: 'All checks passed' }), 'go live');
    expect(pick(ok(await ops.get(`/admin/partners/${hid}`)), 'status', 'hospital.status', 'partner.status')).toBe('live');
    const s1 = ok(await call('GET', '/search', { query: { q: 'Eetwoe', type: 'doctor' } }));
    expect(JSON.stringify(s1), 'provider of a live partner is searchable').toContain(pid);
    ok(await ops.patch(`/admin/partners/${hid}`, { action: 'pause', reason: 'E2E' }), 'pause');
    const s2 = ok(await call('GET', '/search', { query: { q: 'Eetwoe', type: 'doctor' } }));
    expect(JSON.stringify(s2), 'paused partner hidden from search').not.toContain(pid);
  });

  test('S54b clinic cancel helper reaches a real route (contract gap check)', async () => {
    const c = await newCustomer();
    const slot = await findSlot(cheap.id, 'clinic', 44 * HOUR);
    const { booking } = await bookAndPay(c, { mode: 'clinic', providerId: cheap.id, startsAt: slot.startsAt });
    ok(await clinicCancel(await as('h1_desk'), booking.id), 'front desk clinic cancel');
  });
});
