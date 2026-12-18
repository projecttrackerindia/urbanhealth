import React from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { gradients, type GradientName } from '@/theme/tokens';

/** Design gradients. Radial ones from the mockups are rendered as a diagonal linear sweep. */
export function Gradient({ name, style, children, angle = 'diag', ...rest }: { name: GradientName; style?: StyleProp<ViewStyle>; children?: React.ReactNode; angle?: 'diag' | 'down' | 'right'; pointerEvents?: 'none' | 'auto' }) {
  const g = gradients[name];
  const [start, end] = angle === 'down' ? [{ x: 0.5, y: 0 }, { x: 0.5, y: 1 }] : angle === 'right' ? [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }] : [{ x: 0.1, y: 0 }, { x: 0.9, y: 1 }];
  return (
    <LinearGradient colors={g.colors as unknown as [string, string, ...string[]]} locations={g.locations as unknown as [number, number, ...number[]]} start={start} end={end} style={style} {...rest}>
      {children}
    </LinearGradient>
  );
}
