import { useState, useEffect, useRef } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TextInput, Switch,
  TouchableOpacity, ActivityIndicator, Alert, KeyboardAvoidingView, Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Stack, useRouter } from 'expo-router';
import { Colors } from '../../../../constants/colors';
import api from '../../../../services/api';
import { Dropdown } from '../../../../components/ui/Dropdown';
import { DateField } from '../../../../components/ui/DateField';
import PhotoPicker from '../../../../components/ui/PhotoPicker';
import { apiError } from '../../../../utils/pmsFormat';
import { uploadImages } from '../../../../utils/uploadImages';

type DropItem = { _id: string; label: string; sublabel?: string };
type UnitOption = DropItem & { tenantId?: string; tenantName?: string };

const TYPES = [
  { _id: 'routine',   label: 'Routine',   sublabel: 'Regular scheduled check' },
  { _id: 'move_in',   label: 'Move In',   sublabel: 'New tenant taking occupancy' },
  { _id: 'move_out',  label: 'Move Out',  sublabel: 'Tenant vacating the unit' },
  { _id: 'safety',    label: 'Safety',    sublabel: 'Safety / compliance check' },
  { _id: 'emergency', label: 'Emergency', sublabel: 'Urgent, unscheduled visit' },
  { _id: 'custom',    label: 'Custom',    sublabel: 'Other' },
];

export default function NewInspectionScreen() {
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
    api.get('/properties', { params: { limit: 500 } })
      .then(({ data }) =>
        setProperties((data.data ?? []).map((p: any) => ({ _id: p._id, label: p.propertyName, sublabel: p.propertyCode })))
      )
      .catch((err) => Alert.alert('Could not load properties', apiError(err, 'Failed to load properties.')))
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
          label:      `Unit ${u.unitNumber}`,
          sublabel:   u.currentTenant?.name ?? 'Vacant',
          tenantId:   u.currentTenant?._id,
          tenantName: u.currentTenant?.name,
        })));
      })
      .catch((err) => { if (!cancelled) Alert.alert('Could not load units', apiError(err, 'Failed to load units.')); })
      .finally(() => { if (!cancelled) setUnitsLoading(false); });
    return () => { cancelled = true; };
  }, [selectedPropId]);

  const handleSubmit = async () => {
    if (submittingRef.current) return;
    if (!selectedPropId) {
      Alert.alert('Required', 'Please select the property being inspected.');
      return;
    }
    if (!inspectorName.trim()) {
      Alert.alert('Required', 'Please enter the inspector’s name.');
      return;
    }
    if (!scheduledDate) {
      Alert.alert('Required', 'Please select a scheduled date.');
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
          Alert.alert('Inspection saved', apiError(uploadErr, 'Inspection was saved, but photos could not be uploaded.'));
        }
      }
      router.back();
    } catch (err) {
      Alert.alert('Error', apiError(err, 'Failed to schedule inspection.'));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <>
      <Stack.Screen options={{ title: 'New Inspection' }} />
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <ScrollView
            contentContainerStyle={styles.scroll}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {/* Property */}
            <Dropdown
              label="Property"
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
              label="Unit (optional)"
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
              <View style={styles.tenantRow}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.tenantLabel}>Link tenant</Text>
                  <Text style={styles.tenantSub} numberOfLines={1}>{selectedUnit.tenantName}</Text>
                </View>
                <Switch
                  value={linkTenant}
                  onValueChange={setLinkTenant}
                  trackColor={{ false: Colors.border, true: Colors.primary }}
                  thumbColor={Colors.white}
                />
              </View>
            ) : null}

            {/* Type */}
            <Dropdown
              label="Inspection Type"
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

            {/* Inspector name */}
            <View style={styles.fieldWrap}>
              <Text style={styles.label}>Inspector Name <Text style={styles.required}>*</Text></Text>
              <TextInput
                style={styles.input}
                placeholder="e.g. John Mwangi"
                placeholderTextColor={Colors.textMuted}
                value={inspectorName}
                onChangeText={setInspectorName}
                maxLength={80}
              />
            </View>

            {/* Scheduled date */}
            <DateField label="SCHEDULED DATE" value={scheduledDate} onChange={setScheduledDate} required />

            {/* Tenant present */}
            <View style={styles.tenantRow}>
              <Text style={styles.tenantLabel}>Tenant present</Text>
              <Switch
                value={tenantPresent}
                onValueChange={setTenantPresent}
                trackColor={{ false: Colors.border, true: Colors.primary }}
                thumbColor={Colors.white}
              />
            </View>

            {/* Notes */}
            <View style={styles.fieldWrap}>
              <Text style={styles.label}>Notes <Text style={styles.optional}>(optional)</Text></Text>
              <TextInput
                style={[styles.input, styles.textArea]}
                placeholder="Anything to flag before the visit..."
                placeholderTextColor={Colors.textMuted}
                value={notes}
                onChangeText={setNotes}
                maxLength={2000}
                multiline
                numberOfLines={4}
                textAlignVertical="top"
              />
            </View>

            {/* Photos */}
            <PhotoPicker images={photos} onAdd={(uris) => setPhotos(p => [...p, ...uris])} onRemove={(i) => setPhotos(p => p.filter((_, idx) => idx !== i))} busy={submitting} />

            {/* Submit */}
            <TouchableOpacity
              style={[styles.submitBtn, submitting && styles.submitBtnDisabled]}
              onPress={handleSubmit}
              disabled={submitting}
            >
              {submitting ? (
                <ActivityIndicator color={Colors.white} size="small" />
              ) : (
                <>
                  <Ionicons name="clipboard-outline" size={18} color={Colors.white} />
                  <Text style={styles.submitText}>Schedule Inspection</Text>
                </>
              )}
            </TouchableOpacity>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </>
  );
}

const styles = StyleSheet.create({
  safe:   { flex: 1, backgroundColor: Colors.background },
  scroll: { padding: 16, gap: 16, paddingBottom: 48 },

  fieldWrap: { gap: 6 },
  label:     { fontSize: 13, fontWeight: '700', color: Colors.textSecondary },
  required:  { color: Colors.danger },
  optional:  { fontSize: 12, fontWeight: '400', color: Colors.textMuted },

  input: {
    backgroundColor: Colors.white,
    borderRadius: 12, borderWidth: 1.5, borderColor: Colors.border,
    paddingHorizontal: 14, paddingVertical: 13,
    fontSize: 15, color: Colors.text,
  },
  textArea: { minHeight: 100, paddingTop: 13 },

  tenantRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: Colors.white, borderRadius: 12,
    borderWidth: 1, borderColor: Colors.border,
    paddingHorizontal: 14, paddingVertical: 12,
  },
  tenantLabel: { fontSize: 13, fontWeight: '700', color: Colors.textSecondary },
  tenantSub:   { fontSize: 12, color: Colors.textMuted },

  submitBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10,
    backgroundColor: Colors.primary,
    borderRadius: 14, paddingVertical: 16,
    marginTop: 8,
  },
  submitBtnDisabled: { opacity: 0.6 },
  submitText:        { fontSize: 16, fontWeight: '800', color: Colors.white },
});
