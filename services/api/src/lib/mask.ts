/** Mask phone numbers and emails so no PII reaches logs. */
export function maskTarget(t: string | null | undefined): string {
  if (!t) return '';
  if (t.includes('@')) {
    const [u, d] = t.split('@');
    return `${(u ?? '').slice(0, 1)}***@${d}`;
  }
  return t.length > 4 ? `${'*'.repeat(t.length - 4)}${t.slice(-4)}` : '****';
}

const PHONE_RE = /\+?\d[\d\s-]{8,}\d/g;
const EMAIL_RE = /[\w.+-]+@[\w-]+\.[\w.]+/g;
export function scrubText(s: string): string {
  return s.replace(EMAIL_RE, (m) => maskTarget(m)).replace(PHONE_RE, (m) => maskTarget(m.replace(/[\s-]/g, '')));
}
