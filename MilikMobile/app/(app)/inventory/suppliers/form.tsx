// New / edit supplier: the web's InvSupplierForm. Contact, terms (credit days, delivery lead time) and where to pay them.
import { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, KeyboardAvoidingView, Platform } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import {
  Screen, Section, TextField, FieldRow, FormFooter, Button, KeyValue, Notice, ErrorState, theme,
} from '../../../../components/milik';
import { milikAlert } from '../../../../components/milik/dialog';
import { useApprovals } from '../../../../hooks/useApprovals';
import { refreshInvChoices } from '../../../../services/inventoryLookups';
import {
  emptySupplierForm, invError, payToText, pinLooksWrong, supplierBody, supplierFormError, supplierToForm, termsText,
  type BankDetails, type SupplierForm,
} from '../../../../utils/inventory';

const digits = (t: string) => t.replace(/[^0-9]/g, '').slice(0, 3);

export default function SupplierFormScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const isEdit = !!id;
  const { can } = useApprovals();
  const allowed = can('inv-suppliers', 'manage', 'inventory');

  const [form, setForm] = useState<SupplierForm>(emptySupplierForm);
  const [loading, setLoading] = useState(isEdit);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [title, setTitle] = useState('');

  useEffect(() => {
    if (!isEdit) return;
    let alive = true;
    api.get(`/inventory/suppliers/${id}`)
      .then(({ data }) => {
        if (!alive) return;
        if (!data?.data) { setLoadError('Supplier not found.'); return; }
        setForm(supplierToForm(data.data));
        setTitle(data.data.name);
      })
      .catch((e) => { if (alive) setLoadError(invError(e, 'Could not load the supplier.')); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [id, isEdit]);

  const set = <K extends keyof SupplierForm>(k: K, v: SupplierForm[K]) => setForm(f => ({ ...f, [k]: v }));
  const setBank = (k: keyof BankDetails, v: string) => setForm(f => ({ ...f, bankDetails: { ...f.bankDetails, [k]: v } }));
  const pinBad = pinLooksWrong(form.kraPin);

  const save = async () => {
    if (saving || !allowed) return;
    const err = supplierFormError(form);
    if (err) { milikAlert('Check the form', err); return; }
    setSaving(true);
    try {
      const body = supplierBody(form);
      if (isEdit) await api.put(`/inventory/suppliers/${id}`, body);
      else await api.post('/inventory/suppliers', body);
      refreshInvChoices('suppliers');
      router.back();
    } catch (e) {
      milikAlert('Not saved', invError(e, 'Could not save the supplier'));
      setSaving(false);
    }
  };

  const screenTitle = isEdit ? (title ? `Edit ${title}` : 'Edit supplier') : 'New supplier';
  if (loading) return <Screen><Stack.Screen options={{ title: screenTitle }} /><MilikLoader fullscreen /></Screen>;
  if (loadError) return <Screen><Stack.Screen options={{ title: screenTitle }} /><ErrorState message={loadError} /></Screen>;

  return (
    <Screen>
      <Stack.Screen options={{ title: screenTitle }} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          {!allowed ? <Notice tone="warning" text="You don't have the right to add or change suppliers." /> : null}

          <Section title="Supplier">
            <View style={styles.body}>
              <TextField label="Supplier name" required value={form.name} onChangeText={t => set('name', t)} placeholder="e.g. Bidco Distributors Ltd" maxLength={150} />
              <TextField label="KRA PIN" value={form.kraPin} onChangeText={t => set('kraPin', t.toUpperCase())} placeholder="P051234567B"
                autoCapitalize="characters" maxLength={11} error={pinBad ? 'Should look like P051234567B' : undefined} />
              <TextField label="Contact person" value={form.contactName} onChangeText={t => set('contactName', t)} placeholder="Who you deal with" />
              <FieldRow>
                <TextField label="Phone" value={form.phone} onChangeText={t => set('phone', t)} placeholder="0712 345 678, or -" keyboardType="phone-pad" />
                <TextField label="Town" value={form.city} onChangeText={t => set('city', t)} placeholder="e.g. Nairobi" />
              </FieldRow>
              <TextField label="Email" value={form.email} onChangeText={t => set('email', t)} placeholder="orders@supplier.co.ke, or -" keyboardType="email-address" autoCapitalize="none" />
              <TextField label="Physical address" value={form.address} onChangeText={t => set('address', t)} placeholder="Street / building / P.O. Box" />
            </View>
          </Section>

          <Section title="Terms">
            <View style={styles.body}>
              <FieldRow>
                <TextField label="Credit days" keyboardType="number-pad" value={form.paymentTermsDays} onChangeText={t => set('paymentTermsDays', digits(t))}
                  hint="0 = pay on delivery. Printed on orders." />
                <TextField label="Delivers in (days)" keyboardType="number-pad" value={form.leadTimeDays} onChangeText={t => set('leadTimeDays', digits(t))}
                  hint="Fills the expected date on new orders." />
              </FieldRow>
            </View>
          </Section>

          <Section title="Where to pay them">
            <View style={styles.body}>
              <FieldRow>
                <TextField label="Bank" value={form.bankDetails.bankName} onChangeText={t => setBank('bankName', t)} placeholder="e.g. KCB" />
                <TextField label="Branch" value={form.bankDetails.branchName} onChangeText={t => setBank('branchName', t)} />
              </FieldRow>
              <TextField label="Account name" value={form.bankDetails.accountName} onChangeText={t => setBank('accountName', t)} />
              <TextField label="Account number" value={form.bankDetails.accountNumber} onChangeText={t => setBank('accountNumber', t)} keyboardType="number-pad" />
              <TextField label="M-Pesa number" value={form.bankDetails.mobileNumber} onChangeText={t => setBank('mobileNumber', t)} placeholder="Till, paybill or phone" keyboardType="phone-pad" />
            </View>
          </Section>

          <Section title="Notes">
            <View style={styles.body}>
              <TextField value={form.notes} onChangeText={t => set('notes', t)} multiline maxLength={1000}
                placeholder="Anything the team should know: delivery days, minimum order, account rep…" />
            </View>
          </Section>

          <Section title="Summary">
            <KeyValue label="Supplier" value={form.name.trim() || '—'} strong />
            <KeyValue label="Terms" value={termsText(form.paymentTermsDays)} />
            <KeyValue label="Delivers in" value={Number(form.leadTimeDays) > 0 ? `${Number(form.leadTimeDays)} days` : '—'} />
            <KeyValue label="Pay to" value={payToText(form.bankDetails) || '—'} last />
          </Section>
          {!isEdit ? (
            <Text style={styles.foot}>A payables account (under Accounts Payable) is created for this supplier automatically. Goods received on their orders are owed there until you pay.</Text>
          ) : null}
        </ScrollView>

        <FormFooter>
          <Button title="Cancel" variant="outline" flex disabled={saving} onPress={() => router.back()} />
          <Button title={isEdit ? 'Save changes' : 'Save supplier'} icon="checkmark" flex loading={saving} disabled={!allowed} onPress={save} />
        </FormFooter>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  scroll: { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  body:   { paddingVertical: space.md, gap: space.md },
  foot:   { fontSize: 11.5, lineHeight: 16, color: color.textMuted },
});
