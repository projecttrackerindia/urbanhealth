import React from 'react';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, radius, shadows } from '@/theme/tokens';
import { Gradient } from './Gradient';
import { Txt } from './Txt';

type TabRoute = { key: string; name: string };
type Props = { state: { index: number; routes: TabRoute[] }; descriptors: Record<string, { options: { title?: string; tabBarAccessibilityLabel?: string } }>; navigation: { emit: (e: any) => any; navigate: (name: string) => void } };

/** Floating pill tab bar from the mockups (white pill, active tab in the blue gradient). */
export function TabBar({ state, descriptors, navigation }: Props) {
  const insets = useSafeAreaInsets();
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 16, paddingBottom: Math.max(insets.bottom, 12) + 6 }}>
      <View accessibilityRole="tablist" style={[{ flexDirection: 'row', padding: 6, gap: 4, borderRadius: 26, backgroundColor: colors.surface }, shadows.nav]}>
        {state.routes.map((route, index) => {
          const focused = state.index === index;
          const title = descriptors[route.key]?.options.title ?? route.name;
          const onPress = () => {
            const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
            if (!focused && !event.defaultPrevented) navigation.navigate(route.name);
          };
          const label = <Txt v="small" w={focused ? 800 : 700} c={focused ? '#FFFFFF' : colors.mutedSoft} align="center" numberOfLines={1}>{title}</Txt>;
          return (
            <Pressable key={route.key} onPress={onPress} accessibilityRole="tab" accessibilityState={{ selected: focused }} accessibilityLabel={title} testID={`tab-${route.name}`}
              style={{ flex: 1, minHeight: 48, borderRadius: radius.xl, overflow: 'hidden', justifyContent: 'center' }}>
              {focused ? <Gradient name="button" style={{ flex: 1, justifyContent: 'center' }}>{label}</Gradient> : label}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
