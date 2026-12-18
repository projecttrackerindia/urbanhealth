import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp, signInAs } from './utils';
import { AREA_ROLES, canAccess, homeFor } from '@/lib/roles';

describe('role guards', () => {
  it('maps every role to its home and areas', () => {
    expect(homeFor('hospital_admin')).toBe('/hospital');
    expect(homeFor('front_desk')).toBe('/desk');
    expect(homeFor('dietitian')).toBe('/doctor');
    expect(homeFor('collector')).toBe('/lab/collector');
    expect(homeFor('uh_ops')).toBe('/403');
    expect(homeFor('customer')).toBe('/403');
    expect(canAccess('front_desk', AREA_ROLES.hospital)).toBe(false);
    expect(canAccess('hospital_admin', AREA_ROLES.desk)).toBe(true);
    expect(canAccess('collector', AREA_ROLES.lab)).toBe(false);
    expect(canAccess(undefined, AREA_ROLES.doctor)).toBe(false);
  });

  it('sends a signed-out visitor to sign-in, keeping where they were going', async () => {
    const { router } = renderApp('/hospital/doctors');
    expect(await screen.findByText(/Sign in to Urban Health partners/i)).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/signin');
    expect(router.state.location.search).toContain(encodeURIComponent('/hospital/doctors'));
  });

  it('shows 403 when a doctor opens the hospital portal', async () => {
    await signInAs('anil@lakeshore.in');
    renderApp('/hospital');
    expect(await screen.findByText(/You do not have access to this page/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Go to my home/i })).toHaveAttribute('href', '/doctor');
  });

  it('shows 403 when a collector opens the lab board but lets them into home visits', async () => {
    await signInAs('collector@lakeshore.in');
    const { router } = renderApp('/lab');
    expect(await screen.findByText(/You do not have access/i)).toBeInTheDocument();
    await router.navigate('/lab/collector');
    expect(await screen.findByRole('heading', { name: /Today's collections/i })).toBeInTheDocument();
  });

  it('shows 403 for a role this app does not serve (Urban Health staff)', async () => {
    await signInAs('ops@urbanhealth.in');
    renderApp('/');
    expect(await screen.findByText(/admin console/i)).toBeInTheDocument();
  });

  it('lets the hospital admin into the portal and the front desk', async () => {
    await signInAs('admin@lakeshore.in');
    const { router } = renderApp('/hospital');
    expect(await screen.findByRole('heading', { name: 'Lakeshore Care Hospital' })).toBeInTheDocument();
    await router.navigate('/desk');
    expect(await screen.findByRole('heading', { name: /Today at the clinic/i })).toBeInTheDocument();
  });

  it('redirects / to the role home after sign-in', async () => {
    await signInAs('desk@lakeshore.in');
    const { router } = renderApp('/');
    await screen.findByRole('heading', { name: /Today at the clinic/i });
    expect(router.state.location.pathname).toBe('/desk');
  });
});
