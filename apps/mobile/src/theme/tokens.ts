// Urban Health design tokens. Every colour, radius, shadow and font used by the app lives here.
// Source of truth: design/*.dc.html.
import { Platform, type ViewStyle } from 'react-native';

export const colors = {
  // Surfaces
  bg: '#EEF2FB',
  surface: '#FFFFFF',
  surfaceMuted: '#EEF2FB',
  surfaceSunk: '#E4EAF7',
  disabled: '#F2F4F8',
  divider: '#E9EDF6',
  border: '#DCE3F3',
  borderStrong: '#C9D4EE',
  borderBlue: '#C5D6FF',

  // Text
  navy: '#0A1638',
  navyDeep: '#0B1B4D',
  muted: '#4B587C',
  mutedSoft: '#5A6688',
  faint: '#8C95AB',
  onDark: '#FFFFFF',
  onDarkSoft: '#EEF3FF',
  onDarkMuted: '#C9D6F7',
  onDarkAccent: '#8FB0FF',

  // Brand blue
  blue: '#1F5BFF',
  blueDeep: '#0F3FE0',
  blueTint: '#E6EEFF',
  blueSoft: '#3D74FF',

  // Green
  green: '#1BA862',
  greenDeep: '#076B33',
  greenInk: '#075C2C',
  greenInkDeep: '#054A26',
  greenIcon: '#0B7A3C',
  greenTint: '#E2F8EC',
  greenLive: '#6FE3A5',

  // Orange
  orange: '#FF7A1A',
  orangeLight: '#FFB45C',
  orangeTint: '#FFEEDD',
  orangeTintSoft: '#FFF1E2',
  orangeInk: '#8A3D05',
  orangeInkSoft: '#7A3A0A',
  orangeInkDeep: '#4A2104',
  orangeIcon: '#B84406',

  // Purple (reports)
  purpleTint: '#EEEAFE',
  purple: '#534AB7',

  // Red
  red: '#A3241F',
  redBright: '#E5484D',
  redTint: '#FDECEC',

  whatsapp: '#25D366',
  scrim: 'rgba(10, 22, 56, 0.55)',
  glass: 'rgba(255, 255, 255, 0.16)',
  glassStrong: 'rgba(255, 255, 255, 0.14)',
  glassBorder: 'rgba(255, 255, 255, 0.3)',
} as const;

/** Gradients as [colors, locations]. Radial gradients from the design are approximated as linear ones. */
export const gradients = {
  header: { colors: ['#6C98FF', '#2460FF', '#0A2DBF'], locations: [0, 0.42, 1] },
  button: { colors: ['#3D74FF', '#0F3FE0'], locations: [0, 1] },
  green: { colors: ['#1BA862', '#076B33'], locations: [0, 1] },
  greenHeader: { colors: ['#45D08C', '#0E8F4C', '#054A26'], locations: [0, 0.45, 1] },
  orange: { colors: ['#FFB45C', '#FF7A1A'], locations: [0, 1] },
  orangeSoft: { colors: ['#FFF1E2', '#FFE0C2'], locations: [0, 1] },
  navy: { colors: ['#2A4FC9', '#0B1B4D', '#070F2E'], locations: [0, 0.55, 1] },
  video: { colors: ['#1C3FB5', '#0B1B4D', '#060D2B'], locations: [0, 0.6, 1] },
  forest: { colors: ['#1E7A4B', '#0A2E1C', '#06180F'], locations: [0, 0.55, 1] },
  danger: { colors: ['#E5484D', '#A3241F'], locations: [0, 1] },
} as const;
export type GradientName = keyof typeof gradients;

export const radius = { xs: 10, sm: 12, md: 14, lg: 16, xl: 20, xxl: 24, card: 22, sheet: 32, header: 36, pill: 999 } as const;
export const space = { xxs: 4, xs: 6, sm: 8, md: 10, lg: 12, xl: 14, xxl: 16, xxxl: 20, huge: 24 } as const;

/** Minimum touch target (contract §11). */
export const TOUCH = 44;

export const fonts = {
  medium: 'PlusJakartaSans_500Medium',
  semibold: 'PlusJakartaSans_600SemiBold',
  bold: 'PlusJakartaSans_700Bold',
  extrabold: 'PlusJakartaSans_800ExtraBold',
} as const;
export type Weight = 500 | 600 | 700 | 800;
export const fontFor = (w: Weight) => (w === 800 ? fonts.extrabold : w === 700 ? fonts.bold : w === 600 ? fonts.semibold : fonts.medium);

export const type = {
  hero: { size: 36, line: 38, weight: 800 as Weight, tracking: -1.2 },
  h1: { size: 30, line: 32, weight: 800 as Weight, tracking: -0.9 },
  h2: { size: 26, line: 30, weight: 800 as Weight, tracking: -0.7 },
  h3: { size: 22, line: 27, weight: 800 as Weight, tracking: -0.5 },
  title: { size: 17, line: 22, weight: 800 as Weight, tracking: 0 },
  cardTitle: { size: 16, line: 21, weight: 800 as Weight, tracking: 0 },
  body: { size: 15, line: 21, weight: 700 as Weight, tracking: 0 },
  bodyRegular: { size: 14, line: 20, weight: 600 as Weight, tracking: 0 },
  small: { size: 13, line: 18, weight: 600 as Weight, tracking: 0 },
  caption: { size: 12, line: 17, weight: 600 as Weight, tracking: 0 },
  overline: { size: 11, line: 14, weight: 800 as Weight, tracking: 1.5 },
} as const;
export type TypeName = keyof typeof type;

function shadow(y: number, blur: number, color: string, opacity: number, elevation: number): ViewStyle {
  return Platform.select<ViewStyle>({
    web: { boxShadow: `0 ${y}px ${blur}px -${Math.round(blur * 0.6)}px ${hexA(color, opacity)}` } as ViewStyle,
    default: { shadowColor: color, shadowOffset: { width: 0, height: y }, shadowOpacity: opacity, shadowRadius: blur / 2, elevation },
  })!;
}
function hexA(hex: string, a: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

export const shadows = {
  card: shadow(18, 30, '#0A1B5A', 0.16, 4),
  soft: shadow(1, 3, '#0A1B5A', 0.08, 1),
  tile: shadow(14, 24, '#0A1B5A', 0.18, 3),
  header: shadow(18, 36, '#0A2DBF', 0.35, 8),
  button: shadow(18, 28, '#0F3FE0', 0.45, 6),
  buttonGreen: shadow(18, 28, '#076B33', 0.45, 6),
  nav: shadow(20, 34, '#0A1B5A', 0.25, 10),
  navy: shadow(22, 34, '#070F2E', 0.45, 8),
} as const;

export const theme = { colors, gradients, radius, space, fonts, type, shadows, TOUCH };
export default theme;

/** Removes the browser focus ring on web text inputs that already show their own focus styling. */
export const noOutline = (Platform.OS === 'web' ? { outlineStyle: 'none' } : {}) as ViewStyle;
