// The Milik pop-up: every confirmation and message in the app ("Sign out?", "Reverse this receipt?",
// "Not saved") — the mobile version of the web's MilikConfirmDialog. Call milikAlert() exactly like
// React Native's Alert.alert(); <DialogHost /> (mounted once in app/_layout.tsx) draws it.
import { useSyncExternalStore } from 'react';
import { Alert, Pressable, StyleSheet, Text, View, type AlertButton, type AlertOptions } from 'react-native';
import Modal from './Modal';
import Ionicons from '@expo/vector-icons/Ionicons';
import { theme } from '../../constants/theme';
import { Button } from './primitives';

type Dialog = { id: number; title: string; message?: string; buttons: AlertButton[]; options?: AlertOptions };

let nextId = 1;
let queue: Dialog[] = [];
let hosted = false;
const listeners = new Set<() => void>();
const setQueue = (next: Dialog[]) => { queue = next; listeners.forEach((l) => l()); };
const subscribe = (l: () => void) => {
  listeners.add(l); hosted = true;
  return () => { listeners.delete(l); hosted = listeners.size > 0; };
};
const snapshot = () => queue;

export function milikAlert(title: string, message?: string, buttons?: AlertButton[], options?: AlertOptions) {
  // Before the app has drawn (or if the host is missing) the phone's own pop-up still says it.
  if (!hosted) { Alert.alert(title, message, buttons, options); return; }
  setQueue([...queue, { id: nextId++, title, message, buttons: buttons?.length ? buttons : [{ text: 'OK' }], options }]);
}

export function DialogHost() {
  const items = useSyncExternalStore(subscribe, snapshot, snapshot);
  const d = items[0];
  const close = (button?: AlertButton) => {
    if (!d || !queue.some((q) => q.id === d.id)) return; // already answered (double tap)
    setQueue(queue.filter((q) => q.id !== d?.id));
    // after the pop-up has gone, so an action that opens another one queues behind it
    if (button?.onPress) setTimeout(() => button.onPress?.(), 0);
    else if (!button && d?.options?.onDismiss) setTimeout(() => d.options?.onDismiss?.(), 0);
  };
  if (!d) return null;

  const cancel = d.buttons.find((b) => b.style === 'cancel');
  const danger = d.buttons.some((b) => b.style === 'destructive');
  const onBack = () => {
    if (cancel) close(cancel);
    else if (d.buttons.length === 1) close(d.buttons[0]);
    else if (d.options?.cancelable) close();
  };
  const stacked = d.buttons.length > 2;
  const ordered = stacked ? [...d.buttons.filter((b) => b !== cancel), ...(cancel ? [cancel] : [])] : d.buttons;

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onBack} statusBarTranslucent>
      <View style={s.wrap}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onBack} accessibilityLabel="Close" />
        <View style={s.card} accessibilityRole="alert">
          <View style={s.head}>
            <Ionicons
              name={danger ? 'warning' : d.buttons.length > 1 ? 'help-circle' : 'information-circle'}
              size={17}
              color={danger ? '#FCA5A5' : theme.color.accent}
            />
            <Text style={s.title} numberOfLines={2}>{d.title}</Text>
          </View>
          {d.message ? <Text style={s.msg}>{d.message}</Text> : null}
          <View style={[s.foot, stacked && s.footStacked]}>
            {ordered.map((b, i) => (
              <Button
                key={`${b.text}-${i}`}
                title={b.text || 'OK'}
                variant={b.style === 'cancel' ? 'outline' : b.style === 'destructive' ? 'danger' : 'primary'}
                compact
                flex={!stacked}
                onPress={() => close(b)}
              />
            ))}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  wrap:  { flex: 1, backgroundColor: 'rgba(15,23,42,0.5)', alignItems: 'center', justifyContent: 'center', padding: theme.space.xxl },
  card:  { width: '100%', maxWidth: 380, backgroundColor: theme.color.surface, borderRadius: theme.radius.sm, overflow: 'hidden' },
  head:  { flexDirection: 'row', alignItems: 'center', gap: theme.space.sm, backgroundColor: theme.color.primary, paddingHorizontal: theme.space.lg, paddingVertical: theme.space.md },
  title: { flex: 1, color: theme.color.textInverse, fontSize: 14, fontWeight: '800', letterSpacing: 0.2 },
  msg:   { paddingHorizontal: theme.space.lg, paddingTop: theme.space.lg, fontSize: 14, lineHeight: 20, color: theme.color.textSecondary },
  foot:  { flexDirection: 'row', gap: theme.space.sm, padding: theme.space.lg },
  footStacked: { flexDirection: 'column', alignItems: 'stretch' },
});
