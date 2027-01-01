// Credit customer search under the checkout's name/phone (web components/pos/CreditCustomerPicker.jsx).
// Shown when a payment line is Credit: lists known credit customers as the cashier types, with what each
// owes; tapping one fills name + phone exactly. A matched phone shows owed / oldest / limit, and a warning
// when this sale takes them over the limit (the server then asks for a manager's PIN).
import { useEffect, useMemo, useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { theme, tones } from '../milik';
import { posApi } from '../../services/posApi';
import { kes, normalizePhone, type CreditCustomerHit } from '../../utils/pos';

const { color, radius, space } = theme;

export default function CreditCustomerHint({ name, phone, creditAmount, onPick }: {
  name: string; phone: string; creditAmount: number; onPick: (name: string, phone: string) => void;
}) {
  const digits = phone.replace(/\D/g, '');
  const raw = (digits.length >= 3 ? phone : name).trim();
  const [term, setTerm] = useState(raw);
  const [found, setFound] = useState<CreditCustomerHit[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => { const t = setTimeout(() => setTerm(raw), 300); return () => clearTimeout(t); }, [raw]);
  useEffect(() => {
    if (term.length < 2) { setFound([]); return; }
    const ctl = new AbortController();
    setBusy(true);
    posApi.lookupCreditCustomers(term, ctl.signal)
      .then(setFound)
      .catch(() => {})
      .finally(() => { if (!ctl.signal.aborted) setBusy(false); });
    return () => ctl.abort();
  }, [term]);

  const typed = normalizePhone(phone);
  const match = useMemo(() => (typed ? found.find((c) => normalizePhone(c.customerPhone) === typed) : undefined), [found, typed]);
  const after = match ? match.owes + creditAmount : 0;
  const over = Boolean(match && match.creditLimit !== null && after > match.creditLimit + 0.009);

  return (
    <View style={[s.box, over && s.boxBad]}>
      {match ? (
        <>
          <Text style={s.line}>
            <Text style={s.name}>{match.customerName}</Text>
            {` · owes ${kes(match.owes)}`}
            {match.oldestDays > 0 ? ` · oldest ${match.oldestDays} day${match.oldestDays === 1 ? '' : 's'}` : ''}
            {match.creditLimit !== null ? ` · limit ${kes(match.creditLimit)}` : ''}
          </Text>
          {over ? <Text style={s.bad}>This sale takes them to {kes(after)}, over the limit: a manager must approve.</Text> : null}
        </>
      ) : found.length ? (
        found.slice(0, 5).map((c) => (
          <Pressable key={c.key} onPress={() => onPick(c.customerName, c.customerPhone)} style={({ pressed }) => [s.row, pressed && { opacity: 0.6 }]}>
            <Text style={s.rowName} numberOfLines={1}>
              <Text style={s.name}>{c.customerName}</Text> · {c.customerPhone || 'no phone'}
            </Text>
            <Text style={[s.owes, c.overLimit && s.bad]}>{c.owes > 0 ? kes(c.owes) : 'Paid up'}</Text>
          </Pressable>
        ))
      ) : (
        <Text style={s.muted}>
          {busy ? 'Looking up…' : term.length >= 2 ? 'New credit customer: enter their name and phone.' : "Type the customer's name or phone to find them."}
        </Text>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  box:     { gap: 4, padding: space.sm, borderWidth: StyleSheet.hairlineWidth, borderColor: color.border, borderRadius: radius.sm, backgroundColor: color.background },
  boxBad:  { borderColor: tones.danger.border, backgroundColor: tones.danger.bg },
  line:    { fontSize: 12.5, color: color.text },
  name:    { fontWeight: '700', color: color.text },
  row:     { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: 6 },
  rowName: { flex: 1, fontSize: 12.5, color: color.textSecondary },
  owes:    { fontSize: 12.5, fontWeight: '700', color: color.text, fontVariant: ['tabular-nums'] },
  bad:     { fontSize: 12.5, fontWeight: '700', color: tones.danger.fg },
  muted:   { fontSize: 12.5, color: color.textSecondary },
});
