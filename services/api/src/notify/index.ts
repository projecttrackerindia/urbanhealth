import type { Prisma } from '@prisma/client';
import { prisma, type Db } from '../db.js';
import { deps } from '../deps.js';
import { TEMPLATES, type NotifyEvent } from './templates.js';
import { clock } from '../lib/clock.js';

/**
 * Queue a notification inside the caller's transaction: an in-app Notification row plus outbox rows
 * for WhatsApp / push / email. The outbox job delivers them with retries.
 */
export async function notify(db: Db, userId: string, event: NotifyEvent, data: Record<string, unknown>) {
  const t = TEMPLATES[event];
  const user = await db.user.findUnique({ where: { id: userId }, include: { devices: true } });
  if (!user || user.status !== 'active') return null;
  const title = t.title(data);
  const body = t.body(data);
  const n = await db.notification.create({
    data: { userId, kind: event, title, body, data: data as Prisma.InputJsonValue, channel: 'inapp', sentAt: clock.now() },
  });
  const out: Prisma.OutboxCreateManyInput[] = [];
  if (t.whatsapp && user.phone && user.whatsappConsent) {
    out.push({ channel: 'whatsapp', to: user.phone, template: t.whatsapp.template, payload: { params: t.whatsapp.params(data) }, notificationId: n.id });
  }
  if (t.push) {
    for (const d of user.devices) out.push({ channel: 'push', to: d.expoToken, template: event, payload: { title, body, data: { kind: event, ...data } } as Prisma.InputJsonValue, notificationId: n.id });
  }
  if (t.email && user.email) {
    out.push({ channel: 'email', to: user.email, template: event, payload: { subject: title, text: body }, notificationId: n.id });
  }
  if (out.length) await db.outbox.createMany({ data: out });
  return n;
}

export async function notifyHospitalRoles(db: Db, hospitalId: string, roles: ('hospital_admin' | 'front_desk' | 'lab_staff')[], event: NotifyEvent, data: Record<string, unknown>) {
  const users = await db.user.findMany({ where: { hospitalId, role: { in: roles }, status: 'active' }, select: { id: true } });
  for (const u of users) await notify(db, u.id, event, data);
}

const MAX_ATTEMPTS = 6;

/** Deliver due outbox rows. Exponential backoff: 1, 2, 4, 8, 16 minutes. */
export async function processOutbox(limit = 100) {
  const now = clock.now();
  const rows = await prisma.outbox.findMany({ where: { status: 'pending', nextAttemptAt: { lte: now } }, orderBy: { createdAt: 'asc' }, take: limit });
  const m = deps().messaging;
  let sent = 0;
  let failed = 0;
  for (const r of rows) {
    // Claim the row so parallel workers do not double-send.
    const claimed = await prisma.outbox.updateMany({ where: { id: r.id, status: 'pending', attempts: r.attempts }, data: { attempts: { increment: 1 } } });
    if (!claimed.count) continue;
    const p = r.payload as Record<string, any>;
    try {
      if (r.channel === 'whatsapp') await m.whatsapp.sendTemplate(r.to, r.template, p.params ?? []);
      else if (r.channel === 'email') await m.email.send(r.to, p.subject, p.text, p.html);
      else if (r.channel === 'push') await m.push.send([r.to], p.title, p.body, p.data);
      await prisma.outbox.update({ where: { id: r.id }, data: { status: 'sent', sentAt: clock.now(), lastError: null } });
      sent++;
    } catch (e) {
      const attempts = r.attempts + 1;
      const done = attempts >= MAX_ATTEMPTS;
      await prisma.outbox.update({
        where: { id: r.id },
        data: { status: done ? 'failed' : 'pending', lastError: String((e as Error).message).slice(0, 500), nextAttemptAt: new Date(now.getTime() + 2 ** (attempts - 1) * 60_000) },
      });
      failed++;
    }
  }
  return { processed: rows.length, sent, failed };
}
