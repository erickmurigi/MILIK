import { useCallback, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet } from 'react-native';
import { useRouter, useLocalSearchParams, Stack } from 'expo-router';
import api from '../../../../../services/api';
import MilikLoader from '../../../../../components/ui/MilikLoader';
import DropdownFilter from '../../../../../components/ui/DropdownFilter';
import {
  Screen, SearchBar, FilterTabs, ListRow, RowSeparator, EmptyState, ErrorState, LoadingFooter, Fab, listStyles, theme,
  longList,
} from '../../../../../components/milik';
import { usePagedList, useDebounced, Page } from '../../../../../hooks/usePagedList';
import { fmtKES, fmtDate } from '../../../../../utils/pmsFormat';
import { RECEIPT_STATUS_CFG, RECEIPT_CATEGORY_OPTIONS } from '../../../../../constants/landlordReceipt';
import { useTerms } from '../../../../../utils/terms';

type LandlordReceiptRow = {
  _id:              string;
  receiptNumber:    string;
  receiptDate:      string;
  amount:           number;
  category:         string;
  status:           string;
  referenceNumber?: string;
  landlord?:        { landlordName?: string } | null;
  property?:        { propertyName?: string; propertyCode?: string } | null;
};

const STATUS_TABS = ['all', 'draft', 'posted', 'reversed'] as const;
type StatusTab = typeof STATUS_TABS[number];

const CATEGORY_LABEL = Object.fromEntries(RECEIPT_CATEGORY_OPTIONS.map(c => [c.key, c.label]));
const STATUS_ITEMS = STATUS_TABS.map(s => ({ key: s, label: s === 'all' ? 'All' : (RECEIPT_STATUS_CFG[s]?.label ?? s) }));
const CATEGORY_ITEMS = [{ key: 'all', label: 'All categories' }, ...RECEIPT_CATEGORY_OPTIONS.map(c => ({ key: c.key as string, label: c.label as string }))];

const LIMIT = 30;

export default function LandlordReceiptsScreen() {
  const T = useTerms();
  const router = useRouter();
  const { landlord: landlordParam, landlordName } = useLocalSearchParams<{ landlord?: string; landlordName?: string }>();

  const [query,        setQuery]        = useState('');
  const [statusTab,    setStatusTab]    = useState<StatusTab>('all');
  const [categoryTab,  setCategoryTab]  = useState('all');
  const q = useDebounced(query.trim(), 400);

  const fetchPage = useCallback(async (page: number): Promise<Page<LandlordReceiptRow>> => {
    const params: Record<string, string | number> = { page, limit: LIMIT };
    if (q) params.search = q;
    if (landlordParam) params.landlord = landlordParam;
    if (categoryTab !== 'all') params.category = categoryTab;
    // The backend already hides reversed receipts by default unless includeReversed=true —
    // only pass a status filter for a specific tab, never force "not reversed" ourselves.
    if (statusTab === 'reversed') { params.status = 'reversed'; params.includeReversed = 'true'; }
    else if (statusTab !== 'all') params.status = statusTab;

    const { data } = await api.get('/landlord-receipts', { params });
    const items: LandlordReceiptRow[] = Array.isArray(data?.data) ? data.data : [];
    return { items, hasMore: page < Number(data?.pages ?? 0) };
  }, [q, statusTab, categoryTab, landlordParam]);

  const { items: results, loading, refreshing, loadingMore, error, refresh, retry, loadMore } =
    usePagedList<LandlordReceiptRow>(fetchPage, `${q}|${statusTab}|${categoryTab}|${landlordParam ?? ''}`, 'pms/landlords/receipts');

  const renderItem = ({ item }: { item: LandlordReceiptRow }) => {
    const sc = RECEIPT_STATUS_CFG[item.status] ?? RECEIPT_STATUS_CFG.draft;
    return (
      <ListRow
        overline={item.receiptNumber}
        title={item.landlord?.landlordName || item.property?.propertyName || '—'}
        subtitle={[item.landlord?.landlordName ? item.property?.propertyName : null, CATEGORY_LABEL[item.category] ?? item.category].filter(Boolean).join(' · ')}
        meta={fmtDate(item.receiptDate)}
        amount={fmtKES(item.amount)}
        amountTone={item.status === 'reversed' ? 'neutral' : 'success'}
        statusLabel={sc.label}
        statusTone={sc.tone}
        onPress={() => router.push(`/pms/landlords/receipts/${item._id}` as any)}
      />
    );
  };

  const filtered = !!(q || statusTab !== 'all' || categoryTab !== 'all');

  return (
    <>
      <Stack.Screen options={{ title: landlordName ? `${T.receipts} · ${landlordName}` : `${T.landlord} ${T.receipts}` }} />
      <Screen>
        <SearchBar
          value={query}
          onChangeText={setQuery}
          placeholder={`${T.receipt} no., reference, narration`}
          right={<DropdownFilter title="Category" value={categoryTab} options={CATEGORY_ITEMS} onChange={setCategoryTab} style={styles.filter} />}
        />
        <FilterTabs items={STATUS_ITEMS} value={statusTab} onChange={k => setStatusTab(k as StatusTab)} />

        {loading ? (
          <MilikLoader fullscreen />
        ) : (
          <FlatList
            data={results}
            keyExtractor={r => r._id}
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
                : <EmptyState icon="receipt-outline" title="No landlord receipts" message={filtered ? 'Nothing matches this search or filter.' : 'Money received from landlords will appear here.'} />
            }
            ListFooterComponent={<LoadingFooter visible={loadingMore} />}
          />
        )}

        <Fab
          label="New landlord receipt"
          onPress={() => router.push({
            pathname: '/pms/landlords/receipts/new' as any,
            params: landlordParam ? { landlord: landlordParam, landlordName: landlordName ?? '' } : {},
          })}
        />
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  filter: { maxWidth: 140, height: 40 },
});
