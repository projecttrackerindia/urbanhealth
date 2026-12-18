import { View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Ellipse, Path } from 'react-native-svg';
import { useBooking } from '@/api/hooks';
import { Gradient } from '@/components/Gradient';
import { Icon } from '@/components/Icon';
import { Screen } from '@/components/Screen';
import { ErrorState, SkeletonList } from '@/components/states';
import { Txt } from '@/components/Txt';
import { Badge, Button, Card, Divider, KV, Row } from '@/components/ui';
import { modeLabel } from '@/lib/bookingFlow';
import { openCalendar } from '@/lib/links';
import { fmtDay, fmtTime } from '@/lib/time';
import { useDraft } from '@/state/draft';
import { colors, radius } from '@/theme/tokens';
import { t } from '@/strings';

export default function Confirmed() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useBooking(id);
  const b = q.data;
  const insets = useSafeAreaInsets();
  const clearDraft = useDraft((s) => s.clear);
  const done = (to: string) => { clearDraft(); if (router.canDismiss()) router.dismissAll(); router.replace(to as never); };

  const header = (
    <View style={{ borderBottomLeftRadius: radius.header, borderBottomRightRadius: radius.header, overflow: 'hidden' }}>
      <Gradient name="greenHeader" angle="down" style={{ paddingTop: insets.top + 20, paddingBottom: 22, alignItems: 'center', gap: 8 }}>
        <Svg width={150} height={150} viewBox="0 0 150 150" accessibilityElementsHidden>
          <Circle cx={75} cy={72} r={72} fill="#FFFFFF" fillOpacity={0.12} />
          <Circle cx={75} cy={72} r={58} fill="none" stroke="#FFFFFF" strokeOpacity={0.25} strokeDasharray="2 7" />
          <Ellipse cx={75} cy={130} rx={38} ry={6} fill="#02331A" fillOpacity={0.4} />
          <Circle cx={75} cy={76} r={42} fill="#054A26" fillOpacity={0.35} />
          <Circle cx={75} cy={72} r={42} fill="#F2FBF6" />
          <Circle cx={75} cy={72} r={32} fill={colors.green} />
          <Path d="M60 72l10 10 20-22" fill="none" stroke="#FFFFFF" strokeWidth={7} strokeLinecap="round" strokeLinejoin="round" />
          <Circle cx={66} cy={54} r={6} fill="#FFFFFF" fillOpacity={0.35} />
        </Svg>
        <Txt v="h2" size={28} c="#FFFFFF" accessibilityRole="header" accessibilityLiveRegion="polite">{t.confirmed.title}</Txt>
        {b ? <Badge label={t.confirmed.id(`UH-${b.code}`)} tone="glass" style={{ alignSelf: 'center' }} /> : null}
      </Gradient>
    </View>
  );

  return (
    <Screen header={header} statusBar="light" testID="confirmed"
      footer={<View style={{ gap: 8 }}>
        <Button title={t.confirmed.view} onPress={() => { clearDraft(); if (router.canDismiss()) router.dismissAll(); router.push(`/booking/${id}`); }} testID="view-booking" />
        <Button title={t.confirmed.home} variant="ghost" size="sm" onPress={() => done('/')} />
      </View>}>
      {q.isPending ? <SkeletonList count={2} avatar={false} /> : q.isError || !b ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : (
        <>
          <Card elevated style={{ gap: 10 }}>
            <Row justify="space-between" align="flex-start" gap={10}>
              <View style={{ flex: 1 }}>
                <Txt v="cardTitle">{b.title}</Txt>
                <Txt v="caption" c={colors.mutedSoft}>{b.subtitle}</Txt>
              </View>
              <Badge label={b.totalPaise === 0 ? t.confirmed.free : b.payMode === 'at_clinic' ? t.confirmed.payAtClinic : t.confirmed.paid} tone={b.payMode === 'at_clinic' ? 'orange' : 'green'} />
            </Row>
            <Divider />
            <KV k={t.confirmed.when} v={`${fmtDay(b.startsAt)} · ${fmtTime(b.startsAt)}`} />
            <KV k={t.confirmed.where} v={`${modeLabel(b)}${b.mode === 'video' ? '' : ` · ${b.address?.area ?? b.hospital.area}`}`} />
            <KV k={t.detail.patient} v={b.patient.name} />
            <Button title={t.confirmed.addCalendar} variant="muted" size="sm" icon="calendar"
              onPress={() => openCalendar(`${b.title} (${b.code})`, b.startsAt, b.endsAt, `Urban Health booking ${b.code}`, b.mode === 'video' ? 'Video call in the Urban Health app' : `${b.hospital.name}, ${b.branch?.line1 ?? ''}`)} />
          </Card>
          <Card tone="green" style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
            <View style={{ width: 36, height: 36, borderRadius: 12, backgroundColor: colors.green, alignItems: 'center', justifyContent: 'center' }}><Icon name="whatsapp" color="#FFFFFF" size={18} strokeWidth={2} /></View>
            <Txt v="small" w={700} c={colors.greenInkDeep} style={{ flex: 1 }}>{t.confirmed.whatsapp}</Txt>
          </Card>
          {b.mode !== 'video' ? (
            <Card style={{ gap: 6 }}>
              <Txt v="overline" c={colors.mutedSoft} style={{ letterSpacing: 1.2 }}>{t.confirmed.bring.toUpperCase()}</Txt>
              <Txt v="bodyRegular" w={700}>{t.confirmed.bringId}</Txt>
              <Txt v="bodyRegular" w={700}>{t.confirmed.bringReports}</Txt>
              {b.fastingHours ? <Txt v="bodyRegular" w={700} c={colors.orangeIcon}>{t.confirmed.bringFasting(b.fastingHours)}</Txt> : null}
            </Card>
          ) : null}
        </>
      )}
    </Screen>
  );
}
