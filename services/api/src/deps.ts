import { Redis } from 'ioredis';
import { pino, type Logger } from 'pino';
import type { Config } from './config.js';
import { config as defaultConfig } from './config.js';
import { CloudWhatsApp, ExpoPush, FakeMessaging, SmtpEmail, type Messaging } from './adapters/messaging.js';
import { FakeGateway, RazorpayGateway, type PaymentGateway } from './adapters/payments.js';
import { GcsStorage, LocalStorage, S3Storage, type Storage } from './adapters/storage.js';
import { FakeVideo, type VideoProvider } from './adapters/video.js';
import { AnthropicSupportAgent, FakeSupportAgent, type SupportAgent } from './adapters/support-agent.js';
import { MemoryCache, RedisCache, type Cache } from './lib/cache.js';

/** Everything external, chosen by env. Tests read the fakes from here. */
export type Deps = {
  config: Config;
  log: Logger;
  otpMessaging: Messaging;
  messaging: Messaging;
  gateway: PaymentGateway;
  storage: Storage;
  video: VideoProvider;
  supportAgent: SupportAgent;
  cache: Cache;
  redis: Redis | null;
};

export const PINO_REDACT = ['req.headers.authorization', 'req.headers.cookie', '*.phone', '*.email', '*.target', '*.code', '*.refresh', '*.access'];

function buildMessaging(c: Config, mode: 'test' | 'live', log: Logger): Messaging {
  if (mode === 'test') return new FakeMessaging(log);
  return {
    whatsapp: new CloudWhatsApp(c),
    email: new SmtpEmail(c.SMTP_URL!, c.MAIL_FROM!),
    push: new ExpoPush(),
  };
}

export function createDeps(c: Config = defaultConfig): Deps {
  const log = pino({ level: c.NODE_ENV === 'test' ? 'silent' : c.LOG_LEVEL, redact: PINO_REDACT });
  const redis = c.REDIS_URL ? new Redis(c.REDIS_URL, { maxRetriesPerRequest: null, lazyConnect: false }) : null;
  const otpMessaging = buildMessaging(c, c.OTP_MODE, log);
  const messaging = c.notifyMode === c.OTP_MODE ? otpMessaging : buildMessaging(c, c.notifyMode, log);
  return {
    config: c,
    log,
    otpMessaging,
    messaging,
    gateway: c.PAYMENTS_MODE === 'live' ? new RazorpayGateway(c) : new FakeGateway(),
    storage: c.STORAGE === 's3' ? new S3Storage(c.S3_BUCKET!, c.S3_REGION, c.S3_ENDPOINT)
      : c.STORAGE === 'gcs' ? new GcsStorage(c.GCS_BUCKET!, c.PUBLIC_BASE_URL, c.FILE_SIGNING_SECRET)
      : new LocalStorage(c.STORAGE_DIR, c.PUBLIC_BASE_URL, c.FILE_SIGNING_SECRET),
    video: new FakeVideo(c.JWT_SECRET, c.PUBLIC_BASE_URL),
    supportAgent: c.supportBot === 'anthropic' && c.ANTHROPIC_API_KEY ? new AnthropicSupportAgent(c.ANTHROPIC_API_KEY, c.SUPPORT_MODEL) : new FakeSupportAgent(),
    cache: redis ? new RedisCache(redis) : new MemoryCache(),
    redis,
  };
}

let current: Deps | null = null;
export function deps(): Deps {
  if (!current) current = createDeps();
  return current;
}
export function setDeps(d: Deps) { current = d; }
