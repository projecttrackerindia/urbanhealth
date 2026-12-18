import { DEFAULTS } from '@uh/shared';
import { prisma, type Db } from '../db.js';

/** Admin-editable settings (Setting table) with code defaults. */
export const SETTING_DEFAULTS = {
  platform_fee_paise: DEFAULTS.platformFeePaise,
  commission_default_bps: DEFAULTS.commissionBps,
  tds_bps: DEFAULTS.tdsBps,
  cancellation_full_refund_hours: DEFAULTS.fullRefundHours,
  cancellation_half_refund_hours: DEFAULTS.halfRefundHours,
  free_reschedule_hours: DEFAULTS.freeRescheduleHours,
  support_agent_refund_cap_paise: DEFAULTS.supportAgentRefundCapPaise,
  support_bot_refund_cap_paise: DEFAULTS.supportBotRefundCapPaise,
  payment_expiry_minutes: 15,
  no_show_after_minutes: 30,
  video_doctor_late_minutes: 15,
  clinic_cancel_review_threshold: 3,
} as const;
export type SettingKey = keyof typeof SETTING_DEFAULTS;

export async function getSetting<K extends SettingKey>(key: K, db: Db = prisma): Promise<number> {
  const row = await db.setting.findUnique({ where: { key } });
  const v = row?.value as unknown;
  return typeof v === 'number' ? v : SETTING_DEFAULTS[key];
}

export async function allSettings(db: Db = prisma) {
  const rows = await db.setting.findMany();
  const out: Record<string, unknown> = { ...SETTING_DEFAULTS };
  for (const r of rows) out[r.key] = r.value;
  return out;
}
