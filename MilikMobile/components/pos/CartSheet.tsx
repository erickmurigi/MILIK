// The sale being built: lines with qty − / +, a discount per unit on each line, the discount on the bill
// (% or KES), the order ref, totals (VAT included or on top) and Hold / Clear / Charge — the web till's right panel.
import { memo, useState, type ReactNode } from 'react';
import { View, Text, TextInput, Pressable, StyleSheet } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import PosSheet, { Chip, MoneyRow } from './PosSheet';
import { Button, TextField, theme, tones } from '../milik';
import { priceLine } from '../../utils/posPricing';
import { kes, type CartDiscount, type CartLine, type saleTotals } from '../../utils/pos';
import { serialsText } from '../../utils/inventory';

const { color, radius, space } = theme;

const num = (t: string) => { const v = Number(String(t).replace(/,/g, '')); return Number.isFinite(v) ? v : 0; };

const LineRow = memo(function LineRow({ line, pricesIncludeVat, onQty, onDiscount, onRemove, onSerials }: {
  line: CartLine; pricesIncludeVat: boolean;
  onQty: (key: number, qty: number) => void; onDiscount: (key: number, d: number) => void; onRemove: (key: number) => void;
  onSerials: (productId: string) => void;
}) {
  const { lineTotal } = priceLine(line, { pricesIncludeVat });
  const [qtyText, setQtyText] = useState<string | null>(null);
  const [discText, setDiscText] = useState<string | null>(null);
  return (
    <View style={s.line}>
      <View style={s.lineTop}>
        <View style={{ flex: 1 }}>
          <Text style={s.lineName} numberOfLines={1}>{line.productName}</Text>
          <Text style={s.lineSub}>@ {kes(line.unitPrice)}{line.vatRate ? ` · VAT ${line.vatRate}%` : ''}</Text>
          {line.serials?.length ? <Text style={s.lineSn} numberOfLines={2}>{serialsText(line.serials, 8)}</Text> : null}
        </View>
        <Text style={s.lineTotal}>{kes(lineTotal)}</Text>
        <Pressable onPress={() => onRemove(line._key)} hitSlop={8} accessibilityLabel={`Remove ${line.productName}`} style={s.trash}>
          <Ionicons name="trash-outline" size={17} color={tones.danger.fg} />
        </Pressable>
      </View>
      <View style={s.lineBottom}>
        {line.serials ? (
          <Pressable style={s.units} onPress={() => onSerials(line.productId)} accessibilityRole="button" accessibilityLabel={`Change the units of ${line.productName}`}>
            <Ionicons name="barcode-outline" size={16} color={color.primary} />
            <Text style={s.unitsTxt}>{line.qty} unit{line.qty === 1 ? '' : 's'}</Text>
          </Pressable>
        ) : (
        <View style={s.stepper}>
          <Pressable style={s.stepBtn} onPress={() => onQty(line._key, line.qty - 1)} accessibilityLabel="One less" hitSlop={4}>
            <Ionicons name="remove" size={18} color={color.text} />
          </Pressable>
          <TextInput
            style={s.qty}
            keyboardType="decimal-pad"
            value={qtyText ?? String(line.qty)}
            onChangeText={setQtyText}
            onEndEditing={() => { if (qtyText !== null) { onQty(line._key, num(qtyText)); setQtyText(null); } }}
            selectTextOnFocus
            accessibilityLabel="Quantity"
          />
          <Pressable style={s.stepBtn} onPress={() => onQty(line._key, line.qty + 1)} accessibilityLabel="One more" hitSlop={4}>
            <Ionicons name="add" size={18} color={color.text} />
          </Pressable>
        </View>
        )}
        <View style={s.discBox}>
          <Text style={s.discLbl}>Discount / unit</Text>
          <TextInput
            style={s.disc}
            keyboardType="decimal-pad"
            placeholder="0"
            placeholderTextColor={color.placeholder}
            value={discText ?? (line.discount ? String(line.discount) : '')}
            onChangeText={setDiscText}
            onEndEditing={() => { if (discText !== null) { onDiscount(line._key, num(discText)); setDiscText(null); } }}
            selectTextOnFocus
            accessibilityLabel="Discount per unit in KES"
          />
        </View>
      </View>
    </View>
  );
});

export default function CartSheet({
  visible, onClose, cart, totals, pricesIncludeVat, cartDiscount, setCartDiscount, orderRef, setOrderRef,
  onQty, onDiscount, onRemove, onSerials, onHold, onClear, onCharge, overlay,
}: {
  visible: boolean; onClose: () => void; cart: CartLine[]; totals: ReturnType<typeof saleTotals>; pricesIncludeVat: boolean;
  cartDiscount: CartDiscount; setCartDiscount: (d: CartDiscount) => void; orderRef: string; setOrderRef: (v: string) => void;
  onQty: (key: number, qty: number) => void; onDiscount: (key: number, d: number) => void; onRemove: (key: number) => void;
  onHold: () => void; onClear: () => void; onCharge: () => void;
  /** serial-tracked line: pick its units again */
  onSerials: (productId: string) => void;
  /** the serial picker, drawn inside this sheet (iOS shows a modal over a modal only that way) */
  overlay?: ReactNode;
}) {
  const count = cart.length;
  return (
    <PosSheet
      visible={visible}
      title="Current sale"
      subtitle={count ? `${count} item${count !== 1 ? 's' : ''}` : 'No items yet'}
      onClose={onClose}
      tall
      overlay={overlay}
      footer={(
        <>
          <Button title="Hold" icon="pause" variant="outline" onPress={onHold} disabled={!count} compact />
          <Button title="Clear" icon="trash-outline" variant="danger" onPress={onClear} disabled={!count} compact />
          <Button title={count ? `Charge ${kes(totals.grandTotal)}` : 'Add items'} variant="accent" flex onPress={onCharge} disabled={!count} compact />
        </>
      )}
    >
      <TextField label="For" value={orderRef} onChangeText={setOrderRef} placeholder="Table, room or order no. (optional)" />
      {count ? (
        <View style={s.lines}>
          {cart.map((l) => (
            <LineRow key={l._key} line={l} pricesIncludeVat={pricesIncludeVat} onQty={onQty} onDiscount={onDiscount} onRemove={onRemove} onSerials={onSerials} />
          ))}
        </View>
      ) : (
        <Text style={s.empty}>Scan a barcode, search, or tap a product to add it.</Text>
      )}
      {count ? (
        <View>
          <MoneyRow label="Subtotal" value={kes(totals.subtotal)} />
          {totals.totalLineDisc > 0 ? <MoneyRow label="Item discounts" value={`−${kes(totals.totalLineDisc)}`} tone="danger" /> : null}
          <View style={s.billRow}>
            <Text style={s.billLbl}>Discount on the bill</Text>
            <Chip label={cartDiscount.type === 'percent' ? '%' : 'KES'} onPress={() => setCartDiscount({ type: cartDiscount.type === 'percent' ? 'amount' : 'percent', value: '' })} />
            <TextInput
              style={s.billInput}
              keyboardType="decimal-pad"
              placeholder="0"
              placeholderTextColor={color.placeholder}
              value={cartDiscount.value}
              onChangeText={(v) => setCartDiscount({ ...cartDiscount, value: v.replace(/[^\d.]/g, '') })}
              accessibilityLabel="Discount on the bill"
            />
          </View>
          {totals.cartDiscAmt > 0 ? <MoneyRow label="Bill discount" value={`−${kes(totals.cartDiscAmt)}`} tone="danger" /> : null}
          {totals.totalVat > 0 ? <MoneyRow label={pricesIncludeVat ? 'VAT (included)' : 'VAT'} value={kes(totals.totalVat)} /> : null}
          <View style={s.totalRow}>
            <Text style={s.totalLbl}>TOTAL</Text>
            <Text style={s.totalVal}>{kes(totals.grandTotal)}</Text>
          </View>
        </View>
      ) : null}
    </PosSheet>
  );
}

const s = StyleSheet.create({
  lines:      { borderWidth: StyleSheet.hairlineWidth, borderColor: color.border, borderRadius: radius.md },
  line:       { paddingHorizontal: space.md, paddingVertical: space.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.divider, gap: 6 },
  lineTop:    { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  lineName:   { fontSize: 14, fontWeight: '700', color: color.text },
  lineSub:    { fontSize: 11.5, color: color.textMuted, marginTop: 1 },
  lineSn:     { fontSize: 11.5, color: color.textSecondary, marginTop: 2, letterSpacing: 0.2 },
  units:      { flexDirection: 'row', alignItems: 'center', gap: 6, height: 36, paddingHorizontal: space.md, borderWidth: 1, borderColor: color.primary, borderRadius: radius.sm },
  unitsTxt:   { fontSize: 13.5, fontWeight: '700', color: color.primary },
  lineTotal:  { fontSize: 14, fontWeight: '800', color: color.text, fontVariant: ['tabular-nums'] },
  trash:      { padding: 4 },
  lineBottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  stepper:    { flexDirection: 'row', alignItems: 'center' },
  stepBtn:    { width: 36, height: 36, borderWidth: 1, borderColor: color.border, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  qty:        { width: 56, height: 36, marginHorizontal: 4, borderWidth: 1, borderColor: color.border, borderRadius: radius.sm, textAlign: 'center', fontSize: 15, fontWeight: '700', color: color.text, paddingVertical: 0 },
  discBox:    { flexDirection: 'row', alignItems: 'center', gap: 6 },
  discLbl:    { fontSize: 11.5, color: color.textMuted },
  disc:       { width: 80, height: 36, borderWidth: 1, borderColor: color.border, borderRadius: radius.sm, textAlign: 'right', paddingHorizontal: 8, fontSize: 14, color: color.text, paddingVertical: 0 },
  empty:      { fontSize: 13, color: color.textMuted, textAlign: 'center', paddingVertical: space.xxl },
  billRow:    { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: 4 },
  billLbl:    { flex: 1, fontSize: 13, color: color.textSecondary },
  billInput:  { width: 96, height: 34, borderWidth: 1, borderColor: color.border, borderRadius: radius.sm, textAlign: 'right', paddingHorizontal: 8, fontSize: 14, color: color.text, paddingVertical: 0 },
  totalRow:   { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.border, marginTop: space.sm, paddingTop: space.sm },
  totalLbl:   { ...theme.type.overline, fontSize: 12 },
  totalVal:   { ...theme.type.amount, color: color.primary },
});
