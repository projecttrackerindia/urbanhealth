// Online/offline: NetInfo feeds TanStack Query's onlineManager (queries pause offline and refetch on reconnect).
import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { onlineManager } from '@tanstack/react-query';

let wired = false;
export function wireOnlineManager() {
  if (wired) return;
  wired = true;
  onlineManager.setEventListener((setOnline) =>
    NetInfo.addEventListener((s) => {
      // isInternetReachable is null while unknown; treat unknown as online.
      setOnline(!!s.isConnected && s.isInternetReachable !== false);
    }),
  );
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    window.addEventListener('online', () => onlineManager.setOnline(true));
    window.addEventListener('offline', () => onlineManager.setOnline(false));
  }
}

export function useIsOnline() {
  return useSyncExternalStore((cb) => onlineManager.subscribe(cb), () => onlineManager.isOnline(), () => true);
}
