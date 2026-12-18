import type { FastifyReply, FastifyRequest } from 'fastify';
import { UH_ROLES, type Role } from '@uh/shared';
import { prisma } from '../db.js';
import { forbidden, unauthorized } from './errors.js';

export type Actor = { userId: string | null; role: Role; hospitalId: string | null; name?: string | null };
export const SYSTEM: Actor = { userId: null, role: 'system', hospitalId: null };

export type AccessClaims = { sub: string; role: Role; hid: string | null };

declare module 'fastify' {
  interface FastifyRequest {
    actor: Actor | null;
    audited: boolean;
    rawBody?: string;
  }
}

export const isUh = (r: Role) => UH_ROLES.includes(r);
export const HOSPITAL_ROLES: Role[] = ['hospital_admin', 'front_desk', 'doctor', 'dietitian', 'lab_staff', 'collector'];

/** preHandler: verify the access JWT and load the (active) user. */
export async function authenticate(req: FastifyRequest) {
  let claims: AccessClaims;
  try {
    claims = await req.jwtVerify<AccessClaims>();
  } catch {
    throw unauthorized();
  }
  const user = await prisma.user.findUnique({ where: { id: claims.sub }, select: { id: true, role: true, hospitalId: true, status: true, name: true } });
  if (!user || user.status !== 'active') throw unauthorized('Account is disabled or missing');
  req.actor = { userId: user.id, role: user.role as Role, hospitalId: user.hospitalId, name: user.name };
}

/** preHandler factory: authenticate, then require one of the roles. uh_super passes any staff-only check for UH roles. */
export function requireRoles(...roles: Role[]) {
  return async (req: FastifyRequest, _reply: FastifyReply) => {
    if (!req.actor) await authenticate(req);
    const a = req.actor!;
    const ok = roles.includes(a.role) || (a.role === 'uh_super' && roles.some((r) => isUh(r)));
    if (!ok) throw forbidden('Your role cannot use this');
  };
}

export function actor(req: FastifyRequest): Actor {
  if (!req.actor) throw unauthorized();
  return req.actor;
}

/** Throws unless the hospital-scoped actor belongs to the hospital. UH roles pass. */
export function assertHospital(a: Actor, hospitalId: string | null | undefined) {
  if (isUh(a.role) || a.role === 'system') return;
  if (!a.hospitalId || a.hospitalId !== hospitalId) throw forbidden('This belongs to another hospital', 'out_of_scope');
}

export function requireHospitalId(a: Actor): string {
  if (!a.hospitalId) throw forbidden('No hospital on this account');
  return a.hospitalId;
}
