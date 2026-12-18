import { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api';
import { qk, useAddresses } from '@/api/hooks';
import type { Address } from '@/api/types';
import { Icon } from '@/components/Icon';
import { Screen, TitleHeader } from '@/components/Screen';
import { Sheet } from '@/components/Sheet';
import { EmptyState, ErrorState, SkeletonList, errorMessage } from '@/components/states';
import { Txt } from '@/components/Txt';
import { Button, Card, IconButton, Row } from '@/components/ui';
import { colors } from '@/theme/tokens';
import { t } from '@/strings';

export default function Addresses() {
  const q = useAddresses();
  const qc = useQueryClient();
  const [toRemove, setToRemove] = useState<Address | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => api.addresses.remove(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: qk.addresses }); setToRemove(null); },
  });
  return (
    <Screen header={<TitleHeader title={t.profile.addresses} fallback="/profile" />} refreshing={q.isRefetching} onRefresh={() => q.refetch()}
      footer={<Button title={t.profile.addAddress} icon="plus" onPress={() => router.push('/profile/address-edit')} testID="add-address" />}>
      {q.isPending ? <SkeletonList count={2} lines={2} avatar={false} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> :
        !q.data?.length ? <EmptyState icon="pin" title="No saved addresses" body="Add one for home sample collection." /> :
          q.data.map((a) => (
            <Card key={a.id} elevated style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }} testID={`address-${a.id}`}>
              <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: colors.greenTint, alignItems: 'center', justifyContent: 'center' }}><Icon name="pin" color={colors.greenIcon} /></View>
              <View style={{ flex: 1 }}>
                <Txt v="body" w={800}>{a.label}</Txt>
                <Txt v="caption" c={colors.mutedSoft}>{[a.line1, a.line2, a.area, a.city, a.pincode].filter(Boolean).join(', ')}</Txt>
              </View>
              <IconButton icon="edit" label={`${t.common.edit} ${a.label}`} variant="muted" onPress={() => router.push({ pathname: '/profile/address-edit', params: { id: a.id } })} />
              <IconButton icon="trash" label={`${t.common.remove} ${a.label}`} variant="muted" color={colors.red} onPress={() => setToRemove(a)} />
            </Card>
          ))}
      <Sheet visible={!!toRemove} onClose={() => setToRemove(null)} title={t.profile.removeAddressQ}>
        {remove.isError ? <Txt v="small" c={colors.red} accessibilityRole="alert">{errorMessage(remove.error)}</Txt> : null}
        <Row gap={10}>
          <Button title={t.common.cancel} variant="muted" size="md" style={{ flex: 1 }} onPress={() => setToRemove(null)} />
          <Button title={t.common.remove} variant="danger" size="md" style={{ flex: 1 }} loading={remove.isPending} onPress={() => toRemove && remove.mutate(toRemove.id)} />
        </Row>
      </Sheet>
    </Screen>
  );
}
