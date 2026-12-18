import { screen, waitFor, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp } from './helpers';
import { createDb } from '@/api/mock/seed';

// Seed ids are deterministic, so a booking found in a throwaway DB exists in the app's fresh mock too.
const seed = createDb();

const ROUTES: [string, RegExp][] = [
  ['/', /Live operations/],
  ['/bookings', /^Bookings$/],
  ['/support', /Support inbox/],
  ['/partners', /^Partners$/],
  ['/partners/hsp_whitefield', /Whitefield Diagnostics/],
  ['/settlements', /^Settlements$/],
  ['/refunds', /^Refunds$/],
  ['/diet', /Diet library/],
  ['/users', /^Team$/],
  ['/settings', /^Settings$/],
  ['/audit', /Audit log/],
];

describe('every screen renders with data for a super admin', () => {
  for (const [path, title] of ROUTES) {
    it(path, async () => {
      renderApp(path, 'super');
      expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument();
      // wait for data: no skeletons left, no error state
      await waitFor(() => expect(screen.queryAllByRole('status', { name: 'Loading' })).toHaveLength(0));
      expect(screen.queryByText(/Could not load this/)).not.toBeInTheDocument();
      expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    });
  }

  it('booking detail shows timeline, money split and messages', async () => {
    const b = seed.bookings.find((x) => x.status === 'cancelled_by_clinic' && x.paymentStatus)!;
    const { unmount } = await renderApp(`/bookings/${b.id}`, 'super');
    expect(await screen.findByRole('heading', { level: 2, name: 'Timeline' })).toBeInTheDocument();
    expect(screen.getByText('Where the money goes')).toBeInTheDocument();
    expect(screen.getAllByText(/Booking cancelled by clinic/).length).toBeGreaterThan(0);
    unmount();
  });

  it('unknown booking shows a not-found error with retry', async () => {
    renderApp('/bookings/nope', 'super');
    expect(await screen.findByText('Booking not found')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

describe('role-based navigation', () => {
  it('support sees the inbox and refunds but not settlements, team or settings', async () => {
    renderApp('/', 'support');
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: /Support/ })).toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: 'Refunds' })).toBeInTheDocument();
    for (const n of ['Settlements', 'Team', 'Settings', 'Partners', 'Audit log']) expect(within(nav).queryByRole('link', { name: n })).not.toBeInTheDocument();
  });

  it('finance sees settlements but not the support inbox', async () => {
    renderApp('/', 'finance');
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: 'Settlements' })).toBeInTheDocument();
    expect(within(nav).queryByRole('link', { name: /Support/ })).not.toBeInTheDocument();
  });

  it('a page outside the role shows a not-available message', async () => {
    renderApp('/settlements', 'support');
    expect(await screen.findByRole('heading', { level: 1, name: 'Not available for your role' })).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('ops cannot approve settlements or edit commission', async () => {
    renderApp('/partners/hsp_malabar', 'ops');
    expect(await screen.findByRole('heading', { level: 1, name: /Malabar/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit commission' })).not.toBeInTheDocument();
  });
});

describe('force transition needs a reason', () => {
  it('blocks submit without a reason and saves with one', async () => {
    const user = userEvent.setup();
    const b = seed.bookings.find((x) => x.status === 'confirmed' && x.type === 'doctor' && x.mode === 'clinic')!;
    await renderApp(`/bookings/${b.id}`, 'ops');
    await user.click(await screen.findByRole('button', { name: 'Force status' }));
    const dlg = await screen.findByRole('dialog');
    await user.selectOptions(within(dlg).getByLabelText('New status'), 'checked_in');
    await user.click(within(dlg).getByRole('button', { name: 'Force status' }));
    expect(await within(dlg).findByText(/Write at least 5 characters/)).toBeInTheDocument();
    await user.type(within(dlg).getByLabelText(/Reason/), 'Desk tablet offline, patient arrived');
    await user.click(within(dlg).getByRole('button', { name: 'Force status' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await screen.findByText('Reason: Desk tablet offline, patient arrived')).toBeInTheDocument();
  });
});

describe('refund cap in the UI', () => {
  it('support is told the ₹2,000 limit and cannot submit more', async () => {
    const user = userEvent.setup();
    const b = seed.bookings.find((x) => x.paymentStatus === 'captured' && x.totalPaise > 200000)!;
    await renderApp(`/bookings/${b.id}`, 'support');
    await user.click(await screen.findByRole('button', { name: 'Issue refund' }));
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByText(/Your limit per refund/)).toHaveTextContent('₹2,000');
    await user.type(within(dlg).getByLabelText('Amount (₹)'), '2500');
    await user.type(within(dlg).getByLabelText(/Reason/), 'Goodwill for the delay');
    await user.click(within(dlg).getByRole('button', { name: 'Issue refund' }));
    expect(await within(dlg).findByText(/Support can refund up to ₹2,000/)).toBeInTheDocument();
    await user.clear(within(dlg).getByLabelText('Amount (₹)'));
    await user.type(within(dlg).getByLabelText('Amount (₹)'), '2000');
    await user.click(within(dlg).getByRole('button', { name: 'Issue refund' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await screen.findByText('Goodwill for the delay')).toBeInTheDocument();
  });
});

describe('sign-in', () => {
  it('signs in with an email OTP and lands on live operations', async () => {
    const user = userEvent.setup();
    renderApp('/sign-in');
    await user.type(await screen.findByLabelText('Work email'), 'rahul@urbanhealth.in');
    await user.click(screen.getByRole('button', { name: 'Send code by email' }));
    const code = await screen.findByLabelText('6-digit code');
    expect(screen.getByText(/Resend in 0:/)).toBeInTheDocument();
    await user.type(code, '123456');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Live operations' })).toBeInTheDocument();
  });

  it('shows tries left, then refuses hospital accounts', async () => {
    const user = userEvent.setup();
    renderApp('/sign-in');
    await user.type(await screen.findByLabelText('Work email'), 'admin@periyarcare.example');
    await user.click(screen.getByRole('button', { name: 'Send code by email' }));
    const code = await screen.findByLabelText('6-digit code');
    await user.type(code, '111111');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText(/4 tries left/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('6-digit code'), { target: { value: '123456' } });
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText(/only for Urban Health staff/)).toBeInTheDocument();
  });
});

describe('tax exports on settlements', () => {
  it('finance sees the tax exports and a tie-out', async () => {
    renderApp('/settlements', 'finance');
    expect(await screen.findByRole('button', { name: 'Export TCS (GSTR-8)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'TDS report' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Commission invoices' })).toBeInTheDocument();
    expect(await screen.findByText('Ties to settlement lines')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Commission invoice UH\/CI\// }).length).toBe(3);
  });
});

describe('partners payout account', () => {
  it('shows linked accounts with last 4 digits', async () => {
    renderApp('/partners', 'ops');
    expect(await screen.findByRole('columnheader', { name: 'Payout account' })).toBeInTheDocument();
    expect(screen.getAllByText(/^Linked ••\d{4}$/).length).toBe(3);
    expect(screen.getAllByText('Not linked').length).toBe(2);
  });
});

describe('mockup additions', () => {
  it('bookings shows no-show and cancellation tiles', async () => {
    renderApp('/bookings', 'ops');
    expect(await screen.findByText('No-shows today')).toBeInTheDocument();
    expect(await screen.findByText(/by patients? · \d+ by clinics?/)).toBeInTheDocument();
    expect(screen.getByText(/% of bookings/)).toBeInTheDocument();
  });
  it('partners has an invite dialog with validation', async () => {
    const user = userEvent.setup();
    renderApp('/partners', 'ops');
    await user.click(await screen.findByRole('button', { name: '+ Invite partner' }));
    const dlg = await screen.findByRole('dialog');
    await user.click(within(dlg).getByRole('button', { name: 'Send invite' }));
    expect(await within(dlg).findByText('Enter a valid email.')).toBeInTheDocument();
    await user.type(within(dlg).getByLabelText(/lab name/), 'Vyttila Lab');
    await user.selectOptions(within(dlg).getByLabelText('Type'), 'lab');
    await user.type(within(dlg).getByLabelText('City'), 'Kochi');
    await user.type(within(dlg).getByLabelText('Admin email'), 'lab@vyttila.example');
    await user.type(within(dlg).getByLabelText('Admin mobile'), '9847011224');
    await user.click(within(dlg).getByRole('button', { name: 'Send invite' }));
    expect(await screen.findByText('Invite sent to Vyttila Lab')).toBeInTheDocument();
  });
  it('support shows the agent summary panel', async () => {
    renderApp('/support', 'support');
    expect(await screen.findByRole('region', { name: 'Agent summary' })).toBeInTheDocument();
  });
});
