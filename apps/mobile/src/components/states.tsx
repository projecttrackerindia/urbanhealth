import React, { useEffect, useRef } from 'react';
import { Animated, View, type DimensionValue, type StyleProp, type ViewStyle } from 'react-native';
import { colors, radius } from '@/theme/tokens';
import { t } from '@/strings';
import { ApiError } from '@/api/client';
import { useIsOnline } from '@/lib/net';
import { Icon, type IconName } from './Icon';
import { Txt } from './Txt';
import { Button, Card, Col } from './ui';

/** Pulsing placeholder block. */
export function Skeleton({ w = '100%', h = 16, r = 10, style }: { w?: DimensionValue; h?: number; r?: number; style?: StyleProp<ViewStyle> }) {
  const o = useRef(new Animated.Value(0.55)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(o, { toValue: 1, duration: 700, useNativeDriver: true }),
      Animated.timing(o, { toValue: 0.55, duration: 700, useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [o]);
  // Decorative: the surrounding LoadingRegion is what assistive tech announces.
  return <Animated.View aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[{ width: w, height: h, borderRadius: r, backgroundColor: '#DCE3F3', opacity: o }, style]} />;
}

/** Wraps any loading placeholder: announced as a busy progress bar (role=progressbar, aria-busy on web). */
export function LoadingRegion({ children, label = t.common.loading, style, testID = 'loading' }: { children: React.ReactNode; label?: string; style?: StyleProp<ViewStyle>; testID?: string }) {
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={label} accessibilityState={{ busy: true }} aria-busy testID={testID} style={style}>
      {children}
    </View>
  );
}

export function SkeletonCard({ lines = 3, avatar = true }: { lines?: number; avatar?: boolean }) {
  return (
    <Card elevated style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', gap: 12 }}>
        {avatar ? <Skeleton w={56} h={56} r={18} /> : null}
        <View style={{ flex: 1, gap: 8, justifyContent: 'center' }}>
          <Skeleton w="70%" h={16} />
          {Array.from({ length: lines - 1 }, (_, i) => <Skeleton key={i} w={`${50 - i * 10}%`} h={12} />)}
        </View>
      </View>
    </Card>
  );
}

/** Screen-level loading placeholder; announced to screen readers. */
export function SkeletonList({ count = 3, lines = 3, avatar = true }: { count?: number; lines?: number; avatar?: boolean }) {
  return (
    <LoadingRegion testID="skeleton" style={{ gap: 10 }}>
      {Array.from({ length: count }, (_, i) => <SkeletonCard key={i} lines={lines} avatar={avatar} />)}
    </LoadingRegion>
  );
}

export function EmptyState({ title, body, icon = 'calendar', action, onAction }: { title: string; body?: string; icon?: IconName; action?: string; onAction?: () => void }) {
  return (
    <Card style={{ alignItems: 'center', paddingVertical: 28, gap: 10 }} testID="empty-state">
      <View style={{ width: 60, height: 60, borderRadius: 22, backgroundColor: colors.blueTint, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={icon} color={colors.blue} size={26} />
      </View>
      <Txt v="title" align="center">{title}</Txt>
      {body ? <Txt v="small" c={colors.mutedSoft} align="center" style={{ maxWidth: 280 }}>{body}</Txt> : null}
      {action && onAction ? <Button title={action} size="sm" onPress={onAction} style={{ marginTop: 6 }} /> : null}
    </Card>
  );
}

export function errorMessage(e: unknown) {
  if (e instanceof ApiError) return e.isNetwork ? t.common.errorBody : e.message;
  return t.common.errorBody;
}

export function ErrorState({ error, onRetry, compact }: { error?: unknown; onRetry?: () => void; compact?: boolean }) {
  return (
    <Card tone="orange" style={{ gap: 10, alignItems: compact ? 'stretch' : 'center', paddingVertical: compact ? 14 : 24 }} testID="error-state">
      <Col gap={4} style={{ alignItems: compact ? 'flex-start' : 'center' }}>
        <Icon name="info" color={colors.orangeIcon} size={24} />
        <Txt v="cardTitle" c={colors.orangeInkDeep} align={compact ? 'left' : 'center'} accessibilityRole="alert">{t.common.errorTitle}</Txt>
        <Txt v="small" c={colors.orangeInkSoft} align={compact ? 'left' : 'center'}>{errorMessage(error)}</Txt>
      </Col>
      {onRetry ? <Button title={t.common.retry} size="sm" variant="white" icon="flip" onPress={onRetry} /> : null}
    </Card>
  );
}

/** Thin banner shown on every screen while offline. */
export function OfflineBanner() {
  const online = useIsOnline();
  if (online) return null;
  return (
    <View accessibilityRole="alert" accessibilityLiveRegion="polite" testID="offline-banner"
      style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, paddingHorizontal: 14, backgroundColor: colors.navy, borderRadius: radius.md, marginHorizontal: 14, marginTop: 6 }}>
      <Icon name="wifiOff" color="#FFFFFF" size={16} />
      <Txt v="caption" w={700} c="#FFFFFF">{t.common.offline}</Txt>
    </View>
  );
}

type QueryLike<T> = { data: T | undefined; isPending: boolean; isError: boolean; error: unknown; refetch: () => unknown };
/** Renders skeleton / error+retry / content for a TanStack query. */
export function QueryView<T>({ q, skeleton, children, isEmpty, empty }: { q: QueryLike<T>; skeleton?: React.ReactNode; children: (d: T) => React.ReactNode; isEmpty?: (d: T) => boolean; empty?: React.ReactNode }) {
  if (q.isPending) return <>{skeleton ?? <SkeletonList />}</>;
  if (q.isError || q.data === undefined) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (isEmpty?.(q.data)) return <>{empty}</>;
  return <>{children(q.data)}</>;
}
