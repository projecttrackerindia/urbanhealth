import { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api';
import { qk, usePatients } from '@/api/hooks';
import type { Patient } from '@/api/types';
import { Screen, TitleHeader } from '@/components/Screen';
import { Sheet } from '@/components/Sheet';
import { EmptyState, ErrorState, SkeletonList, errorMessage } from '@/components/states';
import { Txt } from '@/components/Txt';
import { Avatar, Button, Card, IconButton, Row } from '@/components/ui';
import { ageFromDob } from '@/lib/time';
import { colors } from '@/theme/tokens';
import { t } from '@/strings';

export default function Family() {
  const q = usePatients();
  const qc = useQueryClient();
  const [toRemove, setToRemove] = useState<Patient | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => api.patients.remove(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: qk.patients }); setToRemove(null); },
  });
  return (
    <Screen header={<TitleHeader title={t.profile.family} subtitle={t.profileSetup.familySub} fallback="/profile" />} refreshing={q.isRefetching} onRefresh={() => q.refetch()}
      footer={<Button title={t.profile.addMember} icon="plus" onPress={() => router.push('/profile/family-edit')} testID="add-member" />}>
      {q.isPending ? <SkeletonList count={2} lines={2} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> :
        !q.data?.length ? <EmptyState icon="users" title="No family members yet" /> :
          q.data.map((p) => (
            <Card key={p.id} elevated style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }} testID={`member-${p.id}`}>
              <Avatar name={p.name} size={44} tone={p.relation === 'self' ? 'blue' : 'orange'} />
              <View style={{ flex: 1 }}>
                <Txt v="body" w={800}>{p.name}</Txt>
                <Txt v="caption" c={colors.mutedSoft}>{[t.relations[p.relation], ageFromDob(p.dob) !== null ? `${ageFromDob(p.dob)} years` : null, p.gender ? t.genders[p.gender] : null].filter(Boolean).join(' · ')}{p.bloodGroup ? ` · ${p.bloodGroup}` : ''}</Txt>
              </View>
              <IconButton icon="edit" label={`${t.common.edit} ${p.name}`} variant="muted" onPress={() => router.push({ pathname: '/profile/family-edit', params: { id: p.id } })} />
              {p.relation !== 'self' ? <IconButton icon="trash" label={`${t.common.remove} ${p.name}`} variant="muted" color={colors.red} onPress={() => setToRemove(p)} testID={`remove-${p.id}`} /> : null}
            </Card>
          ))}
      <Sheet visible={!!toRemove} onClose={() => setToRemove(null)} title={toRemove ? t.profile.removeMemberQ(toRemove.name) : ''}>
        <Txt v="bodyRegular" c={colors.muted}>{t.profile.removeMemberBody}</Txt>
        {remove.isError ? <Txt v="small" c={colors.red} accessibilityRole="alert">{errorMessage(remove.error)}</Txt> : null}
        <Row gap={10}>
          <Button title={t.common.cancel} variant="muted" size="md" style={{ flex: 1 }} onPress={() => setToRemove(null)} />
          <Button title={t.common.remove} variant="danger" size="md" style={{ flex: 1 }} loading={remove.isPending} onPress={() => toRemove && remove.mutate(toRemove.id)} testID="confirm-remove" />
        </Row>
      </Sheet>
    </Screen>
  );
}
