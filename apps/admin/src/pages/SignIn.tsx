import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api } from '@/api/endpoints';
import { ApiError, MOCK, errorMessage } from '@/api/client';
import type { OtpChannel, OtpSendRes } from '@/api/types';
import { useAuth } from '@/auth/AuthContext';
import { S } from '@/strings';

type Method = 'email' | 'phone';

export function SignIn() {
  const { completeSignIn } = useAuth();
  const nav = useNavigate();
  const loc = useLocation() as { state?: { from?: string } };
  const [method, setMethod] = useState<Method>('email');
  const [target, setTarget] = useState('');
  const [challenge, setChallenge] = useState<OtpSendRes | null>(null);
  const [code, setCode] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [errCode, setErrCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resendAt, setResendAt] = useState(0);
  const [tick, setTick] = useState(Date.now());
  const [locked, setLocked] = useState(false);
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => { const t = setInterval(() => setTick(Date.now()), 500); return () => clearInterval(t); }, []);
  useEffect(() => { if (challenge) codeRef.current?.focus(); }, [challenge]);
  const wait = Math.min(challenge?.resendInSec ?? 30, Math.max(0, Math.ceil((resendAt - tick) / 1000)));

  const validTarget = method === 'email' ? /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target.trim()) : /^(\+?91)?[6-9]\d{9}$/.test(target.replace(/[\s-]/g, ''));

  async function send(channel: OtpChannel) {
    setErr(null); setErrCode(null); setBusy(true);
    try {
      const r = await api.auth.send({ target: target.trim(), channel });
      setChallenge(r); setCode(''); setLocked(false);
      setResendAt(Date.now() + r.resendInSec * 1000);
    } catch (e) {
      setErr(errorMessage(e)); setErrCode(e instanceof ApiError ? e.code : null);
    } finally { setBusy(false); }
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    if (!challenge || code.length !== 6) return;
    setErr(null); setBusy(true);
    try {
      const r = await api.auth.verify({ challengeId: challenge.challengeId, code });
      await completeSignIn(r);
      nav(loc.state?.from ?? '/', { replace: true });
    } catch (e2) {
      setErr(errorMessage(e2));
      const c = e2 instanceof ApiError ? e2.code : null;
      setErrCode(c);
      if (c === 'too_many_attempts' || c === 'code_expired' || c === 'invalid_challenge') setLocked(true);
      if (c === 'staff_only') { setChallenge(null); setTarget(''); }
      setCode('');
    } finally { setBusy(false); }
  }

  return (
    <div className="auth-wrap">
      <div className="auth-hero">
        <div className="row" style={{ fontSize: 20, fontWeight: 800 }}>
          <svg aria-hidden="true" width="36" height="36" viewBox="0 0 36 36"><rect width="36" height="36" rx="11" fill="#FFFFFF" /><path d="M18 9v18M9 18h18" stroke="#2460FF" strokeWidth="5" strokeLinecap="round" /></svg>
          Urban Health Admin
        </div>
        <div className="col" style={{ gap: 14 }}>
          <div style={{ fontSize: 34, fontWeight: 800, letterSpacing: -1, lineHeight: 1.15 }}>Run bookings, partners and payouts from one place.</div>
          <div style={{ fontSize: 15, fontWeight: 600, color: '#C9D6F7', lineHeight: 1.6 }}>For the Urban Health operations, support and finance teams. Every change is logged with who made it and why.</div>
        </div>
        <div className="small" style={{ color: '#9FB3EA' }}>Times are shown in India Standard Time.</div>
      </div>
      <div className="auth-form">
        <div className="auth-card">
          <div>
            <h1 style={{ fontSize: 24 }}>{S.signIn.title}</h1>
            <div className="muted small" style={{ marginTop: 4 }}>{challenge ? `We sent a 6-digit code to ${challenge.maskedTarget} on ${challenge.channel === 'whatsapp' ? 'WhatsApp' : 'email'}.` : S.signIn.sub}</div>
          </div>

          {!challenge ? (
            <form className="col" onSubmit={(e) => { e.preventDefault(); if (validTarget) void send(method === 'email' ? 'email' : 'whatsapp'); }} noValidate>
              <div className="seg" role="group" aria-label="Sign in with">
                <button type="button" aria-pressed={method === 'email'} onClick={() => { setMethod('email'); setTarget(''); setErr(null); }}>Email</button>
                <button type="button" aria-pressed={method === 'phone'} onClick={() => { setMethod('phone'); setTarget(''); setErr(null); }}>Phone</button>
              </div>
              <div className="field">
                <label htmlFor="target">{method === 'email' ? 'Work email' : 'Mobile number'}</label>
                <input id="target" className="input" autoComplete={method === 'email' ? 'email' : 'tel'} inputMode={method === 'email' ? 'email' : 'tel'}
                  placeholder={method === 'email' ? 'you@urbanhealth.in' : '98470 00001'} value={target} onChange={(e) => setTarget(e.target.value)} aria-invalid={!!err} autoFocus />
              </div>
              {err && <div className="callout danger" role="alert">{err}</div>}
              {method === 'email' ? (
                <button className="btn primary" type="submit" disabled={!validTarget || busy}>{busy ? 'Sending…' : 'Send code by email'}</button>
              ) : (
                <>
                  <button className="btn primary" type="submit" disabled={!validTarget || busy}>{busy ? 'Sending…' : 'Send code on WhatsApp'}</button>
                  <button className="btn" type="button" disabled={!validTarget || busy} onClick={() => void send('email')}>{errCode === 'channel_failed' ? 'Get code by email instead' : 'Get code by email'}</button>
                </>
              )}
            </form>
          ) : (
            <form className="col" onSubmit={verify} noValidate>
              <div className="field">
                <label htmlFor="code">6-digit code</label>
                <input id="code" ref={codeRef} className="input otp-input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} disabled={locked}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} aria-invalid={!!err} aria-describedby={err ? 'code-err' : undefined} />
              </div>
              {err && <div id="code-err" className="callout danger" role="alert">{err}</div>}
              <button className="btn primary" type="submit" disabled={code.length !== 6 || busy || locked}>{busy ? 'Checking…' : 'Sign in'}</button>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <button type="button" className="link-btn" onClick={() => { setChallenge(null); setErr(null); setCode(''); }}>Change {method === 'email' ? 'email' : 'number'}</button>
                <div className="row">
                  {wait > 0 ? <span className="small muted" aria-live="polite">Resend in 0:{String(wait).padStart(2, '0')}</span> : (
                    <button type="button" className="link-btn" disabled={busy} onClick={() => void send(challenge.channel)}>Resend code</button>
                  )}
                  {challenge.channel === 'whatsapp' && wait === 0 && <button type="button" className="link-btn" onClick={() => void send('email')}>Get code by email</button>}
                </div>
              </div>
              <div className="note">The code works for 5 minutes. After 5 wrong tries you need a new code.</div>
            </form>
          )}
          {MOCK && (
            <div className="callout" style={{ fontSize: 12 }}>
              <b>Mock mode.</b> Code is <b>123456</b>. Try anita@urbanhealth.in (super), rahul@ (ops), divya@ (support) or karthik@ (finance). admin@periyarcare.example is a hospital account and is refused.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
