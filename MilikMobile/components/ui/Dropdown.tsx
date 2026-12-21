import { useEffect, useMemo, useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, ScrollView,
  ActivityIndicator, StyleSheet,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Colors } from '../../constants/colors';

export type DropdownItem = { _id: string; label: string; sublabel?: string };

type Props = {
  label: string;
  placeholder?: string;
  selectedId?: string;
  selectedLabel?: string;
  items: DropdownItem[];
  onSelect: (item: DropdownItem) => void;
  onClear?: () => void;
  loading?: boolean;
  open: boolean;
  onToggle: () => void;
  required?: boolean;
  emptyText?: string;
  maxListHeight?: number;
  /** Server-side search: `items` are already the matches, so no local filtering; called with '' on pick/clear */
  onSearchChange?: (query: string) => void;
};

/** Rows drawn at a time; scrolling near the end draws the next lot. Drawing hundreds at once froze the form. */
const STEP = 40;

export function Dropdown({
  label,
  placeholder = 'Select…',
  selectedId,
  selectedLabel,
  items,
  onSelect,
  onClear,
  loading,
  open,
  onToggle,
  required,
  emptyText = 'No items found',
  maxListHeight = 210,
  onSearchChange,
}: Props) {
  const [query, setQueryState] = useState('');
  const setQuery = (q: string) => { setQueryState(q); onSearchChange?.(q); };

  const filtered = useMemo(() => {
    if (!query.trim() || onSearchChange) return items;
    const q = query.toLowerCase();
    return items.filter(
      (i) =>
        i.label.toLowerCase().includes(q) ||
        (i.sublabel ?? '').toLowerCase().includes(q),
    );
  }, [items, query, onSearchChange]);

  const [shown, setShown] = useState(STEP);
  useEffect(() => { setShown(STEP); }, [query, open, items]);

  const handleSelect = (item: DropdownItem) => {
    setQuery('');
    onSelect(item);
  };

  const handleClear = () => {
    setQuery('');
    onClear?.();
  };

  return (
    <View style={styles.wrapper}>
      <Text style={styles.fieldLabel}>
        {label}
        {required ? <Text style={{ color: Colors.danger }}> *</Text> : null}
      </Text>

      {/* Trigger */}
      <TouchableOpacity
        style={[
          styles.trigger,
          open && styles.triggerOpen,
          !!selectedId && styles.triggerFilled,
        ]}
        onPress={onToggle}
        activeOpacity={0.75}
      >
        {loading && !selectedId ? (
          <ActivityIndicator size="small" color={Colors.primary} style={{ marginRight: 4 }} />
        ) : (
          <Ionicons
            name="chevron-down"
            size={16}
            color={open ? Colors.primary : Colors.textMuted}
            style={{ transform: [{ rotate: open ? '180deg' : '0deg' }] }}
          />
        )}
        <Text
          style={[styles.triggerText, !!selectedId && styles.triggerTextFilled]}
          numberOfLines={1}
        >
          {selectedId ? selectedLabel : placeholder}
        </Text>
        {selectedId && onClear ? (
          <TouchableOpacity
            onPress={handleClear}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Ionicons name="close-circle" size={18} color={Colors.textMuted} />
          </TouchableOpacity>
        ) : null}
      </TouchableOpacity>

      {/* Panel */}
      {open ? (
        <View style={styles.panel}>
          <View style={styles.searchRow}>
            <Ionicons name="search-outline" size={14} color={Colors.textMuted} />
            <TextInput
              style={styles.searchInput}
              placeholder="Search…"
              placeholderTextColor={Colors.textMuted}
              value={query}
              onChangeText={setQuery}
              autoFocus
            />
            {query ? (
              <TouchableOpacity onPress={() => setQuery('')}>
                <Ionicons name="close-circle" size={14} color={Colors.textMuted} />
              </TouchableOpacity>
            ) : null}
          </View>

          <ScrollView
            style={{ maxHeight: maxListHeight }}
            keyboardShouldPersistTaps="handled"
            nestedScrollEnabled
            showsVerticalScrollIndicator={false}
            scrollEventThrottle={100}
            onScroll={({ nativeEvent: { contentOffset, contentSize, layoutMeasurement } }) => {
              if (shown < filtered.length && contentOffset.y + layoutMeasurement.height > contentSize.height - 400) setShown(shown + STEP);
            }}
          >
            {loading ? (
              <View style={styles.centerMsg}>
                <ActivityIndicator size="small" color={Colors.primary} />
              </View>
            ) : filtered.length === 0 ? (
              <View style={styles.centerMsg}>
                <Text style={styles.emptyText}>{emptyText}</Text>
              </View>
            ) : (
              filtered.slice(0, shown).map((item, idx) => {
                const active = selectedId === item._id;
                return (
                  <TouchableOpacity
                    key={item._id}
                    style={[
                      styles.item,
                      idx < filtered.length - 1 && styles.itemBorder,
                      active && styles.itemActive,
                    ]}
                    onPress={() => handleSelect(item)}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.itemLabel, active && styles.itemLabelActive]}>
                        {item.label}
                      </Text>
                      {item.sublabel ? (
                        <Text style={styles.itemSub}>{item.sublabel}</Text>
                      ) : null}
                    </View>
                    {active ? (
                      <Ionicons name="checkmark" size={16} color={Colors.primary} />
                    ) : null}
                  </TouchableOpacity>
                );
              })
            )}
          </ScrollView>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper:   { gap: 6 },
  fieldLabel:{ fontSize: 12.5, fontWeight: '700', color: Colors.text },

  trigger: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    backgroundColor: Colors.white, borderRadius: 4,
    borderWidth: 1, borderColor: '#CBD5E1',
    paddingHorizontal: 12, height: 44,
  },
  triggerOpen:   { borderColor: Colors.primary, borderBottomLeftRadius: 0, borderBottomRightRadius: 0 },
  triggerFilled: { borderColor: '#CBD5E1' },
  triggerText:   { flex: 1, fontSize: 14, color: Colors.textMuted },
  triggerTextFilled: { color: Colors.text, fontWeight: '600' },

  panel: {
    backgroundColor: Colors.white,
    borderWidth: 1, borderTopWidth: 0,
    borderColor: Colors.primary,
    borderBottomLeftRadius: 4, borderBottomRightRadius: 4,
    overflow: 'hidden',
  },

  searchRow: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    borderBottomWidth: 1, borderBottomColor: Colors.border,
    paddingHorizontal: 12, paddingVertical: 10,
  },
  searchInput: { flex: 1, fontSize: 13, color: Colors.text, paddingVertical: 0 },

  centerMsg: { padding: 20, alignItems: 'center' },
  emptyText: { fontSize: 13, color: Colors.textMuted },

  item: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingHorizontal: 14, paddingVertical: 12,
  },
  itemBorder: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.border },
  itemActive: { backgroundColor: Colors.primaryFaded },
  itemLabel:  { fontSize: 14, fontWeight: '600', color: Colors.text },
  itemLabelActive: { color: Colors.primary },
  itemSub:    { fontSize: 11, color: Colors.textMuted, marginTop: 1 },
});
