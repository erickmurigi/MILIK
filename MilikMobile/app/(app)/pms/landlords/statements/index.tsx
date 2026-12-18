import { useCallback, useState } from 'react';
import { FlatList, RefreshControl } from 'react-native';
import { useRouter, useLocalSearchParams, Stack } from 'expo-router';
import { useSelector } from 'react-redux';
import { RootState } from '../../../../../redux/store';
import api from '../../../../../services/api';
import MilikLoader from '../../../../../components/ui/MilikLoader';
import {
  Screen, SearchBar, FilterTabs, ListRow, RowSeparator, EmptyState, ErrorState, LoadingFooter, listStyles, theme,
  longList,
} from '../../../../../components/milik';
import { usePagedList, useDebounced, Page } from '../../../../../hooks/usePagedList';
import { fmtKES, fmtDate } from '../../../../../utils/pmsFormat';
import { STATEMENT_STATUS_CFG, STATEMENT_TABS } from '../../../../../constants/processedStatement';
import { useTerms, lower } from '../../../../../utils/terms';

type Statement = {
  _id:                string;
  periodStart?:       string;
  periodEnd?:          string;
  status:              string;
  isNegativeStatement?: boolean;
  netAmountDue?:       number;
  balanceDue?:         number;
  amountPayableByLandlordToManager?: number;
  amountRecovered?:    number;
  commissionGrossAmount?: number;
  landlord?: { landlordName?: string } | null;
  property?: { propertyCode?: string; propertyName?: string; name?: string } | null;
};

const LIMIT = 30;
type TabKey = typeof STATEMENT_TABS[number]['key'];

export default function ProcessedStatementsListScreen() {
  const T = useTerms();
  const router = useRouter();
  const { company } = useSelector((s: RootState) => s.auth);
  const { landlordId: landlordIdParam, landlordName } =
    useLocalSearchParams<{ landlordId?: string; landlordName?: string }>();

  const [query, setQuery] = useState('');
  const [tab,   setTab]   = useState<TabKey>('all');
  const q = useDebounced(query.trim(), 400);
  const businessId = company?._id;

  const fetchPage = useCallback(async (page: number): Promise<Page<Statement>> => {
    if (!businessId) return { items: [], hasMore: false };
    const params: Record<string, string | number> = { page, limit: LIMIT };
    if (q) params.search = q;
    if (tab !== 'all') params.tab = tab;
    if (landlordIdParam) params.landlord = landlordIdParam;

    const { data } = await api.get(`/processed-statements/business/${businessId}`, { params });
    const items: Statement[] = Array.isArray(data?.statements) ? data.statements : [];
    return { items, hasMore: page < Number(data?.pages ?? 0) };
  }, [businessId, q, tab, landlordIdParam]);

  const { items: results, loading, refreshing, loadingMore, error, refresh, retry, loadMore } =
    usePagedList<Statement>(fetchPage, `${businessId}|${q}|${tab}|${landlordIdParam}`, 'pms/landlords/statements');

  const renderItem = ({ item }: { item: Statement }) => {
    const sc = STATEMENT_STATUS_CFG[item.status] ?? STATEMENT_STATUS_CFG.unpaid;
    const propName = item.property?.propertyName || item.property?.name || '';
    const isNegative = !!item.isNegativeStatement;
    const amount = isNegative
      ? Number(item.amountPayableByLandlordToManager ?? 0) - Number(item.amountRecovered ?? 0)
      : Number(item.balanceDue ?? 0);

    return (
      <ListRow
        title={item.landlord?.landlordName || 'Unknown landlord'}
        subtitle={[propName, item.periodStart ? `${fmtDate(item.periodStart)} – ${fmtDate(item.periodEnd)}` : null].filter(Boolean).join(' · ') || null}
        meta={isNegative ? `${T.landlord} owes` : amount > 0.009 ? 'Balance due' : null}
        amount={fmtKES(amount < 0 ? 0 : amount)}
        amountTone={isNegative || amount > 0.009 ? 'danger' : 'success'}
        statusLabel={sc.label}
        statusTone={sc.tone}
        onPress={() => router.push(`/pms/landlords/statements/${item._id}` as any)}
      />
    );
  };

  return (
    <>
      <Stack.Screen options={{ title: landlordName ? `Statements · ${landlordName}` : `${T.landlord} Statements` }} />
      <Screen>
        <SearchBar value={query} onChangeText={setQuery} placeholder={`${T.landlord}, ${lower(T.property)}, ${lower(T.invoice)} no.`} />
        <FilterTabs items={STATEMENT_TABS} value={tab} onChange={k => setTab(k as TabKey)} />

        {loading ? (
          <MilikLoader fullscreen />
        ) : (
          <FlatList
            data={results}
            keyExtractor={s => s._id}
            renderItem={renderItem}
            ItemSeparatorComponent={RowSeparator}
            contentContainerStyle={listStyles.contentNoFab}
            keyboardShouldPersistTaps="handled"
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={theme.color.primary} />}
            {...longList}
            onEndReached={loadMore}
            onEndReachedThreshold={0.3}
            ListEmptyComponent={
              error
                ? <ErrorState message={error} onRetry={retry} />
                : <EmptyState icon="document-text-outline" title="No statements found" message={q || tab !== 'all' ? 'Nothing matches this search or filter.' : 'Processed landlord statements will appear here.'} />
            }
            ListFooterComponent={<LoadingFooter visible={loadingMore} />}
          />
        )}
      </Screen>
    </>
  );
}
