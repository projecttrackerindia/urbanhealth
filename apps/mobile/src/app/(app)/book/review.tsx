import { useMemo, useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';
import { Redirect, router } from 'expo-router';
import { goBack } from '@/lib/links';
import { useAddresses, usePatients, useQuote } from '@/api/hooks';
import type { PayMode, QuoteReq } from '@/api/types';
import { Icon } from '@/components/Icon';
import { BackButton, GradientHeader, Screen } from '@/components/Screen';
import { Sheet } from '@/components/Sheet';
import { Txt } from '@/components/Txt';
import { Avatar, Button, Card, Row } from '@/components/ui';
import { QuoteCard, localQuote } from '@/features/booking/QuoteCard';
import { usePayAndBook } from '@/features/booking/usePayAndBook';
import { rupees } from '@/lib/format';
import { fmtDay, fmtTime } from '@/lib/time';
import { useDraft } from '@/state/draft';
import { colors, fonts, radius, shadows, TOUCH, noOutline } from '@/theme/tokens';
import { t } from '@/strings';

type Method = 'upi' | 'card' | 'at_clinic';

export default function Review() {
  const draft = useDraft((s) => s.draft);
  const patch = useDraft((s) => s.patch);
  const patients = usePatients();
  const addresses = useAddresses();
  const [method, setMethod] = useState<Method>('upi');
  const [sheet, setSheet] = useState<'patient' | 'address' | null>(null);
  const flow = usePayAndBook();

  const isLab = draft?.type === 'lab';
  const inPerson = draft?.mode === 'clinic' || draft?.mode === 'lab_visit';
  const payMode: PayMode = method === 'at_clinic' && inPerson ? 'at_clinic' : 'online';
  const fee = !draft ? 0 : isLab ? (draft.labTests ?? []).reduce((a, x) => a + x.pricePaise, 0) : ((draft.mode === 'video' ? draft.provider?.videoFeePaise : draft.provider?.clinicFeePaise) ?? 0);

  const quoteReq: QuoteReq | null = useMemo(() => (draft?.patientId && draft.startsAt ? {
    type: draft.type, mode: draft.mode, patientId: draft.patientId, startsAt: draft.startsAt, payMode,
    providerId: draft.provider?.id, labTestIds: draft.labTests?.map((x) => x.id),
  } : null), [draft?.type, draft?.mode, draft?.patientId, draft?.startsAt, payMode, draft?.provider?.id, draft?.labTests]); // eslint-disable-line react-hooks/exhaustive-deps
  const serverQuote = useQuote(quoteReq);
  const q = serverQuote.data ?? localQuote(fee, payMode);

  if (!draft || !draft.startsAt) return <Redirect href="/" />;
  const patient = patients.data?.find((p) => p.id === draft.patientId);
  const address = addresses.data?.find((a) => a.id === draft.addressId);
  const needsAddress = draft.mode === 'home' && !address;
  const title = isLab ? (draft.labTests ?? []).map((x) => x.name).join(', ') : draft.provider!.name;
  const subtitle = isLab ? (draft.labTests?.[0]?.labName ?? '') : `${draft.provider!.kind === 'dietitian' ? 'Dietitian' : draft.provider!.specialties[0]} · ${draft.provider!.hospital.name}`;
  const visit = { clinic: 'Clinic', video: 'Video', home: 'Home', lab_visit: 'Lab' }[draft.mode];

  const submit = () => flow.submit({
    ...quoteReq!, addressId: draft.mode === 'home' ? draft.addressId : undefined, notes: draft.notes,
  }, method === 'card' ? 'card' : method === 'upi' ? 'upi' : undefined);

  const cta = q.freeFollowUp ? t.review.confirmFree : payMode === 'at_clinic' ? t.review.book : `${t.review.payAndBook} · ${rupees(q.totalPaise)}`;

  const header = (
    <GradientHeader gradient={isLab ? 'greenHeader' : 'header'} style={{ gap: 14 }}>
      <Row gap={12}>
        <BackButton label={t.common.back} />
        <Txt v="h3" c="#FFFFFF" accessibilityRole="header">{t.review.title}</Txt>
      </Row>
      <Row gap={12} style={{ padding: 12, borderRadius: radius.xl, backgroundColor: 'rgba(255,255,255,0.14)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.26)' }}>
        {isLab ? <View style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' }}><Icon name="flask" color={colors.greenIcon} /></View>
          : <Avatar name={draft.provider!.name} size={48} tone="blue" />}
        <View style={{ flex: 1, gap: 2 }}>
          <Txt v="cardTitle" c="#FFFFFF" numberOfLines={2}>{title}</Txt>
          <Txt v="caption" c={colors.onDarkSoft}>{subtitle}</Txt>
        </View>
      </Row>
      <Row gap={8}>
        {[[t.review.date, fmtDay(draft.startsAt)], [t.review.time, fmtTime(draft.startsAt)], [t.review.visit, visit]].map(([k, v]) => (
          <View key={k} style={{ flex: 1, paddingVertical: 8, paddingHorizontal: 10, borderRadius: radius.md, backgroundColor: '#FFFFFF' }} accessible accessibilityLabel={`${k}: ${v}`}>
            <Txt v="caption" size={11} w={700} c={colors.muted}>{k}</Txt>
            <Txt v="bodyRegular" w={800}>{v}</Txt>
          </View>
        ))}
      </Row>
    </GradientHeader>
  );

  return (
    <Screen header={header} testID="review"
      footer={<Button title={flow.pending ? t.detail.payNow : cta} variant={isLab ? 'green' : 'primary'} onPress={submit} loading={flow.busy} disabled={needsAddress || !patient} testID="pay-and-book" />}>
      <Card elevated style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10, borderRadius: radius.card }}>
        <View style={{ flex: 1 }}>
          <Txt v="overline" c={colors.mutedSoft} style={{ letterSpacing: 1.2 }}>{t.review.patient.toUpperCase()}</Txt>
          <Txt v="body" w={800} testID="review-patient">{patient ? `${patient.name} · ${t.relations[patient.relation]}` : '…'}</Txt>
        </View>
        <Button title={t.review.change} variant="muted" size="sm" onPress={() => setSheet('patient')} disabled={!!flow.pending} accessibilityLabel={`${t.review.change} ${t.review.patient}`} />
      </Card>

      {draft.mode === 'home' ? (
        <Card elevated style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10, borderRadius: radius.card }}>
          <View style={{ flex: 1 }}>
            <Txt v="overline" c={colors.mutedSoft} style={{ letterSpacing: 1.2 }}>{t.review.address.toUpperCase()}</Txt>
            {address ? (<>
              <Txt v="body" w={800}>{address.label} · {address.area}</Txt>
              <Txt v="caption" c={colors.mutedSoft}>{address.line1}, {address.pincode}</Txt>
            </>) : <Txt v="bodyRegular" c={colors.red}>{t.lab.addAddress}</Txt>}
          </View>
          <Button title={t.review.change} variant="muted" size="sm" onPress={() => setSheet('address')} disabled={!!flow.pending} />
        </Card>
      ) : null}

      {!isLab ? (
        <Card elevated style={{ gap: 6, borderRadius: radius.card }}>
          <Txt v="overline" c={colors.mutedSoft} style={{ letterSpacing: 1.2 }} nativeID="reasonLabel">{t.review.reason.toUpperCase()}</Txt>
          <TextInput value={draft.notes ?? ''} onChangeText={(v) => patch({ notes: v })} placeholder={t.review.reasonPh} placeholderTextColor={colors.faint} multiline maxLength={300}
            accessibilityLabel={t.review.reason} editable={!flow.pending}
            style={[{ minHeight: 60, borderRadius: radius.sm, backgroundColor: colors.surfaceMuted, padding: 12, fontFamily: fonts.medium, fontSize: 14, color: colors.navy, textAlignVertical: 'top' }, noOutline]} />
        </Card>
      ) : null}

      <QuoteCard q={q} feeLabel={isLab ? t.review.testFee : t.review.consultFee} />

      {!q.freeFollowUp ? (
        <View accessibilityRole="radiogroup" accessibilityLabel="Payment method" style={{ flexDirection: 'row', gap: 8 }}>
          {([['upi', t.review.payUpi], ['card', t.review.payCard], ...(inPerson ? [['at_clinic', draft.mode === 'lab_visit' ? t.review.payAtLab : t.review.payAtClinic]] : [])] as [Method, string][]).map(([m, label]) => {
            const sel = method === m;
            return (
              <Pressable key={m} onPress={() => setMethod(m)} disabled={!!flow.pending && m === 'at_clinic'} accessibilityRole="radio" accessibilityState={{ checked: sel }} accessibilityLabel={label} testID={`pay-${m}`}
                style={[{ flex: 1, minHeight: 52, borderRadius: radius.lg, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 }, sel ? { borderWidth: 2, borderColor: colors.blue } : shadows.soft]}>
                <Txt v="small" w={sel ? 800 : 700} align="center">{label}{sel ? ' ✓' : ''}</Txt>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {flow.error ? (
        <Card tone="orange" style={{ gap: 4 }} testID="pay-error">
          <Txt v="bodyRegular" w={800} c={colors.orangeInkDeep} accessibilityRole="alert">{flow.error.code === 'slot_taken' ? t.review.slotTaken : flow.error.code === 'cancelled' ? t.review.paymentCancelled : flow.error.code === 'failed' ? t.review.paymentFailed : flow.error.message}</Txt>
          <Txt v="caption" c={colors.orangeInkSoft}>{flow.error.code === 'cancelled' || flow.error.code === 'failed' ? t.review.paymentFailedSub : flow.error.message}</Txt>
          {flow.error.code === 'slot_taken' || flow.error.code === 'slot_in_past' ? <Button title="Pick another time" variant="white" size="sm" onPress={() => goBack('/')} style={{ marginTop: 6, alignSelf: 'flex-start' }} /> : null}
        </Card>
      ) : null}

      <Row gap={8} style={{ paddingHorizontal: 4 }}>
        <Icon name="clock" size={16} color={colors.greenIcon} />
        <Txt v="caption" c={colors.muted} style={{ flex: 1 }}>{t.review.policy}</Txt>
      </Row>

      <Sheet visible={sheet === 'patient'} onClose={() => setSheet(null)} title={t.review.choosePatient}>
        {(patients.data ?? []).map((p) => (
          <Pressable key={p.id} onPress={() => { patch({ patientId: p.id }); setSheet(null); }} accessibilityRole="radio" accessibilityState={{ checked: p.id === draft.patientId }}
            style={{ minHeight: TOUCH + 12, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10, borderRadius: radius.lg, backgroundColor: p.id === draft.patientId ? colors.blueTint : colors.surfaceMuted }}>
            <Avatar name={p.name} size={38} />
            <View style={{ flex: 1 }}><Txt v="bodyRegular" w={800}>{p.name}</Txt><Txt v="caption" c={colors.mutedSoft}>{t.relations[p.relation]}</Txt></View>
            {p.id === draft.patientId ? <Icon name="check" color={colors.blue} /> : null}
          </Pressable>
        ))}
        <Button title={t.profile.addMember} variant="white" size="sm" icon="plus" onPress={() => { setSheet(null); router.push('/profile/family-edit'); }} />
      </Sheet>
      <Sheet visible={sheet === 'address'} onClose={() => setSheet(null)} title={t.review.address}>
        {(addresses.data ?? []).map((a) => (
          <Pressable key={a.id} onPress={() => { patch({ addressId: a.id }); setSheet(null); }} accessibilityRole="radio" accessibilityState={{ checked: a.id === draft.addressId }}
            style={{ minHeight: TOUCH + 12, padding: 12, borderRadius: radius.lg, backgroundColor: a.id === draft.addressId ? colors.greenTint : colors.surfaceMuted }}>
            <Txt v="bodyRegular" w={800}>{a.label} · {a.area}</Txt>
            <Txt v="caption" c={colors.mutedSoft}>{a.line1}, {a.city} {a.pincode}</Txt>
          </Pressable>
        ))}
        <Button title={t.profile.addAddress} variant="white" size="sm" icon="plus" onPress={() => { setSheet(null); router.push('/profile/address-edit'); }} />
      </Sheet>
    </Screen>
  );
}
