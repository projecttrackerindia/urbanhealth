import { useEffect, useMemo, useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useAddresses, useLabSlots, useLabTests, usePatients } from '@/api/hooks';
import type { LabTest, Slot } from '@/api/types';
import { Gradient } from '@/components/Gradient';
import { Icon } from '@/components/Icon';
import { BackButton, GradientHeader, Screen } from '@/components/Screen';
import { Sheet } from '@/components/Sheet';
import { SlotButton } from '@/components/SlotButton';
import { EmptyState, ErrorState, LoadingRegion, Skeleton, SkeletonList } from '@/components/states';
import { Txt } from '@/components/Txt';
import { Button, Card, Chip, Overline, Row, Segmented } from '@/components/ui';
import { rupees } from '@/lib/format';
import { fmtTime, fromIst, istParts, nextDays, weekdayShort } from '@/lib/time';
import { useDebounced } from '@/lib/useDebounced';
import { useDraft } from '@/state/draft';
import { colors, fonts, radius, shadows, noOutline } from '@/theme/tokens';
import { t } from '@/strings';

const hourRange = (s: Slot) => `${fmtTime(s.startsAt).replace(':00', '').replace(' AM', '').replace(' PM', '')} to ${fmtTime(s.endsAt).replace(':00', '').toLowerCase()}`;

export default function LabBook() {
  const params = useLocalSearchParams<{ q?: string; patientId?: string }>();
  const [query, setQuery] = useState(params.q ?? '');
  const dq = useDebounced(query, 300);
  const tests = useLabTests(dq);
  const patients = usePatients();
  const addresses = useAddresses();
  const [selected, setSelected] = useState<LabTest[]>([]);
  const [mode, setMode] = useState<'home' | 'lab_visit'>('home');
  const days = useMemo(() => nextDays(7), []);
  const [date, setDate] = useState(days[1]);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [patientId, setPatientId] = useState<string | undefined>(params.patientId);
  const [addressId, setAddressId] = useState<string | undefined>();
  const [addrSheet, setAddrSheet] = useState(false);
  const setDraft = useDraft((s) => s.set);

  useEffect(() => { if (!patientId && patients.data?.length) setPatientId(patients.data.find((p) => p.relation === 'self')?.id); }, [patients.data, patientId]);
  useEffect(() => { if (!addressId && addresses.data?.length) setAddressId(addresses.data[0].id); }, [addresses.data, addressId]);
  const homeAllowed = selected.every((x) => x.homeCollection);
  useEffect(() => { if (!homeAllowed && mode === 'home') { setMode('lab_visit'); setSlot(null); } }, [homeAllowed, mode]);

  const address = addresses.data?.find((a) => a.id === addressId);
  const slots = useLabSlots(selected[0]?.id, date, mode, mode === 'home' ? address?.pincode : undefined);
  const total = selected.reduce((a, x) => a + x.pricePaise, 0);
  const fasting = Math.max(0, ...selected.map((x) => x.fastingHours));
  const toggle = (x: LabTest) => { setSelected((s) => (s.some((y) => y.id === x.id) ? s.filter((y) => y.id !== x.id) : [...s, x])); setSlot(null); };
  const blocker = !selected.length ? t.lab.pickTest : !slot ? t.lab.pickSlot : mode === 'home' && !address ? t.lab.addAddress : !patientId ? t.lab.whoFor : null;
  const ready = !blocker;

  const goNext = () => {
    if (!ready) return;
    setDraft({ type: 'lab', mode, labTests: selected, startsAt: slot!.startsAt, patientId, addressId: mode === 'home' ? addressId : undefined, payMode: 'online' });
    router.push('/book/review');
  };

  const header = (
    <GradientHeader gradient="greenHeader" style={{ gap: 12 }}>
      <Row gap={12}>
        <BackButton fallback="/" label="Back to home" />
        <Txt v="h3" c="#FFFFFF" accessibilityRole="header">{mode === 'home' ? 'Lab tests at home' : t.lab.title}</Txt>
      </Row>
      <View style={{ height: 52, paddingHorizontal: 16, borderRadius: 18, backgroundColor: '#FFFFFF', flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Icon name="search" color={colors.mutedSoft} size={18} />
        <TextInput value={query} onChangeText={setQuery} placeholder={t.lab.search} placeholderTextColor={colors.faint} accessibilityLabel={t.lab.search} returnKeyType="search" testID="lab-search"
          style={[{ flex: 1, height: 44, fontFamily: fonts.medium, fontSize: 15, color: colors.navy }, noOutline]} />
      </View>
    </GradientHeader>
  );

  const footer = (
    <Row justify="space-between" gap={12}>
      <View style={{ flex: 1 }}>
        <Txt v="caption" w={700} c={colors.muted} numberOfLines={1}>{selected.length ? `${t.lab.selected(selected.length)}${slot ? ` · ${weekdayShort(slot.startsAt)} ${hourRange(slot)}` : ''}` : ' '}</Txt>
        <Txt v="title" size={18} testID="lab-total">{rupees(total)}</Txt>
        {blocker ? <Txt v="caption" w={800} c={colors.orangeIcon} accessibilityLiveRegion="polite" testID="lab-blocker">{blocker}</Txt> : null}
      </View>
      <Pressable onPress={goNext} disabled={!ready} accessibilityRole="button" accessibilityLabel={mode === 'home' ? t.lab.book : t.lab.bookVisit} accessibilityState={{ disabled: !ready }} accessibilityHint={blocker ?? undefined} testID="lab-continue"
        style={[{ borderRadius: radius.xl, overflow: 'hidden', opacity: ready ? 1 : 0.5 }, shadows.buttonGreen]}>
        <Gradient name="green" style={{ height: 56, paddingHorizontal: 24, justifyContent: 'center' }}>
          <Txt v="body" w={800} size={16} c="#FFFFFF">{mode === 'home' ? t.lab.book : t.lab.bookVisit}</Txt>
        </Gradient>
      </Pressable>
    </Row>
  );

  const list = tests.data ?? [];
  const packages = list.filter((x) => x.isPackage);
  const singles = list.filter((x) => !x.isPackage);

  return (
    <Screen header={header} footer={footer} refreshing={tests.isRefetching} onRefresh={() => { tests.refetch(); slots.refetch(); }} testID="lab-book">
      {tests.isPending ? <SkeletonList count={3} avatar={false} lines={2} /> : tests.isError ? <ErrorState error={tests.error} onRetry={() => tests.refetch()} /> :
        list.length === 0 ? <EmptyState icon="flask" title={t.lab.emptyTitle} body={t.lab.emptyBody} /> : (
          <>
            {packages.length ? <Overline>{t.lab.popular}</Overline> : null}
            {packages.map((x) => <TestRow key={x.id} x={x} added={selected.some((y) => y.id === x.id)} onToggle={() => toggle(x)} />)}
            {singles.length ? <Overline style={{ marginTop: 4 }}>{t.lab.allTests}</Overline> : null}
            {singles.slice(0, query ? 20 : 6).map((x) => <TestRow key={x.id} x={x} added={selected.some((y) => y.id === x.id)} onToggle={() => toggle(x)} />)}
          </>
        )}

      {selected.length ? (
        <>
          <Segmented value={mode} onChange={(m) => { if (m === 'home' && !homeAllowed) return; setMode(m); setSlot(null); }} testIDPrefix="lab-mode"
            options={[{ value: 'home', label: homeAllowed ? t.lab.home : `${t.lab.home} ✕` }, { value: 'lab_visit', label: t.lab.lab }]} />
          {fasting > 0 ? <Card tone="orange" style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}><Icon name="clock" color={colors.orangeIcon} /><Txt v="small" w={700} c={colors.orangeInkSoft}>{t.lab.fasting(fasting)} before the sample</Txt></Card> : null}
          <Overline style={{ marginTop: 4 }}>{mode === 'home' ? t.lab.slot : t.lab.visitSlot}</Overline>
          <Row gap={6}>
            {days.slice(0, 5).map((d) => {
              const sel = d === date;
              const at = fromIst(d, '12:00');
              const label = `${weekdayShort(at)} ${istParts(at).d}`;
              return (
                <Pressable key={d} onPress={() => { setDate(d); setSlot(null); }} accessibilityRole="button" accessibilityState={{ selected: sel }} accessibilityLabel={label}
                  style={[{ flex: 1, height: 52, borderRadius: 16, overflow: 'hidden', backgroundColor: '#FFFFFF', justifyContent: 'center' }, !sel && shadows.soft]}>
                  {sel ? <Gradient name="green" style={{ flex: 1, justifyContent: 'center' }}><Txt v="small" w={800} c="#FFFFFF" align="center">{label}</Txt></Gradient>
                    : <Txt v="small" w={700} align="center">{label}</Txt>}
                </Pressable>
              );
            })}
          </Row>
          {slots.isPending ? <LoadingRegion label="Loading times"><Row gap={8}>{[0, 1, 2].map((i) => <Skeleton key={i} w="31%" h={44} r={14} />)}</Row></LoadingRegion> :
            slots.isError ? <ErrorState compact error={slots.error} onRetry={() => slots.refetch()} /> :
            slots.data && !slots.data.served ? <Card tone="orange" testID="not-served"><Txt v="small" w={700} c={colors.orangeInkSoft}>{t.lab.notServed}</Txt></Card> : (
              <Row wrap gap={6} style={{ rowGap: 6 }}>
                {(slots.data?.slots ?? []).map((s) => <SlotButton key={s.startsAt} s={s} selected={slot?.startsAt === s.startsAt} onPress={() => setSlot(s)} label={hourRange(s)} onPage />)}
              </Row>
            )}
          {mode === 'home' ? (
            <Card style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10, borderRadius: 18 }}>
              <View style={{ flex: 1 }}>
                {address ? (<>
                  <Txt v="bodyRegular" w={800}>{address.label} · {address.area}</Txt>
                  <Txt v="caption" c={colors.mutedSoft} numberOfLines={1}>{address.line1}</Txt>
                </>) : <Txt v="bodyRegular" w={800} c={colors.red}>{t.lab.addAddress}</Txt>}
              </View>
              <Button title={address ? t.common.change : t.common.add} variant="muted" size="sm" onPress={() => (addresses.data?.length ? setAddrSheet(true) : router.push('/profile/address-edit'))} />
            </Card>
          ) : null}
          <Card style={{ gap: 8 }}>
            <Txt v="small" w={800}>{t.lab.whoFor}</Txt>
            <Row wrap gap={8}>
              {(patients.data ?? []).map((p) => <Chip key={p.id} tone="outline" label={p.relation === 'self' ? t.common.me : t.relations[p.relation]} accessibilityLabel={p.name} selected={patientId === p.id} onPress={() => setPatientId(p.id)} />)}
            </Row>
          </Card>
        </>
      ) : null}

      <Sheet visible={addrSheet} onClose={() => setAddrSheet(false)} title={t.review.address}>
        {(addresses.data ?? []).map((a) => (
          <Pressable key={a.id} onPress={() => { setAddressId(a.id); setAddrSheet(false); setSlot(null); }} accessibilityRole="radio" accessibilityState={{ checked: a.id === addressId }}
            style={{ minHeight: 56, padding: 12, borderRadius: radius.lg, backgroundColor: a.id === addressId ? colors.greenTint : colors.surfaceMuted }}>
            <Txt v="bodyRegular" w={800}>{a.label} · {a.area}</Txt>
            <Txt v="caption" c={colors.mutedSoft}>{a.line1}, {a.city} {a.pincode}</Txt>
          </Pressable>
        ))}
        <Button title={t.profile.addAddress} variant="white" size="sm" icon="plus" onPress={() => { setAddrSheet(false); router.push('/profile/address-edit'); }} />
      </Sheet>
    </Screen>
  );
}

function TestRow({ x, added, onToggle }: { x: LabTest; added: boolean; onToggle: () => void }) {
  return (
    <Card style={[{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10, borderRadius: radius.card }, added && { borderWidth: 2, borderColor: colors.green }, added && shadows.card]} testID={`test-${x.id}`}>
      <View style={{ flex: 1 }}>
        <Txt v="body" w={800}>{x.name}</Txt>
        <Txt v="caption" c={colors.mutedSoft}>
          {x.isPackage ? `${t.lab.testsCount(x.includes.length)} · ` : ''}
          <Txt v="caption" c={x.fastingHours ? colors.orangeIcon : colors.mutedSoft}>{x.fastingHours ? t.lab.fasting(x.fastingHours) : t.lab.noFasting}</Txt>
          {!x.homeCollection ? ` · ${t.lab.labOnly}` : ''}
        </Txt>
      </View>
      <View style={{ alignItems: 'flex-end', gap: 4 }}>
        <Txt v="body" w={800}>{rupees(x.pricePaise)}</Txt>
        <Pressable onPress={onToggle} accessibilityRole="button" accessibilityState={{ selected: added }} accessibilityLabel={`${added ? t.common.remove : t.common.add} ${x.name}`} testID={`add-${x.id}`}
          style={{ minHeight: 44, minWidth: 64, paddingHorizontal: 12, borderRadius: radius.md, backgroundColor: added ? 'transparent' : colors.greenTint, alignItems: 'center', justifyContent: 'center' }} hitSlop={6}>
          <Txt v="small" w={800} c={colors.greenInk}>{added ? t.common.added : t.common.add}</Txt>
        </Pressable>
      </View>
    </Card>
  );
}
