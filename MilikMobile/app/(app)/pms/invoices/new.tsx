import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Pressable, ScrollView, KeyboardAvoidingView, Platform } from 'react-native';
import { useRouter, useLocalSearchParams, Stack } from 'expo-router';
import { useSelector } from 'react-redux';
import { RootState } from '../../../../redux/store';
import api from '../../../../services/api';
import { getActivePropertyChoices } from '../../../../services/lookups';
import {
  Screen, Section, TextField, FieldRow, FieldLabel, FormFooter, Button, theme,
} from '../../../../components/milik';
import { Dropdown, DropdownItem } from '../../../../components/ui/Dropdown';
import { DateField } from '../../../../components/ui/DateField';
import { apiError, cleanDecimal, fmtMoney, todayISO } from '../../../../utils/pmsFormat';
import { milikAlert } from '../../../../components/milik/dialog';
import { useTerms, currentTerms } from '../../../../utils/terms';

// Only categories the server accepts for a booked invoice (TENANT_INVOICE_CATEGORIES).
// Debit notes are a separate document type (/tenant-invoices/notes) and are not booked here.
const CATEGORIES = [
  { value: 'RENT_CHARGE',    label: 'Rent'    },
  { value: 'UTILITY_CHARGE', label: 'Utility' },
  { value: 'DEPOSIT_CHARGE', label: 'Deposit' },
];

// Company charge types (web: Settings → Charge Types) are offered as "charge:<code>" choices and booked
// as OTHER_CHARGE tagged with that code; the server applies each type's owner, penalty and tax rules.
type ChargeType = { code: string; name: string; defaultAmount?: number; isActive?: boolean };
const CHARGE_PREFIX = 'charge:';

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


type UnitOption = { _id: string; unitNumber?: string; propertyId?: string; propertyName?: string };

type TenantItem = DropdownItem & { _units: UnitOption[] };

const unitsOfTenant = (t: any): UnitOption[] =>
  [t?.unit, ...(Array.isArray(t?.additionalUnits) ? t.additionalUnits : [])]
    .filter((u: any) => u && u._id)
    .map((u: any) => ({
      _id:          String(u._id),
      unitNumber:   u.unitNumber,
      propertyId:   u.property?._id ? String(u.property._id) : undefined,
      propertyName: u.property?.propertyName,
    }));

const toTenantItem = (t: any): TenantItem => {
  const T = currentTerms();
  const units = unitsOfTenant(t);
  const first = units[0];
  return {
    _id:      String(t._id),
    label:    t.name || 'Unnamed tenant',
    sublabel: first?.unitNumber
      ? `${T.unit} ${first.unitNumber}${first.propertyName ? ' · ' + first.propertyName : ''}`
      : undefined,
    _units:   units,
  };
};

export default function NewInvoiceScreen() {
  const T = useTerms();
  const router = useRouter();
  const { tenant: tenantParam } = useLocalSearchParams<{ tenant?: string }>();
  const { user, company } = useSelector((s: RootState) => s.auth);
  const companyId = String(company?._id || (user as any)?.company?._id || (user as any)?.company || '');
  const [chargeTypes, setChargeTypes] = useState<ChargeType[]>([]);

  useEffect(() => {
    if (!companyId) return;
    api.get(`/company-settings/${companyId}`)
      .then(({ data }) => {
        const s = data?.data ?? data ?? {};
        setChargeTypes((Array.isArray(s.chargeTypes) ? s.chargeTypes : []).filter((t: ChargeType) => t?.code && t.isActive !== false));
      })
      .catch(() => setChargeTypes([]));
  }, [companyId]);

  const categoryOptions = [
    ...CATEGORIES,
    ...chargeTypes.map(t => ({ value: `${CHARGE_PREFIX}${t.code}`, label: t.name })),
  ];

  // ── Property dropdown ────────────────────────────────────────────────────
  const [properties,       setProperties]       = useState<DropdownItem[]>([]);
  const [propsLoading,     setPropsLoading]     = useState(false);
  const [selectedPropId,   setSelectedPropId]   = useState('');
  const [selectedPropLabel,setSelectedPropLabel] = useState('');
  const [propOpen,         setPropOpen]         = useState(false);

  // ── Tenant dropdown ──────────────────────────────────────────────────────
  const [tenants,        setTenants]        = useState<TenantItem[]>([]);
  const [tenantsLoading, setTenantsLoading] = useState(false);
  const [tenantId,       setTenantId]       = useState('');
  const [tenantLabel,    setTenantLabel]    = useState('');
  const [tenantUnits,    setTenantUnits]    = useState<UnitOption[]>([]);
  const [unitId,         setUnitId]         = useState('');
  const [tenantOpen,     setTenantOpen]     = useState(false);

  // ── Form ─────────────────────────────────────────────────────────────────
  const [category,    setCategory]    = useState<string>('RENT_CHARGE');
  const [amount,      setAmount]      = useState('');
  const [description, setDescription] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(todayISO());
  const [dueDate,     setDueDate]     = useState('');
  const [submitting,  setSubmitting]  = useState(false);
  const submittingRef = useRef(false);

  const applyTenant = useCallback((t: TenantItem) => {
    setTenantId(t._id);
    setTenantLabel(t.label);
    setTenantUnits(t._units);
    setUnitId(t._units[0]?._id ?? '');
    setTenantOpen(false);
  }, []);

  // Load properties
  useEffect(() => {
    setPropsLoading(true);
    getActivePropertyChoices()
      .then((rows) =>
        setProperties(
          rows.map((p: any) => ({
            _id: String(p._id), label: p.propertyName, sublabel: p.propertyCode,
          }))
        )
      )
      .catch(() => {})
      .finally(() => setPropsLoading(false));
  }, []);

  // Pre-select the tenant when opened from a tenant profile
  useEffect(() => {
    if (!tenantParam) return;
    api.get(`/tenants/${tenantParam}`)
      .then(({ data }) => {
        const t = data?.data ?? data;
        if (t?._id) applyTenant(toTenantItem(t));
      })
      .catch(() => {});
  }, [tenantParam, applyTenant]);

  // Load active tenants (server caps a page at 500), narrowed by property when one is selected
  const loadTenants = useCallback((propId: string) => {
    setTenantsLoading(true);
    const params: Record<string, string | number> = { limit: 500, status: 'active' };
    if (propId) params.property = propId;
    api.get('/tenants', { params })
      .then(({ data }) => setTenants((Array.isArray(data?.data) ? data.data : []).map(toTenantItem)))
      .catch(() => setTenants([]))
      .finally(() => setTenantsLoading(false));
  }, []);

  useEffect(() => { loadTenants(selectedPropId); }, [selectedPropId, loadTenants]);

  const clearTenant = () => {
    setTenantId(''); setTenantLabel(''); setTenantUnits([]); setUnitId('');
  };

  const selectProperty = (item: DropdownItem) => {
    setSelectedPropId(item._id);
    setSelectedPropLabel(item.label);
    clearTenant();
    setPropOpen(false);
  };

  const submit = async () => {
    if (submittingRef.current) return;
    const value = Number(amount);
    const today = todayISO();

    if (!tenantId)                       { milikAlert('Select a tenant', 'Choose the tenant this invoice is for.'); return; }
    const unit = tenantUnits.find(u => u._id === unitId);
    if (!unit)                           { milikAlert('No unit', 'This tenant has no unit assigned, so an invoice cannot be booked.'); return; }
    if (!unit.propertyId)                { milikAlert('No property', "The tenant's unit is not linked to a property."); return; }
    if (!Number.isFinite(value) || value <= 0) { milikAlert('Enter an amount', 'The amount must be greater than zero.'); return; }
    if (!invoiceDate)                    { milikAlert('Select a date', 'Choose the invoice date.'); return; }
    if (invoiceDate > today)             { milikAlert('Invalid date', 'Future invoicing is disabled. Use today or an earlier billing date.'); return; }
    if (dueDate && dueDate < invoiceDate){ milikAlert('Invalid due date', 'The due date cannot be before the invoice date.'); return; }

    submittingRef.current = true;
    setSubmitting(true);
    try {
      const { data } = await api.post('/tenant-invoices', {
        tenant:      tenantId,
        unit:        unit._id,
        property:    unit.propertyId,
        ...(category.startsWith(CHARGE_PREFIX)
          ? { category: 'OTHER_CHARGE', metadata: { billItemKey: category } }
          : { category }),
        amount:      value,
        description: description.trim() || undefined,
        invoiceDate,
        bookingDate: invoiceDate,
        dueDate:     dueDate || invoiceDate,   // the server requires a due date
      });
      const credit = Number(data?.availableCredits ?? 0);
      const number = data?.invoiceNumber ? ` ${data.invoiceNumber}` : '';
      milikAlert(
        'Invoice booked',
        `Invoice${number} has been booked successfully.` +
          (credit > 0.009 ? `\n\nThis tenant has KES ${fmtMoney(credit)} of unallocated credit on account.` : ''),
        [{ text: 'OK', onPress: () => router.back() }],
      );
    } catch (err) {
      milikAlert('Not saved', apiError(err, 'Failed to create invoice.'));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <>
      <Stack.Screen options={{ title: `New ${T.invoice}` }} />
      <Screen>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView
            contentContainerStyle={styles.scroll}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <Section title={T.tenant}>
              <View style={styles.body}>
                <Dropdown
                  label={T.property}
                  placeholder="All properties"
                  selectedId={selectedPropId}
                  selectedLabel={selectedPropLabel}
                  items={properties}
                  onSelect={selectProperty}
                  onClear={() => { setSelectedPropId(''); setSelectedPropLabel(''); clearTenant(); }}
                  loading={propsLoading}
                  open={propOpen}
                  onToggle={() => { setPropOpen(o => !o); setTenantOpen(false); }}
                />

                <Dropdown
                  label={T.tenant}
                  placeholder="Select tenant"
                  selectedId={tenantId}
                  selectedLabel={tenantLabel}
                  items={tenants}
                  onSelect={(item) => applyTenant(item as TenantItem)}
                  onClear={clearTenant}
                  loading={tenantsLoading}
                  open={tenantOpen}
                  onToggle={() => { setTenantOpen(o => !o); setPropOpen(false); }}
                  required
                  emptyText="No active tenants found"
                />

                {/* Unit — only when the tenant holds more than one */}
                {tenantUnits.length > 1 ? (
                  <ChoiceChips
                    label={T.unit}
                    required
                    options={tenantUnits.map(u => ({ value: u._id, label: u.unitNumber ? `${T.unit} ${u.unitNumber}` : T.unit }))}
                    value={unitId}
                    onChange={setUnitId}
                  />
                ) : null}
              </View>
            </Section>

            <Section title="Charge">
              <View style={styles.body}>
                <ChoiceChips
                  label="Charge type"
                  required
                  options={categoryOptions}
                  value={category}
                  onChange={(v) => {
                    setCategory(v);
                    const type = chargeTypes.find(t => `${CHARGE_PREFIX}${t.code}` === v);
                    if (type && !amount && Number(type.defaultAmount) > 0) setAmount(String(type.defaultAmount));
                  }}
                />
                <TextField
                  label="Amount"
                  required
                  prefix="KES"
                  keyboardType="decimal-pad"
                  placeholder="0.00"
                  value={amount}
                  onChangeText={t => setAmount(cleanDecimal(t))}
                />
                <TextField
                  label="Description"
                  placeholder="Optional notes"
                  value={description}
                  onChangeText={setDescription}
                  multiline
                />
              </View>
            </Section>

            <Section title="Dates">
              <View style={styles.body}>
                <FieldRow>
                  <View style={{ flex: 1 }}><DateField label={`${T.invoice} date`} value={invoiceDate} onChange={setInvoiceDate} required /></View>
                  <View style={{ flex: 1 }}><DateField label="Due date" value={dueDate} onChange={setDueDate} optional /></View>
                </FieldRow>
                <Text style={styles.helper}>If no due date is chosen, the invoice date is used.</Text>
              </View>
            </Section>
          </ScrollView>

          <FormFooter>
            <Button title="Cancel" variant="outline" flex disabled={submitting} onPress={() => router.back()} />
            <Button title="Book invoice" icon="checkmark" flex loading={submitting} onPress={submit} />
          </FormFooter>
        </KeyboardAvoidingView>
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: theme.space.lg, gap: theme.space.md, paddingBottom: theme.space.xxl },
  body:   { paddingVertical: theme.space.md, gap: theme.space.md },
  helper: { fontSize: 11.5, color: theme.color.textMuted },
});
