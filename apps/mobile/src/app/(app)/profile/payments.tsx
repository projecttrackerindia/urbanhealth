import { View } from 'react-native';
import { Icon } from '@/components/Icon';
import { Screen, TitleHeader } from '@/components/Screen';
import { Txt } from '@/components/Txt';
import { Card, Row } from '@/components/ui';
import { colors } from '@/theme/tokens';
import { t } from '@/strings';

/** Placeholder: saved methods arrive with Razorpay customer tokens in a later release. */
export default function Payments() {
  return (
    <Screen header={<TitleHeader title={t.profile.payments} fallback="/profile" />}>
      <Card elevated style={{ gap: 12 }}>
        {[['UPI', 'Google Pay, PhonePe, Paytm and more'], ['Cards', 'Visa, Mastercard, RuPay'], ['Net banking', 'All major Indian banks']].map(([k, v]) => (
          <Row key={k} gap={12}>
            <View style={{ width: 40, height: 40, borderRadius: 14, backgroundColor: colors.blueTint, alignItems: 'center', justifyContent: 'center' }}><Icon name="card" color={colors.blue} /></View>
            <View style={{ flex: 1 }}><Txt v="body" w={800}>{k}</Txt><Txt v="caption" c={colors.mutedSoft}>{v}</Txt></View>
          </Row>
        ))}
      </Card>
      <Card tone="blue"><Txt v="small" c={colors.blueDeep}>{t.profile.paymentsBody}</Txt></Card>
    </Screen>
  );
}
