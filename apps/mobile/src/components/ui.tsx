import React, { forwardRef } from 'react';
import { ActivityIndicator, Platform, Pressable, Switch, TextInput, View, type TextInputInstance, type PressableProps, type StyleProp, type TextInputProps, type ViewStyle } from 'react-native';
import { colors, fonts, radius, shadows, TOUCH } from '@/theme/tokens';
import { Gradient } from './Gradient';
import { Icon, type IconName } from './Icon';
import { Txt } from './Txt';

// ── Layout ──────────────────────────────────────────────────────────
export function Row({ gap = 8, align = 'center', justify, wrap, style, children }: { gap?: number; align?: ViewStyle['alignItems']; justify?: ViewStyle['justifyContent']; wrap?: boolean; style?: StyleProp<ViewStyle>; children?: React.ReactNode }) {
  return <View style={[{ flexDirection: 'row', alignItems: align, justifyContent: justify, gap, flexWrap: wrap ? 'wrap' : undefined }, style]}>{children}</View>;
}
export function Col({ gap = 8, style, children }: { gap?: number; style?: StyleProp<ViewStyle>; children?: React.ReactNode }) {
  return <View style={[{ gap }, style]}>{children}</View>;
}

type CardProps = { children?: React.ReactNode; style?: StyleProp<ViewStyle>; elevated?: boolean; tone?: 'white' | 'green' | 'orange' | 'blue' | 'muted'; onPress?: () => void; accessibilityLabel?: string; accessibilityHint?: string; testID?: string };
const toneBg = { white: colors.surface, green: colors.greenTint, orange: colors.orangeTintSoft, blue: colors.blueTint, muted: colors.surfaceMuted };
/** Soft white card with depth. `elevated` uses the deep card shadow from the mockups. */
export function Card({ children, style, elevated = false, tone = 'white', onPress, accessibilityLabel, accessibilityHint, testID }: CardProps) {
  const base: StyleProp<ViewStyle> = [
    { backgroundColor: toneBg[tone], borderRadius: radius.xxl, padding: 14 },
    tone === 'white' && (elevated ? shadows.card : shadows.soft),
    style,
  ];
  if (!onPress) return <View style={base} testID={testID}>{children}</View>;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityHint={accessibilityHint} testID={testID}
      style={({ pressed }) => [base, pressed && { opacity: 0.92, transform: [{ scale: 0.99 }] }]}>
      {children}
    </Pressable>
  );
}

// ── Buttons ─────────────────────────────────────────────────────────
export type ButtonVariant = 'primary' | 'green' | 'white' | 'muted' | 'danger' | 'dangerSoft' | 'ghost' | 'orange' | 'tint' | 'navy';
type ButtonProps = Omit<PressableProps, 'style' | 'children'> & {
  title: string; variant?: ButtonVariant; size?: 'lg' | 'md' | 'sm'; icon?: IconName; loading?: boolean; style?: StyleProp<ViewStyle>; full?: boolean; leading?: React.ReactNode;
};
const gradFor: Partial<Record<ButtonVariant, 'button' | 'green' | 'danger' | 'orange'>> = { primary: 'button', green: 'green', danger: 'danger', orange: 'orange' };
const fgFor: Record<ButtonVariant, string> = {
  primary: '#FFFFFF', green: '#FFFFFF', danger: '#FFFFFF', orange: colors.navy, white: colors.navy, muted: colors.navy, dangerSoft: colors.red, ghost: colors.blue, tint: colors.blueDeep, navy: '#FFFFFF',
};
const bgFor: Partial<Record<ButtonVariant, string>> = { white: colors.surface, muted: colors.surfaceMuted, dangerSoft: colors.surface, ghost: 'transparent', tint: colors.blueTint, navy: colors.navy };

export function Button({ title, variant = 'primary', size = 'lg', icon, loading, disabled, style, full, leading, ...rest }: ButtonProps) {
  const h = size === 'lg' ? 58 : size === 'md' ? 50 : TOUCH;
  const r = size === 'lg' ? radius.xl : size === 'md' ? 18 : radius.md;
  const fs = size === 'lg' ? 17 : size === 'md' ? 15 : 13;
  const g = gradFor[variant];
  const fg = fgFor[variant];
  const content = (
    <Row gap={10} justify="center" style={{ height: h, paddingHorizontal: size === 'sm' ? 14 : 20 }}>
      {loading ? <ActivityIndicator color={fg} /> : leading ?? (icon ? <Icon name={icon} color={fg} size={size === 'sm' ? 16 : 18} /> : null)}
      <Txt v="body" w={800} size={fs} c={fg} numberOfLines={1}>{title}</Txt>
    </Row>
  );
  const isDisabled = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={rest.accessibilityLabel ?? title} accessibilityState={{ disabled: !!isDisabled, busy: !!loading }} aria-busy={!!loading}
      disabled={isDisabled} {...rest}
      style={({ pressed }) => [
        { borderRadius: r, overflow: 'hidden', minHeight: TOUCH, alignSelf: full ? 'stretch' : undefined },
        !g && { backgroundColor: bgFor[variant] },
        variant === 'white' || variant === 'dangerSoft' ? shadows.soft : null,
        variant === 'primary' && size === 'lg' ? shadows.button : null,
        variant === 'green' && size === 'lg' ? shadows.buttonGreen : null,
        isDisabled && { opacity: 0.5 },
        pressed && { opacity: 0.88, transform: [{ scale: 0.985 }] },
        style,
      ]}
    >
      {g ? <Gradient name={g}>{content}</Gradient> : content}
    </Pressable>
  );
}

export function IconButton({ icon, label, onPress, variant = 'white', size = TOUCH, color, badge, testID }: { icon: IconName; label: string; onPress?: () => void; variant?: 'white' | 'glass' | 'muted' | 'green' | 'primary' | 'danger'; size?: number; color?: string; badge?: boolean; testID?: string }) {
  const bg = { white: colors.surface, glass: colors.glass, muted: colors.surfaceMuted, green: colors.green, primary: colors.blue, danger: colors.redBright }[variant];
  const fg = color ?? (variant === 'white' || variant === 'muted' ? colors.navy : '#FFFFFF');
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} testID={testID} hitSlop={4}
      style={({ pressed }) => [{ width: Math.max(size, TOUCH), height: Math.max(size, TOUCH), borderRadius: Math.max(size, TOUCH) / 2, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' },
        variant === 'glass' && { borderWidth: 1, borderColor: colors.glassBorder }, pressed && { opacity: 0.8 }]}>
      <Icon name={icon} color={fg} />
      {badge ? <View style={{ position: 'absolute', right: 10, top: 10, width: 8, height: 8, borderRadius: 4, backgroundColor: colors.orange }} /> : null}
    </Pressable>
  );
}

// ── Chips and toggles ───────────────────────────────────────────────
type ChipProps = { label: string; selected?: boolean; onPress?: () => void; tone?: 'light' | 'onDark' | 'navy' | 'green' | 'outline'; icon?: IconName; testID?: string; accessibilityLabel?: string; style?: StyleProp<ViewStyle> };
/** Pill used for filters, specialities, reasons. `onDark` matches chips on gradient headers. */
export function Chip({ label, selected, onPress, tone = 'light', icon, testID, accessibilityLabel, style }: ChipProps) {
  const sel = !!selected;
  const styles = {
    light: { bg: sel ? colors.navy : colors.surface, fg: sel ? '#FFFFFF' : colors.navy },
    onDark: { bg: sel ? colors.surface : colors.glass, fg: sel ? colors.navy : '#FFFFFF' },
    navy: { bg: sel ? colors.navy : colors.surfaceMuted, fg: sel ? '#FFFFFF' : colors.navy },
    green: { bg: sel ? colors.green : colors.surface, fg: sel ? '#FFFFFF' : colors.navy },
    outline: { bg: sel ? colors.blueTint : colors.surfaceMuted, fg: sel ? colors.blueDeep : colors.navy },
  }[tone];
  return (
    <Pressable onPress={onPress} testID={testID} accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label} accessibilityState={{ selected: sel }}
      style={({ pressed }) => [{ minHeight: TOUCH, paddingHorizontal: 14, borderRadius: radius.md, backgroundColor: styles.bg, flexDirection: 'row', alignItems: 'center', gap: 6 },
        tone === 'light' && !sel && shadows.soft, tone === 'outline' && sel && { borderWidth: 2, borderColor: colors.blue }, pressed && { opacity: 0.85 }, style]}>
      {icon ? <Icon name={icon} size={16} color={styles.fg} /> : null}
      <Txt v="small" w={sel ? 800 : 700} c={styles.fg}>{label}</Txt>
    </Pressable>
  );
}

/** Two- or three-way segmented control (Clinic/Video, Upcoming/Past/Cancelled). */
export function Segmented<T extends string>({ options, value, onChange, tone = 'light', testIDPrefix }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void; tone?: 'light' | 'onDark' | 'muted'; testIDPrefix?: string }) {
  const bg = tone === 'onDark' ? colors.glassStrong : tone === 'muted' ? colors.surfaceMuted : colors.surface;
  return (
    <View accessibilityRole="tablist" style={{ flexDirection: 'row', padding: 4, gap: 4, borderRadius: 18, backgroundColor: bg }}>
      {options.map((o) => {
        const sel = o.value === value;
        const useGrad = sel && tone === 'light';
        const fg = sel ? (useGrad ? '#FFFFFF' : colors.navy) : tone === 'onDark' ? '#FFFFFF' : colors.navy;
        const inner = <Txt v="bodyRegular" w={sel ? 800 : 700} c={fg} align="center">{o.label}</Txt>;
        return (
          <Pressable key={o.value} accessibilityRole="tab" accessibilityState={{ selected: sel }} accessibilityLabel={o.label} onPress={() => onChange(o.value)} testID={testIDPrefix ? `${testIDPrefix}-${o.value}` : undefined}
            style={[{ flex: 1, height: TOUCH, borderRadius: radius.md, overflow: 'hidden', justifyContent: 'center' }, sel && !useGrad && { backgroundColor: colors.surface }, sel && !useGrad && shadows.soft]}>
            {useGrad ? <Gradient name="button" style={{ flex: 1, justifyContent: 'center' }}>{inner}</Gradient> : inner}
          </Pressable>
        );
      })}
    </View>
  );
}

export function Toggle({ label, sub, value, onChange, testID }: { label: string; sub?: string; value: boolean; onChange: (v: boolean) => void; testID?: string }) {
  return (
    <Pressable onPress={() => onChange(!value)} accessibilityRole="switch" accessibilityState={{ checked: value }} accessibilityLabel={label} accessibilityHint={sub}
      style={{ minHeight: 58, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }} testID={testID}>
      <View style={{ flex: 1 }}>
        <Txt v="body">{label}</Txt>
        {sub ? <Txt v="caption" c={colors.mutedSoft}>{sub}</Txt> : null}
      </View>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: colors.blue, false: colors.borderStrong }} thumbColor="#FFFFFF" accessibilityElementsHidden importantForAccessibility="no" />
    </Pressable>
  );
}

// ── Labels ──────────────────────────────────────────────────────────
export function Overline({ children, c = colors.muted, style }: { children: React.ReactNode; c?: string; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ paddingHorizontal: 4 }, style]}><Txt v="overline" c={c} accessibilityRole="header">{typeof children === 'string' ? children.toUpperCase() : children}</Txt></View>;
}

export type BadgeTone = 'green' | 'blue' | 'orange' | 'red' | 'muted' | 'glass';
const badgeColors: Record<BadgeTone, [string, string]> = {
  green: [colors.greenTint, colors.greenInk], blue: [colors.blueTint, colors.blueDeep], orange: [colors.orangeTint, colors.orangeInk],
  red: [colors.redTint, colors.red], muted: [colors.surfaceMuted, colors.navy], glass: [colors.glass, '#FFFFFF'],
};
export function Badge({ label, tone = 'green', upper, style }: { label: string; tone?: BadgeTone; upper?: boolean; style?: StyleProp<ViewStyle> }) {
  const [bg, fg] = badgeColors[tone];
  return (
    <View style={[{ alignSelf: 'flex-start', paddingVertical: 5, paddingHorizontal: 10, borderRadius: radius.xs, backgroundColor: bg }, tone === 'glass' && { borderWidth: 1, borderColor: colors.glassBorder }, style]}>
      <Txt v={upper ? 'overline' : 'caption'} w={800} c={fg} style={upper ? { letterSpacing: 0.8 } : undefined}>{upper ? label.toUpperCase() : label}</Txt>
    </View>
  );
}

export const Divider = () => <View style={{ height: 1, backgroundColor: colors.divider }} />;

export function Avatar({ name, size = 44, tone = 'orange' }: { name: string; size?: number; tone?: 'orange' | 'blue' | 'white' | 'photo' }) {
  const initials = name.replace(/^(Dr\.?\s+)/i, '').split(/\s+/).filter(Boolean).slice(0, 2).map((s) => s[0]!.toUpperCase()).join('');
  const inner = <Txt v="small" w={800} size={size * 0.34} c={tone === 'blue' ? '#FFFFFF' : tone === 'white' ? colors.blueDeep : tone === 'photo' ? colors.muted : colors.navy}>{initials}</Txt>;
  const box: ViewStyle = { width: size, height: size, borderRadius: size / 2.6, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' };
  if (tone === 'orange') return <Gradient name="orange" style={box}>{inner}</Gradient>;
  if (tone === 'blue') return <Gradient name="button" style={box}>{inner}</Gradient>;
  return <View style={[box, { backgroundColor: tone === 'white' ? '#FFFFFF' : '#DCE6F5' }]} accessibilityElementsHidden>{inner}</View>;
}

// ── Inputs ──────────────────────────────────────────────────────────
type FieldProps = TextInputProps & { label: string; error?: string | null; right?: React.ReactNode; boxStyle?: StyleProp<ViewStyle>; tone?: 'muted' | 'white' };
export const Field = forwardRef<TextInputInstance, FieldProps>(function Field({ label, error, right, boxStyle, tone = 'muted', style, ...rest }, ref) {
  return (
    <View style={{ gap: 6 }}>
      <Txt v="caption" w={800} c={colors.muted}>{label}</Txt>
      <View style={[{ minHeight: 46, borderRadius: radius.md, backgroundColor: tone === 'muted' ? colors.surfaceMuted : colors.surface, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14 },
        tone === 'white' && shadows.soft, !!error && { borderWidth: 1.5, borderColor: colors.redBright }, boxStyle]}>
        <TextInput ref={ref} accessibilityLabel={label} placeholderTextColor={colors.faint}
          style={[{ flex: 1, minHeight: TOUCH, fontFamily: fonts.bold, fontSize: 15, color: colors.navy, paddingVertical: 10 }, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object), style]} {...rest} />
        {right}
      </View>
      {error ? <Txt v="caption" c={colors.red} accessibilityLiveRegion="polite" accessibilityRole="alert">{error}</Txt> : null}
    </View>
  );
});

/** Key/value line inside a summary card. */
export function KV({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return (
    <Row justify="space-between" gap={12}>
      <Txt v={strong ? 'cardTitle' : 'bodyRegular'} c={strong ? colors.navy : colors.muted}>{k}</Txt>
      <Txt v={strong ? 'cardTitle' : 'bodyRegular'} w={800} style={{ flexShrink: 1 }} align="right">{v}</Txt>
    </Row>
  );
}

/** Row inside a grouped list card (Profile). */
export function ListRow({ label, value, onPress, danger, last, icon }: { label: string; value?: string; onPress?: () => void; danger?: boolean; last?: boolean; icon?: IconName }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={value ? `${label}, ${value}` : label}
      style={({ pressed }) => [{ minHeight: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }, !last && { borderBottomWidth: 1, borderBottomColor: colors.divider }, pressed && { opacity: 0.7 }]}>
      <Row gap={10}>
        {icon ? <Icon name={icon} size={18} color={danger ? colors.red : colors.muted} /> : null}
        <Txt v="body" c={danger ? colors.red : colors.navy}>{label}</Txt>
      </Row>
      <Row gap={4}>
        {value ? <Txt v="small" w={700} c={colors.mutedSoft}>{value}</Txt> : null}
        <Icon name="chevron" size={16} color={danger ? colors.red : colors.mutedSoft} />
      </Row>
    </Pressable>
  );
}
