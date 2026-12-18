import React, { useEffect } from 'react';
import { View } from 'react-native';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { QueryClientProvider } from '@tanstack/react-query';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useFonts, PlusJakartaSans_500Medium, PlusJakartaSans_600SemiBold, PlusJakartaSans_700Bold, PlusJakartaSans_800ExtraBold } from '@expo-google-fonts/plus-jakarta-sans';
import { useAuth } from '@/auth/store';
import { ToastHost } from '@/components/Toast';
import { queryClient } from '@/lib/queryClient';
import { wireOnlineManager } from '@/lib/net';
import { useNotificationRouting } from '@/lib/notifications';
import { colors } from '@/theme/tokens';

SplashScreen.preventAutoHideAsync().catch(() => {});
wireOnlineManager();

// Clear cached data when the session ends (logout, refresh failure, account deletion).
useAuth.subscribe((s, prev) => {
  if (prev.status === 'signedIn' && s.status === 'signedOut') queryClient.clear();
});

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({ PlusJakartaSans_500Medium, PlusJakartaSans_600SemiBold, PlusJakartaSans_700Bold, PlusJakartaSans_800ExtraBold });
  const status = useAuth((s) => s.status);
  const needsProfile = useAuth((s) => s.needsProfile);
  const ready = (fontsLoaded || !!fontError) && status !== 'loading';

  useEffect(() => { useAuth.getState().hydrate(); }, []);
  useEffect(() => { if (ready) SplashScreen.hideAsync().catch(() => {}); }, [ready]);
  useNotificationRouting(status === 'signedIn' && !needsProfile);

  if (!ready) return <View style={{ flex: 1, backgroundColor: colors.bg }} />;
  const signedIn = status === 'signedIn';
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
          <Stack.Protected guard={!signedIn}>
            <Stack.Screen name="(auth)" />
          </Stack.Protected>
          <Stack.Protected guard={signedIn && needsProfile}>
            <Stack.Screen name="profile-setup" />
          </Stack.Protected>
          <Stack.Protected guard={signedIn && !needsProfile}>
            <Stack.Screen name="(app)" />
          </Stack.Protected>
        </Stack>
        <ToastHost />
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}
