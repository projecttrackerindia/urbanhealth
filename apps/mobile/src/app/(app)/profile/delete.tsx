import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { api } from '@/api';
import { useAuth } from '@/auth/store';
import { Icon } from '@/components/Icon';
import { Screen, TitleHeader } from '@/components/Screen';
import { errorMessage } from '@/components/states';
import { Txt } from '@/components/Txt';
import { Button, Card, Field } from '@/components/ui';
import { fmtDateLong } from '@/lib/time';
import { colors } from '@/theme/tokens';
import { t } from '@/strings';

export default function DeleteAccount() {
  const [typed, setTyped] = useState('');
  const [doneBy, setDoneBy] = useState<string | null>(null);
  const del = useMutation({
    mutationFn: () => api.me.deleteAccount(),
    onSuccess: (r) => { setDoneBy(r.scheduledFor); setTimeout(() => useAuth.getState().signOut(), 2500); },
  });
  return (
    <Screen header={<TitleHeader title={t.profile.delete} fallback="/profile" />}
      footer={!doneBy ? <Button title={t.profile.deleteCta} variant="danger" disabled={typed.trim().toUpperCase() !== 'DELETE'} loading={del.isPending} onPress={() => del.mutate()} testID="confirm-delete" /> : undefined}>
      <Card tone="orange" style={{ gap: 8 }}>
        <Icon name="info" color={colors.red} size={26} />
        <Txt v="title" c={colors.red} accessibilityRole="header">{t.profile.deleteTitle}</Txt>
        <Txt v="bodyRegular" c={colors.orangeInkDeep}>{t.profile.deleteBody}</Txt>
      </Card>
      {doneBy ? (
        <Card tone="green"><Txt v="body" w={800} c={colors.greenInkDeep} accessibilityRole="alert">{t.profile.deleted(fmtDateLong(doneBy))}</Txt></Card>
      ) : (
        <Card elevated><Field label={t.profile.deleteType} value={typed} onChangeText={setTyped} autoCapitalize="characters" testID="delete-input" /></Card>
      )}
      {del.isError ? <Txt v="small" c={colors.red} accessibilityRole="alert">{errorMessage(del.error)}</Txt> : null}
    </Screen>
  );
}
