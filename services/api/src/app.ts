import crypto from 'node:crypto';
import Fastify, { type FastifyInstance, type FastifyError } from 'fastify';
import helmet from '@fastify/helmet';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { serializerCompiler, validatorCompiler, jsonSchemaTransform, hasZodFastifySchemaValidationErrors, isResponseSerializationError, type ZodTypeProvider } from 'fastify-type-provider-zod';
import { Prisma } from '@prisma/client';
import { prisma } from './db.js';
import { deps, PINO_REDACT, type Deps } from './deps.js';
import { AppError } from './lib/errors.js';
import { scrubText } from './lib/mask.js';
import { redact } from './lib/audit.js';
import type { AccessClaims } from './lib/auth.js';
import { registerRoutes } from './routes/index.js';
import { testHookRoutes } from './routes/test-hooks.js';

const WRITE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export async function buildApp(opts: { deps?: Deps; logger?: boolean } = {}): Promise<FastifyInstance> {
  const d = opts.deps ?? deps();
  const c = d.config;
  const app = Fastify({
    logger: opts.logger === false || c.NODE_ENV === 'test' ? false : { level: c.LOG_LEVEL, redact: PINO_REDACT, serializers: { req: (r) => ({ method: r.method, url: scrubText(r.url), id: r.id }) } },
    genReqId: (req) => (req.headers['x-request-id'] as string) || crypto.randomUUID(),
    requestIdHeader: 'x-request-id',
    // Hop count n: trust the n closest proxies only. Lists: trust those addresses/CIDRs only. Default: trust none.
    trustProxy: typeof c.trustProxy === 'number' ? (((_addr: string, hop: number) => hop < (c.trustProxy as number)) as (a: string, h: number) => boolean) : c.trustProxy,
    bodyLimit: 15 * 1024 * 1024,
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.decorateRequest('actor', null);
  app.decorateRequest('audited', false);

  // Keep the raw body for webhook signature checks.
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    req.rawBody = body as string;
    if (!body) return done(null, {});
    try { done(null, JSON.parse(body as string)); } catch { const e = new AppError(400, 'invalid_json', 'Body is not valid JSON'); done(e as any, undefined); }
  });
  app.addContentTypeParser(['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'application/octet-stream'], { parseAs: 'buffer' }, (_req, body, done) => done(null, body));

  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(cors, {
    credentials: true,
    // Browsers preflight PATCH/PUT/DELETE; without this list only GET/HEAD/POST are allowed.
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Client', 'X-Request-Id'],
    maxAge: 600,
    origin: (origin, cb) => {
      if (!origin) return cb(null, true);
      const ok = c.corsOrigins.some((o) => (o.endsWith('://') ? origin.startsWith(o) : origin === o)) || /^exp:\/\//.test(origin) || /^http:\/\/(localhost|127\.0\.0\.1):(8081|19000|19006)$/.test(origin);
      cb(null, ok);
    },
  });
  await app.register(cookie);
  await app.register(multipart, { limits: { fileSize: 15 * 1024 * 1024, files: 1, fields: 10 } });
  await app.register(jwt, { secret: c.JWT_SECRET, sign: { expiresIn: c.ACCESS_TTL_SEC } });

  if (c.RATE_LIMIT) {
    await app.register(rateLimit, {
      global: true,
      max: 100,
      timeWindow: '1 minute',
      redis: d.redis ?? undefined,
      nameSpace: 'uh-rl:',
      keyGenerator: (req) => {
        const h = req.headers.authorization;
        if (h?.startsWith('Bearer ')) {
          try { const claims = app.jwt.decode<AccessClaims>(h.slice(7)); if (claims?.sub) return `u:${claims.sub}`; } catch { /* fall through */ }
        }
        return `ip:${req.ip}`;
      },
      errorResponseBuilder: (_req, ctx) => ({ statusCode: 429, error: { code: 'rate_limited', message: `Too many requests. Try again in ${Math.ceil(ctx.ttl / 1000)}s.` } }),
    });
  }

  await app.register(swagger, {
    openapi: {
      info: { title: 'Urban Health API', version: '1.0.0', description: 'Booking marketplace API. Money is integer paise; times are UTC ISO strings (show in Asia/Kolkata). Errors: { error: { code, message, field? } }.' },
      servers: [{ url: c.PUBLIC_BASE_URL }],
      components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } } },
      security: [{ bearer: [] }],
    },
    transform: jsonSchemaTransform,
  });
  await app.register(swaggerUi, { routePrefix: '/docs' });

  app.addHook('onRequest', async (req, reply) => { reply.header('x-request-id', req.id); });

  // Idempotency-Key (24h): replay the stored response for the same caller + route + key.
  const idemKey = (req: any) => {
    const k = req.headers['idempotency-key'];
    if (!k || !WRITE.has(req.method)) return null;
    // Route-level onRequest auth has already run, so the caller is known; anonymous callers are keyed by IP.
    const who = req.actor?.userId ? `u:${req.actor.userId}` : `ip:${req.ip}`;
    return crypto.createHash('sha256').update(`${who}|${req.method}|${req.url}|${k}`).digest('hex');
  };
  app.addHook('preHandler', async (req, reply) => {
    const key = idemKey(req);
    if (!key) return;
    const rec = await prisma.idempotencyRecord.findUnique({ where: { key } });
    if (rec && rec.expiresAt > new Date()) {
      (req as any).idemReplay = true;
      return reply.code(rec.statusCode).header('idempotent-replay', 'true').type('application/json').send(rec.body);
    }
  });
  app.addHook('onSend', async (req, reply, payload) => {
    const key = idemKey(req);
    if (!key || (req as any).idemReplay || reply.statusCode >= 500 || typeof payload !== 'string') return payload;
    await prisma.idempotencyRecord.upsert({
      where: { key },
      create: { key, statusCode: reply.statusCode, body: payload, expiresAt: new Date(Date.now() + 86_400_000) },
      update: {},
    }).catch(() => undefined);
    return payload;
  });

  // Every staff and admin write is audited before the response leaves (handlers may write a richer row themselves).
  app.addHook('onSend', async (req, reply, payload) => {
    const a = req.actor;
    if (!a || a.role === 'customer' || !WRITE.has(req.method) || reply.statusCode >= 400 || req.audited || (req as any).idemReplay) return payload;
    const url = req.routeOptions.url ?? req.url;
    const entity = url.split('/').filter((s) => s && !s.startsWith(':') && s !== 'v1')[1] ?? 'unknown';
    await prisma.auditLog.create({
      data: {
        actorUserId: a.userId, actorRole: a.role, action: `${req.method} ${url}`, entity, entityId: (req.params as any)?.id ?? null,
        after: req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body) ? (JSON.parse(JSON.stringify(redact(req.body))) as Prisma.InputJsonValue) : undefined,
        ip: req.ip,
      },
    }).catch((e) => req.log.error({ err: e }, 'audit write failed'));
    return payload;
  });

  app.setErrorHandler((err: FastifyError & { code?: string }, req, reply) => {
    if (err instanceof AppError) {
      return reply.code(err.status).send({ error: { code: err.code, message: err.message, ...(err.field ? { field: err.field } : {}), ...(err.details !== undefined ? { details: err.details } : {}) } });
    }
    if (hasZodFastifySchemaValidationErrors(err)) {
      const first = err.validation[0];
      const field = first?.instancePath?.replace(/^\//, '').replace(/\//g, '.') || (first?.params as any)?.issue?.path?.join('.') || undefined;
      return reply.code(400).send({ error: { code: 'validation_error', message: first?.message ?? 'Invalid request', ...(field ? { field } : {}), details: err.validation.map((v) => ({ path: v.instancePath, message: v.message })) } });
    }
    if (isResponseSerializationError(err)) {
      req.log.error({ err, issues: err.cause?.issues }, 'response serialization failed');
      return reply.code(500).send({ error: { code: 'internal', message: 'Response did not match its schema' } });
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError) {
      if (err.code === 'P2002') return reply.code(409).send({ error: { code: 'conflict', message: 'That already exists', field: String((err.meta as any)?.target ?? '') || undefined } });
      if (err.code === 'P2025') return reply.code(404).send({ error: { code: 'not_found', message: 'Not found' } });
    }
    if (err.statusCode === 429) return reply.code(429).send({ error: { code: 'rate_limited', message: err.message } });
    if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ error: { code: err.code?.toLowerCase?.() ?? 'bad_request', message: err.message } });
    req.log.error({ err }, 'unhandled error');
    return reply.code(500).send({ error: { code: 'internal', message: 'Something went wrong' } });
  });
  app.setNotFoundHandler((req, reply) => reply.code(404).send({ error: { code: 'not_found', message: `No route ${req.method} ${req.url.split('?')[0]}` } }));

  app.get('/healthz', { schema: { hide: true } }, async () => ({ ok: true }));
  app.get('/readyz', { schema: { hide: true } }, async (_req, reply) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      if (d.redis) await d.redis.ping();
      return { ok: true };
    } catch {
      return reply.code(503).send({ ok: false });
    }
  });

  await app.register(registerRoutes, { prefix: '/v1' });
  if (c.testHooks) await app.register(testHookRoutes, { prefix: '/v1' });
  return app;
}
