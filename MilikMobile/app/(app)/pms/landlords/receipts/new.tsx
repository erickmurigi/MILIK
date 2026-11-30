import { useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TextInput, TouchableOpacity,
  ActivityIndicator, Alert, KeyboardAvoidingView, Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter, Stack } from 'expo-router';
import api from '../../../../../services/api';
import { DateField } from '../../../../../components/ui/DateField';
import { Dropdown, DropdownItem } from '../../../../../components/ui/Dropdown';
import { apiError, cleanDecimal, fmtKES, todayISO } from '../../../../../utils/pmsFormat';
import { RECEIPT_CATEGORY_OPTIONS, RECEIPT_PAYMENT_METHOD_OPTIONS } from '../../../../../constants/landlordReceipt';

const AC = '#064E3B';

type PropertyOption = DropdownItem & { landlordId?: string; landlordName?: string };
type OpenPicker = 'property' | 'category' | null;

export default function NewLandlordReceiptScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ landlord?: string; landlordName?: string; edit?: string }>();
  const editId = params.edit;
  const [loadingExisting, setLoadingExisting] = useState(!!editId);

  const [properties,        setProperties]        = useState<PropertyOption[]>([]);
  const [propertiesLoading, setPropertiesLoading]  = useState(true);
  const [propertyId,        setPropertyId]         = useState('');
  const [propertyLabel,     setPropertyLabel]      = useState('');
  const [resolvedLandlord,  setResolvedLandlord]   = useState(params.landlordName ?? '');

  const [category,      setCategory]      = useState('');
  const [categoryLabel, setCategoryLabel] = useState('');

  const [amount,          setAmount]          = useState('');
  const [paymentMethod,   setPaymentMethod]   = useState('bank_transfer');
  const [cashbook,        setCashbook]        = useState('');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [receiptDate,     setReceiptDate]     = useState(todayISO());
  const [narration,       setNarration]       = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [openPicker, setOpenPicker] = useState<OpenPicker>(null);

  useEffect(() => {
    api.get('/properties', { params: { limit: 500 } })
      .then(({ data }) => {
        const rows = (data.data ?? []).map((p: any) => {
          const primary = (p.landlords ?? []).find((l: any) => l.isPrimary) ?? (p.landlords ?? [])[0];
          return {
            _id: p._id,
            label: p.propertyName,
            sublabel: p.propertyCode,
            landlordId: primary?.landlordId ? String(primary.landlordId) : '',
            landlordName: primary?.name ?? '',
          } as PropertyOption;
        });
        setProperties(rows);
        // If we arrived here from a landlord's own screen, preselect the first property that
        // actually belongs to them (the backend resolves landlord FROM the chosen property, so
        // this is just a convenience preselect, not something we can force server-side).
        if (params.landlord) {
          const match = rows.find((r: PropertyOption) => r.landlordId === String(params.landlord));
          if (match) {
            setPropertyId(match._id);
            setPropertyLabel(match.label);
            setResolvedLandlord(match.landlordName ?? '');
          }
        }
      })
      .catch((err) => Alert.alert('Could not load properties', apiError(err, 'Failed to load properties.')))
      .finally(() => setPropertiesLoading(false));
  }, []);

  // Edit mode: prefill from the existing draft receipt (only drafts are ever editable — the
  // backend rejects a PUT on anything else, so there's no "can't edit" state to handle here).
  useEffect(() => {
    if (!editId) return;
    api.get(`/landlord-receipts/${editId}`)
      .then(({ data }) => {
        const r = data?.data ?? data;
        setPropertyId(r.property?._id ?? '');
        setPropertyLabel(r.property?.propertyName ?? '');
        setResolvedLandlord(r.landlord?.landlordName ?? '');
        setCategory(r.category ?? '');
        setCategoryLabel(RECEIPT_CATEGORY_OPTIONS.find(c => c.key === r.category)?.label ?? '');
        setAmount(r.amount != null ? String(r.amount) : '');
        setPaymentMethod(r.paymentMethod ?? 'bank_transfer');
        setCashbook(r.cashbook ?? '');
        setReferenceNumber(r.referenceNumber ?? '');
        setReceiptDate(r.receiptDate ? String(r.receiptDate).slice(0, 10) : todayISO());
        setNarration(r.narration ?? '');
      })
      .catch((err) => { Alert.alert('Error', apiError(err, 'Could not load this receipt.')); router.back(); })
      .finally(() => setLoadingExisting(false));
  }, [editId]);

  const handleSubmit = async () => {
    if (!propertyId) { Alert.alert('Required', 'Select the property this receipt is for.'); return; }
    if (!category) { Alert.alert('Required', 'Select a receipt category.'); return; }
    const amt = parseFloat(amount) || 0;
    if (amt <= 0) { Alert.alert('Required', 'Enter a valid receipt amount.'); return; }
    if (!cashbook.trim()) { Alert.alert('Required', 'Enter the cashbook this receipt was collected into.'); return; }
    if (!referenceNumber.trim()) { Alert.alert('Required', 'Enter a reference number.'); return; }
    if (!receiptDate) { Alert.alert('Required', 'Select a receipt date.'); return; }

    const payload = {
      property: propertyId,
      category,
      amount: amt,
      paymentMethod,
      cashbook: cashbook.trim(),
      referenceNumber: referenceNumber.trim(),
      receiptDate,
      narration: narration.trim() || undefined,
    };

    setSubmitting(true);
    try {
      if (editId) await api.put(`/landlord-receipts/${editId}`, payload);
      else await api.post('/landlord-receipts', payload);
      router.back();
    } catch (err: unknown) {
      Alert.alert('Error', apiError(err, `Failed to ${editId ? 'update' : 'create'} landlord receipt.`));
    } finally { setSubmitting(false); }
  };

  if (loadingExisting) {
    return (
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <Stack.Screen options={{ title: 'Edit Landlord Receipt' }} />
        <View style={styles.centered}><ActivityIndicator color={AC} /></View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <Stack.Screen options={{ title: editId ? 'Edit Landlord Receipt' : 'New Landlord Receipt' }} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>

          <View style={styles.section}>
            <Dropdown
              label="PROPERTY"
              placeholder="Select property"
              selectedId={propertyId}
              selectedLabel={propertyLabel}
              items={properties}
              loading={propertiesLoading}
              open={openPicker === 'property'}
              required
              onToggle={() => setOpenPicker(openPicker === 'property' ? null : 'property')}
              onSelect={(item) => {
                setPropertyId(item._id);
                setPropertyLabel(item.label);
                setResolvedLandlord((item as PropertyOption).landlordName ?? '');
                setOpenPicker(null);
              }}
              onClear={() => { setPropertyId(''); setPropertyLabel(''); setResolvedLandlord(''); }}
            />
            {propertyId ? (
              <View style={styles.landlordNote}>
                <Ionicons name="person-outline" size={14} color="#64748B" />
                <Text style={styles.landlordNoteText}>
                  {resolvedLandlord ? `Landlord: ${resolvedLandlord}` : 'No landlord linked to this property yet'}
                </Text>
              </View>
            ) : null}
          </View>

          <View style={styles.section}>
            <Dropdown
              label="CATEGORY"
              placeholder="Select category"
              selectedId={category}
              selectedLabel={categoryLabel}
              items={RECEIPT_CATEGORY_OPTIONS.map(c => ({ _id: c.key, label: c.label }))}
              open={openPicker === 'category'}
              required
              onToggle={() => setOpenPicker(openPicker === 'category' ? null : 'category')}
              onSelect={(item) => { setCategory(item._id); setCategoryLabel(item.label); setOpenPicker(null); }}
            />
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionLabel}>AMOUNT &amp; DATE</Text>
            <View style={styles.row2}>
              <View style={{ flex: 1, gap: 6 }}>
                <Text style={styles.label}>Amount (KES) <Text style={styles.required}>*</Text></Text>
                <TextInput
                  style={styles.input} value={amount}
                  onChangeText={v => setAmount(cleanDecimal(v))}
                  keyboardType="decimal-pad" placeholder="0.00" placeholderTextColor="#94A3B8"
                />
              </View>
              <View style={{ flex: 1 }}>
                <DateField label="RECEIPT DATE" value={receiptDate} onChange={setReceiptDate} required />
              </View>
            </View>
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionLabel}>PAYMENT METHOD</Text>
            <View style={styles.methodGrid}>
              {RECEIPT_PAYMENT_METHOD_OPTIONS.map(m => (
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
            <Text style={styles.sectionLabel}>DETAILS</Text>
            <View style={{ gap: 6 }}>
              <Text style={styles.label}>Cashbook <Text style={styles.required}>*</Text></Text>
              <TextInput
                style={styles.input} value={cashbook} onChangeText={setCashbook}
                placeholder="e.g. Main Cashbook, Equity Bank..." placeholderTextColor="#94A3B8"
              />
            </View>
            <View style={{ gap: 6 }}>
              <Text style={styles.label}>Reference Number <Text style={styles.required}>*</Text></Text>
              <TextInput
                style={styles.input} value={referenceNumber} onChangeText={setReferenceNumber}
                placeholder="e.g. M-Pesa code, deposit slip no..." placeholderTextColor="#94A3B8"
              />
            </View>
            <View style={{ gap: 6 }}>
              <Text style={styles.label}>Narration</Text>
              <TextInput
                style={[styles.input, styles.textarea]} value={narration} onChangeText={setNarration}
                placeholder="Optional notes..." placeholderTextColor="#94A3B8"
                multiline numberOfLines={2} textAlignVertical="top"
              />
            </View>
          </View>

        </ScrollView>

        <View style={styles.footer}>
          <TouchableOpacity style={[styles.submitBtn, submitting && { opacity: 0.6 }]} onPress={handleSubmit} disabled={submitting}>
            {submitting ? <ActivityIndicator color="#fff" size="small" /> : (
              <>
                <Ionicons name="receipt-outline" size={18} color="#fff" />
                <Text style={styles.submitTxt}>{editId ? 'Save Changes' : 'Create Receipt'}</Text>
              </>
            )}
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe:     { flex: 1, backgroundColor: '#F0FDF4' },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  scroll:   { padding: 16, gap: 20, paddingBottom: 16 },
  section:      { gap: 10 },
  sectionLabel: { fontSize: 10, fontWeight: '800', letterSpacing: 1.2, color: '#94A3B8' },
  label:        { fontSize: 12, fontWeight: '700', color: '#475569' },
  required:     { color: '#DC2626' },
  row2:         { flexDirection: 'row', gap: 10 },
  input: {
    backgroundColor: '#fff', borderRadius: 10, borderWidth: 1.5, borderColor: '#E2E8F0',
    paddingHorizontal: 12, paddingVertical: 11, fontSize: 14, color: '#0F172A',
  },
  textarea: { minHeight: 72, paddingTop: 11 },

  landlordNote: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 2 },
  landlordNoteText: { fontSize: 12, color: '#64748B', fontWeight: '600' },

  methodGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  methodChip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, backgroundColor: '#fff', borderWidth: 1.5, borderColor: '#E2E8F0' },
  methodChipActive: { backgroundColor: AC, borderColor: AC },
  methodChipTxt: { fontSize: 13, fontWeight: '700', color: '#475569' },

  footer:     { borderTopWidth: 1, borderTopColor: '#E2E8F0', backgroundColor: '#fff', padding: 16 },
  submitBtn:  { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: AC, borderRadius: 14, paddingVertical: 15 },
  submitTxt:  { fontSize: 16, fontWeight: '800', color: '#fff' },
});
