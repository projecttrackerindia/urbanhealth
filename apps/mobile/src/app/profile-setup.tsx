import React, { useState } from 'react';
import { View } from 'react-native';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { GradientHeader, Screen } from '@/components/Screen';
import { Sheet } from '@/components/Sheet';
import { errorMessage } from '@/components/states';
import { Txt } from '@/components/Txt';
import { Avatar, Button, Card, Chip, Field, IconButton, Row, Toggle } from '@/components/ui';
import { PatientForm } from '@/features/forms/PatientForm';
import { api } from '@/api';
import type { Gender, Patient } from '@/api/types';
import { useAuth } from '@/auth/store';
import { dobToIso } from '@/lib/format';
import { ageFromDob } from '@/lib/time';
import { colors, shadows } from '@/theme/tokens';
import { t } from '@/strings';

const schema = z.object({
  name: z.string().trim().min(2, 'Enter your full name'),
  dob: z.string().refine((v) => !!dobToIso(v), 'Enter date of birth as DD-MM-YYYY'),
  city: z.string().trim().min(2, 'Enter your city'),
  gender: z.enum(['female', 'male', 'other']),
  email: z.string().trim().email('Enter a valid email').or(z.literal('')),
  whatsapp: z.boolean(),
});
type Form = z.infer<typeof schema>;

export default function ProfileSetup() {
  const user = useAuth((s) => s.user);
  const completeProfile = useAuth((s) => s.completeProfile);
  const qc = useQueryClient();
  const [sheet, setSheet] = useState<{ open: boolean; edit?: Patient }>({ open: false });
  const { control, handleSubmit, formState: { errors } } = useForm<Form>({
    resolver: zodResolver(schema),
    defaultValues: { name: '', dob: '', city: '', gender: 'female', email: user?.email ?? '', whatsapp: true },
  });
  const family = useQuery({ queryKey: ['patients'], queryFn: api.patients.list, select: (d) => d.items.filter((p) => p.relation !== 'self') });

  const save = useMutation({
    mutationFn: async (v: Form) => {
      const me = await api.me.patch({ name: v.name.trim(), dob: dobToIso(v.dob)!, city: v.city.trim(), gender: v.gender as Gender, ...(v.email && !user?.email ? { email: v.email } : {}) });
      await api.me.setConsents({ shareReports: true, whatsappUpdates: v.whatsapp });
      return me;
    },
    // Saving the profile creates the "self" patient on the server; drop the list cached before it existed,
    // otherwise "Who is this for?" has no patient and the first booking can't continue.
    onSuccess: async (me) => {
      await qc.invalidateQueries({ queryKey: ['patients'] });
      completeProfile(me);
    },
  });
  const savePatient = useMutation({
    mutationFn: (v: Parameters<typeof api.patients.create>[0]) => (sheet.edit ? api.patients.update(sheet.edit.id, v) : api.patients.create(v)),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['patients'] }); setSheet({ open: false }); },
  });

  return (
    <Screen
      header={
        <GradientHeader style={{ paddingHorizontal: 20, paddingBottom: 22, gap: 10 }}>
          <Row gap={6} style={{ alignSelf: 'flex-start', paddingVertical: 7, paddingHorizontal: 12, borderRadius: 14, backgroundColor: colors.glass, borderWidth: 1, borderColor: colors.glassBorder }}>
            <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: colors.greenLive }} />
            <Txt v="caption" w={700} c="#FFFFFF">{t.profileSetup.verified}</Txt>
          </Row>
          <Txt v="h2" size={28} c="#FFFFFF" accessibilityRole="header">{t.profileSetup.title}</Txt>
          <Txt v="bodyRegular" w={500} c={colors.onDarkSoft}>{t.profileSetup.subtitle}</Txt>
        </GradientHeader>
      }
      footer={<Button title={t.common.continue} onPress={() => handleSubmit((v) => save.mutate(v))()} loading={save.isPending} testID="setup-continue" />}
    >
      <Card elevated style={{ gap: 12 }}>
        <Controller control={control} name="name" render={({ field }) => <Field label={t.profileSetup.name} value={field.value} onChangeText={field.onChange} error={errors.name?.message} autoComplete="name" textContentType="name" testID="setup-name" />} />
        <Row gap={10} align="flex-start">
          <View style={{ flex: 1 }}><Controller control={control} name="dob" render={({ field }) => <Field label={t.profileSetup.dob} placeholder={t.profileSetup.dobHint} value={field.value} onChangeText={field.onChange} error={errors.dob?.message} keyboardType="numbers-and-punctuation" testID="setup-dob" />} /></View>
          <View style={{ flex: 1 }}><Controller control={control} name="city" render={({ field }) => <Field label={t.profileSetup.city} value={field.value} onChangeText={field.onChange} error={errors.city?.message} placeholder="Kochi" testID="setup-city" />} /></View>
        </Row>
        <Controller control={control} name="gender" render={({ field }) => (
          <View style={{ gap: 6 }}>
            <Txt v="caption" w={800} c={colors.muted}>{t.profileSetup.gender}</Txt>
            <Row gap={8}>
              {(['female', 'male', 'other'] as const).map((g) => <Chip key={g} tone="navy" label={t.genders[g]} selected={field.value === g} onPress={() => field.onChange(g)} style={{ flex: 1, justifyContent: 'center' }} />)}
            </Row>
          </View>
        )} />
        {!user?.email ? <Controller control={control} name="email" render={({ field }) => <Field label={t.profileSetup.email} value={field.value} onChangeText={field.onChange} error={errors.email?.message} keyboardType="email-address" autoCapitalize="none" />} /> : null}
        <Controller control={control} name="whatsapp" render={({ field }) => <Toggle label={t.profileSetup.whatsappConsent} value={field.value} onChange={field.onChange} />} />
      </Card>
      <Card elevated style={{ gap: 10 }}>
        <View>
          <Txt v="body" w={800}>{t.profileSetup.family}</Txt>
          <Txt v="caption" c={colors.mutedSoft}>{t.profileSetup.familySub}</Txt>
        </View>
        {(family.data ?? []).map((p) => (
          <Row key={p.id} gap={12} style={{ padding: 10, borderRadius: 16, backgroundColor: colors.surfaceMuted }}>
            <Avatar name={p.name} size={38} />
            <View style={{ flex: 1 }}>
              <Txt v="bodyRegular" w={800}>{p.name}</Txt>
              <Txt v="caption" c={colors.mutedSoft}>{t.relations[p.relation]}{ageFromDob(p.dob) !== null ? ` · ${ageFromDob(p.dob)} years` : ''}</Txt>
            </View>
            <IconButton icon="edit" label={`${t.common.edit} ${p.name}`} onPress={() => setSheet({ open: true, edit: p })} />
          </Row>
        ))}
        <Button title={t.profileSetup.addFamily} variant="white" size="sm" onPress={() => setSheet({ open: true })} style={[{ borderWidth: 1.5, borderColor: colors.borderBlue }, shadows.soft]} testID="add-family" />
      </Card>
      {save.isError ? <Txt v="small" c={colors.red} accessibilityRole="alert">{errorMessage(save.error)}</Txt> : null}
      <Sheet visible={sheet.open} onClose={() => setSheet({ open: false })} title={sheet.edit ? t.profile.editMember : t.profile.addMember}>
        <PatientForm key={sheet.edit?.id ?? 'new'} initial={sheet.edit} onSubmit={(v) => savePatient.mutate(v)} submitting={savePatient.isPending} error={savePatient.isError ? errorMessage(savePatient.error) : null} />
      </Sheet>
    </Screen>
  );
}
