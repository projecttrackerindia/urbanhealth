import { rupees } from '@uh/shared';
export { rupees };
export const maskPhone = (p: string | null | undefined) => {
  if (!p) return '';
  const d = p.replace(/\D/g, '').slice(-10);
  return `+91 ${d.slice(0, 2)}••• ••${d.slice(-3)}`;
};
export const normalisePhone = (input: string) => {
  const d = input.replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '').replace(/^0(?=\d{10}$)/, '');
  return /^[6-9]\d{9}$/.test(d) ? `+91${d}` : null;
};
export const formatPhoneInput = (input: string) => {
  const d = input.replace(/\D/g, '').slice(0, 10);
  return d.length > 5 ? `${d.slice(0, 5)} ${d.slice(5)}` : d;
};
export const initials = (name: string) => name.replace(/^Dr\.?\s+/i, '').split(/\s+/).filter(Boolean).slice(0, 2).map((s) => s[0]!.toUpperCase()).join('');
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** '14-03-1994' <-> '1994-03-14' */
export const dobToIso = (s: string) => {
  const m = s.trim().match(/^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4})$/);
  if (!m) return null;
  const [, d, mo, y] = m;
  const iso = `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
  const dt = new Date(`${iso}T00:00:00Z`);
  if (isNaN(dt.getTime()) || dt.getUTCDate() !== Number(d) || dt.getTime() > Date.now() || Number(y) < 1900) return null;
  return iso;
};
export const isoToDob = (iso?: string | null) => (iso ? iso.split('-').reverse().join('-') : '');
