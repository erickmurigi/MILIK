import { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, RefreshControl, Linking } from 'react-native';
import { useLocalSearchParams, Stack } from 'expo-router';
import api from '../../../../services/api';
import { getServiceProviderChoices } from '../../../../services/lookups';
import MilikLoader from '../../../../components/ui/MilikLoader';
import {
  Screen, SummaryHeader, Section, KeyValue, TextField, FieldRow, FieldLabel, Button, ErrorState, theme,
} from '../../../../components/milik';
import type { Tone } from '../../../../components/milik';
import PhotoPicker from '../../../../components/ui/PhotoPicker';
import { Dropdown, DropdownItem } from '../../../../components/ui/Dropdown';
import { apiError, cleanDecimal, fmtDate, fmtDateTime, fmtMoney } from '../../../../utils/pmsFormat';
import { uploadImages } from '../../../../utils/uploadImages';
import { milikAlert } from '../../../../components/milik/dialog';
import { useTerms } from '../../../../utils/terms';

type Maintenance = {
  _id:            string;
  title:          string;
  description:    string;
  priority:       string;
  status:         string;
  assignedTo?:    string;
  serviceProvider?: { _id: string; name: string; category?: string; phone?: string } | null;
  estimatedCost?: number;
  actualCost?:    number;
  scheduledDate?: string;
  completedDate?: string;
  images?:        string[];
  createdAt:      string;
  updatedAt:      string;
  tenant?: { name?: string; phone?: string; email?: string } | null;
  unit?:   { unitNumber?: string; property?: { propertyName?: string; name?: string; address?: string } | null } | null;
};

const STATUSES = ['pending', 'in_progress', 'completed', 'cancelled'] as const;

const PRIORITY_TONE: Record<string, Tone> = {
  emergency: 'danger',
  high:      'danger',
  medium:    'warning',
  low:       'neutral',
};

const STATUS_TONE: Record<string, Tone> = {
  pending:     'danger',
  in_progress: 'warning',
  completed:   'success',
  cancelled:   'neutral',
};

const STATUS_LABEL = (st: string) => st.replace(/_/g, ' ').replace(/\b\w/g, ch => ch.toUpperCase());
const STATUS_OPTIONS = STATUSES.map(st => ({ value: st as string, label: st === 'in_progress' ? 'In progress' : st.charAt(0).toUpperCase() + st.slice(1) }));

/** "Edit" link for a Section header. */
function EditLink({ onPress }: { onPress: () => void }) {
  return (
    <Pressable onPress={onPress} hitSlop={10} accessibilityRole="button">
      <Text style={styles.editLink}>Edit</Text>
    </Pressable>
  );
}

/** Single-choice chips (local; candidate for the shared kit). */
function ChoiceChips<K extends string>({ label, required, options, value, onChange }: {
  label?: string; required?: boolean; options: readonly { value: K; label: string }[]; value: K; onChange: (v: K) => void;
}) {
  return (
    <View style={chip.field}>
      {label ? <FieldLabel label={label} required={required} /> : null}
      <View style={chip.row}>
        {options.map(o => {
          const active = o.value === value;
          return (
            <Pressable
              key={o.value}
              onPress={() => onChange(o.value)}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              style={({ pressed }) => [chip.chip, active && chip.active, pressed && !active && chip.pressed]}
            >
              <Text style={[chip.txt, active && chip.txtActive]} numberOfLines={1}>{o.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const chip = StyleSheet.create({
  field:     { gap: 6 },
  row:       { flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.sm },
  chip:      { minHeight: 36, paddingHorizontal: 14, justifyContent: 'center', borderRadius: theme.radius.sm, borderWidth: 1, borderColor: theme.color.border, backgroundColor: theme.color.surface },
  active:    { backgroundColor: theme.color.primary, borderColor: theme.color.primary },
  pressed:   { backgroundColor: theme.color.pressed },
  txt:       { fontSize: 13, fontWeight: '600', color: theme.color.textSecondary },
  txtActive: { color: '#fff' },
});


export default function MaintenanceDetailScreen() {
  const T = useTerms();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [item,       setItem]       = useState<Maintenance | null>(null);
  const [loading,    setLoading]    = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [updating,   setUpdating]   = useState(false);
  const [error,      setError]      = useState<string | null>(null);
  const [photoBusy,     setPhotoBusy]     = useState(false);
  const [editingCosts,  setEditingCosts]  = useState(false);
  const [costEstimate,  setCostEstimate]  = useState('');
  const [costActual,    setCostActual]    = useState('');
  const [savingCosts,   setSavingCosts]   = useState(false);

  // Vendor (Service Provider link, falling back to free text where /service-providers
  // isn't reachable — e.g. the Accounts module isn't enabled on this company).
  const [editingVendor,       setEditingVendor]       = useState(false);
  const [savingVendor,        setSavingVendor]        = useState(false);
  const [providers,           setProviders]           = useState<DropdownItem[]>([]);
  const [providersAvailable,  setProvidersAvailable]  = useState(true);
  const [providersLoading,    setProvidersLoading]    = useState(false);
  const [vendorProviderId,    setVendorProviderId]    = useState('');
  const [vendorProviderLabel, setVendorProviderLabel] = useState('');
  const [vendorOpen,          setVendorOpen]          = useState(false);
  const [vendorFreeText,      setVendorFreeText]      = useState(false);
  const [vendorAssignedTo,    setVendorAssignedTo]    = useState('');

  const load = useCallback(async (mode: 'initial' | 'refresh' | 'silent' = 'initial') => {
    if (mode === 'refresh') setRefreshing(true);
    else if (mode === 'initial') setLoading(true);
    try {
      const { data } = await api.get(`/maintenances/${id}`);
      setItem((data?.data ?? data) as Maintenance);
      setError(null);
    } catch (err) {
      setError(apiError(err, 'Could not load this request.'));
    } finally { setLoading(false); setRefreshing(false); }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  const addPhotos = async (uris: string[]) => {
    setPhotoBusy(true);
    try {
      const images = await uploadImages(`/maintenances/${id}/images`, uris);
      setItem(prev => (prev ? { ...prev, images } : prev));
    } catch (err) {
      milikAlert('Not done', apiError(err, 'Failed to upload photos.'));
    } finally {
      setPhotoBusy(false);
    }
  };

  const removePhoto = async (index: number) => {
    const url = item?.images?.[index];
    if (!url) return;
    setPhotoBusy(true);
    try {
      const { data } = await api.delete(`/maintenances/${id}/images`, { data: { url } });
      setItem(prev => (prev ? { ...prev, images: data?.images ?? prev.images } : prev));
    } catch (err) {
      milikAlert('Not done', apiError(err, 'Failed to remove photo.'));
    } finally {
      setPhotoBusy(false);
    }
  };

  const startEditingCosts = () => {
    setCostEstimate(item?.estimatedCost ? String(item.estimatedCost) : '');
    setCostActual(item?.actualCost ? String(item.actualCost) : '');
    setEditingCosts(true);
  };

  const saveCosts = async () => {
    setSavingCosts(true);
    try {
      await api.put(`/maintenances/${id}`, {
        estimatedCost: costEstimate ? Number(costEstimate) : 0,
        actualCost:    costActual ? Number(costActual) : 0,
      });
      setEditingCosts(false);
      await load('silent');
    } catch (err) {
      milikAlert('Not saved', apiError(err, 'Failed to update costs.'));
    } finally {
      setSavingCosts(false);
    }
  };

  const startEditingVendor = () => {
    setVendorProviderId(item?.serviceProvider?._id ?? '');
    setVendorProviderLabel(item?.serviceProvider?.name ?? '');
    setVendorAssignedTo(item?.assignedTo ?? '');
    setVendorFreeText(!item?.serviceProvider && !!item?.assignedTo);
    setEditingVendor(true);
    if (providers.length === 0 && providersAvailable) {
      setProvidersLoading(true);
      getServiceProviderChoices()
        .then((rows) =>
          setProviders(rows.map((p: any) => ({ _id: p._id, label: p.name, sublabel: p.category })))
        )
        .catch(() => { setProvidersAvailable(false); setVendorFreeText(true); })
        .finally(() => setProvidersLoading(false));
    }
  };

  const saveVendor = async () => {
    setSavingVendor(true);
    try {
      const { data } = await api.put(`/maintenances/${id}`, {
        serviceProvider: vendorFreeText ? '' : vendorProviderId,
        assignedTo:      vendorFreeText ? vendorAssignedTo.trim() : '',
      });
      setItem(prev => (prev ? { ...prev, serviceProvider: data?.serviceProvider ?? null, assignedTo: data?.assignedTo ?? '' } : prev));
      setEditingVendor(false);
      setVendorOpen(false);
    } catch (err) {
      milikAlert('Not saved', apiError(err, 'Failed to update vendor.'));
    } finally {
      setSavingVendor(false);
    }
  };

  const updateStatus = (newStatus: string) => {
    milikAlert(
      'Update status',
      newStatus === 'completed'
        ? 'Mark this request as completed? The completion date will be set to today.'
        : `Change status to "${STATUS_LABEL(newStatus)}"?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Update',
          onPress: async () => {
            setUpdating(true);
            try {
              await api.put(`/maintenances/status/${id}`, { status: newStatus });
              await load('silent');
            } catch (err: unknown) {
              milikAlert('Not done', apiError(err, 'Failed to update status.'));
            } finally { setUpdating(false); }
          },
        },
      ]
    );
  };

  if (loading) {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Maintenance Request' }} />
        <MilikLoader fullscreen />
      </Screen>
    );
  }

  if (!item) {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Maintenance Request' }} />
        <ErrorState message={error ?? 'Request not found'} onRetry={() => load()} />
      </Screen>
    );
  }

  const propName = item.unit?.property?.propertyName ?? item.unit?.property?.name ?? '';
  const hasCosts = (item.estimatedCost ?? 0) > 0 || (item.actualCost ?? 0) > 0;
  const priority = item.priority ?? 'medium';
  const callTenant = () => Linking.openURL(`tel:${item.tenant?.phone}`).catch(() => milikAlert('Cannot call', 'This device cannot place calls.'));

  return (
    <>
      <Stack.Screen options={{ title: (item.title ?? '').length > 30 ? item.title.slice(0, 28) + '…' : (item.title || 'Maintenance Request') }} />
      <Screen>
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={theme.color.primary} />}
        >
          <SummaryHeader
            overline={`${priority.charAt(0).toUpperCase() + priority.slice(1)} priority`}
            title={item.title || 'Untitled request'}
            subtitle={[item.unit?.unitNumber && `${T.unit} ${item.unit.unitNumber}`, propName].filter(Boolean).join(' · ') || undefined}
            status={STATUS_LABEL(item.status ?? '')}
            statusTone={STATUS_TONE[item.status] ?? 'danger'}
            meta={[
              { icon: 'time-outline', text: `Opened ${fmtDateTime(item.createdAt)}` },
              { icon: 'refresh-outline', text: item.updatedAt && item.updatedAt !== item.createdAt ? `Updated ${fmtDateTime(item.updatedAt)}` : null },
            ]}
          />

          <Section title="Details">
            <KeyValue label="Priority" value={priority.charAt(0).toUpperCase() + priority.slice(1)} tone={PRIORITY_TONE[priority]} />
            <KeyValue label={T.tenant} value={item.tenant?.name} onPress={item.tenant?.phone ? callTenant : undefined} />
            <KeyValue label={`${T.tenant} phone`} value={item.tenant?.phone} onPress={item.tenant?.phone ? callTenant : undefined} />
            <KeyValue
              label="Assigned to"
              value={item.serviceProvider?.name || item.assignedTo
                ? `${item.serviceProvider?.name || item.assignedTo}${item.serviceProvider?.category ? ` (${item.serviceProvider.category})` : ''}`
                : ''}
            />
            <KeyValue label="Scheduled" value={item.scheduledDate ? fmtDate(item.scheduledDate) : ''} />
            <KeyValue label="Completed" value={item.completedDate ? fmtDate(item.completedDate) : ''} />
            <KeyValue label="Opened" value={fmtDate(item.createdAt)} last />
          </Section>

          {item.description ? (
            <Section title="Description">
              <Text style={styles.description}>{item.description}</Text>
            </Section>
          ) : null}

          <Section title="Costs" right={!editingCosts ? <EditLink onPress={startEditingCosts} /> : undefined}>
            {editingCosts ? (
              <View style={styles.editBody}>
                <FieldRow>
                  <TextField label="Estimated" prefix="KES" placeholder="0.00" value={costEstimate} onChangeText={(t) => setCostEstimate(cleanDecimal(t))} keyboardType="decimal-pad" />
                  <TextField label="Actual" prefix="KES" placeholder="0.00" value={costActual} onChangeText={(t) => setCostActual(cleanDecimal(t))} keyboardType="decimal-pad" />
                </FieldRow>
                <View style={styles.editActions}>
                  <Button title="Cancel" variant="outline" compact disabled={savingCosts} onPress={() => setEditingCosts(false)} />
                  <Button title="Save" compact loading={savingCosts} onPress={saveCosts} />
                </View>
              </View>
            ) : hasCosts ? (
              <>
                <KeyValue label="Estimated" value={(item.estimatedCost ?? 0) > 0 ? `KES ${fmtMoney(item.estimatedCost ?? 0)}` : ''} last={!((item.actualCost ?? 0) > 0)} />
                <KeyValue label="Actual" value={(item.actualCost ?? 0) > 0 ? `KES ${fmtMoney(item.actualCost ?? 0)}` : ''} strong last />
              </>
            ) : (
              <Text style={styles.muted}>No costs recorded yet</Text>
            )}
          </Section>

          <Section title="Vendor" right={!editingVendor ? <EditLink onPress={startEditingVendor} /> : undefined}>
            {editingVendor ? (
              <View style={styles.editBody}>
                {providersAvailable && !vendorFreeText ? (
                  <>
                    <Dropdown
                      label="Service provider"
                      placeholder="Select a vendor"
                      selectedId={vendorProviderId}
                      selectedLabel={vendorProviderLabel}
                      items={providers}
                      loading={providersLoading}
                      open={vendorOpen}
                      onToggle={() => setVendorOpen(v => !v)}
                      onSelect={(it) => { setVendorProviderId(it._id); setVendorProviderLabel(it.label); setVendorOpen(false); }}
                      onClear={() => { setVendorProviderId(''); setVendorProviderLabel(''); }}
                      emptyText="No service providers yet"
                    />
                    <Pressable onPress={() => { setVendorFreeText(true); setVendorOpen(false); }} hitSlop={8}>
                      <Text style={styles.editLink}>Not listed? Enter a name instead</Text>
                    </Pressable>
                  </>
                ) : (
                  <>
                    <TextField
                      label="Assigned to"
                      placeholder="Technician or contractor name"
                      value={vendorAssignedTo}
                      onChangeText={setVendorAssignedTo}
                      maxLength={80}
                    />
                    {providersAvailable ? (
                      <Pressable onPress={() => setVendorFreeText(false)} hitSlop={8}>
                        <Text style={styles.editLink}>Choose from vendor list instead</Text>
                      </Pressable>
                    ) : null}
                  </>
                )}
                <View style={styles.editActions}>
                  <Button title="Cancel" variant="outline" compact disabled={savingVendor} onPress={() => setEditingVendor(false)} />
                  <Button title="Save" compact loading={savingVendor} onPress={saveVendor} />
                </View>
              </View>
            ) : item.serviceProvider?.name || item.assignedTo ? (
              <>
                <KeyValue label="Name" value={item.serviceProvider?.name || item.assignedTo} last={!item.serviceProvider?.phone} />
                <KeyValue label="Phone" value={item.serviceProvider?.phone} last />
              </>
            ) : (
              <Text style={styles.muted}>No vendor assigned yet</Text>
            )}
          </Section>

          <Section title="Photos">
            <View style={styles.editBody}>
              <PhotoPicker
                images={item.images ?? []}
                onAdd={addPhotos}
                onRemove={removePhoto}
                busy={photoBusy}
                label=""
              />
            </View>
          </Section>

          <Section title="Update status">
            <View style={styles.editBody}>
              {updating ? (
                <ActivityIndicator color={theme.color.primary} style={{ padding: theme.space.lg }} />
              ) : (
                <ChoiceChips
                  options={STATUS_OPTIONS}
                  value={item.status}
                  onChange={(st) => { if (st !== item.status) updateStatus(st); }}
                />
              )}
            </View>
          </Section>
        </ScrollView>
      </Screen>
    </>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  scroll:      { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  description: { fontSize: 14, color: color.text, lineHeight: 21, paddingVertical: space.md },
  muted:       { fontSize: 13, color: color.textMuted, paddingVertical: space.md },
  editLink:    { fontSize: 12, fontWeight: '700', color: color.primary },
  editBody:    { paddingVertical: space.md, gap: space.md },
  editActions: { flexDirection: 'row', gap: space.sm, justifyContent: 'flex-end' },
});
