import { useCallback, useState } from 'react';
import { FlatList, RefreshControl } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import {
  Screen, SearchBar, FilterTabs, ListRow, RowSeparator, EmptyState, ErrorState, LoadingFooter, Fab, listStyles, theme,
  longList,
} from '../../../../components/milik';
import { usePagedList, useDebounced, Page } from '../../../../hooks/usePagedList';
import { fmtDate, fmtKES } from '../../../../utils/pmsFormat';
import { VOUCHER_STATUS_CFG } from '../../../../constants/accounting';

type Voucher = {
  _id:              string;
  voucherNo?:       string;
  dueDate?:         string;
  createdAt?:       string;
  amount:           number;
  narration?:       string;
  status:           string;
  serviceProvider?: { name?: string };
  payeeName?:       string;
};

const TABS = [
  { key: '',         label: 'All'      },
  { key: 'draft',    label: 'Draft'    },
  { key: 'approved', label: 'Approved' },
  { key: 'paid',     label: 'Paid'     },
  { key: 'reversed', label: 'Reversed' },
] as const;

export default function VouchersScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ status?: string }>();

  const [statusFilter, setStatusFilter] = useState(params.status ?? '');
  const [search,       setSearch]       = useState('');
  const q = useDebounced(search.trim(), 400);

  const LIMIT = 30;

  const fetchPage = useCallback(async (page: number): Promise<Page<Voucher>> => {
    const p: Record<string, string> = { page: String(page), limit: String(LIMIT) };
    if (statusFilter) p.status = statusFilter;
    if (q) p.search = q;
    const { data } = await api.get('/payment-vouchers', { params: p });
    const items: Voucher[] = Array.isArray(data?.data) ? data.data : [];
    return { items, hasMore: page < Number(data?.pages ?? 0) };
  }, [statusFilter, q]);

  const { items, loading, refreshing, loadingMore, error, refresh, retry, loadMore } =
    usePagedList<Voucher>(fetchPage, `${statusFilter}|${q}`, 'accounting/vouchers');

  const getPayee = (v: Voucher) => v.serviceProvider?.name || v.payeeName || v.narration || 'Unknown payee';

  const renderItem = ({ item }: { item: Voucher }) => {
    const sc = VOUCHER_STATUS_CFG[item.status] ?? VOUCHER_STATUS_CFG.draft;
    const date = item.dueDate ?? item.createdAt ?? '';
    const payee = getPayee(item);
    return (
      <ListRow
        overline={item.voucherNo}
        title={payee}
        subtitle={item.narration && item.narration !== payee ? item.narration : null}
        meta={date ? fmtDate(date) : null}
        amount={fmtKES(item.amount)}
        statusLabel={sc.label}
        statusTone={sc.tone}
        onPress={() => router.push(`/accounting/vouchers/${item._id}` as any)}
      />
    );
  };

  return (
    <Screen>
      <SearchBar value={search} onChangeText={setSearch} placeholder="Search payee or narration" />
      <FilterTabs items={TABS} value={statusFilter} onChange={setStatusFilter} />

      {loading ? <MilikLoader fullscreen /> : (
        <FlatList
          data={items}
          keyExtractor={v => v._id}
          renderItem={renderItem}
          ItemSeparatorComponent={RowSeparator}
          contentContainerStyle={listStyles.content}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={theme.color.primary} />}
          {...longList}
          onEndReached={loadMore}
          onEndReachedThreshold={0.3}
          ListEmptyComponent={
            error
              ? <ErrorState message={error} onRetry={retry} />
              : <EmptyState icon="receipt-outline" title="No payment vouchers" message={q || statusFilter ? 'Nothing matches this filter.' : 'Vouchers you raise will appear here.'} />
          }
          ListFooterComponent={<LoadingFooter visible={loadingMore} />}
        />
      )}

      <Fab label="New voucher" onPress={() => router.push('/accounting/vouchers/new' as any)} />
    </Screen>
  );
}
