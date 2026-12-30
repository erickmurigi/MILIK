// Serial numbers / IMEIs for serial-tracked products, one sheet used everywhere (till, deliveries, stock entries,
// transfers, stock takes):
//   pick   tick units from a list (the units on the shelf at a branch, or those on a transfer); typing filters it,
//          Enter / a scan ticks the matching unit.
//   enter  type or scan new units (a delivery, opening stock, the units found on a shelf count).
// The camera is the till's ScannerSheet. Mount it only while open (`{open ? <SerialSheet … /> : null}`) so each opening
// starts from `value`. SerialTicks is the inline version for short lists (returns, transfer receive).
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Pressable, FlatList, TextInput, ActivityIndicator, KeyboardAvoidingView, Platform, StyleSheet } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import Modal from './Modal';
import { theme, tones } from '../../constants/theme';
import { Button } from './primitives';
import { longList } from './list';
import SheetFoot from '../ui/SheetFoot';
import ScannerSheet from '../pos/ScannerSheet';
import { addSerial, cleanSerial, cleanSerials } from '../../utils/inventory';

const { color, radius, space } = theme;

type Msg = { text: string; tone: 'success' | 'danger' | 'warning' } | null;

export function SerialSheet({ title, subtitle, mode, load, options, value, target, onDone, onClose, doneLabel = 'Done' }: {
  title: string; subtitle?: string; mode: 'pick' | 'enter';
  /** pick: loads the units to pick from when the sheet opens (one request) */
  load?: () => Promise<string[]>;
  /** pick: the units to pick from, when already known */
  options?: string[];
  value: string[];
  /** how many are needed (shown as "2 of 3"; Done still works so a short delivery can be fixed later) */
  target?: number;
  onDone: (serials: string[]) => void;
  onClose: () => void;
  doneLabel?: string;
}) {
  const [picked, setPicked] = useState<string[]>(() => cleanSerials(value));
  const [typed, setTyped] = useState('');
  const [msg, setMsg] = useState<Msg>(null);
  const [scanning, setScanning] = useState(false);
  const [lastScan, setLastScan] = useState('');
  const [loaded, setLoaded] = useState<{ rows: string[] | null; error: string }>({ rows: null, error: '' });

  // loaded once per opening (the sheet is mounted only while open), whatever the caller passes on later renders
  const loadRef = useRef(load);
  const needsLoad = mode === 'pick' && !options;
  useEffect(() => {
    const run = loadRef.current;
    if (!needsLoad || !run) return undefined;
    let alive = true;
    run()
      .then((rows) => { if (alive) setLoaded({ rows: cleanSerials(rows), error: '' }); })
      .catch(() => { if (alive) setLoaded({ rows: [], error: 'The units could not be loaded.' }); });
    return () => { alive = false; };
  }, [needsLoad]);

  const list = useMemo(() => (mode === 'pick' ? (options ? cleanSerials(options) : loaded.rows) : null), [mode, options, loaded.rows]);
  const loading = mode === 'pick' && list === null;
  // units picked earlier that are no longer on the list (sold since) are dropped
  const chosen = useMemo(() => (list ? picked.filter((x) => list.includes(x)) : picked), [list, picked]);
  const chosenSet = useMemo(() => new Set(chosen), [chosen]);

  const take = useCallback((code: string): boolean => {
    const s = cleanSerial(code);
    if (!s) return false;
    if (mode === 'pick') {
      if (!list?.includes(s)) { setMsg({ text: `${s} is not on this list`, tone: 'danger' }); return false; }
      if (chosenSet.has(s)) { setMsg({ text: `${s} is already picked`, tone: 'warning' }); return false; }
    } else if (picked.includes(s)) { setMsg({ text: `${s} is already entered`, tone: 'warning' }); return false; }
    setPicked((p) => addSerial(p, s));
    setMsg({ text: `✓ ${s}`, tone: 'success' });
    return true;
  }, [mode, list, chosenSet, picked]);

  const submitTyped = () => {
    const s = cleanSerial(typed);
    // pick: part of a serial that matches one unit only is enough
    const only = s && mode === 'pick' && !list?.includes(s) ? (list ?? []).filter((x) => x.includes(s)) : [];
    if (take(only.length === 1 ? only[0] : typed)) setTyped('');
  };
  const onScan = useCallback((code: string) => { if (take(code)) setLastScan(cleanSerial(code)); }, [take]);
  const toggle = useCallback((s: string) => setPicked((p) => (p.includes(s) ? p.filter((x) => x !== s) : [...p, s])), []);
  const remove = useCallback((s: string) => setPicked((p) => p.filter((x) => x !== s)), []);

  // pick mode: typing filters the list; enter mode: the list is what was entered
  const q = typed.trim().toUpperCase();
  const rows = useMemo(() => (mode === 'pick' ? (list ?? []).filter((x) => !q || x.includes(q)) : [...chosen].reverse()), [mode, list, q, chosen]);
  const renderItem = useCallback(({ item }: { item: string }) => (
    mode === 'pick'
      ? <UnitRow serial={item} on={chosenSet.has(item)} onPress={toggle} />
      : <UnitRow serial={item} on onPress={remove} removable />
  ), [mode, chosenSet, toggle, remove]);

  const count = chosen.length;
  const off = target !== undefined && count !== target;
  const countText = target !== undefined ? `${count} of ${target}` : `${count}`;
  const canTakeOldest = mode === 'pick' && target !== undefined && target > 0 && (list?.length ?? 0) >= target && count !== target;

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={s.backdrop} onPress={onClose} accessibilityLabel="Close" />
        <View style={s.sheet}>
          <View style={s.grip} />
          <View style={s.head}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={theme.type.title} numberOfLines={1}>{title}</Text>
              <Text style={s.sub} numberOfLines={1}>{subtitle || (mode === 'pick' ? 'Tick the units, or scan them' : 'Scan or type each serial / IMEI')}</Text>
            </View>
            <View style={[s.count, off && { backgroundColor: tones.warning.bg, borderColor: tones.warning.border }]}>
              <Text style={[s.countTxt, off && { color: tones.warning.fg }]}>{countText}</Text>
            </View>
          </View>

          <View style={s.inputRow}>
            <View style={s.input}>
              <Ionicons name={mode === 'pick' ? 'search' : 'keypad-outline'} size={15} color={color.textFaint} />
              <TextInput
                style={s.inputTxt}
                value={typed}
                onChangeText={setTyped}
                placeholder={mode === 'pick' ? 'Find or type a serial' : 'Type a serial / IMEI'}
                placeholderTextColor={color.placeholder}
                autoCapitalize="characters"
                autoCorrect={false}
                returnKeyType="done"
                blurOnSubmit={false}
                onSubmitEditing={submitTyped}
              />
              {typed ? <Pressable hitSlop={10} onPress={() => setTyped('')} accessibilityLabel="Clear"><Ionicons name="close-circle" size={16} color={color.textFaint} /></Pressable> : null}
            </View>
            {mode === 'enter' ? <Button title="Add" compact onPress={submitTyped} disabled={!typed.trim()} /> : null}
            <Pressable onPress={() => { setLastScan(''); setScanning(true); }} style={s.scanBtn} accessibilityLabel="Scan with the camera">
              <Ionicons name="barcode-outline" size={20} color={color.textInverse} />
            </Pressable>
          </View>
          {msg ? <Text style={[s.msg, { color: tones[msg.tone].fg }]} numberOfLines={1}>{msg.text}</Text> : null}
          {canTakeOldest ? (
            <Pressable onPress={() => setPicked((list ?? []).slice(0, target))} style={s.oldest} accessibilityRole="button">
              <Text style={s.link}>Pick the oldest {target}</Text>
            </Pressable>
          ) : null}

          {loading ? <ActivityIndicator color={color.primary} style={{ marginVertical: space.xl }} /> : (
            <FlatList
              data={rows}
              keyExtractor={(x) => x}
              renderItem={renderItem}
              keyboardShouldPersistTaps="handled"
              ItemSeparatorComponent={Sep}
              style={{ flexGrow: 0 }}
              ListEmptyComponent={(
                <Text style={s.empty}>
                  {loaded.error || (mode === 'pick' ? (q ? 'No unit matches.' : 'No units in stock here.') : 'Nothing entered yet. Scan the barcode on each unit or type its number.')}
                </Text>
              )}
              {...longList}
            />
          )}

          <View style={s.foot}>
            <Button title="Cancel" variant="outline" flex onPress={onClose} />
            <Button title={`${doneLabel}${count ? ` (${count})` : ''}`} icon="checkmark" flex onPress={() => onDone(chosen)} disabled={loading} />
          </View>
          <SheetFoot />
        </View>
      </KeyboardAvoidingView>
      {scanning ? (
        <ScannerSheet visible onClose={() => setScanning(false)} onCode={onScan} last={lastScan}
          placeholder="Or type the serial / IMEI" idle="Point the camera at the serial / IMEI barcode" what="serial numbers" />
      ) : null}
    </Modal>
  );
}

const Sep = () => <View style={s.sep} />;

const UnitRow = memo(function UnitRow({ serial, on, onPress, removable }: { serial: string; on: boolean; onPress: (s: string) => void; removable?: boolean }) {
  return (
    <Pressable
      onPress={() => onPress(serial)}
      accessibilityRole={removable ? 'button' : 'checkbox'}
      accessibilityState={removable ? undefined : { checked: on }}
      accessibilityLabel={removable ? `Remove ${serial}` : serial}
      style={({ pressed }) => [s.row, on && !removable && s.rowOn, pressed && { backgroundColor: color.pressed }]}
    >
      {removable ? null : <Ionicons name={on ? 'checkbox' : 'square-outline'} size={19} color={on ? color.primary : color.textFaint} />}
      <Text style={[s.serial, on && !removable && { color: color.primary }]} numberOfLines={1}>{serial}</Text>
      {removable ? <Ionicons name="close" size={18} color={tones.danger.fg} /> : null}
    </Pressable>
  );
});

/** Inline tick chips for a short list of units (a receipt's sold units, a transfer line's units on the way). */
export const SerialTicks = memo(function SerialTicks({ options, value, onChange, disabled }: {
  options: string[]; value: string[]; onChange: (next: string[]) => void; disabled?: boolean;
}) {
  const on = new Set(value);
  return (
    <View style={s.ticks}>
      {options.map((x) => {
        const active = on.has(x);
        return (
          <Pressable
            key={x}
            disabled={disabled}
            onPress={() => onChange(active ? value.filter((v) => v !== x) : [...value, x])}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: active, disabled: !!disabled }}
            style={({ pressed }) => [s.tick, active && s.tickOn, pressed && !active && { backgroundColor: color.pressed }]}
          >
            <Ionicons name={active ? 'checkmark' : 'add'} size={13} color={active ? color.textInverse : color.textMuted} />
            <Text style={[s.tickTxt, active && { color: color.textInverse }]} numberOfLines={1}>{x}</Text>
          </Pressable>
        );
      })}
    </View>
  );
});

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)' },
  sheet:    { backgroundColor: color.surface, borderTopLeftRadius: radius.lg + 4, borderTopRightRadius: radius.lg + 4, maxHeight: '88%', minHeight: 320 },
  grip:     { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: color.border, marginTop: space.sm },
  head:     { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.lg, paddingVertical: space.md },
  sub:      { fontSize: 12, color: color.textMuted, marginTop: 2 },
  count:    { minWidth: 44, height: 28, paddingHorizontal: 8, borderRadius: radius.sm, borderWidth: 1, borderColor: color.border, backgroundColor: color.primaryTint, alignItems: 'center', justifyContent: 'center' },
  countTxt: { fontSize: 13, fontWeight: '800', color: color.primary, fontVariant: ['tabular-nums'] },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.lg },
  input:    { flex: 1, height: 42, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, borderRadius: radius.sm, borderWidth: 1, borderColor: color.border, backgroundColor: color.surface },
  inputTxt: { flex: 1, fontSize: 14.5, color: color.text, paddingVertical: 0, letterSpacing: 0.3 },
  scanBtn:  { width: 46, height: 42, borderRadius: radius.sm, backgroundColor: color.primary, alignItems: 'center', justifyContent: 'center' },
  msg:      { fontSize: 12.5, fontWeight: '700', paddingHorizontal: space.lg, paddingTop: space.sm },
  oldest:   { alignSelf: 'flex-start', paddingHorizontal: space.lg, paddingTop: space.sm },
  link:     { fontSize: 12.5, fontWeight: '700', color: color.primary },
  row:      { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, minHeight: 46 },
  rowOn:    { backgroundColor: color.primaryTint },
  serial:   { flex: 1, fontSize: 14.5, fontWeight: '600', color: color.text, letterSpacing: 0.3, fontVariant: ['tabular-nums'] },
  sep:      { height: StyleSheet.hairlineWidth, backgroundColor: color.divider, marginLeft: space.lg },
  empty:    { fontSize: 13, color: color.textMuted, textAlign: 'center', padding: space.xl },
  foot:     { flexDirection: 'row', gap: space.sm, paddingHorizontal: space.lg, paddingTop: space.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.border, marginTop: space.sm },
  ticks:    { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  tick:     { flexDirection: 'row', alignItems: 'center', gap: 4, height: 30, paddingHorizontal: 10, borderRadius: radius.sm, borderWidth: 1, borderColor: color.border, backgroundColor: color.surface, maxWidth: '100%' },
  tickOn:   { backgroundColor: color.primary, borderColor: color.primary },
  tickTxt:  { fontSize: 12.5, fontWeight: '700', color: color.textSecondary, letterSpacing: 0.3, flexShrink: 1 },
});
