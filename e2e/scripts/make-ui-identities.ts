// Real-API UI runs: create extra sign-in identities per role so per-number OTP limits (30 s, 5/hour) don't block the suite.
// Writes .run/ui-identities.json: { "web/hospital_admin": [targets...], ... }. Run with: npx tsx scripts/make-ui-identities.ts
import fs from 'node:fs';
import path from 'node:path';
import { randomEmail, staff } from '../api/lib/http';
const FIX = JSON.parse(fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'fixtures.json'), 'utf8'));
const fx = (k: string): string => FIX[k];
const as = (k: string) => staff(k, fx(k));

const N = Number(process.env.E2E_IDS_PER_ROLE ?? 6);
const out: Record<string, string[]> = {};
const add = (k: string, t: string) => (out[k] ??= []).push(t);
const main = async () => {
  const h1 = await as('h1_admin');
  const lab = await as('lab_admin');
  const sup = await as('super');
  add('web/hospital_admin', fx('h1_admin')); add('web/front_desk', fx('h1_desk')); add('web/lab_staff', fx('lab_staff'));
  for (let i = 0; i < N; i++) {
    for (const [who, role, key] of [[h1, 'hospital_admin', 'web/hospital_admin'], [h1, 'front_desk', 'web/front_desk'], [lab, 'lab_staff', 'web/lab_staff']] as const) {
      const email = randomEmail();
      const r = await who.post('/hospital/staff', { name: `E2E ${role} ${i}`, email, role });
      if (r.status < 300) add(key, email); else console.error('staff invite failed', role, r.status, r.text.slice(0, 160));
    }
    for (const role of ['uh_ops', 'uh_support', 'uh_finance', 'uh_super']) {
      const email = randomEmail();
      const r = await sup.post('/admin/users', { name: `E2E ${role} ${i}`, email, role });
      if (r.status < 300) add(`admin/${role}`, email); else console.error('admin user failed', role, r.status, r.text.slice(0, 160));
    }
  }
  for (const k of ['super', 'ops', 'support', 'finance']) add(`admin/uh_${k}`, fx(k));
  out['mobile/customer'] = ['9876500001', '9876500002', '9876500004', '9876500005'];
  const f = path.join(path.dirname(new URL(import.meta.url).pathname), '..', '.run', 'ui-identities.json');
  fs.writeFileSync(f, JSON.stringify(out, null, 1));
  console.log(Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.length])));
};
main().catch((e) => { console.error(e); process.exit(1); });
