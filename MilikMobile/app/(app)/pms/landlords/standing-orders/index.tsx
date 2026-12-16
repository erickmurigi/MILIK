import { useCallback, useState } from 'react';
import { View, Text, StyleSheet, FlatList, Pressable, RefreshControl } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams, Stack } from 'expo-router';
import api from '../../../../../services/api';
import MilikLoader from '../../../../../components/ui/MilikLoader';
import {
  Screen, FilterTabs, StatusPill, RowSeparator, EmptyState, ErrorState, LoadingFooter, listStyles, theme, tones,
  longList,
} from '../../../../../components/milik';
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
    usePagedList<StandingOrder>(fetchPage, `${landlordParam ?? ''}|${status}`, 'pms/landlords/standing-orders');

  const renderItem = ({ item }: { item: StandingOrder }) => {
    const sc = STANDING_ORDER_STATUS_CFG[item.status] ?? STANDING_ORDER_STATUS_CFG.draft;
    const propName = item.property?.propertyName ?? item.property?.name ?? '';
    const expanded = expandedId === item._id;
    const schedule = item.fullSchedule ?? [];
    const history = (item.processedPeriods ?? []).filter(p => !p.isCancelled);

    return (
      <View style={styles.item}>
        <Pressable
          onPress={() => setExpandedId(expanded ? null : item._id)}
          style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
          accessibilityRole="button"
          accessibilityState={{ expanded }}
        >
          <View style={styles.rowMain}>
            <Text style={styles.overline} numberOfLines={1}>{item.standingOrderNo || item.referenceNo}</Text>
            <Text style={styles.title} numberOfLines={1}>{item.title}</Text>
            <Text style={styles.sub} numberOfLines={1}>
              {[
                FREQUENCY_LABEL[item.frequency] ?? item.frequency,
                !landlordParam ? item.landlord?.landlordName : null,
                propName,
              ].filter(Boolean).join(' · ')}
            </Text>
            {item.nextRunDate ? <Text style={styles.meta}>Next run {fmtDate(item.nextRunDate)}</Text> : null}
          </View>
          <View style={styles.rowRight}>
            <Text style={styles.amount}>{fmtKES(item.amount)}</Text>
            <StatusPill label={sc.label} tone={sc.tone} size="sm" />
          </View>
          <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={15} color={theme.color.textFaint} />
        </Pressable>

        {expanded ? (
          <View style={styles.expanded}>
            {history.length > 0 ? (
              <>
                <Text style={styles.expandedTitle}>Run history</Text>
                {history.map((run, i) => (
                  <View key={run.id || i} style={styles.lineRow}>
                    <Text style={styles.lineLabel}>{run.periodLabel || run.periodKey}</Text>
                    <Text style={styles.lineAmount}>{fmtKES(run.amount)}</Text>
                  </View>
                ))}
              </>
            ) : null}
            {schedule.length > 0 ? (
              <>
                <Text style={[styles.expandedTitle, history.length > 0 && { marginTop: theme.space.md }]}>Schedule</Text>
                {schedule.map((p) => (
                  <View key={p.periodKey} style={styles.lineRow}>
                    <Text style={styles.lineLabel}>{p.periodLabel || p.periodKey}{p.dueDate ? ` · ${fmtDate(p.dueDate)}` : ''}</Text>
                    <Ionicons
                      name={p.processed ? 'checkmark-circle' : 'ellipse-outline'}
                      size={15}
                      color={p.processed ? tones.success.fg : theme.color.textFaint}
                      accessibilityLabel={p.processed ? 'Run' : 'Not yet run'}
                    />
                  </View>
                ))}
              </>
            ) : null}
            {schedule.length === 0 && history.length === 0 ? (
              <Text style={styles.noData}>No schedule data available</Text>
            ) : null}
          </View>
        ) : null}
      </View>
    );
  };

  return (
    <>
      <Stack.Screen options={{ title: 'Standing Orders' }} />
      <Screen>
        <FilterTabs items={STATUS_TABS} value={status} onChange={k => setStatus(k as typeof STATUS_TABS[number]['key'])} />

        {loading ? (
          <MilikLoader fullscreen />
        ) : (
          <FlatList
            data={items}
            keyExtractor={o => o._id}
            renderItem={renderItem}
            extraData={expandedId}
            ItemSeparatorComponent={RowSeparator}
            contentContainerStyle={listStyles.contentNoFab}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={theme.color.primary} />}
            {...longList}
            onEndReached={loadMore}
            onEndReachedThreshold={0.3}
            ListEmptyComponent={
              error
                ? <ErrorState message={error} onRetry={retry} />
                : <EmptyState icon="repeat-outline" title="No standing orders" message={status !== 'all' ? 'Nothing with this status.' : 'Standing orders are set up on the web app and show here.'} />
            }
            ListFooterComponent={<LoadingFooter visible={loadingMore} />}
          />
        )}
      </Screen>
    </>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  item:       { backgroundColor: color.surface },
  row:        { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: 11, minHeight: 56 },
  rowPressed: { backgroundColor: color.pressed },
  rowMain:    { flex: 1, minWidth: 0, gap: 1 },
  overline:   { fontSize: 10.5, fontWeight: '700', color: color.textFaint, letterSpacing: 0.4 },
  title:      { fontSize: 14.5, fontWeight: '600', color: color.text },
  sub:        { fontSize: 12.5, color: color.textMuted },
  meta:       { fontSize: 11.5, color: color.textFaint, marginTop: 1 },
  rowRight:   { alignItems: 'flex-end', gap: 5 },
  amount:     { fontSize: 14.5, fontWeight: '800', color: color.text, fontVariant: ['tabular-nums'] },

  expanded:      { marginHorizontal: space.lg, marginBottom: space.md, padding: space.md, backgroundColor: color.surfaceAlt, borderRadius: theme.radius.sm, borderWidth: StyleSheet.hairlineWidth, borderColor: color.border },
  expandedTitle: { ...theme.type.overline, marginBottom: 4 },
  lineRow:       { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.sm, paddingVertical: 7, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.divider },
  lineLabel:     { fontSize: 12.5, color: color.text, flex: 1 },
  lineAmount:    { fontSize: 12.5, fontWeight: '700', color: color.text, fontVariant: ['tabular-nums'] },
  noData:        { fontSize: 12.5, color: color.textMuted },
});
