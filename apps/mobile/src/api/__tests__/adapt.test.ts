import * as A from '../adapt';
import { ApiError, createApiClient } from '../client';
import type * as W from '../wire';

const hit: W.WProviderHit = {
  kind: 'doctor', id: 'p1', name: 'Dr. A', qualification: 'MBBS', experienceYears: 5, gender: 'female', languages: ['Malayalam'], specialties: ['Heart'],
  photoUrl: null, clinicFeePaise: 50000, videoFeePaise: null, modes: ['clinic'], hospital: { id: 'h1', name: 'H', area: 'Kakkanad', city: 'Kochi' },
  rank: 1, distanceKm: 2.4, nextSlotAt: '2026-12-19T05:00:00.000Z', rating: null, ratingCount: 0, feePaise: 50000,
};
const booking = (over: Partial<W.WBooking> = {}): W.WBooking => ({
  id: 'b1', code: 'L5', type: 'lab', mode: 'home', status: 'confirmed', statusLabel: 'Confirmed', patientId: 'pt', customerId: 'u', hospitalId: 'h1', branchId: null,
  providerId: null, labTestIds: ['t1', 't2'], startsAt: '2026-12-19T01:30:00.000Z', endsAt: '2026-12-19T02:30:00.000Z', addressId: 'a1', payMode: 'online',
  feePaise: 1000, platformFeePaise: 1900, discountPaise: 0, totalPaise: 2900, paidAtClinic: false, notes: null, cancelReason: null, cancelledBy: null,
  followUpOfId: null, rescheduledFromId: null, rescheduleCount: 0, tokenNo: null, videoRoomId: null, collectorUserId: null, collectorEtaMin: null,
  createdAt: '2026-12-18T00:00:00.000Z', hospital: { id: 'h1', name: 'Cochin Diagnostics', area: '', city: 'Kochi' }, patient: { id: 'pt', name: 'Priya', relation: 'self' }, ...over,
});

describe('wire → view adapters', () => {
  it('maps a search hit (rating null → 0, distance onto hospital, next slot mode)', () => {
    const r = A.search({ items: [hit], nextCursor: '20', total: 30 });
    expect(r).toMatchObject({ total: 30, nextCursor: '20', items: [{ kind: 'provider', provider: { ratingAvg: 0, hospital: { distanceKm: 2.4 }, nextSlot: { mode: 'clinic' } } }] });
  });
  it('maps lab tests (feePaise → pricePaise, packages by size)', () => {
    const t = A.labTest({ id: 't', name: 'Thyroid', code: 'T', includes: ['T3', 'T4', 'TSH'], sampleType: 'Blood', fastingHours: 0, feePaise: 49900, homeCollection: true, tatHours: 24, hospital: hit.hospital });
    expect(t).toMatchObject({ pricePaise: 49900, labName: 'H', hospitalId: 'h1', isPackage: true });
  });
  it('titles lab bookings without test names from the count, and uses provider names otherwise', () => {
    expect(A.bookingSummary(booking()).title).toBe('Lab tests (2)');
    expect(A.bookingSummary(booking({ labTests: [{ id: 't1', name: 'CBC', priceP: 1 }, { id: 't2', name: 'HbA1c', priceP: 1 }] })).title).toBe('CBC, HbA1c');
    expect(A.bookingSummary(booking({ type: 'doctor', provider: { id: 'p', name: 'Dr. B', kind: 'doctor', qualification: 'MD', photoUrl: null } }))).toMatchObject({ title: 'Dr. B', subtitle: 'MD · Cochin Diagnostics' });
  });
  it('maps consents both ways', () => {
    expect(A.consents({ whatsapp: false, shareReports: true, marketing: false })).toEqual({ shareReports: true, whatsappUpdates: false });
    expect(A.consentsBody({ shareReports: true, whatsappUpdates: false })).toEqual({ shareReports: true, whatsapp: false });
  });
  it('treats an incomplete profile as a new user and drops nulls from bodies', () => {
    const user: W.WUser = { id: 'u', phone: '+91', email: null, name: null, role: 'customer', hospitalId: null, gender: null, dob: null, city: null, profileComplete: false };
    expect(A.auth({ access: 'a', refresh: 'r', accessExpiresIn: 900, user, isNew: false }).isNew).toBe(true);
    expect(A.dropNulls({ a: 1, b: null, c: undefined, d: '' })).toEqual({ a: 1, d: '' });
  });
  it('builds a sample diet week from videos when no dietitian plan exists', () => {
    const v = (id: string, steps = 1): W.WDietVideo => ({ id, title: id, dishName: id, region: 'Kerala', dietTags: ['veg'], youtubeId: '', youtubeUrl: '', thumbnailUrl: '', durationSec: 240, steps: Array(steps).fill('s'), published: true });
    const r = A.dietWeek({ preference: null, plan: null, videos: [v('prep', 4), v('a'), v('b'), v('c')], dietitian: null });
    expect(r.isSample).toBe(true);
    expect(r.mealPrep?.id).toBe('prep');
    expect(r.week).toHaveLength(7);
    expect(r.week[0].meals.every((m) => m.videoId && m.videoId !== 'prep')).toBe(true);
  });
});

describe('API error envelope', () => {
  it('flattens error.details into ApiError.details', async () => {
    const c = createApiClient({
      transport: async () => ({ status: 425, body: { error: { code: 'too_early', message: 'Wait', details: { opensAt: '2026-12-18T10:00:00Z' } } } }),
      tokens: { getAccess: () => 'x', getRefresh: () => null, setTokens: () => {}, clear: () => {} },
    });
    const e = await c.get('/x').catch((x) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect(e).toMatchObject({ code: 'too_early', status: 425, details: { opensAt: '2026-12-18T10:00:00Z' } });
  });
});
