import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useMutation } from '@tanstack/react-query';
import QRCode from 'react-native-qrcode-svg';
import Svg, { Circle, Path } from 'react-native-svg';
import { STATUS_LABEL, nextStatuses, rupees } from '@uh/shared';
import { api } from '@/api';
import { useBooking, useInvalidateBookings } from '@/api/hooks';
import type { Booking } from '@/api/types';
import { Icon } from '@/components/Icon';
import { BackButton, GradientHeader, Screen } from '@/components/Screen';
import { Sheet } from '@/components/Sheet';
import { ErrorState, SkeletonList, errorMessage } from '@/components/states';
import { Timeline } from '@/components/Timeline';
import { Txt } from '@/components/Txt';
import { Badge, Button, Card, Divider, IconButton, KV, Row } from '@/components/ui';
import { buildTimeline, isTerminal, modeLabel, statusTone } from '@/lib/bookingFlow';
import { callPhone, openMaps } from '@/lib/links';
import { fmtDay, fmtTime, minutesUntil } from '@/lib/time';
import { colors, radius } from '@/theme/tokens';
import { t } from '@/strings';

export default function BookingDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useBooking(id);
  const b = q.data;
  if (q.isPending) return <Screen header={<GradientHeader><BackButton fallback="/bookings" /></GradientHeader>}><SkeletonList count={3} /></Screen>;
  if (q.isError || !b) return <Screen header={<GradientHeader><BackButton fallback="/bookings" /></GradientHeader>}><ErrorState error={q.error} onRetry={() => q.refetch()} /></Screen>;
  return b.type === 'lab' ? <LabTracking b={b} refetch={() => q.refetch()} refreshing={q.isRefetching} /> : <DoctorDetail b={b} refetch={() => q.refetch()} refreshing={q.isRefetching} />;
}

function useActions(b: Booking) {
  const next = nextStatuses(b.type, b.mode, b.status, 'customer');
  return { canCancel: next.includes('cancelled_by_patient'), canReschedule: next.includes('rescheduled') };
}

function SharedCards({ b }: { b: Booking }) {
  return (
    <>
      {b.rescheduledToId ? <Card tone="blue" onPress={() => router.replace(`/booking/${b.rescheduledToId}`)} accessibilityLabel={t.detail.rescheduledTo}><Row justify="space-between"><Txt v="bodyRegular" w={800} c={colors.blueDeep} style={{ flex: 1 }}>{t.detail.rescheduledTo}</Txt><Icon name="chevron" color={colors.blueDeep} /></Row></Card> : null}
      {b.cancelReason || b.cancelledBy ? (
        <Card tone="muted" style={{ gap: 2 }}>
          <Txt v="bodyRegular" w={800} c={colors.red}>{t.detail.cancelledBy(b.cancelledBy === 'patient' ? 'you' : b.cancelledBy ?? 'clinic')}</Txt>
          {b.cancelReason ? <Txt v="caption" c={colors.mutedSoft}>{b.cancelReason}</Txt> : null}
        </Card>
      ) : null}
      {b.refund ? (
        <Card tone="green" style={{ gap: 2 }} testID="refund-card">
          <Txt v="bodyRegular" w={800} c={colors.greenInkDeep}>{t.detail.refund(rupees(b.refund.amountPaise), b.refund.status === 'processed' ? 'Sent' : b.refund.status === 'pending' ? 'Processing' : 'Failed')}</Txt>
          <Txt v="caption" c={colors.greenInk}>{b.refund.utr ? `UTR ${b.refund.utr}` : t.cancel.refundTo}</Txt>
        </Card>
      ) : null}
      <Card style={{ gap: 8 }}>
        <KV k={t.detail.patient} v={b.patient.name} />
        <KV k={t.detail.payment} v={b.totalPaise === 0 ? t.confirmed.free : `${rupees(b.totalPaise)} · ${b.payMode === 'at_clinic' ? t.detail.payAtClinic : b.status === 'pending_payment' ? STATUS_LABEL.pending_payment : t.detail.paidOnline}`} />
        {b.rescheduledFromId ? <Txt v="caption" c={colors.mutedSoft}>{t.detail.rescheduledFrom('earlier booking')}</Txt> : null}
      </Card>
    </>
  );
}

function ReviewSheet({ b, onClose }: { b: Booking; onClose: () => void }) {
  const [rating, setRating] = useState<1 | 2 | 3 | 4 | 5>(5);
  const invalidate = useInvalidateBookings();
  const m = useMutation({ mutationFn: () => api.bookings.review(b.id, { rating }), onSuccess: () => { invalidate(b.id); onClose(); } });
  return (
    <Sheet visible onClose={onClose} title={t.detail.rate}>
      <Row gap={10} justify="center">
        {([1, 2, 3, 4, 5] as const).map((n) => (
          <Pressable key={n} onPress={() => setRating(n)} accessibilityRole="radio" accessibilityState={{ checked: rating === n }} accessibilityLabel={`${n} stars`} style={{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="star" size={34} color={n <= rating ? colors.orange : colors.borderStrong} />
          </Pressable>
        ))}
      </Row>
      {m.isError ? <Txt v="small" c={colors.red}>{errorMessage(m.error)}</Txt> : null}
      <Button title={t.common.done} onPress={() => m.mutate()} loading={m.isPending} />
    </Sheet>
  );
}

function DoctorDetail({ b, refetch, refreshing }: { b: Booking; refetch: () => void; refreshing: boolean }) {
  const { canCancel, canReschedule } = useActions(b);
  const [rate, setRate] = useState(false);
  const mins = minutesUntil(b.startsAt);
  const videoLive = b.mode === 'video' && ['confirmed', 'waiting_room', 'in_call'].includes(b.status);
  const roomOpen = videoLive && mins <= 10;
  const showQr = b.mode === 'clinic' && ['confirmed', 'checked_in'].includes(b.status);
  const steps = buildTimeline(b, { confirmed: 'Confirmed by hospital', checked_in: b.status === 'confirmed' ? 'Check in at the desk' : STATUS_LABEL.checked_in, completed: 'Done' });

  const header = (
    <GradientHeader style={{ gap: 12 }}>
      <Row justify="space-between">
        <BackButton fallback="/bookings" label="Back to bookings" />
        <Txt v="caption" w={700} c="#FFFFFF">UH-{b.code}</Txt>
      </Row>
      <Row justify="space-between" gap={12}>
        <View style={{ flex: 1 }}>
          <Txt v="h3" c="#FFFFFF" accessibilityRole="header">{b.title}</Txt>
          <Txt v="small" c={colors.onDarkSoft}>{fmtDay(b.startsAt)} · {fmtTime(b.startsAt)} · {modeLabel(b)}</Txt>
          <Badge label={STATUS_LABEL[b.status]} tone="glass" style={{ marginTop: 8 }} />
        </View>
        {showQr ? (
          <View style={{ padding: 8, borderRadius: radius.lg, backgroundColor: '#FFFFFF' }} accessible accessibilityRole="image" accessibilityLabel={`Check-in QR code for ${b.code}`}>
            <QRCode value={`UH:${b.code}`} size={72} color={colors.navy} />
          </View>
        ) : null}
      </Row>
      {showQr ? <Txt v="caption" c={colors.onDarkSoft}>{t.detail.checkInCode}{b.tokenNo ? ` · ${t.detail.token(b.tokenNo)}` : ''}</Txt> : null}
    </GradientHeader>
  );

  return (
    <Screen header={header} refreshing={refreshing} onRefresh={refetch} testID="booking-detail"
      footer={<Button title={t.detail.support} size="md" onPress={() => router.push({ pathname: '/support', params: { bookingId: b.id } })} />}>
      <Card elevated testID="timeline-card"><Timeline steps={steps} testID="timeline" /></Card>

      {b.mode === 'clinic' && ['confirmed', 'checked_in'].includes(b.status) ? (
        <Card tone="orange" style={{ gap: 2 }}>
          <Txt v="bodyRegular" w={800} c={colors.orangeInkDeep}>{b.queuePosition ? t.detail.queuePos(b.queuePosition) : t.detail.queueTitle}</Txt>
          <Txt v="caption" c={colors.orangeInkSoft}>{b.queuePosition ? t.detail.token(b.tokenNo ?? 0) : t.detail.queueSub}</Txt>
        </Card>
      ) : null}

      {videoLive ? (
        roomOpen ? <Button title={t.detail.joinWaiting} variant="green" size="md" icon="video" onPress={() => router.push(`/booking/${b.id}/video`)} testID="join-waiting" />
          : <Card tone="blue"><Txt v="bodyRegular" w={800} c={colors.blueDeep}>{t.detail.opensAt(`${fmtDay(new Date(new Date(b.startsAt).getTime() - 600_000))}, ${fmtTime(new Date(new Date(b.startsAt).getTime() - 600_000))}`)}</Txt></Card>
      ) : null}

      {b.mode === 'clinic' && b.branch ? (
        <Card style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Txt v="bodyRegular" w={800}>{b.hospital.name}</Txt>
            <Txt v="caption" c={colors.mutedSoft}>{b.branch.line1}, {b.branch.area}</Txt>
          </View>
          <Button title={t.detail.directions} variant="muted" size="sm" onPress={() => openMaps(b.branch!.lat, b.branch!.lng, b.hospital.name)} />
        </Card>
      ) : null}

      {canCancel || canReschedule ? (
        <Row gap={10}>
          {canReschedule ? <Button title={t.detail.reschedule} variant="white" size="md" style={{ flex: 1 }} onPress={() => router.push({ pathname: '/booking/[id]/cancel', params: { id: b.id, tab: 'reschedule' } })} testID="reschedule" /> : null}
          {canCancel ? <Button title={t.detail.cancel} variant="dangerSoft" size="md" style={{ flex: 1 }} onPress={() => router.push({ pathname: '/booking/[id]/cancel', params: { id: b.id, tab: 'cancel' } })} testID="cancel" /> : null}
        </Row>
      ) : null}

      {b.status === 'completed' ? (
        <Row gap={10}>
          {b.prescriptionId ? <Button title={t.detail.viewRx} variant="tint" size="md" style={{ flex: 1 }} onPress={() => router.push(`/prescription/${b.prescriptionId}`)} testID="view-rx" /> : null}
          {b.provider ? <Button title={t.detail.bookAgain} variant="white" size="md" style={{ flex: 1 }} onPress={() => router.push({ pathname: '/provider/[id]', params: { id: b.provider!.id, patientId: b.patient.id } })} /> : null}
        </Row>
      ) : null}
      {b.status === 'completed' ? (b.reviewed ? <Txt v="small" c={colors.greenInk} align="center">{t.detail.rated}</Txt> : <Button title={t.detail.rate} variant="muted" size="sm" icon="star" onPress={() => setRate(true)} />) : null}

      <SharedCards b={b} />
      {rate ? <ReviewSheet b={b} onClose={() => setRate(false)} /> : null}
    </Screen>
  );
}

function LabTracking({ b, refetch, refreshing }: { b: Booking; refetch: () => void; refreshing: boolean }) {
  const { canCancel, canReschedule } = useActions(b);
  const home = b.mode === 'home';
  const onWay = b.status === 'collector_on_way';
  const arrived = b.status === 'collector_arrived';
  const fasting = b.fastingHours ?? 0;
  const slot = `${fmtTime(b.startsAt).replace(':00', '')} to ${fmtTime(b.endsAt).replace(':00', '')}`;
  const steps = buildTimeline(b, {
    ...t.track.steps,
    sample_collected: ['collector_assigned', 'collector_on_way', 'collector_arrived'].includes(b.status) ? `${t.track.steps.sample_collected} · tubes barcoded` : t.track.steps.sample_collected,
    report_ready: isTerminal(b.status) ? t.track.steps.report_ready : `${t.track.steps.report_ready} · ${t.track.reportEta}`,
  });

  const header = (
    <GradientHeader gradient="greenHeader" style={{ gap: 14 }}>
      <Row justify="space-between">
        <BackButton fallback="/bookings" label="Back to bookings" />
        <View style={{ alignItems: 'center', flex: 1 }}>
          <Txt v="cardTitle" c="#FFFFFF">{home ? t.track.title : t.lab.lab}</Txt>
          <Txt v="caption" c="#FFFFFF" numberOfLines={1}>{b.title} · Booking #{b.code}</Txt>
        </View>
        <View style={{ width: 44 }} />
      </Row>
      {home && (onWay || arrived) ? (
        <View style={{ height: 150, borderRadius: radius.xxl, overflow: 'hidden', backgroundColor: '#E8EDF6' }}>
          <Svg width="100%" height={150} viewBox="0 0 358 150" accessibilityRole="image" accessibilityLabel={t.track.mapLabel}>
            <Path d="M0 40h358M0 118h358M60 0v150M200 0v150M300 0v150" stroke="#FFFFFF" strokeWidth={14} />
            <Path d="M214 60h110v50H214z" fill="#D3ECDD" />
            <Path d="M80 112l114 6 2-74 104-6" stroke={colors.greenIcon} strokeOpacity={0.18} strokeWidth={12} strokeLinecap="round" strokeLinejoin="round" fill="none" />
            <Path d="M80 112l114 6 1-42" stroke={colors.greenIcon} strokeWidth={5} strokeLinecap="round" strokeLinejoin="round" fill="none" />
            {arrived ? <Path d="M195 76l1-32 104-6" stroke={colors.greenIcon} strokeWidth={5} strokeLinecap="round" strokeLinejoin="round" fill="none" />
              : <Path d="M195 76l1-32 104-6" stroke={colors.greenIcon} strokeWidth={4} strokeLinecap="round" strokeDasharray="1 9" fill="none" />}
            <Circle cx={arrived ? 300 : 195} cy={arrived ? 38 : 76} r={18} fill="#19B45F" fillOpacity={0.2} />
            <Circle cx={arrived ? 300 : 195} cy={arrived ? 38 : 76} r={9} fill={colors.greenIcon} stroke="#FFFFFF" strokeWidth={3} />
            {!arrived ? <Circle cx={300} cy={38} r={11} fill={colors.orange} stroke="#FFFFFF" strokeWidth={3} /> : null}
          </Svg>
          <View style={{ position: 'absolute', right: 12, bottom: 12, paddingVertical: 4, paddingHorizontal: 10, borderRadius: 9, backgroundColor: colors.navy }}>
            <Txt v="overline" c="#FFFFFF" style={{ letterSpacing: 0.6 }}>HOME</Txt>
          </View>
        </View>
      ) : null}
      <Row justify="space-between" align="flex-end">
        <View>
          {home && arrived ? (<>
            <Txt v="caption" w={700} c="#FFFFFF" style={{ letterSpacing: 1.2 }}>{t.track.atDoor}</Txt>
            <Txt v="h2" c="#FFFFFF" accessibilityLiveRegion="polite" testID="arrived">{t.track.arrived}</Txt>
          </>) : home && onWay && b.collector?.etaMin ? (<>
            <Txt v="caption" w={700} c="#FFFFFF" style={{ letterSpacing: 1.2 }}>{t.track.arriving.toUpperCase()}</Txt>
            <Txt v="hero" size={34} c="#FFFFFF" accessibilityLiveRegion="polite" testID="eta">{t.track.mins(b.collector.etaMin)}</Txt>
          </>) : (<>
            <Txt v="caption" w={700} c="#FFFFFF" style={{ letterSpacing: 1.2 }}>{fmtDay(b.startsAt).toUpperCase()}</Txt>
            <Txt v="h2" c="#FFFFFF" accessibilityLiveRegion="polite">{STATUS_LABEL[b.status]}</Txt>
          </>)}
        </View>
        <Badge label={t.track.slot(slot)} tone="glass" />
      </Row>
    </GradientHeader>
  );

  return (
    <Screen header={header} refreshing={refreshing} onRefresh={refetch} testID="lab-tracking"
      footer={<Row gap={10}>
        {canReschedule ? <Button title={t.detail.reschedule} variant="white" size="md" style={{ flex: 1 }} onPress={() => router.push({ pathname: '/booking/[id]/cancel', params: { id: b.id, tab: 'reschedule' } })} testID="reschedule" /> : null}
        <Button title={t.track.help} size="md" style={{ flex: 1 }} onPress={() => router.push({ pathname: '/support', params: { bookingId: b.id } })} />
      </Row>}>
      {b.collector && home && !isTerminal(b.status) && b.status !== 'processing' && b.status !== 'sample_collected' ? (
        <Card elevated style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ width: 46, height: 46, borderRadius: 23, backgroundColor: colors.greenTint, alignItems: 'center', justifyContent: 'center' }}><Icon name="user" color={colors.green} /></View>
          <View style={{ flex: 1 }}>
            <Txt v="body" w={800}>{b.collector.name ?? 'Your sample collector'}</Txt>
            <Row gap={6}><Icon name="shield" size={14} color={colors.greenInk} /><Txt v="caption" w={700} c={colors.greenInk}>{t.track.verified} · {b.hospital.name}</Txt></Row>
          </View>
          {b.collector.phone ? <IconButton icon="phone" label={t.track.call} variant="green" onPress={() => callPhone(b.collector!.phone!)} /> : null}
        </Card>
      ) : null}
      {fasting > 0 && !['sample_collected', 'processing', 'report_ready'].includes(b.status) && !isTerminal(b.status) ? (
        <View style={{ borderRadius: radius.xl, overflow: 'hidden' }}>
          <View style={{ padding: 14, flexDirection: 'row', gap: 12, alignItems: 'center', backgroundColor: colors.orangeTintSoft }}>
            <Icon name="clock" color={colors.orangeInkSoft} size={22} />
            <View style={{ flex: 1 }}>
              <Txt v="bodyRegular" w={800} c={colors.orangeInkDeep}>{t.track.fastTitle}</Txt>
              <Txt v="caption" c={colors.orangeInkSoft}>{t.track.fastSub(fasting)}</Txt>
            </View>
          </View>
        </View>
      ) : null}
      <Card elevated><Timeline steps={steps} tone="green" testID="timeline" /></Card>
      {b.status === 'report_ready' ? <Button title={t.detail.viewReport} variant="green" size="md" onPress={() => router.push('/reports')} testID="view-report" /> : null}
      {canCancel ? <Button title={t.detail.cancel} variant="dangerSoft" size="md" onPress={() => router.push({ pathname: '/booking/[id]/cancel', params: { id: b.id, tab: 'cancel' } })} testID="cancel" /> : null}
      {home && b.address ? (
        <Card style={{ gap: 2 }}>
          <Txt v="bodyRegular" w={800}>{b.address.label} · {b.address.area}</Txt>
          <Txt v="caption" c={colors.mutedSoft}>{b.address.line1}, {b.address.city} {b.address.pincode}</Txt>
        </Card>
      ) : null}
      <SharedCards b={b} />
      <Divider />
      <Row gap={6} wrap>{b.labTests.map((x) => <Badge key={x.id} label={x.name} tone={statusTone(b.status) === 'red' ? 'muted' : 'green'} />)}</Row>
    </Screen>
  );
}
