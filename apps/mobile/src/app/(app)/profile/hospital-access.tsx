import { useState } from 'react';
import { View } from 'react-native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api';
import { useHospitalAccess } from '@/api/hooks';
import type { HospitalAccess } from '@/api/types';
import { Icon } from '@/components/Icon';
import { Screen, TitleHeader } from '@/components/Screen';
import { Sheet } from '@/components/Sheet';
import { EmptyState, ErrorState, SkeletonList, errorMessage } from '@/components/states';
import { toast } from '@/components/Toast';
import { Txt } from '@/components/Txt';
import { Button, Card, Row } from '@/components/ui';
import { fmtDateLong } from '@/lib/time';
import { colors } from '@/theme/tokens';
import { t } from '@/strings';

/** Profile → Privacy and consent → hospitals whose front desk may see and add to the family list. */
export default function HospitalAccessScreen() {
  const q = useHospitalAccess();
  const qc = useQueryClient();
  const [target, setTarget] = useState<HospitalAccess | null>(null);
  const revoke = useMutation({
    mutationFn: (g: HospitalAccess) => api.me.revokeHospitalAccess(g.id),
    onSuccess: (_r, g) => {
      qc.setQueryData(['hospitalAccess'], (old: { items: HospitalAccess[] } | undefined) => old && { ...old, items: old.items.filter((x) => x.id !== g.id) });
      qc.invalidateQueries({ queryKey: ['hospitalAccess'] });
      setTarget(null);
      toast(t.profile.revoked(g.hospital.name));
    },
  });

  return (
    <Screen header={<TitleHeader title={t.profile.hospitalAccessShort} subtitle={t.profile.privacy} fallback="/profile" />} refreshing={q.isRefetching} onRefresh={() => q.refetch()} testID="hospital-access">
      <Card tone="blue" style={{ flexDirection: 'row', gap: 12 }}>
        <Icon name="shield" color={colors.blueDeep} />
        <Txt v="small" c={colors.blueDeep} style={{ flex: 1 }}>{t.profile.hospitalAccessIntro}</Txt>
      </Card>
      {q.isPending ? <SkeletonList count={2} lines={2} avatar={false} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> :
        !q.data?.length ? <EmptyState icon="shield" title={t.profile.hospitalAccessEmpty} body={t.profile.hospitalAccessEmptySub} /> :
          q.data.map((g) => (
            <Card key={g.id} elevated style={{ gap: 10 }} testID={`access-${g.id}`}>
              <Row gap={12} align="flex-start">
                <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: colors.blueTint, alignItems: 'center', justifyContent: 'center' }}><Icon name="home" color={colors.blue} /></View>
                <View style={{ flex: 1, gap: 2 }}>
                  <Txt v="body" w={800}>{g.hospital.name}</Txt>
                  <Txt v="caption" c={colors.mutedSoft}>{[g.hospital.area, g.hospital.city].filter(Boolean).join(', ')}</Txt>
                  <Txt v="caption" w={700} c={colors.muted}>{t.profile.granted(fmtDateLong(g.grantedAt))} · {g.expiresAt ? t.profile.until(fmtDateLong(g.expiresAt)) : t.profile.noExpiry}</Txt>
                </View>
              </Row>
              <Button title={t.profile.revoke} variant="dangerSoft" size="sm" onPress={() => setTarget(g)} accessibilityLabel={`${t.profile.revoke} ${g.hospital.name}`} testID={`revoke-${g.id}`} />
            </Card>
          ))}
      <Sheet visible={!!target} onClose={() => setTarget(null)} title={target ? t.profile.revokeQ(target.hospital.name) : ''} testID="revoke-sheet">
        <Txt v="bodyRegular" c={colors.muted}>{t.profile.revokeBody}</Txt>
        {revoke.isError ? <Txt v="small" c={colors.red} accessibilityRole="alert">{errorMessage(revoke.error)}</Txt> : null}
        <Row gap={10}>
          <Button title={t.common.cancel} variant="muted" size="md" style={{ flex: 1 }} onPress={() => setTarget(null)} />
          <Button title={t.profile.revoke} variant="danger" size="md" style={{ flex: 1 }} loading={revoke.isPending} onPress={() => target && revoke.mutate(target)} testID="confirm-revoke" />
        </Row>
      </Sheet>
    </Screen>
  );
}
