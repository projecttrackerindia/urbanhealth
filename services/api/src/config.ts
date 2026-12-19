import 'dotenv/config';
import { z } from 'zod';

const bool = z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1');

const Env = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4000),
  HOST: z.string().default('0.0.0.0'),
  LOG_LEVEL: z.string().default('info'),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().optional(),
  PUBLIC_BASE_URL: z.string().default('http://localhost:4000'),
  CORS_ORIGINS: z.string().default('http://localhost:5173,http://localhost:5174,http://localhost:4321,http://localhost:8081,http://localhost:19006,exp://'),

  JWT_SECRET: z.string().min(16).default('dev-only-secret-change-me-please'),
  OTP_PEPPER: z.string().default('dev-pepper'),
  FILE_SIGNING_SECRET: z.string().default('dev-file-secret'),
  ACCESS_TTL_SEC: z.coerce.number().default(15 * 60),
  REFRESH_TTL_DAYS: z.coerce.number().default(30),

  OTP_MODE: z.enum(['test', 'live']).default('test'),
  /** Test-mode code. Leave unset for 123456 locally; set a private 6-digit value on any public test deployment. */
  OTP_TEST_CODE: z.string().regex(/^\d{6}$/).optional(),
  WA_PHONE_NUMBER_ID: z.string().optional(),
  WA_TOKEN: z.string().optional(),
  WA_API_VERSION: z.string().default('v21.0'),
  WA_OTP_TEMPLATE: z.string().default('uh_otp'),
  SMTP_URL: z.string().optional(),
  MAIL_FROM: z.string().optional(),
  NOTIFY_MODE: z.enum(['test', 'live']).optional(),

  PAYMENTS_MODE: z.enum(['test', 'live']).default('test'),
  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().default('test-webhook-secret'),

  STORAGE: z.enum(['local', 's3', 'gcs']).default('local'),
  GCS_BUCKET: z.string().optional(),
  STORAGE_DIR: z.string().default('./storage'),
  S3_BUCKET: z.string().optional(),
  S3_REGION: z.string().default('ap-south-1'),
  S3_ENDPOINT: z.string().optional(),

  SUPPORT_BOT: z.enum(['fake', 'anthropic']).optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  SUPPORT_MODEL: z.string().default('claude-sonnet-4-5'),

  UH_LEGAL_NAME: z.string().default('Urban Health'),
  UH_GSTIN: z.string().optional(),
  UH_ADDRESS: z.string().optional(),
  UH_SAC: z.string().default('996211'),

  VIDEO_PROVIDER: z.enum(['fake']).default('fake'),
  RATE_LIMIT: bool.default('true'),
  /** Proxy trust for X-Forwarded-For: false (default), a hop count (e.g. 1 behind one load balancer), or a comma list of IPs/CIDRs. */
  TRUST_PROXY: z.string().default('false'),
  /** Refresh cookie: path, optional domain, and Secure (defaults to true in production). */
  REFRESH_COOKIE_PATH: z.string().default('/'),
  REFRESH_COOKIE_DOMAIN: z.string().optional(),
  REFRESH_COOKIE_SECURE: z.enum(['true', 'false']).optional(),
  RUN_JOBS_IN_API: bool.default('false'),
});

export type Config = z.infer<typeof Env> & { supportBot: 'fake' | 'anthropic'; notifyMode: 'test' | 'live'; corsOrigins: string[]; trustProxy: boolean | number | string[]; testHooks: boolean };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = Env.safeParse(env);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment: ${msg}`);
  }
  const c = parsed.data;
  if (c.NODE_ENV === 'production' && c.JWT_SECRET.startsWith('dev-only')) throw new Error('JWT_SECRET must be set in production');
  if (c.NODE_ENV === 'production' && c.OTP_MODE === 'test' && !c.OTP_TEST_CODE) throw new Error('OTP_TEST_CODE must be set when running test-mode OTP in production');
  if (c.OTP_MODE === 'live' && (!c.WA_PHONE_NUMBER_ID || !c.WA_TOKEN || !c.SMTP_URL || !c.MAIL_FROM)) {
    throw new Error('OTP_MODE=live needs WA_PHONE_NUMBER_ID, WA_TOKEN, SMTP_URL and MAIL_FROM');
  }
  if (c.PAYMENTS_MODE === 'live' && (!c.RAZORPAY_KEY_ID || !c.RAZORPAY_KEY_SECRET)) {
    throw new Error('PAYMENTS_MODE=live needs RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET');
  }
  return {
    ...c,
    supportBot: c.SUPPORT_BOT ?? (c.ANTHROPIC_API_KEY ? 'anthropic' : 'fake'),
    notifyMode: c.NOTIFY_MODE ?? c.OTP_MODE,
    corsOrigins: c.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),
    trustProxy: parseTrustProxy(c.TRUST_PROXY),
    // Test-only hooks (/v1/test/*): never in production, only with fake OTP and payments.
    testHooks: c.NODE_ENV !== 'production' && c.OTP_MODE === 'test' && c.PAYMENTS_MODE === 'test',
  };
}

export function parseTrustProxy(v: string): boolean | number | string[] {
  const t = v.trim().toLowerCase();
  if (!t || t === 'false' || t === '0' || t === 'no') return false;
  if (t === 'true') throw new Error('TRUST_PROXY=true trusts any client; set a hop count (e.g. 1) or the proxy IPs/CIDRs');
  if (/^\d+$/.test(t)) return Number(t);
  return v.split(',').map((s) => s.trim()).filter(Boolean);
}

export const config = loadConfig();
