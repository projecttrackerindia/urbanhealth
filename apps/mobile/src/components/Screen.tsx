import React from 'react';
import { KeyboardAvoidingView, Platform, RefreshControl, ScrollView, View, type StyleProp, type ViewStyle } from 'react-native';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle } from 'react-native-svg';
import { colors, radius, shadows, type GradientName } from '@/theme/tokens';
import { t } from '@/strings';
import { Gradient } from './Gradient';
import { OfflineBanner } from './states';
import { IconButton } from './ui';
import { Txt } from './Txt';

type ScreenProps = {
  header?: React.ReactNode;
  children?: React.ReactNode;
  footer?: React.ReactNode;
  scroll?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  contentStyle?: StyleProp<ViewStyle>;
  /** Extra bottom space so content clears the floating tab bar. */
  tabBarSpace?: boolean;
  statusBar?: 'light' | 'dark';
  bg?: string;
  testID?: string;
};

/** Standard screen: gradient header + scrollable body with pull-to-refresh + optional sticky footer + offline banner. */
export function Screen({ header, children, footer, scroll = true, refreshing = false, onRefresh, contentStyle, tabBarSpace, statusBar = 'light', bg = colors.bg, testID }: ScreenProps) {
  const insets = useSafeAreaInsets();
  const body = (
    <View style={[{ padding: 14, gap: 10, flexGrow: 1 }, tabBarSpace && { paddingBottom: 124 + Math.max(insets.bottom, 12) }, !footer && !tabBarSpace && { paddingBottom: 24 + insets.bottom }, contentStyle]}>
      {children}
    </View>
  );
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} testID={testID}>
      <StatusBar style={statusBar} />
      {scroll ? (
        <ScrollView
          contentContainerStyle={{ flexGrow: 1 }}
          keyboardShouldPersistTaps="handled"
          refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.blue} colors={[colors.blue]} progressViewOffset={insets.top} /> : undefined}
        >
          {header}
          <OfflineBanner />
          {body}
        </ScrollView>
      ) : (
        <View style={{ flex: 1 }}>
          {header}
          <OfflineBanner />
          {body}
        </View>
      )}
      {footer ? <View style={{ paddingHorizontal: 14, paddingTop: 10, paddingBottom: 14 + insets.bottom, backgroundColor: bg }}>{footer}</View> : null}
    </KeyboardAvoidingView>
  );
}

/** Rounded gradient header from the mockups, with optional decorative rings. */
export function GradientHeader({ gradient = 'header', children, style, rings = false, round = radius.header }: { gradient?: GradientName; children?: React.ReactNode; style?: StyleProp<ViewStyle>; rings?: boolean; round?: number }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[shadows.header, { borderBottomLeftRadius: round, borderBottomRightRadius: round }]}>
      <Gradient name={gradient} style={[{ paddingTop: insets.top + 12, paddingHorizontal: 16, paddingBottom: 18, borderBottomLeftRadius: round, borderBottomRightRadius: round, overflow: 'hidden', gap: 12 }, style]}>
        {rings ? (
          <Svg width={200} height={200} viewBox="0 0 200 200" style={{ position: 'absolute', right: -50, top: -20 }} pointerEvents="none">
            <Circle cx={100} cy={100} r={90} fill="#FFFFFF" fillOpacity={0.07} />
            <Circle cx={100} cy={100} r={60} fill="none" stroke="#FFFFFF" strokeOpacity={0.2} strokeDasharray="2 7" />
          </Svg>
        ) : null}
        {children}
      </Gradient>
    </View>
  );
}

export function BackButton({ fallback = '/', label = t.common.back, variant = 'white' }: { fallback?: string; label?: string; variant?: 'white' | 'glass' }) {
  return (
    <IconButton icon="back" label={label} variant={variant} testID="back"
      onPress={() => (router.canGoBack() ? router.back() : router.replace(fallback as never))} />
  );
}

/** Gradient header with back button and a title, for sub-screens. */
export function TitleHeader({ title, subtitle, fallback = '/', gradient = 'header' }: { title: string; subtitle?: string; fallback?: string; gradient?: GradientName }) {
  return (
    <GradientHeader gradient={gradient} style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <BackButton fallback={fallback} />
        <View style={{ flex: 1 }}>
          <Txt v="h3" c="#FFFFFF" accessibilityRole="header">{title}</Txt>
          {subtitle ? <Txt v="small" c={colors.onDarkSoft}>{subtitle}</Txt> : null}
        </View>
      </View>
    </GradientHeader>
  );
}
