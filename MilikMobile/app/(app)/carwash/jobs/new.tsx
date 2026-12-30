import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TextInput, Pressable, KeyboardAvoidingView, Platform, Switch } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Stack, useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import {
  Screen, Section, TextField, FieldRow, FieldLabel, FormFooter, Button, ErrorState, theme, tones,
} from '../../../../components/milik';
import { cleanDecimal, fmtKES, todayISO } from '../../../../utils/pmsFormat';
import { cwError, listOf, normalizePlate, round2, toMsisdn } from '../../../../utils/carwash';
import { milikAlert } from '../../../../components/milik/dialog';
import { useSettingsOnFocus, useSettingsVersion } from '../../../../utils/settingsSync';

const VEHICLE_TYPES = [
  { label: 'Sedan / Saloon',       icon: 'car-outline'       },
  { label: 'Hatchback',            icon: 'car-sport-outline' },
  { label: 'SUV',                  icon: 'car-outline'       },
  { label: 'Mini SUV / Crossover', icon: 'car-outline'       },
  { label: 'Van / Minivan',        icon: 'bus-outline'       },
  { label: 'Pickup / 4x4',         icon: 'car-outline'       },
  { label: 'Motorbike / Bike',     icon: 'bicycle-outline'   },
  { label: 'Tuk-tuk',              icon: 'car-outline'       },
  { label: 'Bus / Matatu',         icon: 'bus-outline'       },
];

const MAX_STAFF = 5;   // the server keeps at most five staff per job

type PricingTier = { vehicleType: string; price: number };
type Service = {
  _id: string; name: string; defaultPrice: number;
  vehicleType?: string; category?: string;
  pricingTiers?: PricingTier[];
  jobType?: 'both' | 'vehicle' | 'carpet';
  pricingType?: 'flat' | 'per_sqft';
  isTaxable?: boolean; taxRate?: number;
};
type Staff = { _id: string; name: string; role?: string };
type Lookup = { name: string; phone: string; credit: number; rewards: number } | null;

const hasTiers = (s: Service) => !!s.pricingTiers?.length;

/** Field-styled button that opens an inline picker panel. */
function PickerButton({ icon, text, filled, open, onPress }: {
  icon: string; text: string; filled: boolean; open: boolean; onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ expanded: open }}
      style={({ pressed }) => [styles.picker, open && styles.pickerOpen, pressed && styles.pressed]}>
      <Ionicons name={icon as any} size={16} color={filled ? theme.color.primary : theme.color.textFaint} />
      <Text style={[styles.pickerTxt, filled && styles.pickerTxtFilled]} numberOfLines={1}>{text}</Text>
      <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={theme.color.textFaint} />
    </Pressable>
  );
}

/** One selectable row inside a picker panel. */
function PickRow({ selected, onPress, children }: { selected: boolean; onPress: () => void; children: React.ReactNode }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="checkbox" accessibilityState={{ checked: selected }}
      style={({ pressed }) => [styles.pickRow, selected && styles.pickRowOn, pressed && styles.pressed]}>
      {children}
      {selected ? <Ionicons name="checkmark" size={15} color={theme.color.primary} style={{ marginLeft: 'auto' }} /> : null}
    </Pressable>
  );
}

const servicePrice = (svc: Service, vType: string): number => {
  const tier = vType ? svc.pricingTiers?.find(t => t.vehicleType === vType) : undefined;
  return tier ? tier.price : (svc.defaultPrice || 0);
};

export default function NewCarWashJobScreen() {
  const router = useRouter();

  const [plate,         setPlate]         = useState('');
  const [lookingUp,     setLookingUp]     = useState(false);
  const [known,         setKnown]         = useState<Lookup>(null);
  const [customerName,  setCustomerName]  = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const lookupTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lookupSeq   = useRef(0);
  const nameTouched  = useRef(false);
  const phoneTouched = useRef(false);

  const [vehicleType,       setVehicleType]       = useState('');
  const [showVehiclePicker, setShowVehiclePicker] = useState(false);

  const [services,       setServices]       = useState<Service[]>([]);
  const [svcSearch,      setSvcSearch]      = useState('');
  const [selectedSvcIds, setSelectedSvcIds] = useState<Set<string>>(new Set());
  const [showServicePicker, setShowServicePicker] = useState(false);
  const [staffList,       setStaffList]       = useState<Staff[]>([]);
  const [selectedStaff,   setSelectedStaff]   = useState<string[]>([]);
  const [showStaffPicker, setShowStaffPicker] = useState(false);
  const [loading,   setLoading]   = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [discountOn,  setDiscountOn]  = useState(false);
  const [discount,    setDiscount]    = useState('');
  const [discountCfg, setDiscountCfg] = useState({ minPrice: 0, maxPct: 0 });

  const [notes,      setNotes]      = useState('');
  const [submitting, setSubmitting] = useState(false);
  const submitLock = useRef(false);

  const loadRefs = useCallback(async () => {
    setLoading(true); setLoadError(null);
    const [svcRes, stfRes] = await Promise.allSettled([
      api.get('/carwash/services', { params: { active: true, limit: 500 } }),
      api.get('/carwash/staff',    { params: { active: true, limit: 100 } }),
    ]);
    if (svcRes.status === 'rejected') {
      setLoadError(cwError(svcRes.reason, 'Could not load the service list.'));
    } else {
      // Carpets are priced per square foot and belong to a different form; this screen books vehicles.
      setServices(listOf<Service>(svcRes.value.data, 'services').filter(s => s.jobType !== 'carpet' && s.pricingType !== 'per_sqft'));
    }
    if (stfRes.status === 'fulfilled') setStaffList(listOf<Staff>(stfRes.value.data, 'staff'));
    setLoading(false);
  }, []);

  useEffect(() => { loadRefs(); }, [loadRefs]);

  // Discount rules (Car Wash settings, changed on the web): read on opening and again when they may have
  // changed, without reloading the form. Optional: needs settings access, the server still checks.
  const cwVer = useSettingsVersion('carWash');
  useSettingsOnFocus('carWash');
  useEffect(() => {
    let alive = true;
    api.get('/carwash/settings').then(({ data }) => {
      if (!alive) return;
      const c = data?.data ?? {};
      setDiscountCfg({ minPrice: Number(c.discountMinJobPrice ?? 0), maxPct: Number(c.discountMaxPercent ?? 0) });
    }).catch(() => {});
    return () => { alive = false; };
  }, [cwVer]);
  useEffect(() => () => { if (lookupTimer.current) clearTimeout(lookupTimer.current); }, []);

  const handlePlateChange = (val: string) => {
    const up = val.toUpperCase();
    setPlate(up);
    if (lookupTimer.current) clearTimeout(lookupTimer.current);
    const p = normalizePlate(up);
    const seq = ++lookupSeq.current;
    if (p.length < 3) { setKnown(null); setLookingUp(false); return; }
    lookupTimer.current = setTimeout(async () => {
      setLookingUp(true);
      try {
        const { data } = await api.get(`/carwash/loyalty/plate/${encodeURIComponent(p)}`);
        if (seq !== lookupSeq.current) return;              // the plate changed while we were waiting
        const d = data?.data ?? data ?? {};
        const c = d.customer;
        if (c) {
          setKnown({ name: c.name || '', phone: c.phone || '', credit: Number(d.creditBalance || 0), rewards: Number(d.loyaltyCard?.pendingRewards || 0) });
          // never overwrite what the cashier has already typed
          if (!nameTouched.current)  setCustomerName(c.name || '');
          if (!phoneTouched.current) setCustomerPhone(c.phone || '');
        } else setKnown(null);
      } catch {
        if (seq === lookupSeq.current) setKnown(null);      // lookup is a convenience; never block the form on it
      } finally {
        if (seq === lookupSeq.current) setLookingUp(false);
      }
    }, 500);
  };

  const toggleService = (id: string) =>
    setSelectedSvcIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });

  const toggleStaff = (id: string) =>
    setSelectedStaff(prev => {
      if (prev.includes(id)) return prev.filter(s => s !== id);
      if (prev.length >= MAX_STAFF) { milikAlert('Staff limit', `A job can have at most ${MAX_STAFF} staff.`); return prev; }
      return [...prev, id];
    });

  const chosen = useMemo(() => services.filter(s => selectedSvcIds.has(s._id)), [services, selectedSvcIds]);
  const needsVehicleType = chosen.filter(s => hasTiers(s) && !vehicleType);

  const gross = round2(chosen.reduce((sum, s) => sum + servicePrice(s, vehicleType), 0));
  const vat   = round2(chosen.reduce((sum, s) => {
    const rate = s.isTaxable ? Number(s.taxRate) : 0;
    return rate > 0 ? sum + servicePrice(s, vehicleType) * rate / (100 + rate) : sum;
  }, 0));
  const discountNum   = discountOn ? Math.max(0, Number(discount) || 0) : 0;
  const discountEligible = discountCfg.minPrice <= 0 || gross > discountCfg.minPrice;
  const discountMax   = discountCfg.maxPct > 0 ? round2(gross * discountCfg.maxPct / 100) : gross;
  const net           = Math.max(0, round2(gross - discountNum));

  const shownServices = useMemo(() => {
    const q = svcSearch.trim().toLowerCase();
    return q ? services.filter(s => `${s.name} ${s.category || ''}`.toLowerCase().includes(q)) : services;
  }, [services, svcSearch]);

  const release = () => { submitLock.current = false; setSubmitting(false); };

  const create = async () => {
    try {
      const { data } = await api.post('/carwash/jobs', {
        jobType:      'vehicle',
        plateNumber:  normalizePlate(plate),
        serviceLines: chosen.map(s => ({
          service:     s._id,
          serviceName: s.name,
          vehicleType: vehicleType || s.vehicleType || '',
          price:       servicePrice(s, vehicleType),
        })),
        assignedStaff:  selectedStaff,
        customerName:   customerName.trim(),
        phone:          customerPhone.trim(),
        discountAmount: discountNum,
        notes:          notes.trim(),
      });
      const job = data?.data ?? data?.job;
      // Open the new job so it can be moved along / paid straight away.
      if (job?._id) router.replace(`/carwash/jobs/${job._id}` as any); else router.back();
    } catch (err) {
      milikAlert('Could not create job', cwError(err, 'Failed to create the job.'));
    } finally {
      release();
    }
  };

  const handleSubmit = async () => {
    if (submitLock.current) return;
    const p = normalizePlate(plate);
    if (!p)                    { milikAlert('Required', 'Enter the plate number.'); return; }
    if (chosen.length === 0)   { milikAlert('Required', 'Select at least one service.'); return; }
    if (needsVehicleType.length) {
      milikAlert('Choose the vehicle type', `${needsVehicleType.map(s => s.name).join(', ')} ${needsVehicleType.length > 1 ? 'are' : 'is'} priced by vehicle type.`);
      return;
    }
    if (gross <= 0)            { milikAlert('Invalid price', 'The total price must be greater than zero.'); return; }
    if (customerPhone.trim() && !toMsisdn(customerPhone)) {
      milikAlert('Check the phone number', 'Enter a valid Kenyan number (07XXXXXXXX) or leave it blank.');
      return;
    }
    if (discountOn && discountNum > 0) {
      if (!discountEligible) { milikAlert('Discount not allowed', `Discounts are only allowed on jobs above ${fmtKES(discountCfg.minPrice)}.`); return; }
      if (discountNum > discountMax + 0.009) {
        milikAlert('Discount too high', discountCfg.maxPct > 0 ? `The maximum discount is ${discountCfg.maxPct}% (${fmtKES(discountMax)}).` : 'The discount cannot exceed the job price.');
        return;
      }
    }

    submitLock.current = true;
    setSubmitting(true);
    // Same plate already booked today? Ask before creating a second job (web does the same).
    try {
      const { data } = await api.get('/carwash/jobs', { params: { search: p, date: todayISO(), limit: 1 } });
      const existing = listOf<{ jobNumber?: string; status?: string }>(data, 'jobs')[0];
      if (existing) {
        milikAlert(
          'Plate already booked today',
          `${p} already has job ${existing.jobNumber || ''} today (${existing.status || 'open'}). Create another job only if this is a separate visit.`,
          [
            { text: 'Cancel', style: 'cancel', onPress: release },
            { text: 'Create anyway', onPress: () => { create(); } },
          ],
        );
        return;
      }
    } catch { /* the check is advisory: carry on and create the job */ }
    create();
  };

  if (loading) return <MilikLoader fullscreen />;
  if (loadError) return <Screen><ErrorState message={loadError} onRetry={loadRefs} /></Screen>;

  return (
    <>
      <Stack.Screen options={{ title: 'New job' }} />
      <Screen>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView
            contentContainerStyle={styles.scroll}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            showsVerticalScrollIndicator={false}
          >
            {/* ── Vehicle ── */}
            <Section title="Vehicle">
              <View style={styles.body}>
                <TextField
                  label="Plate number"
                  required
                  prefix="KE"
                  placeholder="KAA 123X"
                  value={plate}
                  onChangeText={handlePlateChange}
                  autoCapitalize="characters"
                  autoCorrect={false}
                  maxLength={12}
                  returnKeyType="done"
                  hint={lookingUp ? 'Looking up the customer…' : undefined}
                  style={styles.plateInput}
                />

                {known ? (
                  <View style={styles.known}>
                    <Ionicons name="person-circle-outline" size={18} color={tones.success.fg} />
                    <View style={{ flex: 1, gap: 1 }}>
                      <Text style={styles.knownName}>{[known.name, known.phone].filter(Boolean).join(' · ') || 'Returning customer'}</Text>
                      {known.credit > 0 ? <Text style={styles.knownSub}>Credit on account: {fmtKES(known.credit)}</Text> : null}
                      {known.rewards > 0 ? <Text style={styles.knownSub}>{known.rewards} loyalty reward{known.rewards > 1 ? 's' : ''} available</Text> : null}
                    </View>
                    <Text style={styles.knownTag}>Known</Text>
                  </View>
                ) : null}

                <View style={{ gap: 6 }}>
                  <FieldLabel label="Vehicle type" hint="Needed for tiered prices" />
                  <PickerButton
                    icon="car-outline"
                    text={vehicleType || 'Choose vehicle type'}
                    filled={!!vehicleType}
                    open={showVehiclePicker}
                    onPress={() => setShowVehiclePicker(v => !v)}
                  />
                  {showVehiclePicker ? (
                    <View style={styles.panel}>
                      {VEHICLE_TYPES.map(vt => {
                        const sel = vehicleType === vt.label;
                        return (
                          <PickRow key={vt.label} selected={sel} onPress={() => { setVehicleType(sel ? '' : vt.label); setShowVehiclePicker(false); }}>
                            <Ionicons name={vt.icon as any} size={15} color={sel ? theme.color.primary : theme.color.textMuted} />
                            <Text style={[styles.pickTxt, sel && styles.pickTxtOn]}>{vt.label}</Text>
                          </PickRow>
                        );
                      })}
                    </View>
                  ) : null}
                </View>
              </View>
            </Section>

            {/* ── Customer ── */}
            <Section title="Customer">
              <View style={styles.body}>
                <FieldRow>
                  <TextField
                    label="Name"
                    placeholder="Optional"
                    value={customerName}
                    onChangeText={t => { nameTouched.current = true; setCustomerName(t); }}
                  />
                  <TextField
                    label="Phone"
                    placeholder="07XX XXX XXX"
                    value={customerPhone}
                    onChangeText={t => { phoneTouched.current = true; setCustomerPhone(t); }}
                    keyboardType="phone-pad"
                  />
                </FieldRow>
              </View>
            </Section>

            {/* ── Services ── */}
            <Section title="Services">
              <View style={styles.body}>
                {services.length === 0 ? (
                  <Text style={styles.hint}>No active services are set up yet. Add them in Car Wash → Services on the web.</Text>
                ) : (
                  <>
                    <PickerButton
                      icon="list-outline"
                      text={chosen.length > 0 ? `${chosen.length} selected · add or remove` : 'Choose services'}
                      filled={chosen.length > 0}
                      open={showServicePicker}
                      onPress={() => setShowServicePicker(v => !v)}
                    />

                    {showServicePicker ? (
                      <View style={styles.panel}>
                        <View style={styles.panelSearch}>
                          <Ionicons name="search" size={15} color={theme.color.textFaint} />
                          <TextInput
                            style={styles.panelSearchInput}
                            placeholder="Search services"
                            placeholderTextColor={theme.color.placeholder}
                            value={svcSearch}
                            onChangeText={setSvcSearch}
                            autoCorrect={false}
                            autoFocus
                          />
                        </View>
                        <ScrollView style={styles.panelList} keyboardShouldPersistTaps="handled" nestedScrollEnabled>
                          {shownServices.length === 0 ? (
                            <Text style={[styles.hint, { padding: space.md }]}>No service matches “{svcSearch}”.</Text>
                          ) : shownServices.map(svc => {
                            const sel = selectedSvcIds.has(svc._id);
                            const tiered = hasTiers(svc);
                            const tierHit = !!vehicleType && !!svc.pricingTiers?.some(t => t.vehicleType === vehicleType);
                            return (
                              <PickRow key={svc._id} selected={sel} onPress={() => toggleService(svc._id)}>
                                <View style={{ flex: 1, minWidth: 0 }}>
                                  <Text style={[styles.pickTxt, sel && styles.pickTxtOn]} numberOfLines={1}>{svc.name}</Text>
                                  {tierHit ? <Text style={styles.pickSub}>{vehicleType} price</Text> : null}
                                </View>
                                <Text style={styles.pickPrice}>
                                  {tiered && !vehicleType ? 'By vehicle' : fmtKES(servicePrice(svc, vehicleType))}
                                </Text>
                              </PickRow>
                            );
                          })}
                        </ScrollView>
                      </View>
                    ) : null}

                    {chosen.length > 0 ? (
                      <View style={styles.chosen}>
                        {chosen.map((svc, i) => {
                          const tiered = hasTiers(svc);
                          return (
                            <View key={svc._id} style={[styles.chosenRow, i > 0 && styles.chosenDivider]}>
                              <Text style={styles.chosenName} numberOfLines={1}>{svc.name}</Text>
                              <Text style={styles.chosenPrice}>
                                {tiered && !vehicleType ? 'Priced by vehicle' : fmtKES(servicePrice(svc, vehicleType))}
                              </Text>
                              <Pressable onPress={() => toggleService(svc._id)} hitSlop={10} accessibilityLabel={`Remove ${svc.name}`}>
                                <Ionicons name="close" size={17} color={theme.color.textFaint} />
                              </Pressable>
                            </View>
                          );
                        })}
                      </View>
                    ) : (
                      <Text style={styles.hint}>No services selected yet.</Text>
                    )}
                  </>
                )}
              </View>
            </Section>

            {/* ── Staff ── */}
            {staffList.length > 0 ? (
              <Section title="Staff">
                <View style={styles.body}>
                  <PickerButton
                    icon="people-outline"
                    text={selectedStaff.length > 0
                      ? staffList.filter(s => selectedStaff.includes(s._id)).map(s => s.name).join(', ')
                      : 'Assign staff (optional)'}
                    filled={selectedStaff.length > 0}
                    open={showStaffPicker}
                    onPress={() => setShowStaffPicker(v => !v)}
                  />
                  {showStaffPicker ? (
                    <View style={styles.panel}>
                      {staffList.map(s => {
                        const sel = selectedStaff.includes(s._id);
                        return (
                          <PickRow key={s._id} selected={sel} onPress={() => toggleStaff(s._id)}>
                            <View style={[styles.avatar, sel && styles.avatarOn]}>
                              <Text style={[styles.avatarTxt, sel && styles.avatarTxtOn]}>{s.name?.[0]?.toUpperCase() ?? '?'}</Text>
                            </View>
                            <Text style={[styles.pickTxt, sel && styles.pickTxtOn]}>{s.name}</Text>
                          </PickRow>
                        );
                      })}
                    </View>
                  ) : null}
                  <Text style={styles.hint}>Assigned staff share the commission. Up to {MAX_STAFF}.</Text>
                </View>
              </Section>
            ) : null}

            {/* ── Discount ── */}
            {gross > 0 ? (
              <Section
                title="Discount"
                right={
                  <Switch
                    value={discountOn && discountEligible}
                    disabled={!discountEligible}
                    onValueChange={on => {
                      setDiscountOn(on);
                      if (on && discountCfg.maxPct > 0 && !discount) setDiscount(String(discountMax));
                    }}
                    trackColor={{ true: theme.color.primary }}
                    accessibilityLabel="Apply a discount"
                  />
                }
              >
                {!discountEligible ? (
                  <Text style={[styles.hint, styles.bodyPad]}>Discounts are only allowed on jobs above {fmtKES(discountCfg.minPrice)}.</Text>
                ) : discountOn ? (
                  <View style={styles.body}>
                    <TextField
                      label="Discount amount"
                      prefix="KES"
                      placeholder="0.00"
                      value={discount}
                      onChangeText={t => setDiscount(cleanDecimal(t))}
                      keyboardType="decimal-pad"
                      hint={discountCfg.maxPct > 0 ? `At most ${discountCfg.maxPct}% of the price (${fmtKES(discountMax)}).` : undefined}
                    />
                  </View>
                ) : (
                  <Text style={[styles.hint, styles.bodyPad]}>Switch on to take an amount off this job.</Text>
                )}
              </Section>
            ) : null}

            {/* ── Notes ── */}
            <Section title="Notes">
              <View style={styles.body}>
                <TextField placeholder="Special instructions (optional)" value={notes} onChangeText={setNotes} multiline />
              </View>
            </Section>
          </ScrollView>

          {chosen.length > 0 ? (
            <View style={styles.totals}>
              <View style={{ flex: 1 }}>
                <Text style={styles.totalsLabel} numberOfLines={1}>
                  {chosen.length} service{chosen.length > 1 ? 's' : ''}{discountNum > 0 ? ` · discount ${fmtKES(discountNum)}` : ''}
                </Text>
                {vat > 0 && !needsVehicleType.length ? <Text style={styles.totalsVat}>Includes VAT of {fmtKES(vat)}</Text> : null}
              </View>
              <Text style={styles.totalsAmt}>{needsVehicleType.length ? 'Pick vehicle type' : fmtKES(net)}</Text>
            </View>
          ) : null}
          <FormFooter>
            <Button title="Cancel" variant="outline" flex disabled={submitting} onPress={() => router.back()} />
            <Button title="Create job" icon="car-outline" flex loading={submitting} onPress={handleSubmit} />
          </FormFooter>
        </KeyboardAvoidingView>
      </Screen>
    </>
  );
}

const { color, space, radius } = theme;
const styles = StyleSheet.create({
  scroll:  { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  body:    { paddingVertical: space.md, gap: space.md },
  bodyPad: { paddingVertical: space.md },
  hint:    { fontSize: 12, color: color.textMuted, lineHeight: 17 },
  pressed: { backgroundColor: color.pressed },

  plateInput: { fontSize: 19, fontWeight: '800', letterSpacing: 1, color: color.text },

  known:     { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: radius.sm, borderWidth: StyleSheet.hairlineWidth, borderColor: tones.success.border, backgroundColor: tones.success.bg },
  knownName: { fontSize: 13.5, fontWeight: '700', color: tones.success.fg },
  knownSub:  { fontSize: 12, color: tones.success.fg },
  knownTag:  { fontSize: 10.5, fontWeight: '800', color: tones.success.fg, letterSpacing: 0.4 },

  picker:          { flexDirection: 'row', alignItems: 'center', gap: space.sm, height: theme.control.height, paddingHorizontal: space.md, borderWidth: 1, borderColor: color.border, borderRadius: radius.sm, backgroundColor: color.surface },
  pickerOpen:      { borderColor: color.primary },
  pickerTxt:       { flex: 1, fontSize: 14.5, color: color.placeholder },
  pickerTxtFilled: { color: color.text, fontWeight: '500' },

  panel:            { borderWidth: StyleSheet.hairlineWidth, borderColor: color.border, borderRadius: radius.sm, overflow: 'hidden', backgroundColor: color.surface },
  panelSearch:      { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, height: 42, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border, backgroundColor: color.surfaceAlt },
  panelSearchInput: { flex: 1, fontSize: 14, color: color.text, paddingVertical: 0 },
  panelList:        { maxHeight: 280 },
  pickRow:          { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, minHeight: 44, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.divider },
  pickRowOn:        { backgroundColor: color.primaryTint },
  pickTxt:          { fontSize: 14, color: color.text },
  pickTxtOn:        { color: color.primary, fontWeight: '700' },
  pickSub:          { fontSize: 11, color: color.primary, fontWeight: '600', marginTop: 1 },
  pickPrice:        { fontSize: 12.5, fontWeight: '700', color: color.textSecondary, fontVariant: ['tabular-nums'] },

  chosen:        { borderWidth: StyleSheet.hairlineWidth, borderColor: color.border, borderRadius: radius.sm },
  chosenRow:     { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, paddingVertical: 10 },
  chosenDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.divider },
  chosenName:    { flex: 1, fontSize: 13.5, fontWeight: '600', color: color.text },
  chosenPrice:   { fontSize: 13.5, fontWeight: '800', color: color.text, fontVariant: ['tabular-nums'] },

  avatar:      { width: 28, height: 28, borderRadius: radius.sm, backgroundColor: color.surfaceAlt, borderWidth: StyleSheet.hairlineWidth, borderColor: color.border, alignItems: 'center', justifyContent: 'center' },
  avatarOn:    { backgroundColor: color.primary, borderColor: color.primary },
  avatarTxt:   { fontSize: 12, fontWeight: '800', color: color.textSecondary },
  avatarTxtOn: { color: color.textInverse },

  totals:      { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingTop: space.md, backgroundColor: color.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.border },
  totalsLabel: { fontSize: 12.5, fontWeight: '600', color: color.textMuted },
  totalsVat:   { fontSize: 11, color: color.textFaint, marginTop: 1 },
  totalsAmt:   { fontSize: 17, fontWeight: '800', color: color.text, fontVariant: ['tabular-nums'] },
});
