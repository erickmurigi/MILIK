// Checkout (web POSTerminal checkout modal): customer, payment lines (split across methods, with the M-Pesa
// code / card auth the method needs), amount handed over with quick-cash buttons, change due, notes, SMS receipt.
import { ReactNode } from 'react';
import { View, Text, Pressable, Switch, StyleSheet } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import PosSheet, { Chip } from './PosSheet';
import CreditCustomerHint from './CreditCustomerHint';
import { Button, FieldRow, TextField, theme, tones } from '../milik';
import {
  changeDue, cleanPinInput, kes, payTotalOf, quickCash, type PayMethod, type PaymentLine,
} from '../../utils/pos';
import { r2 } from '../../utils/posPricing';

const { color, radius, space } = theme;
const money = (v: string) => v.replace(/[^\d.]/g, '');

export type CheckoutForm = {
  payments: PaymentLine[]; amountTendered: string; customerName: string; customerPhone: string; customerPin: string;
  orderRef: string; notes: string;
};

export default function CheckoutSheet({
  visible, onClose, grandTotal, methods, form, setForm, showPin, smsOn, setSmsOn, submitting, onComplete, overlay,
}: {
  visible: boolean; onClose: () => void; grandTotal: number; methods: PayMethod[];
  form: CheckoutForm; setForm: (patch: Partial<CheckoutForm>) => void; showPin: boolean;
  smsOn: boolean; setSmsOn: (v: boolean) => void; submitting: boolean; onComplete: () => void; overlay?: ReactNode;
}) {
  const { payments, amountTendered } = form;
  const payTotal = payTotalOf(payments);
  const change = changeDue(amountTendered, payments, grandTotal);
  const setPay = (i: number, patch: Partial<PaymentLine>) => setForm({ payments: payments.map((p, j) => (j === i ? { ...p, ...patch } : p)) });
  const allocated = r2(grandTotal - payTotal);
  const cashOnly = payments.length === 1 && payments[0].method === 'cash';
  const onCredit = payments.some((p) => p.method === 'credit');
  const creditAmount = r2(payments.reduce((t, p) => t + (p.method === 'credit' ? Number(p.amount || 0) : 0), 0));

  return (
    <PosSheet
      visible={visible}
      title={`Checkout — ${kes(grandTotal)}`}
      onClose={onClose}
      tall
      overlay={overlay}
      footer={(
        <Button
          title={submitting ? 'Processing…' : `Complete sale — ${kes(grandTotal)}`}
          icon="checkmark"
          flex
          loading={submitting}
          disabled={payTotal < grandTotal}
          onPress={onComplete}
        />
      )}
    >
      <FieldRow>
        <TextField label="Customer name" value={form.customerName} onChangeText={(v) => setForm({ customerName: v })} />
        <TextField label={onCredit ? 'Phone *' : 'Phone'} value={form.customerPhone} onChangeText={(v) => setForm({ customerPhone: v })} keyboardType="phone-pad" />
      </FieldRow>
      {onCredit ? (
        <CreditCustomerHint
          name={form.customerName}
          phone={form.customerPhone}
          creditAmount={creditAmount}
          onPick={(n, p) => setForm({ customerName: n, customerPhone: p || '' })}
        />
      ) : null}
      {showPin ? (
        <TextField
          label="Customer KRA PIN"
          hint="optional, for a tax invoice"
          value={form.customerPin}
          onChangeText={(v) => setForm({ customerPin: cleanPinInput(v) })}
          placeholder="A123456789B"
          autoCapitalize="characters"
          maxLength={11}
        />
      ) : null}
      <TextField label="Order / table / room ref" hint="optional" value={form.orderRef} onChangeText={(v) => setForm({ orderRef: v })} placeholder="e.g. Table 4, Room 12, Order #001" />

      <View style={{ gap: space.sm }}>
        <View style={s.head}>
          <Text style={s.headTxt}>PAYMENT</Text>
          <Pressable onPress={() => setForm({ payments: [...payments, { method: 'cash', amount: '' }] })} hitSlop={6} accessibilityRole="button">
            <Text style={s.link}>+ Split / add method</Text>
          </Pressable>
        </View>
        {payments.map((p, i) => {
          const m = methods.find((x) => x.code === p.method);
          return (
            <View key={i} style={s.payBox}>
              <View style={s.chips}>
                {methods.map((x) => <Chip key={x.code} label={x.name} active={p.method === x.code} onPress={() => setPay(i, { method: x.code })} />)}
                {payments.length > 1 ? (
                  <Pressable onPress={() => setForm({ payments: payments.filter((_, j) => j !== i) })} hitSlop={6} accessibilityLabel="Remove this payment" style={s.remove}>
                    <Ionicons name="close" size={18} color={tones.danger.fg} />
                  </Pressable>
                ) : null}
              </View>
              <FieldRow>
                <TextField prefix="KES" value={p.amount} onChangeText={(v) => setPay(i, { amount: money(v) })} keyboardType="decimal-pad" placeholder="0.00" />
                {m?.requireRef ? (
                  <TextField value={p.ref || ''} onChangeText={(v) => setPay(i, { ref: v.toUpperCase() })} placeholder={m.refLabel || 'Reference'} autoCapitalize="characters" />
                ) : null}
              </FieldRow>
            </View>
          );
        })}
        {payments.length > 1 ? (
          <Text style={[s.alloc, { color: allocated > 0 ? tones.warning.fg : allocated < 0 ? tones.danger.fg : tones.success.fg }]}>
            {allocated > 0 ? `Unallocated: ${kes(allocated)}` : allocated < 0 ? `Over-allocated by ${kes(Math.abs(allocated))}` : 'Fully allocated'}
          </Text>
        ) : null}
      </View>

      <FieldRow>
        <TextField label="Amount handed over" prefix="KES" value={amountTendered} onChangeText={(v) => setForm({ amountTendered: money(v) })} keyboardType="decimal-pad" />
        <View style={{ flex: 1, gap: 6 }}>
          <Text style={s.lbl}>Change</Text>
          <View style={[s.change, change < 0 ? s.changeBad : s.changeOk]}>
            <Text style={[s.changeTxt, { color: change < 0 ? tones.danger.fg : tones.success.fg }]}>{kes(Math.max(0, change))}</Text>
          </View>
        </View>
      </FieldRow>
      {/* one tap for the note the customer hands over (cash only) */}
      {cashOnly ? (
        <View style={s.chips}>
          {[grandTotal, ...quickCash(grandTotal)].map((n, i) => (
            <Chip key={n} label={i === 0 ? 'Exact' : n.toLocaleString('en-US')} active={Number(amountTendered) === n}
              onPress={() => setForm({ amountTendered: String(n), payments: [{ ...payments[0], amount: String(grandTotal) }] })} />
          ))}
        </View>
      ) : null}
      {payTotal < grandTotal ? <Text style={[s.alloc, { color: tones.danger.fg }]}>Short by {kes(grandTotal - payTotal)}</Text> : null}

      <TextField label="Notes" value={form.notes} onChangeText={(v) => setForm({ notes: v })} />
      <View style={s.smsRow}>
        <Ionicons name="chatbubble-ellipses-outline" size={16} color={color.primary} />
        <Text style={s.smsTxt}>Text the receipt to the customer’s phone{form.customerPhone ? '' : ' (enter a phone above)'}</Text>
        <Switch value={smsOn} onValueChange={setSmsOn} trackColor={{ true: color.primary, false: color.border }} thumbColor={color.surface} />
      </View>
    </PosSheet>
  );
}

const s = StyleSheet.create({
  head:      { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  headTxt:   { ...theme.type.overline },
  link:      { fontSize: 12.5, fontWeight: '700', color: color.primary },
  payBox:    { gap: space.sm, padding: space.sm, borderWidth: StyleSheet.hairlineWidth, borderColor: color.border, borderRadius: radius.md },
  chips:     { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  remove:    { marginLeft: 'auto', padding: 4 },
  alloc:     { fontSize: 12, fontWeight: '700' },
  lbl:       { fontSize: 12.5, fontWeight: '700', color: color.text },
  change:    { minHeight: theme.control.height, borderWidth: 1, borderRadius: radius.sm, justifyContent: 'center', alignItems: 'flex-end', paddingHorizontal: space.md },
  changeOk:  { borderColor: tones.success.border, backgroundColor: tones.success.bg },
  changeBad: { borderColor: tones.danger.border, backgroundColor: tones.danger.bg },
  changeTxt: { fontSize: 16, fontWeight: '800', fontVariant: ['tabular-nums'] },
  smsRow:    { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  smsTxt:    { flex: 1, fontSize: 12.5, color: color.textSecondary },
});
