// Smaller pieces of the till screen: a product button, a search result row, held sales, the till menu.
import { memo } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import PosSheet from './PosSheet';
import { Button, theme, tones } from '../milik';
import { heldTotal, kes, stockOf, stockState, type HeldSale, type PosProduct } from '../../utils/pos';
import { fmtQty } from '../../utils/inventory';

const { color, radius, space } = theme;
type IconName = keyof typeof Ionicons.glyphMap;

export const ProductCard = memo(function ProductCard({ product, onAdd, width }: { product: PosProduct; onAdd: (p: PosProduct) => void; width: number }) {
  const st = stockState(product);
  const qty = stockOf(product);
  const out = st === 'out';
  return (
    <Pressable
      onPress={() => onAdd(product)}
      disabled={out}
      accessibilityRole="button"
      accessibilityLabel={`${product.name}, ${kes(product.sellingPrice)}${out ? ', out of stock' : ''}`}
      style={({ pressed }) => [s.card, { width }, out && s.cardOut, pressed && !out && s.cardPressed]}
    >
      <Text style={s.cardName} numberOfLines={2}>{product.name}</Text>
      {product.sku ? <Text style={s.cardSku} numberOfLines={1}>{product.sku}</Text> : null}
      <View style={s.cardFoot}>
        <Text style={s.cardPrice} numberOfLines={1}>{kes(product.sellingPrice)}</Text>
        {st !== 'none' ? (
          <Text style={[s.cardStock, st === 'out' ? { color: tones.danger.fg } : st === 'low' ? { color: tones.warning.fg } : null]} numberOfLines={1}>
            {out ? 'Out of stock' : `${fmtQty(qty)} ${product.unitOfMeasure || ''}`}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
});

export const SearchRow = memo(function SearchRow({ product, onAdd }: { product: PosProduct; onAdd: (p: PosProduct) => void }) {
  return (
    <Pressable onPress={() => onAdd(product)} style={({ pressed }) => [s.sRow, pressed && { backgroundColor: color.pressed }]} accessibilityRole="button">
      <View style={{ flex: 1 }}>
        <Text style={s.sName} numberOfLines={1}>{product.name}</Text>
        <Text style={s.sSub} numberOfLines={1}>{product.sku || ''} · {product.unitOfMeasure || 'Unit'}</Text>
      </View>
      <Text style={s.sPrice}>{kes(product.sellingPrice)}</Text>
    </Pressable>
  );
});

export function HeldSheet({ visible, held, now, onClose, onResume, onDiscard }: {
  visible: boolean; held: HeldSale[]; /** when the list was opened, for "5m ago" */ now: number; onClose: () => void; onResume: (h: HeldSale) => void; onDiscard: (id: number) => void;
}) {
  return (
    <PosSheet visible={visible} title={`Held sales — ${held.length}`} onClose={onClose}>
      {!held.length ? <Text style={s.empty}>No sales on hold.</Text> : held.map((h) => {
        const mins = Math.round((now - new Date(h.parkedAt).getTime()) / 60000);
        return (
          <View key={h.id} style={s.held}>
            <View style={{ flex: 1 }}>
              <Text style={s.sName}>{h.label}</Text>
              <Text style={s.sSub}>{h.cart.length} item{h.cart.length !== 1 ? 's' : ''} · {kes(heldTotal(h))} · {mins < 1 ? 'just now' : `${mins}m ago`}</Text>
              <Text style={s.sSub} numberOfLines={1}>{h.cart.slice(0, 3).map((l) => l.productName).join(', ')}{h.cart.length > 3 ? ` +${h.cart.length - 3} more` : ''}</Text>
            </View>
            <Button title="Resume" icon="play" compact onPress={() => onResume(h)} />
            <Pressable onPress={() => onDiscard(h.id)} hitSlop={8} accessibilityLabel="Discard this held sale" style={{ padding: 6 }}>
              <Ionicons name="trash-outline" size={18} color={tones.danger.fg} />
            </Pressable>
          </View>
        );
      })}
    </PosSheet>
  );
}

export type MenuAction = { key: string; label: string; sub?: string; icon: IconName; danger?: boolean; badge?: number };

export function TillMenu({ visible, actions, onPick, onClose }: { visible: boolean; actions: MenuAction[]; onPick: (key: string) => void; onClose: () => void }) {
  return (
    <PosSheet visible={visible} title="Till" onClose={onClose}>
      <View style={s.menu}>
        {actions.map((a, i) => (
          <Pressable key={a.key} onPress={() => onPick(a.key)} style={({ pressed }) => [s.mRow, i > 0 && s.sep, pressed && { backgroundColor: color.pressed }]} accessibilityRole="button">
            <Ionicons name={a.icon} size={19} color={a.danger ? tones.danger.fg : color.primary} />
            <View style={{ flex: 1 }}>
              <Text style={[s.mLabel, a.danger && { color: tones.danger.fg }]}>{a.label}</Text>
              {a.sub ? <Text style={s.sSub}>{a.sub}</Text> : null}
            </View>
            {a.badge ? <View style={s.badge}><Text style={s.badgeTxt}>{a.badge}</Text></View> : null}
            <Ionicons name="chevron-forward" size={15} color={color.textFaint} />
          </Pressable>
        ))}
      </View>
    </PosSheet>
  );
}

const s = StyleSheet.create({
  card:        { minHeight: 92, padding: space.sm + 2, borderWidth: StyleSheet.hairlineWidth, borderColor: color.border, borderRadius: radius.md, backgroundColor: color.surface, gap: 3 },
  cardPressed: { borderColor: color.primary, backgroundColor: color.primaryTint },
  cardOut:     { backgroundColor: tones.danger.bg, borderColor: tones.danger.border, opacity: 0.6 },
  cardName:    { fontSize: 13, fontWeight: '700', color: color.text, lineHeight: 17 },
  cardSku:     { fontSize: 10.5, color: color.textFaint },
  cardFoot:    { marginTop: 'auto', gap: 1 },
  cardPrice:   { fontSize: 14, fontWeight: '800', color: color.primary, fontVariant: ['tabular-nums'] },
  cardStock:   { fontSize: 10.5, fontWeight: '700', color: color.textFaint },
  sRow:        { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.lg, paddingVertical: space.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.divider, backgroundColor: color.surface },
  sName:       { fontSize: 13.5, fontWeight: '700', color: color.text },
  sSub:        { fontSize: 11.5, color: color.textMuted, marginTop: 1 },
  sPrice:      { fontSize: 13.5, fontWeight: '800', color: color.primary, fontVariant: ['tabular-nums'] },
  empty:       { fontSize: 13, color: color.textMuted, textAlign: 'center', paddingVertical: space.xl },
  held:        { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.divider },
  menu:        { borderWidth: StyleSheet.hairlineWidth, borderColor: color.border, borderRadius: radius.md },
  mRow:        { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.md, minHeight: 52 },
  sep:         { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.divider },
  mLabel:      { fontSize: 14, fontWeight: '700', color: color.text },
  badge:       { minWidth: 20, height: 20, paddingHorizontal: 5, borderRadius: radius.sm, backgroundColor: color.accent, alignItems: 'center', justifyContent: 'center' },
  badgeTxt:    { fontSize: 11, fontWeight: '800', color: color.textInverse },
});
