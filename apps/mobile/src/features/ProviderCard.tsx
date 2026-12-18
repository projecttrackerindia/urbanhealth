import { View } from 'react-native';
import { router } from 'expo-router';
import type { ProviderSummary } from '@/api/types';
import { Txt } from '@/components/Txt';
import { Avatar, Badge, Button, Card, Row } from '@/components/ui';
import { rupees } from '@/lib/format';
import { fmtTime, relativeDayLabel } from '@/lib/time';
import { colors, radius } from '@/theme/tokens';
import { t } from '@/strings';

export function nextSlotLabel(p: ProviderSummary) {
  if (!p.nextSlot) return null;
  const rel = relativeDayLabel(p.nextSlot.startsAt);
  return rel === 'Today' ? fmtTime(p.nextSlot.startsAt) : `${rel} ${fmtTime(p.nextSlot.startsAt)}`;
}
export function modesLabel(p: ProviderSummary) {
  return p.clinicFeePaise !== null && p.videoFeePaise !== null ? t.search.clinicVideo : p.videoFeePaise !== null ? t.search.videoOnly : t.search.clinicOnly;
}
export const minFee = (p: ProviderSummary) => Math.min(p.clinicFeePaise ?? Infinity, p.videoFeePaise ?? Infinity);

export function ProviderCard({ p }: { p: ProviderSummary }) {
  const next = nextSlotLabel(p);
  const open = () => router.push(`/provider/${p.id}`);
  const fee = minFee(p);
  return (
    <Card elevated style={{ gap: 12 }} testID={`provider-${p.id}`}>
      <Row gap={12} align="flex-start">
        <Avatar name={p.name} size={64} tone="photo" />
        <View style={{ flex: 1, gap: 2 }}>
          <Txt v="cardTitle">{p.name}</Txt>
          <Txt v="caption" c={colors.muted}>{p.qualification} · {t.search.years(p.experienceYears)}</Txt>
          <Txt v="caption" c={colors.muted}>{p.hospital.name}{p.hospital.distanceKm ? ` · ${t.search.km(p.hospital.distanceKm)}` : ''}</Txt>
          <Txt v="caption" c={colors.muted}>{p.languages.join(', ')}</Txt>
        </View>
      </Row>
      <Row gap={8}>
        {next ? <Badge label={t.search.next(next)} tone={relativeDayLabel(p.nextSlot!.startsAt) === 'Today' ? 'green' : 'orange'} /> : null}
        <Badge label={modesLabel(p)} tone="muted" />
        <Txt v="body" w={800} style={{ marginLeft: 'auto' }}>{Number.isFinite(fee) ? rupees(fee) : ''}</Txt>
      </Row>
      <Button title={t.search.book} size="sm" onPress={open} accessibilityLabel={`${t.search.book} ${p.name}`} style={{ height: 46, borderRadius: radius.lg }} />
    </Card>
  );
}
