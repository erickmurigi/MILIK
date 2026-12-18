import { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Switch, KeyboardAvoidingView, Platform } from 'react-native';
import { useLocalSearchParams, useRouter, Stack } from 'expo-router';
import api from '../../../../services/api';
import {
  Screen, Section, TextField, FieldRow, FieldLabel, FormFooter, Button, theme,
} from '../../../../components/milik';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { Dropdown } from '../../../../components/ui/Dropdown';
import { apiError } from '../../../../utils/pmsFormat';
import { milikAlert } from '../../../../components/milik/dialog';
import { useTerms } from '../../../../utils/terms';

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
  const T = useTerms();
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
      .catch((err) => milikAlert('Not loaded', apiError(err, 'Failed to load landlord.')))
      .finally(() => setLoadingExisting(false));
  }, [isEdit, editId]);

  const handleSubmit = async () => {
    if (!landlordName.trim()) {
      milikAlert('Required', 'Enter the landlord’s name.');
      return;
    }
    // The backend requires email unless the landlord genuinely has none, in which case it
    // expects the literal placeholder "-" (never an empty string) — matches its own convention.
    if (!noEmail && !email.trim()) {
      milikAlert('Required', 'Enter an email address, or toggle "No email".');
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
      milikAlert('Not saved', apiError(err, `Failed to ${isEdit ? 'update' : 'create'} landlord.`));
    } finally { setSubmitting(false); }
  };

  if (loadingExisting) {
    return (
      <Screen>
        <Stack.Screen options={{ title: `Edit ${T.landlord}` }} />
        <MilikLoader fullscreen />
      </Screen>
    );
  }

  return (
    <>
      <Stack.Screen options={{ title: isEdit ? `Edit ${T.landlord}` : `New ${T.landlord}` }} />
      <Screen>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <Section title={T.landlord}>
              <View style={styles.body}>
                <TextField
                  label={`${T.landlord} name`}
                  required
                  placeholder="e.g. John Mwangi"
                  value={landlordName}
                  onChangeText={setLandlordName}
                  maxLength={120}
                />

                <Dropdown
                  label={`${T.landlord} type`}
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
                    label="Status"
                    selectedId={status}
                    selectedLabel={statusLbl}
                    items={STATUS_OPTIONS}
                    open={statusOpen}
                    required
                    onToggle={() => { setStatusOpen(v => !v); setTypeOpen(false); }}
                    onSelect={(item) => { setStatus(item._id); setStatusLbl(item.label); setStatusOpen(false); }}
                  />
                ) : null}
              </View>
            </Section>

            <Section title="Contact">
              <View style={styles.body}>
                <View style={styles.fieldWrap}>
                  <View style={styles.labelRow}>
                    <FieldLabel label="Email" required={!noEmail} />
                    <View style={styles.toggleRow}>
                      <Text style={styles.toggleLabel}>No email</Text>
                      <Switch
                        value={noEmail}
                        onValueChange={setNoEmail}
                        trackColor={{ false: theme.color.border, true: theme.color.primary }}
                        thumbColor="#fff"
                        accessibilityLabel={`${T.landlord} has no email`}
                      />
                    </View>
                  </View>
                  {!noEmail ? (
                    <TextField
                      placeholder="landlord@example.com"
                      value={email}
                      onChangeText={setEmail}
                      keyboardType="email-address"
                      autoCapitalize="none"
                    />
                  ) : null}
                </View>

                <FieldRow>
                  <TextField label="Phone" placeholder="0712 345 678" value={phoneNumber} onChangeText={setPhoneNumber} keyboardType="phone-pad" />
                  <TextField label="M-Pesa number" placeholder="0712 345 678" value={mobileNumber} onChangeText={setMobileNumber} keyboardType="phone-pad" />
                </FieldRow>

                <TextField label="Location" placeholder="e.g. Westlands, Nairobi" value={location} onChangeText={setLocation} />
                <TextField label="Postal address" placeholder="Optional" value={postalAddress} onChangeText={setPostalAddress} />
              </View>
            </Section>

            <Section title="Bank details (optional)">
              <View style={styles.body}>
                <FieldRow>
                  <TextField label="Bank" value={bankName} onChangeText={setBankName} />
                  <TextField label="Branch" value={branchName} onChangeText={setBranchName} />
                </FieldRow>
                <TextField label="Account name" value={accountName} onChangeText={setAccountName} />
                <TextField label="Account number" value={accountNumber} onChangeText={setAccountNumber} />
              </View>
            </Section>
          </ScrollView>

          <FormFooter>
            <Button title="Cancel" variant="outline" flex disabled={submitting} onPress={() => router.back()} />
            <Button title={isEdit ? 'Save changes' : 'Create landlord'} icon="checkmark" flex loading={submitting} onPress={handleSubmit} />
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
  fieldWrap:   { gap: 6 },
  labelRow:    { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  toggleRow:   { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  toggleLabel: { fontSize: 12, fontWeight: '600', color: color.textMuted },
});
