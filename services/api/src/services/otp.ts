import crypto from 'node:crypto';
import { prisma } from '../db.js';
import { deps } from '../deps.js';
import { AppError, badRequest, tooMany } from '../lib/errors.js';
import { maskTarget } from '../lib/mask.js';
import { clock } from '../lib/clock.js';

/** OTP rules (CONTRACT §3). */
export const OTP = { ttlSec: 300, maxAttempts: 5, resendAfterSec: 30, perHour: 5, perIpHour: 30, testCode: '123456' } as const;

export const normTarget = (t: string) => (t.includes('@') ? t.trim().toLowerCase() : `+${t.replace(/[^\d]/g, '')}`);
const hash = (code: string) => crypto.createHash('sha256').update(code + deps().config.OTP_PEPPER).digest('hex');

export type OtpPurpose = { purpose: 'sign_in' } | { purpose: 'desk_consent'; hospitalId: string; hospitalName: string; requestedBy: string };

export async function sendOtp(i: { target: string; channel: 'whatsapp' | 'email'; email?: string }, ip: string, p: OtpPurpose = { purpose: 'sign_in' }) {
  const target = normTarget(i.target);
  const isEmail = target.includes('@');
  const now = clock.now();
  const hourAgo = new Date(now.getTime() - 3_600_000);

  const last = await prisma.otpChallenge.findFirst({ where: { target }, orderBy: { createdAt: 'desc' } });
  if (last && now.getTime() - last.createdAt.getTime() < OTP.resendAfterSec * 1000) {
    const wait = Math.ceil((OTP.resendAfterSec * 1000 - (now.getTime() - last.createdAt.getTime())) / 1000);
    throw new AppError(429, 'resend_too_soon', `Please wait ${wait}s before asking for a new code`, undefined, { retryAfterSec: wait });
  }
  const [byTarget, byIp] = await Promise.all([
    prisma.otpChallenge.count({ where: { target, createdAt: { gte: hourAgo } } }),
    prisma.otpChallenge.count({ where: { ip, createdAt: { gte: hourAgo } } }),
  ]);
  if (byTarget >= OTP.perHour || byIp >= OTP.perIpHour) throw tooMany('otp_limit', 'Too many codes requested. Try again in an hour.');

  let deliverTo: string;
  if (i.channel === 'whatsapp') {
    if (isEmail) throw badRequest('phone_required', 'WhatsApp codes need a phone number', 'target');
    deliverTo = target;
  } else if (isEmail) {
    deliverTo = target;
  } else {
    const known = await prisma.user.findUnique({ where: { phone: target }, select: { email: true } });
    // A consent code may only go to the customer's own email on file, never an address the desk types.
    const e = p.purpose === 'desk_consent' ? known?.email : i.email?.toLowerCase() ?? known?.email;
    if (!e) throw badRequest('email_required', 'Enter the email address to send the code to', 'email');
    deliverTo = e;
  }

  const c = deps().config;
  const code = c.OTP_MODE === 'test' ? (c.OTP_TEST_CODE ?? OTP.testCode) : String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  const ch = await prisma.otpChallenge.create({
    data: {
      target, channel: i.channel, deliverTo, codeHash: hash(code), ip, expiresAt: new Date(now.getTime() + OTP.ttlSec * 1000), createdAt: now,
      purpose: p.purpose, hospitalId: p.purpose === 'desk_consent' ? p.hospitalId : null, requestedBy: p.purpose === 'desk_consent' ? p.requestedBy : null,
    },
  });

  const m = deps().otpMessaging;
  try {
    if (i.channel === 'whatsapp') await m.whatsapp.sendTemplate(deliverTo, c.WA_OTP_TEMPLATE, [code], { buttonParam: code });
    else if (p.purpose === 'desk_consent') {
      const name = p.hospitalName.replace(/[<>&"']/g, '');
      await m.email.send(deliverTo, `${code}: share your family list with ${name}?`,
        `${name} asked to see your Urban Health family members so they can book for them at the desk. Give code ${code} to the desk only if you agree. It expires in 5 minutes. It cannot be used to sign in.`,
        `<p>${name} asked to see your Urban Health family members so they can book for them at the desk.</p><p style="font-size:28px;font-weight:700;letter-spacing:6px">${code}</p><p>Give this code to the desk only if you agree. It expires in 5 minutes and cannot be used to sign in.</p>`);
    } else await m.email.send(deliverTo, `${code} is your Urban Health code`, `Your Urban Health sign-in code is ${code}. It expires in 5 minutes. Never share it with anyone.`,
      `<p>Your Urban Health sign-in code is</p><p style="font-size:28px;font-weight:700;letter-spacing:6px">${code}</p><p>It expires in 5 minutes. Never share it with anyone.</p>`);
  } catch (e) {
    await prisma.otpChallenge.update({ where: { id: ch.id }, data: { consumedAt: now } });
    deps().log.warn({ channel: i.channel, to: maskTarget(deliverTo), err: (e as Error).message }, 'otp delivery failed');
    throw new AppError(502, 'channel_failed', i.channel === 'whatsapp' ? 'We could not send the code on WhatsApp. Try email instead.' : 'We could not send the code by email.');
  }
  if (c.OTP_MODE === 'test') deps().log.info({ to: maskTarget(deliverTo), code }, 'OTP (test mode)');
  return { challengeId: ch.id, channel: i.channel, deliveredTo: maskTarget(deliverTo), expiresAt: ch.expiresAt.toISOString(), resendAfterSec: OTP.resendAfterSec };
}

/**
 * Returns the verified target. Attempts are counted atomically before comparing.
 * The purpose (and, for desk consent, the hospital) must match, so a consent code can never sign anyone in.
 */
export async function verifyOtp(challengeId: string, code: string, expect: { purpose: 'sign_in' } | { purpose: 'desk_consent'; hospitalId: string } = { purpose: 'sign_in' }): Promise<string> {
  const ch = await prisma.otpChallenge.findUnique({ where: { id: challengeId } });
  if (!ch || ch.consumedAt) throw badRequest('invalid_challenge', 'This code is no longer valid. Ask for a new one.');
  if (ch.purpose !== expect.purpose || (expect.purpose === 'desk_consent' && ch.hospitalId !== expect.hospitalId)) {
    throw badRequest('invalid_challenge', 'This code is no longer valid. Ask for a new one.');
  }
  if (ch.expiresAt < clock.now()) throw badRequest('otp_expired', 'This code has expired. Ask for a new one.');
  const bumped = await prisma.otpChallenge.updateMany({ where: { id: ch.id, attempts: { lt: OTP.maxAttempts }, consumedAt: null }, data: { attempts: { increment: 1 } } });
  if (!bumped.count) throw tooMany('too_many_attempts', 'Too many wrong tries. Ask for a new code.');
  const ok = crypto.timingSafeEqual(Buffer.from(hash(code)), Buffer.from(ch.codeHash));
  if (!ok) {
    const left = OTP.maxAttempts - (ch.attempts + 1);
    throw new AppError(400, 'invalid_code', left > 0 ? `Wrong code. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'Wrong code. Ask for a new one.', 'code', { attemptsLeft: left });
  }
  const done = await prisma.otpChallenge.updateMany({ where: { id: ch.id, consumedAt: null }, data: { consumedAt: clock.now() } });
  if (!done.count) throw badRequest('invalid_challenge', 'This code was already used.');
  return ch.target;
}
