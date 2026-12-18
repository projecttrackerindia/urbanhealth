import React from 'react';
import { View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { colors } from '@/theme/tokens';

export type IconName =
  | 'back' | 'search' | 'bell' | 'calendar' | 'check' | 'chevron' | 'chevronDown' | 'video' | 'videoOff' | 'mic' | 'micOff' | 'phone' | 'phoneOff' | 'send' | 'plus'
  | 'edit' | 'trash' | 'download' | 'share' | 'clock' | 'info' | 'home' | 'user' | 'users' | 'file' | 'doctor' | 'flask' | 'leaf' | 'play' | 'pin'
  | 'whatsapp' | 'mail' | 'star' | 'wifiOff' | 'x' | 'filter' | 'shield' | 'card' | 'globe' | 'help' | 'logout' | 'list' | 'refund' | 'flip';

type Props = { name: IconName; size?: number; color?: string; strokeWidth?: number };

/** Line icons drawn to match the mockups (20x20 grid, round caps). */
export function Icon({ name, size = 20, color = colors.navy, strokeWidth = 2.2 }: Props) {
  const p = { stroke: color, strokeWidth, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, fill: 'none' };
  const body = (() => {
    switch (name) {
      case 'back': return <Path d="M16 10H4M9 5l-5 5 5 5" {...p} />;
      case 'search': return <><Circle cx={9} cy={9} r={6} {...p} /><Path d="M14 14l4 4" {...p} /></>;
      case 'bell': return <><Path d="M5 14V9a5 5 0 0 1 10 0v5l1.5 2h-13z" {...p} /><Path d="M8.5 18.5a1.8 1.8 0 0 0 3 0" {...p} /></>;
      case 'calendar': return <><Rect x={2.5} y={3.5} width={15} height={14} rx={3} {...p} /><Path d="M2.5 8h15M6.5 2v3M13.5 2v3" {...p} /></>;
      case 'check': return <Path d="M4 10.5l4 4 8-9" {...p} />;
      case 'chevron': return <Path d="M8 4l6 6-6 6" {...p} />;
      case 'chevronDown': return <Path d="M5 8l5 5 5-5" {...p} />;
      case 'video': return <><Rect x={2} y={5} width={11} height={10} rx={2.5} {...p} /><Path d="M13 9l5-3v8l-5-3" {...p} /></>;
      case 'videoOff': return <><Rect x={2} y={5} width={11} height={10} rx={2.5} {...p} /><Path d="M13 9l5-3v8l-5-3M2 2l16 16" {...p} /></>;
      case 'mic': return <><Rect x={7} y={2} width={6} height={10} rx={3} {...p} /><Path d="M4 9.5a6 6 0 0 0 12 0M10 15.5V18" {...p} /></>;
      case 'micOff': return <><Rect x={7} y={2} width={6} height={10} rx={3} {...p} /><Path d="M4 9.5a6 6 0 0 0 12 0M10 15.5V18M2 2l16 16" {...p} /></>;
      case 'phone': return <Path d="M4 3h3l1.5 4-2 1.5a10 10 0 0 0 5 5l1.5-2 4 1.5v3a2 2 0 0 1-2 2A15 15 0 0 1 2 5a2 2 0 0 1 2-2z" {...p} />;
      case 'phoneOff': return <Path d="M2.5 11.5c4.5-4 10.5-4 15 0l-1.5 2.5-3-1v-2.2a9 9 0 0 0-6 0V13l-3 1z" {...p} />;
      case 'send': return <Path d="M3 10h13M11 5l5 5-5 5" {...p} />;
      case 'plus': return <Path d="M10 4v12M4 10h12" {...p} />;
      case 'edit': return <Path d="M13 3l4 4-9 9H4v-4z" {...p} />;
      case 'trash': return <Path d="M3.5 5.5h13M8 5.5V3.5h4v2M5.5 5.5l1 11h7l1-11" {...p} />;
      case 'download': return <Path d="M10 3v10M5.5 8.5L10 13l4.5-4.5M3.5 16.5h13" {...p} />;
      case 'share': return <><Circle cx={15} cy={4.5} r={2.3} {...p} /><Circle cx={5} cy={10} r={2.3} {...p} /><Circle cx={15} cy={15.5} r={2.3} {...p} /><Path d="M7 9l6-3.2M7 11l6 3.3" {...p} /></>;
      case 'clock': return <><Circle cx={10} cy={10} r={7.5} {...p} /><Path d="M10 6v4l2.5 1.5" {...p} /></>;
      case 'info': return <><Circle cx={10} cy={10} r={8} {...p} /><Path d="M10 6v5M10 14v.5" {...p} /></>;
      case 'home': return <Path d="M3 9l7-6 7 6v8h-4.5v-5h-5v5H3z" {...p} />;
      case 'user': return <><Circle cx={10} cy={7} r={3.5} {...p} /><Path d="M3 18a7 6 0 0 1 14 0" {...p} /></>;
      case 'users': return <><Circle cx={7.5} cy={7} r={3} {...p} /><Path d="M2 17a5.5 5 0 0 1 11 0M13 4.5a3 3 0 0 1 0 5.5M15 12.5a5 5 0 0 1 3 4.5" {...p} /></>;
      case 'file': return <><Path d="M5 2.5h7l4 4v11H5z" {...p} /><Path d="M8 10h5M8 13.5h3.5" {...p} /></>;
      case 'doctor': return <><Path d="M5 3v5a4 4 0 0 0 8 0V3M9 12v1a4 4 0 0 0 8 0v-2" {...p} /><Circle cx={17} cy={9} r={1.6} {...p} /></>;
      case 'flask': return <Path d="M7.5 2.5h5M8.5 2.5v5L4 15.5a1.5 1.5 0 0 0 1.3 2h9.4a1.5 1.5 0 0 0 1.3-2l-4.5-8v-5M6 12.5h8" {...p} />;
      case 'leaf': return <><Path d="M4 16c0-7 4-12 13-12 0 9-5 13-12 13" {...p} /><Path d="M4 16l7-7" {...p} /></>;
      case 'play': return <Path d="M6 3.5l11 6.5-11 6.5z" fill={color} stroke="none" />;
      case 'pin': return <><Path d="M10 18s6-5.5 6-10a6 6 0 0 0-12 0c0 4.5 6 10 6 10z" {...p} /><Circle cx={10} cy={8} r={2.2} {...p} /></>;
      case 'whatsapp': return <><Path d="M3 17l1.2-3.6A7 7 0 1 1 7 16z" {...p} /><Path d="M7.5 7.5c.3 2.2 2.6 4.6 5 5l1-1.4-1.8-.8-.8.8c-.9-.4-1.6-1.1-2-2l.8-.8-.8-1.8z" fill={color} stroke="none" /></>;
      case 'mail': return <><Rect x={2.5} y={4.5} width={15} height={11} rx={2} {...p} /><Path d="M3 5.5l7 5 7-5" {...p} /></>;
      case 'star': return <Path d="M10 2.5l2.3 4.8 5.2.6-3.9 3.6 1 5.2L10 14.2l-4.6 2.5 1-5.2-3.9-3.6 5.2-.6z" fill={color} stroke="none" />;
      case 'wifiOff': return <Path d="M2 2l16 16M5 10a7 7 0 0 1 3-1.8M2 7a11 11 0 0 1 4-2.4M15 10a7 7 0 0 0-1.5-1M18 7a11 11 0 0 0-6.5-3M7.5 13a3.5 3.5 0 0 1 5 0M10 16.5v.01" {...p} />;
      case 'x': return <Path d="M5 5l10 10M15 5L5 15" {...p} />;
      case 'filter': return <Path d="M3 5h14M6 10h8M8.5 15h3" {...p} />;
      case 'shield': return <><Path d="M10 2.5l6 2.5v5c0 4-3 6.5-6 7.5-3-1-6-3.5-6-7.5V5z" {...p} /><Path d="M7.5 10l2 2 3-3.5" {...p} /></>;
      case 'card': return <><Rect x={2} y={4.5} width={16} height={11} rx={2.5} {...p} /><Path d="M2 8.5h16M5 12.5h3" {...p} /></>;
      case 'globe': return <><Circle cx={10} cy={10} r={7.5} {...p} /><Path d="M2.5 10h15M10 2.5c2.5 2.5 2.5 12.5 0 15M10 2.5c-2.5 2.5-2.5 12.5 0 15" {...p} /></>;
      case 'help': return <><Circle cx={10} cy={10} r={7.5} {...p} /><Path d="M7.8 7.8a2.3 2.3 0 1 1 3.2 2.1c-.6.3-1 .8-1 1.4v.5M10 14.5v.01" {...p} /></>;
      case 'logout': return <Path d="M8 3.5H4.5v13H8M12 6.5l3.5 3.5-3.5 3.5M15.5 10H8" {...p} />;
      case 'list': return <Path d="M7 5h10M7 10h10M7 15h10M3 5h.01M3 10h.01M3 15h.01" {...p} />;
      case 'refund': return <><Path d="M3 7h14v10H3zM3 11h14" {...p} /><Path d="M9 3L6 6l3 3" {...p} /></>;
      case 'flip': return <Path d="M4 8a6 6 0 0 1 11-2l1.5-1.5V9H12l1.6-1.6A4 4 0 0 0 6 8M16 12a6 6 0 0 1-11 2L3.5 15.5V11H8l-1.6 1.6A4 4 0 0 0 14 12" {...p} />;
    }
  })();
  return (
    <Svg width={size} height={size} viewBox="0 0 20 20" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {body}
    </Svg>
  );
}

/** Tile icons used on Home and Notifications (40x40 tinted rounded squares). */
export function TileIcon({ kind, size = 40 }: { kind: 'doctor' | 'lab' | 'diet' | 'reports' | 'calendar' | 'clock' | 'refund' | 'file'; size?: number }) {
  const m = {
    doctor: { bg: colors.blueTint, fg: colors.blue, icon: 'doctor' },
    lab: { bg: colors.greenTint, fg: colors.greenIcon, icon: 'flask' },
    diet: { bg: colors.orangeTint, fg: '#C2560A', icon: 'leaf' },
    reports: { bg: colors.purpleTint, fg: colors.purple, icon: 'file' },
    calendar: { bg: colors.blueTint, fg: colors.blue, icon: 'calendar' },
    clock: { bg: colors.blueTint, fg: colors.blue, icon: 'clock' },
    refund: { bg: colors.orangeTint, fg: '#C2560A', icon: 'refund' },
    file: { bg: colors.greenTint, fg: colors.greenIcon, icon: 'file' },
  }[kind] as { bg: string; fg: string; icon: IconName };
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.35, backgroundColor: m.bg, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name={m.icon} color={m.fg} size={size * 0.5} />
      {kind === 'doctor' ? <View style={{ position: 'absolute', right: size * 0.18, top: size * 0.45, width: 6, height: 6, borderRadius: 3, backgroundColor: colors.orange }} /> : null}
    </View>
  );
}
