import { View } from 'react-native';
import { router } from 'expo-router';
import { goBack } from '@/lib/links';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api';
import { qk, useMe } from '@/api/hooks';
import { useAuth } from '@/auth/store';
import { Screen, TitleHeader } from '@/components/Screen';
import { ErrorState, SkeletonList, errorMessage } from '@/components/states';
import { Txt } from '@/components/Txt';
import { Button, Card, Chip, Field, Row } from '@/components/ui';
import { dobToIso, isoToDob } from '@/lib/format';
import { colors } from '@/theme/tokens';
import { t } from '@/strings';

const schema = z.object({
  name: z.string().trim().min(2, 'Enter your full name'),
  email: z.string().trim().email('Enter a valid email').or(z.literal('')),
  dob: z.string().refine((v) => !!dobToIso(v), 'Enter date of birth as DD-MM-YYYY'),
  city: z.string().trim().min(2, 'Enter your city'),
  gender: z.enum(['female', 'male', 'other']),
});
type Form = z.infer<typeof schema>;

export default function EditProfile() {
  const me = useMe();
  if (me.isPending) return <Screen header={<TitleHeader title={t.profile.editProfile} fallback="/profile" />}><SkeletonList count={1} /></Screen>;
  if (me.isError || !me.data) return <Screen header={<TitleHeader title={t.profile.editProfile} fallback="/profile" />}><ErrorState error={me.error} onRetry={() => me.refetch()} /></Screen>;
  return <EditForm u={me.data} />;
}

function EditForm({ u }: { u: NonNullable<ReturnType<typeof useMe>['data']> }) {
  const qc = useQueryClient();
  const setUser = useAuth((s) => s.setUser);
  const { control, handleSubmit, formState: { errors } } = useForm<Form>({
    resolver: zodResolver(schema),
    defaultValues: { name: u.name ?? '', email: u.email ?? '', dob: isoToDob(u.dob), city: u.city ?? '', gender: u.gender ?? 'other' },
  });
  const save = useMutation({
    mutationFn: (v: Form) => api.me.patch({ name: v.name.trim(), email: v.email || undefined, dob: dobToIso(v.dob)!, city: v.city.trim(), gender: v.gender }),
    onSuccess: (user) => { setUser(user); qc.setQueryData(qk.me, user); qc.invalidateQueries({ queryKey: qk.patients }); qc.invalidateQueries({ queryKey: qk.home }); goBack('/profile'); },
  });
  return (
    <Screen header={<TitleHeader title={t.profile.editProfile} fallback="/profile" />} footer={<Button title={t.common.save} onPress={() => handleSubmit((v) => save.mutate(v))()} loading={save.isPending} testID="save-profile" />}>
      <Card elevated style={{ gap: 12 }}>
        <Controller control={control} name="name" render={({ field }) => <Field label={t.profileSetup.name} value={field.value} onChangeText={field.onChange} error={errors.name?.message} />} />
        <Controller control={control} name="email" render={({ field }) => <Field label={t.profileSetup.email} value={field.value} onChangeText={field.onChange} error={errors.email?.message} keyboardType="email-address" autoCapitalize="none" />} />
        <Row gap={10} align="flex-start">
          <View style={{ flex: 1 }}><Controller control={control} name="dob" render={({ field }) => <Field label={t.profileSetup.dob} placeholder={t.profileSetup.dobHint} value={field.value} onChangeText={field.onChange} error={errors.dob?.message} />} /></View>
          <View style={{ flex: 1 }}><Controller control={control} name="city" render={({ field }) => <Field label={t.profileSetup.city} value={field.value} onChangeText={field.onChange} error={errors.city?.message} />} /></View>
        </Row>
        <Controller control={control} name="gender" render={({ field }) => (
          <View style={{ gap: 6 }}>
            <Txt v="caption" w={800} c={colors.muted}>{t.profileSetup.gender}</Txt>
            <Row gap={8}>{(['female', 'male', 'other'] as const).map((g) => <Chip key={g} tone="navy" label={t.genders[g]} selected={field.value === g} onPress={() => field.onChange(g)} style={{ flex: 1, justifyContent: 'center' }} />)}</Row>
          </View>
        )} />
      </Card>
      {save.isError ? <Txt v="small" c={colors.red} accessibilityRole="alert">{errorMessage(save.error)}</Txt> : null}
    </Screen>
  );
}
