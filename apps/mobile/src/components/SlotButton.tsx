import { Pressable } from 'react-native';
import type { Slot } from '@/api/types';
import { fmtClock, fmtTime } from '@/lib/time';
import { colors, radius, shadows, TOUCH } from '@/theme/tokens';
import { Gradient } from './Gradient';
import { Txt } from './Txt';

/** Time slot button: struck through when taken, green gradient when selected (DoctorProfile mockup). */
/** `onPage`: white buttons for use directly on the page background (inside cards the grey fill is used). */
export function SlotButton({ s, selected, onPress, label, onPage }: { s: Slot; selected: boolean; onPress: () => void; label?: string; onPage?: boolean }) {
  const text = label ?? fmtClock(s.startsAt);
  const inner = <Txt v="small" w={selected ? 800 : 700} c={!s.available ? colors.faint : selected ? '#FFFFFF' : colors.navy} align="center" style={!s.available ? { textDecorationLine: 'line-through' } : undefined}>{text}</Txt>;
  return (
    <Pressable onPress={onPress} disabled={!s.available} accessibilityRole="button" accessibilityLabel={`${fmtTime(s.startsAt)}${s.available ? '' : ', booked'}`} accessibilityState={{ selected, disabled: !s.available }} testID={`slot-${s.startsAt}`}
      style={[{ width: (label ? '31.8%' : '23.5%'), minHeight: TOUCH, borderRadius: radius.sm, overflow: 'hidden', backgroundColor: !s.available ? colors.disabled : onPage ? colors.surface : colors.surfaceMuted, justifyContent: 'center' }, onPage && s.available && !selected ? shadows.soft : null]}>
      {selected ? <Gradient name="green" style={{ flex: 1, justifyContent: 'center' }}>{inner}</Gradient> : inner}
    </Pressable>
  );
}
