// Numeric PIN keypad for the till (cashier sign-in and manager approvals) — the web's components/pos/PinPad.jsx.
// onSubmit(pin) may reject; the pad then clears and shows the error's message. Reaching the last digit submits by
// itself (OK stays as a fallback). `length` is the company's fixed PIN length (POS settings pinLength: 4 or 6).
import { memo, useCallback, useState } from 'react';
import { View, Text, Pressable, StyleSheet, ActivityIndicator } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { theme, tones } from '../../constants/theme';
import { pinErrorMessage } from '../../utils/pos';

const { color, radius, space } = theme;
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'clear', '0', 'back'];

function PinPad({ onSubmit, length, minLength: minProp = 4, maxLength: maxProp = 6, onCancel }: {
  onSubmit: (pin: string) => Promise<void>; length?: number; minLength?: number; maxLength?: number; onCancel?: () => void;
}) {
  const fixed = length === 4 || length === 6 ? length : 0;
  const minLength = fixed || minProp;
  const maxLength = fixed || maxProp;
  const [pin, setPin] = useState('');
  const [message, setMessage] = useState('');
  const [working, setWorking] = useState(false);

  const submit = useCallback(async (value: string) => {
    if (value.length < minLength || working) return;
    setWorking(true);
    setMessage('');
    try {
      await onSubmit(value);
      setPin('');
    } catch (err) {
      setPin('');
      setMessage(pinErrorMessage(err));
    } finally {
      setWorking(false);
    }
  }, [minLength, onSubmit, working]);

  const press = (key: string) => {
    if (working) return;
    const cur = pin;
    if (key === 'clear') { setPin(''); return; }
    if (key === 'back') { setPin(cur.slice(0, -1)); return; }
    if (cur.length >= maxLength) return;
    const next = cur + key;
    setPin(next);
    if (message) setMessage('');
    if (next.length === maxLength) submit(next);
  };

  return (
    <View style={s.wrap}>
      <View style={s.dots} accessibilityLabel={`${pin.length} digits entered`}>
        {Array.from({ length: Math.max(minLength, pin.length || minLength) }).map((_, i) => (
          <View key={i} style={[s.dot, i < pin.length && s.dotOn]} />
        ))}
      </View>
      <Text style={[s.msg, message ? s.msgErr : null]} accessibilityRole="alert">
        {working ? 'Checking…' : message || (minLength === maxLength ? `Enter your ${maxLength}-digit PIN` : `Enter ${minLength}–${maxLength} digits`)}
      </Text>
      <View style={s.grid}>
        {KEYS.map((k) => (
          <Pressable
            key={k}
            onPress={() => press(k)}
            disabled={working}
            accessibilityRole="button"
            accessibilityLabel={k === 'back' ? 'Delete last digit' : k === 'clear' ? 'Clear' : k}
            style={({ pressed }) => [s.key, pressed && { backgroundColor: color.pressed }, working && { opacity: 0.5 }]}
          >
            {k === 'back' ? <Ionicons name="backspace-outline" size={22} color={color.text} />
              : <Text style={k === 'clear' ? s.keyClear : s.keyTxt}>{k === 'clear' ? 'CLEAR' : k}</Text>}
          </Pressable>
        ))}
      </View>
      <Pressable
        onPress={() => submit(pin)}
        disabled={working || pin.length < minLength}
        accessibilityRole="button"
        style={[s.ok, (working || pin.length < minLength) && { opacity: 0.5 }]}
      >
        {working ? <ActivityIndicator color={color.textInverse} /> : <Text style={s.okTxt}>OK</Text>}
      </Pressable>
      {onCancel ? (
        <Pressable onPress={onCancel} disabled={working} style={s.cancel} accessibilityRole="button">
          <Text style={s.cancelTxt}>Cancel</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export default memo(PinPad);

const s = StyleSheet.create({
  wrap:      { width: '100%', maxWidth: 300, alignSelf: 'center' },
  dots:      { flexDirection: 'row', justifyContent: 'center', gap: 10, height: 24, alignItems: 'center' },
  dot:       { width: 12, height: 12, borderWidth: 1, borderColor: color.textFaint, borderRadius: radius.xs, backgroundColor: color.surface },
  dotOn:     { backgroundColor: color.primary, borderColor: color.primary },
  msg:       { textAlign: 'center', fontSize: 12, fontWeight: '700', color: color.textFaint, minHeight: 18, marginVertical: space.sm },
  msgErr:    { color: tones.danger.fg },
  grid:      { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  key:       { width: '31.8%', height: 56, borderWidth: 1, borderColor: color.border, borderRadius: radius.sm, backgroundColor: color.surface, alignItems: 'center', justifyContent: 'center' },
  keyTxt:    { fontSize: 24, fontWeight: '800', color: color.text },
  keyClear:  { fontSize: 11, fontWeight: '800', letterSpacing: 0.6, color: color.textSecondary },
  ok:        { marginTop: 6, height: 50, borderRadius: radius.sm, backgroundColor: color.accent, alignItems: 'center', justifyContent: 'center' },
  okTxt:     { fontSize: 15, fontWeight: '800', letterSpacing: 0.6, color: color.textInverse },
  cancel:    { marginTop: 6, height: 40, borderRadius: radius.sm, borderWidth: 1, borderColor: color.border, alignItems: 'center', justifyContent: 'center' },
  cancelTxt: { fontSize: 13, fontWeight: '700', color: color.textSecondary },
});
