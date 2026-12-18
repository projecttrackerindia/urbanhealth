import React from 'react';
import { View } from 'react-native';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Txt } from '@/components/Txt';
import { Button, Chip, Field, Row } from '@/components/ui';
import type { Gender, Patient, PatientInput, Relation } from '@/api/types';
import { dobToIso, isoToDob } from '@/lib/format';
import { colors } from '@/theme/tokens';
import { t } from '@/strings';

const RELATIONS: Relation[] = ['mother', 'father', 'spouse', 'child', 'other'];
const GENDERS: Gender[] = ['female', 'male', 'other'];

const schema = z.object({
  name: z.string().trim().min(2, 'Enter a name'),
  relation: z.enum(['self', 'mother', 'father', 'spouse', 'child', 'other']),
  gender: z.enum(['female', 'male', 'other']),
  dob: z.string().refine((v) => !!dobToIso(v), 'Enter date of birth as DD-MM-YYYY'),
  bloodGroup: z.string().trim().max(4).optional(),
});
type Form = z.infer<typeof schema>;

export function PatientForm({ initial, onSubmit, submitting, submitLabel = t.common.save, error }: { initial?: Partial<Patient>; onSubmit: (v: PatientInput) => void; submitting?: boolean; submitLabel?: string; error?: string | null }) {
  const { control, handleSubmit, formState: { errors } } = useForm<Form>({
    resolver: zodResolver(schema),
    defaultValues: { name: initial?.name ?? '', relation: initial?.relation ?? 'mother', gender: initial?.gender ?? 'female', dob: isoToDob(initial?.dob), bloodGroup: initial?.bloodGroup ?? '' },
  });
  const submit = handleSubmit((v) => onSubmit({ name: v.name.trim(), relation: v.relation, gender: v.gender, dob: dobToIso(v.dob)!, bloodGroup: v.bloodGroup || null }));
  const isSelf = initial?.relation === 'self';
  return (
    <View style={{ gap: 14 }}>
      <Controller control={control} name="name" render={({ field }) => <Field label={t.profileSetup.name} value={field.value} onChangeText={field.onChange} onBlur={field.onBlur} error={errors.name?.message} autoComplete="name" testID="pf-name" />} />
      {!isSelf ? (
        <Controller control={control} name="relation" render={({ field }) => (
          <View style={{ gap: 6 }}>
            <Txt v="caption" w={800} c={colors.muted}>{t.profile.relation}</Txt>
            <Row wrap gap={8}>{RELATIONS.map((r) => <Chip key={r} tone="navy" label={t.relations[r]} selected={field.value === r} onPress={() => field.onChange(r)} />)}</Row>
          </View>
        )} />
      ) : null}
      <Controller control={control} name="gender" render={({ field }) => (
        <View style={{ gap: 6 }}>
          <Txt v="caption" w={800} c={colors.muted}>{t.profileSetup.gender}</Txt>
          <Row gap={8}>{GENDERS.map((g) => <Chip key={g} tone="navy" label={t.genders[g]} selected={field.value === g} onPress={() => field.onChange(g)} style={{ flex: 1, justifyContent: 'center' }} />)}</Row>
        </View>
      )} />
      <Row gap={10} align="flex-start">
        <View style={{ flex: 1 }}>
          <Controller control={control} name="dob" render={({ field }) => <Field label={t.profileSetup.dob} placeholder={t.profileSetup.dobHint} value={field.value} onChangeText={field.onChange} error={errors.dob?.message} keyboardType="numbers-and-punctuation" testID="pf-dob" />} />
        </View>
        <View style={{ flex: 1 }}>
          <Controller control={control} name="bloodGroup" render={({ field }) => <Field label={t.profile.bloodGroup} placeholder="B+" value={field.value ?? ''} onChangeText={field.onChange} autoCapitalize="characters" />} />
        </View>
      </Row>
      {error ? <Txt v="small" c={colors.red} accessibilityRole="alert">{error}</Txt> : null}
      <Button title={submitLabel} onPress={() => submit()} loading={submitting} testID="pf-submit" />
    </View>
  );
}
