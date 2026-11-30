import { useRef, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TextInput, TouchableOpacity,
  ActivityIndicator, Alert, Switch, KeyboardAvoidingView, Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import api from '../../../../services/api';
import { cleanDecimal } from '../../../../utils/pmsFormat';
import { useSaleSettings } from '../../../../hooks/useSaleSettings';
import { SBG, SC, saleError } from '../../../../utils/sales';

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
    if (!name) { Alert.alert('Title needed', `Enter a title for this ${T.saleListing.toLowerCase()}.`); return; }
    const price = askingPrice ? parseFloat(askingPrice) : 0;
    if (!price || price <= 0) { Alert.alert('Asking price needed', 'Enter an asking price greater than zero.'); return; }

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
      Alert.alert('Not saved', saleError(err, `Failed to create the ${T.saleListing.toLowerCase()}.`));
    } finally { savingRef.current = false; setSaving(false); }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>

          <View style={styles.section}>
            <Text style={styles.sectionLabel}>DETAILS</Text>
            <View style={{ gap: 6 }}>
              <Text style={styles.label}>Title <Text style={styles.req}>*</Text></Text>
              <TextInput style={styles.input} value={title} onChangeText={setTitle}
                placeholder="e.g. 3-bed apartment, Kilimani" placeholderTextColor="#94A3B8" />
            </View>
            <View style={styles.row2}>
              <View style={{ flex: 1, gap: 6 }}>
                <Text style={styles.label}>Property Type</Text>
                <TextInput style={styles.input} value={propertyType} onChangeText={setPropertyType}
                  placeholder="plot" placeholderTextColor="#94A3B8" autoCapitalize="none" />
              </View>
              <View style={{ flex: 1, gap: 6 }}>
                <Text style={styles.label}>Asking Price (KES) <Text style={styles.req}>*</Text></Text>
                <TextInput style={styles.input} value={askingPrice} onChangeText={t => setAskingPrice(cleanDecimal(t))}
                  placeholder="0" placeholderTextColor="#94A3B8" keyboardType="decimal-pad" />
              </View>
            </View>
            <View style={styles.labelRow}>
              <Text style={styles.label}>Negotiable</Text>
              <Switch value={negotiable} onValueChange={setNegotiable}
                trackColor={{ false: '#E2E8F0', true: SC }} thumbColor="#fff" />
            </View>
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionLabel}>STATUS</Text>
            <View style={styles.chipRow}>
              {STATUS_OPTIONS.map(o => (
                <TouchableOpacity key={o.value} style={[styles.chip, status === o.value && styles.chipActive]} onPress={() => setStatus(o.value)}>
                  <Text style={[styles.chipTxt, status === o.value && styles.chipTxtActive]}>{o.label}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionLabel}>LOCATION</Text>
            <View style={{ gap: 6 }}>
              <Text style={styles.label}>Location</Text>
              <TextInput style={styles.input} value={location} onChangeText={setLocation}
                placeholder="e.g. Kilimani" placeholderTextColor="#94A3B8" />
            </View>
            <View style={styles.row2}>
              <View style={{ flex: 1, gap: 6 }}>
                <Text style={styles.label}>Town</Text>
                <TextInput style={styles.input} value={town} onChangeText={setTown} placeholderTextColor="#94A3B8" />
              </View>
              <View style={{ flex: 1, gap: 6 }}>
                <Text style={styles.label}>County</Text>
                <TextInput style={styles.input} value={county} onChangeText={setCounty} placeholderTextColor="#94A3B8" />
              </View>
            </View>
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionLabel}>SIZE</Text>
            <View style={styles.row2}>
              <View style={{ flex: 1, gap: 6 }}>
                <Text style={styles.label}>Size</Text>
                <TextInput style={styles.input} value={size} onChangeText={t => setSize(cleanDecimal(t))}
                  placeholder="Optional" placeholderTextColor="#94A3B8" keyboardType="decimal-pad" />
              </View>
              <View style={{ flex: 1.4, gap: 6 }}>
                <Text style={styles.label}>Unit</Text>
                <View style={styles.chipRow}>
                  {SIZE_UNITS.map(u => (
                    <TouchableOpacity key={u.value} style={[styles.chipSm, sizeUnit === u.value && styles.chipActive]} onPress={() => setSizeUnit(u.value)}>
                      <Text style={[styles.chipTxt, sizeUnit === u.value && styles.chipTxtActive]}>{u.label}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
            </View>
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionLabel}>TITLE DEED</Text>
            <View style={styles.labelRow}>
              <Text style={styles.label}>Title deed available</Text>
              <Switch value={titleDeedAvailable} onValueChange={setTitleDeedAvailable}
                trackColor={{ false: '#E2E8F0', true: SC }} thumbColor="#fff" />
            </View>
            {titleDeedAvailable ? (
              <View style={{ gap: 6 }}>
                <Text style={styles.label}>Title Deed Number</Text>
                <TextInput style={styles.input} value={titleDeedNumber} onChangeText={setTitleDeedNumber}
                  placeholder="Optional" placeholderTextColor="#94A3B8" />
              </View>
            ) : null}
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionLabel}>OTHER</Text>
            <View style={{ gap: 6 }}>
              <Text style={styles.label}>Monthly Service Charge (KES)</Text>
              <TextInput style={styles.input} value={monthlyServiceCharge} onChangeText={t => setMonthlyServiceCharge(cleanDecimal(t))}
                placeholder="Optional" placeholderTextColor="#94A3B8" keyboardType="decimal-pad" />
            </View>
            <View style={{ gap: 6 }}>
              <Text style={styles.label}>Description</Text>
              <TextInput
                style={[styles.input, styles.textarea]}
                value={description} onChangeText={setDescription}
                placeholder={`Any additional information about this ${T.saleListing.toLowerCase()}...`}
                placeholderTextColor="#94A3B8"
                multiline numberOfLines={3} textAlignVertical="top"
              />
            </View>
          </View>
        </ScrollView>

        <View style={styles.footer}>
          <TouchableOpacity style={[styles.submitBtn, saving && { opacity: 0.6 }]} onPress={handleSubmit} disabled={saving} activeOpacity={0.85}>
            {saving ? <ActivityIndicator color="#fff" size="small" /> : (
              <>
                <Ionicons name="home-outline" size={18} color="#fff" />
                <Text style={styles.submitTxt}>Create {T.saleListing}</Text>
              </>
            )}
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe:   { flex: 1, backgroundColor: SBG },
  scroll: { padding: 16, gap: 20, paddingBottom: 16 },

  section:      { gap: 10 },
  sectionLabel: { fontSize: 10, fontWeight: '800', letterSpacing: 1.2, color: '#94A3B8' },
  label:        { fontSize: 12, fontWeight: '700', color: '#475569' },
  req:          { color: '#DC2626' },
  row2:         { flexDirection: 'row', gap: 10 },
  labelRow:     { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },

  input: {
    backgroundColor: '#fff', borderRadius: 10, borderWidth: 1.5, borderColor: '#E2E8F0',
    paddingHorizontal: 12, paddingVertical: 11, fontSize: 14, color: '#0F172A',
  },
  textarea: { minHeight: 80, paddingTop: 11 },

  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    paddingHorizontal: 12, paddingVertical: 8, borderRadius: 20,
    backgroundColor: '#fff', borderWidth: 1.5, borderColor: '#E2E8F0',
  },
  chipSm: {
    paddingHorizontal: 10, paddingVertical: 7, borderRadius: 16,
    backgroundColor: '#fff', borderWidth: 1.5, borderColor: '#E2E8F0',
  },
  chipActive:   { backgroundColor: SC + '15', borderColor: SC },
  chipTxt:      { fontSize: 12, fontWeight: '600', color: '#475569' },
  chipTxtActive:{ color: SC, fontWeight: '700' },

  footer: { borderTopWidth: 1, borderTopColor: '#E2E8F0', backgroundColor: '#fff', padding: 16 },
  submitBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    backgroundColor: SC, borderRadius: 14, paddingVertical: 15,
  },
  submitTxt: { fontSize: 16, fontWeight: '800', color: '#fff' },
});
