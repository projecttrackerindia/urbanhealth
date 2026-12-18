import type { FastifyRequest } from 'fastify';
import type { Prisma } from '@prisma/client';
import { prisma, type Db } from '../db.js';
import type { Actor } from './auth.js';

const SECRET_KEYS = /(code|token|secret|password|refresh|access|otp|accountnumber|account_number)/i;
export function redact(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(redact);
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SECRET_KEYS.test(k) ? '[redacted]' : redact(x)]));
  }
  return v;
}

/** Write an AuditLog row. Marks the request so the generic hook does not log it twice. */
export async function audit(
  db: Db,
  a: Actor,
  req: FastifyRequest | null,
  action: string,
  entity: string,
  entityId: string | null,
  before?: unknown,
  after?: unknown,
) {
  if (req) req.audited = true;
  await db.auditLog.create({
    data: {
      actorUserId: a.userId,
      actorRole: a.role,
      action,
      entity,
      entityId,
      before: before === undefined ? undefined : (JSON.parse(JSON.stringify(redact(before))) as Prisma.InputJsonValue),
      after: after === undefined ? undefined : (JSON.parse(JSON.stringify(redact(after))) as Prisma.InputJsonValue),
      ip: req?.ip ?? null,
    },
  });
}

export { prisma };
