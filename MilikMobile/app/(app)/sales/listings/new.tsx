import { useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, Switch, KeyboardAvoidingView, Platform } from 'react-native';
import { useRouter } from 'expo-router';
import api from '../../../../services/api';
import { Screen, Section, TextField, FieldRow, FormFooter, Button, formStyles, theme } from '../../../../components/milik';
import { cleanDecimal } from '../../../../utils/pmsFormat';
import { useSaleSettings } from '../../../../hooks/useSaleSettings';
import { saleError } from '../../../../utils/sales';
import { milikAlert } from '../../../../components/milik/dialog';

// A new listing may only start as available/withdrawn — reserved/under_contract/sold are
// driven server-side by the offers + deals workflow (listingsController.js's CREATE_STATUSES).
const STATUS_OPTIONS = [
  { value: 'available', label: 'Available' },
  { value: 'withdrawn',  label: 'Withdrawn' },
] as const;

const SIZE_UNITS = [
  { value: 'sqm',      label: 'sqm'      },
  { value: 'sqft',     label: 'sqft'     },
  { value: 'acres',    label: 'Acres'    },
  { value: 'hectares', label: 'Hectares' },
] as const;

export default function NewListingScreen() {
  const router = useRouter();
  const { terms: T } = useSaleSettings();

  const [title,        setTitle]        = useState('');
  const [propertyType, setPropertyType] = useState('');
  const [askingPrice,  setAskingPrice]  = useState('');
  const [negotiable,   setNegotiable]   = useState(true);
  const [status,       setStatus]       = useState<'available' | 'withdrawn'>('available');

  const [location, setLocation] = useState('');
  const [town,     setTown]     = useState('');
  const [county,   setCounty]   = useState('');

  const [size,     setSize]     = useState('');
  const [sizeUnit, setSizeUnit] = useState<'sqm' | 'sqft' | 'acres' | 'hectares'>('sqm');

  const [titleDeedAvailable, setTitleDeedAvailable] = useState(false);
  const [titleDeedNumber,    setTitleDeedNumber]    = useState('');

  const [monthlyServiceCharge, setMonthlyServiceCharge] = useState('');
  const [description, setDescription] = useState('');

  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  const handleSubmit = async () => {
    if (savingRef.current) return;
    const name = title.trim();
    if (!name) { milikAlert('Title needed', `Enter a title for this ${T.saleListing.toLowerCase()}.`); return; }
    const price = askingPrice ? parseFloat(askingPrice) : 0;
    if (!price || price <= 0) { milikAlert('Asking price needed', 'Enter an asking price greater than zero.'); return; }

    savingRef.current = true; setSaving(true);
    try {
      const { data: created } = await api.post('/sale/listings', {
        title: name,
        propertyType: propertyType.trim() || undefined,
        askingPrice: price,
        negotiable,
        status,
        location: location.trim() || undefined,
        town: town.trim() || undefined,
        county: county.trim() || undefined,
        size: size ? parseFloat(size) : undefined,
        sizeUnit,
        titleDeedAvailable,
        titleDeedNumber: titleDeedAvailable ? (titleDeedNumber.trim() || undefined) : undefined,
        monthlyServiceCharge: monthlyServiceCharge ? parseFloat(monthlyServiceCharge) : undefined,
        description: description.trim() || undefined,
      });
      router.replace(`/sales/listings/${created._id}` as any);
    } catch (err) {
      milikAlert('Not saved', saleError(err, `Failed to create the ${T.saleListing.toLowerCase()}.`));
    } finally { savingRef.current = false; setSaving(false); }
  };

  return (
    <Screen>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={formStyles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <Section title="Details">
            <View style={styles.body}>
              <TextField label="Title" required value={title} onChangeText={setTitle} placeholder="e.g. 3-bed apartment, Kilimani" />
              <FieldRow>
                <TextField label="Property type" value={propertyType} onChangeText={setPropertyType} placeholder="plot" autoCapitalize="none" />
                <TextField label="Asking price" required prefix="KES" value={askingPrice} onChangeText={t => setAskingPrice(cleanDecimal(t))} placeholder="0" keyboardType="decimal-pad" />
              </FieldRow>
              <SwitchRow label="Price is negotiable" value={negotiable} onChange={setNegotiable} />
            </View>
          </Section>

          <Section title="Status">
            <View style={[styles.body, styles.chipWrap]}>
              {STATUS_OPTIONS.map(o => <Chip key={o.value} label={o.label} active={status === o.value} onPress={() => setStatus(o.value)} />)}
            </View>
          </Section>

          <Section title="Location">
            <View style={styles.body}>
              <TextField label="Location" value={location} onChangeText={setLocation} placeholder="e.g. Kilimani" />
              <FieldRow>
                <TextField label="Town" value={town} onChangeText={setTown} />
                <TextField label="County" value={county} onChangeText={setCounty} />
              </FieldRow>
            </View>
          </Section>

          <Section title="Size">
            <View style={styles.body}>
              <TextField label="Size" value={size} onChangeText={t => setSize(cleanDecimal(t))} placeholder="Optional" keyboardType="decimal-pad" />
              <View style={styles.chipWrap}>
                {SIZE_UNITS.map(u => <Chip key={u.value} label={u.label} active={sizeUnit === u.value} onPress={() => setSizeUnit(u.value)} />)}
              </View>
            </View>
          </Section>

          <Section title="Title deed">
            <View style={styles.body}>
              <SwitchRow label="Title deed available" value={titleDeedAvailable} onChange={setTitleDeedAvailable} />
              {titleDeedAvailable ? (
                <TextField label="Title deed number" value={titleDeedNumber} onChangeText={setTitleDeedNumber} placeholder="Optional" />
              ) : null}
            </View>
          </Section>

          <Section title="Other">
            <View style={styles.body}>
              <TextField label="Monthly service charge" prefix="KES" value={monthlyServiceCharge} onChangeText={t => setMonthlyServiceCharge(cleanDecimal(t))} placeholder="Optional" keyboardType="decimal-pad" />
              <TextField label="Description" value={description} onChangeText={setDescription} placeholder={`Anything else about this ${T.saleListing.toLowerCase()}`} multiline />
            </View>
          </Section>
        </ScrollView>

        <FormFooter>
          <Button title="Cancel" variant="outline" flex disabled={saving} onPress={() => router.back()} />
          <Button title={`Create ${T.saleListing.toLowerCase()}`} icon="home-outline" flex loading={saving} onPress={handleSubmit} />
        </FormFooter>
      </KeyboardAvoidingView>
    </Screen>
  );
}

/** Label + switch on one 44pt row. */
function SwitchRow({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={styles.switchRow}>
      <Text style={styles.switchTxt}>{label}</Text>
      <Switch value={value} onValueChange={onChange} accessibilityLabel={label}
        trackColor={{ false: theme.color.border, true: theme.color.primary }} thumbColor={theme.color.surface} />
    </View>
  );
}

/** Square selectable chip. */
function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      style={({ pressed }) => [styles.chip, active && styles.chipActive, pressed && !active && { backgroundColor: theme.color.pressed }]}
    >
      <Text style={[styles.chipTxt, active && styles.chipTxtActive]} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

const { color, space, radius } = theme;
const styles = StyleSheet.create({
  body:          { paddingVertical: space.md, gap: space.md },
  switchRow:     { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44 },
  switchTxt:     { flex: 1, fontSize: 13.5, color: color.text },
  chipWrap:      { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  chip:          { height: 34, justifyContent: 'center', paddingHorizontal: space.md, borderRadius: radius.sm, borderWidth: 1, borderColor: color.border, backgroundColor: color.surface },
  chipActive:    { backgroundColor: color.primary, borderColor: color.primary },
  chipTxt:       { fontSize: 12.5, fontWeight: '600', color: color.textSecondary },
  chipTxtActive: { color: color.textInverse, fontWeight: '700' },
});
