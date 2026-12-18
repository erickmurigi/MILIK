import { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, Switch, ActivityIndicator, RefreshControl, Linking } from 'react-native';
import { useLocalSearchParams, Stack } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import {
  Screen, SummaryHeader, Section, KeyValue, TextField, FieldRow, FieldLabel, Button, ErrorState, theme,
} from '../../../../components/milik';
import type { Tone } from '../../../../components/milik';
import PhotoPicker from '../../../../components/ui/PhotoPicker';
import { DateField } from '../../../../components/ui/DateField';
import { apiError, cleanDecimal, fmtDate, fmtDateTime, todayISO } from '../../../../utils/pmsFormat';
import { uploadImages } from '../../../../utils/uploadImages';
import { milikAlert } from '../../../../components/milik/dialog';
import { useTerms } from '../../../../utils/terms';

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

const STATUS_TONE: Record<string, Tone> = {
  scheduled:   'warning',
  in_progress: 'brand',
  completed:   'success',
  cancelled:   'neutral',
};

const TYPE_LABELS: Record<string, string> = {
  routine:   'Routine',
  move_in:   'Move in',
  move_out:  'Move out',
  safety:    'Safety',
  emergency: 'Emergency',
  custom:    'Custom',
};

const STATUS_LABEL = (st: string) => st === 'in_progress' ? 'In progress' : st.charAt(0).toUpperCase() + st.slice(1).replace(/_/g, ' ');
const STATUS_OPTIONS = STATUSES.map(st => ({ value: st as string, label: STATUS_LABEL(st) }));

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


export default function InspectionDetailScreen() {
  const T = useTerms();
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
      const { data } = await api.delete(`/inspections/${id}/images`, { data: { url } });
      setItem(prev => (prev ? { ...prev, images: data?.images ?? prev.images } : prev));
    } catch (err) {
      milikAlert('Not done', apiError(err, 'Failed to remove photo.'));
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
      milikAlert('Not saved', apiError(err, 'Failed to update inspection results.'));
    } finally {
      setSavingResults(false);
    }
  };

  const updateStatus = (newStatus: string) => {
    milikAlert(
      'Update status',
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
        <Stack.Screen options={{ title: 'Inspection' }} />
        <MilikLoader fullscreen />
      </Screen>
    );
  }

  if (!item) {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Inspection' }} />
        <ErrorState message={error ?? 'Inspection not found'} onRetry={() => load()} />
      </Screen>
    );
  }

  const propName = item.unit?.property?.propertyName ?? item.unit?.property?.name
    ?? item.property?.propertyName ?? item.property?.name ?? '';
  const hasResults = typeof item.score === 'number' || (item.issuesFound ?? 0) > 0 || !!item.recommendations;
  const callTenant = () => Linking.openURL(`tel:${item.tenant?.phone}`).catch(() => milikAlert('Cannot call', 'This device cannot place calls.'));

  return (
    <>
      <Stack.Screen options={{ title: item.inspectionNumber || 'Inspection' }} />
      <Screen>
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={theme.color.primary} />}
        >
          <SummaryHeader
            overline={`${TYPE_LABELS[item.type] ?? item.type ?? ''} inspection`.trim()}
            title={item.inspectionNumber || 'Inspection'}
            subtitle={[item.unit?.unitNumber && `${T.unit} ${item.unit.unitNumber}`, propName].filter(Boolean).join(' · ') || undefined}
            status={STATUS_LABEL(item.status ?? '')}
            statusTone={STATUS_TONE[item.status] ?? 'warning'}
            meta={[
              { icon: 'time-outline', text: `Opened ${fmtDateTime(item.createdAt)}` },
              { icon: 'refresh-outline', text: item.updatedAt && item.updatedAt !== item.createdAt ? `Updated ${fmtDateTime(item.updatedAt)}` : null },
            ]}
          />

          <Section title="Details">
            <KeyValue label="Type" value={TYPE_LABELS[item.type] ?? item.type} />
            <KeyValue label="Inspector" value={item.inspectorName} />
            <KeyValue label={T.tenant} value={item.tenant?.name} onPress={item.tenant?.phone ? callTenant : undefined} />
            <KeyValue label={`${T.tenant} phone`} value={item.tenant?.phone} onPress={item.tenant?.phone ? callTenant : undefined} />
            <KeyValue label="Scheduled" value={item.scheduledDate ? fmtDate(item.scheduledDate) : ''} />
            <KeyValue label="Completed" value={item.completedDate ? fmtDate(item.completedDate) : ''} />
            <KeyValue label="Next inspection" value={item.nextInspectionDate ? fmtDate(item.nextInspectionDate) : ''} />
            <KeyValue label="Opened" value={fmtDate(item.createdAt)} last />
          </Section>

          <Section title="Results" right={!editingResults ? <EditLink onPress={startEditingResults} /> : undefined}>
            {editingResults ? (
              <View style={styles.editBody}>
                <FieldRow>
                  <TextField
                    label="Score (0-100)"
                    placeholder="—"
                    value={score}
                    onChangeText={(t) => setScore(cleanDecimal(t).replace(/\..*/, ''))}
                    keyboardType="number-pad"
                  />
                  <TextField
                    label="Issues found"
                    placeholder="0"
                    value={issuesFound}
                    onChangeText={(t) => setIssuesFound(cleanDecimal(t).replace(/\..*/, ''))}
                    keyboardType="number-pad"
                  />
                </FieldRow>
                <TextField
                  label="Recommendations"
                  placeholder="What should be done next"
                  value={recommendations}
                  onChangeText={setRecommendations}
                  multiline
                  numberOfLines={3}
                  textAlignVertical="top"
                />
                <DateField label="Next inspection date" value={nextInspectionDate} onChange={setNextInspectionDate} optional />
                <View style={styles.switchRow}>
                  <FieldLabel label={`${T.tenant} present`} />
                  <Switch
                    value={tenantPresent}
                    onValueChange={setTenantPresent}
                    trackColor={{ false: theme.color.border, true: theme.color.primary }}
                    thumbColor="#fff"
                    accessibilityLabel={`${T.tenant} present`}
                  />
                </View>
                <TextField
                  label="Notes"
                  placeholder="Additional notes"
                  value={notes}
                  onChangeText={setNotes}
                  multiline
                  numberOfLines={3}
                  textAlignVertical="top"
                />
                <View style={styles.editActions}>
                  <Button title="Cancel" variant="outline" compact disabled={savingResults} onPress={() => setEditingResults(false)} />
                  <Button title="Save" compact loading={savingResults} onPress={saveResults} />
                </View>
              </View>
            ) : hasResults || item.notes ? (
              <>
                {hasResults ? (
                  <>
                    <KeyValue label="Score" value={typeof item.score === 'number' ? String(item.score) : '—'} strong />
                    <KeyValue label="Issues found" value={String(item.issuesFound ?? 0)} tone={(item.issuesFound ?? 0) > 0 ? 'danger' : undefined} />
                  </>
                ) : null}
                <KeyValue label={`${T.tenant} present`} value={item.tenantPresent ? 'Yes' : 'No'} last={!item.recommendations && !item.notes} />
                {item.recommendations ? (
                  <View style={[styles.block, !item.notes && styles.blockLast]}>
                    <Text style={styles.blockLabel}>Recommendations</Text>
                    <Text style={styles.description}>{item.recommendations}</Text>
                  </View>
                ) : null}
                {item.notes ? (
                  <View style={[styles.block, styles.blockLast]}>
                    <Text style={styles.blockLabel}>Notes</Text>
                    <Text style={styles.description}>{item.notes}</Text>
                  </View>
                ) : null}
              </>
            ) : (
              <Text style={styles.muted}>No results recorded yet</Text>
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
  description: { fontSize: 14, color: color.text, lineHeight: 21 },
  muted:       { fontSize: 13, color: color.textMuted, paddingVertical: space.md },
  editLink:    { fontSize: 12, fontWeight: '700', color: color.primary },
  editBody:    { paddingVertical: space.md, gap: space.md },
  editActions: { flexDirection: 'row', gap: space.sm, justifyContent: 'flex-end' },
  switchRow:   { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44 },
  block:       { paddingVertical: space.md, gap: 4, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.divider },
  blockLast:   { borderBottomWidth: 0 },
  blockLabel:  { fontSize: 13, color: color.textSecondary },
});
