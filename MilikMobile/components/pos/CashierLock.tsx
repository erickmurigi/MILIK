// Till lock screen (web components/pos/CashierLock.jsx): covers the till until a cashier types their PIN.
import { useCallback } from 'react';
import { View, Text, Pressable, StyleSheet, ActivityIndicator } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import Modal from '../milik/Modal';
import PinPad from './PinPad';
import { theme } from '../../constants/theme';
import { posApi } from '../../services/posApi';

const { color, radius, space } = theme;

export default function CashierLock({ open, ready, tillName, pinLength, onUnlocked, onExit }: {
  open: boolean; ready: boolean; tillName?: string;
  /** the company's PIN length (POS settings): the pad signs in on the last digit */
  pinLength?: number;
  onUnlocked: (r: { token: string; userId?: string; name?: string; expiresIn?: number }) => void;
  onExit?: () => void;
}) {
  const insets = useSafeAreaInsets();
  const verify = useCallback(async (pin: string) => {
    const result = await posApi.verifyPin({ pin, purpose: 'cashier' });
    onUnlocked(result);
  }, [onUnlocked]);

  return (
    <Modal visible={open} animationType="fade" onRequestClose={onExit} statusBarTranslucent>
      <View style={[s.fill, { paddingTop: insets.top + space.lg, paddingBottom: insets.bottom + space.lg }]}>
        <View style={s.card}>
          <View style={s.icon}><Ionicons name="lock-closed" size={20} color={color.textInverse} /></View>
          <Text style={s.title}>Enter your PIN to start selling</Text>
          {tillName ? <Text style={s.sub}>{tillName}</Text> : null}
          {ready ? <PinPad onSubmit={verify} length={pinLength} /> : <ActivityIndicator color={color.primary} style={{ marginVertical: space.xxl }} />}
          {onExit ? (
            <Pressable onPress={onExit} style={s.exit} accessibilityRole="button">
              <Text style={s.exitTxt}>Leave the till</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  fill:    { flex: 1, backgroundColor: color.primary, justifyContent: 'center', paddingHorizontal: space.lg },
  card:    { backgroundColor: color.surface, borderRadius: radius.lg, padding: space.lg, alignItems: 'stretch' },
  icon:    { alignSelf: 'center', width: 40, height: 40, borderRadius: radius.sm, backgroundColor: color.accent, alignItems: 'center', justifyContent: 'center', marginBottom: space.sm },
  title:   { textAlign: 'center', ...theme.type.overline, fontSize: 13, color: color.text },
  sub:     { textAlign: 'center', fontSize: 12, color: color.textMuted, marginTop: 2, marginBottom: space.sm },
  exit:    { marginTop: space.md, alignItems: 'center', paddingVertical: space.sm },
  exitTxt: { fontSize: 12.5, fontWeight: '700', color: color.textMuted },
});
