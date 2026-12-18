import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { OtpSendBody, OtpSendResponse, OtpVerifyBody, AuthResponse, RefreshBody, MePatch, UserDTO, ConsentsBody } from '@uh/shared';
import { prisma } from '../db.js';
import { deps } from '../deps.js';
import { authenticate, actor } from '../lib/auth.js';
import { forbidden, unauthorized, conflict } from '../lib/errors.js';
import { userDTO } from '../lib/dto.js';
import { sendOtp, verifyOtp } from '../services/otp.js';
import { issueTokens, rotateRefresh, revokeRefresh, revokeAllSessions } from '../services/sessions.js';
import { clock } from '../lib/clock.js';

const COOKIE = 'uh_refresh';
const authLimit = { rateLimit: { max: 20, timeWindow: '1 minute', keyGenerator: (req: any) => `auth-ip:${req.ip}` } };

export const authRoutes: FastifyPluginAsyncZod = async (app) => {
  const setCookie = (reply: any, req: any, refresh: string) => {
    reply.setCookie(COOKIE, refresh, cookieOpts(deps().config));
  };

  app.post('/auth/otp/send', { config: authLimit, schema: { tags: ['auth'], security: [], body: OtpSendBody, response: { 200: OtpSendResponse } } }, async (req) => {
    return sendOtp(req.body, req.ip);
  });

  app.post('/auth/otp/verify', { config: authLimit, schema: { tags: ['auth'], security: [], description: 'Also sets the httpOnly `uh_refresh` cookie (SameSite=Lax, Secure in production, path REFRESH_COOKIE_PATH, default /) for web clients.', body: OtpVerifyBody, response: { 200: AuthResponse } } }, async (req, reply) => {
    const target = await verifyOtp(req.body.challengeId, req.body.code);
    const isEmail = target.includes('@');
    let user = await prisma.user.findUnique({ where: isEmail ? { email: target } : { phone: target } });
    let isNew = false;
    if (!user) {
      user = await prisma.user.create({ data: isEmail ? { email: target, role: 'customer' } : { phone: target, role: 'customer' } });
      isNew = true;
    }
    if (user.status !== 'active') throw forbidden('This account is disabled', 'account_disabled');
    if (user.deletionRequestedAt) user = await prisma.user.update({ where: { id: user.id }, data: { deletionRequestedAt: null } });
    const t = await issueTokens(app, user, req.headers['user-agent']);
    setCookie(reply, req, t.refresh);
    return { ...t, user: userDTO(user), isNew: isNew || !user.profileComplete };
  });

  app.post('/auth/refresh', { config: authLimit, schema: { tags: ['auth'], security: [], description: 'Send `{ refresh }` in the body (mobile), or nothing: the httpOnly `uh_refresh` cookie set by /auth/otp/verify and /auth/refresh is used whenever present. Web clients must call with credentials included. Rotates the token.', body: RefreshBody.nullish(), response: { 200: AuthResponse } } }, async (req, reply) => {
    const token = req.body?.refresh ?? req.cookies[COOKIE];
    if (!token) throw unauthorized('No refresh token');
    const { tokens, user } = await rotateRefresh(app, token, req.headers['user-agent']);
    setCookie(reply, req, tokens.refresh);
    return { ...tokens, user: userDTO(user), isNew: false };
  });

  app.post('/auth/logout', { config: authLimit, schema: { tags: ['auth'], security: [], description: 'Revokes the refresh token from the body or the `uh_refresh` cookie, and clears the cookie.', body: RefreshBody.nullish(), response: { 200: z.object({ ok: z.literal(true) }) } } }, async (req, reply) => {
    const token = req.body?.refresh ?? req.cookies[COOKIE];
    if (token) await revokeRefresh(token);
    reply.clearCookie(COOKIE, { path: deps().config.REFRESH_COOKIE_PATH, domain: deps().config.REFRESH_COOKIE_DOMAIN });
    return { ok: true as const };
  });

  app.get('/me', { onRequest: authenticate, schema: { tags: ['me'], response: { 200: UserDTO.extend({ hospital: z.object({ id: z.string(), name: z.string(), status: z.string(), type: z.string() }).nullable() }) } } }, async (req) => {
    const u = await prisma.user.findUniqueOrThrow({ where: { id: actor(req).userId! }, include: { hospital: { select: { id: true, name: true, status: true, type: true } } } });
    return { ...userDTO(u), hospital: u.hospital };
  });

  app.patch('/me', { onRequest: authenticate, schema: { tags: ['me'], body: MePatch, response: { 200: UserDTO } } }, async (req) => {
    const a = actor(req);
    const b = req.body;
    if (b.email) {
      const other = await prisma.user.findUnique({ where: { email: b.email } });
      if (other && other.id !== a.userId) throw conflict('email_taken', 'That email is used by another account');
    }
    const u = await prisma.$transaction(async (tx) => {
      let u = await tx.user.update({ where: { id: a.userId! }, data: { name: b.name, gender: b.gender, dob: b.dob ? new Date(b.dob) : undefined, email: b.email, city: b.city } });
      const complete = !!(u.name && u.gender && u.dob);
      if (complete !== u.profileComplete) u = await tx.user.update({ where: { id: u.id }, data: { profileComplete: complete } });
      if (u.role === 'customer' && u.name) {
        const self = await tx.patient.findFirst({ where: { ownerUserId: u.id, relation: 'self', deletedAt: null } });
        if (!self) await tx.patient.create({ data: { ownerUserId: u.id, name: u.name, relation: 'self', gender: u.gender, dob: u.dob } });
        else await tx.patient.update({ where: { id: self.id }, data: { name: u.name, gender: u.gender ?? undefined, dob: u.dob ?? undefined } });
      }
      return u;
    });
    return userDTO(u);
  });

  app.delete('/me', { onRequest: authenticate, schema: { tags: ['me'], response: { 200: z.object({ ok: z.literal(true), scheduledFor: z.string() }) } } }, async (req) => {
    const a = actor(req);
    if (a.role !== 'customer') throw forbidden('Staff accounts are closed by their hospital or Urban Health');
    const at = clock.now();
    await prisma.user.update({ where: { id: a.userId! }, data: { deletionRequestedAt: at } });
    await revokeAllSessions(a.userId!);
    return { ok: true as const, scheduledFor: new Date(at.getTime() + 30 * 86_400_000).toISOString() };
  });

  const Consents = z.object({ whatsapp: z.boolean(), shareReports: z.boolean(), marketing: z.boolean() });
  app.get('/me/consents', { onRequest: authenticate, schema: { tags: ['me'], response: { 200: Consents } } }, async (req) => {
    const u = await prisma.user.findUniqueOrThrow({ where: { id: actor(req).userId! } });
    return { whatsapp: u.whatsappConsent, shareReports: u.shareReportsConsent, marketing: u.marketingConsent };
  });
  app.put('/me/consents', { onRequest: authenticate, schema: { tags: ['me'], body: ConsentsBody, response: { 200: Consents } } }, async (req) => {
    const a = actor(req);
    const u = await prisma.$transaction(async (tx) => {
      const u = await tx.user.update({ where: { id: a.userId! }, data: { whatsappConsent: req.body.whatsapp, shareReportsConsent: req.body.shareReports, marketingConsent: req.body.marketing } });
      if (req.body.shareReports === false) {
        await tx.shareGrant.updateMany({ where: { patient: { ownerUserId: u.id }, OR: [{ expiresAt: null }, { expiresAt: { gt: clock.now() } }] }, data: { expiresAt: clock.now() } });
      }
      return u;
    });
    return { whatsapp: u.whatsappConsent, shareReports: u.shareReportsConsent, marketing: u.marketingConsent };
  });
};

/** Refresh cookie: httpOnly, SameSite=Lax (web and admin on other localhost ports are same-site), Secure in production. */
export function cookieOpts(c: import('../config.js').Config) {
  const secure = c.REFRESH_COOKIE_SECURE ? c.REFRESH_COOKIE_SECURE === 'true' : c.NODE_ENV === 'production';
  return { httpOnly: true, secure, sameSite: 'lax' as const, path: c.REFRESH_COOKIE_PATH, domain: c.REFRESH_COOKIE_DOMAIN, maxAge: c.REFRESH_TTL_DAYS * 86400 };
}
