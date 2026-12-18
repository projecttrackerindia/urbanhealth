import nodemailer from 'nodemailer';
import type { Config } from '../config.js';
import { maskTarget } from '../lib/mask.js';
import type { Logger } from 'pino';

/** Outbound messaging: WhatsApp (Meta Cloud API), email (SMTP) and push (Expo). */
export interface WhatsAppSender {
  sendTemplate(to: string, template: string, params: string[], opts?: { buttonParam?: string }): Promise<{ id: string }>;
}
export interface EmailSender {
  send(to: string, subject: string, text: string, html?: string): Promise<{ id: string }>;
}
export interface PushSender {
  send(tokens: string[], title: string, body: string, data?: Record<string, unknown>): Promise<{ ids: string[] }>;
}

export type SentMessage = { channel: 'whatsapp' | 'email' | 'push'; to: string; template?: string; params?: string[]; subject?: string; text?: string; title?: string; body?: string };

export type Messaging = { whatsapp: WhatsAppSender; email: EmailSender; push: PushSender };

/** Records messages in memory. Used for OTP_MODE=test / NOTIFY_MODE=test and by the tests. */
export class FakeMessaging implements Messaging {
  sent: SentMessage[] = [];
  failWhatsApp = false;
  failNext = 0;
  private n = 0;
  constructor(private log?: Logger) {}
  private maybeFail() {
    if (this.failNext > 0) { this.failNext--; throw new Error('fake send failure'); }
  }
  whatsapp: WhatsAppSender = {
    sendTemplate: async (to, template, params) => {
      if (this.failWhatsApp) throw new Error('whatsapp unavailable');
      this.maybeFail();
      this.sent.push({ channel: 'whatsapp', to, template, params });
      this.log?.debug({ to: maskTarget(to), template }, 'fake whatsapp sent');
      return { id: `wamid.fake${++this.n}` };
    },
  };
  email: EmailSender = {
    send: async (to, subject, text) => {
      this.maybeFail();
      this.sent.push({ channel: 'email', to, subject, text });
      this.log?.debug({ to: maskTarget(to) }, 'fake email sent');
      return { id: `mail_${++this.n}` };
    },
  };
  push: PushSender = {
    send: async (tokens, title, body) => {
      this.maybeFail();
      for (const t of tokens) this.sent.push({ channel: 'push', to: t, title, body });
      return { ids: tokens.map(() => `push_${++this.n}`) };
    },
  };
  clear() { this.sent = []; this.failWhatsApp = false; this.failNext = 0; }
}

export class CloudWhatsApp implements WhatsAppSender {
  constructor(private c: Pick<Config, 'WA_PHONE_NUMBER_ID' | 'WA_TOKEN' | 'WA_API_VERSION'>) {}
  async sendTemplate(to: string, template: string, params: string[], opts?: { buttonParam?: string }) {
    const components: unknown[] = [{ type: 'body', parameters: params.map((text) => ({ type: 'text', text })) }];
    // Authentication templates (uh_otp) carry the code in a copy-code URL button too.
    if (opts?.buttonParam) components.push({ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: opts.buttonParam }] });
    const res = await fetch(`https://graph.facebook.com/${this.c.WA_API_VERSION}/${this.c.WA_PHONE_NUMBER_ID}/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.c.WA_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: to.replace(/^\+/, ''),
        type: 'template',
        template: { name: template, language: { code: 'en' }, components },
      }),
    });
    const json = (await res.json().catch(() => ({}))) as { messages?: { id: string }[]; error?: { message?: string } };
    if (!res.ok) throw new Error(`whatsapp ${res.status}: ${json.error?.message ?? 'send failed'}`);
    return { id: json.messages?.[0]?.id ?? 'unknown' };
  }
}

export class SmtpEmail implements EmailSender {
  private transport;
  constructor(smtpUrl: string, private from: string) {
    this.transport = nodemailer.createTransport(smtpUrl);
  }
  async send(to: string, subject: string, text: string, html?: string) {
    const info = await this.transport.sendMail({ from: this.from, to, subject, text, html });
    return { id: String(info.messageId) };
  }
}

export class ExpoPush implements PushSender {
  async send(tokens: string[], title: string, body: string, data?: Record<string, unknown>) {
    if (!tokens.length) return { ids: [] };
    const res = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(tokens.map((to) => ({ to, title, body, data, sound: 'default' }))),
    });
    if (!res.ok) throw new Error(`expo push ${res.status}`);
    const json = (await res.json()) as { data?: { id?: string; status: string; message?: string }[] };
    const bad = json.data?.find((d) => d.status === 'error');
    if (bad) throw new Error(`expo push error: ${bad.message}`);
    return { ids: (json.data ?? []).map((d) => d.id ?? '') };
  }
}
