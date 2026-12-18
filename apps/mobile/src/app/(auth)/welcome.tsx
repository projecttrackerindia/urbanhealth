import React from 'react';
import { Linking, Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { Gradient } from '@/components/Gradient';
import { Icon, type IconName } from '@/components/Icon';
import { Txt } from '@/components/Txt';
import { colors, shadows } from '@/theme/tokens';
import { t } from '@/strings';

const points: { icon: IconName; color: string; label: string }[] = [
  { icon: 'doctor', color: colors.blue, label: t.welcome.point1 },
  { icon: 'flask', color: colors.greenIcon, label: t.welcome.point2 },
  { icon: 'leaf', color: '#C2560A', label: t.welcome.point3 },
];

export default function Welcome() {
  const insets = useSafeAreaInsets();
  return (
    <Gradient name="header" style={{ flex: 1, paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24, paddingHorizontal: 24, gap: 24 }}>
      <StatusBar style="light" />
      <Svg width={390} height={420} viewBox="0 0 390 420" style={{ position: 'absolute', left: 0, top: insets.top + 40, alignSelf: 'center' }} pointerEvents="none">
        <Circle cx={195} cy={210} r={150} fill="#FFFFFF" fillOpacity={0.06} />
        <Circle cx={195} cy={210} r={112} fill="none" stroke="#FFFFFF" strokeOpacity={0.2} />
        <Circle cx={195} cy={210} r={80} fill="none" stroke="#FFFFFF" strokeOpacity={0.24} strokeDasharray="2 7" />
        <Rect x={147} y={162} width={96} height={96} rx={30} fill="#FFFFFF" />
        <Path d="M195 184v52M169 210h52" stroke={colors.blue} strokeWidth={13} strokeLinecap="round" />
        <Circle cx={292} cy={128} r={8} fill={colors.orangeLight} />
        <Circle cx={96} cy={300} r={6} fill="#FFFFFF" fillOpacity={0.85} />
        <Path d="M304 296v14M297 303h14" stroke="#FFFFFF" strokeWidth={3} strokeLinecap="round" strokeOpacity={0.8} />
      </Svg>
      <Txt v="title" size={18} c="#FFFFFF">{t.appName}</Txt>
      <View style={{ flex: 1 }} />
      <View style={{ gap: 12 }}>
        <Txt v="hero" c="#FFFFFF" accessibilityRole="header">{t.welcome.title}</Txt>
        <Txt v="body" w={500} c={colors.onDarkSoft}>{t.welcome.subtitle}</Txt>
      </View>
      <View style={{ paddingVertical: 6, paddingHorizontal: 16, borderRadius: 24, backgroundColor: 'rgba(255,255,255,0.12)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.24)' }}>
        {points.map((p, i) => (
          <View key={p.label} style={{ paddingVertical: 12, flexDirection: 'row', alignItems: 'center', gap: 12, borderBottomWidth: i < 2 ? 1 : 0, borderBottomColor: 'rgba(255,255,255,0.18)' }}>
            <View style={{ width: 36, height: 36, borderRadius: 12, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' }}>
              <Icon name={p.icon} color={p.color} size={18} />
            </View>
            <Txt v="body" c="#FFFFFF" style={{ flex: 1 }}>{p.label}</Txt>
          </View>
        ))}
      </View>
      <Pressable onPress={() => router.push('/sign-in')} accessibilityRole="button" accessibilityLabel={t.welcome.cta} testID="get-started"
        style={({ pressed }) => [{ height: 58, borderRadius: 22, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' }, shadows.navy, pressed && { opacity: 0.9 }]}>
        <Txt v="title" c={colors.navy}>{t.welcome.cta}</Txt>
      </Pressable>
      <Txt v="caption" c={colors.onDarkSoft} align="center">
        {t.welcome.legalPrefix}{' '}
        <Txt v="caption" w={800} c="#FFFFFF" accessibilityRole="link" onPress={() => Linking.openURL('https://urbanhealth.in/terms')} style={{ textDecorationLine: 'underline' }}>{t.common.terms}</Txt>
        {` ${t.welcome.and} `}
        <Txt v="caption" w={800} c="#FFFFFF" accessibilityRole="link" onPress={() => Linking.openURL('https://urbanhealth.in/privacy')} style={{ textDecorationLine: 'underline' }}>{t.common.privacy}</Txt>.
      </Txt>
    </Gradient>
  );
}
