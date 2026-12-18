import { useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { auth as authApi } from '@/api/endpoints';
import { IS_MOCK, isApiError } from '@/api/http';
import type { OtpChannel, OtpSendResult } from '@/api/types';
import { useAuth } from '@/auth';
import { Button, Field, Input } from '@/components/ui';
import { homeFor } from '@/lib/roles';
import { Logo } from '@/layout/Shell';
import { S } from '@/strings';

const DEMO = [
  ['Hospital admin', 'admin@lakeshore.in'], ['Hospital admin · onboarding', 'admin@fortwellness.in'], ['Front desk', 'desk@lakeshore.in'],
  ['Doctor', 'anil@lakeshore.in'], ['Dietitian', 'ann@lakeshore.in'], ['Lab staff', 'lab@lakeshore.in'], ['Home collector', 'collector@lakeshore.in'],
] as const;

export function SignIn() {
  const { status, user, signIn } = useAuth();
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const [target, setTarget] = useState('');
  const [challenge, setChallenge] = useState<OtpSendResult | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [emailOffer, setEmailOffer] = useState(false);
  const [busy, setBusy] = useState(false);
  const [left, setLeft] = useState(0);
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (left <= 0) return;
    const t = setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [left]);
  useEffect(() => { if (challenge) codeRef.current?.focus(); }, [challenge]);

  if (status === 'signed_in' && user) return <Navigate to={sp.get('next') || homeFor(user.role)} replace />;

  const isEmail = target.includes('@');
  const send = async (channel: OtpChannel) => {
    setError(null); setEmailOffer(false); setBusy(true);
    try {
      const r = await authApi.sendOtp(target.trim(), channel);
      setChallenge(r); setCode(''); setLeft(r.resendAfterSec);
    } catch (e) {
      if (isApiError(e) && e.code === 'channel_failed') setEmailOffer(true);
      if (isApiError(e) && e.code === 'resend_too_soon') setLeft((e.details as { retryAfterSec?: number })?.retryAfterSec ?? 30);
      setError(isApiError(e) ? e.message : S.common.errorTitle);
    } finally { setBusy(false); }
  };
  const verify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!challenge) return;
    if (!/^\d{6}$/.test(code)) { setError('Enter the 6-digit code.'); return; }
    setBusy(true); setError(null);
    try {
      const r = await authApi.verifyOtp(challenge.challengeId, code);
      signIn(r.access, r.user);
      nav(sp.get('next') || homeFor(r.user.role), { replace: true });
    } catch (err) {
      if (isApiError(err) && ['locked', 'expired', 'invalid_challenge'].includes(err.code)) { setChallenge(null); setLeft(0); }
      setError(isApiError(err) ? err.message : S.common.errorTitle);
      setCode('');
    } finally { setBusy(false); }
  };

  return (
    <div style={{ minHeight: '100vh', display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', background: 'var(--bg)' }} className="signin">
      <style>{'@media (max-width: 860px){.signin{grid-template-columns:1fr!important}.signin-hero{display:none!important}}'}</style>
      <aside className="signin-hero" style={{ background: 'var(--sidebar-grad)', color: '#fff', padding: 48, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
        <div className="row" style={{ fontWeight: 800, fontSize: 18 }}><Logo />{S.brand} partners</div>
        <div className="stack" style={{ maxWidth: 440 }}>
          <h1 style={{ fontSize: 38, lineHeight: 1.1, letterSpacing: -1.2 }}>Run your clinic, lab and front desk in one place.</h1>
          <p style={{ color: 'var(--on-dark-muted)', fontWeight: 600, fontSize: 16, margin: 0 }}>Today's queue, schedules, home collections, prescriptions and weekly payouts.</p>
        </div>
        <div className="small" style={{ color: 'var(--on-dark-muted)' }}>urbanhealth.in</div>
      </aside>
      <main className="main" style={{ display: 'grid', placeItems: 'center' }}>
        <div className="card" style={{ width: '100%', maxWidth: 440, padding: 28, gap: 18 }}>
          <div className="stack-sm"><h1 style={{ fontSize: 24 }}>{S.auth.title}</h1><div className="muted" style={{ fontWeight: 600 }}>{S.auth.sub}</div></div>
          {!challenge ? (
            <form className="stack" onSubmit={(e) => { e.preventDefault(); void send(isEmail ? 'email' : 'whatsapp'); }}>
              <Field label={S.auth.target} hint={S.auth.targetHint} error={error ?? undefined}>
                {(id, d) => <Input id={id} aria-describedby={d} value={target} onChange={(e) => setTarget(e.target.value)} autoComplete="username" inputMode={isEmail ? 'email' : 'text'} placeholder="+91 98xxx xxxxx or name@hospital.in" invalid={!!error} required />}
              </Field>
              <Button type="submit" variant="primary" size="lg" block loading={busy} disabled={!target.trim() || left > 0}>{left > 0 ? S.auth.resendIn(left) : isEmail ? S.auth.email : S.auth.whatsapp}</Button>
              {emailOffer && !isEmail && <Button variant="outline" onClick={() => void send('email')} disabled={busy}>{S.auth.getByEmail}</Button>}
            </form>
          ) : (
            <form className="stack" onSubmit={verify}>
              <div className="note info">{S.auth.sentTo(target, challenge.channel === 'whatsapp' ? 'WhatsApp' : 'email')}</div>
              <Field label={S.auth.codeLabel} error={error ?? undefined}>
                {(id, d) => <Input ref={codeRef} id={id} aria-describedby={d} className="otp-input" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" maxLength={6} invalid={!!error} />}
              </Field>
              <Button type="submit" variant="primary" size="lg" block loading={busy}>{S.auth.verify}</Button>
              <div className="row-wrap between">
                <Button variant="link" disabled={left > 0 || busy} onClick={() => void send(challenge.channel)}>{left > 0 ? S.auth.resendIn(left) : S.auth.resend}</Button>
                {challenge.channel === 'whatsapp' && <Button variant="link" disabled={left > 0 || busy} onClick={() => void send('email')}>{S.auth.getByEmail}</Button>}
              </div>
              <Button variant="ghost" onClick={() => { setChallenge(null); setError(null); }}>{S.auth.change}</Button>
            </form>
          )}
          {IS_MOCK && !challenge && (
            <div className="stack-sm">
              <div className="eyebrow">{S.auth.demo}</div>
              <div className="row-wrap">
                {DEMO.map(([l, t]) => <Button key={t} size="sm" variant="ghost" onClick={() => setTarget(t)}>{l}</Button>)}
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
