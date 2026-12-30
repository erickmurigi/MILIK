// Bottom sheet used by every till pop-up (checkout, cart, returns, cash in/out, X-read, close…): the kit's
// sheet look — grip, title row with close, scrolling body, optional footer, SheetFoot last.
import { ReactNode } from 'react';
import { View, Text, Pressable, ScrollView, KeyboardAvoidingView, Platform, StyleSheet } from 'react-native';
import Modal from '../milik/Modal';
import { IconButton, SheetFoot, theme, tones } from '../milik';

const { color, radius, space } = theme;

export default function PosSheet({ visible, title, subtitle, onClose, children, footer, tall, scroll = true, overlay }: {
  visible: boolean; title: string; subtitle?: string; onClose: () => void;
  children: ReactNode; footer?: ReactNode; tall?: boolean; scroll?: boolean;
  /** another sheet that may open on top (manager approval): iOS only shows a modal over a modal when it is drawn inside it */
  overlay?: ReactNode;
}) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <Pressable style={s.backdrop} onPress={onClose} accessibilityLabel="Close" />
        <View style={[s.sheet, tall && s.tall]}>
          <View style={s.grip} />
          <View style={s.head}>
            <View style={{ flex: 1 }}>
              <Text style={theme.type.title} numberOfLines={1}>{title}</Text>
              {subtitle ? <Text style={s.sub} numberOfLines={2}>{subtitle}</Text> : null}
            </View>
            <IconButton icon="close" label="Close" onPress={onClose} />
          </View>
          {scroll ? (
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.body}>{children}</ScrollView>
          ) : <View style={[s.body, { flex: 1 }]}>{children}</View>}
          {footer ? <View style={s.foot}>{footer}</View> : null}
          <SheetFoot />
        </View>
      </KeyboardAvoidingView>
      {overlay}
    </Modal>
  );
}

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)' },
  sheet:    { backgroundColor: color.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, maxHeight: '92%' },
  tall:     { height: '92%' },
  grip:     { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: color.border, marginTop: space.sm },
  head:     { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingLeft: space.lg, paddingRight: space.sm, paddingTop: space.xs, paddingBottom: space.xs },
  sub:      { fontSize: 12, color: color.textMuted, marginTop: 2 },
  body:     { paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.md },
  foot:     { flexDirection: 'row', gap: space.sm, paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.border },
});

/** A tappable chip (payment method, category, %/KES switch). */
export function Chip({ label, active, onPress, disabled }: { label: string; active?: boolean; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable
      onPress={disabled ? undefined : onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: !!active, disabled: !!disabled }}
      style={({ pressed }) => [c.chip, active && c.on, pressed && !active && { backgroundColor: color.pressed }, disabled && { opacity: 0.45 }]}
    >
      <Text style={[c.txt, active && c.txtOn]} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}
const c = StyleSheet.create({
  chip:  { height: 34, paddingHorizontal: space.md, borderRadius: radius.sm, borderWidth: 1, borderColor: color.border, backgroundColor: color.surface, alignItems: 'center', justifyContent: 'center' },
  on:    { backgroundColor: color.primary, borderColor: color.primary },
  txt:   { fontSize: 13, fontWeight: '700', color: color.textSecondary },
  txtOn: { color: color.textInverse },
});

/** One label / amount row inside a sheet (totals, X-read). */
export function MoneyRow({ label, value, strong, tone }: { label: string; value: string; strong?: boolean; tone?: 'danger' | 'primary' }) {
  return (
    <View style={m.row}>
      <Text style={[m.label, strong && m.strong]}>{label}</Text>
      <Text style={[m.value, strong && m.strong, tone === 'danger' && { color: tones.danger.fg }, tone === 'primary' && { color: color.primary }]}>{value}</Text>
    </View>
  );
}
const m = StyleSheet.create({
  row:    { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 3, gap: space.md },
  label:  { fontSize: 13, color: color.textSecondary, flexShrink: 1 },
  value:  { fontSize: 13.5, color: color.text, fontWeight: '600', fontVariant: ['tabular-nums'] },
  strong: { fontWeight: '800', color: color.text, fontSize: 14.5 },
});
