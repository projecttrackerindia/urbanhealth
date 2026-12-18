import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { STATUS_LABEL } from '@uh/shared';
import { useBookings } from '@/api/hooks';
import type { BookingSummary } from '@/api/types';
import { TileIcon } from '@/components/Icon';
import { GradientHeader, Screen } from '@/components/Screen';
import { EmptyState, ErrorState, SkeletonList } from '@/components/states';
import { Txt } from '@/components/Txt';
import { Avatar, Badge, Button, Card, Overline, Row, Segmented } from '@/components/ui';
import { isCancelledLike, modeLabel, statusTone } from '@/lib/bookingFlow';
import { fmtShort, fmtTime, minutesUntil, relativeDayLabel } from '@/lib/time';
import { colors } from '@/theme/tokens';
import { t } from '@/strings';

type Tab = 'upcoming' | 'past' | 'cancelled';

export default function Bookings() {
  const [tab, setTab] = useState<Tab>('upcoming');
  const upcoming = useBookings('upcoming');
  const past = useBookings('past');
  const q = tab === 'upcoming' ? upcoming : past;
  const all = (q.data?.pages ?? []).flatMap((p) => p.items);
  const items = tab === 'upcoming' ? all : all.filter((b) => (tab === 'cancelled' ? isCancelledLike(b.status) : !isCancelledLike(b.status)));

  const header = (
    <GradientHeader style={{ gap: 14 }}>
      <Txt v="h2" c="#FFFFFF" accessibilityRole="header">{t.bookings.title}</Txt>
      <Segmented tone="onDark" value={tab} onChange={setTab} testIDPrefix="bookings-tab"
        options={[{ value: 'upcoming', label: t.bookings.upcoming }, { value: 'past', label: t.bookings.past }, { value: 'cancelled', label: t.bookings.cancelled }]} />
    </GradientHeader>
  );

  return (
    <Screen header={header} tabBarSpace refreshing={q.isRefetching} onRefresh={() => { upcoming.refetch(); past.refetch(); }} testID="bookings">
      {q.isPending ? <SkeletonList count={3} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> :
        items.length === 0 ? (
          <EmptyState icon="calendar" title={tab === 'upcoming' ? t.bookings.emptyUpcoming : t.bookings.emptyPast} body={tab === 'upcoming' ? t.bookings.emptyUpcomingSub : undefined}
            action={tab === 'upcoming' ? t.bookings.bookNow : undefined} onAction={() => router.push({ pathname: '/search', params: { type: 'doctor' } })} />
        ) : (
          <>
            {tab === 'past' ? <Overline>{t.bookings.recent}</Overline> : null}
            {items.map((b) => (tab === 'upcoming' ? <UpcomingItem key={b.id} b={b} /> : <PastItem key={b.id} b={b} />))}
            {q.hasNextPage ? <Button title={t.common.loadMore} variant="white" size="sm" loading={q.isFetchingNextPage} onPress={() => q.fetchNextPage()} /> : null}
          </>
        )}
    </Screen>
  );
}

const tagTone = (b: BookingSummary) => (b.type === 'lab' ? 'green' : b.type === 'diet' ? 'orange' : 'blue') as 'green' | 'orange' | 'blue';

function UpcomingItem({ b }: { b: BookingSummary }) {
  const when = `${relativeDayLabel(b.startsAt)} · ${fmtTime(b.startsAt)}`;
  const roomOpen = b.mode === 'video' && minutesUntil(b.startsAt) <= 10 && ['confirmed', 'waiting_room', 'in_call'].includes(b.status);
  const showStatus = b.status !== 'confirmed';
  const action = roomOpen ? <Button title={t.bookings.waitingRoom} variant="muted" size="sm" onPress={() => router.push(`/booking/${b.id}/video`)} testID={`waiting-${b.id}`} />
    : b.type === 'lab' && b.mode === 'home' && ['collector_assigned', 'collector_on_way', 'collector_arrived'].includes(b.status) ? <Button title={t.bookings.track} variant="muted" size="sm" onPress={() => router.push(`/booking/${b.id}`)} /> : null;
  // The card is a container; the open-booking area and the action button are siblings (no button inside a button).
  return (
    <Card elevated style={{ paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 10 }} testID={`booking-${b.id}`}>
      <Pressable onPress={() => router.push(`/booking/${b.id}`)} accessibilityRole="button" accessibilityLabel={`${b.title}, ${when}, ${modeLabel(b)}, ${STATUS_LABEL[b.status]}`}
        style={({ pressed }) => [{ flex: 1, gap: 10 }, pressed && { opacity: 0.85 }]} testID={`open-${b.id}`}>
        <Row justify="space-between">
          <Badge label={when} tone={tagTone(b)} upper />
          {!action ? <Txt v="caption" w={700} c={colors.mutedSoft}>{modeLabel(b)}</Txt> : null}
        </Row>
        <Row gap={12}>
          {b.type === 'lab' ? <TileIcon kind="lab" size={44} /> : <Avatar name={b.title} size={44} tone="photo" />}
          <View style={{ flex: 1 }}>
            <Txt v="cardTitle" numberOfLines={1}>{b.title}</Txt>
            {b.type === 'lab' && b.fastingHours ? <Txt v="caption" c={colors.orangeIcon}>{t.home.fastHint(b.fastingHours)}</Txt>
              : <Txt v="caption" c={colors.mutedSoft} numberOfLines={1}>{b.subtitle}</Txt>}
            {b.patient.relation !== 'self' ? <Txt v="caption" c={colors.mutedSoft}>For {b.patient.name}</Txt> : null}
          </View>
        </Row>
        {showStatus ? <Badge label={STATUS_LABEL[b.status]} tone={statusTone(b.status)} /> : null}
      </Pressable>
      {action ? <View style={{ alignSelf: 'stretch', justifyContent: 'space-between', alignItems: 'flex-end', gap: 8 }}>
        <Txt v="caption" w={700} c={colors.mutedSoft}>{modeLabel(b)}</Txt>
        {action}
        <View />
      </View> : null}
    </Card>
  );
}

function PastItem({ b }: { b: BookingSummary }) {
  return (
    <Card style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, borderRadius: 20 }} testID={`booking-${b.id}`}>
      <Pressable onPress={() => router.push(`/booking/${b.id}`)} accessibilityRole="button" accessibilityLabel={`${b.title}, ${fmtShort(b.startsAt)}, ${STATUS_LABEL[b.status]}`}
        style={({ pressed }) => [{ flex: 1, minHeight: 44, justifyContent: 'center' }, pressed && { opacity: 0.85 }]}>
        <Txt v="body" w={800} numberOfLines={1}>{b.title}</Txt>
        <Txt v="caption" c={isCancelledLike(b.status) ? colors.red : colors.mutedSoft} numberOfLines={1}>{fmtShort(b.startsAt)} · {b.status === 'completed' ? (b.type === 'diet' ? 'Call done' : 'Consult done') : STATUS_LABEL[b.status]}{b.patient.relation !== 'self' ? ` · ${b.patient.name}` : ''}</Txt>
      </Pressable>
      {b.prescriptionId ? <Button title={t.bookings.viewRx} variant="tint" size="sm" onPress={() => router.push(`/prescription/${b.prescriptionId}`)} testID={`rx-${b.id}`} />
        : b.dietPlanId ? <Button title={t.bookings.viewDiet} variant="tint" size="sm" onPress={() => router.push('/diet')} testID={`diet-${b.id}`} />
        : b.hasReport ? <Button title={t.bookings.viewReport} variant="tint" size="sm" onPress={() => router.push('/reports')} testID={`report-${b.id}`} /> : null}
    </Card>
  );
}
