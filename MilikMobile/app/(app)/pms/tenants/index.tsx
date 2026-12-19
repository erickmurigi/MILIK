import { useState, useCallback, useEffect, useMemo } from 'react';
import { View, Text, StyleSheet, FlatList, ActivityIndicator, RefreshControl } from 'react-native';
import { useRouter, useLocalSearchParams, Stack } from 'expo-router';
import api from '../../../../services/api';
import { getActivePropertyChoices } from '../../../../services/lookups';
import MilikLoader from '../../../../components/ui/MilikLoader';
import DropdownFilter from '../../../../components/ui/DropdownFilter';
import {
  Screen, SearchBar, FilterTabs, StatStrip, ListRow, RowSeparator, EmptyState, ErrorState, LoadingFooter, Fab, listStyles, theme,
  longList,
} from '../../../../components/milik';
import type { Tone } from '../../../../components/milik';
import { usePagedList, useDebounced, Page } from '../../../../hooks/usePagedList';
import { fmtMoney, fmtKES } from '../../../../utils/pmsFormat';
import { useTerms, lower } from '../../../../utils/terms';
import { hasCompanyPermission } from '../../../../utils/permissions';
import { useSelector } from 'react-redux';
import type { RootState } from '../../../../redux/store';

type Tenant = {
  _id:         string;
  name?:       string;
  phone?:      string;
  tenantCode?: string;
  status?:     string;
  balance?:    number;
  unit?:       { unitNumber?: string; property?: { propertyName?: string } } | null;
};

type Property = { _id: string; propertyName: string };

type CollectionSummary = { invoiced: number; collected: number; arrears: number };

// Server tenant status is computed: active | inactive | evicted | terminated.
const STATUS_TONE: Record<string, Tone> = {
  active:     'success',
  inactive:   'warning',
  evicted:    'danger',
  terminated: 'neutral',
};

// "with_balance" = active tenants with an outstanding (positive) balance. The server has no
// "overdue" tenant status; it filters by balance instead (hasBalance=true).
const FILTER_TABS = [
  { key: 'all',          label: 'All'          },
  { key: 'active',       label: 'Active'       },
  { key: 'with_balance', label: 'With balance' },
  { key: 'terminated',   label: 'Past'         },
] as const;
type FilterKey = typeof FILTER_TABS[number]['key'];

const LIMIT = 30;

export default function TenantSearchScreen() {
  const T = useTerms();
  const router = useRouter();
  const { user, company } = useSelector((st: RootState) => st.auth);
  const canCreate = hasCompanyPermission(user, company, 'tenants', 'create', 'propertyManagement');
  const { property: propertyParam, propertyName: propertyNameParam } =
    useLocalSearchParams<{ property?: string; propertyName?: string }>();

  const [query,          setQuery]          = useState('');
  const [statusFilter,   setStatusFilter]   = useState<FilterKey>(propertyParam ? 'all' : 'active');
  const [propertyFilter, setPropertyFilter] = useState(propertyParam ?? '');
  const [properties,     setProperties]     = useState<Property[]>([]);
  const [propSummary,    setPropSummary]    = useState<CollectionSummary | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const q = useDebounced(query.trim(), 400);

  // Load properties once for the property filter
  useEffect(() => {
    getActivePropertyChoices()
      .then(setProperties)
      .catch(() => {});
  }, []);

  // This-month invoiced/collected + total arrears for whichever single property is
  // selected — gives a quick operational read without opening each tenant.
  useEffect(() => {
    if (!propertyFilter) { setPropSummary(null); return; }
    let cancelled = false;
    setSummaryLoading(true);
    api.get(`/properties/collection-summary/${propertyFilter}`)
      .then(({ data }) => { if (!cancelled) setPropSummary(data?.data ?? null); })
      .catch(() => { if (!cancelled) setPropSummary(null); })
      .finally(() => { if (!cancelled) setSummaryLoading(false); });
    return () => { cancelled = true; };
  }, [propertyFilter]);

  const fetchPage = useCallback(async (page: number): Promise<Page<Tenant>> => {
    const params: Record<string, string | number> = { page, limit: LIMIT };
    if (q) params.search = q;
    if (statusFilter === 'active' || statusFilter === 'terminated') params.status = statusFilter;
    if (statusFilter === 'with_balance') { params.status = 'active'; params.hasBalance = 'true'; }
    if (propertyFilter) params.property = propertyFilter;

    const { data } = await api.get('/tenants', { params });
    const items: Tenant[] = Array.isArray(data?.data) ? data.data : [];
    return { items, hasMore: page < Number(data?.pages ?? 0) };
  }, [q, statusFilter, propertyFilter]);

  const { items: results, loading, refreshing, loadingMore, error, refresh, retry, loadMore } =
    usePagedList<Tenant>(fetchPage, `${q}|${statusFilter}|${propertyFilter}`, 'pms/tenants');

  // Property options; a property passed in from another screen stays selectable even if it
  // is not in the active list.
  const propertyOptions = useMemo(() => {
    const opts = [{ key: '', label: 'All properties' }, ...properties.map(p => ({ key: p._id, label: p.propertyName }))];
    if (propertyParam && propertyNameParam && !properties.some(p => p._id === propertyParam)) {
      opts.push({ key: propertyParam, label: propertyNameParam });
    }
    return opts;
  }, [properties, propertyParam, propertyNameParam]);

  const renderItem = ({ item }: { item: Tenant }) => {
    const unit     = item.unit?.unitNumber || '—';
    const property = item.unit?.property?.propertyName || '';
    const bal      = Number(item.balance || 0);
    const owes     = bal > 0.009;
    const credit   = bal < -0.009;
    const status   = item.status || '';

    return (
      <ListRow
        title={item.name || 'Unnamed tenant'}
        subtitle={[unit, property, item.phone].filter(Boolean).join(' · ')}
        amount={owes ? fmtKES(bal) : credit ? `CR ${fmtMoney(-bal)}` : 'Settled'}
        amountTone={owes ? 'danger' : 'success'}
        status={status && status !== 'active' ? status : null}
        statusTone={STATUS_TONE[status]}
        onPress={() => router.push(`/pms/tenants/${item._id}` as any)}
      />
    );
  };

  const filtered = !!(q || statusFilter !== 'all' || propertyFilter);

  return (
    <>
      <Stack.Screen options={{ title: T.tenants }} />
      <Screen>
        <SearchBar
          value={query}
          onChangeText={setQuery}
          placeholder="Name, phone, unit, code or ID no."
          right={propertyOptions.length > 1 ? (
            <DropdownFilter title={T.property} value={propertyFilter} options={propertyOptions} onChange={setPropertyFilter} style={styles.propFilter} />
          ) : null}
        />
        <FilterTabs items={FILTER_TABS} value={statusFilter} onChange={k => setStatusFilter(k as FilterKey)} />

        {/* Per-property collection summary — this month's invoiced vs collected, plus total arrears */}
        {propertyFilter ? (
          summaryLoading ? (
            <View style={styles.summaryNote}><ActivityIndicator size="small" color={theme.color.primary} /></View>
          ) : propSummary ? (
            <StatStrip items={[
              { label: 'Invoiced MTD',  value: fmtKES(propSummary.invoiced) },
              { label: 'Collected MTD', value: fmtKES(propSummary.collected), tone: 'success' },
              { label: 'Arrears',       value: fmtKES(propSummary.arrears), tone: propSummary.arrears > 0.009 ? 'danger' : 'success' },
            ]} />
          ) : (
            <View style={styles.summaryNote}><Text style={styles.summaryError}>Could not load the collection summary</Text></View>
          )
        ) : null}

        {loading ? (
          <MilikLoader fullscreen />
        ) : (
          <FlatList
            data={results}
            keyExtractor={t => t._id}
            renderItem={renderItem}
            contentContainerStyle={canCreate ? listStyles.content : listStyles.contentNoFab}
            keyboardShouldPersistTaps="handled"
            ItemSeparatorComponent={RowSeparator}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={theme.color.primary} />}
            {...longList}
            onEndReached={loadMore}
            onEndReachedThreshold={0.3}
            ListEmptyComponent={
              error
                ? <ErrorState message={error} onRetry={retry} />
                : <EmptyState icon="people-outline" title={`No ${lower(T.tenants)} found`} message={filtered ? 'Nothing matches this search or filter.' : canCreate ? `Tap + to add a ${lower(T.tenant)}.` : `${T.tenants} you add will appear here.`} />
            }
            ListFooterComponent={<LoadingFooter visible={loadingMore} />}
          />
        )}
        {canCreate ? <Fab label={`New ${lower(T.tenant)}`} onPress={() => router.push('/pms/tenants/new' as any)} /> : null}
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  propFilter:   { maxWidth: 140, height: 40 },
  summaryNote:  { minHeight: 44, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.color.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.color.border },
  summaryError: { fontSize: 12, color: theme.color.textMuted },
});
