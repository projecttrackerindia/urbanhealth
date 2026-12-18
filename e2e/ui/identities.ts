// Who to sign in as, per app and mode. Mock identities come from each app's in-memory mock seed;
// real identities come from e2e/fixtures.json (the API seed). Env UI_ID_<APP>_<ROLE> overrides.
import fs from 'node:fs';
import path from 'node:path';

export const MODE: 'mock' | 'real' = process.env.UI_MODE === 'real' ? 'real' : 'mock';
const FIX = JSON.parse(fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'fixtures.json'), 'utf8'));

const mock: Record<string, Record<string, string>> = {
  web: {
    hospital_admin: 'admin@lakeshore.in', front_desk: 'desk@lakeshore.in', doctor: 'anil@lakeshore.in', dietitian: 'ann@lakeshore.in',
    lab_staff: 'lab@lakeshore.in', collector: 'collector@lakeshore.in', h2_admin: 'admin@indirafamily.in',
  },
  admin: { uh_super: 'anita@urbanhealth.in', uh_ops: 'rahul@urbanhealth.in', uh_support: 'divya@urbanhealth.in', uh_finance: 'karthik@urbanhealth.in' },
  mobile: { customer: '9876543210', new_customer: '9' + String(Date.now()).slice(-9) },
};
const real: Record<string, Record<string, string>> = {
  web: {
    hospital_admin: FIX.h1_admin, front_desk: FIX.h1_desk, doctor: FIX.h1_doctor, dietitian: FIX.h1_dietitian,
    lab_staff: FIX.lab_staff, collector: FIX.collector1, h2_admin: FIX.h2_admin,
  },
  admin: { uh_super: FIX.super, uh_ops: FIX.ops, uh_support: FIX.support, uh_finance: FIX.finance },
  mobile: { customer: String(FIX.customer).replace(/^\+91/, ''), new_customer: '9' + String(Date.now()).slice(-9) },
};

const POOLF = path.join(path.dirname(new URL(import.meta.url).pathname), '..', '.run', 'ui-identities.json');
/** Real mode: rotate through extra identities (scripts/make-ui-identities.ts); index persists across worker restarts. */
function rotated(app: string, role: string): string | undefined {
  if (MODE !== 'real' || !fs.existsSync(POOLF)) return undefined;
  const pool = JSON.parse(fs.readFileSync(POOLF, 'utf8'))[`${app}/${role}`] as string[] | undefined;
  if (!pool?.length) return undefined;
  const idxF = POOLF.replace('.json', '-idx.json');
  let idx: Record<string, number> = {};
  try { idx = JSON.parse(fs.readFileSync(idxF, 'utf8')); } catch { /* first use */ }
  const i = idx[`${app}/${role}`] ?? 0;
  idx[`${app}/${role}`] = i + 1;
  fs.writeFileSync(idxF, JSON.stringify(idx));
  return pool[i % pool.length];
}

export function identity(app: string, role: string): string {
  const env = process.env[`UI_ID_${app.toUpperCase()}_${role.toUpperCase()}`];
  if (env) return env;
  const r = rotated(app, role);
  if (r) return r;
  const v = (MODE === 'real' ? real : mock)[app]?.[role];
  if (!v) throw new Error(`no ${MODE} identity for ${app}/${role} (set UI_ID_${app.toUpperCase()}_${role.toUpperCase()})`);
  return v;
}

export const BASE: Record<string, string> = {
  web: process.env.WEB_URL ?? 'http://localhost:5173',
  admin: process.env.ADMIN_URL ?? 'http://localhost:5174',
  site: process.env.SITE_URL_LOCAL ?? 'http://localhost:4321',
  mobile: process.env.MOBILE_URL ?? 'http://localhost:8081',
};
export const SIGNIN_ROUTE: Record<string, string> = { web: '/signin', admin: '/sign-in', mobile: '/sign-in', site: '/' };
