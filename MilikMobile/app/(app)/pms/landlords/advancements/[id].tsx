import { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, Stack } from 'expo-router';
import { Colors } from '../../../../../constants/colors';
import api from '../../../../../services/api';
import MilikLoader from '../../../../../components/ui/MilikLoader';
import ListErrorState from '../../../../../components/ui/ListErrorState';
import { fmtKES, fmtDate, apiError } from '../../../../../utils/pmsFormat';
import { ADVANCEMENT_STATUS_CFG, ADVANCE_TYPE_LABEL } from '../../../../../constants/landlordAdvancement';

type SchedulePeriod = {
  periodKey: string;
  periodLabel?: string | null;
  dueDate?: string | null;
  scheduledAmount?: number;
  processed?: boolean;
  isEligible?: boolean;
};

type ProcessedPeriod = {
  recoveryId?: string;
  periodKey: string;
  periodLabel?: string | null;
  processedAt?: string | null;
  amount: number;
  principalAmount?: number;
  interestAmount?: number;
  referenceNo?: string;
};

type Advancement = {
  _id:                  string;
  title:                string;
  referenceNo:          string;
  advanceType:          string;
  status:               string; // computed lifecycle status
  amount:               number;
  interestRate?:        number;
  interestType?:        string;
  balanceOutstanding:   number;
  recoveredAmount?:     number;
  interestRecoveredAmount?: number;
  outstandingRecoverableAmount?: number;
  totalRecoveredAmount?: number;
  disbursementDate?:    string;
  startDate?:           string;
  endDate?:             string;
  narration?:           string;
  notes?:               string;
  landlord?:            { landlordName?: string } | null;
  property?:            { propertyName?: string; name?: string } | null;
  amortizationSchedule?: SchedulePeriod[];
  processedPeriods?:    ProcessedPeriod[];
};

export default function LandlordAdvancementDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [item,       setItem]       = useState<Advancement | null>(null);
  const [loading,    setLoading]    = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error,      setError]      = useState<string | null>(null);

  const load = useCallback(async (mode: 'initial' | 'refresh' = 'initial') => {
    if (mode === 'refresh') setRefreshing(true); else setLoading(true);
    try {
      const { data } = await api.get(`/landlord-advancements/${id}`);
      setItem(data?.data ?? null);
      setError(null);
    } catch (err) {
      setError(apiError(err, 'Could not load this advancement.'));
    } finally { setLoading(false); setRefreshing(false); }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  if (loading) {
    return (
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <Stack.Screen options={{ title: 'Advancement' }} />
        <MilikLoader fullscreen />
      </SafeAreaView>
    );
  }

  if (!item) {
    return (
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <Stack.Screen options={{ title: 'Advancement' }} />
        <ListErrorState message={error ?? 'Advancement not found'} onRetry={() => load()} />
      </SafeAreaView>
    );
  }

  const sc = ADVANCEMENT_STATUS_CFG[item.status] ?? ADVANCEMENT_STATUS_CFG.draft;
  const isRecoverable = item.advanceType === 'future_recoverable';
  const propName = item.property?.propertyName ?? item.property?.name ?? '';
  const schedule = item.amortizationSchedule ?? [];
  const processed = item.processedPeriods ?? [];

  return (
    <>
      <Stack.Screen options={{ title: item.referenceNo || 'Advancement' }} />
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <ScrollView
          contentContainerStyle={styles.scroll}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={Colors.primary} />}
        >
          <View style={styles.readOnlyBanner}>
            <Ionicons name="eye-outline" size={14} color={Colors.textMuted} />
            <Text style={styles.readOnlyText}>View only — manage advances on the web app</Text>
          </View>

          <View style={styles.heroCard}>
            <View style={styles.heroTop}>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={styles.title}>{item.title}</Text>
                <Text style={styles.code}>{item.referenceNo} · {ADVANCE_TYPE_LABEL[item.advanceType] ?? item.advanceType}</Text>
              </View>
              <View style={[styles.badge, { backgroundColor: sc.bg }]}>
                <Text style={[styles.badgeText, { color: sc.color }]}>{sc.label.toUpperCase()}</Text>
              </View>
            </View>
            {item.landlord?.landlordName ? <Text style={styles.meta}>{item.landlord.landlordName}{propName ? ` · ${propName}` : ''}</Text> : null}
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionTitle}>AMOUNT</Text>
            <View style={styles.row}><Text style={styles.rowLabel}>Advance Amount</Text><Text style={styles.rowValue}>{fmtKES(item.amount)}</Text></View>
            {isRecoverable ? (
              <>
                <View style={styles.row}><Text style={styles.rowLabel}>Interest Rate</Text><Text style={styles.rowValue}>{Number(item.interestRate || 0)}% ({item.interestType === 'reducing_balance' ? 'Reducing Balance' : 'Simple Flat'})</Text></View>
                <View style={styles.row}><Text style={styles.rowLabel}>Recovered (Principal + Interest)</Text><Text style={[styles.rowValue, { color: Colors.success }]}>{fmtKES(item.totalRecoveredAmount ?? 0)}</Text></View>
                <View style={styles.row}><Text style={styles.rowLabel}>Outstanding</Text><Text style={[styles.rowValue, { color: (item.balanceOutstanding ?? 0) > 0.009 ? Colors.warning : Colors.success }]}>{fmtKES(item.outstandingRecoverableAmount ?? item.balanceOutstanding ?? 0)}</Text></View>
              </>
            ) : (
              <Text style={styles.noteText}>Paid out of the landlord&apos;s current payable balance — no recovery schedule applies.</Text>
            )}
            <View style={styles.row}><Text style={styles.rowLabel}>Disbursement Date</Text><Text style={styles.rowValue}>{fmtDate(item.disbursementDate)}</Text></View>
            {isRecoverable ? (
              <>
                <View style={styles.row}><Text style={styles.rowLabel}>Recovery Start</Text><Text style={styles.rowValue}>{fmtDate(item.startDate)}</Text></View>
                <View style={styles.row}><Text style={styles.rowLabel}>Recovery End</Text><Text style={styles.rowValue}>{fmtDate(item.endDate)}</Text></View>
              </>
            ) : null}
          </View>

          {(item.narration || item.notes) ? (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>NOTES</Text>
              {item.narration ? <Text style={styles.noteText}>{item.narration}</Text> : null}
              {item.notes ? <Text style={styles.noteText}>{item.notes}</Text> : null}
            </View>
          ) : null}

          {isRecoverable && schedule.length > 0 ? (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>RECOVERY SCHEDULE</Text>
              {schedule.map((p) => (
                <View key={p.periodKey} style={styles.scheduleRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.scheduleLabel}>{p.periodLabel || p.periodKey}</Text>
                    <Text style={styles.scheduleDue}>Due {fmtDate(p.dueDate)}</Text>
                  </View>
                  <Text style={styles.scheduleAmount}>{fmtKES(p.scheduledAmount ?? 0)}</Text>
                  <Ionicons
                    name={p.processed ? 'checkmark-circle' : 'ellipse-outline'}
                    size={16}
                    color={p.processed ? Colors.success : Colors.border}
                  />
                </View>
              ))}
            </View>
          ) : null}

          {processed.length > 0 ? (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>RECOVERY HISTORY</Text>
              {processed.map((p, i) => (
                <View key={p.recoveryId || i} style={styles.historyRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.scheduleLabel}>{p.periodLabel || p.periodKey}</Text>
                    <Text style={styles.scheduleDue}>
                      {fmtDate(p.processedAt)}
                      {p.principalAmount != null ? ` · Principal ${fmtKES(p.principalAmount)}` : ''}
                      {p.interestAmount ? ` · Interest ${fmtKES(p.interestAmount)}` : ''}
                    </Text>
                  </View>
                  <Text style={styles.scheduleAmount}>{fmtKES(p.amount)}</Text>
                </View>
              ))}
            </View>
          ) : null}
        </ScrollView>
      </SafeAreaView>
    </>
  );
}

const styles = StyleSheet.create({
  safe:   { flex: 1, backgroundColor: Colors.background },
  scroll: { padding: 16, gap: 16, paddingBottom: 40 },

  readOnlyBanner: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: Colors.borderLight, borderRadius: 10,
    paddingHorizontal: 12, paddingVertical: 8,
  },
  readOnlyText: { fontSize: 12, color: Colors.textMuted, fontWeight: '600' },

  heroCard: {
    backgroundColor: Colors.white, borderRadius: 18,
    borderWidth: 1, borderColor: Colors.border, padding: 16, gap: 8,
  },
  heroTop: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  title:   { fontSize: 16, fontWeight: '800', color: Colors.text },
  code:    { fontSize: 12, color: Colors.textMuted, marginTop: 2 },
  meta:    { fontSize: 13, color: Colors.textSecondary },
  badge:   { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8 },
  badgeText: { fontSize: 10, fontWeight: '800', letterSpacing: 0.4 },

  section: {
    backgroundColor: Colors.white, borderRadius: 14,
    borderWidth: 1, borderColor: Colors.border, padding: 16, gap: 8,
  },
  sectionTitle: { fontSize: 10, fontWeight: '700', letterSpacing: 1, color: Colors.textMuted },

  row:      { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 6 },
  rowLabel: { fontSize: 13, color: Colors.textSecondary, flex: 1 },
  rowValue: { fontSize: 13, fontWeight: '700', color: Colors.text, textAlign: 'right' },
  noteText: { fontSize: 13, color: Colors.text, lineHeight: 19 },

  scheduleRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: Colors.borderLight,
  },
  historyRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: Colors.borderLight,
  },
  scheduleLabel: { fontSize: 13, fontWeight: '600', color: Colors.text },
  scheduleDue:   { fontSize: 11, color: Colors.textMuted, marginTop: 1 },
  scheduleAmount:{ fontSize: 13, fontWeight: '700', color: Colors.text },
});
