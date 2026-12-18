import React from 'react';
import { Text, type TextProps, type TextStyle } from 'react-native';
import { colors, fontFor, type as typeScale, type TypeName, type Weight } from '@/theme/tokens';

export type TxtProps = TextProps & { v?: TypeName; w?: Weight; c?: string; align?: TextStyle['textAlign']; size?: number; upper?: boolean };

/** All text in the app goes through Txt so the Plus Jakarta Sans weights map to the right font files. */
export function Txt({ v = 'bodyRegular', w, c = colors.navy, align, size, upper, style, children, ...rest }: TxtProps) {
  const s = typeScale[v];
  const weight = w ?? s.weight;
  return (
    <Text
      {...rest}
      style={[
        { fontFamily: fontFor(weight), fontSize: size ?? s.size, lineHeight: size ? Math.round(size * 1.35) : s.line, letterSpacing: s.tracking, color: c, textAlign: align },
        upper && { textTransform: 'uppercase' },
        style,
      ]}
    >
      {children}
    </Text>
  );
}
