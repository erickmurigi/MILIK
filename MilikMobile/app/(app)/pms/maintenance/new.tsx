import { useState, useEffect, useRef } from 'react';
import { View, Text, StyleSheet, ScrollView, Switch, Pressable, KeyboardAvoidingView, Platform } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import api from '../../../../services/api';
import { getPropertyChoices, getServiceProviderChoices } from '../../../../services/lookups';
import {
  Screen, Section, TextField, FieldRow, FormFooter, Button, Notice, theme,
} from '../../../../components/milik';
import type { Tone } from '../../../../components/milik';
import { Dropdown, DropdownItem } from '../../../../components/ui/Dropdown';
import { DateField } from '../../../../components/ui/DateField';
import PhotoPicker from '../../../../components/ui/PhotoPicker';
import { apiError, cleanDecimal } from '../../../../utils/pmsFormat';
import { uploadImages } from '../../../../utils/uploadImages';
import { milikAlert } from '../../../../components/milik/dialog';
import { useTerms, currentTerms } from '../../../../utils/terms';

type DropItem = { _id: string; label: string; sublabel?: string };
type UnitOption = DropItem & { tenantId?: string; tenantName?: string };

// Priorities the server accepts: low | medium | high | emergency (Maintenance model enum).
const PRIORITY_TONE: Record<string, Tone> = {
  low:       'neutral',
  medium:    'warning',
  high:      'danger',
  emergency: 'danger',
};

const PRIORITIES = [
  { _id: 'low',       label: 'Low',       sublabel: 'No rush' },
  { _id: 'medium',    label: 'Medium',    sublabel: 'Within a week' },
  { _id: 'high',      label: 'High',      sublabel: 'Within 48 hours' },
  { _id: 'emergency', label: 'Emergency', sublabel: 'Immediate attention' },
];

export default function NewMaintenanceScreen() {
  const T = useTerms();
  const router = useRouter();

  // Property dropdown
  const [properties,        setProperties]        = useState<DropItem[]>([]);
  const [selectedPropId,    setSelectedPropId]    = useState('');
  const [selectedPropLabel, setSelectedPropLabel] = useState('');
  const [propsLoading,      setPropsLoading]      = useState(false);
  const [propOpen,          setPropOpen]          = useState(false);

  // Unit dropdown (the server requires a unit)
  const [units,             setUnits]             = useState<UnitOption[]>([]);
  const [selectedUnitId,    setSelectedUnitId]    = useState('');
  const [selectedUnitLabel, setSelectedUnitLabel] = useState('');
  const [selectedUnit,      setSelectedUnit]      = useState<UnitOption | null>(null);
  const [unitsLoading,      setUnitsLoading]      = useState(false);
  const [unitOpen,          setUnitOpen]          = useState(false);
  const [linkTenant,        setLinkTenant]        = useState(true);

  // Priority dropdown
  const [priorityOpen,          setPriorityOpen]          = useState(false);
  const [selectedPriority,      setSelectedPriority]      = useState('medium');
  const [selectedPriorityLabel, setSelectedPriorityLabel] = useState('Medium');

  // Form fields
  const [title,         setTitle]         = useState('');
  const [description,   setDescription]  = useState('');
  const [assignedTo,    setAssignedTo]   = useState('');
  const [estimatedCost, setEstimatedCost] = useState('');

  // Vendor (Service Provider link) — falls back to the plain assignedTo text input
  // when /service-providers isn't reachable (Accounts module not enabled here).
  const [providers,           setProviders]           = useState<DropdownItem[]>([]);
  const [providersAvailable,  setProvidersAvailable]  = useState(true);
  const [providersLoading,    setProvidersLoading]    = useState(true);
  const [vendorProviderId,    setVendorProviderId]    = useState('');
  const [vendorProviderLabel, setVendorProviderLabel] = useState('');
  const [vendorOpen,          setVendorOpen]          = useState(false);
  const [vendorFreeText,      setVendorFreeText]      = useState(false);
  const [scheduledDate, setScheduledDate] = useState('');
  const [photos,        setPhotos]        = useState<string[]>([]);
  const [submitting,  setSubmitting]  = useState(false);
  const submittingRef = useRef(false);

  // Load properties on mount (the server's default page size is 10, so ask for more)
  useEffect(() => {
    setPropsLoading(true);
    getPropertyChoices()
      .then((rows) =>
        setProperties(rows.map((p: any) => ({ _id: p._id, label: p.propertyName, sublabel: p.propertyCode })))
      )
      .catch((err) => milikAlert('Not loaded', apiError(err, 'Failed to load properties.')))
      .finally(() => setPropsLoading(false));

    getServiceProviderChoices()
      .then((rows) =>
        setProviders(rows.map((p: any) => ({ _id: p._id, label: p.name, sublabel: p.category })))
      )
      .catch(() => { setProvidersAvailable(false); setVendorFreeText(true); })
      .finally(() => setProvidersLoading(false));
  }, []);

  // Load units whenever the property changes
  useEffect(() => {
    setUnits([]); setSelectedUnitId(''); setSelectedUnitLabel(''); setSelectedUnit(null);
    if (!selectedPropId) return;
    let cancelled = false;
    setUnitsLoading(true);
    api.get('/units', { params: { property: selectedPropId, limit: 1000 } })
      .then(({ data }) => {
        if (cancelled) return;
        setUnits((data.data ?? []).map((u: any) => ({
          _id:        u._id,
          label:      `${currentTerms().unit} ${u.unitNumber}`,
          sublabel:   u.currentTenant?.name ?? 'Vacant',
          tenantId:   u.currentTenant?._id,
          tenantName: u.currentTenant?.name,
        })));
      })
      .catch((err) => { if (!cancelled) milikAlert('Not loaded', apiError(err, 'Failed to load units.')); })
      .finally(() => { if (!cancelled) setUnitsLoading(false); });
    return () => { cancelled = true; };
  }, [selectedPropId]);

  const handleSubmit = async () => {
    if (submittingRef.current) return;
    if (!selectedUnitId) {
      milikAlert('Required', 'Please select the property and unit the request is for.');
      return;
    }
    if (!title.trim()) {
      milikAlert('Required', 'Please enter a title for the maintenance request.');
      return;
    }
    if (!description.trim()) {
      milikAlert('Required', 'Please describe the issue.');
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const { data: created } = await api.post('/maintenances', {
        unit:          selectedUnitId,
        tenant:        linkTenant && selectedUnit?.tenantId ? selectedUnit.tenantId : undefined,
        title:         title.trim(),
        description:   description.trim(),
        priority:      selectedPriority,
        serviceProvider: vendorFreeText ? undefined : (vendorProviderId || undefined),
        assignedTo:      vendorFreeText ? (assignedTo.trim() || undefined) : undefined,
        estimatedCost: estimatedCost ? Number(estimatedCost) : undefined,
        scheduledDate: scheduledDate || undefined,
      });
      // The request is already saved at this point — a photo upload failure shouldn't block the submit.
      if (photos.length && created?._id) {
        try {
          await uploadImages(`/maintenances/${created._id}/images`, photos);
        } catch (uploadErr) {
          milikAlert('Request saved', apiError(uploadErr, 'Request was saved, but photos could not be uploaded.'));
        }
      }
      router.back();
    } catch (err) {
      milikAlert('Not saved', apiError(err, 'Failed to submit request.'));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <>
      <Stack.Screen options={{ title: 'New Maintenance Request' }} />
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
                  selectedId={selectedPropId}
                  selectedLabel={selectedPropLabel}
                  items={properties}
                  loading={propsLoading}
                  open={propOpen}
                  required
                  onToggle={() => {
                    setPropOpen(v => !v);
                    setUnitOpen(false);
                    setPriorityOpen(false);
                  }}
                  onSelect={(item) => {
                    setSelectedPropId(item._id);
                    setSelectedPropLabel(item.label);
                    setPropOpen(false);
                  }}
                  onClear={() => {
                    setSelectedPropId('');
                    setSelectedPropLabel('');
                  }}
                />

                <Dropdown
                  label={T.unit}
                  placeholder={selectedPropId ? 'Select unit' : 'Select a property first'}
                  selectedId={selectedUnitId}
                  selectedLabel={selectedUnitLabel}
                  items={units}
                  loading={unitsLoading}
                  open={unitOpen}
                  required
                  onToggle={() => {
                    if (!selectedPropId) return;
                    setUnitOpen(v => !v);
                    setPropOpen(false);
                    setPriorityOpen(false);
                  }}
                  onSelect={(item) => {
                    setSelectedUnitId(item._id);
                    setSelectedUnitLabel(item.label);
                    setSelectedUnit(item as UnitOption);
                    setLinkTenant(true);
                    setUnitOpen(false);
                  }}
                  onClear={() => {
                    setSelectedUnitId('');
                    setSelectedUnitLabel('');
                    setSelectedUnit(null);
                  }}
                  emptyText="No units in this property"
                />

                {/* Tenant — the unit's current occupant (optional link, as on the web form) */}
                {selectedUnit?.tenantId ? (
                  <View style={styles.switchRow}>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={styles.switchLabel}>Link tenant</Text>
                      <Text style={styles.switchSub} numberOfLines={1}>{selectedUnit.tenantName}</Text>
                    </View>
                    <Switch
                      value={linkTenant}
                      onValueChange={setLinkTenant}
                      trackColor={{ false: theme.color.border, true: theme.color.primary }}
                      thumbColor="#fff"
                      accessibilityLabel="Link the unit's tenant"
                    />
                  </View>
                ) : null}
              </View>
            </Section>

            <Section title="Request">
              <View style={styles.body}>
                <Dropdown
                  label="Priority"
                  placeholder="Select priority"
                  selectedId={selectedPriority}
                  selectedLabel={selectedPriorityLabel}
                  items={PRIORITIES}
                  open={priorityOpen}
                  onToggle={() => {
                    setPriorityOpen(v => !v);
                    setPropOpen(false);
                    setUnitOpen(false);
                  }}
                  onSelect={(item) => {
                    setSelectedPriority(item._id);
                    setSelectedPriorityLabel(item.label);
                    setPriorityOpen(false);
                  }}
                  onClear={() => {
                    setSelectedPriority('medium');
                    setSelectedPriorityLabel('Medium');
                  }}
                  required
                />
                {selectedPriority ? (
                  <Notice tone={PRIORITY_TONE[selectedPriority] ?? 'neutral'} icon="alert-circle-outline" text={`${selectedPriorityLabel} priority request`} />
                ) : null}

                <TextField
                  label="Title"
                  required
                  placeholder="e.g. Leaking tap in bathroom"
                  value={title}
                  onChangeText={setTitle}
                  maxLength={120}
                />
                <TextField
                  label="Description"
                  required
                  placeholder="Describe the issue"
                  value={description}
                  onChangeText={setDescription}
                  maxLength={2000}
                  multiline
                />
              </View>
            </Section>

            <Section title="Work">
              <View style={styles.body}>
                {providersAvailable && !vendorFreeText ? (
                  <View style={{ gap: 6 }}>
                    <Dropdown
                      label="Vendor (optional)"
                      placeholder="Select a service provider"
                      selectedId={vendorProviderId}
                      selectedLabel={vendorProviderLabel}
                      items={providers}
                      loading={providersLoading}
                      open={vendorOpen}
                      onToggle={() => {
                        setVendorOpen(v => !v);
                        setPropOpen(false);
                        setUnitOpen(false);
                        setPriorityOpen(false);
                      }}
                      onSelect={(it) => { setVendorProviderId(it._id); setVendorProviderLabel(it.label); setVendorOpen(false); }}
                      onClear={() => { setVendorProviderId(''); setVendorProviderLabel(''); }}
                      emptyText="No service providers yet"
                    />
                    <Pressable onPress={() => { setVendorFreeText(true); setVendorOpen(false); }} hitSlop={8}>
                      <Text style={styles.link}>Not listed? Enter a name instead</Text>
                    </Pressable>
                  </View>
                ) : (
                  <View style={{ gap: 6 }}>
                    <TextField
                      label="Assigned to (optional)"
                      placeholder="Technician or contractor name"
                      value={assignedTo}
                      onChangeText={setAssignedTo}
                      maxLength={80}
                    />
                    {providersAvailable ? (
                      <Pressable onPress={() => setVendorFreeText(false)} hitSlop={8}>
                        <Text style={styles.link}>Choose from vendor list instead</Text>
                      </Pressable>
                    ) : null}
                  </View>
                )}

                <FieldRow>
                  <TextField
                    label="Estimated cost"
                    prefix="KES"
                    placeholder="0.00"
                    value={estimatedCost}
                    onChangeText={(t) => setEstimatedCost(cleanDecimal(t))}
                    keyboardType="decimal-pad"
                  />
                  <View style={{ flex: 1 }}>
                    <DateField label="Scheduled date" value={scheduledDate} onChange={setScheduledDate} optional />
                  </View>
                </FieldRow>
              </View>
            </Section>

            <Section title="Photos">
              <View style={styles.body}>
                <PhotoPicker images={photos} onAdd={(uris) => setPhotos(p => [...p, ...uris])} onRemove={(i) => setPhotos(p => p.filter((_, idx) => idx !== i))} busy={submitting} />
              </View>
            </Section>
          </ScrollView>

          <FormFooter>
            <Button title="Cancel" variant="outline" flex disabled={submitting} onPress={() => router.back()} />
            <Button title="Submit request" icon="checkmark" flex loading={submitting} onPress={handleSubmit} />
          </FormFooter>
        </KeyboardAvoidingView>
      </Screen>
    </>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  scroll:      { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  body:        { paddingVertical: space.md, gap: space.md },
  link:        { fontSize: 12, fontWeight: '700', color: color.primary },
  switchRow:   { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 44 },
  switchLabel: { fontSize: 13, fontWeight: '700', color: color.text },
  switchSub:   { fontSize: 12, color: color.textMuted },
});
