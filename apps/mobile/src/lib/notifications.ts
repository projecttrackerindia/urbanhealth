// Push notifications: permission + Expo push token → POST /devices, and tap → route.
import { useEffect } from 'react';
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { api } from '@/api';
import type { AppNotification } from '@/api/types';
import { routeFromLink } from './links';

if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: true }),
  });
}

export async function registerForPush(): Promise<string | null> {
  if (Platform.OS === 'web' || !Device.isDevice) return null;
  try {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('default', { name: 'Bookings', importance: Notifications.AndroidImportance.HIGH, lightColor: '#2460FF' });
    }
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') status = (await Notifications.requestPermissionsAsync()).status;
    if (status !== 'granted') return null;
    const projectId = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId ?? Constants.easConfig?.projectId;
    const { data } = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
    await api.devices.register({ expoToken: data, platform: Platform.OS });
    return data;
  } catch {
    // Expo Go on Android and projects without an EAS projectId can't get a push token. Not fatal.
    return null;
  }
}

function openFromData(data: unknown) {
  const route = routeFromLink(data as AppNotification['data']);
  if (route) router.push(route as never);
}

/** Routes notification taps (warm and cold start) once the user is signed in. */
export function useNotificationRouting(enabled: boolean) {
  useEffect(() => {
    if (!enabled || Platform.OS === 'web') return;
    let handled: string | null = null;
    const handle = (r: Notifications.NotificationResponse | null) => {
      if (!r || handled === r.notification.request.identifier) return;
      handled = r.notification.request.identifier;
      openFromData(r.notification.request.content.data);
    };
    Notifications.getLastNotificationResponseAsync().then(handle).catch(() => {});
    const sub = Notifications.addNotificationResponseReceivedListener(handle);
    registerForPush();
    return () => sub.remove();
  }, [enabled]);
}
