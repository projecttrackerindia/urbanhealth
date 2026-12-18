import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useMutation, useQueries } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { nextStatuses } from '@uh/shared';
import { api } from '@/api';
import { qk, useBooking, useCancelPreview, useInvalidateBookings, useLabSlots, useProviderSlots } from '@/api/hooks';
import type { Booking, Slot } from '@/api/types';
import { SlotButton } from '@/components/SlotButton';
import { ErrorState, LoadingRegion, Skeleton, errorMessage } from '@/components/states';
import { Txt } from '@/components/Txt';
import { Button, Chip, Row, Segmented } from '@/components/ui';
import { RefundPreview, refundRuleText } from '@/features/booking/RefundPreview';
import { fmtDay, fmtTime, fromIst, istParts, nextDays, weekdayShort } from '@/lib/time';
import { colors, radius, shadows } from '@/theme/tokens';
import { t } from '@/strings';

/** Reschedule-or-cancel bottom sheet (BookCancel mockup), presented as a transparent modal route. */
export default function CancelSheet() {
  const { id, tab: tabParam } = useLocalSearchParams<{ id: string; tab?: string }>();
  const q = useBooking(id);
  const insets = useSafeAreaInsets();
  const b = q.data;
  const close = () => (router.canGoBack() ? router.back() : router.replace(`/booking/${id}`));

  return (
    <View style={{ flex: 1, backgroundColor: colors.scrim, justifyContent: 'flex-end' }}>
      {/* The booking summary is for screen readers only: drawn text would collide with the booking header behind the scrim. */}
      <Pressable style={{ flex: 1 }} onPress={close} accessibilityRole="button"
        accessibilityLabel={b ? `${t.common.close}. Booking UH-${b.code}, ${b.title}, ${fmtDay(b.startsAt)} ${fmtTime(b.startsAt)}` : t.common.close} testID="sheet-scrim" />
      <View accessibilityViewIsModal style={[{ maxHeight: '86%', backgroundColor: '#FFFFFF', borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet, paddingTop: 12, paddingHorizontal: 16, paddingBottom: insets.bottom + 20 }, shadows.navy]} testID="cancel-sheet">
        <View style={{ alignSelf: 'center', width: 44, height: 5, borderRadius: 3, backgroundColor: colors.borderStrong, marginBottom: 14 }} />
        {q.isPending ? <LoadingRegion style={{ gap: 10 }}><Skeleton h={44} /><Skeleton h={80} /></LoadingRegion> : q.isError || !b ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> :
          <Body b={b} initialTab={tabParam === 'reschedule' ? 'reschedule' : 'cancel'} close={close} />}
      </View>
    </View>
  );
}

function Body({ b, initialTab, close }: { b: Booking; initialTab: 'reschedule' | 'cancel'; close: () => void }) {
  const next = nextStatuses(b.type, b.mode, b.status, 'customer');
  const canCancel = next.includes('cancelled_by_patient');
  const canReschedule = next.includes('rescheduled');
  const [tab, setTab] = useState<'reschedule' | 'cancel'>(canReschedule ? initialTab : 'cancel');
  const [reason, setReason] = useState(t.cancel.reasons[0]);
  const [now, setNow] = useState(() => new Date());
  const [picked, setPicked] = useState<Slot | null>(null);
  const invalidate = useInvalidateBookings();
  const serverPreview = useCancelPreview(b.id, tab === 'cancel' && canCancel);
  useEffect(() => { const i = setInterval(() => setNow(new Date()), 30_000); return () => clearInterval(i); }, []);

  const cancel = useMutation({
    mutationFn: () => api.bookings.cancel(b.id, { reason }),
    onSuccess: () => { invalidate(b.id); close(); },
  });
  const reschedule = useMutation({
    mutationFn: (s: Slot) => api.bookings.reschedule(b.id, { startsAt: s.startsAt }),
    onSuccess: (res) => { invalidate(b.id); router.dismiss(); router.replace(`/booking/${res.booking.id}`); },
  });

  return (
    <ScrollView contentContainerStyle={{ gap: 14 }} keyboardShouldPersistTaps="handled">
      {canReschedule && canCancel ? (
        <Segmented tone="muted" value={tab} onChange={setTab} testIDPrefix="sheet-tab"
          options={[{ value: 'reschedule', label: t.cancel.reschedule }, { value: 'cancel', label: t.cancel.cancel }]} />
      ) : null}

      {!canCancel && !canReschedule ? <Txt v="bodyRegular" c={colors.muted}>{t.cancel.cantCancel}</Txt> : null}

      {tab === 'reschedule' && canReschedule ? (
        <ReschedulePicker b={b} picked={picked} onPick={setPicked} />
      ) : null}

      {tab === 'cancel' && canCancel ? (
        <>
          {canReschedule ? (
            <View style={{ gap: 6 }}>
              <Txt v="overline" c={colors.mutedSoft} style={{ letterSpacing: 1.2 }}>{t.cancel.pickNew.toUpperCase()}</Txt>
              <QuickSlots b={b} onPick={(s) => { setPicked(s); setTab('reschedule'); }} onMore={() => setTab('reschedule')} />
            </View>
          ) : null}
          <View style={{ gap: 6 }}>
            <Txt v="overline" c={colors.mutedSoft} style={{ letterSpacing: 1.2 }}>{t.cancel.why.toUpperCase()}</Txt>
            <Row wrap gap={8}>{t.cancel.reasons.map((r) => <Chip key={r} tone="navy" label={r} selected={reason === r} onPress={() => setReason(r)} />)}</Row>
          </View>
          <RefundPreview booking={b} now={now} />
          <Txt v="caption" c={colors.muted} align="center">{refundRuleText()}</Txt>
        </>
      ) : null}

      {cancel.isError ? <Txt v="small" c={colors.red} accessibilityRole="alert">{errorMessage(cancel.error)}</Txt> : null}
      {reschedule.isError ? <Txt v="small" c={colors.red} accessibilityRole="alert">{errorMessage(reschedule.error)}</Txt> : null}

      <Row gap={10}>
        <Button title={t.cancel.keep} variant="muted" size="md" style={{ flex: 1 }} onPress={close} />
        {tab === 'cancel' && canCancel ? (
          <Button title={cancel.isPending ? t.cancel.cancelling : t.cancel.confirm} variant="danger" size="md" style={{ flex: 1 }} loading={cancel.isPending} onPress={() => cancel.mutate()} testID="confirm-cancel" />
        ) : tab === 'reschedule' && canReschedule ? (
          <Button title={t.cancel.confirmReschedule} size="md" style={{ flex: 1 }} disabled={!picked} loading={reschedule.isPending} onPress={() => picked && reschedule.mutate(picked)} testID="confirm-reschedule" />
        ) : null}
      </Row>
    </ScrollView>
  );
}

function useSlotsFor(b: Booking, date: string) {
  const isLab = b.type === 'lab';
  const provider = useProviderSlots(b.provider?.id ?? '', date, b.mode === 'video' ? 'video' : 'clinic', !isLab);
  const lab = useLabSlots(isLab ? b.labTests[0]?.id : undefined, date, b.mode === 'home' ? 'home' : 'lab_visit', b.address?.pincode);
  return isLab ? lab : provider;
}

/** The next three free times over the coming week (same provider or lab), or a link to the full picker. */
function QuickSlots({ b, onPick, onMore }: { b: Booking; onPick: (s: Slot) => void; onMore: () => void }) {
  const days = useMemo(() => nextDays(7), []);
  const isLab = b.type === 'lab';
  const results = useQueries({
    queries: days.map((date) => isLab
      ? { queryKey: qk.labSlots(b.labTests[0]?.id ?? '', date, b.mode, b.address?.pincode), queryFn: () => api.labs.slots(b.labTests[0].id, date, b.mode === 'home' ? 'home' : 'lab_visit', b.address?.pincode), enabled: !!b.labTests[0], staleTime: 30_000 }
      : { queryKey: qk.providerSlots(b.provider?.id ?? '', date, b.mode), queryFn: () => api.providers.slots(b.provider!.id, date, b.mode === 'video' ? 'video' : 'clinic'), enabled: !!b.provider, staleTime: 30_000 }),
  });
  const slots = results.flatMap((x) => x.data?.slots ?? []).filter((s) => s.available && s.startsAt !== b.startsAt).sort((x, y) => x.startsAt.localeCompare(y.startsAt)).slice(0, 3);
  // Wait only for actual fetches; a disabled query (no provider/test) must not show a skeleton forever.
  const loading = slots.length < 3 && results.some((x) => x.fetchStatus === 'fetching' && !x.data);
  if (loading) return <LoadingRegion label="Loading times"><Row gap={8}>{[0, 1, 2].map((i) => <Skeleton key={i} w="31%" h={44} r={14} />)}</Row></LoadingRegion>;
  if (!slots.length) return <Button title={t.cancel.pickDate} variant="muted" size="sm" icon="calendar" onPress={onMore} testID="pick-date" />;
  return (
    <Row gap={8}>
      {slots.map((s) => <SlotButton key={s.startsAt} s={s} selected={false} onPress={() => onPick(s)} label={`${weekdayShort(s.startsAt)} ${fmtTime(s.startsAt).replace(':00', '')}`} />)}
    </Row>
  );
}

function ReschedulePicker({ b, picked, onPick }: { b: Booking; picked: Slot | null; onPick: (s: Slot) => void }) {
  const days = useMemo(() => nextDays(7), []);
  const [date, setDate] = useState(() => (picked ? days.find((d) => fmtDay(fromIst(d, '12:00')) === fmtDay(picked.startsAt)) ?? days[0] : days[0]));
  const slots = useSlotsFor(b, date);
  const list = (slots.data?.slots ?? []).filter((s) => s.startsAt !== b.startsAt);
  return (
    <View style={{ gap: 10 }}>
      <Txt v="caption" c={colors.muted}>{t.cancel.rescheduleRule}</Txt>
      <Row gap={5}>
        {days.map((d) => {
          const sel = d === date;
          const at = fromIst(d, '12:00');
          return (
            <Pressable key={d} onPress={() => setDate(d)} accessibilityRole="button" accessibilityState={{ selected: sel }} accessibilityLabel={fmtDay(at)}
              style={{ flex: 1, height: 54, borderRadius: 14, backgroundColor: sel ? colors.navy : colors.surfaceMuted, alignItems: 'center', justifyContent: 'center' }}>
              <Txt v="caption" size={11} c={sel ? '#FFFFFF' : colors.mutedSoft}>{weekdayShort(at)}</Txt>
              <Txt v="bodyRegular" w={800} c={sel ? '#FFFFFF' : colors.navy}>{String(istParts(at).d)}</Txt>
            </Pressable>
          );
        })}
      </Row>
      {slots.isPending ? <LoadingRegion label="Loading times"><Skeleton h={90} /></LoadingRegion> : slots.isError ? <ErrorState compact error={slots.error} onRetry={() => slots.refetch()} /> :
        list.length === 0 ? <Txt v="small" c={colors.mutedSoft} align="center">{t.cancel.noSlots}</Txt> : (
          <Row wrap gap={6}>
            {list.map((s) => <SlotButton key={s.startsAt} s={s} selected={picked?.startsAt === s.startsAt} onPress={() => onPick(s)} label={b.type === 'lab' ? fmtTime(s.startsAt).replace(':00', '') : undefined} />)}
          </Row>
        )}
    </View>
  );
}
