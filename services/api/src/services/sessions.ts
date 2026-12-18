import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { User } from '@prisma/client';
import { prisma } from '../db.js';
import { deps } from '../deps.js';
import { unauthorized } from '../lib/errors.js';
import { clock } from '../lib/clock.js';

const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

/** 15-minute access JWT + 30-day refresh token, stored hashed and rotated on each use. */
export async function issueTokens(app: FastifyInstance, user: User, userAgent?: string) {
  const c = deps().config;
  const refresh = crypto.randomBytes(32).toString('base64url');
  await prisma.session.create({ data: { userId: user.id, refreshHash: sha(refresh), userAgent: userAgent?.slice(0, 200), expiresAt: new Date(clock.now().getTime() + c.REFRESH_TTL_DAYS * 86_400_000) } });
  const access = app.jwt.sign({ sub: user.id, role: user.role, hid: user.hospitalId });
  return { access, refresh, accessExpiresIn: c.ACCESS_TTL_SEC };
}

export async function rotateRefresh(app: FastifyInstance, refresh: string, userAgent?: string) {
  const s = await prisma.session.findUnique({ where: { refreshHash: sha(refresh) }, include: { user: true } });
  if (!s) throw unauthorized('Session not found');
  if (s.revokedAt) {
    // A rotated token came back: treat as theft and end every session for this user.
    await prisma.session.updateMany({ where: { userId: s.userId, revokedAt: null }, data: { revokedAt: clock.now() } });
    throw unauthorized('Session was already used');
  }
  if (s.expiresAt < clock.now()) throw unauthorized('Session expired');
  if (s.user.status !== 'active') throw unauthorized('Account is disabled');
  const claimed = await prisma.session.updateMany({ where: { id: s.id, revokedAt: null }, data: { revokedAt: clock.now() } });
  if (!claimed.count) throw unauthorized('Session was already used');
  return { tokens: await issueTokens(app, s.user, userAgent), user: s.user };
}

export async function revokeRefresh(refresh: string) {
  await prisma.session.updateMany({ where: { refreshHash: sha(refresh), revokedAt: null }, data: { revokedAt: clock.now() } });
}

export async function revokeAllSessions(userId: string) {
  await prisma.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: clock.now() } });
}
