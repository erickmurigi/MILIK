import { useCallback, useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, TextInput,
  ActivityIndicator, Alert, RefreshControl, Linking,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, Stack } from 'expo-router';
import { Colors } from '../../../../constants/colors';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { ErrorState } from '../../../../components/ui/PmsStates';
import PhotoPicker from '../../../../components/ui/PhotoPicker';
import { Dropdown, DropdownItem } from '../../../../components/ui/Dropdown';
import { apiError, cleanDecimal, fmtDate, fmtDateTime, fmtMoney } from '../../../../utils/pmsFormat';
import { uploadImages } from '../../../../utils/uploadImages';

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

const PRIORITY_COLORS: Record<string, { bg: string; text: string }> = {
  emergency: { bg: '#FFF1F0', text: '#CF1322' },
  high:      { bg: Colors.dangerLight,  text: Colors.danger  },
  medium:    { bg: Colors.warningLight, text: Colors.warning },
  low:       { bg: Colors.borderLight,  text: Colors.textMuted },
};

const STATUS_COLORS: Record<string, { bg: string; text: string }> = {
  pending:     { bg: Colors.dangerLight,  text: Colors.danger  },
  in_progress: { bg: Colors.warningLight, text: Colors.warning },
  completed:   { bg: Colors.successLight, text: Colors.success },
  cancelled:   { bg: Colors.borderLight,  text: Colors.textMuted },
};

const STATUS_LABEL = (st: string) => st.replace(/_/g, ' ').replace(/\w/g, ch => ch.toUpperCase());

export default function MaintenanceDetailScreen() {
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
      Alert.alert('Could not upload', apiError(err, 'Failed to upload photos.'));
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
      Alert.alert('Could not remove photo', apiError(err, 'Failed to remove photo.'));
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
      Alert.alert('Could not save', apiError(err, 'Failed to update costs.'));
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
      api.get('/service-providers', { params: { active: 'true', limit: 200 } })
        .then(({ data }) =>
          setProviders((data.data ?? []).map((p: any) => ({ _id: p._id, label: p.name, sublabel: p.category })))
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
      Alert.alert('Could not save', apiError(err, 'Failed to update vendor.'));
    } finally {
      setSavingVendor(false);
    }
  };

  const updateStatus = (newStatus: string) => {
    Alert.alert(
      'Update Status',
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
              Alert.alert('Could not update', apiError(err, 'Failed to update status.'));
            } finally { setUpdating(false); }
          },
        },
      ]
    );
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <Stack.Screen options={{ title: 'Maintenance Request' }} />
        <MilikLoader fullscreen />
      </SafeAreaView>
    );
  }

  if (!item) {
    return (
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <Stack.Screen options={{ title: 'Maintenance Request' }} />
        <ErrorState message={error ?? 'Request not found'} onRetry={() => load()} />
      </SafeAreaView>
    );
  }

  const pc       = PRIORITY_COLORS[item.priority] ?? PRIORITY_COLORS.low;
  const sc       = STATUS_COLORS[item.status]   ?? STATUS_COLORS.pending;
  const propName = item.unit?.property?.propertyName ?? item.unit?.property?.name ?? '';
  const hasCosts = (item.estimatedCost ?? 0) > 0 || (item.actualCost ?? 0) > 0;

  return (
    <>
      <Stack.Screen options={{ title: (item.title ?? '').length > 30 ? item.title.slice(0, 28) + '…' : (item.title || 'Maintenance Request') }} />
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <ScrollView
          contentContainerStyle={styles.scroll}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={Colors.primary} />}
        >
          <View style={styles.heroCard}>
            <View style={styles.heroTop}>
              <View style={{ flex: 1, gap: 6 }}>
                <Text style={styles.title}>{item.title || 'Untitled request'}</Text>
                <View style={styles.badgeRow}>
                  <View style={[styles.badge, { backgroundColor: sc.bg }]}>
                    <Text style={[styles.badgeText, { color: sc.text }]}>
                      {(item.status ?? '').replace(/_/g, ' ').toUpperCase()}
                    </Text>
                  </View>
                  <View style={[styles.badge, { backgroundColor: pc.bg }]}>
                    <Text style={[styles.badgeText, { color: pc.text }]}>
                      {(item.priority ?? 'medium').toUpperCase()} PRIORITY
                    </Text>
                  </View>
                </View>
              </View>
            </View>

            {item.unit?.unitNumber || propName ? (
              <View style={styles.infoRow}>
                <Ionicons name="location-outline" size={16} color={Colors.textMuted} />
                <Text style={styles.infoText}>
                  {[item.unit?.unitNumber && `Unit ${item.unit.unitNumber}`, propName].filter(Boolean).join(' · ')}
                </Text>
              </View>
            ) : null}

            {item.tenant?.name ? (
              <View style={styles.infoRow}>
                <Ionicons name="person-outline" size={16} color={Colors.textMuted} />
                <Text style={styles.infoText}>{item.tenant.name}</Text>
                {item.tenant.phone ? (
                  <TouchableOpacity
                    style={styles.callBtn}
                    onPress={() => Linking.openURL(`tel:${item.tenant?.phone}`).catch(() => Alert.alert('Cannot call', 'This device cannot place calls.'))}
                  >
                    <Ionicons name="call-outline" size={14} color={Colors.primary} />
                    <Text style={styles.callBtnText}>Call</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            ) : null}

            {item.serviceProvider?.name || item.assignedTo ? (
              <View style={styles.infoRow}>
                <Ionicons name="hammer-outline" size={16} color={Colors.textMuted} />
                <Text style={styles.infoText}>
                  Assigned: {item.serviceProvider?.name || item.assignedTo}
                  {item.serviceProvider?.category ? ` (${item.serviceProvider.category})` : ''}
                </Text>
              </View>
            ) : null}

            {item.scheduledDate ? (
              <View style={styles.infoRow}>
                <Ionicons name="calendar-outline" size={16} color={Colors.textMuted} />
                <Text style={styles.infoText}>Scheduled: {fmtDate(item.scheduledDate)}</Text>
              </View>
            ) : null}

            {item.completedDate ? (
              <View style={styles.infoRow}>
                <Ionicons name="checkmark-done-outline" size={16} color={Colors.textMuted} />
                <Text style={styles.infoText}>Completed: {fmtDate(item.completedDate)}</Text>
              </View>
            ) : null}

            <View style={styles.dateRow}>
              <Text style={styles.dateMeta}>Opened {fmtDateTime(item.createdAt)}</Text>
              {item.updatedAt && item.updatedAt !== item.createdAt ? (
                <Text style={styles.dateMeta}>Updated {fmtDateTime(item.updatedAt)}</Text>
              ) : null}
            </View>
          </View>

          {item.description ? (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>DESCRIPTION</Text>
              <Text style={styles.description}>{item.description}</Text>
            </View>
          ) : null}

          <View style={styles.section}>
            <View style={styles.sectionHeaderRow}>
              <Text style={styles.sectionTitle}>COSTS</Text>
              {!editingCosts ? (
                <TouchableOpacity onPress={startEditingCosts} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                  <Text style={styles.editLink}>Edit</Text>
                </TouchableOpacity>
              ) : null}
            </View>

            {editingCosts ? (
              <View style={{ gap: 12 }}>
                <View style={styles.costInputRow}>
                  <View style={{ flex: 1, gap: 6 }}>
                    <Text style={styles.costInputLabel}>Estimated</Text>
                    <TextInput
                      style={styles.costInput}
                      placeholder="0.00"
                      placeholderTextColor={Colors.textMuted}
                      value={costEstimate}
                      onChangeText={(t) => setCostEstimate(cleanDecimal(t))}
                      keyboardType="decimal-pad"
                    />
                  </View>
                  <View style={{ flex: 1, gap: 6 }}>
                    <Text style={styles.costInputLabel}>Actual</Text>
                    <TextInput
                      style={styles.costInput}
                      placeholder="0.00"
                      placeholderTextColor={Colors.textMuted}
                      value={costActual}
                      onChangeText={(t) => setCostActual(cleanDecimal(t))}
                      keyboardType="decimal-pad"
                    />
                  </View>
                </View>
                <View style={styles.costEditActions}>
                  <TouchableOpacity style={styles.costCancelBtn} onPress={() => setEditingCosts(false)} disabled={savingCosts}>
                    <Text style={styles.costCancelText}>Cancel</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.costSaveBtn} onPress={saveCosts} disabled={savingCosts}>
                    {savingCosts ? <ActivityIndicator size="small" color={Colors.white} /> : <Text style={styles.costSaveText}>Save</Text>}
                  </TouchableOpacity>
                </View>
              </View>
            ) : hasCosts ? (
              <View style={styles.costsRow}>
                {(item.estimatedCost ?? 0) > 0 && (
                  <View style={styles.costCell}>
                    <Text style={styles.costLabel}>Estimated</Text>
                    <Text style={styles.costValue}>KES {fmtMoney(item.estimatedCost ?? 0)}</Text>
                  </View>
                )}
                {(item.actualCost ?? 0) > 0 && (
                  <View style={[styles.costCell, (item.estimatedCost ?? 0) > 0 && styles.costCellBorder]}>
                    <Text style={styles.costLabel}>Actual</Text>
                    <Text style={[styles.costValue, { color: Colors.primary }]}>KES {fmtMoney(item.actualCost ?? 0)}</Text>
                  </View>
                )}
              </View>
            ) : (
              <Text style={styles.noCostsText}>No costs recorded yet</Text>
            )}
          </View>

          <View style={styles.section}>
            <View style={styles.sectionHeaderRow}>
              <Text style={styles.sectionTitle}>VENDOR</Text>
              {!editingVendor ? (
                <TouchableOpacity onPress={startEditingVendor} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                  <Text style={styles.editLink}>Edit</Text>
                </TouchableOpacity>
              ) : null}
            </View>

            {editingVendor ? (
              <View style={{ gap: 12 }}>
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
                    <TouchableOpacity onPress={() => { setVendorFreeText(true); setVendorOpen(false); }}>
                      <Text style={styles.editLink}>Not listed? Enter a name instead</Text>
                    </TouchableOpacity>
                  </>
                ) : (
                  <View style={{ gap: 6 }}>
                    <Text style={styles.costInputLabel}>Assigned to</Text>
                    <TextInput
                      style={styles.costInput}
                      placeholder="Technician or contractor name"
                      placeholderTextColor={Colors.textMuted}
                      value={vendorAssignedTo}
                      onChangeText={setVendorAssignedTo}
                      maxLength={80}
                    />
                    {providersAvailable ? (
                      <TouchableOpacity onPress={() => setVendorFreeText(false)}>
                        <Text style={styles.editLink}>Choose from vendor list instead</Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                )}
                <View style={styles.costEditActions}>
                  <TouchableOpacity style={styles.costCancelBtn} onPress={() => setEditingVendor(false)} disabled={savingVendor}>
                    <Text style={styles.costCancelText}>Cancel</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.costSaveBtn} onPress={saveVendor} disabled={savingVendor}>
                    {savingVendor ? <ActivityIndicator size="small" color={Colors.white} /> : <Text style={styles.costSaveText}>Save</Text>}
                  </TouchableOpacity>
                </View>
              </View>
            ) : item.serviceProvider?.name || item.assignedTo ? (
              <View style={{ gap: 2 }}>
                <Text style={styles.description}>{item.serviceProvider?.name || item.assignedTo}</Text>
                {item.serviceProvider?.phone ? <Text style={styles.noCostsText}>{item.serviceProvider.phone}</Text> : null}
              </View>
            ) : (
              <Text style={styles.noCostsText}>No vendor assigned yet</Text>
            )}
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionTitle}>PHOTOS</Text>
            <PhotoPicker
              images={item.images ?? []}
              onAdd={addPhotos}
              onRemove={removePhoto}
              busy={photoBusy}
              label=""
            />
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionTitle}>UPDATE STATUS</Text>
            {updating ? (
              <View style={{ alignItems: 'center', padding: 20 }}>
                <ActivityIndicator color={Colors.primary} />
              </View>
            ) : (
              <View style={styles.statusGrid}>
                {STATUSES.map(s => {
                  const c = STATUS_COLORS[s] ?? STATUS_COLORS.pending;
                  const isActive = item.status === s;
                  return (
                    <TouchableOpacity
                      key={s}
                      style={[
                        styles.statusBtn,
                        isActive && { borderColor: c.text, backgroundColor: c.bg },
                      ]}
                      onPress={() => !isActive && updateStatus(s)}
                      disabled={isActive}
                    >
                      {isActive && <Ionicons name="checkmark-circle" size={16} color={c.text} />}
                      <Text style={[
                        styles.statusBtnText,
                        isActive && { color: c.text, fontWeight: '800' },
                      ]}>
                        {s.replace('_', ' ').replace(/\b\w/g, ch => ch.toUpperCase())}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}
          </View>
        </ScrollView>
      </SafeAreaView>
    </>
  );
}

const styles = StyleSheet.create({
  safe:      { flex: 1, backgroundColor: Colors.background },
  centered:  { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  emptyText: { fontSize: 15, color: Colors.textMuted },
  scroll:    { padding: 16, gap: 16, paddingBottom: 40 },

  heroCard: {
    backgroundColor: Colors.white, borderRadius: 18,
    borderWidth: 1, borderColor: Colors.border,
    padding: 16, gap: 12,
  },
  heroTop:   { gap: 8 },
  title:     { fontSize: 17, fontWeight: '800', color: Colors.text },
  badgeRow:  { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  badge:     { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8 },
  badgeText: { fontSize: 10, fontWeight: '800', letterSpacing: 0.4 },

  infoRow:    { flexDirection: 'row', alignItems: 'center', gap: 8 },
  infoText:   { fontSize: 14, color: Colors.textSecondary, flex: 1 },
  callBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    paddingHorizontal: 10, paddingVertical: 4,
    borderRadius: 8, borderWidth: 1, borderColor: Colors.primary,
  },
  callBtnText: { fontSize: 12, fontWeight: '700', color: Colors.primary },

  dateRow: { flexDirection: 'row', gap: 12, flexWrap: 'wrap' },
  dateMeta:{ fontSize: 11, color: Colors.textMuted },

  section:      { backgroundColor: Colors.white, borderRadius: 14, borderWidth: 1, borderColor: Colors.border, padding: 16, gap: 12 },
  sectionTitle: { fontSize: 10, fontWeight: '700', letterSpacing: 1, color: Colors.textMuted },
  sectionHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  editLink:         { fontSize: 12, fontWeight: '700', color: Colors.primary },
  noCostsText:      { fontSize: 13, color: Colors.textMuted },

  costInputRow:    { flexDirection: 'row', gap: 12 },
  costInputLabel:  { fontSize: 11, fontWeight: '700', color: Colors.textMuted },
  costInput: {
    backgroundColor: Colors.white, borderRadius: 10, borderWidth: 1.5, borderColor: Colors.border,
    paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, color: Colors.text,
  },
  costEditActions: { flexDirection: 'row', gap: 10, justifyContent: 'flex-end' },
  costCancelBtn:   { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 10 },
  costCancelText:  { fontSize: 13, fontWeight: '700', color: Colors.textMuted },
  costSaveBtn: {
    backgroundColor: Colors.primary, paddingHorizontal: 20, paddingVertical: 10,
    borderRadius: 10, minWidth: 72, alignItems: 'center',
  },
  costSaveText: { fontSize: 13, fontWeight: '700', color: Colors.white },
  description:  { fontSize: 14, color: Colors.text, lineHeight: 22 },

  costsRow:       { flexDirection: 'row' },
  costCell:       { flex: 1, alignItems: 'center', gap: 4, paddingVertical: 4 },
  costCellBorder: { borderLeftWidth: 1, borderLeftColor: Colors.borderLight },
  costLabel:      { fontSize: 11, color: Colors.textMuted, fontWeight: '600' },
  costValue:      { fontSize: 16, fontWeight: '800', color: Colors.text },

  statusGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  statusBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: 16, paddingVertical: 10,
    borderRadius: 10, borderWidth: 1.5, borderColor: Colors.border,
    backgroundColor: Colors.white,
  },
  statusBtnText: { fontSize: 13, fontWeight: '600', color: Colors.textSecondary },
});
