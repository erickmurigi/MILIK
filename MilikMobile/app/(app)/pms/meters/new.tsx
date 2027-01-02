import { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, Pressable, ScrollView, Switch, KeyboardAvoidingView, Platform } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import api from '../../../../services/api';
import { getPropertyChoices } from '../../../../services/lookups';
import {
  Screen, Section, KeyValue, TextField, FieldRow, FieldLabel, FormFooter, Button, Notice, theme, tones,
} from '../../../../components/milik';
import { Dropdown, DropdownItem } from '../../../../components/ui/Dropdown';
import { DateField } from '../../../../components/ui/DateField';
import { apiError, cleanDecimal, fmtDate, fmtKES, fmtNumber, todayISO } from '../../../../utils/pmsFormat';
import { meterInvoiceDate, periodNotStarted, periodStart } from '../../../../utils/meterBilling';
import { milikAlert } from '../../../../components/milik/dialog';
import { useTerms, lower, currentTerms } from '../../../../utils/terms';

const DEFAULT_UTILITIES = ['Water', 'Electricity', 'Gas'];

const UTILITY_ICONS: Record<string, string> = {
  water: 'water-outline', electricity: 'flash-outline', gas: 'flame-outline',
};

const MONTHS_FULL = ['January','February','March','April','May','June',
                     'July','August','September','October','November','December'];
const today = new Date();
const pad2  = (n: number) => String(n).padStart(2, '0');

type UnitUtility = { utility?: string; unitCharge?: number };
type UnitOption = DropdownItem & {
  tenantId?:   string;
  tenantName?: string;
  utilities:   UnitUtility[];
};
type PropertyOption = DropdownItem & {
  rates: { utilityType?: string; unitCost?: number; isActive?: boolean }[];
};
type CompanyUtility = { name?: string; unitCost?: number; isActive?: boolean };
type PastReading = { billingPeriod?: string; readingDate?: string; currentReading?: number; status?: string; property?: { _id?: string } | string };

const eq = (a?: string, b?: string) => (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase();

export default function NewMeterReadingScreen() {
  const T = useTerms();
  const router = useRouter();

  // ── Property → unit ──────────────────────────────────────────────────────
  const [properties,    setProperties]    = useState<PropertyOption[]>([]);
  const [propsLoading,  setPropsLoading]  = useState(false);
  const [property,      setProperty]      = useState<PropertyOption | null>(null);
  const [propOpen,      setPropOpen]      = useState(false);

  const [units,         setUnits]         = useState<UnitOption[]>([]);
  const [unitsLoading,  setUnitsLoading]  = useState(false);
  const [unit,          setUnit]          = useState<UnitOption | null>(null);
  const [unitOpen,      setUnitOpen]      = useState(false);

  const [companyUtilities, setCompanyUtilities] = useState<CompanyUtility[]>([]);

  // ── Form fields ──────────────────────────────────────────────────────────
  const [utilityType,  setUtilityType] = useState('Water');
  const [bpYear,       setBpYear]      = useState(today.getFullYear());
  const [bpMonth,      setBpMonth]     = useState(today.getMonth() + 1);
  const [readingDate,  setReadingDate] = useState(todayISO());
  const [prevReading,  setPrevReading] = useState('');
  const [currReading,  setCurrReading] = useState('');
  const [rate,         setRate]        = useState('');
  const [rateTouched,  setRateTouched] = useState(false);
  const [meterReset,   setMeterReset]  = useState(false);
  const [generateInvoice, setGenerateInvoice] = useState(false);
  const [submitting,   setSubmitting]  = useState(false);
  const submittingRef = useRef(false);

  const [pastReadings, setPastReadings] = useState<PastReading[]>([]);
  const billingPeriod = `${bpYear}-${pad2(bpMonth)}`;

  // Load properties + company utility rates once
  useEffect(() => {
    setPropsLoading(true);
    getPropertyChoices()
      .then((rows) =>
        setProperties(
          rows.map((p: any) => ({
            _id: p._id, label: p.propertyName, sublabel: p.propertyCode, rates: p.utilityRates ?? [],
          }))
        )
      )
      .catch((err) => milikAlert('Could not load properties', apiError(err, 'Failed to load properties.')))
      .finally(() => setPropsLoading(false));

    api.get('/utilities').then(({ data }) => setCompanyUtilities(Array.isArray(data) ? data : [])).catch(() => {});
  }, []);

  // Units (with their current tenant and configured utilities) for the chosen property
  useEffect(() => {
    setUnits([]); setUnit(null);
    if (!property) return;
    let cancelled = false;
    setUnitsLoading(true);
    api.get('/units', { params: { property: property._id, limit: 1000 } })
      .then(({ data }) => {
        if (cancelled) return;
        setUnits((data.data ?? []).map((u: any) => ({
          _id:        u._id,
          label:      `${currentTerms().unit} ${u.unitNumber}`,
          sublabel:   u.currentTenant?.name ?? 'Vacant',
          tenantId:   u.currentTenant?._id,
          tenantName: u.currentTenant?.name,
          utilities:  u.utilities ?? [],
        })));
      })
      .catch((err) => { if (!cancelled) milikAlert('Could not load units', apiError(err, 'Failed to load units.')); })
      .finally(() => { if (!cancelled) setUnitsLoading(false); });
    return () => { cancelled = true; };
  }, [property]);

  // Utility options: what the unit / property is actually set up with, else the common three.
  const utilityOptions = useMemo(() => {
    const names: string[] = [];
    const add = (n?: string) => { const t = (n ?? '').trim(); if (t && !names.some(x => eq(x, t))) names.push(t); };
    unit?.utilities.forEach(u => add(u.utility));
    property?.rates.forEach(r => { if (r.isActive !== false) add(r.utilityType); });
    return names.length ? names : DEFAULT_UTILITIES;
  }, [unit, property]);

  // Keep the chosen utility valid when the options change
  useEffect(() => {
    if (!utilityOptions.some(n => eq(n, utilityType))) setUtilityType(utilityOptions[0]);
  }, [utilityOptions, utilityType]);

  // Default rate: same precedence as the server (unit -> property -> company utility)
  const defaultRate = useMemo(() => {
    const fromUnit = unit?.utilities.find(u => eq(u.utility, utilityType));
    if (fromUnit && Number.isFinite(Number(fromUnit.unitCharge))) return Number(fromUnit.unitCharge);
    const fromProp = property?.rates.find(r => eq(r.utilityType, utilityType) && r.isActive !== false);
    if (fromProp && Number.isFinite(Number(fromProp.unitCost))) return Number(fromProp.unitCost);
    const fromCompany = companyUtilities.find(c => eq(c.name, utilityType) && c.isActive !== false);
    if (fromCompany && Number.isFinite(Number(fromCompany.unitCost))) return Number(fromCompany.unitCost);
    return 0;
  }, [unit, property, utilityType, companyUtilities]);

  useEffect(() => {
    if (!rateTouched) setRate(defaultRate > 0 ? String(defaultRate) : '');
  }, [defaultRate, rateTouched]);

  // Past readings for this unit + utility -> previous reading and duplicate detection
  useEffect(() => {
    setPastReadings([]);
    if (!unit) return;
    let cancelled = false;
    api.get('/meter-readings', { params: { unit: unit._id, utilityType, limit: 200 } })
      .then(({ data }) => { if (!cancelled) setPastReadings(data?.data ?? []); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [unit, utilityType]);

  const liveReadings = useMemo(
    () => pastReadings.filter(r => r.status === 'draft' || r.status === 'scheduled' || r.status === 'billed'),
    [pastReadings],
  );
  const duplicate = useMemo(() => liveReadings.some(r => r.billingPeriod === billingPeriod), [liveReadings, billingPeriod]);
  const inferredPrevious = useMemo(() => {
    const earlier = liveReadings
      .filter(r => (r.billingPeriod ?? '') < billingPeriod)
      .sort((a, b) =>
        String(b.billingPeriod).localeCompare(String(a.billingPeriod)) ||
        new Date(b.readingDate ?? 0).getTime() - new Date(a.readingDate ?? 0).getTime());
    return Number(earlier[0]?.currentReading || 0);
  }, [liveReadings, billingPeriod]);

  const prevPeriod = () => bpMonth === 1 ? (setBpMonth(12), setBpYear(y => y - 1)) : setBpMonth(m => m - 1);
  const nextPeriod = () => bpMonth === 12 ? (setBpMonth(1), setBpYear(y => y + 1)) : setBpMonth(m => m + 1);

  const effectivePrev  = prevReading === '' ? inferredPrevious : Number(prevReading);
  const currNum        = Number(currReading);
  const rateNum        = Number(rate);
  const consumption    = currReading === '' ? 0 : meterReset ? currNum : Math.max(0, currNum - effectivePrev);
  const estimatedAmount = consumption * (Number.isFinite(rateNum) ? rateNum : 0);
  const lowerThanPrev  = currReading !== '' && !meterReset && currNum < effectivePrev;
  const noTenant       = !!unit && !unit.tenantId;

  useEffect(() => { if (noTenant) setGenerateInvoice(false); }, [noTenant]);

  const save = async () => {
    if (submittingRef.current) return;
    if (!property || !unit) { milikAlert('Missing', 'Select a property and unit.'); return; }
    if (currReading === '' || !Number.isFinite(currNum)) { milikAlert('Missing', 'Enter the current meter reading.'); return; }
    if (lowerThanPrev) {
      milikAlert('Invalid reading', `The current reading is lower than the previous reading (${fmtNumber(effectivePrev)}). If the meter was replaced or reset, switch on "Meter reset".`);
      return;
    }
    if (duplicate) {
      milikAlert('Already recorded', `A ${utilityType} reading already exists for ${unit.label} in ${billingPeriod}.`);
      return;
    }
    if (!Number.isFinite(rateNum) || rateNum <= 0) { milikAlert('Missing', 'Enter the rate per unit.'); return; }

    const doSave = async () => {
      submittingRef.current = true;
      setSubmitting(true);
      let savedId: string | undefined;
      try {
        const { data } = await api.post('/meter-readings', {
          property:        property._id,
          unit:            unit._id,
          tenant:          unit.tenantId || undefined,
          utilityType,
          billingPeriod,
          readingDate,
          // blank previous = let the server derive it from the last reading
          previousReading: prevReading === '' ? undefined : Number(prevReading),
          currentReading:  currNum,
          rate:            rateNum,
          isMeterReset:    meterReset,
        });
        savedId = data?._id;
      } catch (err) {
        milikAlert('Not saved', apiError(err, 'Failed to save reading.'));
        submittingRef.current = false;
        setSubmitting(false);
        return;
      }

      if (generateInvoice && savedId) {
        try {
          const invoiceDate = meterInvoiceDate({ readingDate, billingPeriod });
          const { data } = await api.post(`/meter-readings/${savedId}/bill`, { invoiceDate, dueDate: invoiceDate });
          const no = data?.invoice?.invoiceNumber;
          if (data?.scheduled) {
            milikAlert('Saved and scheduled', `Reading saved. ${data?.message || `Bills on ${fmtDate(periodStart(billingPeriod))}.`}`, [{ text: 'OK', onPress: () => router.back() }]);
          } else milikAlert('Saved and billed', no ? `Reading saved. ${T.utility} ${lower(T.invoice)} ${no} created.` : 'Reading saved and invoiced.', [{ text: 'OK', onPress: () => router.back() }]);
        } catch (err) {
          milikAlert(
            'Reading saved, not billed',
            `${apiError(err, 'The invoice could not be generated.')}\n\nYou can bill it later from the meter readings list.`,
            [{ text: 'OK', onPress: () => router.back() }],
          );
        }
      } else {
        milikAlert('Saved', `${T.meter} reading recorded as a draft.`, [{ text: 'OK', onPress: () => router.back() }]);
      }
      submittingRef.current = false;
      setSubmitting(false);
    };

    if (generateInvoice) {
      const later = periodNotStarted(billingPeriod);
      milikAlert(
        'Save and bill',
        later
          ? `Save the reading? The ${billingPeriod} period has not started yet, so the ${fmtKES(estimatedAmount)} utility invoice for ${unit.tenantName ?? 'the tenant'} is created automatically on ${fmtDate(periodStart(billingPeriod))}.`
          : `Save the reading and generate a ${fmtKES(estimatedAmount)} utility invoice for ${unit.tenantName ?? 'the tenant'}?`,
        [{ text: 'Cancel', style: 'cancel' }, { text: 'Save & Bill', onPress: doSave }],
      );
    } else {
      doSave();
    }
  };

  const switchTrack = { false: theme.color.border, true: theme.color.primary };

  return (
    <Screen>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <Section title="Location">
            <View style={styles.body}>
              <Dropdown
                label={T.property}
                placeholder="Select property"
                selectedId={property?._id}
                selectedLabel={property?.label}
                items={properties}
                onSelect={(item) => { setProperty(item as PropertyOption); setPropOpen(false); setRateTouched(false); }}
                onClear={() => { setProperty(null); }}
                loading={propsLoading}
                open={propOpen}
                onToggle={() => { setPropOpen(o => !o); setUnitOpen(false); }}
                required
              />
              <Dropdown
                label={T.unit}
                placeholder={property ? 'Select unit' : 'Select a property first'}
                selectedId={unit?._id}
                selectedLabel={unit?.label}
                items={units}
                onSelect={(item) => { setUnit(item as UnitOption); setUnitOpen(false); setRateTouched(false); setPrevReading(''); }}
                onClear={() => setUnit(null)}
                loading={unitsLoading}
                open={unitOpen}
                onToggle={() => { if (property) { setUnitOpen(o => !o); setPropOpen(false); } }}
                required
                emptyText="No units in this property"
              />
              {unit ? (
                <Notice
                  tone={noTenant ? 'warning' : 'brand'}
                  icon={noTenant ? 'warning-outline' : 'person-outline'}
                  text={noTenant
                    ? 'This unit has no active tenant. You can record the reading, but it cannot be billed until a tenant is assigned.'
                    : `Billed to ${unit.tenantName}`}
                />
              ) : null}
            </View>
          </Section>

          <Section title="Reading">
            <View style={styles.body}>
              {/* Utility type */}
              <View style={styles.field}>
                <FieldLabel label={`${T.utility} type`} required />
                <View style={styles.pillRow}>
                  {utilityOptions.map(name => {
                    const on = eq(name, utilityType);
                    return (
                      <Pressable
                        key={name}
                        accessibilityRole="button"
                        accessibilityState={{ selected: on }}
                        style={({ pressed }) => [styles.pill, on && styles.pillActive, pressed && !on && styles.pillPressed]}
                        onPress={() => { setUtilityType(name); setRateTouched(false); setPrevReading(''); }}
                      >
                        <Ionicons name={(UTILITY_ICONS[name.toLowerCase()] ?? 'speedometer-outline') as any} size={15} color={on ? '#fff' : theme.color.textSecondary} />
                        <Text style={[styles.pillText, on && styles.pillTextActive]}>{name}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              {/* Billing period */}
              <View style={styles.field}>
                <FieldLabel label="Billing period" required />
                <View style={styles.pickerRow}>
                  <Pressable style={({ pressed }) => [styles.pickerArrow, pressed && styles.pillPressed]} onPress={prevPeriod} accessibilityLabel="Previous month">
                    <Ionicons name="chevron-back" size={18} color={theme.color.primary} />
                  </Pressable>
                  <View style={styles.pickerCenter}>
                    <Text style={styles.pickerValue}>{MONTHS_FULL[bpMonth - 1]} {bpYear}</Text>
                    <Text style={styles.pickerSub}>{billingPeriod}</Text>
                  </View>
                  <Pressable style={({ pressed }) => [styles.pickerArrow, styles.pickerArrowRight, pressed && styles.pillPressed]} onPress={nextPeriod} accessibilityLabel="Next month">
                    <Ionicons name="chevron-forward" size={18} color={theme.color.primary} />
                  </Pressable>
                </View>
                {duplicate ? (
                  <Text style={styles.errorText}>A {utilityType} reading already exists for this unit and period.</Text>
                ) : null}
              </View>

              <DateField label="Reading date" value={readingDate} onChange={setReadingDate} required />

              <FieldRow>
                <TextField
                  label="Previous"
                  keyboardType="decimal-pad"
                  placeholder={unit ? fmtNumber(inferredPrevious) : '0'}
                  value={prevReading}
                  onChangeText={t => setPrevReading(cleanDecimal(t))}
                  hint={unit && prevReading === '' ? 'Auto: last recorded reading' : undefined}
                />
                <TextField
                  label="Current"
                  required
                  keyboardType="decimal-pad"
                  placeholder="0"
                  value={currReading}
                  onChangeText={t => setCurrReading(cleanDecimal(t))}
                  error={lowerThanPrev ? `Lower than the previous reading (${fmtNumber(effectivePrev)}).` : undefined}
                />
              </FieldRow>

              <View style={styles.switchRow}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.switchLabel}>{T.meter} reset / replaced</Text>
                  <Text style={styles.switchSub}>Usage will equal the current reading</Text>
                </View>
                <Switch value={meterReset} onValueChange={setMeterReset} trackColor={switchTrack} thumbColor="#fff" accessibilityLabel={`${T.meter} reset or replaced`} />
              </View>

              <TextField
                label="Rate per unit"
                required
                prefix="KES"
                keyboardType="decimal-pad"
                placeholder="0.00"
                value={rate}
                onChangeText={t => { setRateTouched(true); setRate(cleanDecimal(t)); }}
                hint={unit && defaultRate <= 0 && !rateTouched ? `No rate is set up for ${utilityType} on this unit/property. Enter one.` : undefined}
              />
            </View>
          </Section>

          {currReading !== '' ? (
            <Section title="Summary">
              <KeyValue label="Consumption" value={`${fmtNumber(consumption)} units`} last={!(rateNum > 0)} />
              {rateNum > 0 ? <KeyValue label="Estimated bill" value={fmtKES(estimatedAmount)} strong last /> : null}
            </Section>
          ) : null}

          <Section title="Billing">
            <View style={[styles.switchRow, styles.switchPad, noTenant && { opacity: 0.5 }]}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.switchLabel}>Generate invoice</Text>
                <Text style={styles.switchSub}>Create the tenant's utility invoice right after saving</Text>
              </View>
              <Switch
                value={generateInvoice}
                onValueChange={setGenerateInvoice}
                disabled={noTenant}
                trackColor={switchTrack}
                thumbColor="#fff"
                accessibilityLabel="Generate invoice"
              />
            </View>
          </Section>
        </ScrollView>

        <FormFooter>
          <Button title="Cancel" variant="outline" flex disabled={submitting} onPress={() => router.back()} />
          <Button title={generateInvoice ? 'Save and bill' : 'Save reading'} icon="checkmark" flex loading={submitting} onPress={save} />
        </FormFooter>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const { color, space, radius } = theme;
const styles = StyleSheet.create({
  scroll: { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  body:   { paddingVertical: space.md, gap: space.md },
  field:  { gap: 6 },
  errorText: { fontSize: 11.5, color: tones.danger.fg, fontWeight: '600' },

  pillRow: { flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' },
  pill: {
    flexGrow: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    minHeight: 44, paddingHorizontal: space.md, borderRadius: radius.sm,
    borderWidth: 1, borderColor: color.border, backgroundColor: color.surface,
  },
  pillActive:     { backgroundColor: color.primary, borderColor: color.primary },
  pillPressed:    { backgroundColor: color.pressed },
  pillText:       { fontSize: 13, fontWeight: '600', color: color.textSecondary },
  pillTextActive: { color: '#fff' },

  pickerRow: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: color.surface, borderRadius: radius.sm,
    borderWidth: 1, borderColor: color.border, overflow: 'hidden',
  },
  pickerArrow:      { width: 48, height: 48, alignItems: 'center', justifyContent: 'center', borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: color.border },
  pickerArrowRight: { borderRightWidth: 0, borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: color.border },
  pickerCenter:     { flex: 1, alignItems: 'center', gap: 1 },
  pickerValue:      { fontSize: 15, fontWeight: '700', color: color.text },
  pickerSub:        { fontSize: 11, color: color.textMuted, fontVariant: ['tabular-nums'] },

  switchRow:   { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 44 },
  switchPad:   { paddingVertical: space.md },
  switchLabel: { fontSize: 13, fontWeight: '700', color: color.text },
  switchSub:   { fontSize: 12, color: color.textMuted },
});
