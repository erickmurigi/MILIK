import { useEffect, useState } from 'react';
import { View, StyleSheet, ScrollView, KeyboardAvoidingView, Platform } from 'react-native';
import { useRouter } from 'expo-router';
import api from '../../../../services/api';
import { getPropertyChoices, getServiceProviderChoices } from '../../../../services/lookups';
import { Dropdown, DropdownItem } from '../../../../components/ui/Dropdown';
import {
  Screen, Section, TextField, FieldLabel, Segmented, FormFooter, Button, formStyles, theme,
} from '../../../../components/milik';
import { apiError, cleanDecimal, fmtKES } from '../../../../utils/pmsFormat';
import { REQUISITION_CATEGORY_OPTIONS, REQUISITION_PRIORITY_OPTIONS } from '../../../../constants/accounting';
import { milikAlert } from '../../../../components/milik/dialog';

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
    getPropertyChoices()
      .then((rows) => setProperties(rows.map((p: any) => ({ _id: p._id, label: p.propertyName, sublabel: p.propertyCode }))))
      .catch((err) => milikAlert('Could not load properties', apiError(err, 'Failed to load properties.')))
      .finally(() => setPropertiesLoading(false));

    getServiceProviderChoices()
      .then((rows) => setProviders(rows.map((p: any) => ({ _id: p._id, label: p.name, sublabel: p.category }))))
      .catch(() => setProvidersAvailable(false))
      .finally(() => setProvidersLoading(false));
  }, []);

  const handleSubmit = async () => {
    if (!title.trim())            { milikAlert('Title needed', 'Enter a title.');       return; }
    if (!propertyId)               { milikAlert('Property needed', 'Select the property.'); return; }
    const amt = parseFloat(amount);
    if (!Number.isFinite(amt) || amt <= 0) { milikAlert('Amount needed', 'Enter an amount greater than zero.'); return; }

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
      milikAlert('Not saved', apiError(err, 'Failed to submit requisition.'));
    } finally { setSubmitting(false); }
  };

  const amt = parseFloat(amount);

  return (
    <Screen>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={formStyles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <Section title="Requisition details">
            <View style={styles.body}>
              <TextField label="Title" required value={title} onChangeText={setTitle} placeholder="e.g. Plumbing repair at Unit 4B" />
              <TextField label="Amount" required prefix="KES" value={amount} onChangeText={v => setAmount(cleanDecimal(v))} keyboardType="decimal-pad" placeholder="0.00" />

              <Dropdown
                label="Property"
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
                  label="Service provider (optional)"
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
          </Section>

          <Section title="Classification">
            <View style={styles.body}>
              <Dropdown
                label="Category"
                placeholder="Select category"
                selectedId={category}
                selectedLabel={categoryLabel}
                items={REQUISITION_CATEGORY_OPTIONS.map(c => ({ _id: c.key, label: c.label }))}
                open={categoryOpen}
                onToggle={() => { setCategoryOpen(v => !v); setPropertyOpen(false); setProviderOpen(false); }}
                onSelect={(item) => { setCategory(item._id); setCategoryLabel(item.label); setCategoryOpen(false); }}
              />
              <View style={{ gap: space.xs }}>
                <FieldLabel label="Priority" />
                <Segmented items={REQUISITION_PRIORITY_OPTIONS.map(p => ({ key: p.key, label: p.label }))} value={priority} onChange={setPriority} />
              </View>
            </View>
          </Section>

          <Section title="Description">
            <View style={styles.body}>
              <TextField value={description} onChangeText={setDescription} placeholder="Anything else (optional)" multiline />
            </View>
          </Section>
        </ScrollView>

        <FormFooter>
          <Button title="Cancel" variant="outline" flex disabled={submitting} onPress={() => router.back()} />
          <Button
            title={amt > 0 ? `Save · ${fmtKES(amt)}` : 'Save requisition'}
            icon="send-outline"
            flex
            loading={submitting}
            onPress={handleSubmit}
          />
        </FormFooter>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const { space } = theme;
const styles = StyleSheet.create({
  body: { paddingVertical: space.md, gap: space.md },
});
