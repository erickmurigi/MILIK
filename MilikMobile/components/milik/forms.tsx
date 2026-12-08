// Form pieces: label + input with the web's conventions (bold label, red asterisk for required,
// tight corners, green focus ring) sized for touch.
import { ReactNode, forwardRef, useState } from 'react';
import { View, Text, TextInput, TextInputProps, StyleSheet, StyleProp, ViewStyle } from 'react-native';
import { theme, tones } from '../../constants/theme';

const { color, radius, space } = theme;

export function FieldLabel({ label, required, hint }: { label: string; required?: boolean; hint?: string }) {
  return (
    <View style={s.labelRow}>
      <Text style={s.label}>
        {label}{required ? <Text style={s.req}> *</Text> : null}
      </Text>
      {hint ? <Text style={s.labelHint}>{hint}</Text> : null}
    </View>
  );
}

type TextFieldProps = TextInputProps & {
  label?: string;
  required?: boolean;
  hint?: string;
  error?: string | null;
  /** text shown inside the box before the value, e.g. "KES" */
  prefix?: string;
  containerStyle?: StyleProp<ViewStyle>;
};

export const TextField = forwardRef<TextInput, TextFieldProps>(function TextField(
  { label, required, hint, error, prefix, containerStyle, multiline, style, onFocus, onBlur, ...rest }, ref,
) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={[s.field, containerStyle]}>
      {label ? <FieldLabel label={label} required={required} /> : null}
      <View style={[
        s.box, multiline && s.boxMulti,
        focused && s.boxFocus,
        error ? s.boxError : null,
        rest.editable === false && s.boxDisabled,
      ]}>
        {prefix ? <Text style={s.prefix}>{prefix}</Text> : null}
        <TextInput
          ref={ref}
          style={[s.input, multiline && s.inputMulti, style]}
          placeholderTextColor={color.placeholder}
          multiline={multiline}
          textAlignVertical={multiline ? 'top' : 'center'}
          onFocus={(e) => { setFocused(true); onFocus?.(e); }}
          onBlur={(e) => { setFocused(false); onBlur?.(e); }}
          {...rest}
        />
      </View>
      {error ? <Text style={s.error}>{error}</Text> : hint ? <Text style={s.hint}>{hint}</Text> : null}
    </View>
  );
});

/** Two (or more) fields side by side. */
export function FieldRow({ children }: { children: ReactNode }) {
  return <View style={s.fieldRow}>{children}</View>;
}

/** Sticky form footer: Cancel / secondary / primary, right-aligned like the web form footer. */
export function FormFooter({ children }: { children: ReactNode }) {
  return <View style={s.footer}>{children}</View>;
}

export const formStyles = StyleSheet.create({
  scroll: { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
});

const s = StyleSheet.create({
  field:      { gap: 6, flex: 1 },
  fieldRow:   { flexDirection: 'row', gap: space.md },
  labelRow:   { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: space.sm },
  label:      { fontSize: 12.5, fontWeight: '700', color: color.text },
  labelHint:  { fontSize: 11, color: color.textFaint },
  req:        { color: tones.danger.fg, fontWeight: '800' },

  box:         { minHeight: theme.control.height, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: '#CBD5E1', borderRadius: radius.sm, backgroundColor: color.surface, paddingHorizontal: space.md },
  boxMulti:    { alignItems: 'flex-start', minHeight: 84, paddingVertical: 10 },
  boxFocus:    { borderColor: color.primary, backgroundColor: color.surface },
  boxError:    { borderColor: tones.danger.fg },
  boxDisabled: { backgroundColor: color.surfaceAlt },
  prefix:      { fontSize: 13, fontWeight: '700', color: color.textMuted, marginRight: 8 },
  input:       { flex: 1, fontSize: 15, color: color.text, paddingVertical: 0 },
  inputMulti:  { minHeight: 64 },
  hint:        { fontSize: 11.5, color: color.textMuted },
  error:       { fontSize: 11.5, color: tones.danger.fg, fontWeight: '600' },

  footer: { flexDirection: 'row', gap: space.sm, paddingHorizontal: space.lg, paddingVertical: space.md, backgroundColor: color.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.border, ...theme.shadow.bar },
});
