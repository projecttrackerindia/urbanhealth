import React, { forwardRef, useImperativeHandle, useRef, useState } from 'react';
import { Platform, TextInput, View, type TextInputInstance, type TextInputKeyPressEvent } from 'react-native';
import { colors, fonts } from '@/theme/tokens';
import { t } from '@/strings';

export const OTP_LENGTH = 6;

/** Pure helper: apply text typed or pasted into cell `index` to the current code. Exported for tests. */
export function applyOtpInput(code: string, index: number, text: string, length = OTP_LENGTH): { code: string; focus: number } {
  const cells = Array.from({ length }, (_, i) => code[i] ?? '');
  let digits = text.replace(/\D/g, '');
  const current = cells[index];
  // Typing over a filled cell: the input holds "old+new", keep only the new digit.
  if (current && digits.length === 2 && digits[0] === current) digits = digits[1];
  if (digits.length === 0) {
    cells[index] = '';
    return { code: cells.join('').slice(0, length), focus: index };
  }
  if (digits.length === 1) {
    cells[index] = digits;
    return { code: trimJoin(cells), focus: Math.min(index + 1, length - 1) };
  }
  // Paste / SMS autofill: a full code always fills from the first box, a partial one from here.
  const start = digits.length >= length ? 0 : index;
  for (let i = 0; i < digits.length && start + i < length; i++) cells[start + i] = digits[i];
  const filledTo = Math.min(start + digits.length, length) - 1;
  return { code: trimJoin(cells), focus: Math.min(filledTo + 1, length - 1) };
}
// Keep codes contiguous: digits after a gap are dropped so "12_4" can't be submitted.
function trimJoin(cells: string[]) {
  let out = '';
  for (const c of cells) { if (!c) break; out += c; }
  return out;
}

export type OtpInputHandle = { focus: (i?: number) => void; clear: () => void };
type Props = {
  value: string;
  onChange: (code: string) => void;
  onComplete?: (code: string) => void;
  error?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  testIDPrefix?: string;
};

export const OtpInput = forwardRef<OtpInputHandle, Props>(function OtpInput({ value, onChange, onComplete, error, disabled, autoFocus = true, testIDPrefix = 'otp' }, ref) {
  const inputs = useRef<(TextInputInstance | null)[]>([]);
  const [focused, setFocused] = useState<number>(autoFocus ? 0 : -1);

  useImperativeHandle(ref, () => ({
    focus: (i = Math.min(value.length, OTP_LENGTH - 1)) => inputs.current[i]?.focus(),
    clear: () => { onChange(''); inputs.current[0]?.focus(); },
  }));

  const handleChange = (index: number, text: string) => {
    // Fill earlier empty boxes first so the code never has gaps.
    const target = Math.min(index, value.length);
    const res = applyOtpInput(value, target, text);
    onChange(res.code);
    if (res.code.length === OTP_LENGTH) {
      inputs.current[OTP_LENGTH - 1]?.blur();
      onComplete?.(res.code);
    } else {
      inputs.current[res.focus]?.focus();
    }
  };

  const handleKey = (index: number, e: TextInputKeyPressEvent) => {
    if (e.nativeEvent.key !== 'Backspace') return;
    if (!value[index] && index > 0) {
      onChange(value.slice(0, index - 1));
      inputs.current[index - 1]?.focus();
    }
  };

  return (
    <View style={{ flexDirection: 'row', gap: 8 }} accessibilityRole="none">
      {Array.from({ length: OTP_LENGTH }, (_, i) => {
        const filled = !!value[i];
        const isFocused = focused === i;
        return (
          <TextInput
            key={i}
            ref={(r) => { inputs.current[i] = r; }}
            testID={`${testIDPrefix}-${i}`}
            accessibilityLabel={t.otp.digit(i + 1)}
            value={value[i] ?? ''}
            onChangeText={(txt) => handleChange(i, txt)}
            onKeyPress={(e) => handleKey(i, e)}
            onFocus={() => setFocused(i)}
            onBlur={() => setFocused((f) => (f === i ? -1 : f))}
            keyboardType="number-pad"
            inputMode="numeric"
            textContentType={i === 0 ? 'oneTimeCode' : 'none'}
            autoComplete={i === 0 ? 'sms-otp' : 'off'}
            autoFocus={autoFocus && i === 0}
            editable={!disabled}
            selectTextOnFocus
            caretHidden
            style={{
              flex: 1, maxWidth: 52, height: 60, borderRadius: 16, backgroundColor: '#FFFFFF', textAlign: 'center',
              fontFamily: fonts.extrabold, fontSize: 24, color: colors.navy,
              borderWidth: isFocused ? 2.5 : 1.5,
              borderColor: error ? colors.redBright : isFocused ? colors.blue : filled ? colors.borderBlue : colors.border,
              opacity: disabled ? 0.6 : 1,
              ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null),
            }}
          />
        );
      })}
    </View>
  );
});
