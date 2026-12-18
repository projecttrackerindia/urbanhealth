import { buildTimeline } from '../bookingFlow';
import { routeFromLink, youtubeUrl } from '../links';

describe('deep links and notification routing', () => {
  it('maps scheme and web links to app routes', () => {
    expect(routeFromLink('urbanhealth://booking/bk_1')).toBe('/booking/bk_1');
    expect(routeFromLink('urbanhealth:///booking/bk_1/video')).toBe('/booking/bk_1/video');
    expect(routeFromLink('https://urbanhealth.in/app/prescription/rx_1?x=1')).toBe('/prescription/rx_1');
    expect(routeFromLink('/reports')).toBe('/reports');
    expect(routeFromLink('urbanhealth://admin/settings')).toBeNull();
  });
  it('maps notification data', () => {
    expect(routeFromLink({ bookingId: 'b1' })).toBe('/booking/b1');
    expect(routeFromLink({ prescriptionId: 'rx' })).toBe('/prescription/rx');
    expect(routeFromLink({ reportId: 'r1' })).toBe('/reports');
    expect(routeFromLink({ path: '/provider/pr_1' })).toBe('/provider/pr_1');
    expect(routeFromLink({})).toBeNull();
  });
  it('opens a YouTube search when a video has no id', () => {
    expect(youtubeUrl({ youtubeId: 'abc', title: 'x', dishName: 'x' })).toBe('https://www.youtube.com/watch?v=abc');
    expect(youtubeUrl({ youtubeId: '', title: 'Ragi idli', dishName: 'x' })).toContain('results?search_query=Ragi%20idli');
  });
});

describe('booking timeline', () => {
  const ev = (to: string) => ({ id: to, from: null, to: to as never, actorRole: 'system', at: '2026-12-18T05:00:00Z' });
  it('marks reached steps done and the current one', () => {
    const steps = buildTimeline({ type: 'lab', mode: 'home', status: 'collector_on_way', events: ['pending_payment', 'confirmed', 'collector_assigned', 'collector_on_way'].map(ev) });
    expect(steps.map((s) => [s.key, s.state])).toEqual([
      ['booked', 'done'], ['confirmed', 'done'], ['collector_assigned', 'done'], ['collector_on_way', 'current'],
      ['sample_collected', 'todo'], ['processing', 'todo'], ['report_ready', 'todo'],
    ]);
  });
  it('shows "Collector arrived" only when it happens', () => {
    const keys = (status: string, evs: string[]) => buildTimeline({ type: 'lab', mode: 'home', status: status as never, events: evs.map(ev) }).map((s) => `${s.key}:${s.state}`);
    // Not reached yet: no step for it.
    expect(keys('collector_on_way', ['confirmed', 'collector_assigned', 'collector_on_way'])).not.toContain('collector_arrived:todo');
    // Current step.
    expect(keys('collector_arrived', ['confirmed', 'collector_assigned', 'collector_on_way', 'collector_arrived'])).toContain('collector_arrived:current');
    // Skipped by the collector: absent; reached: done.
    expect(keys('report_ready', ['confirmed', 'collector_assigned', 'collector_on_way', 'sample_collected', 'processing', 'report_ready']).some((k) => k.startsWith('collector_arrived'))).toBe(false);
    expect(keys('processing', ['confirmed', 'collector_assigned', 'collector_on_way', 'collector_arrived', 'sample_collected', 'processing'])).toContain('collector_arrived:done');
  });
  it('shows side exits as a failed last step with the shared label', () => {
    const steps = buildTimeline({ type: 'doctor', mode: 'video', status: 'cancelled_by_clinic', events: ['pending_payment', 'confirmed', 'cancelled_by_clinic'].map(ev) });
    expect(steps.at(-1)).toMatchObject({ key: 'cancelled_by_clinic', state: 'failed', label: 'Cancelled by clinic' });
  });
});
