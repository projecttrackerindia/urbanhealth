import { router, useLocalSearchParams } from 'expo-router';
import { goBack } from '@/lib/links';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api';
import { qk, useAddresses } from '@/api/hooks';
import type { AddressInput } from '@/api/types';
import { Screen, TitleHeader } from '@/components/Screen';
import { SkeletonList, errorMessage } from '@/components/states';
import { Card } from '@/components/ui';
import { AddressForm } from '@/features/forms/AddressForm';
import { t } from '@/strings';

export default function AddressEdit() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const q = useAddresses();
  const qc = useQueryClient();
  const existing = id ? q.data?.find((a) => a.id === id) : undefined;
  const save = useMutation({
    mutationFn: (v: AddressInput) => (id ? api.addresses.update(id, v) : api.addresses.create(v)),
    onSuccess: () => { qc.invalidateQueries({ queryKey: qk.addresses }); goBack('/profile/addresses'); },
  });
  return (
    <Screen header={<TitleHeader title={id ? t.profile.editAddress : t.profile.addAddress} fallback="/profile/addresses" />}>
      {id && q.isPending ? <SkeletonList count={1} avatar={false} /> : (
        <Card elevated><AddressForm initial={existing} onSubmit={(v) => save.mutate(v)} submitting={save.isPending} error={save.isError ? errorMessage(save.error) : null} /></Card>
      )}
    </Screen>
  );
}
