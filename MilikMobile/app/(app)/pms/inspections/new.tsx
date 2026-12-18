import { useState, useEffect, useRef } from 'react';
import { View, Text, StyleSheet, ScrollView, Switch, KeyboardAvoidingView, Platform } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import api from '../../../../services/api';
import { getPropertyChoices } from '../../../../services/lookups';
import { Screen, Section, TextField, FormFooter, Button, theme } from '../../../../components/milik';
import { Dropdown } from '../../../../components/ui/Dropdown';
import { DateField } from '../../../../components/ui/DateField';
import PhotoPicker from '../../../../components/ui/PhotoPicker';
import { apiError } from '../../../../utils/pmsFormat';
import { uploadImages } from '../../../../utils/uploadImages';
import { milikAlert } from '../../../../components/milik/dialog';
import { useTerms, currentTerms } from '../../../../utils/terms';

type DropItem = { _id: string; label: string; sublabel?: string };
type UnitOption = DropItem & { tenantId?: string; tenantName?: string };

const TYPES = [
  { _id: 'routine',   label: 'Routine',   sublabel: 'Regular scheduled check' },
  { _id: 'move_in',   label: 'Move in',   sublabel: 'New tenant taking occupancy' },
  { _id: 'move_out',  label: 'Move out',  sublabel: 'Tenant vacating the unit' },
  { _id: 'safety',    label: 'Safety',    sublabel: 'Safety / compliance check' },
  { _id: 'emergency', label: 'Emergency', sublabel: 'Urgent, unscheduled visit' },
  { _id: 'custom',    label: 'Custom',    sublabel: 'Other' },
];

export default function NewInspectionScreen() {
  const T = useTerms();
  const router = useRouter();

  // Property dropdown
  const [properties,        setProperties]        = useState<DropItem[]>([]);
  const [selectedPropId,    setSelectedPropId]    = useState('');
  const [selectedPropLabel, setSelectedPropLabel] = useState('');
  const [propsLoading,      setPropsLoading]      = useState(false);
  const [propOpen,          setPropOpen]          = useState(false);

  // Unit dropdown (optional — a whole-property inspection can skip it)
  const [units,             setUnits]             = useState<UnitOption[]>([]);
  const [selectedUnitId,    setSelectedUnitId]    = useState('');
  const [selectedUnitLabel, setSelectedUnitLabel] = useState('');
  const [selectedUnit,      setSelectedUnit]      = useState<UnitOption | null>(null);
  const [unitsLoading,      setUnitsLoading]      = useState(false);
  const [unitOpen,          setUnitOpen]          = useState(false);
  const [linkTenant,        setLinkTenant]        = useState(true);

  // Type dropdown
  const [typeOpen,          setTypeOpen]          = useState(false);
  const [selectedType,      setSelectedType]      = useState('routine');
  const [selectedTypeLabel, setSelectedTypeLabel] = useState('Routine');

  // Form fields
  const [inspectorName,  setInspectorName]  = useState('');
  const [scheduledDate,  setScheduledDate]  = useState('');
  const [tenantPresent,  setTenantPresent]  = useState(false);
  const [notes,          setNotes]          = useState('');
  const [photos,         setPhotos]         = useState<string[]>([]);
  const [submitting,     setSubmitting]     = useState(false);
  const submittingRef = useRef(false);

  useEffect(() => {
    setPropsLoading(true);
    getPropertyChoices()
      .then((rows) =>
        setProperties(rows.map((p: any) => ({ _id: p._id, label: p.propertyName, sublabel: p.propertyCode })))
      )
      .catch((err) => milikAlert('Could not load properties', apiError(err, 'Failed to load properties.')))
      .finally(() => setPropsLoading(false));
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
      .catch((err) => { if (!cancelled) milikAlert('Could not load units', apiError(err, 'Failed to load units.')); })
      .finally(() => { if (!cancelled) setUnitsLoading(false); });
    return () => { cancelled = true; };
  }, [selectedPropId]);

  const handleSubmit = async () => {
    if (submittingRef.current) return;
    if (!selectedPropId) {
      milikAlert('Required', 'Please select the property being inspected.');
      return;
    }
    if (!inspectorName.trim()) {
      milikAlert('Required', 'Please enter the inspector’s name.');
      return;
    }
    if (!scheduledDate) {
      milikAlert('Required', 'Please select a scheduled date.');
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const { data: created } = await api.post('/inspections', {
        property:      selectedPropId,
        unit:          selectedUnitId || undefined,
        tenant:        linkTenant && selectedUnit?.tenantId ? selectedUnit.tenantId : undefined,
        type:          selectedType,
        inspectorName: inspectorName.trim(),
        scheduledDate,
        tenantPresent,
        notes:         notes.trim() || undefined,
      });
      // The inspection is already saved at this point — a photo upload failure shouldn't block the submit.
      if (photos.length && created?._id) {
        try {
          await uploadImages(`/inspections/${created._id}/images`, photos);
        } catch (uploadErr) {
          milikAlert('Inspection saved', apiError(uploadErr, 'Inspection was saved, but photos could not be uploaded.'));
        }
      }
      router.back();
    } catch (err) {
      milikAlert('Not saved', apiError(err, 'Failed to schedule inspection.'));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const switchTrack = { false: theme.color.border, true: theme.color.primary };

  return (
    <>
      <Stack.Screen options={{ title: 'New Inspection' }} />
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
                    setTypeOpen(false);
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

                {/* Unit (optional — a whole-property inspection can skip it) */}
                <Dropdown
                  label={`${T.unit} (optional)`}
                  placeholder={selectedPropId ? 'Select unit, or leave blank for whole property' : 'Select a property first'}
                  selectedId={selectedUnitId}
                  selectedLabel={selectedUnitLabel}
                  items={units}
                  loading={unitsLoading}
                  open={unitOpen}
                  onToggle={() => {
                    if (!selectedPropId) return;
                    setUnitOpen(v => !v);
                    setPropOpen(false);
                    setTypeOpen(false);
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

                {/* Tenant — the unit's current occupant (optional link) */}
                {selectedUnit?.tenantId ? (
                  <View style={styles.switchRow}>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={styles.switchLabel}>Link tenant</Text>
                      <Text style={styles.switchSub} numberOfLines={1}>{selectedUnit.tenantName}</Text>
                    </View>
                    <Switch value={linkTenant} onValueChange={setLinkTenant} trackColor={switchTrack} thumbColor="#fff" accessibilityLabel="Link tenant" />
                  </View>
                ) : null}
              </View>
            </Section>

            <Section title="Inspection">
              <View style={styles.body}>
                <Dropdown
                  label="Inspection type"
                  placeholder="Select type"
                  selectedId={selectedType}
                  selectedLabel={selectedTypeLabel}
                  items={TYPES}
                  open={typeOpen}
                  onToggle={() => {
                    setTypeOpen(v => !v);
                    setPropOpen(false);
                    setUnitOpen(false);
                  }}
                  onSelect={(item) => {
                    setSelectedType(item._id);
                    setSelectedTypeLabel(item.label);
                    setTypeOpen(false);
                  }}
                  onClear={() => {
                    setSelectedType('routine');
                    setSelectedTypeLabel('Routine');
                  }}
                  required
                />
                <TextField
                  label="Inspector name"
                  required
                  placeholder="e.g. John Mwangi"
                  value={inspectorName}
                  onChangeText={setInspectorName}
                  maxLength={80}
                />
                <DateField label="Scheduled date" value={scheduledDate} onChange={setScheduledDate} required />
                <View style={styles.switchRow}>
                  <Text style={[styles.switchLabel, { flex: 1 }]}>{T.tenant} present</Text>
                  <Switch value={tenantPresent} onValueChange={setTenantPresent} trackColor={switchTrack} thumbColor="#fff" accessibilityLabel={`${T.tenant} present`} />
                </View>
                <TextField
                  label="Notes"
                  hint="Optional"
                  placeholder="Anything to flag before the visit"
                  value={notes}
                  onChangeText={setNotes}
                  maxLength={2000}
                  multiline
                  numberOfLines={4}
                  textAlignVertical="top"
                />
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
            <Button title="Schedule inspection" icon="checkmark" flex loading={submitting} onPress={handleSubmit} />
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
  switchRow:   { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 44 },
  switchLabel: { fontSize: 13, fontWeight: '700', color: color.text },
  switchSub:   { fontSize: 12, color: color.textMuted },
});
