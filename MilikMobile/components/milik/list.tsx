// List-screen pieces: search bar, filter tabs, stat strip and the standard row.
// A list is a flat white sheet of thin rows divided by hairlines (the mobile twin of the web
// MilikTable) — not a stack of floating rounded cards.
import { ReactNode, memo, startTransition, useEffect, useRef, useState } from 'react';
import { View, Text, TextInput, Pressable, ScrollView, StyleSheet } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { theme, tones, Tone } from '../../constants/theme';
import { StatusPill } from './primitives';

const { color, radius, space, type } = theme;
type IconName = keyof typeof Ionicons.glyphMap;

/* ── Search ─────────────────────────────────────────────────────────────── */

export function SearchBar({ value, onChangeText, placeholder = 'Search', right }: {
  value: string; onChangeText: (v: string) => void; placeholder?: string; right?: ReactNode;
}) {
  // The letters show at once; the screen behind (a whole list) catches up when the phone has a moment.
  const [text, setText] = useState(value);
  const sent = useRef(value);
  useEffect(() => {
    if (value !== sent.current) { sent.current = value; setText(value); } // cleared or set by the screen
  }, [value]);
  const type = (next: string) => {
    sent.current = next;
    setText(next);
    startTransition(() => onChangeText(next));
  };
  return (
    <View style={s.searchRow}>
      <View style={s.search}>
        <Ionicons name="search" size={16} color={color.textFaint} />
        <TextInput
          style={s.searchInput}
          value={text}
          onChangeText={type}
          placeholder={placeholder}
          placeholderTextColor={color.placeholder}
          returnKeyType="search"
          autoCorrect={false}
          clearButtonMode="never"
        />
        {text ? (
          <Pressable hitSlop={10} onPress={() => type('')} accessibilityLabel="Clear search">
            <Ionicons name="close-circle" size={17} color={color.textFaint} />
          </Pressable>
        ) : null}
      </View>
      {right}
    </View>
  );
}

/* ── Filter tabs (underline, orange indicator — like the web tab strip) ── */

export type FilterItem = { key: string; label: string; count?: number };

export function FilterTabs({ items, value, onChange }: {
  items: readonly FilterItem[]; value: string; onChange: (key: string) => void;
}) {
  return (
    <View style={s.tabsWrap}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.tabs}>
        {items.map((t) => {
          const active = t.key === value;
          return (
            <Pressable
              key={t.key || 'all'}
              onPress={() => onChange(t.key)}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              style={s.tab}
            >
              <Text style={[s.tabTxt, active && s.tabTxtActive]}>
                {t.label}{typeof t.count === 'number' ? <Text style={s.tabCount}>  {t.count}</Text> : null}
              </Text>
              <View style={[s.tabBar, active && s.tabBarActive]} />
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

/* ── Segmented control (compact secondary filter, e.g. a period) ─────── */

export function Segmented<K extends string>({ items, value, onChange, icon }: {
  items: readonly { key: K; label: string }[]; value: K; onChange: (k: K) => void; icon?: IconName;
}) {
  return (
    <View style={s.segWrap}>
      {icon ? <Ionicons name={icon} size={14} color={color.textFaint} /> : null}
      <View style={s.seg}>
        {items.map((it, i) => {
          const active = it.key === value;
          return (
            <Pressable
              key={it.key}
              onPress={() => onChange(it.key)}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              style={[s.segItem, i > 0 && s.segDivider, active && s.segActive]}
            >
              <Text style={[s.segTxt, active && s.segTxtActive]} numberOfLines={1}>{it.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/* ── Stat strip (neutral figures, like the web toolbar stat chips) ──────── */

export function StatStrip({ items }: { items: { label: string; value: string; tone?: Tone }[] }) {
  if (!items.length) return null;
  return (
    <View style={s.stats}>
      {items.map((it, i) => (
        <View key={it.label} style={[s.stat, i > 0 && s.statDivider]}>
          <Text style={type.overline} numberOfLines={1}>{it.label}</Text>
          <Text style={[s.statValue, it.tone && { color: tones[it.tone].fg }]} numberOfLines={1} adjustsFontSizeToFit>
            {it.value}
          </Text>
        </View>
      ))}
    </View>
  );
}

/* ── Row ────────────────────────────────────────────────────────────────── */

export type ListRowProps = {
  title: string;
  /** small grey reference above the title, e.g. a voucher or invoice number */
  overline?: string;
  subtitle?: string | null;
  /** muted third line: dates, counts */
  meta?: string | null;
  amount?: string;
  amountTone?: Tone;
  status?: string | null;
  statusLabel?: string;
  statusTone?: Tone;
  leadingIcon?: IconName;
  /** extra element under the right column (e.g. a tag) */
  right?: ReactNode;
  onPress?: () => void;
  chevron?: boolean;
};

export const ListRow = memo(function ListRow({
  title, overline, subtitle, meta, amount, amountTone, status, statusLabel, statusTone,
  leadingIcon, right, onPress, chevron,
}: ListRowProps) {
  const hasRight = amount || status || statusLabel || right;
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      style={({ pressed }) => [s.row, pressed && s.rowPressed]}
      accessibilityRole={onPress ? 'button' : undefined}
    >
      {leadingIcon ? (
        <View style={s.lead}><Ionicons name={leadingIcon} size={17} color={color.primary} /></View>
      ) : null}
      <View style={s.rowMain}>
        {overline ? <Text style={s.rowOverline} numberOfLines={1}>{overline}</Text> : null}
        <Text style={s.rowTitle} numberOfLines={1}>{title}</Text>
        {subtitle ? <Text style={s.rowSub} numberOfLines={1}>{subtitle}</Text> : null}
        {meta ? <Text style={s.rowMeta} numberOfLines={1}>{meta}</Text> : null}
      </View>
      {hasRight ? (
        <View style={s.rowRight}>
          {amount ? (
            <Text style={[s.rowAmount, amountTone && { color: tones[amountTone].fg }]} numberOfLines={1}>{amount}</Text>
          ) : null}
          {status || statusLabel ? <StatusPill status={status} label={statusLabel} tone={statusTone} size="sm" /> : null}
          {right}
        </View>
      ) : null}
      {chevron ? <Ionicons name="chevron-forward" size={15} color={color.textFaint} style={{ marginLeft: 2 }} /> : null}
    </Pressable>
  );
});

export const RowSeparator = () => <View style={s.sep} />;

/** Spread on every endless FlatList: renders about four screens either way instead of ten. */
export const longList = { initialNumToRender: 12, maxToRenderPerBatch: 12, windowSize: 9 } as const;

/** Wraps a FlatList's rows in a white sheet with top/bottom hairlines. Use as contentContainerStyle helpers. */
export const listStyles = StyleSheet.create({
  content:     { paddingBottom: 110 },
  contentNoFab: { paddingBottom: 32 },
  sheet:       { backgroundColor: color.surface, borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: color.border },
});

/* ── Styles ─────────────────────────────────────────────────────────────── */

const s = StyleSheet.create({
  searchRow:   { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.sm, backgroundColor: color.surface },
  search:      { flex: 1, height: 40, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, borderRadius: radius.sm, backgroundColor: color.surfaceAlt, borderWidth: StyleSheet.hairlineWidth, borderColor: color.border },
  searchInput: { flex: 1, fontSize: 14, color: color.text, paddingVertical: 0 },

  tabsWrap:     { backgroundColor: color.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border },
  tabs:         { paddingHorizontal: space.sm },
  tab:          { paddingHorizontal: space.md, paddingTop: 10 },
  tabTxt:       { fontSize: 13, fontWeight: '600', color: color.textMuted, paddingBottom: 9 },
  tabTxtActive: { color: color.primary, fontWeight: '800' },
  tabCount:     { fontSize: 11, fontWeight: '700', color: color.textFaint },
  tabBar:       { height: 2.5, borderRadius: 1, backgroundColor: 'transparent' },
  tabBarActive: { backgroundColor: color.accent },

  segWrap:      { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.lg, paddingVertical: space.sm, backgroundColor: color.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border },
  seg:          { flex: 1, flexDirection: 'row', borderWidth: 1, borderColor: color.border, borderRadius: radius.sm, overflow: 'hidden' },
  segItem:      { flex: 1, height: 30, alignItems: 'center', justifyContent: 'center', backgroundColor: color.surface },
  segDivider:   { borderLeftWidth: 1, borderLeftColor: color.border },
  segActive:    { backgroundColor: color.primary },
  segTxt:       { fontSize: 12, fontWeight: '600', color: color.textSecondary },
  segTxtActive: { color: '#fff', fontWeight: '700' },

  stats:       { flexDirection: 'row', backgroundColor: color.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border, paddingVertical: space.md },
  stat:        { flex: 1, paddingHorizontal: space.lg, gap: 3 },
  statDivider: { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: color.border },
  statValue:   { fontSize: 15, fontWeight: '800', color: color.text, fontVariant: ['tabular-nums'] },

  row:         { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: 11, backgroundColor: color.surface, minHeight: 56 },
  rowPressed:  { backgroundColor: color.pressed },
  lead:        { width: 34, height: 34, borderRadius: radius.sm, backgroundColor: color.primaryTint, alignItems: 'center', justifyContent: 'center' },
  rowMain:     { flex: 1, minWidth: 0, gap: 1 },
  rowOverline: { fontSize: 10.5, fontWeight: '700', color: color.textFaint, letterSpacing: 0.4 },
  rowTitle:    { fontSize: 14.5, fontWeight: '600', color: color.text },
  rowSub:      { fontSize: 12.5, color: color.textMuted },
  rowMeta:     { fontSize: 11.5, color: color.textFaint, marginTop: 1 },
  rowRight:    { alignItems: 'flex-end', gap: 5, maxWidth: '45%' },
  rowAmount:   { fontSize: 14.5, fontWeight: '800', color: color.text, fontVariant: ['tabular-nums'] },

  sep: { height: StyleSheet.hairlineWidth, backgroundColor: color.divider, marginLeft: space.lg },
});
