import React, { useRef } from 'react';
import { View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { goBack } from '@/lib/links';
import { AuthHeader } from '@/features/auth/AuthHeader';
import { OtpFooter, OtpStatus } from '@/features/auth/OtpParts';
import { useOtpFlow } from '@/features/auth/useOtpFlow';
import { OtpInput, type OtpInputHandle } from '@/components/OtpInput';
import { Screen } from '@/components/Screen';
import { Txt } from '@/components/Txt';
import { Button, Card, Row } from '@/components/ui';
import { maskPhone } from '@/lib/format';
import { colors } from '@/theme/tokens';
import { t } from '@/strings';

export default function OtpWhatsApp() {
  const p = useLocalSearchParams<{ challengeId: string; target: string; masked?: string; resendAfter?: string }>();
  const flow = useOtpFlow({ challengeId: p.challengeId, target: p.target, channel: 'whatsapp', resendAfterSec: Number(p.resendAfter ?? 30) });
  const otpRef = useRef<OtpInputHandle>(null);

  const resend = async () => {
    const r = await flow.send();
    if (!r.ok && r.code === 'channel_failed') router.replace({ pathname: '/otp-email', params: { reason: 'channel_failed' } });
    else otpRef.current?.focus(0);
  };

  return (
    <Screen
      header={<AuthHeader title={t.otp.waTitle} subtitle={t.otp.waSent(p.masked ?? maskPhone(p.target))} art="whatsapp" backTo="/sign-in" />}
      contentStyle={{ paddingHorizontal: 18, paddingTop: 24, gap: 18 }}
      footer={<Button title={flow.verifying ? t.otp.verifying : t.otp.verify} loading={flow.verifying} disabled={flow.code.length !== 6 || flow.locked} onPress={() => flow.verify()} testID="verify" />}
    >
      <View style={{ gap: 10 }}>
        <Txt v="small" w={800} accessibilityRole="header">{t.otp.enterCode}</Txt>
        <OtpInput ref={otpRef} value={flow.code} onChange={(c) => { flow.setError(null); flow.setCode(c); }} onComplete={(c) => flow.verify(c)} error={!!flow.error} disabled={flow.locked || flow.verifying} />
        <OtpStatus error={flow.error} locked={flow.locked} />
      </View>
      <Row justify="space-between">
        {flow.resendLeft > 0
          ? <Txt v="small" w={700} c={colors.mutedSoft} accessibilityLiveRegion="polite">{t.otp.resendIn(flow.resendLeft)}</Txt>
          : <Button title={t.otp.resend} variant="ghost" size="sm" onPress={resend} loading={flow.sending} testID="resend" style={{ marginLeft: -14 }} />}
        <Button title={t.otp.changeNumber} variant="ghost" size="sm" onPress={() => goBack('/sign-in')} style={{ marginRight: -14 }} />
      </Row>
      <Card style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <View style={{ flex: 1 }}>
          <Txt v="bodyRegular" w={800}>{t.otp.didntGet}</Txt>
          <Txt v="caption" c={colors.mutedSoft}>{t.otp.sendToEmail}</Txt>
        </View>
        <Button title={t.otp.useEmail} variant="muted" size="sm" onPress={() => router.replace({ pathname: '/otp-email', params: { phone: p.target } })} testID="switch-email" />
      </Card>
      <OtpFooter />
    </Screen>
  );
}
