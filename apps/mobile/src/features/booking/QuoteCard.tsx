import { View } from 'react-native';
import { quote as sharedQuote, type Quote } from '@uh/shared';
import type { PayMode } from '@/api/types';
import { Txt } from '@/components/Txt';
import { Card, Divider, KV } from '@/components/ui';
import { rupees } from '@/lib/format';
import { colors } from '@/theme/tokens';
import { t } from '@/strings';

/** Client-side preview of the price using the shared money rules; the server quote replaces it when it arrives. */
export function localQuote(feePaise: number, payMode: PayMode, freeFollowUp = false): Quote {
  return sharedQuote(feePaise, { payMode, freeFollowUp });
}

export function QuoteCard({ q, feeLabel = t.review.consultFee }: { q: Quote; feeLabel?: string }) {
  if (q.freeFollowUp) {
    return (
      <Card tone="green" style={{ gap: 4 }} testID="quote-free">
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <Txt v="body" w={800} c={colors.greenInkDeep}>{t.review.freeFollowUp}</Txt>
          <Txt v="title" c={colors.greenInkDeep} testID="quote-total">{rupees(0)}</Txt>
        </View>
        <Txt v="caption" c={colors.greenInk}>{t.review.freeFollowUpSub}</Txt>
      </Card>
    );
  }
  return (
    <Card elevated style={{ gap: 8 }} testID="quote">
      <KV k={feeLabel} v={rupees(q.feePaise)} />
      {q.discountPaise > 0 ? <KV k={t.review.discount} v={`− ${rupees(q.discountPaise)}`} /> : null}
      {q.platformFeePaise > 0 ? <KV k={t.review.platformFee} v={rupees(q.platformFeePaise)} /> : null}
      <Divider />
      <View accessibilityLabel={`${t.review.total} ${rupees(q.totalPaise)}`} testID="quote-total-row">
        <KV k={t.review.total} v={rupees(q.totalPaise)} strong />
      </View>
    </Card>
  );
}
