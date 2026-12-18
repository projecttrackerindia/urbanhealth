import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ScheduleEditor, validateWeek } from '@/pages/hospital/Schedule';
import { mockDb } from '@/mock/server';
import { renderWithProviders, signInAs } from './utils';

describe('schedule editor', () => {
  it('validates blocks locally', () => {
    expect(validateWeek([{ weekday: 1, start: '10:00', end: '09:00', mode: 'clinic', slotMinutes: 15, perSlot: 1 }])).toMatch(/End must be after start/);
    expect(validateWeek([
      { weekday: 1, start: '09:00', end: '12:00', mode: 'clinic', slotMinutes: 15, perSlot: 1 },
      { weekday: 1, start: '11:00', end: '13:00', mode: 'video', slotMinutes: 15, perSlot: 1 },
    ])).toMatch(/overlap/);
    expect(validateWeek([{ weekday: 1, start: '09:00', end: '12:00', mode: 'clinic', slotMinutes: 15, perSlot: 1 }])).toBeNull();
  });

  it('shows the 409 affected-bookings dialog and cancels + refunds on apply', async () => {
    const user = userEvent.setup();
    await signInAs('admin@lakeshore.in');
    const provider = mockDb().providers.find((p) => p.id === 'pr_1')!;
    const upcoming = () => mockDb().bookings.filter((b) => b.providerId === 'pr_1' && b.status === 'confirmed' && new Date(b.startsAt) > new Date());
    const before = upcoming().length;
    expect(before).toBeGreaterThan(0);
    renderWithProviders(<ScheduleEditor provider={provider} />);
    await screen.findByRole('group', { name: 'Weekly schedule' });

    // Remove every block: the whole week goes dark, so every future booking is affected.
    for (const btn of screen.getAllByRole('button', { name: /^Remove .* block$/ })) await user.click(btn);
    await user.click(screen.getByRole('button', { name: 'Save schedule' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(new RegExp(`${before} booked patients? affected`))).toBeInTheDocument();
    expect(within(dialog).getAllByRole('row')).toHaveLength(before + 1); // header + one per booking
    // "Go back" keeps everything as it was.
    expect(upcoming()).toHaveLength(before);

    await user.click(within(dialog).getByRole('button', { name: new RegExp(`Cancel ${before} and refund`) }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(upcoming()).toHaveLength(0);
    expect(mockDb().schedules.filter((s) => s.providerId === 'pr_1')).toHaveLength(0);
    const cancelled = mockDb().bookings.filter((b) => b.providerId === 'pr_1' && b.status === 'cancelled_by_clinic' && b.cancelReason === 'Schedule changed by the hospital');
    expect(cancelled).toHaveLength(before);
    // every paid one got a full refund including the platform fee
    for (const b of cancelled.filter((x) => x.paid)) expect(mockDb().refunds.find((r) => r.bookingId === b.id)?.amountPaise).toBe(b.totalPaise);
  });

  it('"Go back and edit" closes the dialog without saving', async () => {
    const user = userEvent.setup();
    await signInAs('admin@lakeshore.in');
    const provider = mockDb().providers.find((p) => p.id === 'pr_1')!;
    renderWithProviders(<ScheduleEditor provider={provider} />);
    await screen.findByRole('group', { name: 'Weekly schedule' });
    for (const btn of screen.getAllByRole('button', { name: /^Remove .* block$/ })) await user.click(btn);
    await user.click(screen.getByRole('button', { name: 'Save schedule' }));
    await user.click(await screen.findByRole('button', { name: 'Go back and edit' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(mockDb().schedules.filter((s) => s.providerId === 'pr_1').length).toBeGreaterThan(0);
  });
});
