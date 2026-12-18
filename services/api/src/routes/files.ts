import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { createId } from '@paralleldrive/cuid2';
import { PresignBody } from '@uh/shared';
import { deps } from '../deps.js';
import { authenticate, actor, isUh } from '../lib/auth.js';
import { AppError, forbidden, notFound } from '../lib/errors.js';
import { LocalStorage } from '../adapters/storage.js';

const EXT: Record<string, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const SignedQ = z.object({ key: z.string().min(1).max(300), exp: z.coerce.number(), sig: z.string().min(10) });

/** Keys a hospital may attach: only its own prefix. */
export function ownsKey(hospitalId: string | null, key: string) {
  return !!hospitalId && key.split('/')[1] === hospitalId && !key.includes('..');
}

export const fileRoutes: FastifyPluginAsyncZod = async (app) => {
  app.post('/uploads/presign', { onRequest: authenticate, schema: { tags: ['files'], body: PresignBody, response: { 200: z.object({ key: z.string(), uploadUrl: z.string(), method: z.literal('PUT'), headers: z.record(z.string()), expiresInSec: z.number() }) } } }, async (req) => {
    const a = actor(req);
    if (a.role === 'customer') throw forbidden('Customers cannot upload files');
    const owner = isUh(a.role) ? 'uh' : a.hospitalId;
    if (!owner) throw forbidden('No hospital on this account');
    const key = `${req.body.purpose}/${owner}/${createId()}.${EXT[req.body.contentType]}`;
    return { key, uploadUrl: await deps().storage.signedPutUrl(key, req.body.contentType), method: 'PUT' as const, headers: { 'content-type': req.body.contentType }, expiresInSec: 300 };
  });

  const local = () => {
    const s = deps().storage;
    if (!(s instanceof LocalStorage)) throw notFound('File');
    return s;
  };
  // Local storage only: signed URL endpoints standing in for S3.
  app.put('/files/put', { config: { rateLimit: false }, schema: { hide: true, querystring: SignedQ } }, async (req) => {
    const s = local();
    if (!s.verify('put', req.query.key, req.query.exp, req.query.sig)) throw new AppError(403, 'invalid_signature', 'Link expired or invalid');
    const body = req.body as Buffer;
    if (!Buffer.isBuffer(body) || !body.length) throw new AppError(400, 'empty_file', 'Send the file bytes');
    await s.put(req.query.key, body, String(req.headers['content-type'] ?? 'application/octet-stream'));
    return { ok: true };
  });
  app.get('/files/get', { config: { rateLimit: false }, schema: { hide: true, querystring: SignedQ } }, async (req, reply) => {
    const s = local();
    if (!s.verify('get', req.query.key, req.query.exp, req.query.sig)) throw new AppError(403, 'invalid_signature', 'Link expired or invalid');
    const f = await s.get(req.query.key);
    if (!f) throw notFound('File');
    return reply.header('cache-control', 'private, max-age=60').type(f.contentType).send(f.body);
  });
};
