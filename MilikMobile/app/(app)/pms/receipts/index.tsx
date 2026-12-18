import { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, FlatList, Pressable, RefreshControl } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter, useLocalSearchParams } from 'expo-router';
import api from '../../../../services/api';
import { getPropertyChoices } from '../../../../services/lookups';
import MilikLoader from '../../../../components/ui/MilikLoader';
import DropdownFilter from '../../../../components/ui/DropdownFilter';
import {
  Screen, SearchBar, FilterTabs, Segmented, ListRow, RowSeparator, EmptyState, ErrorState, LoadingFooter, Fab, listStyles, theme,
  longList,
} from '../../../../components/milik';
import type { Tone } from '../../../../components/milik';
import { usePagedList, useDebounced, Page } from '../../../../hooks/usePagedList';
import { fmtMoney, fmtDate } from '../../../../utils/pmsFormat';
import { Period, periodRange, PAYMENT_METHOD_LABEL, rowsOf } from '../../../../utils/pmsBilling';
import { useTerms, lower } from '../../../../utils/terms';

type Receipt = {
  _id:              string;
  receiptNumber?:   string;
  referenceNumber?: string;
  paymentDate?:     string;
  amount:           number;
  paymentType?:     string;
  paymentMethod?:   string;
  isConfirmed?:     boolean;
  isReversed?:      boolean;
  isCancelled?:     boolean;
  postingStatus?:   string;
  tenant?:          { _id?: string; name?: string } | null;
  unit?:            { unitNumber?: string; property?: { propertyName?: string; name?: string } | null } | null;
  allocationSummary?: { unapplied?: number };
};

// Server statuses: active (default) | confirmed | pending | failed | reversed
type StatusFilter = 'active' | 'confirmed' | 'pending' | 'reversed';

const STATUS_TABS: { key: StatusFilter; label: string }[] = [
  { key: 'active',    label: 'All'       },
  { key: 'confirmed', label: 'Confirmed' },
  { key: 'pending',   label: 'Pending'   },
  { key: 'reversed',  label: 'Reversed'  },
];

const PERIOD_TABS: { key: Period; label: string }[] = [
  { key: '1M',  label: '1 mo'      },
  { key: '3M',  label: '3 mo'      },
  { key: '6M',  label: '6 mo'      },
  { key: '1Y',  label: 'This year' },
  { key: 'All', label: 'All'       },
];

const TYPE_LABEL: Record<string, string> = {
  rent: 'Rent', deposit: 'Deposit', utility: 'Utility', late_fee: 'Late Penalty', other: 'Other',
};

const resolveStatus = (r: Receipt): { label: string; tone: Tone } => {
  if (r.isReversed || r.isCancelled)   return { label: 'Reversed',  tone: 'neutral' };
  if (r.postingStatus === 'failed')    return { label: 'Failed',    tone: 'danger'  };
  if (r.isConfirmed)                   return { label: 'Confirmed', tone: 'success' };
  return                                      { label: 'Pending',   tone: 'warning' };
};

const LIMIT = 30;

export default function ReceiptsScreen() {
  const T = useTerms();
  const router = useRouter();
  const { tenant: tenantParam, tenantName: tenantNameParam } =
    useLocalSearchParams<{ tenant?: string; tenantName?: string }>();

  const [tenantId, setTenantId] = useState(tenantParam ?? '');
  const [search,   setSearch]   = useState('');
  const [filter,   setFilter]   = useState<StatusFilter>('active');
  const [period,   setPeriod]   = useState<Period>('3M');
  const q = useDebounced(search.trim(), 400);

  const [properties,   setProperties]   = useState<{ key: string; label: string }[]>([]);
  const [propId,       setPropId]       = useState('');

  useEffect(() => {
    getPropertyChoices()
      .then((rows) =>
        setProperties(rows.map((p: { _id: string; propertyName?: string }) => ({
          key: p._id, label: p.propertyName ?? '',
        })))
      )
      .catch(() => {});
  }, []);
  const propertyOptions = useMemo(() => [{ key: '', label: 'All properties' }, ...properties], [properties]);

  const fetchPage = useCallback(async (page: number): Promise<Page<Receipt>> => {
    const params: Record<string, string | number> = { page, limit: LIMIT, status: filter };
    if (tenantId) params.tenant = tenantId;
    if (propId)   params.property = propId;
    const { from, to } = periodRange(period);   // receipts API takes from / to
    if (from) params.from = from;
    if (to)   params.to   = to;
    if (q)    params.search = q;                 // receipt no., reference, description, tenant (name, code, phone) or unit

    const { data } = await api.get('/rent-payments', { params });
    const items = rowsOf<Receipt>(data);
    const totalPages = Number(data?.pagination?.totalPages ?? 1);
    return { items, hasMore: page < totalPages };
  }, [filter, period, q, tenantId, propId]);

  const { items: receipts, loading, refreshing, loadingMore, error, refresh, retry, loadMore } =
    usePagedList<Receipt>(fetchPage, `${filter}|${period}|${q}|${tenantId}|${propId}`, 'pms/receipts');

  const renderItem = ({ item }: { item: Receipt }) => {
    const sc         = resolveStatus(item);
    const unapplied  = Number(item.allocationSummary?.unapplied ?? 0);
    const propName   = item.unit?.property?.propertyName ?? item.unit?.property?.name ?? '';
    const isReversed = !!(item.isReversed || item.isCancelled);
    const method     = PAYMENT_METHOD_LABEL[item.paymentMethod ?? ''];
    const typeLabel  = TYPE_LABEL[item.paymentType ?? ''] ?? '';

    return (
      <ListRow
        overline={item.receiptNumber || item.referenceNumber || '—'}
        title={item.tenant?.name ?? 'Unknown tenant'}
        subtitle={[item.unit?.unitNumber, propName, typeLabel, method].filter(Boolean).join(' · ')}
        meta={[fmtDate(item.paymentDate), !isReversed && unapplied > 0.009 ? `Unallocated ${fmtMoney(unapplied)}` : null].filter(Boolean).join(' · ')}
        amount={`KES ${fmtMoney(item.amount)}`}
        amountTone={isReversed ? 'neutral' : 'success'}
        statusLabel={sc.label}
        statusTone={sc.tone}
        onPress={() => router.push(`/pms/receipts/${item._id}` as any)}
      />
    );
  };

  const filtered = !!(q || filter !== 'active' || propId || tenantId);

  return (
    <Screen>
      <SearchBar
        value={search}
        onChangeText={setSearch}
        placeholder={`${T.receipt} no., reference, ${lower(T.tenant)} or ${lower(T.unit)}`}
        right={!tenantId && properties.length > 0 ? (
          // Property filter (hidden once scoped to one tenant)
          <DropdownFilter title={T.property} value={propId} options={propertyOptions} onChange={setPropId} style={styles.propFilter} />
        ) : null}
      />

      {/* Single-tenant scope (coming from a tenant profile) */}
      {tenantId ? (
        <View style={styles.scopeBar}>
          <Ionicons name="person-outline" size={14} color={theme.color.primary} />
          <Text style={styles.scopeText} numberOfLines={1}>{tenantNameParam || 'Selected tenant'}</Text>
          <Pressable onPress={() => setTenantId('')} hitSlop={10} accessibilityLabel="Show all tenants">
            <Ionicons name="close-circle" size={17} color={theme.color.textFaint} />
          </Pressable>
        </View>
      ) : null}

      <FilterTabs items={STATUS_TABS} value={filter} onChange={k => setFilter(k as StatusFilter)} />
      <Segmented items={PERIOD_TABS} value={period} onChange={setPeriod} icon="calendar-outline" />

      {loading ? (
        <MilikLoader fullscreen />
      ) : (
        <FlatList
          data={receipts}
          keyExtractor={item => item._id}
          renderItem={renderItem}
          ItemSeparatorComponent={RowSeparator}
          contentContainerStyle={listStyles.content}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={theme.color.primary} />}
          {...longList}
          onEndReached={loadMore}
          onEndReachedThreshold={0.3}
          ListEmptyComponent={
            error
              ? <ErrorState message={error} onRetry={retry} />
              : <EmptyState icon="cash-outline" title="No receipts found" message={filtered ? 'Nothing matches this search or filter.' : 'Payments you record will appear here.'} />
          }
          ListFooterComponent={<LoadingFooter visible={loadingMore} />}
        />
      )}

      <Fab
        label="Record payment"
        onPress={() => router.push(
          (tenantId
            ? `/pms/receipts/new?tenant=${tenantId}&tenantName=${encodeURIComponent(tenantNameParam ?? '')}`
            : '/pms/receipts/new') as any
        )}
      />
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  propFilter: { maxWidth: 140, height: 40 },
  scopeBar: {
    flexDirection: 'row', alignItems: 'center', gap: space.sm,
    paddingHorizontal: space.lg, paddingVertical: space.sm, backgroundColor: color.surface,
  },
  scopeText: { flex: 1, fontSize: 13, fontWeight: '600', color: color.primary },
});
