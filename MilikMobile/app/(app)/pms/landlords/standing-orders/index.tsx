import { useCallback, useState } from 'react';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity, ActivityIndicator, RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, Stack } from 'expo-router';
import { Colors } from '../../../../../constants/colors';
import api from '../../../../../services/api';
import MilikLoader from '../../../../../components/ui/MilikLoader';
import ListErrorState from '../../../../../components/ui/ListErrorState';
import { usePagedList, Page } from '../../../../../hooks/usePagedList';
import { fmtKES, fmtDate } from '../../../../../utils/pmsFormat';
import { STANDING_ORDER_STATUS_CFG } from '../../../../../constants/landlordAdvancement';

type SchedulePeriod = { periodKey: string; periodLabel?: string | null; dueDate?: string | null; processed?: unknown; isEligible?: boolean };
type ProcessedRun = { id?: string; periodKey: string; periodLabel?: string | null; runDate?: string | null; amount: number; isCancelled?: boolean };

type StandingOrder = {
  _id:            string;
  title:          string;
  referenceNo:    string;
  standingOrderNo?: string;
  amount:         number;
  frequency:      string;
  status:         string; // real stored field — a DB-level filter, unlike advancements
  nextRunDate?:   string | null;
  totalRuns?:     number;
  totalProcessedAmount?: number;
  landlord?:      { landlordName?: string } | null;
  property?:      { propertyName?: string; name?: string } | null;
  fullSchedule?:  SchedulePeriod[];
  processedPeriods?: ProcessedRun[];
};

const STATUS_TABS = [
  { key: 'all',     label: 'All'     },
  { key: 'active',  label: 'Active'  },
  { key: 'paused',  label: 'Paused'  },
  { key: 'draft',   label: 'Draft'   },
  { key: 'stopped', label: 'Stopped' },
] as const;

const FREQUENCY_LABEL: Record<string, string> = {
  weekly: 'Weekly', monthly: 'Monthly', quarterly: 'Quarterly',
  semi_annually: 'Semi-annually', annually: 'Annually', yearly: 'Yearly', custom: 'Custom',
};

const LIMIT = 30;

export default function LandlordStandingOrdersScreen() {
  const { landlord: landlordParam } = useLocalSearchParams<{ landlord?: string }>();
  const [status, setStatus] = useState<typeof STATUS_TABS[number]['key']>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const fetchPage = useCallback(async (page: number): Promise<Page<StandingOrder>> => {
    const params: Record<string, string | number> = { page, limit: LIMIT };
    if (landlordParam) params.landlord = landlordParam;
    if (status !== 'all') params.status = status; // real DB filter for this endpoint
    const { data } = await api.get('/landlord-standing-orders', { params });
    const items: StandingOrder[] = Array.isArray(data?.data) ? data.data : [];
    return { items, hasMore: page < Number(data?.pages ?? 0) };
  }, [landlordParam, status]);

  const { items, loading, refreshing, loadingMore, error, refresh, retry, loadMore } =
    usePagedList<StandingOrder>(fetchPage, `${landlordParam ?? ''}|${status}`);

  const renderItem = ({ item }: { item: StandingOrder }) => {
    const sc = STANDING_ORDER_STATUS_CFG[item.status] ?? STANDING_ORDER_STATUS_CFG.draft;
    const propName = item.property?.propertyName ?? item.property?.name ?? '';
    const expanded = expandedId === item._id;
    const schedule = item.fullSchedule ?? [];
    const history = (item.processedPeriods ?? []).filter(p => !p.isCancelled);

    return (
      <View style={styles.card}>
        <TouchableOpacity activeOpacity={0.75} onPress={() => setExpandedId(expanded ? null : item._id)}>
          <View style={styles.cardTop}>
            <Text style={styles.title} numberOfLines={1}>{item.title}</Text>
            <View style={[styles.badge, { backgroundColor: sc.bg }]}>
              <Text style={[styles.badgeText, { color: sc.color }]}>{sc.label.toUpperCase()}</Text>
            </View>
          </View>
          <Text style={styles.meta} numberOfLines={1}>
            {item.standingOrderNo || item.referenceNo} · {FREQUENCY_LABEL[item.frequency] ?? item.frequency}
            {!landlordParam && item.landlord?.landlordName ? ` · ${item.landlord.landlordName}` : ''}
            {propName ? ` · ${propName}` : ''}
          </Text>
          <View style={styles.cardBottom}>
            <Text style={styles.amount}>{fmtKES(item.amount)}</Text>
            {item.nextRunDate ? <Text style={styles.nextRun}>Next: {fmtDate(item.nextRunDate)}</Text> : null}
            <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={Colors.textMuted} />
          </View>
        </TouchableOpacity>

        {expanded ? (
          <View style={styles.expandedWrap}>
            {history.length > 0 ? (
              <>
                <Text style={styles.expandedTitle}>RUN HISTORY</Text>
                {history.map((run, i) => (
                  <View key={run.id || i} style={styles.scheduleRow}>
                    <Text style={styles.scheduleLabel}>{run.periodLabel || run.periodKey}</Text>
                    <Text style={styles.scheduleAmount}>{fmtKES(run.amount)}</Text>
                  </View>
                ))}
              </>
            ) : null}
            {schedule.length > 0 ? (
              <>
                <Text style={[styles.expandedTitle, { marginTop: history.length > 0 ? 10 : 0 }]}>SCHEDULE</Text>
                {schedule.map((p) => (
                  <View key={p.periodKey} style={styles.scheduleRow}>
                    <Text style={styles.scheduleLabel}>{p.periodLabel || p.periodKey}{p.dueDate ? ` · ${fmtDate(p.dueDate)}` : ''}</Text>
                    <Ionicons
                      name={p.processed ? 'checkmark-circle' : 'ellipse-outline'}
                      size={15}
                      color={p.processed ? Colors.success : Colors.border}
                    />
                  </View>
                ))}
              </>
            ) : null}
            {schedule.length === 0 && history.length === 0 ? (
              <Text style={styles.noDataText}>No schedule data available</Text>
            ) : null}
          </View>
        ) : null}
      </View>
    );
  };

  return (
    <>
      <Stack.Screen options={{ title: 'Standing Orders' }} />
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <View style={styles.tabsRow}>
          {STATUS_TABS.map(t => (
            <TouchableOpacity
              key={t.key}
              style={[styles.tab, status === t.key && styles.tabActive]}
              onPress={() => setStatus(t.key)}
            >
              <Text style={[styles.tabText, status === t.key && styles.tabTextActive]}>{t.label}</Text>
            </TouchableOpacity>
          ))}
        </View>

        {loading ? (
          <MilikLoader fullscreen />
        ) : (
          <FlatList
            data={items}
            keyExtractor={o => o._id}
            renderItem={renderItem}
            contentContainerStyle={styles.list}
            ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={Colors.primary} />}
            onEndReached={loadMore}
            onEndReachedThreshold={0.3}
            ListEmptyComponent={
              error ? (
                <ListErrorState message={error} onRetry={retry} />
              ) : (
                <View style={styles.centered}>
                  <Ionicons name="repeat-outline" size={48} color={Colors.border} />
                  <Text style={styles.emptyText}>No standing orders found</Text>
                </View>
              )
            }
            ListFooterComponent={
              loadingMore ? (
                <View style={{ padding: 20, alignItems: 'center' }}>
                  <ActivityIndicator size="small" color={Colors.primary} />
                </View>
              ) : null
            }
          />
        )}
      </SafeAreaView>
    </>
  );
}

const styles = StyleSheet.create({
  safe:      { flex: 1, backgroundColor: Colors.background },
  centered:  { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, paddingTop: 60 },
  emptyText: { fontSize: 15, color: Colors.textMuted },
  list:      { padding: 16, paddingBottom: 32 },

  tabsRow: { flexDirection: 'row', flexGrow: 0, paddingHorizontal: 16, paddingTop: 12, gap: 8 },
  tab: {
    paddingHorizontal: 12, paddingVertical: 7,
    borderRadius: 20, backgroundColor: Colors.white,
    borderWidth: 1, borderColor: Colors.border,
  },
  tabActive:     { backgroundColor: Colors.primary, borderColor: Colors.primary },
  tabText:       { fontSize: 12, fontWeight: '600', color: Colors.textSecondary },
  tabTextActive: { color: Colors.white },

  card: {
    backgroundColor: Colors.white, borderRadius: 14,
    borderWidth: 1, borderColor: Colors.border, padding: 14,
  },
  cardTop:  { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  title:    { fontSize: 14, fontWeight: '700', color: Colors.text, flex: 1 },
  badge:    { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 7 },
  badgeText:{ fontSize: 9, fontWeight: '800', letterSpacing: 0.3 },
  meta:     { fontSize: 12, color: Colors.textMuted, marginTop: 4 },

  cardBottom: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 6 },
  amount:     { fontSize: 15, fontWeight: '800', color: Colors.text, flex: 1 },
  nextRun:    { fontSize: 12, color: Colors.textMuted },

  expandedWrap: { marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: Colors.borderLight },
  expandedTitle:{ fontSize: 10, fontWeight: '700', letterSpacing: 1, color: Colors.textMuted, marginBottom: 6 },
  scheduleRow: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: Colors.borderLight,
  },
  scheduleLabel: { fontSize: 12, color: Colors.text, flex: 1 },
  scheduleAmount:{ fontSize: 12, fontWeight: '700', color: Colors.text },
  noDataText:    { fontSize: 12, color: Colors.textMuted },
});
