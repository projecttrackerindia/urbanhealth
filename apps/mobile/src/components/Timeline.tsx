import React from 'react';
import { View } from 'react-native';
import { colors } from '@/theme/tokens';
import type { TimelineStep } from '@/lib/bookingFlow';
import { Txt } from './Txt';

/** Vertical status timeline. Blue for doctor/diet, green for lab (mockups BookingDetail / LabTracking). */
export function Timeline({ steps, tone = 'blue', testID }: { steps: TimelineStep[]; tone?: 'blue' | 'green'; testID?: string }) {
  const accent = tone === 'green' ? colors.greenIcon : colors.blue;
  return (
    <View testID={testID} accessibilityRole="list">
      {steps.map((s, i) => {
        const last = i === steps.length - 1;
        const dot =
          s.state === 'done' ? { backgroundColor: accent } :
          s.state === 'current' ? { borderWidth: 5, borderColor: accent, backgroundColor: '#FFFFFF' } :
          s.state === 'failed' ? { backgroundColor: colors.redBright } :
          { borderWidth: 2, borderColor: colors.borderStrong };
        const label = `${s.label}${s.time ? `, ${s.time}` : ''}, ${s.state === 'done' ? 'done' : s.state === 'current' ? 'now' : s.state === 'failed' ? 'stopped' : 'next'}`;
        return (
          <View key={s.key} accessibilityLabel={label} style={{ flexDirection: 'row', gap: 12 }} testID={`step-${s.key}-${s.state}`}>
            <View style={{ alignItems: 'center', width: 22 }}>
              <View style={[{ width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center' }, dot]}>
                {s.state === 'done' ? <Txt v="caption" w={800} c="#FFFFFF" size={11}>✓</Txt> : s.state === 'failed' ? <Txt v="caption" w={800} c="#FFFFFF" size={11}>!</Txt> : null}
              </View>
              {!last ? <View style={{ width: 2, flex: 1, minHeight: 14, backgroundColor: s.state === 'done' ? accent : colors.borderStrong }} /> : null}
            </View>
            <View style={{ flex: 1, paddingBottom: last ? 0 : 12, marginTop: 1 }}>
              <Txt v="bodyRegular" w={s.state === 'current' || s.state === 'failed' ? 800 : 600} c={s.state === 'failed' ? colors.red : s.state === 'current' ? colors.navy : colors.muted}>
                {s.label}{s.time ? ` · ${s.time}` : ''}
              </Txt>
              {s.sub ? <Txt v="caption" c={colors.mutedSoft}>{s.sub}</Txt> : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}
