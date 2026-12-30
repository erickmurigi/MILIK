// Stock transfers between locations: draft → dispatched (in transit, out of the sender) → received (into the receiver).
import { useCallback, useMemo, useState } from 'react';
import { FlatList, RefreshControl } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  Screen, SearchBar, FilterTabs, ListRow, RowSeparator, EmptyState, ErrorState, LoadingFooter, Fab, StatStrip, listStyles, theme, longList,
} from '../../../../components/milik';
import { useApprovals } from '../../../../hooks/useApprovals';
import { useDebounced, usePmsList, useReloadOnFocus } from '../../../../hooks/usePmsList';
import { pageOf } from '../../../../utils/sales';
import { fmtDate, fmtKES } from '../../../../utils/pmsFormat';
import { TRANSFER_FILTERS, TRANSFER_STATUS, fmtQty, nameOf, transferValue, type StockTransfer } from '../../../../utils/inventory';

const parse = (data: any) => ({ ...pageOf<StockTransfer>(data), extra: data?.summary ?? null });

export default function TransfersScreen() {
  const router = useRouter();
  const { status: initial } = useLocalSearchParams<{ status?: string }>();
  const { can } = useApprovals();
  const [status, setStatus] = useState(() => (TRANSFER_FILTERS.some(f => f.key === initial) ? String(initial) : ''));
  const [search, setSearch] = useState('');
  const debounced = useDebounced(search.trim(), 400);

  const params = useMemo(() => ({ status: status || undefined, search: debounced || undefined }), [status, debounced]);
  const list = usePmsList<StockTransfer, { draft: number; inTransit: number } | null>({ path: '/inventory/transfers', params, limit: 30, parse });
  useReloadOnFocus(useCallback(() => { list.reload(); }, [list.reload]));

  const renderItem = useCallback(({ item }: { item: StockTransfer }) => {
    const sc = TRANSFER_STATUS[item.status] ?? TRANSFER_STATUS.draft;
    const units = (item.lines ?? []).reduce((s, l) => s + Number(l.qtyDispatched || 0), 0);
    const value = transferValue(item);
    return (
      <ListRow
        overline={item.transferNumber}
        title={`${nameOf(item.fromLocation) || '—'} → ${nameOf(item.toLocation) || '—'}`}
        subtitle={`${(item.lines ?? []).length} item${(item.lines ?? []).length === 1 ? '' : 's'} · ${fmtQty(units)} units`}
        meta={item.receivedAt ? `Received ${fmtDate(item.receivedAt)}` : item.dispatchedAt ? `Dispatched ${fmtDate(item.dispatchedAt)}` : `Created ${fmtDate(item.createdAt)}`}
        amount={value ? fmtKES(value) : undefined}
        status={item.status}
        statusLabel={sc.label}
        statusTone={sc.tone}
        chevron
        onPress={() => router.push(`/inventory/transfers/${item._id}` as any)}
      />
    );
  }, [router]);

  const s = list.extra;
  return (
    <Screen>
      <SearchBar value={search} onChangeText={setSearch} placeholder="Transfer number" />
      <FilterTabs items={TRANSFER_FILTERS} value={status} onChange={setStatus} />
      {list.loading ? <MilikLoader fullscreen /> : (
        <>
          {list.error && list.items.length > 0 ? <ErrorBanner message={list.error} onRetry={list.retry} /> : null}
          <FlatList
            data={list.items}
            keyExtractor={t => t._id}
            renderItem={renderItem}
            ItemSeparatorComponent={RowSeparator}
            contentContainerStyle={listStyles.content}
            keyboardShouldPersistTaps="handled"
            refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={theme.color.primary} />}
            {...longList}
            onEndReached={list.loadMore}
            onEndReachedThreshold={0.4}
            ListHeaderComponent={s ? <StatStrip items={[
              { label: 'Drafts', value: String(s.draft) },
              { label: 'In transit', value: String(s.inTransit), tone: s.inTransit ? 'info' : undefined },
              { label: 'Shown', value: String(list.total) },
            ]} /> : null}
            ListEmptyComponent={list.error ? <ErrorState message={list.error} onRetry={list.retry} /> : (
              <EmptyState icon="swap-horizontal-outline" title={status || debounced ? 'No matches' : 'No transfers yet'}
                message={status || debounced ? 'No transfers match your filters.' : 'Move stock from one location to another.'} />
            )}
            ListFooterComponent={<LoadingFooter visible={list.loadingMore} />}
          />
        </>
      )}
      {can('inv-transfers', 'create', 'inventory') ? <Fab label="New transfer" onPress={() => router.push('/inventory/transfers/form' as any)} /> : null}
    </Screen>
  );
}
