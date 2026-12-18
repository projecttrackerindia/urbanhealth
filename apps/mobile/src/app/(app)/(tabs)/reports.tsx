import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { api } from '@/api';
import { usePatients, useReports } from '@/api/hooks';
import type { ReportItem } from '@/api/types';
import { GradientHeader, Screen } from '@/components/Screen';
import { EmptyState, ErrorState, SkeletonList, errorMessage } from '@/components/states';
import { Txt } from '@/components/Txt';
import { Badge, Button, Card, Chip, Overline, Row } from '@/components/ui';
import { downloadAndOpen } from '@/lib/files';
import { shareOnWhatsApp } from '@/lib/links';
import { fmtDateLong } from '@/lib/time';
import { colors } from '@/theme/tokens';
import { t } from '@/strings';

type Filter = 'all' | 'prescriptions' | string; // string = patientId

export default function Reports() {
  const [filter, setFilter] = useState<Filter>('all');
  const patients = usePatients();
  const reports = useReports(filter !== 'all' && filter !== 'prescriptions' ? filter : undefined);
  const items = (reports.data ?? []).filter((r) => (filter === 'prescriptions' ? r.kind === 'prescription' : true));
  // Group by family member, self first.
  const people = new Map((patients.data ?? []).map((p) => [p.id, p]));
  const groups = new Map<string, ReportItem[]>();
  for (const r of items) groups.set(r.patientId, [...(groups.get(r.patientId) ?? []), r]);
  const isSelf = (id: string) => people.get(id)?.relation === 'self';
  const ordered = [...groups.entries()].sort(([a], [b]) => Number(isSelf(b)) - Number(isSelf(a)));
  const groupLabel = (id: string) => { const p = people.get(id); return !p ? '' : p.relation === 'self' ? t.common.me : `${t.relations[p.relation]} · ${p.name}`; };

  const header = (
    <GradientHeader style={{ gap: 14 }}>
      <Txt v="h2" size={28} c="#FFFFFF" accessibilityRole="header">{t.reports.title}</Txt>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingRight: 16 }} style={{ marginHorizontal: -16, paddingLeft: 16 }}>
        <Chip tone="onDark" label={t.common.everyone} selected={filter === 'all'} onPress={() => setFilter('all')} testID="rf-all" />
        {(patients.data ?? []).map((p) => (
          <Chip key={p.id} tone="onDark" label={p.relation === 'self' ? t.common.me : t.relations[p.relation]} accessibilityLabel={p.name} selected={filter === p.id} onPress={() => setFilter(p.id)} testID={`rf-${p.id}`} />
        ))}
        <Chip tone="onDark" label={t.reports.prescriptions} selected={filter === 'prescriptions'} onPress={() => setFilter('prescriptions')} />
      </ScrollView>
    </GradientHeader>
  );

  return (
    <Screen header={header} tabBarSpace refreshing={reports.isRefetching} onRefresh={() => reports.refetch()} testID="reports">
      {reports.isPending ? <SkeletonList count={3} avatar={false} /> : reports.isError ? <ErrorState error={reports.error} onRetry={() => reports.refetch()} /> :
        items.length === 0 ? <EmptyState icon="file" title={t.reports.emptyTitle} body={t.reports.emptyBody} action={t.reports.bookTest} onAction={() => router.push('/lab')} /> : (
          <>
            {ordered.map(([pid, list]) => (
              <View key={pid} style={{ gap: 10 }}>
                <Overline>{groupLabel(pid)}</Overline>
                {list.map((r, i) => <ReportCard key={r.id} r={r} patientName={people.get(r.patientId)?.name ?? ''} featured={i === 0 && r.kind === 'lab' && !!r.summary?.flagged} />)}
              </View>
            ))}
            <Txt v="caption" w={500} c={colors.muted} align="center" style={{ marginTop: 6 }}>{t.reports.disclaimer}</Txt>
          </>
        )}
    </Screen>
  );
}

function ReportCard({ r, featured, patientName }: { r: ReportItem; featured: boolean; patientName: string }) {
  const [busy, setBusy] = useState<'dl' | 'share' | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const act = async (kind: 'dl' | 'share') => {
    setBusy(kind); setErr(null);
    try {
      const f = await api.reports.file(r.id);
      if (kind === 'dl') await downloadAndOpen(f.url, `${r.title.replace(/\W+/g, '-').toLowerCase()}.pdf`);
      else await shareOnWhatsApp(`${r.title} report for ${patientName}: ${f.url}`);
    } catch (e) { setErr(errorMessage(e)); } finally { setBusy(null); }
  };
  const meta = `${r.source} · ${fmtDateLong(r.date)}${r.summary ? ` · ${r.summary.total} tests` : ''}`;

  if (r.kind === 'prescription') {
    return (
      <Card onPress={() => router.push(`/prescription/${r.id}`)} accessibilityLabel={`Prescription, ${r.source}, ${meta}`} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10, borderRadius: 22 }} testID={`report-${r.id}`}>
        <View style={{ flex: 1 }}><Txt v="body" w={800}>Prescription · {r.source}</Txt><Txt v="caption" c={colors.mutedSoft} numberOfLines={1}>{r.title} · {fmtDateLong(r.date)}</Txt></View>
        <Txt v="bodyRegular" w={800} c={colors.blue}>{t.common.view}</Txt>
      </Card>
    );
  }
  const ready = r.hasFile;
  return (
    <Card elevated={featured} style={{ gap: 12, padding: featured ? 16 : 14 }} testID={`report-${r.id}`}>
      <Row justify="space-between" align="flex-start" gap={10}>
        <View style={{ flex: 1 }}><Txt v="cardTitle">{r.title}</Txt><Txt v="caption" c={colors.mutedSoft}>{meta}</Txt></View>
        <Badge label={r.kind === 'diet_plan' ? 'Diet plan' : t.reports.ready} tone="green" />
      </Row>
      {r.summary && r.summary.flagged > 0 ? (
        <Row gap={8}>
          <View style={{ flex: 1, padding: 12, borderRadius: 16, backgroundColor: colors.greenTint }} accessible accessibilityLabel={`${r.summary.inRange} ${t.reports.inRange}`}>
            <Txt v="h3" size={20} c={colors.greenInk}>{String(r.summary.inRange)}</Txt><Txt v="caption" w={700} c={colors.greenInk}>{t.reports.inRange}</Txt>
          </View>
          <View style={{ flex: 1, padding: 12, borderRadius: 16, backgroundColor: colors.orangeTintSoft }} accessible accessibilityLabel={`${r.summary.flagged} ${t.reports.discuss}`}>
            <Txt v="h3" size={20} c={colors.orangeInk}>{String(r.summary.flagged)}</Txt><Txt v="caption" w={700} c={colors.orangeInkSoft}>{t.reports.discuss}</Txt>
          </View>
        </Row>
      ) : r.summary ? (
        <Txt v="small" c={colors.muted}>{t.reports.allInRange(r.summary.total)}</Txt>
      ) : null}
      {!ready ? <Txt v="caption" c={colors.mutedSoft}>{t.reports.noFile}</Txt> : (
        <Row gap={8}>
          <Button title={t.reports.share} size="sm" style={{ flex: 2 }} loading={busy === 'share'} onPress={() => act('share')} />
          <Button title={t.reports.download} variant="muted" size="sm" style={{ flex: 1 }} loading={busy === 'dl'} onPress={() => act('dl')} />
        </Row>
      )}
      {err ? <Txt v="small" c={colors.red}>{err}</Txt> : null}
    </Card>
  );
}
