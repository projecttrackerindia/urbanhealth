import { View } from 'react-native';
import { DEFAULTS, refundFor, type RefundDecision } from '@uh/shared';
import type { Booking } from '@/api/types';
import { Txt } from '@/components/Txt';
import { rupees } from '@/lib/format';
import { colors, radius } from '@/theme/tokens';
import { t } from '@/strings';

type Payable = Pick<Booking, 'feePaise' | 'platformFeePaise' | 'discountPaise' | 'startsAt' | 'payMode' | 'totalPaise'> & { payment?: Booking['payment'] };

/** What the patient gets back if they cancel now (CONTRACT §6), using the shared refundFor(). */
export function refundPreview(b: Payable, now: Date): RefundDecision & { nothingPaid: boolean } {
  const nothingPaid = b.totalPaise === 0 || b.payMode === 'at_clinic' || (b.payment ? b.payment.status !== 'captured' : false);
  if (nothingPaid) return { refundPaise: 0, percent: 0, includesPlatformFee: false, rule: 'nothing_paid', nothingPaid };
  return { ...refundFor(b, new Date(b.startsAt), now, 'patient'), nothingPaid };
}

export function RefundPreview({ booking, now = new Date() }: { booking: Payable; now?: Date }) {
  const r = refundPreview(booking, now);
  const tone = r.nothingPaid ? 'muted' : r.percent === 100 ? 'green' : r.percent === 50 ? 'orange' : 'red';
  const bg = { green: colors.greenTint, orange: colors.orangeTintSoft, red: colors.redTint, muted: colors.surfaceMuted }[tone];
  const fg = { green: colors.greenInkDeep, orange: colors.orangeInkDeep, red: colors.red, muted: colors.navy }[tone];
  const title = r.nothingPaid ? t.cancel.nothingPaid : r.percent === 100 ? t.cancel.full : r.percent === 50 ? t.cancel.half : t.cancel.none;
  const sub = r.nothingPaid ? '' : r.percent === 0 ? t.cancel.within1h : `${t.cancel.refundTo}${booking.platformFeePaise > 0 ? `. ${t.cancel.platformKept}` : ''}`;
  return (
    <View testID="refund-preview" accessible accessibilityLiveRegion="polite" accessibilityLabel={`${title}, ${rupees(r.refundPaise)}. ${sub}`}
      style={{ padding: 14, borderRadius: radius.xl, backgroundColor: bg, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
      <View style={{ flex: 1, gap: 2 }}>
        <Txt v="body" w={800} c={fg} testID="refund-title">{title}</Txt>
        {sub ? <Txt v="caption" c={fg}>{sub}</Txt> : null}
      </View>
      <Txt v="h3" size={20} c={fg} testID="refund-amount">{rupees(r.refundPaise)}</Txt>
    </View>
  );
}

export const refundRuleText = () => t.cancel.rule.replace('4+', `${DEFAULTS.fullRefundHours}+`);
