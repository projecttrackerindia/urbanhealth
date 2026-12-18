import { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api';
import { qk, useAddresses, useConsents, useHospitalAccess, useMe, usePatients } from '@/api/hooks';
import type { Consents } from '@/api/types';
import { useAuth } from '@/auth/store';
import { GradientHeader, Screen } from '@/components/Screen';
import { Sheet } from '@/components/Sheet';
import { LoadingRegion, Skeleton } from '@/components/states';
import { Txt } from '@/components/Txt';
import { Avatar, Button, Card, ListRow, Overline, Row, Toggle } from '@/components/ui';
import { maskPhone } from '@/lib/format';
import { colors, radius } from '@/theme/tokens';
import { t } from '@/strings';

export default function Profile() {
  const cachedUser = useAuth((s) => s.user);
  const me = useMe();
  const user = me.data ?? cachedUser;
  const patients = usePatients();
  const addresses = useAddresses();
  const consents = useConsents();
  const access = useHospitalAccess();
  const qc = useQueryClient();
  const [confirmLogout, setConfirmLogout] = useState(false);

  const setConsents = useMutation({
    mutationFn: (c: Consents) => api.me.setConsents(c),
    onMutate: async (c) => { const prev = qc.getQueryData<Consents>(qk.consents); qc.setQueryData(qk.consents, c); return { prev }; },
    onError: (_e, _c, ctx) => ctx?.prev && qc.setQueryData(qk.consents, ctx.prev),
  });
  const logout = useMutation({
    mutationFn: async () => { const r = useAuth.getState().refresh; if (r) await api.auth.logout(r).catch(() => {}); },
    onSettled: () => useAuth.getState().signOut(),
  });

  const familyLabel = (patients.data ?? []).map((p) => (p.relation === 'self' ? t.common.me : t.relations[p.relation])).join(', ');
  const c = consents.data;
  const refreshAll = () => { me.refetch(); patients.refetch(); addresses.refetch(); consents.refetch(); access.refetch(); };

  const header = (
    <GradientHeader style={{ gap: 14 }}>
      <Txt v="h2" c="#FFFFFF" accessibilityRole="header">{t.profile.title}</Txt>
      <Row gap={12} style={{ padding: 14, borderRadius: radius.card, backgroundColor: 'rgba(255,255,255,0.14)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.26)' }}>
        <Avatar name={user?.name ?? '?'} size={52} tone="white" />
        <View style={{ flex: 1 }}>
          <Txt v="title" c="#FFFFFF">{user?.name ?? ''}</Txt>
          <Txt v="caption" c="#FFFFFF">{user?.phone ? `${maskPhone(user.phone)} · ${t.profile.verified}` : user?.email}</Txt>
        </View>
        <Button title={t.common.edit} variant="white" size="sm" onPress={() => router.push('/profile/edit')} accessibilityLabel={t.profile.editProfile} testID="edit-profile" />
      </Row>
    </GradientHeader>
  );

  return (
    <Screen header={header} tabBarSpace refreshing={me.isRefetching} onRefresh={refreshAll} testID="profile">
      <Card style={{ paddingVertical: 6, paddingHorizontal: 16, borderRadius: radius.card }}>
        <ListRow label={t.profile.family} value={familyLabel || '…'} icon="users" onPress={() => router.push('/profile/family')} />
        <ListRow label={t.profile.addresses} value={addresses.data ? String(addresses.data.length) : '…'} icon="pin" onPress={() => router.push('/profile/addresses')} />
        <ListRow label={t.profile.payments} value="UPI" icon="card" onPress={() => router.push('/profile/payments')} last />
      </Card>
      <Overline style={{ marginTop: 4 }}>{t.profile.privacy}</Overline>
      <Card style={{ paddingVertical: 4, paddingHorizontal: 16, borderRadius: radius.card }}>
        {c ? (<>
          <Toggle label={t.profile.shareReports} sub={t.profile.shareReportsSub} value={c.shareReports} onChange={(v) => setConsents.mutate({ ...c, shareReports: v })} testID="consent-share" />
          <View style={{ height: 1, backgroundColor: colors.divider }} />
          <Toggle label={t.profile.whatsapp} sub={t.profile.whatsappSub} value={c.whatsappUpdates} onChange={(v) => setConsents.mutate({ ...c, whatsappUpdates: v })} testID="consent-wa" />
          <View style={{ height: 1, backgroundColor: colors.divider }} />
          <ListRow label={t.profile.hospitalAccess} value={access.data ? String(access.data.length) : '…'} onPress={() => router.push('/profile/hospital-access')} last />
        </>) : <LoadingRegion style={{ paddingVertical: 12, gap: 12 }}><Skeleton h={36} /><Skeleton h={36} /></LoadingRegion>}
      </Card>
      <Card style={{ paddingVertical: 6, paddingHorizontal: 16, borderRadius: radius.card }}>
        <ListRow label={t.profile.language} value={t.profile.english} icon="globe" onPress={() => router.push('/profile/language')} />
        <ListRow label={t.profile.help} icon="help" onPress={() => router.push('/support')} />
        <ListRow label={t.profile.legal} icon="shield" onPress={() => router.push('/profile/legal')} />
        <ListRow label={t.profile.delete} icon="trash" danger onPress={() => router.push('/profile/delete')} last />
      </Card>
      <Button title={t.profile.logout} variant="white" size="md" icon="logout" onPress={() => setConfirmLogout(true)} testID="logout" />
      <Sheet visible={confirmLogout} onClose={() => setConfirmLogout(false)} title={t.profile.logoutQ}>
        <Row gap={10}>
          <Button title={t.common.cancel} variant="muted" size="md" style={{ flex: 1 }} onPress={() => setConfirmLogout(false)} />
          <Button title={t.profile.logout} variant="danger" size="md" style={{ flex: 1 }} loading={logout.isPending} onPress={() => logout.mutate()} testID="confirm-logout" />
        </Row>
      </Sheet>
    </Screen>
  );
}
