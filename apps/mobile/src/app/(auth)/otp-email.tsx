import React, { useRef, useState } from 'react';
import { View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { AuthHeader } from '@/features/auth/AuthHeader';
import { OtpFooter, OtpStatus } from '@/features/auth/OtpParts';
import { useOtpFlow } from '@/features/auth/useOtpFlow';
import { OtpInput, type OtpInputHandle } from '@/components/OtpInput';
import { Screen } from '@/components/Screen';
import { Icon } from '@/components/Icon';
import { Txt } from '@/components/Txt';
import { Badge, Button, Card, Field, Row } from '@/components/ui';
import { colors } from '@/theme/tokens';
import { t } from '@/strings';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function OtpEmail() {
  const p = useLocalSearchParams<{ reason?: string; phone?: string }>();
  const [email, setEmail] = useState('');
  const [emailError, setEmailError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const flow = useOtpFlow({ target: email.trim().toLowerCase(), channel: 'email' });
  const otpRef = useRef<OtpInputHandle>(null);

  const send = async () => {
    const target = email.trim().toLowerCase();
    if (!EMAIL.test(target)) { setEmailError('Enter a valid email address'); return; }
    setEmailError(null);
    const r = await flow.send(target);
    if (r.ok) { setSentTo(target); setTimeout(() => otpRef.current?.focus(0), 50); }
  };

  return (
    <Screen
      header={<AuthHeader title={t.otp.emailTitle} subtitle={t.otp.emailSubtitle} art="mail" backTo="/sign-in" />}
      contentStyle={{ paddingHorizontal: 18, paddingTop: 22, gap: 16 }}
      footer={sentTo
        ? <Button title={flow.verifying ? t.otp.verifying : t.otp.verify} loading={flow.verifying} disabled={flow.code.length !== 6 || flow.locked} onPress={() => flow.verify()} testID="verify" />
        : <Button title={t.otp.sendCode} onPress={send} loading={flow.sending} testID="send-email" />}
    >
      {p.reason === 'channel_failed' ? (
        <Card tone="orange" style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
          <Icon name="info" color={colors.orangeIcon} />
          <Txt v="small" c={colors.orangeInkSoft} style={{ flex: 1 }} accessibilityRole="alert">{t.otp.channelFailed}</Txt>
        </Card>
      ) : null}
      <Field label={t.otp.emailLabel} value={email} onChangeText={(v) => { setEmail(v); setSentTo(null); setEmailError(null); }} error={emailError}
        keyboardType="email-address" autoCapitalize="none" autoComplete="email" textContentType="emailAddress" placeholder="you@gmail.com" tone="white"
        returnKeyType="send" onSubmitEditing={send} testID="email-input" boxStyle={{ height: 56, borderRadius: 20 }}
        right={sentTo ? <Badge label={t.otp.codeSent} tone="green" /> : null} />
      {sentTo ? (
        <>
          <View style={{ gap: 10 }}>
            <Txt v="small" w={800} accessibilityRole="header">{t.otp.enterSixDigit}</Txt>
            <OtpInput ref={otpRef} value={flow.code} onChange={(c) => { flow.setError(null); flow.setCode(c); }} onComplete={(c) => flow.verify(c)} error={!!flow.error} disabled={flow.locked || flow.verifying} autoFocus={false} />
            <OtpStatus error={flow.error} locked={flow.locked} />
          </View>
          <Card tone="orange" style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
            <Icon name="info" color={colors.orangeIcon} size={22} />
            <Txt v="small" c={colors.orangeInkSoft} style={{ flex: 1 }}>{t.otp.spamHint}</Txt>
          </Card>
        </>
      ) : flow.error ? <Txt v="small" c={colors.red} accessibilityRole="alert">{flow.error}</Txt> : null}
      <Row justify="space-between">
        {sentTo
          ? flow.resendLeft > 0
            ? <Txt v="small" w={700} c={colors.mutedSoft}>{t.otp.resendIn(flow.resendLeft)}</Txt>
            : <Button title={t.otp.resend} variant="ghost" size="sm" onPress={send} loading={flow.sending} style={{ marginLeft: -14 }} testID="resend" />
          : <View />}
        <Button title={t.otp.useWhatsApp} variant="ghost" size="sm" onPress={() => router.replace('/sign-in')} style={{ marginRight: -14 }} />
      </Row>
      <OtpFooter />
    </Screen>
  );
}
