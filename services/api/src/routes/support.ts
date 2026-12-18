import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { SupportThreadBody, SupportMessageBody, PageQuery } from '@uh/shared';
import { prisma } from '../db.js';
import { actor, requireRoles } from '../lib/auth.js';
import { notFound, unprocessable } from '../lib/errors.js';
import { IdParam, paginate, cursorArgs } from '../lib/http.js';
import { runBot } from '../services/support.js';

const customer = requireRoles('customer');

export const threadDTO = (t: any, o: { staff?: boolean } = {}) => ({
  id: t.id, status: t.status, bookingId: t.bookingId, subject: t.subject, ...(o.staff ? { summary: t.summary ?? null } : {}), priority: t.priority, assignedTo: t.assignedTo,
  createdAt: t.createdAt.toISOString(), updatedAt: t.updatedAt.toISOString(),
  ...(t.messages ? { messages: t.messages.map((m: any) => ({ id: m.id, from: m.from, body: m.body, at: m.at.toISOString() })) } : {}),
});

export const supportRoutes: FastifyPluginAsyncZod = async (app) => {
  app.post('/support/threads', { onRequest: customer, schema: { tags: ['support'], body: SupportThreadBody } }, async (req, reply) => {
    const a = actor(req);
    if (req.body.bookingId) {
      const b = await prisma.booking.findUnique({ where: { id: req.body.bookingId } });
      if (!b || b.customerId !== a.userId) throw notFound('Booking');
    }
    const t = await prisma.supportThread.create({ data: { userId: a.userId!, bookingId: req.body.bookingId, subject: req.body.subject ?? req.body.message.slice(0, 80), messages: { create: { from: 'user', body: req.body.message } } } });
    await runBot(t);
    const full = await prisma.supportThread.findUniqueOrThrow({ where: { id: t.id }, include: { messages: { where: { from: { not: 'system' } }, orderBy: { at: 'asc' } } } });
    return reply.code(201).send(threadDTO(full));
  });

  app.get('/support/threads', { onRequest: customer, schema: { tags: ['support'], querystring: PageQuery } }, async (req) => {
    const rows = await prisma.supportThread.findMany({ where: { userId: actor(req).userId! }, orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }], ...cursorArgs(req.query.cursor, req.query.limit) });
    const p = paginate(rows, req.query.limit);
    return { items: p.items.map((t) => threadDTO(t)), nextCursor: p.nextCursor };
  });

  app.get('/support/threads/:id', { onRequest: customer, schema: { tags: ['support'], params: IdParam } }, async (req) => {
    const t = await prisma.supportThread.findUnique({ where: { id: req.params.id }, include: { messages: { where: { from: { not: 'system' } }, orderBy: { at: 'asc' } } } });
    if (!t || t.userId !== actor(req).userId) throw notFound('Thread');
    return threadDTO(t);
  });

  app.post('/support/threads/:id/messages', { onRequest: customer, schema: { tags: ['support'], params: IdParam, body: SupportMessageBody } }, async (req, reply) => {
    const t = await prisma.supportThread.findUnique({ where: { id: req.params.id } });
    if (!t || t.userId !== actor(req).userId) throw notFound('Thread');
    if (t.status === 'resolved') {
      await prisma.supportThread.update({ where: { id: t.id }, data: { status: 'bot' } });
      t.status = 'bot';
    }
    await prisma.supportMessage.create({ data: { threadId: t.id, from: 'user', body: req.body.body } });
    let bot: { reply: string; handoff: boolean } | null = null;
    if (t.status === 'bot') bot = await runBot(t);
    else await prisma.supportThread.update({ where: { id: t.id }, data: { updatedAt: new Date() } });
    const full = await prisma.supportThread.findUniqueOrThrow({ where: { id: t.id }, include: { messages: { where: { from: { not: 'system' } }, orderBy: { at: 'asc' } } } });
    return reply.code(201).send({ thread: threadDTO(full), bot });
  });
};

export { unprocessable, z };
