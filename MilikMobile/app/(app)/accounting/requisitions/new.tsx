import { useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TextInput, TouchableOpacity,
  ActivityIndicator, Alert, KeyboardAvoidingView, Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import api from '../../../../services/api';
import { Dropdown, DropdownItem } from '../../../../components/ui/Dropdown';
import { apiError, cleanDecimal, fmtKES } from '../../../../utils/pmsFormat';
import { REQUISITION_CATEGORY_OPTIONS, REQUISITION_PRIORITY_OPTIONS } from '../../../../constants/accounting';

const AC = '#064E3B';

export default function NewRequisitionScreen() {
  const router = useRouter();

  const [title,       setTitle]       = useState('');
  const [amount,      setAmount]      = useState('');
  const [description, setDescription] = useState('');

  const [category,      setCategory]      = useState('other');
  const [categoryLabel, setCategoryLabel] = useState('Other');
  const [categoryOpen,  setCategoryOpen]  = useState(false);

  const [priority, setPriority] = useState('normal');

  const [properties,      setProperties]      = useState<DropdownItem[]>([]);
  const [propertiesLoading,setPropertiesLoading] = useState(false);
  const [propertyId,      setPropertyId]      = useState('');
  const [propertyLabel,   setPropertyLabel]   = useState('');
  const [propertyOpen,    setPropertyOpen]    = useState(false);

  const [providers,          setProviders]          = useState<DropdownItem[]>([]);
  const [providersAvailable, setProvidersAvailable] = useState(true);
  const [providersLoading,   setProvidersLoading]   = useState(true);
  const [serviceProviderId,  setServiceProviderId]  = useState('');
  const [serviceProviderLbl, setServiceProviderLbl] = useState('');
  const [providerOpen,       setProviderOpen]       = useState(false);

  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setPropertiesLoading(true);
    api.get('/properties', { params: { limit: 500 } })
      .then(({ data }) => setProperties((data.data ?? []).map((p: any) => ({ _id: p._id, label: p.propertyName, sublabel: p.propertyCode }))))
      .catch((err) => Alert.alert('Could not load properties', apiError(err, 'Failed to load properties.')))
      .finally(() => setPropertiesLoading(false));

    api.get('/service-providers', { params: { active: 'true', limit: 200 } })
      .then(({ data }) => setProviders((data.data ?? []).map((p: any) => ({ _id: p._id, label: p.name, sublabel: p.category }))))
      .catch(() => setProvidersAvailable(false))
      .finally(() => setProvidersLoading(false));
  }, []);

  const handleSubmit = async () => {
    if (!title.trim())            { Alert.alert('Required', 'Enter a title.');       return; }
    if (!propertyId)               { Alert.alert('Required', 'Select the property.'); return; }
    const amt = parseFloat(amount);
    if (!Number.isFinite(amt) || amt <= 0) { Alert.alert('Required', 'Enter a valid amount.'); return; }

    setSubmitting(true);
    try {
      await api.post('/expense-requisitions', {
        title: title.trim(),
        amount: amt,
        category,
        priority,
        property: propertyId,
        serviceProvider: serviceProviderId || undefined,
        description: description.trim() || undefined,
      });
      router.back();
    } catch (err: unknown) {
      Alert.alert('Error', apiError(err, 'Failed to submit requisition.'));
    } finally { setSubmitting(false); }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>

          <View style={styles.section}>
            <Text style={styles.sectionLabel}>REQUISITION DETAILS</Text>
            <View style={{ gap: 6 }}>
              <Text style={styles.label}>Title <Text style={{ color: '#DC2626' }}>*</Text></Text>
              <TextInput style={styles.input} value={title} onChangeText={setTitle} placeholder="e.g. Plumbing repair at Unit 4B" placeholderTextColor="#94A3B8" />
            </View>
            <View style={{ gap: 6 }}>
              <Text style={styles.label}>Amount (KES) <Text style={{ color: '#DC2626' }}>*</Text></Text>
              <TextInput style={[styles.input, styles.amountInput]} value={amount} onChangeText={v => setAmount(cleanDecimal(v))} keyboardType="decimal-pad" placeholder="0.00" placeholderTextColor="#94A3B8" />
            </View>

            <Dropdown
              label="PROPERTY"
              placeholder="Select property"
              selectedId={propertyId}
              selectedLabel={propertyLabel}
              items={properties}
              loading={propertiesLoading}
              open={propertyOpen}
              required
              onToggle={() => { setPropertyOpen(v => !v); setCategoryOpen(false); setProviderOpen(false); }}
              onSelect={(item) => { setPropertyId(item._id); setPropertyLabel(item.label); setPropertyOpen(false); }}
              onClear={() => { setPropertyId(''); setPropertyLabel(''); }}
            />

            {providersAvailable ? (
              <Dropdown
                label="SERVICE PROVIDER (OPTIONAL)"
                placeholder="Select a vendor"
                selectedId={serviceProviderId}
                selectedLabel={serviceProviderLbl}
                items={providers}
                loading={providersLoading}
                open={providerOpen}
                onToggle={() => { setProviderOpen(v => !v); setCategoryOpen(false); setPropertyOpen(false); }}
                onSelect={(item) => { setServiceProviderId(item._id); setServiceProviderLbl(item.label); setProviderOpen(false); }}
                onClear={() => { setServiceProviderId(''); setServiceProviderLbl(''); }}
                emptyText="No service providers found"
              />
            ) : null}
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionLabel}>CLASSIFICATION</Text>
            <Dropdown
              label="CATEGORY"
              placeholder="Select category"
              selectedId={category}
              selectedLabel={categoryLabel}
              items={REQUISITION_CATEGORY_OPTIONS.map(c => ({ _id: c.key, label: c.label }))}
              open={categoryOpen}
              onToggle={() => { setCategoryOpen(v => !v); setPropertyOpen(false); setProviderOpen(false); }}
              onSelect={(item) => { setCategory(item._id); setCategoryLabel(item.label); setCategoryOpen(false); }}
            />

            <Text style={styles.label}>Priority</Text>
            <View style={styles.priorityRow}>
              {REQUISITION_PRIORITY_OPTIONS.map(p => (
                <TouchableOpacity
                  key={p.key}
                  style={[styles.priorityChip, priority === p.key && { backgroundColor: p.color + '15', borderColor: p.color }]}
                  onPress={() => setPriority(p.key)}
                >
                  <View style={[styles.priorityDot, { backgroundColor: p.color }]} />
                  <Text style={[styles.priorityTxt, priority === p.key && { color: p.color, fontWeight: '700' }]}>{p.label}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionLabel}>DESCRIPTION</Text>
            <TextInput style={[styles.input, styles.textarea]} value={description} onChangeText={setDescription} placeholder="Any additional information..." placeholderTextColor="#94A3B8" multiline numberOfLines={3} textAlignVertical="top" />
          </View>
        </ScrollView>

        <View style={styles.footer}>
          <TouchableOpacity style={[styles.submitBtn, submitting && { opacity: 0.6 }]} onPress={handleSubmit} disabled={submitting}>
            {submitting ? <ActivityIndicator color="#fff" size="small" /> : (
              <>
                <Ionicons name="send-outline" size={18} color="#fff" />
                <Text style={styles.submitTxt}>Save Requisition</Text>
                {parseFloat(amount) > 0 && <Text style={styles.submitAmt}>· {fmtKES(parseFloat(amount))}</Text>}
              </>
            )}
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe:   { flex: 1, backgroundColor: '#F0FDF4' },
  scroll: { padding: 16, gap: 20, paddingBottom: 16 },
  section:      { gap: 10 },
  sectionLabel: { fontSize: 10, fontWeight: '800', letterSpacing: 1.2, color: '#94A3B8' },
  label:        { fontSize: 12, fontWeight: '700', color: '#475569' },
  input: { backgroundColor: '#fff', borderRadius: 10, borderWidth: 1.5, borderColor: '#E2E8F0', paddingHorizontal: 12, paddingVertical: 11, fontSize: 14, color: '#0F172A' },
  amountInput: { fontSize: 20, fontWeight: '800', color: AC },
  textarea: { minHeight: 72, paddingTop: 11 },
  priorityRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  priorityChip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 20, backgroundColor: '#fff', borderWidth: 1.5, borderColor: '#E2E8F0' },
  priorityDot:  { width: 8, height: 8, borderRadius: 4 },
  priorityTxt:  { fontSize: 13, fontWeight: '600', color: '#475569' },
  footer:     { borderTopWidth: 1, borderTopColor: '#E2E8F0', backgroundColor: '#fff', padding: 16 },
  submitBtn:  { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: AC, borderRadius: 14, paddingVertical: 15 },
  submitTxt:  { fontSize: 16, fontWeight: '800', color: '#fff' },
  submitAmt:  { fontSize: 12, fontWeight: '600', color: 'rgba(255,255,255,0.7)' },
});
