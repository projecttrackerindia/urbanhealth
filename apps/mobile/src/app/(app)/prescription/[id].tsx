import { useState } from 'react';
import { View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { api } from '@/api';
import { usePrescription } from '@/api/hooks';
import { BackButton, GradientHeader, Screen } from '@/components/Screen';
import { ErrorState, SkeletonList, errorMessage } from '@/components/states';
import { Txt } from '@/components/Txt';
import { Button, Card, Row } from '@/components/ui';
import { downloadAndOpen } from '@/lib/files';
import { shareOnWhatsApp } from '@/lib/links';
import { fmtShort } from '@/lib/time';
import { colors } from '@/theme/tokens';
import { t } from '@/strings';

export default function PrescriptionScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = usePrescription(id);
  const rx = q.data;
  const [busy, setBusy] = useState<'dl' | 'wa' | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const withUrl = async (kind: 'dl' | 'wa') => {
    setBusy(kind);
    setErr(null);
    try {
      const f = await api.reports.file(id);
      if (kind === 'dl') await downloadAndOpen(f.url, `prescription-${id}.pdf`);
      else await shareOnWhatsApp(`Prescription from ${rx?.provider.name} (${fmtShort(rx!.signedAt)}): ${f.url}`);
    } catch (e) { setErr(errorMessage(e)); } finally { setBusy(null); }
  };

  const header = (
    <GradientHeader gradient="navy" style={{ gap: 10 }}>
      <Row justify="space-between">
        <BackButton fallback="/bookings" label="Back to bookings" />
        {rx ? <Txt v="caption" w={700} c={colors.onDarkMuted}>{fmtShort(rx.signedAt)} · {rx.mode === 'video' ? 'Video call' : 'Clinic visit'}</Txt> : null}
      </Row>
      <Txt v="h3" size={24} c="#FFFFFF" accessibilityRole="header">{t.rx.title}</Txt>
      {rx ? <Txt v="small" c={colors.onDarkMuted}>{rx.provider.name} · {t.provider.reg} {rx.provider.registrationNo} · {rx.hospital.name}</Txt> : null}
    </GradientHeader>
  );

  return (
    <Screen header={header} refreshing={q.isRefetching} onRefresh={() => q.refetch()} testID="prescription"
      footer={rx ? <Row gap={10}>
        <Button title={t.rx.download} variant="white" size="md" style={{ flex: 1 }} loading={busy === 'dl'} onPress={() => withUrl('dl')} />
        <Button title={t.rx.whatsapp} accessibilityLabel={t.rx.whatsappA11y} variant="green" size="md" icon="whatsapp" style={{ flex: 1 }} loading={busy === 'wa'} onPress={() => withUrl('wa')} />
      </Row> : undefined}>
      {q.isPending ? <SkeletonList count={3} avatar={false} /> : q.isError || !rx ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : (
        <>
          <Card style={{ gap: 4 }}>
            <Txt v="overline" c={colors.mutedSoft} style={{ letterSpacing: 1.2 }}>{t.rx.note.toUpperCase()}</Txt>
            <Txt v="bodyRegular">{rx.diagnosis}</Txt>
            {rx.patient.relation !== 'self' ? <Txt v="caption" c={colors.mutedSoft}>For {rx.patient.name}</Txt> : null}
          </Card>
          <Card elevated style={{ paddingVertical: 6 }}>
            {rx.medicines.map((m, i) => (
              <View key={`${m.name}-${i}`} style={{ paddingVertical: 10, flexDirection: 'row', justifyContent: 'space-between', gap: 10, borderBottomWidth: i < rx.medicines.length - 1 ? 1 : 0, borderBottomColor: colors.divider }}
                accessible accessibilityLabel={`${m.name}, ${m.dose}, ${m.notes ?? ''}, ${m.days ? `${m.days} days` : ''}, ${m.frequency}`}>
                <View style={{ flex: 1 }}>
                  <Txt v="body" w={800}>{m.name}</Txt>
                  <Txt v="caption" c={colors.mutedSoft}>{[m.dose, m.notes, m.days ? `${m.days} days` : null].filter(Boolean).join(' · ')}</Txt>
                </View>
                <Txt v="small" w={800} c={colors.blueDeep}>{m.frequency}</Txt>
              </View>
            ))}
          </Card>
          {rx.advice ? <Card style={{ gap: 4 }}><Txt v="overline" c={colors.mutedSoft} style={{ letterSpacing: 1.2 }}>{t.rx.advice.toUpperCase()}</Txt><Txt v="bodyRegular">{rx.advice}</Txt></Card> : null}
          {rx.tests.length ? (
            <Card tone="green" style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              <View style={{ flex: 1 }}>
                <Txt v="bodyRegular" w={800} c={colors.greenInkDeep}>{t.rx.tests}</Txt>
                <Txt v="caption" c={colors.greenInk}>{rx.tests.join(', ')}</Txt>
              </View>
              <Button title={t.rx.bookTests} variant="green" size="sm" onPress={() => router.push({ pathname: '/lab', params: { q: rx.tests[0], patientId: rx.patient.id } })} />
            </Card>
          ) : null}
          {rx.followUpInDays ? (
            <Card style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              <View style={{ flex: 1 }}>
                <Txt v="bodyRegular" w={800}>{t.rx.followUp(rx.followUpInDays)}</Txt>
                <Txt v="caption" c={colors.mutedSoft}>{t.rx.around(fmtShort(new Date(new Date(rx.signedAt).getTime() + rx.followUpInDays * 86_400_000)))}</Txt>
              </View>
              <Button title={t.rx.bookFollowUp} variant="tint" size="sm" onPress={() => router.push({ pathname: '/provider/[id]', params: { id: rx.provider.id, patientId: rx.patient.id } })} />
            </Card>
          ) : null}
          {err ? <Txt v="small" c={colors.red} accessibilityRole="alert">{err}</Txt> : null}
        </>
      )}
    </Screen>
  );
}
