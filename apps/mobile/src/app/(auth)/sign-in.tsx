import React, { useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AuthHeader } from '@/features/auth/AuthHeader';
import { Screen } from '@/components/Screen';
import { Icon } from '@/components/Icon';
import { Txt } from '@/components/Txt';
import { Button, Card, Row } from '@/components/ui';
import { api, ApiError } from '@/api';
import { formatPhoneInput, normalisePhone } from '@/lib/format';
import { colors, fonts, radius, shadows, noOutline } from '@/theme/tokens';
import { t } from '@/strings';

const schema = z.object({
  phone: z.string().refine((v) => !!normalisePhone(v), t.signIn.phoneError),
  consent: z.literal(true, { errorMap: () => ({ message: t.signIn.consentRequired }) }),
});
type Form = z.infer<typeof schema>;

export default function SignIn() {
  const { control, handleSubmit, formState: { errors } } = useForm<Form>({ resolver: zodResolver(schema), defaultValues: { phone: '', consent: true as const } });
  const [serverError, setServerError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const onSubmit = handleSubmit(async ({ phone }) => {
    const target = normalisePhone(phone)!;
    setSending(true);
    setServerError(null);
    try {
      const res = await api.auth.sendOtp({ target, channel: 'whatsapp' });
      router.push({ pathname: '/otp-whatsapp', params: { challengeId: res.challengeId, target, masked: res.maskedTarget, resendAfter: String(res.resendAfterSec) } });
    } catch (e) {
      const err = e instanceof ApiError ? e : null;
      if (err?.code === 'channel_failed') {
        router.push({ pathname: '/otp-email', params: { reason: 'channel_failed', phone: target } });
      } else setServerError(err?.message ?? t.common.errorBody);
    } finally {
      setSending(false);
    }
  });

  return (
    <Screen header={<AuthHeader title={t.signIn.title} subtitle={t.signIn.subtitle} />} contentStyle={{ paddingHorizontal: 18, paddingTop: 22, gap: 16 }}>
      <View style={{ gap: 8 }}>
        <Txt v="small" w={800} nativeID="phoneLabel">{t.signIn.phoneLabel}</Txt>
        <Controller control={control} name="phone" render={({ field }) => (
          <View style={[{ height: 58, paddingLeft: 16, paddingRight: 8, borderRadius: radius.xl, backgroundColor: '#FFFFFF', flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 2, borderColor: errors.phone ? colors.redBright : colors.blue }, shadows.soft]}>
            <Txt v="body" w={800} size={16}>+91</Txt>
            <View style={{ width: 1, height: 26, backgroundColor: colors.border }} />
            <TextInput
              testID="phone-input" accessibilityLabel={t.signIn.phoneLabel} accessibilityLabelledBy="phoneLabel"
              value={field.value} onChangeText={(v) => { setServerError(null); field.onChange(formatPhoneInput(v)); }} onBlur={field.onBlur}
              keyboardType="phone-pad" textContentType="telephoneNumber" autoComplete="tel" maxLength={11} placeholder="98765 43210" placeholderTextColor={colors.faint}
              returnKeyType="send" onSubmitEditing={() => onSubmit()} autoFocus
              style={[{ flex: 1, height: 44, fontFamily: fonts.bold, fontSize: 17, letterSpacing: 0.5, color: colors.navy }, noOutline]}
            />
          </View>
        )} />
        {errors.phone || serverError ? <Txt v="caption" c={colors.red} accessibilityRole="alert">{errors.phone?.message ?? serverError}</Txt> : null}
      </View>
      <Button title={t.signIn.sendWhatsApp} onPress={() => onSubmit()} loading={sending} testID="send-whatsapp"
        leading={<View style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: colors.whatsapp, alignItems: 'center', justifyContent: 'center' }}><Icon name="whatsapp" color="#FFFFFF" size={16} strokeWidth={2} /></View>} />
      <Row gap={12}>
        <View style={{ flex: 1, height: 1, backgroundColor: colors.border }} />
        <Txt v="small" w={700} c={colors.mutedSoft}>{t.signIn.or}</Txt>
        <View style={{ flex: 1, height: 1, backgroundColor: colors.border }} />
      </Row>
      <Button title={t.signIn.useEmail} variant="white" icon="mail" size="md" onPress={() => router.push('/otp-email')} testID="use-email" />
      <View style={{ flex: 1 }} />
      <Controller control={control} name="consent" render={({ field }) => (
        <Card style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
          <Pressable onPress={() => field.onChange(field.value ? (false as unknown as true) : true)} accessibilityRole="checkbox" accessibilityState={{ checked: !!field.value }} accessibilityLabel={t.signIn.consent} hitSlop={12} testID="consent"
            style={{ width: 24, height: 24, borderRadius: 7, marginTop: 2, alignItems: 'center', justifyContent: 'center', backgroundColor: field.value ? colors.blue : '#FFFFFF', borderWidth: 2, borderColor: field.value ? colors.blue : colors.borderStrong }}>
            {field.value ? <Icon name="check" color="#FFFFFF" size={14} strokeWidth={3} /> : null}
          </Pressable>
          <View style={{ flex: 1, gap: 4 }}>
            <Txt v="small" c={colors.muted}>{t.signIn.consent}</Txt>
            {errors.consent ? <Txt v="caption" c={colors.red}>{errors.consent.message}</Txt> : null}
          </View>
        </Card>
      )} />
    </Screen>
  );
}
