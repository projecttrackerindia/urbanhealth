import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api';
import { qk, useNotifications } from '@/api/hooks';
import type { AppNotification } from '@/api/types';
import { TileIcon } from '@/components/Icon';
import { BackButton, Screen } from '@/components/Screen';
import { EmptyState, ErrorState, SkeletonList } from '@/components/states';
import { Txt } from '@/components/Txt';
import { Button, Card, Overline, Row } from '@/components/ui';
import { routeFromLink } from '@/lib/links';
import { fmtWhen, relativeDayLabel } from '@/lib/time';
import { colors } from '@/theme/tokens';
import { t } from '@/strings';

const iconFor = (k: AppNotification['kind']) =>
  k === 'collector_on_way' || k === 'collector_arrived' || k === 'report_ready' ? (k === 'report_ready' ? 'file' : 'lab') : k === 'refund_sent' ? 'refund' : k === 'follow_up_due' || k === 'reminder' ? 'clock' : 'calendar';

export default function Notifications() {
  const q = useNotifications();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const markAll = useMutation({
    mutationFn: () => api.notifications.read({ all: true }),
    onMutate: () => qc.setQueryData(qk.notifications, (old: { items: AppNotification[] } | undefined) => old && { ...old, items: old.items.map((n) => ({ ...n, readAt: n.readAt ?? new Date().toISOString() })) }),
    onSettled: () => { qc.invalidateQueries({ queryKey: qk.notifications }); qc.invalidateQueries({ queryKey: qk.home }); },
  });
  const open = (n: AppNotification) => {
    if (!n.readAt) api.notifications.read({ ids: [n.id] }).then(() => { qc.invalidateQueries({ queryKey: qk.notifications }); qc.invalidateQueries({ queryKey: qk.home }); }).catch(() => {});
    const route = routeFromLink(n.data);
    if (route) router.push(route as never);
  };
  const items = q.data ?? [];
  const today = items.filter((n) => relativeDayLabel(n.sentAt) === 'Today');
  const earlier = items.filter((n) => relativeDayLabel(n.sentAt) !== 'Today');
  const unread = items.some((n) => !n.readAt);

  const header = (
    <Row justify="space-between" style={{ paddingTop: insets.top + 12, paddingHorizontal: 16, paddingBottom: 6 }}>
      <Row gap={10}>
        <BackButton fallback="/" label="Back to home" />
        <Txt v="h2" accessibilityRole="header">{t.notifications.title}</Txt>
      </Row>
      <Button title={t.notifications.markAll} variant="ghost" size="sm" disabled={!unread} onPress={() => markAll.mutate()} testID="mark-all" style={{ marginRight: -10 }} />
    </Row>
  );

  return (
    <Screen header={header} statusBar="dark" refreshing={q.isRefetching} onRefresh={() => q.refetch()} testID="notifications">
      {q.isPending ? <SkeletonList count={4} lines={2} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> :
        items.length === 0 ? <EmptyState icon="bell" title={t.notifications.emptyTitle} body={t.notifications.emptyBody} /> : (
          <>
            {today.length ? <Overline>{t.notifications.today}</Overline> : null}
            {today.map((n) => <Item key={n.id} n={n} onPress={() => open(n)} />)}
            {earlier.length ? <Overline style={{ marginTop: 4 }}>{t.notifications.earlier}</Overline> : null}
            {earlier.map((n) => <Item key={n.id} n={n} onPress={() => open(n)} />)}
          </>
        )}
    </Screen>
  );
}

function Item({ n, onPress }: { n: AppNotification; onPress: () => void }) {
  const unread = !n.readAt;
  // Container card: the notification body is one button, "Book follow-up" a separate sibling button.
  return (
    <Card elevated={unread} style={[{ gap: 8, borderRadius: 22 }, unread && { borderLeftWidth: 3, borderLeftColor: colors.blue }]} testID={`card-${n.id}`}>
      <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${unread ? 'Unread. ' : ''}${n.title}. ${n.body}`} testID={`notif-${n.id}`}
        style={({ pressed }) => [{ flexDirection: 'row', gap: 12 }, pressed && { opacity: 0.85 }]}>
        <TileIcon kind={iconFor(n.kind) as 'calendar'} />
        <View style={{ flex: 1, gap: 4 }}>
          <Row justify="space-between" gap={8} align="flex-start">
            <Txt v="body" w={800} style={{ flex: 1 }}>{n.title}</Txt>
            <Txt v="caption" w={700} c={colors.mutedSoft}>{fmtWhen(n.sentAt)}</Txt>
          </Row>
          <Txt v="small" w={500} c={colors.muted}>{n.body}</Txt>
        </View>
      </Pressable>
      {n.kind === 'follow_up_due' ? <Button title={t.notifications.bookFollowUp} variant="muted" size="sm" onPress={onPress} style={{ alignSelf: 'flex-start', marginLeft: 52 }} /> : null}
    </Card>
  );
}
