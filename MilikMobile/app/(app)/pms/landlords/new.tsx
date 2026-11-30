import { useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TextInput, TouchableOpacity,
  ActivityIndicator, Alert, Switch, KeyboardAvoidingView, Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter, Stack } from 'expo-router';
import { Colors } from '../../../../constants/colors';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { Dropdown } from '../../../../components/ui/Dropdown';
import { apiError } from '../../../../utils/pmsFormat';

const LANDLORD_TYPES = [
  { _id: 'Individual',  label: 'Individual'  },
  { _id: 'Company',     label: 'Company'     },
  { _id: 'Partnership', label: 'Partnership' },
  { _id: 'Trust',       label: 'Trust'       },
];

const STATUS_OPTIONS = [
  { _id: 'Active',   label: 'Active'   },
  { _id: 'Archived', label: 'Archived' },
];

export default function LandlordFormScreen() {
  const router = useRouter();
  const { editId } = useLocalSearchParams<{ editId?: string }>();
  const isEdit = !!editId;

  const [loadingExisting, setLoadingExisting] = useState(isEdit);
  const [submitting,      setSubmitting]      = useState(false);

  const [landlordName,  setLandlordName]  = useState('');
  const [landlordType,  setLandlordType]  = useState('Individual');
  const [landlordTypeLbl, setLandlordTypeLbl] = useState('Individual');
  const [status,        setStatus]        = useState('Active');
  const [statusLbl,      setStatusLbl]     = useState('Active');
  const [typeOpen,       setTypeOpen]      = useState(false);
  const [statusOpen,     setStatusOpen]    = useState(false);

  const [noEmail,  setNoEmail]  = useState(false);
  const [email,    setEmail]    = useState('');
  const [phoneNumber,  setPhoneNumber]  = useState('');
  const [mobileNumber, setMobileNumber] = useState('');
  const [postalAddress, setPostalAddress] = useState('');
  const [location,      setLocation]      = useState('');
  const [bankName,      setBankName]      = useState('');
  const [branchName,    setBranchName]    = useState('');
  const [accountName,   setAccountName]   = useState('');
  const [accountNumber, setAccountNumber] = useState('');

  useEffect(() => {
    if (!isEdit) return;
    api.get(`/landlords/${editId}`)
      .then(({ data }) => {
        const l = data?.data;
        if (!l) return;
        setLandlordName(l.landlordName || '');
        setLandlordType(l.landlordType || 'Individual');
        setLandlordTypeLbl(l.landlordType || 'Individual');
        setStatus(l.status || 'Active');
        setStatusLbl(l.status || 'Active');
        if (l.email === '-' || !l.email) { setNoEmail(!!l.email); setEmail(''); }
        else { setEmail(l.email); }
        setPhoneNumber(l.phoneNumber || '');
        setMobileNumber(l.mobileNumber || '');
        setPostalAddress(l.postalAddress || '');
        setLocation(l.location || '');
        setBankName(l.bankName || '');
        setBranchName(l.branchName || '');
        setAccountName(l.accountName || '');
        setAccountNumber(l.accountNumber || '');
      })
      .catch((err) => Alert.alert('Could not load landlord', apiError(err, 'Failed to load landlord.')))
      .finally(() => setLoadingExisting(false));
  }, [isEdit, editId]);

  const handleSubmit = async () => {
    if (!landlordName.trim()) {
      Alert.alert('Required', 'Enter the landlord’s name.');
      return;
    }
    // The backend requires email unless the landlord genuinely has none, in which case it
    // expects the literal placeholder "-" (never an empty string) — matches its own convention.
    if (!noEmail && !email.trim()) {
      Alert.alert('Required', 'Enter an email address, or toggle "No email".');
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        landlordName:  landlordName.trim(),
        landlordType,
        status,
        email:         noEmail ? '-' : email.trim(),
        phoneNumber:   phoneNumber.trim() || undefined,
        mobileNumber:  mobileNumber.trim() || undefined,
        postalAddress: postalAddress.trim() || undefined,
        location:      location.trim() || undefined,
        bankName:      bankName.trim() || undefined,
        branchName:    branchName.trim() || undefined,
        accountName:   accountName.trim() || undefined,
        accountNumber: accountNumber.trim() || undefined,
      };
      if (isEdit) await api.put(`/landlords/${editId}`, payload);
      else await api.post('/landlords', payload);
      router.back();
    } catch (err) {
      Alert.alert('Error', apiError(err, `Failed to ${isEdit ? 'update' : 'create'} landlord.`));
    } finally { setSubmitting(false); }
  };

  if (loadingExisting) {
    return (
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <Stack.Screen options={{ title: 'Edit Landlord' }} />
        <MilikLoader fullscreen />
      </SafeAreaView>
    );
  }

  return (
    <>
      <Stack.Screen options={{ title: isEdit ? 'Edit Landlord' : 'New Landlord' }} />
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>

            <View style={styles.fieldWrap}>
              <Text style={styles.label}>Landlord Name <Text style={styles.required}>*</Text></Text>
              <TextInput
                style={styles.input}
                placeholder="e.g. John Mwangi"
                placeholderTextColor={Colors.textMuted}
                value={landlordName}
                onChangeText={setLandlordName}
                maxLength={120}
              />
            </View>

            <Dropdown
              label="LANDLORD TYPE"
              selectedId={landlordType}
              selectedLabel={landlordTypeLbl}
              items={LANDLORD_TYPES}
              open={typeOpen}
              required
              onToggle={() => { setTypeOpen(v => !v); setStatusOpen(false); }}
              onSelect={(item) => { setLandlordType(item._id); setLandlordTypeLbl(item.label); setTypeOpen(false); }}
            />

            {isEdit ? (
              <Dropdown
                label="STATUS"
                selectedId={status}
                selectedLabel={statusLbl}
                items={STATUS_OPTIONS}
                open={statusOpen}
                required
                onToggle={() => { setStatusOpen(v => !v); setTypeOpen(false); }}
                onSelect={(item) => { setStatus(item._id); setStatusLbl(item.label); setStatusOpen(false); }}
              />
            ) : null}

            <View style={styles.fieldWrap}>
              <View style={styles.labelRow}>
                <Text style={styles.label}>Email {!noEmail ? <Text style={styles.required}>*</Text> : null}</Text>
                <View style={styles.toggleRow}>
                  <Text style={styles.toggleLabel}>No email</Text>
                  <Switch
                    value={noEmail}
                    onValueChange={setNoEmail}
                    trackColor={{ false: Colors.border, true: Colors.primary }}
                    thumbColor={Colors.white}
                  />
                </View>
              </View>
              {!noEmail ? (
                <TextInput
                  style={styles.input}
                  placeholder="landlord@example.com"
                  placeholderTextColor={Colors.textMuted}
                  value={email}
                  onChangeText={setEmail}
                  keyboardType="email-address"
                  autoCapitalize="none"
                />
              ) : null}
            </View>

            <View style={styles.row2}>
              <View style={{ flex: 1, gap: 6 }}>
                <Text style={styles.label}>Phone</Text>
                <TextInput
                  style={styles.input}
                  placeholder="0712 345 678"
                  placeholderTextColor={Colors.textMuted}
                  value={phoneNumber}
                  onChangeText={setPhoneNumber}
                  keyboardType="phone-pad"
                />
              </View>
              <View style={{ flex: 1, gap: 6 }}>
                <Text style={styles.label}>M-Pesa Number</Text>
                <TextInput
                  style={styles.input}
                  placeholder="0712 345 678"
                  placeholderTextColor={Colors.textMuted}
                  value={mobileNumber}
                  onChangeText={setMobileNumber}
                  keyboardType="phone-pad"
                />
              </View>
            </View>

            <View style={styles.fieldWrap}>
              <Text style={styles.label}>Location</Text>
              <TextInput
                style={styles.input}
                placeholder="e.g. Westlands, Nairobi"
                placeholderTextColor={Colors.textMuted}
                value={location}
                onChangeText={setLocation}
              />
            </View>

            <View style={styles.fieldWrap}>
              <Text style={styles.label}>Postal Address</Text>
              <TextInput
                style={styles.input}
                placeholder="Optional"
                placeholderTextColor={Colors.textMuted}
                value={postalAddress}
                onChangeText={setPostalAddress}
              />
            </View>

            <Text style={styles.sectionLabel}>BANK DETAILS (OPTIONAL)</Text>

            <View style={styles.row2}>
              <View style={{ flex: 1, gap: 6 }}>
                <Text style={styles.label}>Bank</Text>
                <TextInput style={styles.input} value={bankName} onChangeText={setBankName} placeholderTextColor={Colors.textMuted} />
              </View>
              <View style={{ flex: 1, gap: 6 }}>
                <Text style={styles.label}>Branch</Text>
                <TextInput style={styles.input} value={branchName} onChangeText={setBranchName} placeholderTextColor={Colors.textMuted} />
              </View>
            </View>

            <View style={styles.fieldWrap}>
              <Text style={styles.label}>Account Name</Text>
              <TextInput style={styles.input} value={accountName} onChangeText={setAccountName} placeholderTextColor={Colors.textMuted} />
            </View>

            <View style={styles.fieldWrap}>
              <Text style={styles.label}>Account Number</Text>
              <TextInput style={styles.input} value={accountNumber} onChangeText={setAccountNumber} placeholderTextColor={Colors.textMuted} />
            </View>

            <TouchableOpacity
              style={[styles.submitBtn, submitting && styles.submitBtnDisabled]}
              onPress={handleSubmit}
              disabled={submitting}
            >
              {submitting ? (
                <ActivityIndicator color={Colors.white} size="small" />
              ) : (
                <>
                  <Ionicons name="home-outline" size={18} color={Colors.white} />
                  <Text style={styles.submitText}>{isEdit ? 'Save Changes' : 'Create Landlord'}</Text>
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
  row2:      { flexDirection: 'row', gap: 12 },

  labelRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  toggleLabel: { fontSize: 12, fontWeight: '600', color: Colors.textMuted },

  input: {
    backgroundColor: Colors.white,
    borderRadius: 12, borderWidth: 1.5, borderColor: Colors.border,
    paddingHorizontal: 14, paddingVertical: 13,
    fontSize: 15, color: Colors.text,
  },

  sectionLabel: { fontSize: 10, fontWeight: '700', letterSpacing: 1, color: Colors.textMuted, marginTop: -4 },

  submitBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10,
    backgroundColor: Colors.primary,
    borderRadius: 14, paddingVertical: 16,
    marginTop: 8,
  },
  submitBtnDisabled: { opacity: 0.6 },
  submitText:        { fontSize: 16, fontWeight: '800', color: Colors.white },
});
