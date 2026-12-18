import React from 'react';
import { View } from 'react-native';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Txt } from '@/components/Txt';
import { Button, Chip, Field, Row } from '@/components/ui';
import type { Address, AddressInput } from '@/api/types';
import { colors } from '@/theme/tokens';
import { t } from '@/strings';

const schema = z.object({
  label: z.string().trim().min(1, 'Add a label'),
  line1: z.string().trim().min(3, 'Enter house and street'),
  line2: z.string().optional(),
  area: z.string().trim().min(2, 'Enter the area'),
  city: z.string().trim().min(2, 'Enter the city'),
  pincode: z.string().regex(/^\d{6}$/, 'Enter a 6-digit pincode'),
});
type Form = z.infer<typeof schema>;

export function AddressForm({ initial, onSubmit, submitting, error }: { initial?: Partial<Address>; onSubmit: (v: AddressInput) => void; submitting?: boolean; error?: string | null }) {
  const { control, handleSubmit, formState: { errors } } = useForm<Form>({
    resolver: zodResolver(schema),
    defaultValues: { label: initial?.label ?? 'Home', line1: initial?.line1 ?? '', line2: initial?.line2 ?? '', area: initial?.area ?? '', city: initial?.city ?? 'Kochi', pincode: initial?.pincode ?? '' },
  });
  const submit = handleSubmit((v) => onSubmit({ ...v, line2: v.line2 || null, lat: initial?.lat ?? null, lng: initial?.lng ?? null }));
  return (
    <View style={{ gap: 14 }}>
      <Controller control={control} name="label" render={({ field }) => (
        <View style={{ gap: 6 }}>
          <Txt v="caption" w={800} c={colors.muted}>{t.profile.label}</Txt>
          <Row gap={8} wrap>{['Home', 'Work', "Parents' home"].map((l) => <Chip key={l} tone="navy" label={l} selected={field.value === l} onPress={() => field.onChange(l)} />)}</Row>
        </View>
      )} />
      <Controller control={control} name="line1" render={({ field }) => <Field label={t.profile.line1} value={field.value} onChangeText={field.onChange} error={errors.line1?.message} autoComplete="street-address" testID="ad-line1" />} />
      <Controller control={control} name="line2" render={({ field }) => <Field label={t.profile.line2} value={field.value ?? ''} onChangeText={field.onChange} />} />
      <Row gap={10} align="flex-start">
        <View style={{ flex: 1 }}><Controller control={control} name="area" render={({ field }) => <Field label={t.profile.area} value={field.value} onChangeText={field.onChange} error={errors.area?.message} testID="ad-area" />} /></View>
        <View style={{ flex: 1 }}><Controller control={control} name="city" render={({ field }) => <Field label={t.profile.city} value={field.value} onChangeText={field.onChange} error={errors.city?.message} />} /></View>
      </Row>
      <Controller control={control} name="pincode" render={({ field }) => <Field label={t.profile.pincode} value={field.value} onChangeText={(v) => field.onChange(v.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad" error={errors.pincode?.message} autoComplete="postal-code" testID="ad-pincode" />} />
      {error ? <Txt v="small" c={colors.red} accessibilityRole="alert">{error}</Txt> : null}
      <Button title={t.common.save} onPress={() => submit()} loading={submitting} testID="ad-submit" />
    </View>
  );
}
