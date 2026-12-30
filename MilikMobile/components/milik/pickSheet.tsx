// Picker pieces for long forms (Inventory back office): a field that opens a searchable bottom sheet of choices, a
// labelled switch row, square choice chips and the filter buttons under a list's tabs. Same look as the rest of the kit (forms.tsx / sheets.tsx).
import { memo, useCallback, useMemo, useState, type ReactNode } from 'react';
import { View, Text, Pressable, FlatList, TextInput, Switch, KeyboardAvoidingView, Platform, StyleSheet } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import Modal from './Modal';
import { theme, tones } from '../../constants/theme';
import { FieldLabel } from './forms';
import { longList } from './list';
import SheetFoot from '../ui/SheetFoot';

const { color, radius, space } = theme;

export type PickOption = { key: string; label: string; sub?: string };

/** The tappable box of a picker field. */
export function SelectField({ label, required, value, placeholder = 'Select…', onPress, hint, error, disabled, onClear }: {
  label?: string; required?: boolean; value?: string; placeholder?: string; onPress: () => void;
  hint?: string; error?: string | null; disabled?: boolean; onClear?: () => void;
}) {
  return (
    <View style={s.field}>
      {label ? <FieldLabel label={label} required={required} /> : null}
      <Pressable
        onPress={disabled ? undefined : onPress}
        accessibilityRole="button"
        accessibilityLabel={label ? `${label}: ${value || placeholder}` : value || placeholder}
        accessibilityState={{ disabled: !!disabled }}
        style={({ pressed }) => [s.box, error ? s.boxError : null, disabled && s.boxDisabled, pressed && !disabled && s.boxPressed]}
      >
        <Text style={[s.value, !value && s.placeholder]} numberOfLines={1}>{value || placeholder}</Text>
        {value && onClear && !disabled ? (
          <Pressable hitSlop={10} onPress={onClear} accessibilityLabel={`Clear ${label || 'choice'}`}>
            <Ionicons name="close-circle" size={17} color={color.textFaint} />
          </Pressable>
        ) : (
          <Ionicons name="chevron-down" size={16} color={color.textMuted} />
        )}
      </Pressable>
      {error ? <Text style={s.error}>{error}</Text> : hint ? <Text style={s.hint}>{hint}</Text> : null}
    </View>
  );
}

const OptionRow = memo(function OptionRow({ item, active, onPick }: { item: PickOption; active: boolean; onPick: (k: string) => void }) {
  return (
    <Pressable
      onPress={() => onPick(item.key)}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      style={({ pressed }) => [s.opt, active && s.optActive, pressed && s.boxPressed]}
    >
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[s.optLabel, active && { color: color.primary }]} numberOfLines={1}>{item.label}</Text>
        {item.sub ? <Text style={s.optSub} numberOfLines={1}>{item.sub}</Text> : null}
      </View>
      {active ? <Ionicons name="checkmark" size={17} color={color.primary} /> : null}
    </Pressable>
  );
});

/**
 * Bottom sheet of choices with a search box (shown when there are more than eight). Every word typed must be found in
 * the label or the sub-line. `noneLabel` adds a first row that picks '' (e.g. "None", "All categories").
 */
export function PickSheet({ visible, title, options, value, onPick, onClose, noneLabel, emptyText = 'Nothing to pick from.' }: {
  visible: boolean; title: string; options: PickOption[]; value?: string; onPick: (key: string) => void; onClose: () => void;
  noneLabel?: string; emptyText?: string;
}) {
  const [q, setQ] = useState('');
  // the search starts empty each time the sheet opens
  const close = useCallback(() => { setQ(''); onClose(); }, [onClose]);

  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const base = noneLabel ? [{ key: '', label: noneLabel }, ...options] : options;
    if (!words.length) return base;
    return base.filter(o => o.key !== '' && words.every(w => `${o.label} ${o.sub ?? ''}`.toLowerCase().includes(w)));
  }, [q, options, noneLabel]);

  const pick = useCallback((k: string) => { onPick(k); close(); }, [onPick, close]);
  const renderItem = useCallback(({ item }: { item: PickOption }) => <OptionRow item={item} active={(value ?? '') === item.key} onPick={pick} />, [value, pick]);
  const searchable = options.length > 8;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={close} statusBarTranslucent>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={s.backdrop} onPress={close} accessibilityLabel="Close" />
        <View style={s.sheet}>
          <View style={s.grip} />
          <View style={s.head}>
            <Text style={[theme.type.title, { flex: 1 }]} numberOfLines={1}>{title}</Text>
            <Pressable onPress={close} hitSlop={10} accessibilityLabel="Close"><Ionicons name="close" size={20} color={color.textSecondary} /></Pressable>
          </View>
          {searchable ? (
            <View style={s.search}>
              <Ionicons name="search" size={15} color={color.textFaint} />
              <TextInput
                style={s.searchInput}
                value={q}
                onChangeText={setQ}
                placeholder="Search"
                placeholderTextColor={color.placeholder}
                autoCorrect={false}
                autoFocus={options.length > 30}
              />
              {q ? <Pressable hitSlop={10} onPress={() => setQ('')} accessibilityLabel="Clear search"><Ionicons name="close-circle" size={16} color={color.textFaint} /></Pressable> : null}
            </View>
          ) : null}
          <FlatList
            data={shown}
            keyExtractor={o => o.key || '__none'}
            renderItem={renderItem}
            keyboardShouldPersistTaps="handled"
            ItemSeparatorComponent={Sep}
            ListEmptyComponent={<Text style={s.empty}>{q ? 'No matches.' : emptyText}</Text>}
            {...longList}
          />
          <SheetFoot />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
const Sep = () => <View style={s.sep} />;

/** Label (+ hint) with a switch on the right. */
export function ToggleRow({ label, hint, value, onChange, disabled, last }: {
  label: string; hint?: string; value: boolean; onChange: (v: boolean) => void; disabled?: boolean; last?: boolean;
}) {
  return (
    <View style={[s.toggle, !last && s.toggleDivider]}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[s.toggleLabel, disabled && { color: color.textFaint }]}>{label}</Text>
        {hint ? <Text style={s.hint}>{hint}</Text> : null}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        disabled={disabled}
        trackColor={{ false: color.border, true: color.primary }}
        thumbColor={color.surface}
        accessibilityLabel={label}
      />
    </View>
  );
}

/** Square selectable chips (one choice). */
export function ChoiceChips<K extends string>({ items, value, onChange }: {
  items: readonly { key: K; label: string; disabled?: boolean }[]; value: K; onChange: (k: K) => void;
}) {
  return (
    <View style={s.chips}>
      {items.map(it => {
        const active = it.key === value;
        return (
          <Pressable
            key={it.key}
            onPress={it.disabled ? undefined : () => onChange(it.key)}
            accessibilityRole="button"
            accessibilityState={{ selected: active, disabled: !!it.disabled }}
            style={({ pressed }) => [s.chip, active && s.chipActive, it.disabled && { opacity: 0.4 }, pressed && !active && { backgroundColor: color.pressed }]}
          >
            <Text style={[s.chipTxt, active && s.chipTxtActive]} numberOfLines={1}>{it.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A row of filter buttons under a list's tabs (each opens a PickSheet). */
export function FilterBar({ children }: { children: ReactNode }) {
  return <View style={s.filters}>{children}</View>;
}

/** Filter button: shows the picked value (filled) or the "all" label. */
export function FilterButton({ label, value, onPress }: { label: string; value: string; onPress: () => void }) {
  const on = !!value;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.fBtn, on && s.fBtnOn, pressed && { opacity: 0.85 }]} accessibilityRole="button" accessibilityLabel={`${label}: ${value || 'all'}`}>
      <Text style={[s.fTxt, on && s.fTxtOn]} numberOfLines={1}>{value || label}</Text>
      <Ionicons name="chevron-down" size={13} color={on ? color.textInverse : color.textMuted} />
    </Pressable>
  );
}

const s = StyleSheet.create({
  field:       { gap: 6, flex: 1 },
  box:         { minHeight: theme.control.height, flexDirection: 'row', alignItems: 'center', gap: space.sm, borderWidth: 1, borderColor: color.border, borderRadius: radius.sm, backgroundColor: color.surface, paddingHorizontal: space.md },
  boxPressed:  { backgroundColor: color.pressed },
  boxError:    { borderColor: tones.danger.fg },
  boxDisabled: { backgroundColor: color.surfaceAlt },
  value:       { flex: 1, fontSize: 15, color: color.text },
  placeholder: { color: color.placeholder },
  hint:        { fontSize: 11.5, color: color.textMuted, marginTop: 1 },
  error:       { fontSize: 11.5, color: tones.danger.fg, fontWeight: '600' },

  backdrop:    { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)' },
  sheet:       { backgroundColor: color.surface, borderTopLeftRadius: radius.lg + 4, borderTopRightRadius: radius.lg + 4, maxHeight: '80%', minHeight: 220 },
  grip:        { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: color.border, marginTop: space.sm },
  head:        { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.lg, paddingVertical: space.md },
  search:      { flexDirection: 'row', alignItems: 'center', gap: space.sm, height: 40, marginHorizontal: space.lg, marginBottom: space.sm, paddingHorizontal: space.md, borderRadius: radius.sm, backgroundColor: color.surfaceAlt, borderWidth: StyleSheet.hairlineWidth, borderColor: color.border },
  searchInput: { flex: 1, fontSize: 14, color: color.text, paddingVertical: 0 },
  opt:         { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: 12, minHeight: 48 },
  optActive:   { backgroundColor: color.primaryTint },
  optLabel:    { fontSize: 14.5, fontWeight: '600', color: color.text },
  optSub:      { fontSize: 12, color: color.textMuted, marginTop: 1 },
  sep:         { height: StyleSheet.hairlineWidth, backgroundColor: color.divider, marginLeft: space.lg },
  empty:       { fontSize: 13, color: color.textMuted, textAlign: 'center', padding: space.xl },

  toggle:        { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 10 },
  toggleDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.divider },
  toggleLabel:   { fontSize: 14, fontWeight: '600', color: color.text },

  chips:         { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  chip:          { height: 34, justifyContent: 'center', paddingHorizontal: space.md, borderRadius: radius.sm, borderWidth: 1, borderColor: color.border, backgroundColor: color.surface },
  chipActive:    { backgroundColor: color.primary, borderColor: color.primary },
  chipTxt:       { fontSize: 12.5, fontWeight: '600', color: color.textSecondary },
  chipTxtActive: { color: color.textInverse, fontWeight: '700' },

  filters:       { flexDirection: 'row', gap: space.sm, paddingHorizontal: space.lg, paddingVertical: space.sm, backgroundColor: color.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border },
  fBtn:          { flexDirection: 'row', alignItems: 'center', gap: 4, height: 30, paddingHorizontal: space.md, borderRadius: radius.sm, borderWidth: 1, borderColor: color.border, backgroundColor: color.surface, maxWidth: '50%' },
  fBtnOn:        { backgroundColor: color.primary, borderColor: color.primary },
  fTxt:          { fontSize: 12, fontWeight: '600', color: color.textSecondary, flexShrink: 1 },
  fTxtOn:        { color: color.textInverse },
});
