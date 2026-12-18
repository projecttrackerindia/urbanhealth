import { useEffect, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { usePatients, useProvider, useProviderSlots } from '@/api/hooks';
import type { Slot } from '@/api/types';
import { Gradient } from '@/components/Gradient';
import { BackButton, GradientHeader, Screen } from '@/components/Screen';
import { ErrorState, LoadingRegion, Skeleton } from '@/components/states';
import { Txt } from '@/components/Txt';
import { Avatar, Card, Chip, Overline, Row, Segmented } from '@/components/ui';
import { SlotButton } from '@/components/SlotButton';
import { rupees } from '@/lib/format';
import { fmtDay, fmtTime, fromIst, istParts, nextDays, slotPeriod, weekdayShort } from '@/lib/time';
import { useDraft } from '@/state/draft';
import { colors, radius, shadows } from '@/theme/tokens';
import { t } from '@/strings';

export default function ProviderProfile() {
  const { id, mode: modeParam, patientId: patientParam } = useLocalSearchParams<{ id: string; mode?: string; patientId?: string }>();
  const prov = useProvider(id);
  const patients = usePatients();
  const p = prov.data;
  const modes = useMemo(() => (p ? ([p.clinicFeePaise !== null && 'clinic', p.videoFeePaise !== null && 'video'].filter(Boolean) as ('clinic' | 'video')[]) : []), [p]);
  const [mode, setMode] = useState<'clinic' | 'video'>(modeParam === 'video' ? 'video' : 'clinic');
  const days = useMemo(() => nextDays(7), []);
  const [date, setDate] = useState(days[0]);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [patientId, setPatientId] = useState<string | undefined>(patientParam);
  const slots = useProviderSlots(id, date, mode, !!p && modes.includes(mode));
  const setDraft = useDraft((s) => s.set);

  useEffect(() => { if (p && modes.length && !modes.includes(mode)) setMode(modes[0]); }, [p, modes, mode]);
  useEffect(() => { if (!patientId && patients.data?.length) setPatientId(patients.data.find((x) => x.relation === 'self')?.id ?? patients.data[0].id); }, [patients.data, patientId]);
  // Jump to the provider's first available day.
  useEffect(() => {
    if (p?.nextSlot && p.nextSlot.mode === mode) {
      const key = days.find((d) => fromIst(d, '00:00').getTime() <= new Date(p.nextSlot!.startsAt).getTime() && new Date(p.nextSlot!.startsAt).getTime() < fromIst(d, '23:59').getTime());
      if (key) setDate(key);
    }
  }, [p?.id, mode]); // eslint-disable-line react-hooks/exhaustive-deps

  const fee = p ? (mode === 'video' ? p.videoFeePaise : p.clinicFeePaise) : null;
  const grouped = useMemo(() => {
    const g: Record<'morning' | 'afternoon' | 'evening', Slot[]> = { morning: [], afternoon: [], evening: [] };
    for (const s of slots.data?.slots ?? []) g[slotPeriod(s.startsAt)].push(s);
    return g;
  }, [slots.data]);

  const goNext = () => {
    if (!p || !slot || !patientId) return;
    setDraft({
      type: p.kind === 'dietitian' ? 'diet' : 'doctor', mode, payMode: 'online', startsAt: slot.startsAt, patientId,
      provider: { id: p.id, name: p.name, kind: p.kind, specialties: p.specialties, hospital: p.hospital, clinicFeePaise: p.clinicFeePaise, videoFeePaise: p.videoFeePaise, qualification: p.qualification },
    });
    router.push('/book/review');
  };

  if (prov.isError) return <Screen header={<GradientHeader><BackButton /></GradientHeader>}><ErrorState error={prov.error} onRetry={() => prov.refetch()} /></Screen>;

  const header = (
    <GradientHeader round={32} style={{ gap: 14 }}>
      <BackButton fallback="/search" />
      <Row gap={14}>
        {p ? <Avatar name={p.name} size={72} tone="blue" /> : <Skeleton w={72} h={72} r={24} style={{ opacity: 0.4 }} />}
        <View style={{ flex: 1, gap: 3 }}>
          {p ? (<>
            <Txt v="h3" c="#FFFFFF" accessibilityRole="header">{p.name}</Txt>
            <Txt v="small" c={colors.onDarkSoft}>{p.kind === 'dietitian' ? 'Dietitian' : p.specialties[0]} · {p.qualification} · {p.experienceYears} years</Txt>
            <Txt v="small" c={colors.onDarkSoft}>{p.hospital.name}, {p.hospital.area}{p.hospital.distanceKm ? ` · ${p.hospital.distanceKm} km` : ''}</Txt>
            <Txt v="caption" w={700} c={colors.orangeLight}>{t.provider.rating(p.ratingAvg, p.ratingCount)}</Txt>
          </>) : (<LoadingRegion style={{ gap: 6 }}><Skeleton w="70%" h={20} style={{ opacity: 0.4 }} /><Skeleton w="90%" h={12} style={{ opacity: 0.4 }} /></LoadingRegion>)}
        </View>
      </Row>
    </GradientHeader>
  );

  const footer = (
    <Gradient name="navy" style={[{ padding: 14, borderRadius: radius.xxl, flexDirection: 'row', alignItems: 'center', gap: 12 }, shadows.navy]}>
      <View style={{ flex: 1 }}>
        <Txt v="caption" c={colors.onDarkMuted}>{slot ? `${fmtDay(slot.startsAt)} · ${fmtTime(slot.startsAt)} · ${mode}` : t.provider.pickSlot}</Txt>
        <Txt v="title" size={18} c="#FFFFFF">{fee !== null && fee !== undefined ? rupees(fee) : ' '}</Txt>
      </View>
      <Pressable onPress={goNext} disabled={!slot || !patientId} accessibilityRole="button" accessibilityLabel={t.provider.continue} accessibilityState={{ disabled: !slot || !patientId }} testID="continue"
        style={({ pressed }) => [{ height: 50, paddingHorizontal: 18, borderRadius: 16, backgroundColor: '#FFFFFF', justifyContent: 'center', opacity: !slot ? 0.5 : pressed ? 0.85 : 1 }]}>
        <Txt v="body" w={800}>{t.provider.continue}</Txt>
      </Pressable>
    </Gradient>
  );

  return (
    <Screen header={header} footer={footer} refreshing={slots.isRefetching} onRefresh={() => { prov.refetch(); slots.refetch(); }} testID="provider">
      {p && p.status !== 'active' ? <Card tone="orange"><Txt v="bodyRegular" w={800} c={colors.orangeInkDeep}>{t.provider.onLeave}</Txt></Card> : null}
      {modes.length > 1 ? (
        <Segmented options={[{ value: 'clinic', label: t.provider.clinicVisit }, { value: 'video', label: t.provider.videoCall }]} value={mode} onChange={(m) => { setMode(m); setSlot(null); }} testIDPrefix="mode" />
      ) : p ? <Card style={{ paddingVertical: 10 }}><Txt v="bodyRegular" w={800} align="center">{mode === 'video' ? t.provider.videoCall : t.provider.clinicVisit}</Txt></Card> : null}

      <Row gap={5}>
        {days.map((d) => {
          const sel = d === date;
          const at = fromIst(d, '12:00');
          return (
            <Pressable key={d} onPress={() => { setDate(d); setSlot(null); }} accessibilityRole="button" accessibilityState={{ selected: sel }} accessibilityLabel={fmtDay(at)} testID={`day-${d}`}
              style={[{ flex: 1, height: 58, borderRadius: 16, backgroundColor: sel ? colors.navy : '#FFFFFF', alignItems: 'center', justifyContent: 'center' }, !sel && shadows.soft]}>
              <Txt v="caption" size={11} w={700} c={sel ? '#FFFFFF' : colors.mutedSoft}>{weekdayShort(at)}</Txt>
              <Txt v="cardTitle" c={sel ? '#FFFFFF' : colors.navy}>{String(istParts(at).d)}</Txt>
            </Pressable>
          );
        })}
      </Row>

      <Card elevated style={{ gap: 8, borderRadius: radius.card }} testID="slots">
        {slots.isPending ? (
          <LoadingRegion label="Loading times"><Row wrap gap={6}>{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} w="23%" h={40} r={12} />)}</Row></LoadingRegion>
        ) : slots.isError ? <ErrorState compact error={slots.error} onRetry={() => slots.refetch()} /> :
          (slots.data?.slots.length ?? 0) === 0 ? (
            <View style={{ paddingVertical: 10, gap: 2 }}>
              <Txt v="bodyRegular" w={800} align="center">{t.provider.noSlots}</Txt>
              <Txt v="caption" c={colors.mutedSoft} align="center">{t.provider.noSlotsSub}</Txt>
            </View>
          ) : (['morning', 'afternoon', 'evening'] as const).filter((k) => grouped[k].length).map((k) => (
            <View key={k} style={{ gap: 8 }}>
              <Txt v="overline" c={colors.muted} style={{ letterSpacing: 1.4 }}>{t.provider[k].toUpperCase()}</Txt>
              <Row wrap gap={6}>
                {grouped[k].map((s) => <SlotButton key={s.startsAt} s={s} selected={slot?.startsAt === s.startsAt} onPress={() => setSlot(s)} />)}
              </Row>
            </View>
          ))}
      </Card>

      <Card style={{ gap: 8, borderRadius: radius.card }}>
        <Txt v="small" w={800}>{t.provider.whoFor}</Txt>
        <Row gap={8} wrap>
          {(patients.data ?? []).map((pt) => (
            <Chip key={pt.id} tone="outline" label={pt.relation === 'self' ? t.common.me : t.relations[pt.relation]} accessibilityLabel={pt.name} selected={patientId === pt.id} onPress={() => setPatientId(pt.id)} testID={`patient-${pt.id}`} style={{ flexGrow: 1, justifyContent: 'center' }} />
          ))}
          <Chip tone="outline" label={t.provider.addFamily} onPress={() => router.push('/profile/family-edit')} />
        </Row>
      </Card>

      {p?.about ? (
        <Card style={{ gap: 6 }}>
          <Overline style={{ paddingHorizontal: 0 }}>{t.provider.about}</Overline>
          <Txt v="bodyRegular" c={colors.muted}>{p.about}</Txt>
          <Txt v="caption" c={colors.mutedSoft}>{t.provider.reg} {p.registrationNo} · {p.languages.join(', ')}</Txt>
        </Card>
      ) : null}
    </Screen>
  );
}

