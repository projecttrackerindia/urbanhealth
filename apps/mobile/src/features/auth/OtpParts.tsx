import React from 'react';
import { View } from 'react-native';
import { Icon } from '@/components/Icon';
import { Txt } from '@/components/Txt';
import { config } from '@/lib/config';
import { colors } from '@/theme/tokens';
import { t } from '@/strings';

export function OtpStatus({ error, locked }: { error: string | null; locked: boolean }) {
  if (locked) {
    return (
      <View accessibilityRole="alert" testID="otp-locked" style={{ flexDirection: 'row', gap: 10, padding: 12, borderRadius: 16, backgroundColor: colors.redTint }}>
        <Icon name="shield" color={colors.red} />
        <View style={{ flex: 1 }}>
          <Txt v="bodyRegular" w={800} c={colors.red}>{t.otp.lockedTitle}</Txt>
          <Txt v="caption" c={colors.red}>{error ?? t.otp.lockedBody}</Txt>
        </View>
      </View>
    );
  }
  if (!error) return null;
  return <Txt v="small" c={colors.red} accessibilityRole="alert" testID="otp-error">{error}</Txt>;
}

export function OtpFooter() {
  return (
    <View style={{ gap: 6 }}>
      <Txt v="caption" c={colors.mutedSoft} align="center">{t.otp.validity}</Txt>
      {config.mock ? <Txt v="caption" w={800} c={colors.blue} align="center">{t.otp.testHint}</Txt> : null}
    </View>
  );
}
