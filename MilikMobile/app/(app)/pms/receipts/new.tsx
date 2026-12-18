import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, Pressable, ScrollView, ActivityIndicator, KeyboardAvoidingView, Platform } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams, useRouter, Stack } from 'expo-router';
import api from '../../../../services/api';
import { getActivePropertyChoices, getAssetAccountChoices } from '../../../../services/lookups';
import {
  Screen, Section, KeyValue, TextField, FieldLabel, FormFooter, Button, Notice, ListRow, RowSeparator, theme, tones,
} from '../../../../components/milik';
import { Dropdown, DropdownItem } from '../../../../components/ui/Dropdown';
import { DateField } from '../../../../components/ui/DateField';
import { useDebounced } from '../../../../hooks/usePagedList';
import { apiError, cleanDecimal, fmtDate, fmtMoney, todayISO } from '../../../../utils/pmsFormat';
import { INVOICE_CATEGORY_LABEL, rowsOf } from '../../../../utils/pmsBilling';
import { milikAlert } from '../../../../components/milik/dialog';
import { useTerms, currentTerms } from '../../../../utils/terms';

type TenantOption = {
  _id:       string;
  name:      string;
  unitId?:   string;
  unitNum?:  string;
  propName?: string;
};

type OpenInvoice = {
  _id:           string;
  invoiceNumber: string;
  category:      string;
  outstanding:   number;
  dueDate?:      string;
};

type TenantBalance = {
  currentBalance: number;
  totalPaid:      number;
  depositAmount:  number;
};

// `value` is what the server stores (RentPayment.paymentMethod enum).
const PAYMENT_METHODS = [
  { value: 'mobile_money',  label: 'M-Pesa',        refLabel: 'M-Pesa transaction code', refHint: 'e.g. QJZ7HK3P2T' },
  { value: 'cash',          label: 'Cash',          refLabel: 'Reference / slip no.',    refHint: 'Receipt book or slip number' },
  { value: 'bank_transfer', label: 'Bank Transfer', refLabel: 'Bank reference',          refHint: 'EFT reference / slip no.' },
  { value: 'check',         label: 'Cheque',        refLabel: 'Cheque number',           refHint: 'Cheque number' },
  { value: 'credit_card',   label: 'Card',          refLabel: 'Card auth. reference',    refHint: 'Authorisation code' },
] as const;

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

/** Square tick box (local; candidate for the shared kit). */
function Tick({ on, size = 18 }: { on: boolean; size?: number }) {
  return (
    <View style={[tick.box, { width: size, height: size }, on && tick.on]}>
      {on ? <Ionicons name="checkmark" size={size - 6} color="#fff" /> : null}
    </View>
  );
}

const tick = StyleSheet.create({
  box: { borderRadius: theme.radius.xs, borderWidth: 1.5, borderColor: '#CBD5E1', backgroundColor: theme.color.surface, alignItems: 'center', justifyContent: 'center' },
  on:  { backgroundColor: theme.color.primary, borderColor: theme.color.primary },
});

// Same test the web uses to decide which asset accounts are cashbooks.
const CASHBOOK_RE = /cash|bank|m-?pesa|mobile money|wallet|petty|till|collection/i;
const isCashbookAccount = (a: Record<string, any>) =>
  String(a?.type || '').toLowerCase() === 'asset' &&
  !a.isHeader && a.isPosting !== false && !a.isControl &&
  CASHBOOK_RE.test(`${a?.name || ''} ${a?.group || ''} ${a?.subGroup || ''}`);

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

function parseTenant(t: Record<string, any>): TenantOption {
  const unit = t.unit as Record<string, any> | undefined;
  const prop = unit?.property as Record<string, any> | undefined;
  return {
    _id:      String(t._id ?? ''),
    name:     String(t.name ?? '') || 'Unnamed tenant',
    unitId:   unit?._id ? String(unit._id) : undefined,
    unitNum:  unit?.unitNumber,
    propName: prop?.propertyName ?? prop?.name,
  };
}

export default function NewReceiptScreen() {
  const T = useTerms();
  const router = useRouter();
  const {
    tenant:     prefilledTenantId,
    tenantName: prefilledTenantName,
    invoice:    prefilledInvoiceId,
  } = useLocalSearchParams<{ tenant?: string; tenantName?: string; invoice?: string }>();

  // Property filter
  const [properties,       setProperties]       = useState<DropdownItem[]>([]);
  const [propsLoading,     setPropsLoading]     = useState(false);
  const [selectedPropId,   setSelectedPropId]   = useState('');
  const [selectedPropLabel,setSelectedPropLabel]= useState('');
  const [propOpen,         setPropOpen]         = useState(false);

  // Tenant selection
  const [selectedTenant,   setSelectedTenant]   = useState<TenantOption | null>(null);
  const [tenantSearch,     setTenantSearch]     = useState('');
  const [includePast,      setIncludePast]      = useState(false);
  const [tenantResults,    setTenantResults]    = useState<TenantOption[]>([]);
  const [tenantSearching,  setTenantSearching]  = useState(false);
  const debouncedSearch = useDebounced(tenantSearch.trim(), 400);

  // Tenant data
  const [balance,        setBalance]        = useState<TenantBalance | null>(null);
  const [balanceLoading, setBalanceLoading] = useState(false);
  const [openInvoices,   setOpenInvoices]   = useState<OpenInvoice[]>([]);
  const [invLoading,     setInvLoading]     = useState(false);
  const [selectedInv,    setSelectedInv]    = useState<string[]>([]);

  // Cashbook
  const [cashbooks,        setCashbooks]        = useState<DropdownItem[]>([]);
  const [cashbooksLoading, setCashbooksLoading] = useState(false);
  const [cashbookId,       setCashbookId]       = useState('');
  const [cashbookLabel,    setCashbookLabel]    = useState('');
  const [cashbookOpen,     setCashbookOpen]     = useState(false);

  // Form
  const [paymentMethod,    setPaymentMethod]    = useState<typeof PAYMENT_METHODS[number]['value']>('mobile_money');
  const [amount,           setAmount]           = useState('');
  const [refNumber,        setRefNumber]        = useState('');
  const [paymentDate,      setPaymentDate]      = useState(todayISO());
  const [description,      setDescription]      = useState('');
  const [directToLandlord, setDirectToLandlord] = useState(false);
  const [submitting,       setSubmitting]       = useState(false);
  const submittingRef = useRef(false);
  const invoicePreselected = useRef(false);

  const method = PAYMENT_METHODS.find(m => m.value === paymentMethod) ?? PAYMENT_METHODS[0];

  // Load properties
  useEffect(() => {
    setPropsLoading(true);
    getActivePropertyChoices()
      .then((rows) =>
        setProperties(
          rows.map((p: Record<string, any>) => ({
            _id:      String(p._id ?? ''),
            label:    String((p.propertyName ?? p.name) ?? ''),
            sublabel: String(p.propertyCode ?? ''),
          }))
        )
      )
      .catch(() => {})
      .finally(() => setPropsLoading(false));
  }, []);

  // Pre-fill from params on mount
  useEffect(() => {
    if (!prefilledTenantId) return;
    setSelectedTenant({ _id: prefilledTenantId, name: prefilledTenantName || currentTerms().tenant });
    api.get(`/tenants/${prefilledTenantId}`)
      .then(({ data }) => {
        const t = data?.data ?? data;
        if (t?._id) setSelectedTenant(parseTenant(t));
      })
      .catch(() => {});
  }, [prefilledTenantId, prefilledTenantName]);

  // Load cashbooks once (asset accounts that look like cashbooks — same rule as the web)
  useEffect(() => {
    setCashbooksLoading(true);
    getAssetAccountChoices()
      .then((rows) => {
        const banks: DropdownItem[] = rows.filter(isCashbookAccount).map(a => ({
          _id:      String(a._id ?? ''),
          label:    String(a.name ?? a.accountName ?? ''),
          sublabel: String(a.code ?? ''),
        }));
        setCashbooks(banks);
        const preferred = banks.find(b => b.label === 'Main Cashbook') ?? banks[0];
        if (preferred) { setCashbookId(preferred._id); setCashbookLabel(preferred.label); }
      })
      .catch(() => {})
      .finally(() => setCashbooksLoading(false));
  }, []);

  // Live tenant search (filtered by property when one is selected)
  useEffect(() => {
    if (selectedTenant) return;
    if (debouncedSearch.length < 2 && !selectedPropId) { setTenantResults([]); return; }
    let cancelled = false;
    setTenantSearching(true);
    const params: Record<string, string | number> = { limit: 20 };
    if (debouncedSearch) params.search = debouncedSearch;
    if (!includePast) params.status = 'active';
    if (selectedPropId) params.property = selectedPropId;
    api.get('/tenants', { params })
      .then(({ data }) => {
        if (cancelled) return;
        setTenantResults((Array.isArray(data?.data) ? data.data : []).map(parseTenant));
      })
      .catch(() => { if (!cancelled) setTenantResults([]); })
      .finally(() => { if (!cancelled) setTenantSearching(false); });
    return () => { cancelled = true; };
  }, [debouncedSearch, selectedTenant, selectedPropId, includePast]);

  // Load balance + open invoices when a tenant is selected
  const loadTenantData = useCallback(async (tenantId: string) => {
    setBalanceLoading(true);
    setInvLoading(true);
    const [balRes, invRes] = await Promise.allSettled([
      api.get(`/tenants/balance/${tenantId}`),
      // No paginate/limit -> plain array, oldest first, with outstanding amounts computed by the server
      api.get('/tenant-invoices', { params: { tenant: tenantId, includeSnapshots: 'true' } }),
    ]);
    if (balRes.status === 'fulfilled') {
      const b = balRes.value.data?.data ?? balRes.value.data;
      setBalance({
        currentBalance: Number(b?.currentBalance ?? 0),
        totalPaid:      Number(b?.totalPaid ?? 0),
        depositAmount:  Number(b?.depositAmount ?? 0),
      });
    } else {
      setBalance(null);
    }
    setBalanceLoading(false);
    if (invRes.status === 'fulfilled') {
      const open = rowsOf<Record<string, any>>(invRes.value.data)
        .filter(inv => {
          const st = String(inv.computedStatus || inv.status || '').toLowerCase();
          return st !== 'cancelled' && st !== 'reversed' && Number(inv.outstanding ?? 0) > 0.009;
        })
        .map((inv): OpenInvoice => ({
          _id:           String(inv._id ?? ''),
          invoiceNumber: String(inv.invoiceNumber ?? ''),
          category:      String(inv.category ?? ''),
          outstanding:   round2(Number(inv.outstanding ?? 0)),
          dueDate:       inv.dueDate ? String(inv.dueDate) : undefined,
        }));
      setOpenInvoices(open);

      // Arrived from an invoice: pre-select it and suggest its outstanding amount
      if (prefilledInvoiceId && !invoicePreselected.current) {
        const target = open.find(o => o._id === prefilledInvoiceId);
        if (target) {
          invoicePreselected.current = true;
          setSelectedInv([target._id]);
          setAmount(prev => prev || String(target.outstanding));
        }
      }
    } else {
      setOpenInvoices([]);
    }
    setInvLoading(false);
  }, [prefilledInvoiceId]);

  useEffect(() => {
    setSelectedInv([]);
    if (selectedTenant?._id) {
      loadTenantData(selectedTenant._id);
    } else {
      setBalance(null);
      setOpenInvoices([]);
    }
  }, [selectedTenant?._id, loadTenantData]);

  const selectTenant = (t: TenantOption) => {
    setSelectedTenant(t);
    setTenantSearch('');
    setTenantResults([]);
  };

  const clearTenant = () => {
    setSelectedTenant(null);
    setBalance(null);
    setOpenInvoices([]);
    setSelectedInv([]);
  };

  const toggleInvoice = (id: string) =>
    setSelectedInv(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));

  // Allocation preview: with invoices ticked the amount is applied to them in list order (oldest first),
  // otherwise the server settles the oldest open invoices first. Anything above that is kept as prepayment.
  const preview = useMemo(() => {
    const value = Number(amount);
    const chosen = openInvoices.filter(i => selectedInv.includes(i._id));
    const scope  = chosen.length ? chosen : openInvoices;
    const scopeTotal = round2(scope.reduce((s, i) => s + i.outstanding, 0));
    const valid  = Number.isFinite(value) && value > 0;
    return {
      chosen,
      scopeTotal,
      excess: valid ? round2(Math.max(0, value - scopeTotal)) : 0,
    };
  }, [amount, openInvoices, selectedInv]);

  const submit = async () => {
    if (submittingRef.current) return;
    const value = Number(amount);

    if (!selectedTenant)                        { milikAlert('Select a tenant', 'Choose the tenant who paid.'); return; }
    if (!selectedTenant.unitId)                 { milikAlert('No unit', 'This tenant has no unit assigned, so a receipt cannot be recorded.'); return; }
    if (!Number.isFinite(value) || value <= 0)  { milikAlert('Enter an amount', 'The amount must be greater than zero.'); return; }
    if (!refNumber.trim())                      { milikAlert('Reference required', `Enter the ${method.refLabel.toLowerCase()}.`); return; }
    if (!paymentDate)                           { milikAlert('Select a date', 'Choose the payment date.'); return; }
    if (!directToLandlord && !cashbookId)       { milikAlert('Select a cashbook', 'Choose the cashbook that received the money, or tick "Paid directly to landlord".'); return; }

    const post = async () => {
      submittingRef.current = true;
      setSubmitting(true);
      try {
        const [y, m] = paymentDate.split('-');
        const body: Record<string, unknown> = {
          tenant:               selectedTenant._id,
          unit:                 selectedTenant.unitId,
          amount:               round2(value),
          referenceNumber:      refNumber.trim(),
          paymentMethod,
          paymentDate,
          bankingDate:          paymentDate,
          dueDate:              `${y}-${m}-01`,
          month:                Number(m),          // required by the receipt schema
          year:                 Number(y),          // required by the receipt schema
          ledgerType:           'receipts',
          paidDirectToLandlord: directToLandlord,
          cashbook:             directToLandlord ? '' : cashbookLabel,
          description:          description.trim() || undefined,
        };

        // Invoices ticked -> manual allocation in list (oldest-first) order, capped at each outstanding.
        if (preview.chosen.length) {
          let remaining = round2(value);
          const allocations: { invoiceId: string; appliedAmount: number }[] = [];
          for (const inv of preview.chosen) {
            if (remaining <= 0.009) break;
            const applied = round2(Math.min(inv.outstanding, remaining));
            allocations.push({ invoiceId: inv._id, appliedAmount: applied });
            remaining = round2(remaining - applied);
          }
          body.allocations    = allocations;
          body.allocationMode = 'manual';
        }

        const { data } = await api.post('/rent-payments', body);
        const label = data?.receiptNumber || data?.referenceNumber || '';
        const posted = data?.isConfirmed === true;
        milikAlert(
          'Receipt recorded',
          `${label ? `${T.receipt} ${label} ` : `${T.receipt} `}was saved${posted ? ' and posted to the ledger.' : ' and is pending confirmation.'}`,
          [
            { text: 'Done', onPress: () => router.back() },
            ...(data?._id ? [{ text: 'View receipt', onPress: () => router.replace(`/pms/receipts/${data._id}` as any) }] : []),
          ],
        );
      } catch (err) {
        milikAlert('Not saved', apiError(err, 'Failed to record receipt.'));
      } finally {
        submittingRef.current = false;
        setSubmitting(false);
      }
    };

    if (preview.excess > 0.009) {
      milikAlert(
        'Amount is more than owed',
        `KES ${fmtMoney(preview.excess)} is above the ${preview.chosen.length ? 'selected' : 'open'} invoices (KES ${fmtMoney(preview.scopeTotal)}). The excess will be kept as a rent prepayment on the tenant's account.`,
        [{ text: 'Cancel', style: 'cancel' }, { text: 'Record anyway', onPress: post }],
      );
      return;
    }
    await post();
  };

  return (
    <>
      <Stack.Screen options={{ title: 'Record Payment' }} />
      <Screen>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView
            contentContainerStyle={styles.scroll}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <Section title={T.tenant}>
              <View style={styles.body}>
                {/* Property filter */}
                {!prefilledTenantId && !selectedTenant && (
                  <Dropdown
                    label={T.property}
                    placeholder="All properties"
                    selectedId={selectedPropId}
                    selectedLabel={selectedPropLabel}
                    items={properties}
                    onSelect={(item) => {
                      setSelectedPropId(item._id);
                      setSelectedPropLabel(item.label);
                      setTenantSearch('');
                      setTenantResults([]);
                      setPropOpen(false);
                    }}
                    onClear={() => {
                      setSelectedPropId('');
                      setSelectedPropLabel('');
                      setTenantSearch('');
                      setTenantResults([]);
                    }}
                    loading={propsLoading}
                    open={propOpen}
                    onToggle={() => setPropOpen(o => !o)}
                  />
                )}

                {selectedTenant ? (
                  <View style={{ gap: 6 }}>
                    <FieldLabel label={T.tenant} required />
                    <View style={styles.tenantChip}>
                      <Ionicons name="person-outline" size={16} color={theme.color.primary} />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.tenantChipName} numberOfLines={1}>{selectedTenant.name}</Text>
                        {(selectedTenant.unitNum || selectedTenant.propName) ? (
                          <Text style={styles.tenantChipSub} numberOfLines={1}>
                            {[selectedTenant.unitNum && `${T.unit} ${selectedTenant.unitNum}`, selectedTenant.propName].filter(Boolean).join(' · ')}
                          </Text>
                        ) : null}
                      </View>
                      {!prefilledTenantId && (
                        <Pressable onPress={clearTenant} hitSlop={10} accessibilityLabel="Change tenant">
                          <Ionicons name="close-circle" size={19} color={theme.color.textFaint} />
                        </Pressable>
                      )}
                    </View>
                  </View>
                ) : (
                  <>
                    <TextField
                      label={T.tenant}
                      required
                      placeholder="Search name, phone or unit"
                      value={tenantSearch}
                      onChangeText={setTenantSearch}
                      autoCorrect={false}
                    />
                    {tenantSearching ? <ActivityIndicator size="small" color={theme.color.primary} /> : null}

                    <Pressable style={styles.inlineToggle} onPress={() => setIncludePast(v => !v)} accessibilityRole="checkbox" accessibilityState={{ checked: includePast }}>
                      <Tick on={includePast} />
                      <Text style={styles.inlineToggleText}>Include past tenants (balances stay collectible)</Text>
                    </Pressable>

                    {tenantResults.length > 0 && (
                      <View style={styles.results}>
                        {tenantResults.map((t, i) => (
                          <View key={t._id}>
                            {i > 0 ? <RowSeparator /> : null}
                            <ListRow
                              title={t.name}
                              subtitle={[t.unitNum && `${T.unit} ${t.unitNum}`, t.propName].filter(Boolean).join(' · ') || null}
                              chevron
                              onPress={() => selectTenant(t)}
                            />
                          </View>
                        ))}
                      </View>
                    )}

                    {(debouncedSearch.length >= 2 || selectedPropId) && !tenantSearching && tenantResults.length === 0 && (
                      <Text style={styles.noResults}>
                        {debouncedSearch ? `No tenants found for "${debouncedSearch}"` : 'No tenants found'}
                      </Text>
                    )}
                  </>
                )}
              </View>
            </Section>

            {/* Tenant balance (when selected) */}
            {selectedTenant && (
              <Section title={`${T.tenant} balance`}>
                {balanceLoading ? (
                  <ActivityIndicator size="small" color={theme.color.primary} style={{ marginVertical: theme.space.md }} />
                ) : balance ? (
                  <>
                    <KeyValue
                      label={balance.currentBalance < -0.009 ? 'Credit' : 'Outstanding'}
                      value={`KES ${fmtMoney(Math.abs(balance.currentBalance))}`}
                      tone={balance.currentBalance > 0.009 ? 'danger' : 'success'}
                      strong
                    />
                    <KeyValue label="Total paid" value={`KES ${fmtMoney(balance.totalPaid)}`} last />
                  </>
                ) : (
                  <Text style={[styles.noResults, { paddingVertical: theme.space.md }]}>Balance unavailable</Text>
                )}
              </Section>
            )}

            {/* Open invoices — tick to apply the payment to specific invoices */}
            {selectedTenant && (invLoading || openInvoices.length > 0) && (
              <Section title={`Open invoices${openInvoices.length ? ` · ${openInvoices.length}` : ''}`} padded={false}>
                {invLoading ? (
                  <ActivityIndicator size="small" color={theme.color.primary} style={{ marginVertical: theme.space.md }} />
                ) : (
                  <>
                    {openInvoices.map((inv, i) => {
                      const on = selectedInv.includes(inv._id);
                      return (
                        <Pressable
                          key={inv._id}
                          style={({ pressed }) => [styles.openInvRow, i > 0 && styles.openInvDivider, (on || pressed) && styles.openInvOn]}
                          onPress={() => toggleInvoice(inv._id)}
                          accessibilityRole="checkbox"
                          accessibilityState={{ checked: on }}
                        >
                          <Tick on={on} />
                          <View style={{ flex: 1, minWidth: 0 }}>
                            <Text style={styles.openInvNum} numberOfLines={1}>{inv.invoiceNumber || T.invoice}</Text>
                            <Text style={styles.openInvCat} numberOfLines={1}>
                              {INVOICE_CATEGORY_LABEL[inv.category] ?? inv.category}
                              {inv.dueDate ? ` · Due ${fmtDate(inv.dueDate)}` : ''}
                            </Text>
                          </View>
                          <Text style={styles.openInvAmt}>KES {fmtMoney(inv.outstanding)}</Text>
                        </Pressable>
                      );
                    })}
                    <Text style={styles.invHelp}>
                      {selectedInv.length
                        ? `Payment goes to the ${selectedInv.length} selected invoice${selectedInv.length > 1 ? 's' : ''}, oldest first.`
                        : 'Nothing ticked: the payment settles the oldest open invoices first.'}
                    </Text>
                  </>
                )}
              </Section>
            )}

            <Section title="Payment">
              <View style={styles.body}>
                <ChoiceChips label="Payment method" required options={PAYMENT_METHODS} value={paymentMethod} onChange={setPaymentMethod} />

                <View style={{ gap: 6 }}>
                  <TextField
                    label="Amount"
                    required
                    prefix="KES"
                    keyboardType="decimal-pad"
                    placeholder="0.00"
                    value={amount}
                    onChangeText={t => setAmount(cleanDecimal(t))}
                  />
                  {selectedTenant && preview.scopeTotal > 0.009 ? (
                    <Pressable onPress={() => setAmount(String(preview.scopeTotal))} hitSlop={8} accessibilityRole="button">
                      <Text style={styles.fillLink}>
                        Use {preview.chosen.length ? 'selected' : 'total open'}: {fmtMoney(preview.scopeTotal)}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
                {preview.excess > 0.009 ? (
                  <Notice
                    tone="warning"
                    text={`KES ${fmtMoney(preview.excess)} is more than the ${preview.chosen.length ? 'selected' : 'open'} invoices and will be kept as a rent prepayment.`}
                  />
                ) : null}

                <TextField
                  label={method.refLabel.charAt(0).toUpperCase() + method.refLabel.slice(1)}
                  required
                  placeholder={method.refHint}
                  value={refNumber}
                  onChangeText={setRefNumber}
                  autoCapitalize="characters"
                  autoCorrect={false}
                  hint="Must be unique in your company; a duplicate is rejected."
                />

                <DateField label="Payment date" value={paymentDate} onChange={setPaymentDate} required />

                <TextField
                  label="Notes"
                  placeholder="Optional notes"
                  value={description}
                  onChangeText={setDescription}
                  multiline
                />
              </View>
            </Section>

            <Section title="Received into">
              <View style={styles.body}>
                {!directToLandlord && (
                  <Dropdown
                    label="Cashbook"
                    placeholder="Select cashbook"
                    selectedId={cashbookId}
                    selectedLabel={cashbookLabel}
                    items={cashbooks}
                    onSelect={(item) => { setCashbookId(item._id); setCashbookLabel(item.label); setCashbookOpen(false); }}
                    loading={cashbooksLoading}
                    open={cashbookOpen}
                    onToggle={() => setCashbookOpen(o => !o)}
                    required
                    emptyText="No cashbooks found"
                  />
                )}

                <Pressable
                  style={styles.toggle}
                  onPress={() => setDirectToLandlord(v => !v)}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: directToLandlord }}
                >
                  <Tick on={directToLandlord} size={20} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.toggleLabel}>Paid directly to landlord</Text>
                    <Text style={styles.toggleHint}>No cashbook required</Text>
                  </View>
                </Pressable>
              </View>
            </Section>
          </ScrollView>

          <FormFooter>
            <Button title="Cancel" variant="outline" flex disabled={submitting} onPress={() => router.back()} />
            <Button title="Record payment" icon="checkmark" flex loading={submitting} onPress={submit} />
          </FormFooter>
        </KeyboardAvoidingView>
      </Screen>
    </>
  );
}

const { color, radius, space } = theme;
const styles = StyleSheet.create({
  scroll: { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  body:   { paddingVertical: space.md, gap: space.md },

  fillLink: { fontSize: 12, fontWeight: '700', color: color.primary },

  tenantChip: {
    flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44,
    backgroundColor: color.primaryTint, borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth, borderColor: tones.brand.border,
    paddingHorizontal: space.md, paddingVertical: space.sm,
  },
  tenantChipName: { fontSize: 14, fontWeight: '700', color: color.primary },
  tenantChipSub:  { fontSize: 12, color: color.textMuted, marginTop: 1 },

  inlineToggle:     { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 32 },
  inlineToggleText: { flex: 1, fontSize: 12.5, color: color.textSecondary },

  results:   { borderWidth: StyleSheet.hairlineWidth, borderColor: color.border, borderRadius: radius.sm, overflow: 'hidden' },
  noResults: { fontSize: 13, color: color.textMuted, textAlign: 'center' },

  openInvRow:     { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: 11, minHeight: 52 },
  openInvDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.divider },
  openInvOn:      { backgroundColor: color.pressed },
  openInvNum:     { fontSize: 13.5, fontWeight: '700', color: color.text },
  openInvCat:     { fontSize: 12, color: color.textMuted, marginTop: 1 },
  openInvAmt:     { fontSize: 13.5, fontWeight: '800', color: tones.danger.fg, fontVariant: ['tabular-nums'] },
  invHelp:        { fontSize: 12, color: color.textMuted, paddingHorizontal: space.lg, paddingVertical: space.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.divider },

  toggle:      { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 44 },
  toggleLabel: { fontSize: 14, fontWeight: '600', color: color.text },
  toggleHint:  { fontSize: 12, color: color.textMuted, marginTop: 1 },
});
