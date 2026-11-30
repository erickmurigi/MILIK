import { useCallback, useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, TextInput, Switch,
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
import { DateField } from '../../../../components/ui/DateField';
import { apiError, cleanDecimal, fmtDate, fmtDateTime, todayISO } from '../../../../utils/pmsFormat';
import { uploadImages } from '../../../../utils/uploadImages';

type Inspection = {
  _id:                string;
  inspectionNumber:   string;
  type:               string;
  status:             string;
  inspectorName:      string;
  scheduledDate:      string;
  completedDate?:     string;
  score?:             number | null;
  issuesFound?:       number;
  recommendations?:   string;
  nextInspectionDate?: string;
  tenantPresent?:     boolean;
  notes?:             string;
  images?:            string[];
  createdAt:          string;
  updatedAt:          string;
  tenant?: { name?: string; phone?: string; email?: string } | null;
  unit?:   { unitNumber?: string; property?: { propertyName?: string; name?: string; address?: string } | null } | null;
  property?: { propertyName?: string; name?: string; address?: string } | null;
};

const STATUSES = ['scheduled', 'in_progress', 'completed', 'cancelled'] as const;

const STATUS_COLORS: Record<string, { bg: string; text: string }> = {
  scheduled:   { bg: Colors.warningLight, text: Colors.warning },
  in_progress: { bg: Colors.primaryFaded, text: Colors.primary },
  completed:   { bg: Colors.successLight, text: Colors.success },
  cancelled:   { bg: Colors.borderLight,  text: Colors.textMuted },
};

const TYPE_LABELS: Record<string, string> = {
  routine:   'Routine',
  move_in:   'Move In',
  move_out:  'Move Out',
  safety:    'Safety',
  emergency: 'Emergency',
  custom:    'Custom',
};

const STATUS_LABEL = (st: string) => st.replace(/_/g, ' ').replace(/\w/g, ch => ch.toUpperCase());

export default function InspectionDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [item,       setItem]       = useState<Inspection | null>(null);
  const [loading,    setLoading]    = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [updating,   setUpdating]   = useState(false);
  const [error,      setError]      = useState<string | null>(null);
  const [photoBusy,  setPhotoBusy]  = useState(false);

  const [editingResults, setEditingResults] = useState(false);
  const [savingResults,  setSavingResults]  = useState(false);
  const [score,              setScore]              = useState('');
  const [issuesFound,        setIssuesFound]        = useState('');
  const [recommendations,    setRecommendations]    = useState('');
  const [nextInspectionDate, setNextInspectionDate] = useState('');
  const [tenantPresent,      setTenantPresent]      = useState(false);
  const [notes,              setNotes]              = useState('');

  const load = useCallback(async (mode: 'initial' | 'refresh' | 'silent' = 'initial') => {
    if (mode === 'refresh') setRefreshing(true);
    else if (mode === 'initial') setLoading(true);
    try {
      const { data } = await api.get(`/inspections/${id}`);
      setItem((data?.data ?? data) as Inspection);
      setError(null);
    } catch (err) {
      setError(apiError(err, 'Could not load this inspection.'));
    } finally { setLoading(false); setRefreshing(false); }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  const addPhotos = async (uris: string[]) => {
    setPhotoBusy(true);
    try {
      const images = await uploadImages(`/inspections/${id}/images`, uris);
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
      const { data } = await api.delete(`/inspections/${id}/images`, { data: { url } });
      setItem(prev => (prev ? { ...prev, images: data?.images ?? prev.images } : prev));
    } catch (err) {
      Alert.alert('Could not remove photo', apiError(err, 'Failed to remove photo.'));
    } finally {
      setPhotoBusy(false);
    }
  };

  const startEditingResults = () => {
    setScore(typeof item?.score === 'number' ? String(item.score) : '');
    setIssuesFound(item?.issuesFound ? String(item.issuesFound) : '');
    setRecommendations(item?.recommendations ?? '');
    setNextInspectionDate(item?.nextInspectionDate ? item.nextInspectionDate.slice(0, 10) : '');
    setTenantPresent(!!item?.tenantPresent);
    setNotes(item?.notes ?? '');
    setEditingResults(true);
  };

  const saveResults = async () => {
    setSavingResults(true);
    try {
      const scoreNum = score ? Math.max(0, Math.min(100, Number(score))) : null;
      await api.put(`/inspections/${id}`, {
        score:              scoreNum,
        issuesFound:        issuesFound ? Number(issuesFound) : 0,
        recommendations:    recommendations.trim(),
        nextInspectionDate: nextInspectionDate || null,
        tenantPresent,
        notes:              notes.trim(),
      });
      setEditingResults(false);
      await load('silent');
    } catch (err) {
      Alert.alert('Could not save', apiError(err, 'Failed to update inspection results.'));
    } finally {
      setSavingResults(false);
    }
  };

  const updateStatus = (newStatus: string) => {
    Alert.alert(
      'Update Status',
      newStatus === 'completed'
        ? 'Mark this inspection as completed? The completion date will be set to today.'
        : `Change status to "${STATUS_LABEL(newStatus)}"?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Update',
          onPress: async () => {
            setUpdating(true);
            try {
              await api.put(`/inspections/${id}`, {
                status: newStatus,
                ...(newStatus === 'completed' ? { completedDate: todayISO() } : {}),
              });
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
        <Stack.Screen options={{ title: 'Inspection' }} />
        <MilikLoader fullscreen />
      </SafeAreaView>
    );
  }

  if (!item) {
    return (
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <Stack.Screen options={{ title: 'Inspection' }} />
        <ErrorState message={error ?? 'Inspection not found'} onRetry={() => load()} />
      </SafeAreaView>
    );
  }

  const sc       = STATUS_COLORS[item.status] ?? STATUS_COLORS.scheduled;
  const propName = item.unit?.property?.propertyName ?? item.unit?.property?.name
    ?? item.property?.propertyName ?? item.property?.name ?? '';
  const hasResults = typeof item.score === 'number' || (item.issuesFound ?? 0) > 0 || !!item.recommendations;

  return (
    <>
      <Stack.Screen options={{ title: item.inspectionNumber || 'Inspection' }} />
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <ScrollView
          contentContainerStyle={styles.scroll}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={Colors.primary} />}
        >
          <View style={styles.heroCard}>
            <View style={styles.heroTop}>
              <View style={{ flex: 1, gap: 6 }}>
                <Text style={styles.title}>{item.inspectionNumber || 'Inspection'}</Text>
                <View style={styles.badgeRow}>
                  <View style={[styles.badge, { backgroundColor: sc.bg }]}>
                    <Text style={[styles.badgeText, { color: sc.text }]}>
                      {(item.status ?? '').replace(/_/g, ' ').toUpperCase()}
                    </Text>
                  </View>
                  <View style={[styles.badge, { backgroundColor: Colors.borderLight }]}>
                    <Text style={[styles.badgeText, { color: Colors.textSecondary }]}>
                      {(TYPE_LABELS[item.type] ?? item.type ?? '').toUpperCase()}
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

            <View style={styles.infoRow}>
              <Ionicons name="person-circle-outline" size={16} color={Colors.textMuted} />
              <Text style={styles.infoText}>Inspector: {item.inspectorName}</Text>
            </View>

            <View style={styles.infoRow}>
              <Ionicons name="calendar-outline" size={16} color={Colors.textMuted} />
              <Text style={styles.infoText}>Scheduled: {fmtDate(item.scheduledDate)}</Text>
            </View>

            {item.completedDate ? (
              <View style={styles.infoRow}>
                <Ionicons name="checkmark-done-outline" size={16} color={Colors.textMuted} />
                <Text style={styles.infoText}>Completed: {fmtDate(item.completedDate)}</Text>
              </View>
            ) : null}

            {item.nextInspectionDate ? (
              <View style={styles.infoRow}>
                <Ionicons name="time-outline" size={16} color={Colors.textMuted} />
                <Text style={styles.infoText}>Next inspection: {fmtDate(item.nextInspectionDate)}</Text>
              </View>
            ) : null}

            <View style={styles.dateRow}>
              <Text style={styles.dateMeta}>Opened {fmtDateTime(item.createdAt)}</Text>
              {item.updatedAt && item.updatedAt !== item.createdAt ? (
                <Text style={styles.dateMeta}>Updated {fmtDateTime(item.updatedAt)}</Text>
              ) : null}
            </View>
          </View>

          <View style={styles.section}>
            <View style={styles.sectionHeaderRow}>
              <Text style={styles.sectionTitle}>RESULTS</Text>
              {!editingResults ? (
                <TouchableOpacity onPress={startEditingResults} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                  <Text style={styles.editLink}>Edit</Text>
                </TouchableOpacity>
              ) : null}
            </View>

            {editingResults ? (
              <View style={{ gap: 12 }}>
                <View style={styles.costInputRow}>
                  <View style={{ flex: 1, gap: 6 }}>
                    <Text style={styles.costInputLabel}>Score (0-100)</Text>
                    <TextInput
                      style={styles.costInput}
                      placeholder="—"
                      placeholderTextColor={Colors.textMuted}
                      value={score}
                      onChangeText={(t) => setScore(cleanDecimal(t).replace(/\..*/, ''))}
                      keyboardType="number-pad"
                    />
                  </View>
                  <View style={{ flex: 1, gap: 6 }}>
                    <Text style={styles.costInputLabel}>Issues Found</Text>
                    <TextInput
                      style={styles.costInput}
                      placeholder="0"
                      placeholderTextColor={Colors.textMuted}
                      value={issuesFound}
                      onChangeText={(t) => setIssuesFound(cleanDecimal(t).replace(/\..*/, ''))}
                      keyboardType="number-pad"
                    />
                  </View>
                </View>

                <View style={{ gap: 6 }}>
                  <Text style={styles.costInputLabel}>Recommendations</Text>
                  <TextInput
                    style={[styles.costInput, styles.textArea]}
                    placeholder="What should be done next..."
                    placeholderTextColor={Colors.textMuted}
                    value={recommendations}
                    onChangeText={setRecommendations}
                    multiline
                    numberOfLines={3}
                    textAlignVertical="top"
                  />
                </View>

                <DateField label="NEXT INSPECTION DATE" value={nextInspectionDate} onChange={setNextInspectionDate} optional />

                <View style={styles.tenantRow}>
                  <Text style={styles.costInputLabel}>Tenant present</Text>
                  <Switch
                    value={tenantPresent}
                    onValueChange={setTenantPresent}
                    trackColor={{ false: Colors.border, true: Colors.primary }}
                    thumbColor={Colors.white}
                  />
                </View>

                <View style={{ gap: 6 }}>
                  <Text style={styles.costInputLabel}>Notes</Text>
                  <TextInput
                    style={[styles.costInput, styles.textArea]}
                    placeholder="Additional notes..."
                    placeholderTextColor={Colors.textMuted}
                    value={notes}
                    onChangeText={setNotes}
                    multiline
                    numberOfLines={3}
                    textAlignVertical="top"
                  />
                </View>

                <View style={styles.costEditActions}>
                  <TouchableOpacity style={styles.costCancelBtn} onPress={() => setEditingResults(false)} disabled={savingResults}>
                    <Text style={styles.costCancelText}>Cancel</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.costSaveBtn} onPress={saveResults} disabled={savingResults}>
                    {savingResults ? <ActivityIndicator size="small" color={Colors.white} /> : <Text style={styles.costSaveText}>Save</Text>}
                  </TouchableOpacity>
                </View>
              </View>
            ) : hasResults || item.notes ? (
              <View style={{ gap: 10 }}>
                {hasResults ? (
                  <View style={styles.costsRow}>
                    <View style={styles.costCell}>
                      <Text style={styles.costLabel}>Score</Text>
                      <Text style={styles.costValue}>{typeof item.score === 'number' ? item.score : '—'}</Text>
                    </View>
                    <View style={[styles.costCell, styles.costCellBorder]}>
                      <Text style={styles.costLabel}>Issues</Text>
                      <Text style={[styles.costValue, { color: (item.issuesFound ?? 0) > 0 ? Colors.danger : Colors.text }]}>
                        {item.issuesFound ?? 0}
                      </Text>
                    </View>
                  </View>
                ) : null}
                {item.recommendations ? (
                  <Text style={styles.description}>{item.recommendations}</Text>
                ) : null}
                {item.notes ? (
                  <Text style={styles.noCostsText}>{item.notes}</Text>
                ) : null}
                <View style={styles.tenantRow}>
                  <Text style={styles.costInputLabel}>Tenant present</Text>
                  <Text style={styles.noCostsText}>{item.tenantPresent ? 'Yes' : 'No'}</Text>
                </View>
              </View>
            ) : (
              <Text style={styles.noCostsText}>No results recorded yet</Text>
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
                  const c = STATUS_COLORS[s] ?? STATUS_COLORS.scheduled;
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
  textArea: { minHeight: 80, paddingTop: 10 },
  costEditActions: { flexDirection: 'row', gap: 10, justifyContent: 'flex-end' },
  costCancelBtn:   { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 10 },
  costCancelText:  { fontSize: 13, fontWeight: '700', color: Colors.textMuted },
  costSaveBtn: {
    backgroundColor: Colors.primary, paddingHorizontal: 20, paddingVertical: 10,
    borderRadius: 10, minWidth: 72, alignItems: 'center',
  },
  costSaveText: { fontSize: 13, fontWeight: '700', color: Colors.white },
  description:  { fontSize: 14, color: Colors.text, lineHeight: 22 },

  tenantRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },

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
