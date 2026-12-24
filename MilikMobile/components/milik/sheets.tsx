// Bottom sheets: a reason prompt (reject / cancel / decline) with the kit's look.
import { useEffect, useState } from 'react';
import { View, Text, Pressable, KeyboardAvoidingView, Platform, StyleSheet } from 'react-native';
import Modal from './Modal';
import { theme } from '../../constants/theme';
import { Button, ButtonVariant } from './primitives';
import { TextField } from './forms';
import SheetFoot from '../ui/SheetFoot';

const { color, radius, space } = theme;

export function ReasonSheet({ visible, title, message, required, confirmLabel, confirmVariant = 'primary', onCancel, onConfirm }: {
  visible: boolean;
  title: string;
  message?: string;
  required?: boolean;
  confirmLabel: string;
  confirmVariant?: ButtonVariant;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [text, setText] = useState('');
  useEffect(() => { if (visible) setText(''); }, [visible]);
  const blocked = required && !text.trim();

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel} statusBarTranslucent>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={s.backdrop} onPress={onCancel} accessibilityLabel="Close" />
        <View style={s.sheet}>
          <View style={s.grip} />
          <Text style={s.title}>{title}</Text>
          {message ? <Text style={s.msg}>{message}</Text> : null}
          <TextField
            label={required ? 'Reason' : 'Reason (optional)'}
            required={required}
            value={text}
            onChangeText={setText}
            placeholder="Type the reason"
            multiline
            autoFocus
          />
          <View style={s.row}>
            <Button title="Back" variant="outline" flex onPress={onCancel} />
            <Button title={confirmLabel} variant={confirmVariant} flex disabled={blocked} onPress={() => onConfirm(text.trim())} />
          </View>
          <SheetFoot />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)' },
  sheet:    { backgroundColor: color.surface, borderTopLeftRadius: radius.lg + 4, borderTopRightRadius: radius.lg + 4, padding: space.lg, paddingBottom: space.xxl + 8, gap: space.md },
  grip:     { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: color.border, marginBottom: space.xs },
  title:    { ...theme.type.title },
  msg:      { fontSize: 13, lineHeight: 19, color: color.textMuted, marginTop: -space.xs },
  row:      { flexDirection: 'row', gap: space.sm, marginTop: space.xs },
});
