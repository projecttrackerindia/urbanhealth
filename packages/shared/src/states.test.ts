import { describe, expect, it } from 'vitest';
import { BOOKING_STATUSES, ROLES, TERMINAL, UH_ROLES, canTransition, flowFor, nextStatuses, STATUS_LABEL, CODE_PREFIX, type BookingStatus, type Role } from './states';

const FLOWS = [
  ['doctor', 'clinic'], ['doctor', 'video'], ['diet', 'clinic'], ['diet', 'video'], ['lab', 'home'], ['lab', 'lab_visit'],
] as const;

describe('state machines', () => {
  it('has a label for every status', () => {
    for (const s of BOOKING_STATUSES) expect(STATUS_LABEL[s]).toBeTruthy();
  });

  it('code prefixes', () => {
    expect(CODE_PREFIX).toEqual({ doctor: 'B', lab: 'L', diet: 'D' });
  });

  it('terminal statuses have no outgoing edges in any flow', () => {
    for (const [t, m] of FLOWS) for (const s of TERMINAL) expect(flowFor(t, m)[s]).toBeUndefined();
  });

  it('every edge accepts its listed roles and rejects all others (non-UH)', () => {
    for (const [t, m] of FLOWS) {
      const flow = flowFor(t, m);
      for (const [from, edges] of Object.entries(flow)) {
        for (const e of edges!) {
          for (const r of ROLES) {
            if (UH_ROLES.includes(r)) continue;
            const res = canTransition(t, m, from as BookingStatus, e.to, r);
            expect(res, `${t}/${m} ${from}->${e.to} as ${r}`).toEqual(e.by.includes(r) ? { ok: true } : { ok: false, code: 'forbidden' });
          }
        }
      }
    }
  });

  it('missing edges are invalid_transition for non-UH roles', () => {
    for (const [t, m] of FLOWS) {
      const flow = flowFor(t, m);
      for (const from of BOOKING_STATUSES) for (const to of BOOKING_STATUSES) {
        if (flow[from]?.some((e) => e.to === to)) continue;
        expect(canTransition(t, m, from, to, 'front_desk')).toEqual({ ok: false, code: 'invalid_transition' });
      }
    }
  });

  it('UH roles may force any move out of a non-terminal status, none out of a terminal one', () => {
    for (const r of UH_ROLES) {
      expect(canTransition('doctor', 'clinic', 'confirmed', 'completed', r)).toEqual({ ok: true });
      expect(canTransition('lab', 'home', 'processing', 'cancelled_by_clinic', r)).toEqual({ ok: true });
      for (const s of TERMINAL) expect(canTransition('doctor', 'clinic', s, 'confirmed', r)).toEqual({ ok: false, code: 'invalid_transition' });
    }
  });

  it('happy paths per contract §5', () => {
    const walk = (t: (typeof FLOWS)[number][0], m: (typeof FLOWS)[number][1], steps: [BookingStatus, Role][]) => {
      let cur: BookingStatus = 'pending_payment';
      for (const [to, r] of steps) { expect(canTransition(t, m, cur, to, r), `${cur}->${to}`).toEqual({ ok: true }); cur = to; }
    };
    walk('doctor', 'clinic', [['confirmed', 'system'], ['checked_in', 'front_desk'], ['with_doctor', 'doctor'], ['completed', 'doctor']]);
    walk('doctor', 'video', [['confirmed', 'system'], ['waiting_room', 'customer'], ['in_call', 'doctor'], ['completed', 'doctor']]);
    walk('diet', 'video', [['confirmed', 'system'], ['in_call', 'dietitian'], ['completed', 'dietitian']]);
    walk('lab', 'home', [['confirmed', 'system'], ['collector_assigned', 'lab_staff'], ['collector_on_way', 'collector'], ['sample_collected', 'collector'], ['processing', 'lab_staff'], ['report_ready', 'lab_staff']]);
    walk('lab', 'home', [['confirmed', 'system'], ['collector_assigned', 'lab_staff'], ['collector_on_way', 'collector'], ['collector_arrived', 'collector'], ['sample_collected', 'collector'], ['processing', 'lab_staff'], ['report_ready', 'lab_staff']]);
    expect(canTransition('lab', 'lab_visit', 'confirmed', 'collector_arrived', 'lab_staff')).toEqual({ ok: false, code: 'invalid_transition' });
    expect(canTransition('lab', 'home', 'collector_arrived', 'sample_collected', 'customer')).toEqual({ ok: false, code: 'forbidden' });
    walk('lab', 'lab_visit', [['confirmed', 'system'], ['checked_in', 'lab_staff'], ['sample_collected', 'lab_staff'], ['processing', 'lab_staff'], ['report_ready', 'lab_staff']]);
  });

  it('only the doctor completes; only desk/admin check in', () => {
    expect(canTransition('doctor', 'clinic', 'with_doctor', 'completed', 'front_desk')).toEqual({ ok: false, code: 'forbidden' });
    expect(canTransition('doctor', 'clinic', 'confirmed', 'checked_in', 'doctor')).toEqual({ ok: false, code: 'forbidden' });
    expect(canTransition('doctor', 'clinic', 'confirmed', 'checked_in', 'customer')).toEqual({ ok: false, code: 'forbidden' });
  });

  it('nextStatuses lists only moves the role may make', () => {
    expect(nextStatuses('doctor', 'clinic', 'confirmed', 'customer').sort()).toEqual(['cancelled_by_patient', 'rescheduled'].sort());
    expect(nextStatuses('lab', 'home', 'collector_on_way', 'collector').sort()).toEqual(['collector_arrived', 'no_show', 'sample_collected'].sort());
    expect(nextStatuses('lab', 'home', 'collector_arrived', 'collector').sort()).toEqual(['no_show', 'sample_collected'].sort());
    expect(nextStatuses('doctor', 'clinic', 'completed', 'doctor')).toEqual([]);
  });
});
