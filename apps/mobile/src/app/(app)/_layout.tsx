import { Stack } from 'expo-router';
import { colors } from '@/theme/tokens';

export const unstable_settings = { initialRouteName: '(tabs)' };

export default function AppLayout() {
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="booking/[id]/cancel" options={{ presentation: 'transparentModal', animation: 'fade', contentStyle: { backgroundColor: 'transparent' } }} />
      <Stack.Screen name="book/confirmed" options={{ gestureEnabled: false }} />
    </Stack>
  );
}
