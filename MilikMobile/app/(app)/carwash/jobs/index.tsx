import { useCallback, useMemo, useState } from 'react';
import { View, Text, StyleSheet, FlatList, RefreshControl, ActivityIndicator } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import MilikLoader from '../../../../components/ui/MilikLoader';
import DropdownFilter from '../../../../components/ui/DropdownFilter';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  Screen, SearchBar, ListRow, RowSeparator, EmptyState, ErrorState, LoadingFooter, Fab, Button, listStyles, theme,
  longList,
} from '../../../../components/milik';
import { useDebounced, usePmsList, useReloadOnFocus } from '../../../../hooks/usePmsList';
import { fmtDate, fmtKES, todayISO } from '../../../../utils/pmsFormat';
import {
  JOB_STATUS_STYLE, PAY_STATUS_STYLE, RANGE_CHIPS, cwMessage, fmtTime, jobNet, jobStatusLabel, listOf, paginationOf,
  rangeParams, type Range,
} from '../../../../utils/carwash';

type Job = {
  _id:          string;
  jobNumber?:   string;
  jobType?:     string;
  plateNumber?: string;
  itemDescription?: string;
  vehicleType?: string;
  serviceName?: string;
  status:       string;
  price:        number;
  discountAmount?: number;
  paymentStatus?: string;
  createdAt:    string;
  customerName?: string;
  phone?:       string;
  serviceLines?: { serviceName?: string }[];
  assignedStaff?: { name?: string }[];
};

const STATUS_TABS = [
  { key: '',          label: 'All'       },
  { key: 'waiting',   label: 'Waiting'   },
  { key: 'washing',   label: 'Washing'   },
  { key: 'drying',    label: 'Drying'    },
  { key: 'ready',     label: 'Ready'     },
  { key: 'done',      label: 'Done'      },
  { key: 'cancelled', label: 'Cancelled' },
] as const;

const PAY_TABS = [
  { key: '',        label: 'Any payment' },
  { key: 'unpaid',  label: 'Unpaid'      },
  { key: 'partial', label: 'Partial'     },
  { key: 'paid',    label: 'Paid'        },
] as const;

const VALID_STATUS = new Set(STATUS_TABS.map(t => t.key));

const parse = (data: any) => {
  const p = paginationOf(data);
  return { rows: listOf<Job>(data, 'jobs'), pages: p.pages, total: p.total };
};

export default function CarWashJobsScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ status?: string; date?: string }>();

  // The dashboard hands over a stage and the day it was looking at.
  const dayFromDashboard = /^\d{4}-\d{2}-\d{2}$/.test(String(params.date || '')) && params.date !== todayISO() ? String(params.date) : '';
  const [statusFilter, setStatusFilter] = useState(VALID_STATUS.has(params.status as any) ? String(params.status) : '');
  const [payFilter,    setPayFilter]    = useState('');
  const [range,        setRange]        = useState<Range | 'day'>(dayFromDashboard ? 'day' : 'today');
  const [search,       setSearch]       = useState('');
  const debouncedSearch = useDebounced(search.trim(), 400);

  const dateParams = range === 'day' ? { date: dayFromDashboard } : rangeParams(range);
  const listParams = useMemo(() => ({
    status:        statusFilter || undefined,
    paymentStatus: payFilter    || undefined,
    search:        debouncedSearch || undefined,
    ...dateParams,
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [statusFilter, payFilter, debouncedSearch, range, dayFromDashboard]);

  const list = usePmsList<Job>({ path: '/carwash/jobs', params: listParams, limit: 30, parse });
  useReloadOnFocus(list.reload);

  const clearFilters = useCallback(() => {
    setStatusFilter(''); setPayFilter(''); setSearch(''); setRange('all');
  }, []);
  const filtered = !!(statusFilter || payFilter || debouncedSearch || range !== 'all');

  const renderItem = useCallback(({ item }: { item: Job }) => {
    const sc       = JOB_STATUS_STYLE[item.status] ?? JOB_STATUS_STYLE.cancelled;
    const ps       = PAY_STATUS_STYLE[item.paymentStatus ?? 'unpaid'] ?? PAY_STATUS_STYLE.unpaid;
    const isCarpet = item.jobType === 'carpet';
    const svcNames = (item.serviceLines ?? []).map(s => s.serviceName).filter(Boolean);
    const svcText  = svcNames.length ? svcNames.join(' · ') : (item.serviceName || item.vehicleType || '');
    const who      = (isCarpet ? item.itemDescription : '') || item.customerName || 'Walk-in';
    const discounted = Number(item.discountAmount) > 0;
    return (
      <ListRow
        overline={item.jobNumber ? `#${item.jobNumber.replace(/^CW-/, '')}` : undefined}
        title={`${isCarpet ? 'Carpet' : (item.plateNumber || '—')} · ${who}`}
        subtitle={svcText ? `${svcNames.length > 1 ? `${svcNames.length} services · ` : ''}${svcText}` : null}
        meta={`${fmtDate(item.createdAt)}, ${fmtTime(item.createdAt)}${item.status !== 'cancelled' ? ` · ${ps.label}` : ''}${discounted ? ` · was ${fmtKES(item.price)}` : ''}`}
        amount={fmtKES(jobNet(item))}
        statusLabel={jobStatusLabel(item.status, item.jobType)}
        statusTone={sc.tone}
        onPress={() => router.push(`/carwash/jobs/${item._id}` as any)}
      />
    );
  }, [router]);

  return (
    <Screen>
      <SearchBar
        value={search}
        onChangeText={setSearch}
        placeholder="Plate, customer, phone or job #"
        right={list.loading && !list.refreshing ? <ActivityIndicator size="small" color={theme.color.primary} /> : undefined}
      />

      <View style={styles.filters}>
        <DropdownFilter
          title="Date range"
          value={range}
          options={dayFromDashboard ? [{ key: 'day', label: fmtDate(dayFromDashboard) }, ...RANGE_CHIPS] : RANGE_CHIPS}
          onChange={k => setRange(k as Range | 'day')}
          style={{ flex: 1 }}
        />
        <DropdownFilter
          title="Status"
          value={statusFilter}
          options={STATUS_TABS as unknown as { key: string; label: string }[]}
          onChange={setStatusFilter}
          style={{ flex: 1 }}
        />
        <DropdownFilter
          title="Payment"
          value={payFilter}
          options={PAY_TABS as unknown as { key: string; label: string }[]}
          onChange={setPayFilter}
          style={{ flex: 1 }}
        />
      </View>

      {list.loading ? (
        <MilikLoader fullscreen />
      ) : list.error && list.items.length === 0 ? (
        <ErrorState message={cwMessage(list.error)} onRetry={list.retry} />
      ) : (
        <FlatList
          data={list.items}
          keyExtractor={j => j._id}
          renderItem={renderItem}
          ItemSeparatorComponent={RowSeparator}
          contentContainerStyle={listStyles.content}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={theme.color.primary} />}
          {...longList}
          onEndReached={list.loadMore}
          onEndReachedThreshold={0.3}
          ListHeaderComponent={
            <>
              {list.error ? <ErrorBanner message={cwMessage(list.error)} onRetry={list.refresh} /> : null}
              {list.items.length > 0 ? (
                <Text style={styles.count}>{list.total} job{list.total === 1 ? '' : 's'}</Text>
              ) : null}
            </>
          }
          ListEmptyComponent={
            <EmptyState
              icon="car-outline"
              title={filtered ? 'No matching jobs' : 'No jobs yet'}
              message={filtered ? 'No jobs match these filters.' : 'Jobs you book will appear here.'}
              action={filtered ? <Button title="Show all jobs" variant="outline" compact onPress={clearFilters} /> : undefined}
            />
          }
          ListFooterComponent={<LoadingFooter visible={list.loadingMore} />}
        />
      )}

      <Fab label="New job" onPress={() => router.push('/carwash/jobs/new' as any)} />
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  filters: { flexDirection: 'row', gap: space.sm, paddingHorizontal: space.lg, paddingBottom: space.md, backgroundColor: color.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border },
  count:   { ...theme.type.overline, paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.sm },
});
