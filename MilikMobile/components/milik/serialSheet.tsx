// Serial numbers / IMEIs for serial-tracked products, one sheet used everywhere (till, deliveries, stock entries,
// transfers, stock takes):
//   pick   tick units from a list (the units on the shelf at a branch, or those on a transfer); typing filters it,
//          Enter / a scan ticks the matching unit. A dual-SIM phone is found by either IMEI.
//   enter  type or scan new units (a delivery, opening stock, the units found on a shelf count).
//          `incoming` (units arriving) adds the product's unit-number rules (`kind`):
//            imei       15 digits with a valid check digit
//            dual_imei  scanned in pairs: IMEI 1, then IMEI 2 → one phone ("IMEI1/IMEI2")
//          and refuses the product's own barcode / SKU (`codes`). With `product`, each unit is checked with the
//          server as it's added (already in stock, on another phone…): red rows block Done, amber ones are a heads-up.
//          A refused scan buzzes, so staff needn't watch the screen.
// The camera is the till's ScannerSheet. Mount it only while open (`{open ? <SerialSheet … /> : null}`) so each opening
// starts from `value`. SerialTicks is the inline version for short lists (returns, transfer receive).
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Pressable, FlatList, TextInput, ActivityIndicator, KeyboardAvoidingView, Platform, StyleSheet, Vibration } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import Modal from './Modal';
import { theme, tones } from '../../constants/theme';
import { Button } from './primitives';
import { longList } from './list';
import SheetFoot from '../ui/SheetFoot';
import ScannerSheet from '../pos/ScannerSheet';
import { addSerial, cleanSerial, cleanSerials, isImei, unitLabel, type SerialKind } from '../../utils/inventory';
import { checkSerials, type SerialCheck } from '../../services/inventoryLookups';

const { color, radius, space } = theme;

type Msg = { text: string; tone: 'success' | 'danger' | 'warning' } | null;
type Shelf = string[] | { list: string[]; seconds?: Record<string, string> | null };

export function SerialSheet({ title, subtitle, mode, load, options, seconds: givenSeconds, value, target, onDone, onClose, doneLabel = 'Done', kind = 'serial', codes, product, incoming }: {
  title: string; subtitle?: string; mode: 'pick' | 'enter';
  /** pick: loads the units to pick from when the sheet opens (one request); may carry IMEI 2 of each phone */
  load?: () => Promise<Shelf>;
  /** pick: the units to pick from, when already known */
  options?: string[];
  /** pick: IMEI 1 → IMEI 2 of dual-SIM phones in `options` */
  seconds?: Record<string, string> | null;
  value: string[];
  /** how many are needed (shown as "2 of 3"; Done still works so a short delivery can be fixed later) */
  target?: number;
  onDone: (serials: string[]) => void;
  onClose: () => void;
  doneLabel?: string;
  /** enter + incoming: what identifies a unit of this product */
  kind?: SerialKind;
  /** enter + incoming: the product's own barcode / SKU (never a unit's number) */
  codes?: { barcode?: string | null; sku?: string | null };
  /** enter + incoming: checks each unit with the server as it's added */
  product?: string;
  incoming?: boolean;
}) {
  const [picked, setPicked] = useState<string[]>(() => cleanSerials(value));
  const [typed, setTyped] = useState('');
  const [msg, setMsg] = useState<Msg>(null);
  const [scanning, setScanning] = useState(false);
  const [lastScan, setLastScan] = useState('');
  const [half, setHalf] = useState(''); // dual-SIM: IMEI 1 waiting for its IMEI 2
  const [loaded, setLoaded] = useState<{ rows: string[] | null; seconds: Record<string, string> | null; error: string }>({ rows: null, seconds: null, error: '' });
  const rules: SerialKind = mode === 'enter' && incoming ? kind : 'serial';
  const dual = rules === 'dual_imei';

  // loaded once per opening (the sheet is mounted only while open), whatever the caller passes on later renders
  const loadRef = useRef(load);
  const needsLoad = mode === 'pick' && !options;
  useEffect(() => {
    const run = loadRef.current;
    if (!needsLoad || !run) return undefined;
    let alive = true;
    run()
      .then((res) => {
        if (!alive) return;
        const list = Array.isArray(res) ? res : res.list;
        setLoaded({ rows: cleanSerials(list), seconds: Array.isArray(res) ? null : res.seconds ?? null, error: '' });
      })
      .catch(() => { if (alive) setLoaded({ rows: [], seconds: null, error: 'The units could not be loaded.' }); });
    return () => { alive = false; };
  }, [needsLoad]);

  const list = useMemo(() => (mode === 'pick' ? (options ? cleanSerials(options) : loaded.rows) : null), [mode, options, loaded.rows]);
  const seconds = options ? givenSeconds ?? null : loaded.seconds;
  const loading = mode === 'pick' && list === null;
  // units picked earlier that are no longer on the list (sold since) are dropped
  const chosen = useMemo(() => (list ? picked.filter((x) => list.includes(x)) : picked), [list, picked]);
  const chosenSet = useMemo(() => new Set(chosen), [chosen]);

  // incoming units: checked with the server as they're added (debounced, read-only)
  const [checks, setChecks] = useState<Map<string, SerialCheck>>(() => new Map());
  const checkKey = mode === 'enter' && incoming && product && picked.length ? `${product}|${picked.join(',')}` : '';
  useEffect(() => {
    if (!checkKey || !product) return undefined;
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      checkSerials(product, picked, ctrl.signal)
        .then((rows) => setChecks(new Map(rows.map((r) => [r.input, r]))))
        .catch(() => { /* the server checks again when the delivery is posted */ });
    }, 450);
    return () => { clearTimeout(t); ctrl.abort(); };
    // picked is captured by checkKey
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkKey, product]);
  const liveChecks = checkKey ? checks : null;
  const redCount = liveChecks ? chosen.filter((x) => liveChecks.get(x)?.problem).length : 0;

  /** Why a code can't be a new unit here ('' when it can). */
  const problemOf = useCallback((code: string): string => {
    if (rules === 'serial' && !incoming) return '';
    const barcode = cleanSerial(codes?.barcode ?? '');
    if (barcode && code === barcode) return `${code} is the product's own barcode. Scan the serial / IMEI barcode`;
    if (codes?.sku && code === cleanSerial(codes.sku)) return `${code} is the product's SKU`;
    if (rules !== 'serial' && !isImei(code)) return /^\d{15}$/.test(code) ? `${code}: wrong check digit. Scan it again` : `${code} is not an IMEI (15 digits)`;
    return '';
  }, [rules, incoming, codes?.barcode, codes?.sku]);

  const refuse = (text: string, tone: 'danger' | 'warning' = 'danger') => { setMsg({ text, tone }); Vibration.vibrate(tone === 'danger' ? 250 : 80); return false; };

  const take = useCallback((code: string): boolean => {
    if (mode === 'pick') {
      const s = cleanSerial(code);
      if (!s) return false;
      // a dual-SIM phone scanned by IMEI 2
      const hit = list?.includes(s) ? s : (list ?? []).find((x) => seconds?.[x] === s);
      if (!hit) return refuse(`${s} is not on this list`);
      if (chosenSet.has(hit)) return refuse(`${hit} is already picked`, 'warning');
      setPicked((p) => addSerial(p, hit));
      setMsg({ text: `✓ ${hit}`, tone: 'success' });
      return true;
    }
    // enter: a typed "A/B" or "A B" is a whole dual-SIM phone
    const parts = dual ? cleanSerial(code).split(/[\s/|,;]+/).filter(Boolean) : [cleanSerial(code)];
    if (!parts.length || !parts[0]) return false;
    const have = new Set(picked.flatMap((x) => x.split('/')));
    for (const c of parts) {
      const why = problemOf(c);
      if (why) return refuse(why);
      if (have.has(c)) return refuse(`${c} is already entered`, 'warning');
    }
    if (!dual) {
      setPicked((p) => addSerial(p, parts[0]));
      setMsg({ text: `✓ ${parts[0]}`, tone: 'success' });
      return true;
    }
    let wait = half;
    let pair = '';
    for (const c of parts.slice(0, 2)) {
      if (!wait) { wait = c; continue; }
      if (c === wait) return refuse(`${c}: IMEI 1 and IMEI 2 are the same number. Scan the other IMEI`);
      pair = `${wait}/${c}`;
      wait = '';
    }
    setHalf(wait);
    if (!pair) { setMsg({ text: `IMEI 1 ✓ ${wait}. Now scan IMEI 2`, tone: 'success' }); return true; }
    const [a, b] = pair.split('/');
    setPicked((p) => [...p, pair]);
    setMsg(a.slice(0, 8) !== b.slice(0, 8)
      ? { text: `Added, but these IMEIs don't look like one phone. Check the box`, tone: 'warning' }
      : { text: `✓ Phone ${picked.length + 1}: ${a} · ${b}`, tone: 'success' });
    return true;
    // refuse only sets state
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, list, seconds, chosenSet, picked, dual, half, problemOf]);

  const submitTyped = () => {
    const s = cleanSerial(typed);
    // pick: part of a serial (either IMEI) that matches one unit only is enough
    const only = s && mode === 'pick' && !list?.includes(s) ? (list ?? []).filter((x) => x.includes(s) || (seconds?.[x] ?? '').includes(s)) : [];
    if (take(only.length === 1 ? only[0] : typed)) setTyped('');
  };
  const onScan = useCallback((code: string) => { if (take(code)) setLastScan(cleanSerial(code)); }, [take]);
  const toggle = useCallback((s: string) => setPicked((p) => (p.includes(s) ? p.filter((x) => x !== s) : [...p, s])), []);
  const remove = useCallback((s: string) => setPicked((p) => p.filter((x) => x !== s)), []);

  // pick mode: typing filters the list (either IMEI); enter mode: the list is what was entered
  const q = typed.trim().toUpperCase();
  const rows = useMemo(() => (mode === 'pick'
    ? (list ?? []).filter((x) => !q || x.includes(q) || (seconds?.[x] ?? '').includes(q))
    : [...chosen].reverse()), [mode, list, seconds, q, chosen]);
  const renderItem = useCallback(({ item }: { item: string }) => (
    mode === 'pick'
      ? <UnitRow serial={item} second={seconds?.[item]} on={chosenSet.has(item)} onPress={toggle} />
      : <UnitRow serial={item} on onPress={remove} removable check={liveChecks?.get(item)} />
  ), [mode, seconds, chosenSet, toggle, remove, liveChecks]);

  const count = chosen.length;
  const off = target !== undefined && count !== target;
  const countText = target !== undefined ? `${count} of ${target}` : `${count}`;
  const canTakeOldest = mode === 'pick' && target !== undefined && target > 0 && (list?.length ?? 0) >= target && count !== target;
  const enterHint = dual
    ? (half ? `Phone ${count + 1}: now scan IMEI 2` : `Phone ${count + 1}: scan IMEI 1, then IMEI 2`)
    : rules === 'imei' ? 'Scan or type each IMEI' : 'Scan or type each serial / IMEI';

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={s.backdrop} onPress={onClose} accessibilityLabel="Close" />
        <View style={s.sheet}>
          <View style={s.grip} />
          <View style={s.head}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={theme.type.title} numberOfLines={1}>{title}</Text>
              <Text style={s.sub} numberOfLines={1}>{mode === 'pick' ? subtitle || 'Tick the units, or scan them' : dual ? enterHint : subtitle || enterHint}</Text>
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
                placeholder={mode === 'pick' ? (seconds ? 'Find or type either IMEI' : 'Find or type a serial') : dual ? (half ? 'Type IMEI 2' : 'Type IMEI 1 (or IMEI 1/IMEI 2)') : 'Type a serial / IMEI'}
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
          {msg ? <Text style={[s.msg, { color: tones[msg.tone].fg }]} numberOfLines={2}>{msg.text}</Text> : null}
          {half ? (
            <Pressable onPress={() => { setHalf(''); setMsg(null); }} style={s.oldest} accessibilityRole="button">
              <Text style={s.link}>IMEI 1 {half} is waiting · Cancel it</Text>
            </Pressable>
          ) : null}
          {redCount ? <Text style={[s.msg, { color: tones.danger.fg }]}>{redCount} marked in red: remove or fix them before Done</Text> : null}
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
                  {loaded.error || (mode === 'pick' ? (q ? 'No unit matches.' : 'No units in stock here.') : dual ? 'Nothing entered yet. Scan IMEI 1, then IMEI 2 of each phone.' : 'Nothing entered yet. Scan the barcode on each unit or type its number.')}
                </Text>
              )}
              {...longList}
            />
          )}

          <View style={s.foot}>
            <Button title="Cancel" variant="outline" flex onPress={onClose} />
            <Button title={`${doneLabel}${count ? ` (${count})` : ''}`} icon="checkmark" flex onPress={() => onDone(chosen)} disabled={loading || redCount > 0} />
          </View>
          <SheetFoot />
        </View>
      </KeyboardAvoidingView>
      {scanning ? (
        <ScannerSheet visible onClose={() => setScanning(false)} onCode={onScan} last={lastScan}
          placeholder={dual ? (half ? 'Or type IMEI 2' : 'Or type IMEI 1') : 'Or type the serial / IMEI'}
          idle={dual ? (half ? 'Now point at the IMEI 2 barcode' : 'Point the camera at the IMEI 1 barcode') : 'Point the camera at the serial / IMEI barcode'} what="serial numbers" />
      ) : null}
    </Modal>
  );
}

const Sep = () => <View style={s.sep} />;

const UnitRow = memo(function UnitRow({ serial, second, on, onPress, removable, check }: {
  serial: string; second?: string; on: boolean; onPress: (s: string) => void; removable?: boolean; check?: SerialCheck;
}) {
  const note = check?.problem || check?.warning || '';
  const tone = check?.problem ? tones.danger : check?.warning ? tones.warning : null;
  return (
    <Pressable
      onPress={() => onPress(serial)}
      accessibilityRole={removable ? 'button' : 'checkbox'}
      accessibilityState={removable ? undefined : { checked: on }}
      accessibilityLabel={removable ? `Remove ${unitLabel(serial)}` : serial}
      style={({ pressed }) => [s.row, on && !removable && s.rowOn, tone && { backgroundColor: tone.bg }, pressed && { backgroundColor: color.pressed }]}
    >
      {removable ? null : <Ionicons name={on ? 'checkbox' : 'square-outline'} size={19} color={on ? color.primary : color.textFaint} />}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[s.serial, on && !removable && { color: color.primary }, tone && { color: tone.fg }]} numberOfLines={1}>
          {unitLabel(serial)}{second ? <Text style={s.second}>  · {second}</Text> : null}
        </Text>
        {note ? <Text style={[s.note, tone && { color: tone.fg }]} numberOfLines={1}>{note}</Text> : null}
      </View>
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
  second:   { fontSize: 12.5, fontWeight: '500', color: color.textMuted },
  note:     { fontSize: 11.5, fontWeight: '600', color: color.textMuted, marginTop: 1 },
  sep:      { height: StyleSheet.hairlineWidth, backgroundColor: color.divider, marginLeft: space.lg },
  empty:    { fontSize: 13, color: color.textMuted, textAlign: 'center', padding: space.xl },
  foot:     { flexDirection: 'row', gap: space.sm, paddingHorizontal: space.lg, paddingTop: space.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.border, marginTop: space.sm },
  ticks:    { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  tick:     { flexDirection: 'row', alignItems: 'center', gap: 4, height: 30, paddingHorizontal: 10, borderRadius: radius.sm, borderWidth: 1, borderColor: color.border, backgroundColor: color.surface, maxWidth: '100%' },
  tickOn:   { backgroundColor: color.primary, borderColor: color.primary },
  tickTxt:  { fontSize: 12.5, fontWeight: '700', color: color.textSecondary, letterSpacing: 0.3, flexShrink: 1 },
});
