import { useEffect } from 'react';
import { View } from 'react-native';
import { create } from 'zustand';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, radius, shadows } from '@/theme/tokens';
import { Icon } from './Icon';
import { Txt } from './Txt';

type ToastState = { message: string | null; tone: 'success' | 'error'; key: number; show: (message: string, tone?: 'success' | 'error') => void; hide: () => void };
export const useToast = create<ToastState>((set) => ({
  message: null, tone: 'success', key: 0,
  show: (message, tone = 'success') => set((s) => ({ message, tone, key: s.key + 1 })),
  hide: () => set({ message: null }),
}));
export const toast = (message: string, tone: 'success' | 'error' = 'success') => useToast.getState().show(message, tone);

/** One toast at a time, above the tab bar; announced to screen readers. Mounted once in the root layout. */
export function ToastHost() {
  const { message, tone, key, hide } = useToast();
  const insets = useSafeAreaInsets();
  useEffect(() => {
    if (!message) return;
    const id = setTimeout(hide, 2800);
    return () => clearTimeout(id);
  }, [key, message, hide]);
  if (!message) return null;
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: 16, right: 16, bottom: insets.bottom + 104, alignItems: 'center' }}>
      <View accessibilityRole="alert" accessibilityLiveRegion="polite" testID="toast"
        style={[{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12, paddingHorizontal: 16, borderRadius: radius.xl, backgroundColor: colors.navy }, shadows.navy]}>
        <Icon name={tone === 'success' ? 'check' : 'info'} color={tone === 'success' ? colors.greenLive : colors.orangeLight} size={18} />
        <Txt v="small" w={700} c="#FFFFFF">{message}</Txt>
      </View>
    </View>
  );
}
