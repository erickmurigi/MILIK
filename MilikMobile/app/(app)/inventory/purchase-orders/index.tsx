import { useCallback, useMemo, useState } from 'react';
import { FlatList, RefreshControl } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  Screen, SearchBar, FilterTabs, ListRow, RowSeparator, EmptyState, ErrorState, LoadingFooter, Fab, listStyles, theme,
  longList,
} from '../../../../components/milik';
import { useApprovals } from '../../../../hooks/useApprovals';
import { useDebounced, usePmsList, useReloadOnFocus } from '../../../../hooks/usePmsList';
import { fmtDate, fmtKES } from '../../../../utils/pmsFormat';
import { pageOf } from '../../../../utils/sales';
import {
  PO_FILTERS, PO_STATUS, fmtQty, nameOf, type PurchaseOrder,
} from '../../../../utils/inventory';

const parse = (data: any) => pageOf<PurchaseOrder>(data);

export default function PurchaseOrdersScreen() {
  const router = useRouter();
  const { status } = useLocalSearchParams<{ status?: string }>();
  const { can } = useApprovals();

  const [statusFilter, setStatusFilter] = useState(() => (PO_FILTERS.some(f => f.key === status) ? String(status) : ''));
  const [search,       setSearch]       = useState('');
  const debounced = useDebounced(search.trim(), 400);

  const params = useMemo(() => ({
    status: statusFilter || undefined,
    search: debounced || undefined,
  }), [statusFilter, debounced]);

  const list = usePmsList<PurchaseOrder>({ path: '/inventory/purchase-orders', params, limit: 30, parse });
  // received / cancelled on the detail screen -> the row's status is fresh when we come back
  useReloadOnFocus(useCallback(() => { list.reload(); }, [list.reload]));

  const renderItem = useCallback(({ item }: { item: PurchaseOrder }) => {
    const sc  = PO_STATUS[item.status] ?? PO_STATUS.draft;
    const loc = nameOf(item.location);
    const totalQty    = (item.lines ?? []).reduce((s, l) => s + Number(l.qtyOrdered || 0), 0);
    const receivedQty = (item.lines ?? []).reduce((s, l) => s + Number(l.qtyReceived || 0), 0);
    return (
      <ListRow
        overline={item.poNumber}
        title={nameOf(item.supplier) || 'No supplier'}
        subtitle={[
          fmtDate(item.orderDate),
          item.expectedDate ? `expected ${fmtDate(item.expectedDate)}` : null,
          loc ? `at ${loc}` : null,
        ].filter(Boolean).join(' · ')}
        meta={totalQty > 0 && item.status !== 'cancelled' ? `${fmtQty(receivedQty)} of ${fmtQty(totalQty)} received` : null}
        amount={fmtKES(item.totalAmount)}
        status={item.status}
        statusLabel={sc.label}
        statusTone={sc.tone}
        onPress={() => router.push(`/inventory/purchase-orders/${item._id}` as any)}
      />
    );
  }, [router]);

  return (
    <Screen>
      <SearchBar value={search} onChangeText={setSearch} placeholder="PO number, supplier" />
      <FilterTabs items={PO_FILTERS} value={statusFilter} onChange={setStatusFilter} />

      {list.loading ? <MilikLoader fullscreen /> : (
        <>
          {list.error && list.items.length > 0 ? <ErrorBanner message={list.error} onRetry={list.retry} /> : null}
          <FlatList
            data={list.items}
            keyExtractor={po => po._id}
            renderItem={renderItem}
            ItemSeparatorComponent={RowSeparator}
            contentContainerStyle={listStyles.content}
            keyboardShouldPersistTaps="handled"
            refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={theme.color.primary} />}
            {...longList}
            onEndReached={list.loadMore}
            onEndReachedThreshold={0.4}
            ListEmptyComponent={
              list.error ? <ErrorState message={list.error} onRetry={list.retry} /> : (
                <EmptyState
                  icon="document-text-outline"
                  title={statusFilter || debounced ? 'No matches' : 'No purchase orders yet'}
                  message={statusFilter || debounced ? 'No purchase orders match your filters.' : 'Tap + to raise your first order.'}
                />
              )
            }
            ListFooterComponent={<LoadingFooter visible={list.loadingMore} />}
          />
        </>
      )}
      {can('inv-purchase-orders', 'create', 'inventory') ? (
        <Fab label="New purchase order" onPress={() => router.push('/inventory/purchase-orders/form' as any)} />
      ) : null}
    </Screen>
  );
}
