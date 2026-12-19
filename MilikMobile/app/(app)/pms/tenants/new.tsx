// New / Edit tenant — the mobile version of the web's Add Tenant form (MilikClient/src/pages/Tenants/
// AddTenant.jsx): same fields, same unit autofill, same validation, same payload. After a new tenant is
// saved the opening-invoice checklist opens (tenants/[id]/opening), which the server builds and posts.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Switch, Pressable, KeyboardAvoidingView, Platform } from 'react-native';
import { useLocalSearchParams, useRouter, Stack } from 'expo-router';
import { useSelector } from 'react-redux';
import Ionicons from '@expo/vector-icons/Ionicons';
import api from '../../../../services/api';
import { getActivePropertyChoices } from '../../../../services/lookups';
import {
  Screen, Section, TextField, FieldRow, FormFooter, Button, IconButton, Notice, theme,
} from '../../../../components/milik';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { Dropdown, DropdownItem } from '../../../../components/ui/Dropdown';
import { DateField } from '../../../../components/ui/DateField';
import { apiError, cleanDecimal, fmtKES } from '../../../../utils/pmsFormat';
import { milikAlert } from '../../../../components/milik/dialog';
import { useTerms, lower } from '../../../../utils/terms';
import { hasCompanyPermission } from '../../../../utils/permissions';
import { loadCompanySettings } from '../../../../utils/companySettings';
import { resolveDefaultDepositHolder } from '../../../../utils/depositHolder';
import type { RootState } from '../../../../redux/store';

/* ── Shapes ──────────────────────────────────────────────────────────────── */

type Utility = { utility: string; utilityLabel: string; unitCharge: number; isIncluded: boolean };
type OtherDeposit = { depositType: string; amount: string; chargeMode: string; refundable: boolean; currency: string };
type UnitRec = {
  _id: string; unitNumber?: string; status?: string; isVacant?: boolean;
  rent?: number; deposit?: number; deposits?: any[]; utilities?: any[];
  property?: any;
};
type Picker = 'property' | 'unit' | 'lease' | 'holder' | 'relationship' | null;

type Form = {
  name: string; phone: string; email: string; idNumber: string;
  moveInDate: string; moveOutDate: string; leaseType: 'at_will' | 'fixed';
  rent: string; depositAmount: string; depositHeldBy: string;
  emergencyName: string; emergencyPhone: string; emergencyRelationship: string;
};

const EMPTY_FORM: Form = {
  name: '', phone: '', email: '', idNumber: '',
  moveInDate: '', moveOutDate: '', leaseType: 'at_will',
  rent: '', depositAmount: '', depositHeldBy: 'Management Company',
  emergencyName: '', emergencyPhone: '', emergencyRelationship: 'Family',
};

const RELATIONSHIPS: DropdownItem[] = ['Family', 'Friend', 'Guardian', 'Colleague', 'Other'].map((r) => ({ _id: r, label: r }));
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const KENYA_OFFSET_MS = 3 * 60 * 60 * 1000;

/* ── Helpers (same rules as the web form) ────────────────────────────────── */

const idOf = (v: any): string => String(v?._id || v?.id || v || '');

/** A stored date as the Nairobi calendar day, YYYY-MM-DD (dates saved at 21:00 UTC stay on their day). */
const toDayInput = (value: unknown): string => {
  if (!value) return '';
  const t = new Date(String(value)).getTime();
  return Number.isNaN(t) ? '' : new Date(t + KENYA_OFFSET_MS).toISOString().slice(0, 10);
};

const normalizeUtility = (u: any): Utility => {
  let utility = '';
  let utilityLabel = 'Unknown Utility';
  if (u?.utility && typeof u.utility === 'object') {
    utility = u.utility._id || u.utility.name || u.utility.utilityName || '';
    utilityLabel = u.utility.name || u.utility.utilityName || 'Unknown Utility';
  } else if (typeof u?.utility === 'string' && u.utility.trim()) {
    utility = u.utility.trim();
    utilityLabel = u.utilityLabel || utility;
  } else if (typeof u?.utilityLabel === 'string' && u.utilityLabel.trim()) {
    utilityLabel = u.utilityLabel.trim();
  }
  return { utility, utilityLabel, isIncluded: !!u?.isIncluded, unitCharge: Number(u?.unitCharge || 0) };
};

/** Same rows merged (one per utility + billed/included), charges added — web mergeUtilityEntries. */
const mergeUtilities = (rows: any[]): Utility[] => {
  const merged = new Map<string, Utility>();
  rows.forEach((row) => {
    const n = normalizeUtility(row);
    const value = String(n.utility || n.utilityLabel || '').trim();
    const label = String(n.utilityLabel || value).trim();
    if (!value && !label) return;
    const key = [value.toLowerCase(), label.toLowerCase(), n.isIncluded ? '1' : '0'].join('|');
    const cur = merged.get(key) || { utility: value || label, utilityLabel: label || value, unitCharge: 0, isIncluded: n.isIncluded };
    cur.unitCharge += n.unitCharge;
    merged.set(key, cur);
  });
  return [...merged.values()];
};

const utilityName = (u: Utility) => String(u.utilityLabel || u.utility || '').trim().toLowerCase();

/** The unit's other deposit types (Key, Utility…) — not the rent deposit; a percentage resolved against rent. */
const unitOtherDeposits = (unit: UnitRec): OtherDeposit[] =>
  (Array.isArray(unit.deposits) ? unit.deposits : [])
    .filter((d) => d?.depositType && !String(d.depositType).toLowerCase().includes('rent'))
    .map((d) => {
      const configured = Number(d.amount || 0);
      const pct = d.chargeMode === 'Percentage';
      const amount = pct ? Math.round((configured / 100) * Number(unit.rent || 0) * 100) / 100 : configured;
      return {
        depositType: String(d.depositType), amount: String(amount),
        chargeMode: pct ? 'Percentage' : 'Fixed Amount',
        refundable: d.refundable !== false, currency: d.currency === 'USD' ? 'USD' : 'KES',
      };
    });

const unitStatus = (u: UnitRec) => String(u.status || '').toLowerCase();
/** A new tenant can only take a vacant or reserved unit (the server checks again). */
const isAssignable = (u: UnitRec) => (unitStatus(u) === 'vacant' && u.isVacant !== false) || unitStatus(u) === 'reserved';

const isSelfManaging = (company: any) =>
  String(company?.companyMode || company?.operatingMode || company?.mode || '')
    .trim().toLowerCase().replace(/[\s-]+/g, '_') === 'self_managing_landlord';

type Loaded = { unitId: string; unit: UnitRec | null; utilities: Utility[]; status: string };
const NOT_LOADED: Loaded = { unitId: '', unit: null, utilities: [], status: '' };

/* ── Screen ──────────────────────────────────────────────────────────────── */

export default function TenantFormScreen() {
  const T = useTerms();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const isEdit = !!id;
  const { user, company } = useSelector((st: RootState) => st.auth);
  const canSave = hasCompanyPermission(user, company, 'tenants', isEdit ? 'update' : 'create', 'propertyManagement');
  const selfManaging = isSelfManaging(company);

  const [form, setForm] = useState<Form>(() => ({ ...EMPTY_FORM, depositHeldBy: selfManaging ? 'Landlord' : 'Management Company' }));
  const set = useCallback(<K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value })), []);

  const [otherDeposits, setOtherDeposits] = useState<OtherDeposit[]>([]);
  const [utilities,     setUtilities]     = useState<Utility[]>([]);
  const [showEmergency, setShowEmergency] = useState(false);
  const [picker,        setPicker]        = useState<Picker>(null);
  const toggle = (p: Picker) => setPicker((cur) => (cur === p ? null : p));

  const [properties,    setProperties]    = useState<DropdownItem[]>([]);
  const [propsLoading,  setPropsLoading]  = useState(true);
  const [property,      setProperty]      = useState<DropdownItem | null>(null);
  // The units last loaded, and for which property (loading = the chosen property's aren't in yet).
  const [unitsOf,       setUnitsOf]       = useState<{ propertyId: string; rows: UnitRec[] }>({ propertyId: '', rows: [] });
  const [unitId,        setUnitId]        = useState('');

  const [loadingExisting, setLoadingExisting] = useState(isEdit);
  const [submitting,      setSubmitting]      = useState(false);
  const submittingRef = useRef(false);

  // Values the user typed (or that were loaded for edit) are never overwritten by unit autofill.
  const depositTouched = useRef(false);
  const otherDepositsTouched = useRef(false);
  // Edit mode: what the tenant had when loaded.
  const [loaded, setLoaded] = useState<Loaded>(NOT_LOADED);
  // Units of each property, kept while the form is open so switching back and forth costs nothing
  // (a fresh form asks again, so vacancies are never stale).
  const unitsCache = useRef(new Map<string, Promise<UnitRec[]>>());
  // Deposit holder default: each property's own setting, then the company's (Operational Settings).
  const propertyRows = useRef(new Map<string, any>());
  const companyHolder = useRef('');
  const pickedProperty = useRef(false);

  useEffect(() => {
    if (isEdit) return;
    loadCompanySettings(company?._id).then((s) => {
      companyHolder.current = s?.depositHolderDefault || '';
      if (pickedProperty.current) return;
      const holder = resolveDefaultDepositHolder({ selfManaging, companyDefault: companyHolder.current });
      setForm((f) => (f.depositHeldBy === holder ? f : { ...f, depositHeldBy: holder }));
    });
  }, [isEdit, company?._id, selfManaging]);

  useEffect(() => {
    getActivePropertyChoices()
      .then((rows) => {
        propertyRows.current = new Map(rows.map((p: any) => [p._id, p]));
        setProperties(rows.map((p: any) => ({ _id: p._id, label: p.propertyName, sublabel: p.propertyCode })));
      })
      .catch((err) => milikAlert('Not loaded', apiError(err, `Failed to load ${lower(T.properties)}.`)))
      .finally(() => setPropsLoading(false));
  }, [T.properties]);

  // Edit: load the tenant
  useEffect(() => {
    if (!isEdit) return;
    api.get(`/tenants/${id}`)
      .then(({ data }) => {
        const t = data?.data;
        if (!t?._id) throw new Error('missing');
        const unit = t.unit && typeof t.unit === 'object' ? (t.unit as UnitRec) : null;
        const uid = idOf(t.unit);
        const prop = unit?.property;
        const savedUtilities = mergeUtilities(Array.isArray(t.utilities) ? t.utilities : []);
        setLoaded({ unitId: uid, unit, utilities: savedUtilities, status: String(t.status || '').toLowerCase() });
        depositTouched.current = true;
        otherDepositsTouched.current = true;
        setForm({
          name: t.name || '', phone: t.phone || '', email: t.email || '', idNumber: t.idNumber || '',
          moveInDate: toDayInput(t.moveInDate), moveOutDate: toDayInput(t.moveOutDate),
          leaseType: t.leaseType === 'fixed' ? 'fixed' : 'at_will',
          rent: t.rent !== undefined && t.rent !== null ? String(t.rent) : '',
          depositAmount: t.depositAmount !== undefined && t.depositAmount !== null ? String(t.depositAmount) : '',
          depositHeldBy: t.depositHeldBy === 'Landlord' ? 'Landlord' : 'Management Company',
          emergencyName: t.emergencyContact?.name || '',
          emergencyPhone: t.emergencyContact?.phone || '',
          emergencyRelationship: t.emergencyContact?.relationship || 'Family',
        });
        setOtherDeposits((Array.isArray(t.otherDeposits) ? t.otherDeposits : []).map((d: any) => ({
          depositType: d.depositType || '', amount: String(Number(d.amount || 0)),
          chargeMode: d.chargeMode === 'Percentage' ? 'Percentage' : 'Fixed Amount',
          refundable: d.refundable !== false, currency: d.currency === 'USD' ? 'USD' : 'KES',
        })));
        setUtilities(savedUtilities);
        setShowEmergency(!!(t.emergencyContact?.name || t.emergencyContact?.phone));
        if (prop) setProperty({ _id: idOf(prop), label: prop.propertyName || T.property });
        setUnitId(uid);
      })
      .catch((err) => milikAlert('Not loaded', apiError(err, `Failed to load the ${lower(T.tenant)}.`), [{ text: 'OK', onPress: () => router.back() }]))
      .finally(() => setLoadingExisting(false));
  }, [isEdit, id, router, T.property, T.tenant]);

  // Units of the chosen property
  const propertyId = property?._id ?? '';
  useEffect(() => {
    if (!propertyId) return;
    let cancelled = false;
    const cache = unitsCache.current;
    let request = cache.get(propertyId);
    if (!request) {
      request = api.get('/units', { params: { property: propertyId, limit: 1000 } })
        .then(({ data }) => (Array.isArray(data?.data) ? data.data : []) as UnitRec[]);
      cache.set(propertyId, request);
      request.catch(() => cache.delete(propertyId));
    }
    request
      .then((rows) => { if (!cancelled) setUnitsOf({ propertyId, rows }); })
      .catch((err) => {
        if (cancelled) return;
        setUnitsOf({ propertyId, rows: [] });
        milikAlert('Not loaded', apiError(err, `Failed to load ${lower(T.units)}.`));
      });
    return () => { cancelled = true; };
  }, [propertyId, T.units]);

  const unitsLoading = !!propertyId && unitsOf.propertyId !== propertyId;

  // Vacant or reserved units; in edit the tenant's own unit too.
  const unitRecords = useMemo(() => {
    const own = loaded.unit;
    const units = unitsOf.propertyId === propertyId ? unitsOf.rows : [];
    const list = units.filter((u) => isAssignable(u) || (isEdit && u._id === loaded.unitId));
    if (isEdit && own && idOf(own.property) === propertyId && !list.some((u) => u._id === own._id)) list.unshift(own);
    return list;
  }, [unitsOf, isEdit, propertyId, loaded]);

  const unitItems = useMemo<DropdownItem[]>(() => unitRecords.map((u) => ({
    _id: u._id,
    label: `${T.unit} ${u.unitNumber ?? ''}`.trim(),
    sublabel: [
      u._id === loaded.unitId ? 'Current' : unitStatus(u) === 'reserved' ? 'Reserved' : 'Vacant',
      Number(u.rent || 0) > 0 ? fmtKES(u.rent) : '',
    ].filter(Boolean).join(' · '),
  })), [unitRecords, T.unit, loaded.unitId]);

  const selectedUnitLabel = useMemo(() => unitItems.find((u) => u._id === unitId)?.label
    ?? (loaded.unit && unitId === loaded.unitId ? `${T.unit} ${loaded.unit.unitNumber ?? ''}` : ''),
  [unitItems, unitId, T.unit, loaded]);

  const pickProperty = (item: DropdownItem) => {
    setPicker(null);
    if (item._id === propertyId) return;
    setProperty(item);
    setUnitId('');
    setUtilities([]);
    set('rent', '');
    if (!isEdit) {
      pickedProperty.current = true;
      set('depositHeldBy', resolveDefaultDepositHolder({
        selfManaging, property: propertyRows.current.get(item._id), companyDefault: companyHolder.current,
      }));
    }
    if (!depositTouched.current) set('depositAmount', '');
    if (!otherDepositsTouched.current) setOtherDeposits([]);
  };

  // Unit autofill, as the web: rent from the unit, deposit = unit deposit or rent, other deposits, utilities.
  const pickUnit = (item: DropdownItem) => {
    setPicker(null);
    const unit = unitRecords.find((u) => u._id === item._id);
    if (!unit || unit._id === unitId) return;
    setUnitId(unit._id);
    const unitRent = Number(unit.rent || 0);
    if (unitRent > 0) set('rent', String(unitRent));
    if (!depositTouched.current) set('depositAmount', String(unit.deposit || unit.rent || ''));
    if (!otherDepositsTouched.current) setOtherDeposits(unitOtherDeposits(unit));
    const unitUtilities = mergeUtilities(Array.isArray(unit.utilities) ? unit.utilities : []);
    if (!isEdit) { setUtilities(unitUtilities); return; }
    if (unit._id === loaded.unitId) { setUtilities(loaded.utilities); return; }
    // Moved to another unit while editing: its utilities replace same-named rows; others stay.
    const names = new Set(unitUtilities.map(utilityName));
    setUtilities([...unitUtilities, ...loaded.utilities.filter((u) => !names.has(utilityName(u)))]);
  };

  const editDeposit = (index: number, amount: string) => {
    otherDepositsTouched.current = true;
    setOtherDeposits((rows) => rows.map((d, i) => (i === index ? { ...d, amount: cleanDecimal(amount) } : d)));
  };
  const removeDeposit = (index: number) => {
    otherDepositsTouched.current = true;
    setOtherDeposits((rows) => rows.filter((_, i) => i !== index));
  };
  const toggleUtility = (index: number) =>
    setUtilities((rows) => rows.map((u, i) => (i === index ? { ...u, isIncluded: !u.isIncluded } : u)));

  const validate = (): string | null => {
    if (!form.name.trim()) return `${T.tenant} name is required.`;
    if (form.email.trim() && !EMAIL_RE.test(form.email.trim())) return 'Enter a valid email address.';
    if (!propertyId) return `${T.property} is required.`;
    if (!unitId) return `${T.unit} is required.`;
    if (!form.moveInDate) return 'Move-in date is required (billing anchor).';
    const rent = parseFloat(form.rent);
    if (form.rent === '' || Number.isNaN(rent) || rent < 0) return `Valid monthly ${lower(T.rent)} is required.`;
    if (form.depositAmount === '' || Number(form.depositAmount) < 0) return 'Deposit amount is required.';
    if (!['Management Company', 'Landlord'].includes(form.depositHeldBy)) return 'Choose who holds the deposit.';
    if (form.leaseType === 'fixed') {
      if (!form.moveOutDate) return `Move-out date is required for fixed-term ${lower(T.lease)}s.`;
      if (form.moveOutDate <= form.moveInDate) return 'Move-out date must be after move-in date.';
    }
    if (!isEdit) {
      const unit = unitRecords.find((u) => u._id === unitId);
      if (!unit || !isAssignable(unit)) {
        return `The selected ${lower(T.unit)} is no longer available. Choose another ${lower(T.unit)}.`;
      }
    }
    return null;
  };

  const handleSubmit = async () => {
    if (submittingRef.current) return;
    if (!canSave) {
      milikAlert('Not allowed', `You do not have permission to ${isEdit ? 'update' : 'create'} ${lower(T.tenants)}.`);
      return;
    }
    const problem = validate();
    if (problem) { milikAlert('Check the form', problem); return; }

    const payload: Record<string, unknown> = {
      name: form.name.trim(),
      phone: form.phone.trim(),
      email: form.email.trim(),
      idNumber: form.idNumber.trim(),
      moveInDate: form.moveInDate,
      moveOutDate: form.leaseType === 'fixed' ? form.moveOutDate : null,
      leaseType: form.leaseType,
      rent: parseFloat(form.rent),
      depositAmount: parseFloat(form.depositAmount || '0'),
      depositHeldBy: form.depositHeldBy,
      otherDeposits: otherDeposits
        .map((d) => ({ ...d, amount: Number(d.amount || 0) }))
        .filter((d) => d.depositType && d.amount > 0),
      utilities,
      emergencyContact: {
        name: form.emergencyName.trim(),
        phone: form.emergencyPhone.trim(),
        relationship: form.emergencyRelationship || 'Family',
      },
    };
    // PUT only changes the fields sent: the unit goes only when it changed (fields this form doesn't
    // show — additional units, status, recurring charges, documents — are left as they are).
    if (!isEdit) Object.assign(payload, { property: propertyId, unit: unitId, status: 'active' });
    else if (unitId !== loaded.unitId) payload.unit = unitId;

    submittingRef.current = true;
    setSubmitting(true);
    try {
      if (isEdit) {
        await api.put(`/tenants/${id}`, payload);
        router.back();
        return;
      }
      const { data } = await api.post('/tenants', payload);
            const newId = idOf(data?.data);
      if (data?.warning) milikAlert(`${T.tenant} saved`, String(data.warning));
      if (newId) router.replace(`/pms/tenants/${newId}/opening` as any);
      else router.back();
    } catch (err) {
      milikAlert('Not saved', apiError(err, `Failed to ${isEdit ? 'update' : 'create'} ${lower(T.tenant)}.`));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  if (loadingExisting) {
    return (
      <Screen>
        <Stack.Screen options={{ title: `Edit ${T.tenant}` }} />
        <MilikLoader fullscreen />
      </Screen>
    );
  }

  const unitLocked = isEdit && loaded.status === 'terminated';
  const holderLabel = form.depositHeldBy === 'Landlord' ? T.landlord : 'Management Company';
  const holderItems: DropdownItem[] = [
    { _id: 'Management Company', label: 'Management Company' },
    { _id: 'Landlord', label: T.landlord },
  ];
  const leaseItems: DropdownItem[] = [
    { _id: 'at_will', label: 'At will' },
    { _id: 'fixed', label: 'Fixed term' },
  ];

  return (
    <>
      {isEdit ? <Stack.Screen options={{ title: `Edit ${T.tenant}` }} /> : null}
      <Screen>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            {!canSave ? (
              <Notice tone="warning" text={`You do not have permission to ${isEdit ? 'update' : 'create'} ${lower(T.tenants)}.`} />
            ) : null}

            <Section title={T.tenant}>
              <View style={styles.body}>
                <TextField
                  label="Full name" required placeholder="e.g. JANE WANJIRU"
                  value={form.name} onChangeText={(v) => set('name', v.toUpperCase())}
                  autoCapitalize="characters" maxLength={120}
                />
                <FieldRow>
                  <TextField
                    label="Phone" placeholder="0712 345 678" hint={'"-" if none'}
                    value={form.phone} onChangeText={(v) => set('phone', v)} keyboardType="phone-pad"
                  />
                  <TextField
                    label="ID number" placeholder="Optional"
                    value={form.idNumber} onChangeText={(v) => set('idNumber', v.toUpperCase())} autoCapitalize="characters"
                  />
                </FieldRow>
                <TextField
                  label="Email" placeholder="Optional"
                  value={form.email} onChangeText={(v) => set('email', v)}
                  keyboardType="email-address" autoCapitalize="none"
                />
              </View>
            </Section>

            <Section title={`${T.property} & ${lower(T.unit)}`}>
              <View style={styles.body}>
                {unitLocked ? (
                  <Notice tone="info" text={`This ${lower(T.tenant)} has moved out: their ${lower(T.unit)} can't be changed here.`} />
                ) : null}
                <Dropdown
                  label={T.property} placeholder={`Select ${lower(T.property)}`} required
                  selectedId={propertyId} selectedLabel={property?.label}
                  items={properties} loading={propsLoading}
                  open={picker === 'property'}
                  onToggle={() => { if (!unitLocked) toggle('property'); }}
                  onSelect={pickProperty}
                />
                <Dropdown
                  label={T.unit} required
                  placeholder={propertyId ? `Select ${lower(T.unit)}` : `Select a ${lower(T.property)} first`}
                  selectedId={unitId} selectedLabel={selectedUnitLabel}
                  items={unitItems} loading={unitsLoading}
                  open={picker === 'unit'}
                  onToggle={() => { if (propertyId && !unitLocked) toggle('unit'); }}
                  onSelect={pickUnit}
                  emptyText={`No vacant or reserved ${lower(T.units)}`}
                />
              </View>
            </Section>

            <Section title={T.lease}>
              <View style={styles.body}>
                <FieldRow>
                  <View style={styles.flex}>
                    <DateField label="Move-in date" required value={form.moveInDate} onChange={(v) => set('moveInDate', v)} />
                  </View>
                  <View style={styles.flex}>
                    <Dropdown
                      label={`${T.lease} type`} required
                      selectedId={form.leaseType} selectedLabel={leaseItems.find((l) => l._id === form.leaseType)?.label}
                      items={leaseItems} open={picker === 'lease'}
                      onToggle={() => toggle('lease')}
                      onSelect={(it) => { set('leaseType', it._id as Form['leaseType']); setPicker(null); }}
                    />
                  </View>
                </FieldRow>
                {form.leaseType === 'fixed' ? (
                  <DateField label="Move-out date" required value={form.moveOutDate} onChange={(v) => set('moveOutDate', v)} />
                ) : null}
              </View>
            </Section>

            <Section title="Billing">
              <View style={styles.body}>
                <FieldRow>
                  <TextField
                    label={`Monthly ${lower(T.rent)}`} required prefix="KES" placeholder="0.00"
                    value={form.rent} onChangeText={(v) => set('rent', cleanDecimal(v))} keyboardType="decimal-pad"
                  />
                  <TextField
                    label="Deposit" required prefix="KES" placeholder="0.00"
                    value={form.depositAmount}
                    onChangeText={(v) => { depositTouched.current = true; set('depositAmount', cleanDecimal(v)); }}
                    keyboardType="decimal-pad"
                  />
                </FieldRow>
                <Dropdown
                  label="Deposit held by" required
                  selectedId={form.depositHeldBy} selectedLabel={holderLabel}
                  items={holderItems} open={picker === 'holder'}
                  onToggle={() => toggle('holder')}
                  onSelect={(it) => { set('depositHeldBy', it._id); setPicker(null); }}
                />

                {otherDeposits.length ? (
                  <View>
                    <Text style={styles.subHead}>Other deposits</Text>
                    {otherDeposits.map((d, i) => (
                      <View key={`${d.depositType}-${i}`} style={styles.line}>
                        <Text style={styles.lineLabel} numberOfLines={1}>
                          {d.depositType}<Text style={styles.lineMeta}>{d.refundable ? ' · refundable' : ' · non-refundable'}</Text>
                        </Text>
                        <TextField
                          prefix="KES" value={d.amount} onChangeText={(v) => editDeposit(i, v)}
                          keyboardType="decimal-pad" containerStyle={styles.amountBox}
                        />
                        <IconButton icon="close" label={`Remove ${d.depositType}`} onPress={() => removeDeposit(i)} />
                      </View>
                    ))}
                  </View>
                ) : null}

                {utilities.length ? (
                  <View>
                    <Text style={styles.subHead}>{T.utilities} billed separately</Text>
                    {utilities.map((u, i) => (
                      <View key={`${u.utility}-${u.isIncluded}-${i}`} style={styles.line}>
                        <Text style={styles.lineLabel} numberOfLines={1}>
                          {u.utilityLabel || u.utility}
                          <Text style={styles.lineMeta}>{u.isIncluded ? ` · in ${lower(T.rent)}` : ` · ${fmtKES(u.unitCharge)}`}</Text>
                        </Text>
                        <Switch
                          value={!u.isIncluded}
                          onValueChange={() => toggleUtility(i)}
                          trackColor={{ false: color.border, true: color.primary }}
                          thumbColor="#fff"
                          accessibilityLabel={`Bill ${u.utilityLabel || u.utility}`}
                        />
                      </View>
                    ))}
                  </View>
                ) : null}
              </View>
            </Section>

            <Section padded={false}>
              <Pressable style={styles.collapseHead} onPress={() => setShowEmergency((v) => !v)} accessibilityRole="button">
                <Text style={styles.collapseTitle}>Emergency contact</Text>
                <Ionicons name={showEmergency ? 'chevron-up' : 'chevron-down'} size={16} color={color.textMuted} />
              </Pressable>
              {showEmergency ? (
                <View style={[styles.body, styles.collapseBody]}>
                  <TextField
                    label="Name" placeholder="Optional"
                    value={form.emergencyName} onChangeText={(v) => set('emergencyName', v.toUpperCase())} autoCapitalize="characters"
                  />
                  <TextField
                    label="Phone" placeholder="Optional"
                    value={form.emergencyPhone} onChangeText={(v) => set('emergencyPhone', v)} keyboardType="phone-pad"
                  />
                  <Dropdown
                    label="Relationship"
                    selectedId={form.emergencyRelationship} selectedLabel={form.emergencyRelationship}
                    items={RELATIONSHIPS} open={picker === 'relationship'}
                    onToggle={() => toggle('relationship')}
                    onSelect={(it) => { set('emergencyRelationship', it._id); setPicker(null); }}
                  />
                </View>
              ) : null}
            </Section>
          </ScrollView>

          <FormFooter>
            <Button title="Cancel" variant="outline" flex disabled={submitting} onPress={() => router.back()} />
            <Button
              title={isEdit ? 'Save changes' : `Create ${lower(T.tenant)}`} icon="checkmark" flex
              loading={submitting} disabled={!canSave} onPress={handleSubmit}
            />
          </FormFooter>
        </KeyboardAvoidingView>
      </Screen>
    </>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  scroll:        { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  body:          { paddingVertical: space.md, gap: space.md },
  flex:          { flex: 1 },
  subHead:       { fontSize: 12.5, fontWeight: '700', color: color.text, marginBottom: space.xs },
  line:          { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.border },
  lineLabel:     { flex: 1, fontSize: 13.5, fontWeight: '600', color: color.text },
  lineMeta:      { fontSize: 12, fontWeight: '400', color: color.textMuted },
  amountBox:     { flex: 0, width: 130 },
  collapseHead:  { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.md, minHeight: 40 },
  collapseTitle: { fontSize: 12, fontWeight: '800', color: color.text, textTransform: 'uppercase', letterSpacing: 0.4 },
  collapseBody:  { paddingHorizontal: space.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.border },
});
