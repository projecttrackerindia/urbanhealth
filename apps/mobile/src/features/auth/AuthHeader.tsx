import React from 'react';
import { View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { BackButton, GradientHeader } from '@/components/Screen';
import { Txt } from '@/components/Txt';
import { colors } from '@/theme/tokens';

/** Blue rounded header used on sign-in and OTP screens, with the WhatsApp or mail illustration. */
export function AuthHeader({ title, subtitle, art, back = true, backTo = '/welcome' }: { title: string; subtitle?: string; art?: 'whatsapp' | 'mail'; back?: boolean; backTo?: string }) {
  return (
    <GradientHeader style={{ paddingHorizontal: 20, paddingBottom: 26, gap: 14 }}>
      {art ? (
        <Svg width={150} height={150} viewBox="0 0 150 150" style={{ position: 'absolute', right: -10, bottom: -20 }} pointerEvents="none">
          <Circle cx={75} cy={75} r={70} fill="#FFFFFF" fillOpacity={0.08} />
          {art === 'whatsapp' ? (
            <>
              <Circle cx={75} cy={75} r={42} fill={colors.whatsapp} />
              <Path d="M57 94l3-9a20 20 0 1 1 7 7z" fill="none" stroke="#FFFFFF" strokeWidth={4} strokeLinejoin="round" />
              <Circle cx={118} cy={40} r={15} fill="#FFFFFF" />
              <Path d="M112 40l4 4 8-8" fill="none" stroke={colors.greenIcon} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
            </>
          ) : (
            <>
              <Rect x={33} y={48} width={84} height={60} rx={12} fill="#FFFFFF" />
              <Path d="M37 54l38 28 38-28" fill="none" stroke={colors.blue} strokeWidth={5} strokeLinecap="round" strokeLinejoin="round" />
              <Circle cx={118} cy={44} r={15} fill={colors.orange} />
              <Path d="M118 37v8M118 49v1" stroke="#FFFFFF" strokeWidth={3} strokeLinecap="round" />
            </>
          )}
        </Svg>
      ) : null}
      {back ? <BackButton fallback={backTo} /> : null}
      <View style={{ maxWidth: art ? 230 : undefined, gap: 10 }}>
        <Txt v="h1" c="#FFFFFF" accessibilityRole="header">{title}</Txt>
        {subtitle ? <Txt v="bodyRegular" w={500} c={colors.onDarkSoft}>{subtitle}</Txt> : null}
      </View>
    </GradientHeader>
  );
}
