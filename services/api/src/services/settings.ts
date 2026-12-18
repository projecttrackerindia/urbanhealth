import { DEFAULTS } from '@uh/shared';
import { prisma, type Db } from '../db.js';

/** Admin-editable settings (Setting table) with code defaults. */
export const SETTING_DEFAULTS = {
  platform_fee_paise: DEFAULTS.platformFeePaise,
  commission_default_bps: DEFAULTS.commissionBps,
  tds_bps: DEFAULTS.tdsBps,
  full_refund_hours: DEFAULTS.fullRefundHours,
  half_refund_hours: DEFAULTS.halfRefundHours,
  free_reschedule_hours: DEFAULTS.freeRescheduleHours,
  support_refund_cap_paise: DEFAULTS.supportAgentRefundCapPaise,
  bot_refund_cap_paise: DEFAULTS.supportBotRefundCapPaise,
  payment_expiry_minutes: 15,
  no_show_after_minutes: 30,
  video_doctor_late_minutes: 15,
  clinic_cancel_review_threshold: 3,
} as const;
export type SettingKey = keyof typeof SETTING_DEFAULTS;

/** Settings are read through a per-process cache of at most 60 s; admin writes clear it at once on this instance. */
const TTL_MS = 60_000;
let cache: { at: number; values: Map<string, unknown> } | null = null;
export function invalidateSettings() { cache = null; }

async function loadAll(db: Db) {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.values;
  const rows = await db.setting.findMany();
  const values = new Map(rows.map((r) => [r.key, r.value as unknown]));
  // Only cache reads made outside a transaction, so a rolled-back write is never cached.
  if (db === prisma) cache = { at: Date.now(), values };
  return values;
}

export async function getSetting<K extends SettingKey>(key: K, db: Db = prisma): Promise<number> {
  const v = (await loadAll(db)).get(key);
  return typeof v === 'number' ? v : SETTING_DEFAULTS[key];
}

/** Refund windows for the shared refundFor(). */
export async function refundWindows(db: Db = prisma) {
  return { fullRefundHours: await getSetting('full_refund_hours', db), halfRefundHours: await getSetting('half_refund_hours', db) };
}

export async function allSettings(db: Db = prisma) {
  const rows = await db.setting.findMany();
  const out: Record<string, unknown> = { ...SETTING_DEFAULTS };
  for (const r of rows) out[r.key] = r.value;
  return out;
}
