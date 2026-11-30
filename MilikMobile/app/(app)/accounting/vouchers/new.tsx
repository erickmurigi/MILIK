import { useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TextInput, TouchableOpacity,
  ActivityIndicator, Alert, KeyboardAvoidingView, Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import api from '../../../../services/api';
import { DateField } from '../../../../components/ui/DateField';
import { Dropdown, DropdownItem } from '../../../../components/ui/Dropdown';
import { apiError, cleanDecimal, fmtKES, todayISO } from '../../../../utils/pmsFormat';
import {
  PAYMENT_METHOD_OPTIONS,
  VOUCHER_CATEGORY_OPTIONS,
  VOUCHER_CATEGORY_NEEDS_PROPERTY,
  VOUCHER_CATEGORY_IS_CONTROL,
} from '../../../../constants/accounting';

const AC  = '#064E3B';
const ACL = '#ECFDF5';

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
    if (!category) { Alert.alert('Required', 'Select a voucher category.'); return; }
    if (needsProperty && !propertyId) { Alert.alert('Required', 'Select the property this voucher is for.'); return; }
    if (!payeeFreeText && !serviceProviderId) { Alert.alert('Required', 'Select a payee, or switch to entering a name.'); return; }
    if (payeeFreeText && !payeeName.trim()) { Alert.alert('Required', 'Enter the payee name.'); return; }
    if (!dueDate) { Alert.alert('Required', 'Select a due date.'); return; }

    const validLines = lines.filter(l => lineAmount(l) > 0);
    if (validLines.length === 0) { Alert.alert('Required', 'Add at least one line with an amount.'); return; }
    if (needsLineAccounts && validLines.some(l => !l.expenseAccountId)) {
      Alert.alert('Required', 'Choose an expense account for every line.');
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
      Alert.alert('Error', apiError(err, 'Failed to create voucher.'));
    } finally { setSubmitting(false); }
  };

  const isOpen = (p: Exclude<OpenPicker, null | { lineId: string; field: 'expense' | 'payable' }>) => openPicker === p;
  const isLineOpen = (lineId: string, field: 'expense' | 'payable') =>
    typeof openPicker === 'object' && openPicker !== null && openPicker.lineId === lineId && openPicker.field === field;

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>

          <View style={styles.section}>
            <Text style={styles.sectionLabel}>CATEGORY</Text>
            <Dropdown
              label="VOUCHER CATEGORY"
              placeholder="Select category"
              selectedId={category}
              selectedLabel={categoryLabel}
              items={VOUCHER_CATEGORY_OPTIONS.map(c => ({ _id: c.key, label: c.label }))}
              open={isOpen('category')}
              required
              onToggle={() => setOpenPicker(isOpen('category') ? null : 'category')}
              onSelect={(item) => { setCategory(item._id); setCategoryLabel(item.label); setOpenPicker(null); }}
            />
          </View>

          {needsProperty ? (
            <View style={styles.section}>
              <Dropdown
                label="PROPERTY"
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
            </View>
          ) : null}

          <View style={styles.section}>
            <Text style={styles.sectionLabel}>PAYEE <Text style={{ color: '#DC2626' }}>*</Text></Text>
            {providersAvailable && !payeeFreeText ? (
              <>
                <Dropdown
                  label="SERVICE PROVIDER"
                  placeholder="Select service provider"
                  selectedId={serviceProviderId}
                  selectedLabel={serviceProviderLbl}
                  items={providers}
                  loading={providersLoading}
                  open={isOpen('provider')}
                  onToggle={() => setOpenPicker(isOpen('provider') ? null : 'provider')}
                  onSelect={(item) => { setServiceProviderId(item._id); setServiceProviderLbl(item.label); setOpenPicker(null); }}
                  onClear={() => { setServiceProviderId(''); setServiceProviderLbl(''); }}
                  emptyText="No service providers found"
                />
                <TouchableOpacity onPress={() => setPayeeFreeText(true)}>
                  <Text style={styles.toggleLink}>Not listed? Enter a name instead</Text>
                </TouchableOpacity>
              </>
            ) : (
              <>
                <TextInput
                  style={styles.input}
                  placeholder="Payee name"
                  placeholderTextColor="#94A3B8"
                  value={payeeName}
                  onChangeText={setPayeeName}
                />
                {providersAvailable ? (
                  <TouchableOpacity onPress={() => setPayeeFreeText(false)}>
                    <Text style={styles.toggleLink}>Choose from service providers instead</Text>
                  </TouchableOpacity>
                ) : null}
              </>
            )}
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionLabel}>DETAILS</Text>
            <View style={styles.row2}>
              <View style={{ flex: 1 }}>
                <DateField label="DUE DATE" value={dueDate} onChange={setDueDate} required />
              </View>
              <View style={{ flex: 1, gap: 6 }}>
                <Text style={styles.label}>REFERENCE</Text>
                <TextInput style={styles.input} value={reference} onChangeText={setReference} placeholder="Optional" placeholderTextColor="#94A3B8" />
              </View>
            </View>
            <View style={{ gap: 6 }}>
              <Text style={styles.label}>Narration</Text>
              <TextInput style={[styles.input, styles.textarea]} value={narration} onChangeText={setNarration} placeholder="Purpose of payment..." placeholderTextColor="#94A3B8" multiline numberOfLines={2} textAlignVertical="top" />
            </View>
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionLabel}>PAYMENT METHOD</Text>
            <View style={styles.methodGrid}>
              {PAYMENT_METHOD_OPTIONS.map(m => (
                <TouchableOpacity
                  key={m.key}
                  style={[styles.methodChip, paymentMethod === m.key && styles.methodChipActive]}
                  onPress={() => setPaymentMethod(m.key)}
                >
                  <Text style={[styles.methodChipTxt, paymentMethod === m.key && { color: '#fff' }]}>{m.label}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>

          <View style={styles.section}>
            <View style={styles.linesHeader}>
              <Text style={styles.sectionLabel}>LINES</Text>
              <TouchableOpacity style={styles.addBtn} onPress={() => setLines(prev => [...prev, mkLine()])}>
                <Ionicons name="add" size={14} color={AC} />
                <Text style={styles.addBtnTxt}>Add Line</Text>
              </TouchableOpacity>
            </View>

            {lines.map((line, i) => (
              <View key={line.id} style={styles.lineCard}>
                <View style={styles.lineTop}>
                  <Text style={styles.lineNum}>Line #{i + 1}</Text>
                  {lines.length > 1 && (
                    <TouchableOpacity onPress={() => removeLine(line.id)}>
                      <Ionicons name="close-circle" size={17} color="#DC2626" />
                    </TouchableOpacity>
                  )}
                </View>
                <TextInput
                  style={styles.input}
                  value={line.description} onChangeText={v => updateLine(line.id, { description: v })}
                  placeholder="Description" placeholderTextColor="#94A3B8"
                />
                <View style={styles.row2}>
                  <View style={{ flex: 1, gap: 4 }}>
                    <Text style={styles.label}>Amount (KES)</Text>
                    <TextInput
                      style={styles.input} value={line.amount}
                      onChangeText={v => updateLine(line.id, { amount: cleanDecimal(v) })}
                      keyboardType="decimal-pad" placeholder="0.00" placeholderTextColor="#94A3B8"
                    />
                  </View>
                  <View style={{ flex: 1, gap: 4 }}>
                    <Text style={styles.label}>WHT % (optional)</Text>
                    <TextInput
                      style={styles.input} value={line.whtRate}
                      onChangeText={v => updateLine(line.id, { whtRate: cleanDecimal(v) })}
                      keyboardType="decimal-pad" placeholder="0" placeholderTextColor="#94A3B8"
                    />
                  </View>
                </View>
                {lineWht(line) > 0 ? (
                  <Text style={styles.lineWhtNote}>WHT: {fmtKES(lineWht(line))} · Net: {fmtKES(lineAmount(line) - lineWht(line))}</Text>
                ) : null}

                {needsLineAccounts ? (
                  <>
                    <Dropdown
                      label="EXPENSE ACCOUNT"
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
                      label="PAYABLE ACCOUNT (OPTIONAL)"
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

            <View style={styles.grandTotal}>
              <View>
                <Text style={styles.grandTotalLabel}>TOTAL</Text>
                {totalWht > 0 ? <Text style={styles.grandTotalSub}>WHT {fmtKES(totalWht)} · Net {fmtKES(totalAmount - totalWht)}</Text> : null}
              </View>
              <Text style={styles.grandTotalValue}>{fmtKES(totalAmount)}</Text>
            </View>
          </View>
        </ScrollView>

        <View style={styles.footer}>
          <TouchableOpacity style={[styles.submitBtn, submitting && { opacity: 0.6 }]} onPress={handleSubmit} disabled={submitting}>
            {submitting ? <ActivityIndicator color="#fff" size="small" /> : (
              <>
                <Ionicons name="receipt-outline" size={18} color="#fff" />
                <Text style={styles.submitTxt}>Create Voucher</Text>
              </>
            )}
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe:   { flex: 1, backgroundColor: '#F0FDF4' },
  scroll: { padding: 16, gap: 20, paddingBottom: 16 },
  section:      { gap: 10 },
  sectionLabel: { fontSize: 10, fontWeight: '800', letterSpacing: 1.2, color: '#94A3B8' },
  label:        { fontSize: 12, fontWeight: '700', color: '#475569' },
  row2:         { flexDirection: 'row', gap: 10 },
  input: { backgroundColor: '#fff', borderRadius: 10, borderWidth: 1.5, borderColor: '#E2E8F0', paddingHorizontal: 12, paddingVertical: 11, fontSize: 14, color: '#0F172A' },
  textarea:    { minHeight: 72, paddingTop: 11 },
  toggleLink:  { fontSize: 12, fontWeight: '700', color: AC },
  methodGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  methodChip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, backgroundColor: '#fff', borderWidth: 1.5, borderColor: '#E2E8F0' },
  methodChipActive: { backgroundColor: AC, borderColor: AC },
  methodChipTxt: { fontSize: 13, fontWeight: '700', color: '#475569' },
  linesHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  addBtn:      { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: ACL, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 },
  addBtnTxt:   { fontSize: 12, fontWeight: '700', color: AC },
  lineCard:    { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E2E8F0', padding: 12, gap: 10 },
  lineTop:     { flexDirection: 'row', justifyContent: 'space-between' },
  lineNum:     { fontSize: 11, fontWeight: '700', color: '#94A3B8' },
  lineWhtNote: { fontSize: 11, color: '#D97706', fontWeight: '600' },
  grandTotal:  { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: ACL, borderRadius: 12, padding: 14 },
  grandTotalLabel:{ fontSize: 12, fontWeight: '700', color: AC },
  grandTotalSub:  { fontSize: 11, color: AC, marginTop: 2 },
  grandTotalValue:{ fontSize: 20, fontWeight: '900', color: AC },
  footer:     { borderTopWidth: 1, borderTopColor: '#E2E8F0', backgroundColor: '#fff', padding: 16 },
  submitBtn:  { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: AC, borderRadius: 14, paddingVertical: 15 },
  submitTxt:  { fontSize: 16, fontWeight: '800', color: '#fff' },
});
