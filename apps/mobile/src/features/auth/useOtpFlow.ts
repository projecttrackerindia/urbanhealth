import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '@/api';
import type { OtpChannel } from '@/api/types';
import { useAuth } from '@/auth/store';

export function useCountdown(initial: number) {
  const [left, setLeft] = useState(initial);
  useEffect(() => {
    if (left <= 0) return;
    const id = setInterval(() => setLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(id);
  }, [left > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  return [left, setLeft] as const;
}

/** Verify / resend / lockout state for one OTP challenge. */
export function useOtpFlow(opts: { challengeId?: string; target: string; channel: OtpChannel; resendAfterSec?: number }) {
  const [challengeId, setChallengeId] = useState(opts.challengeId ?? '');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [sending, setSending] = useState(false);
  const [resendLeft, setResendLeft] = useCountdown(opts.challengeId ? (opts.resendAfterSec ?? 30) : 0);
  const busy = useRef(false);
  const signIn = useAuth((s) => s.signIn);

  const verify = useCallback(async (c = code) => {
    if (busy.current || c.length !== 6 || !challengeId || locked) return;
    busy.current = true;
    setVerifying(true);
    setError(null);
    try {
      const res = await api.auth.verifyOtp({ challengeId, code: c });
      await signIn(res);
    } catch (e) {
      const err = e instanceof ApiError ? e : null;
      if (err?.code === 'too_many_attempts' || err?.code === 'otp_expired' || err?.code === 'otp_invalid' || err?.code === 'challenge_not_found') setLocked(true);
      setError(err?.message ?? 'Could not verify. Try again.');
      setCode('');
    } finally {
      busy.current = false;
      setVerifying(false);
    }
  }, [challengeId, code, locked, signIn]);

  /** Sends (or re-sends) a code. Returns the error code on failure. */
  const send = useCallback(async (target = opts.target): Promise<{ ok: true; maskedTarget: string } | { ok: false; code: string; message: string }> => {
    setSending(true);
    setError(null);
    try {
      const res = await api.auth.sendOtp({ target, channel: opts.channel });
      setChallengeId(res.challengeId);
      setResendLeft(res.resendAfterSec);
      setLocked(false);
      setCode('');
      return { ok: true, maskedTarget: res.maskedTarget };
    } catch (e) {
      const err = e instanceof ApiError ? e : new ApiError('unknown', 'Could not send the code');
      if (err.code === 'resend_too_soon' && typeof err.details.retryAfterSec === 'number') setResendLeft(err.details.retryAfterSec);
      setError(err.message);
      return { ok: false, code: err.code, message: err.message };
    } finally {
      setSending(false);
    }
  }, [opts.channel, opts.target, setResendLeft]);

  return { challengeId, code, setCode, error, setError, locked, verifying, sending, resendLeft, verify, send };
}
