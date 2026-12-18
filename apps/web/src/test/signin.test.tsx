import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp } from './utils';

describe('OTP sign-in screen', () => {
  it('shows attempts left on a wrong code, starts the 30 s resend timer, then signs in and routes by role', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/signin');
    await user.type(await screen.findByLabelText('Work phone or email'), 'lab@lakeshore.in');
    await user.click(screen.getByRole('button', { name: 'Send code by email' }));
    const code = await screen.findByLabelText('6-digit code');
    expect(screen.getByRole('button', { name: /Resend in \d+s/ })).toBeDisabled();
    await user.type(code, '111111');
    await user.click(screen.getByRole('button', { name: 'Verify and sign in' }));
    expect(await screen.findByText(/Wrong code\. 4 tries left/)).toBeInTheDocument();
    await user.type(screen.getByLabelText('6-digit code'), '123456');
    await user.click(screen.getByRole('button', { name: 'Verify and sign in' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/lab'));
  });

  it('offers email when WhatsApp delivery fails', async () => {
    const user = userEvent.setup();
    renderApp('/signin');
    await user.type(await screen.findByLabelText('Work phone or email'), '+91 98110 00005');
    await user.click(screen.getByRole('button', { name: 'Send code on WhatsApp' }));
    expect(await screen.findByText(/could not send the code on WhatsApp/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Get code by email instead' }));
    expect(await screen.findByLabelText('6-digit code')).toBeInTheDocument();
  });
});
