import { Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { useHome, useNearbyHospitals } from '@/api/hooks';
import type { BookingSummary } from '@/api/types';
import { Gradient } from '@/components/Gradient';
import { Icon, TileIcon } from '@/components/Icon';
import { GradientHeader, Screen } from '@/components/Screen';
import { ErrorState, LoadingRegion, Skeleton } from '@/components/states';
import { Txt } from '@/components/Txt';
import { Card, Chip, IconButton, Overline, Row } from '@/components/ui';
import { modeLabel } from '@/lib/bookingFlow';
import { fmtTime, istParts, monthShort, relativeDayLabel } from '@/lib/time';
import { colors, radius, shadows } from '@/theme/tokens';
import { t } from '@/strings';

function greeting() {
  const h = istParts(new Date()).hh;
  return h < 12 ? t.home.morning : h < 17 ? t.home.afternoon : t.home.evening;
}

export default function Home() {
  const home = useHome();
  const hospitals = useNearbyHospitals();
  const d = home.data;
  const first = d?.greetingName?.split(' ')[0] ?? '';

  const header = (
    <GradientHeader rings style={{ paddingBottom: 20, gap: 14 }}>
      <Row justify="space-between">
        <View>
          <Txt v="small" c={colors.onDarkSoft}>{greeting()}</Txt>
          {d ? <Txt v="h3" c="#FFFFFF" accessibilityRole="header">{first}</Txt> : <Skeleton w={120} h={24} style={{ opacity: 0.4 }} />}
        </View>
        <IconButton icon="bell" label={`${t.home.notifications}${d?.unreadNotifications ? `, ${d.unreadNotifications} unread` : ''}`} variant="glass" badge={!!d?.unreadNotifications} onPress={() => router.push('/notifications')} testID="bell" />
      </Row>
      <Pressable onPress={() => router.push('/search')} accessibilityRole="search" accessibilityLabel={t.home.search} testID="home-search"
        style={[{ height: 54, paddingHorizontal: 16, borderRadius: 18, backgroundColor: '#FFFFFF', flexDirection: 'row', alignItems: 'center', gap: 10 }, shadows.navy]}>
        <Icon name="search" color={colors.mutedSoft} />
        <Txt v="body" w={500} c={colors.faint}>{t.home.search}</Txt>
      </Pressable>
    </GradientHeader>
  );

  const tiles = [
    { kind: 'doctor' as const, label: t.home.doctors, go: () => router.push({ pathname: '/search', params: { type: 'doctor' } }) },
    { kind: 'lab' as const, label: t.home.labs, go: () => router.push('/lab') },
    { kind: 'diet' as const, label: t.home.dietitian, go: () => router.push('/diet') },
    { kind: 'reports' as const, label: t.home.reports, go: () => router.push('/reports') },
  ];

  return (
    <Screen header={header} tabBarSpace refreshing={home.isRefetching} onRefresh={() => home.refetch()} testID="home">
      <Row gap={8}>
        {tiles.map((tile) => (
          <Pressable key={tile.kind} onPress={tile.go} accessibilityRole="button" accessibilityLabel={tile.label} testID={`tile-${tile.kind}`}
            style={({ pressed }) => [{ flex: 1, paddingVertical: 12, paddingHorizontal: 4, borderRadius: radius.xl, backgroundColor: '#FFFFFF', alignItems: 'center', gap: 7 }, shadows.tile, pressed && { transform: [{ scale: 0.97 }] }]}>
            <TileIcon kind={tile.kind} size={38} />
            <Txt v="caption" w={800} align="center" numberOfLines={1}>{tile.label}</Txt>
          </Pressable>
        ))}
      </Row>

      {home.isPending ? (
        <LoadingRegion style={{ gap: 10 }} testID="skeleton">
          <Skeleton h={140} r={26} />
          <Skeleton h={18} w="40%" />
          <Row gap={8} wrap>{[80, 90, 70, 60, 70].map((w, i) => <Skeleton key={i} w={w} h={40} r={14} />)}</Row>
        </LoadingRegion>
      ) : home.isError || !d ? (
        <ErrorState error={home.error} onRetry={() => home.refetch()} />
      ) : (
        <>
          {d.upcoming ? <UpcomingCard b={d.upcoming} /> : (
            <Card elevated onPress={() => router.push({ pathname: '/search', params: { type: 'doctor' } })} accessibilityLabel={t.home.noUpcoming} style={{ gap: 4 }}>
              <Txt v="cardTitle">{t.home.noUpcoming}</Txt>
              <Txt v="small" c={colors.mutedSoft}>{t.home.noUpcomingSub}</Txt>
            </Card>
          )}

          <View style={{ gap: 8 }}>
            <Overline>{t.home.specialities}</Overline>
            <Row wrap gap={8}>
              {d.specialties.map((s) => (
                <Chip key={s.id} label={s.name} onPress={() => router.push({ pathname: '/search', params: { type: 'doctor', specialty: s.slug } })} testID={`spec-${s.slug}`} />
              ))}
            </Row>
          </View>

          <Card elevated onPress={() => router.push('/diet')} accessibilityLabel={`${t.home.dietTitle}. ${d.dietCard.hasPreferences ? t.home.dietHas : t.home.dietNew}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <TileIcon kind="diet" />
            <View style={{ flex: 1 }}>
              <Txt v="cardTitle">{t.home.dietTitle}</Txt>
              <Txt v="caption" c={colors.mutedSoft}>{d.dietCard.hasPreferences ? t.home.dietHas : t.home.dietNew}</Txt>
            </View>
            <Icon name="chevron" color={colors.mutedSoft} size={18} />
          </Card>

          {hospitals.data?.length ? <View style={{ gap: 8 }}>
            <Overline>{t.home.hospitals}</Overline>
            <Row gap={10} wrap align="stretch">
              {hospitals.data.map((h) => (
                <Card key={h.id} onPress={() => router.push({ pathname: '/search', params: { q: h.name, type: h.type === 'lab' ? 'lab' : 'doctor' } })} accessibilityLabel={h.name}
                  style={[{ width: '48.5%', borderRadius: radius.xl, padding: 12, gap: 4 }, shadows.tile]}>
                  <Txt v="bodyRegular" w={800} numberOfLines={2}>{h.name}</Txt>
                  <Txt v="caption" c={colors.mutedSoft}>
                    {[h.distanceKm ? `${h.distanceKm} km` : null, h.type === 'lab' ? 'Lab' : `${h.doctorCount} doctors`, h.hasLab && h.type !== 'lab' ? 'lab on site' : null].filter(Boolean).join(' · ')}
                  </Txt>
                </Card>
              ))}
            </Row>
          </View> : null}
        </>
      )}
    </Screen>
  );
}

function UpcomingCard({ b }: { b: BookingSummary }) {
  const rel = relativeDayLabel(b.startsAt).toUpperCase();
  const hint = b.type === 'lab' ? (b.fastingHours ? t.home.fastHint(b.fastingHours) : modeLabel(b)) : b.mode === 'video' ? t.home.joinVideo : t.home.arriveEarly;
  return (
    <Pressable onPress={() => router.push(`/booking/${b.id}`)} accessibilityRole="button" accessibilityLabel={`${t.home.upcoming}: ${b.title}, ${relativeDayLabel(b.startsAt)} ${fmtTime(b.startsAt)}`} testID="upcoming-card"
      style={({ pressed }) => [{ borderRadius: 26 }, shadows.navy, pressed && { opacity: 0.95 }]}>
      <Gradient name="navy" style={{ padding: 16, borderRadius: 26, gap: 10, overflow: 'hidden' }}>
        <Txt v="overline" c={colors.onDarkAccent}>{`${t.home.upcoming.toUpperCase()} · ${rel}`}</Txt>
        <Row justify="space-between" gap={12} align="center">
          <View style={{ flex: 1, gap: 2 }}>
            <Txt v="title" c="#FFFFFF" numberOfLines={2}>{b.title}</Txt>
            <Txt v="small" c={colors.onDarkMuted} numberOfLines={2}>{fmtTime(b.startsAt)} · {b.subtitle} · {modeLabel(b).toLowerCase()}</Txt>
          </View>
          <View style={{ paddingVertical: 10, paddingHorizontal: 12, borderRadius: 16, backgroundColor: '#FFFFFF', alignItems: 'center' }}>
            <Txt v="title" size={18} c={colors.navy}>{String(istParts(b.startsAt).d)}</Txt>
            <Txt v="overline" c={colors.navy} style={{ letterSpacing: 0 }}>{monthShort(b.startsAt).toUpperCase()}</Txt>
          </View>
        </Row>
        <View style={{ paddingVertical: 9, paddingHorizontal: 12, borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.12)' }}>
          <Txt v="caption" w={700} c="#FFFFFF">{hint}</Txt>
        </View>
      </Gradient>
    </Pressable>
  );
}
