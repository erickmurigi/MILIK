import { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, KeyboardAvoidingView, Platform } from 'react-native';
import { useLocalSearchParams, useRouter, Stack } from 'expo-router';
import api from '../../../../../services/api';
import { getPropertyChoices } from '../../../../../services/lookups';
import { DateField } from '../../../../../components/ui/DateField';
import { Dropdown, DropdownItem } from '../../../../../components/ui/Dropdown';
import MilikLoader from '../../../../../components/ui/MilikLoader';
import {
  Screen, Section, TextField, FieldRow, FieldLabel, FormFooter, Button, Notice, theme,
} from '../../../../../components/milik';
import { apiError, cleanDecimal, todayISO } from '../../../../../utils/pmsFormat';
import { RECEIPT_CATEGORY_OPTIONS, RECEIPT_PAYMENT_METHOD_OPTIONS } from '../../../../../constants/landlordReceipt';
import { milikAlert } from '../../../../../components/milik/dialog';
import { useTerms, lower } from '../../../../../utils/terms';


/** Single-choice chips (local; candidate for the shared kit). */
function ChoiceChips<K extends string>({ label, required, options, value, onChange }: {
  label?: string; required?: boolean; options: readonly { value: K; label: string }[]; value: K; onChange: (v: K) => void;
}) {
  return (
    <View style={chip.field}>
      {label ? <FieldLabel label={label} required={required} /> : null}
      <View style={chip.row}>
        {options.map(o => {
          const active = o.value === value;
          return (
            <Pressable
              key={o.value}
              onPress={() => onChange(o.value)}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              style={({ pressed }) => [chip.chip, active && chip.active, pressed && !active && chip.pressed]}
            >
              <Text style={[chip.txt, active && chip.txtActive]} numberOfLines={1}>{o.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const chip = StyleSheet.create({
  field:     { gap: 6 },
  row:       { flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.sm },
  chip:      { minHeight: 36, paddingHorizontal: 14, justifyContent: 'center', borderRadius: theme.radius.sm, borderWidth: 1, borderColor: theme.color.border, backgroundColor: theme.color.surface },
  active:    { backgroundColor: theme.color.primary, borderColor: theme.color.primary },
  pressed:   { backgroundColor: theme.color.pressed },
  txt:       { fontSize: 13, fontWeight: '600', color: theme.color.textSecondary },
  txtActive: { color: '#fff' },
});

type PropertyOption = DropdownItem & { landlordId?: string; landlordName?: string };
type OpenPicker = 'property' | 'category' | null;

export default function NewLandlordReceiptScreen() {
  const T = useTerms();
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
    getPropertyChoices()
      .then((choices) => {
        const rows = choices.map((p: any) => {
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
      .catch((err) => milikAlert('Not loaded', apiError(err, 'Failed to load properties.')))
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
      .catch((err) => { milikAlert('Not loaded', apiError(err, 'Could not load this receipt.')); router.back(); })
      .finally(() => setLoadingExisting(false));
  }, [editId]);

  const handleSubmit = async () => {
    if (!propertyId) { milikAlert('Required', 'Select the property this receipt is for.'); return; }
    if (!category) { milikAlert('Required', 'Select a receipt category.'); return; }
    const amt = parseFloat(amount) || 0;
    if (amt <= 0) { milikAlert('Required', 'Enter a valid receipt amount.'); return; }
    if (!cashbook.trim()) { milikAlert('Required', 'Enter the cashbook this receipt was collected into.'); return; }
    if (!referenceNumber.trim()) { milikAlert('Required', 'Enter a reference number.'); return; }
    if (!receiptDate) { milikAlert('Required', 'Select a receipt date.'); return; }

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
      milikAlert('Not saved', apiError(err, `Failed to ${editId ? 'update' : 'create'} landlord receipt.`));
    } finally { setSubmitting(false); }
  };

  if (loadingExisting) {
    return (
      <Screen>
        <Stack.Screen options={{ title: `Edit ${T.landlord} ${T.receipt}` }} />
        <MilikLoader fullscreen />
      </Screen>
    );
  }

  return (
    <Screen>
      <Stack.Screen options={{ title: editId ? `Edit ${T.landlord} ${T.receipt}` : `New ${T.landlord} ${T.receipt}` }} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <Section title={T.receipt}>
            <View style={styles.body}>
              <Dropdown
                label={T.property}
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
                <Notice
                  tone={resolvedLandlord ? 'neutral' : 'warning'}
                  icon="person-outline"
                  text={resolvedLandlord ? `${T.landlord}: ${resolvedLandlord}` : `No ${lower(T.landlord)} linked to this ${lower(T.property)} yet`}
                />
              ) : null}

              <Dropdown
                label="Category"
                placeholder="Select category"
                selectedId={category}
                selectedLabel={categoryLabel}
                items={RECEIPT_CATEGORY_OPTIONS.filter(c => c.key !== 'statement_recovery').map(c => ({ _id: c.key, label: c.label }))}
                open={openPicker === 'category'}
                required
                onToggle={() => setOpenPicker(openPicker === 'category' ? null : 'category')}
                onSelect={(item) => { setCategory(item._id); setCategoryLabel(item.label); setOpenPicker(null); }}
              />
            </View>
          </Section>

          <Section title="Payment">
            <View style={styles.body}>
              <FieldRow>
                <TextField
                  label="Amount"
                  required
                  prefix="KES"
                  value={amount}
                  onChangeText={v => setAmount(cleanDecimal(v))}
                  keyboardType="decimal-pad"
                  placeholder="0.00"
                />
                <View style={{ flex: 1 }}>
                  <DateField label={`${T.receipt} date`} value={receiptDate} onChange={setReceiptDate} required />
                </View>
              </FieldRow>

              <ChoiceChips
                label="Payment method"
                required
                options={RECEIPT_PAYMENT_METHOD_OPTIONS.map(m => ({ value: m.key as string, label: m.label as string }))}
                value={paymentMethod}
                onChange={setPaymentMethod}
              />

              <TextField
                label="Cashbook"
                required
                value={cashbook}
                onChangeText={setCashbook}
                placeholder="e.g. Main Cashbook, Equity Bank"
              />
              <TextField
                label="Reference number"
                required
                value={referenceNumber}
                onChangeText={setReferenceNumber}
                placeholder="e.g. M-Pesa code, deposit slip no."
              />
              <TextField
                label="Narration"
                value={narration}
                onChangeText={setNarration}
                placeholder="Optional notes"
                multiline
              />
            </View>
          </Section>
        </ScrollView>

        <FormFooter>
          <Button title="Cancel" variant="outline" flex disabled={submitting} onPress={() => router.back()} />
          <Button title={editId ? 'Save changes' : 'Create receipt'} icon="checkmark" flex loading={submitting} onPress={handleSubmit} />
        </FormFooter>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: theme.space.lg, gap: theme.space.md, paddingBottom: theme.space.xxl },
  body:   { paddingVertical: theme.space.md, gap: theme.space.md },
});
