import { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, Alert, KeyboardAvoidingView, Platform } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import api from '../../../../services/api';
import { DateField } from '../../../../components/ui/DateField';
import { Dropdown, DropdownItem } from '../../../../components/ui/Dropdown';
import {
  Screen, Section, TextField, FieldRow, FieldLabel, FormFooter, Button, IconButton, formStyles, theme,
} from '../../../../components/milik';
import { apiError, cleanDecimal, fmtKES, todayISO } from '../../../../utils/pmsFormat';
import {
  PAYMENT_METHOD_OPTIONS,
  VOUCHER_CATEGORY_OPTIONS,
  VOUCHER_CATEGORY_NEEDS_PROPERTY,
  VOUCHER_CATEGORY_IS_CONTROL,
} from '../../../../constants/accounting';

type VoucherLine = {
  id:                string;
  description:       string;
  amount:            string;
  whtRate:           string;
  expenseAccountId:  string;
  expenseAccountLbl: string;
  payableAccountId:  string;
  payableAccountLbl: string;
};
const mkLine = (): VoucherLine => ({
  id: String(Date.now() + Math.random()), description: '', amount: '', whtRate: '',
  expenseAccountId: '', expenseAccountLbl: '', payableAccountId: '', payableAccountLbl: '',
});

type OpenPicker =
  | 'category' | 'property' | 'provider'
  | { lineId: string; field: 'expense' | 'payable' }
  | null;

export default function NewVoucherScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{
    sourceRequisition?: string; title?: string; amount?: string; property?: string; serviceProvider?: string;
  }>();

  const [category,      setCategory]      = useState('');
  const [categoryLabel, setCategoryLabel] = useState('');

  const [properties,       setProperties]       = useState<DropdownItem[]>([]);
  const [propertiesLoading,setPropertiesLoading] = useState(false);
  const [propertyId,       setPropertyId]        = useState(params.property ?? '');
  const [propertyLabel,    setPropertyLabel]     = useState('');

  const [providers,          setProviders]          = useState<DropdownItem[]>([]);
  const [providersAvailable, setProvidersAvailable] = useState(true);
  const [providersLoading,   setProvidersLoading]   = useState(true);
  const [serviceProviderId,  setServiceProviderId]  = useState(params.serviceProvider ?? '');
  const [serviceProviderLbl, setServiceProviderLbl] = useState('');
  const [payeeFreeText,      setPayeeFreeText]      = useState(false);
  const [payeeName,          setPayeeName]          = useState('');

  const [accounts,        setAccounts]        = useState<DropdownItem[]>([]);
  const [accountsLoading, setAccountsLoading] = useState(false);

  const [dueDate,    setDueDate]    = useState(todayISO());
  const [paymentMethod, setPaymentMethod] = useState('bank_transfer');
  const [reference,  setReference]  = useState('');
  const [narration,  setNarration]  = useState(params.title ?? '');
  const [lines,      setLines]      = useState<VoucherLine[]>(() => {
    const first = mkLine();
    if (params.title)  first.description = params.title;
    if (params.amount) first.amount = params.amount;
    return [first];
  });
  const [submitting, setSubmitting] = useState(false);
  const [openPicker, setOpenPicker] = useState<OpenPicker>(null);

  const isControl        = VOUCHER_CATEGORY_IS_CONTROL.has(category);
  const needsProperty    = VOUCHER_CATEGORY_NEEDS_PROPERTY.has(category);
  const needsLineAccounts = !!category && !isControl;

  useEffect(() => {
    setPropertiesLoading(true);
    api.get('/properties', { params: { limit: 500 } })
      .then(({ data }) => {
        const rows: DropdownItem[] = (data.data ?? []).map((p: any) => ({ _id: p._id, label: p.propertyName, sublabel: p.propertyCode }));
        setProperties(rows);
        if (params.property) {
          const match = rows.find(r => r._id === params.property);
          if (match) setPropertyLabel(match.label);
        }
      })
      .catch((err) => Alert.alert('Could not load properties', apiError(err, 'Failed to load properties.')))
      .finally(() => setPropertiesLoading(false));

    // Service Providers lives behind the Accounts module — degrade to free-text payee if it's
    // not reachable (same pattern as the mobile maintenance vendor picker).
    api.get('/service-providers', { params: { active: 'true', limit: 200 } })
      .then(({ data }) => {
        const rows: DropdownItem[] = (data.data ?? []).map((p: any) => ({ _id: p._id, label: p.name, sublabel: p.category }));
        setProviders(rows);
        if (params.serviceProvider) {
          const match = rows.find(r => r._id === params.serviceProvider);
          if (match) setServiceProviderLbl(match.label);
        }
      })
      .catch(() => { setProvidersAvailable(false); setPayeeFreeText(true); })
      .finally(() => setProvidersLoading(false));

    setAccountsLoading(true);
    api.get('/chart-of-accounts', { params: { limit: 500 } })
      .then(({ data }) => {
        const raw = data?.data ?? data;
        const rows = Array.isArray(raw) ? raw : (raw?.accounts ?? []);
        setAccounts(rows.map((a: any) => ({ _id: a._id, label: a.name, sublabel: a.code })));
      })
      .catch((err) => Alert.alert('Could not load chart of accounts', apiError(err, 'Failed to load accounts.')))
      .finally(() => setAccountsLoading(false));
  }, []);

  const updateLine = (id: string, patch: Partial<VoucherLine>) =>
    setLines(prev => prev.map(l => l.id === id ? { ...l, ...patch } : l));

  const removeLine = (id: string) => {
    if (lines.length <= 1) return;
    setLines(prev => prev.filter(l => l.id !== id));
  };

  const lineAmount = (l: VoucherLine) => parseFloat(l.amount) || 0;
  const lineWht = (l: VoucherLine) => {
    const amt = lineAmount(l);
    const rate = parseFloat(l.whtRate) || 0;
    return Math.round(amt * rate) / 100;
  };
  const totalAmount = lines.reduce((s, l) => s + lineAmount(l), 0);
  const totalWht    = lines.reduce((s, l) => s + lineWht(l), 0);

  const handleSubmit = async () => {
    if (!category) { Alert.alert('Category needed', 'Select a voucher category.'); return; }
    if (needsProperty && !propertyId) { Alert.alert('Property needed', 'Select the property this voucher is for.'); return; }
    if (!payeeFreeText && !serviceProviderId) { Alert.alert('Payee needed', 'Select a payee, or switch to entering a name.'); return; }
    if (payeeFreeText && !payeeName.trim()) { Alert.alert('Payee needed', 'Enter the payee name.'); return; }
    if (!dueDate) { Alert.alert('Due date needed', 'Select a due date.'); return; }

    const validLines = lines.filter(l => lineAmount(l) > 0);
    if (validLines.length === 0) { Alert.alert('Amount needed', 'Add at least one line with an amount.'); return; }
    if (needsLineAccounts && validLines.some(l => !l.expenseAccountId)) {
      Alert.alert('Account needed', 'Choose an expense account for every line.');
      return;
    }

    setSubmitting(true);
    try {
      await api.post('/payment-vouchers', {
        category,
        property: needsProperty ? propertyId : undefined,
        serviceProvider: payeeFreeText ? undefined : serviceProviderId,
        payeeName: payeeFreeText ? payeeName.trim() : undefined,
        dueDate,
        paymentMethod,
        reference: reference.trim() || undefined,
        narration: narration.trim() || undefined,
        sourceRequisition: params.sourceRequisition || undefined,
        lines: validLines.map(l => ({
          description: l.description.trim(),
          amount: lineAmount(l),
          whtRate: parseFloat(l.whtRate) || 0,
          expenseAccount: needsLineAccounts ? (l.expenseAccountId || undefined) : undefined,
          payableAccount: needsLineAccounts ? (l.payableAccountId || undefined) : undefined,
        })),
      });
      router.back();
    } catch (err: unknown) {
      Alert.alert('Not saved', apiError(err, 'Failed to create voucher.'));
    } finally { setSubmitting(false); }
  };

  const isOpen = (p: Exclude<OpenPicker, null | { lineId: string; field: 'expense' | 'payable' }>) => openPicker === p;
  const isLineOpen = (lineId: string, field: 'expense' | 'payable') =>
    typeof openPicker === 'object' && openPicker !== null && openPicker.lineId === lineId && openPicker.field === field;

  return (
    <Screen>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={formStyles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <Section title="Category and payee">
            <View style={styles.body}>
              <Dropdown
                label="Voucher category"
                placeholder="Select category"
                selectedId={category}
                selectedLabel={categoryLabel}
                items={VOUCHER_CATEGORY_OPTIONS.map(c => ({ _id: c.key, label: c.label }))}
                open={isOpen('category')}
                required
                onToggle={() => setOpenPicker(isOpen('category') ? null : 'category')}
                onSelect={(item) => { setCategory(item._id); setCategoryLabel(item.label); setOpenPicker(null); }}
              />

              {needsProperty ? (
                <Dropdown
                  label="Property"
                  placeholder="Select property"
                  selectedId={propertyId}
                  selectedLabel={propertyLabel}
                  items={properties}
                  loading={propertiesLoading}
                  open={isOpen('property')}
                  required
                  onToggle={() => setOpenPicker(isOpen('property') ? null : 'property')}
                  onSelect={(item) => { setPropertyId(item._id); setPropertyLabel(item.label); setOpenPicker(null); }}
                  onClear={() => { setPropertyId(''); setPropertyLabel(''); }}
                />
              ) : null}

              {providersAvailable && !payeeFreeText ? (
                <View style={{ gap: space.sm }}>
                  <Dropdown
                    label="Payee (service provider)"
                    placeholder="Select service provider"
                    selectedId={serviceProviderId}
                    selectedLabel={serviceProviderLbl}
                    items={providers}
                    loading={providersLoading}
                    open={isOpen('provider')}
                    required
                    onToggle={() => setOpenPicker(isOpen('provider') ? null : 'provider')}
                    onSelect={(item) => { setServiceProviderId(item._id); setServiceProviderLbl(item.label); setOpenPicker(null); }}
                    onClear={() => { setServiceProviderId(''); setServiceProviderLbl(''); }}
                    emptyText="No service providers found"
                  />
                  <Pressable hitSlop={8} onPress={() => setPayeeFreeText(true)} accessibilityRole="button">
                    <Text style={styles.link}>Not listed? Enter a name instead</Text>
                  </Pressable>
                </View>
              ) : (
                <View style={{ gap: space.sm }}>
                  <TextField label="Payee" required placeholder="Payee name" value={payeeName} onChangeText={setPayeeName} />
                  {providersAvailable ? (
                    <Pressable hitSlop={8} onPress={() => setPayeeFreeText(false)} accessibilityRole="button">
                      <Text style={styles.link}>Choose from service providers instead</Text>
                    </Pressable>
                  ) : null}
                </View>
              )}
            </View>
          </Section>

          <Section title="Details">
            <View style={styles.body}>
              <FieldRow>
                <View style={{ flex: 1 }}><DateField label="Due date" value={dueDate} onChange={setDueDate} required /></View>
                <TextField label="Reference" value={reference} onChangeText={setReference} placeholder="Optional" />
              </FieldRow>
              <TextField label="Narration" value={narration} onChangeText={setNarration} placeholder="Purpose of payment" multiline />
              <View style={{ gap: space.sm }}>
                <FieldLabel label="Payment method" />
                <View style={styles.chipWrap}>
                  {PAYMENT_METHOD_OPTIONS.map(m => <Chip key={m.key} label={m.label} active={paymentMethod === m.key} onPress={() => setPaymentMethod(m.key)} />)}
                </View>
              </View>
            </View>
          </Section>

          <Section
            title="Lines"
            right={
              <Pressable hitSlop={10} onPress={() => setLines(prev => [...prev, mkLine()])} accessibilityRole="button" accessibilityLabel="Add line">
                <Text style={styles.link}>+ Add line</Text>
              </Pressable>
            }
          >
            {lines.map((line, i) => (
              <View key={line.id} style={[styles.line, i > 0 && styles.lineSep]}>
                <View style={styles.lineTop}>
                  <Text style={theme.type.overline}>Line {i + 1}</Text>
                  {lines.length > 1 ? <IconButton icon="trash-outline" tone="danger" label={`Remove line ${i + 1}`} onPress={() => removeLine(line.id)} /> : null}
                </View>
                <TextField value={line.description} onChangeText={v => updateLine(line.id, { description: v })} placeholder="Description" />
                <FieldRow>
                  <TextField
                    label="Amount"
                    prefix="KES"
                    value={line.amount}
                    onChangeText={v => updateLine(line.id, { amount: cleanDecimal(v) })}
                    keyboardType="decimal-pad"
                    placeholder="0.00"
                  />
                  <TextField
                    label="WHT %"
                    value={line.whtRate}
                    onChangeText={v => updateLine(line.id, { whtRate: cleanDecimal(v) })}
                    keyboardType="decimal-pad"
                    placeholder="0"
                    hint={lineWht(line) > 0 ? `WHT ${fmtKES(lineWht(line))} · net ${fmtKES(lineAmount(line) - lineWht(line))}` : undefined}
                  />
                </FieldRow>

                {needsLineAccounts ? (
                  <>
                    <Dropdown
                      label="Expense account"
                      placeholder="Select expense account"
                      selectedId={line.expenseAccountId}
                      selectedLabel={line.expenseAccountLbl}
                      items={accounts}
                      loading={accountsLoading}
                      open={isLineOpen(line.id, 'expense')}
                      required
                      onToggle={() => setOpenPicker(isLineOpen(line.id, 'expense') ? null : { lineId: line.id, field: 'expense' })}
                      onSelect={(item) => { updateLine(line.id, { expenseAccountId: item._id, expenseAccountLbl: item.label }); setOpenPicker(null); }}
                      onClear={() => updateLine(line.id, { expenseAccountId: '', expenseAccountLbl: '' })}
                    />
                    <Dropdown
                      label="Payable account (optional)"
                      placeholder="Uses company default if left blank"
                      selectedId={line.payableAccountId}
                      selectedLabel={line.payableAccountLbl}
                      items={accounts}
                      loading={accountsLoading}
                      open={isLineOpen(line.id, 'payable')}
                      onToggle={() => setOpenPicker(isLineOpen(line.id, 'payable') ? null : { lineId: line.id, field: 'payable' })}
                      onSelect={(item) => { updateLine(line.id, { payableAccountId: item._id, payableAccountLbl: item.label }); setOpenPicker(null); }}
                      onClear={() => updateLine(line.id, { payableAccountId: '', payableAccountLbl: '' })}
                    />
                  </>
                ) : null}
              </View>
            ))}

            <View style={styles.total}>
              <View style={{ flex: 1 }}>
                <Text style={styles.totalLbl}>Total</Text>
                {totalWht > 0 ? <Text style={styles.totalSub}>WHT {fmtKES(totalWht)} · net {fmtKES(totalAmount - totalWht)}</Text> : null}
              </View>
              <Text style={styles.totalVal}>{fmtKES(totalAmount)}</Text>
            </View>
          </Section>
        </ScrollView>

        <FormFooter>
          <Button title="Cancel" variant="outline" flex disabled={submitting} onPress={() => router.back()} />
          <Button title="Create voucher" icon="receipt-outline" flex loading={submitting} onPress={handleSubmit} />
        </FormFooter>
      </KeyboardAvoidingView>
    </Screen>
  );
}

/** Square selectable chip. */
function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      style={({ pressed }) => [styles.chip, active && styles.chipActive, pressed && !active && { backgroundColor: theme.color.pressed }]}
    >
      <Text style={[styles.chipTxt, active && styles.chipTxtActive]} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

const { color, space, radius } = theme;
const styles = StyleSheet.create({
  body:     { paddingVertical: space.md, gap: space.md },
  link:     { fontSize: 12.5, fontWeight: '700', color: color.primary },
  line:     { paddingVertical: space.md, gap: space.md },
  lineSep:  { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.divider },
  lineTop:  { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 32 },
  total:    { flexDirection: 'row', alignItems: 'center', paddingVertical: space.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.border },
  totalLbl: { fontSize: 13, fontWeight: '700', color: color.text },
  totalSub: { fontSize: 11.5, color: color.textMuted, marginTop: 2, fontVariant: ['tabular-nums'] },
  totalVal: { fontSize: 17, fontWeight: '800', color: color.text, fontVariant: ['tabular-nums'] },

  chipWrap:      { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  chip:          { height: 34, justifyContent: 'center', paddingHorizontal: space.md, borderRadius: radius.sm, borderWidth: 1, borderColor: color.border, backgroundColor: color.surface },
  chipActive:    { backgroundColor: color.primary, borderColor: color.primary },
  chipTxt:       { fontSize: 12.5, fontWeight: '600', color: color.textSecondary },
  chipTxtActive: { color: color.textInverse, fontWeight: '700' },
});
