// Till returns (refunds against a receipt): what came back, how the money went back, and whether it went back to stock.
import { useCallback, useMemo, useState } from 'react';
import { FlatList, RefreshControl } from 'react-native';
import { useRouter } from 'expo-router';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  Screen, SearchBar, ListRow, RowSeparator, EmptyState, ErrorState, LoadingFooter, StatStrip, listStyles, theme, longList,
} from '../../../../components/milik';
import { useDebounced, usePmsList, useReloadOnFocus } from '../../../../hooks/usePmsList';
import { pageOf } from '../../../../utils/sales';
import { fmtDateTime, fmtKES } from '../../../../utils/pmsFormat';
import { refundText, returnItemsText, type PosReturn } from '../../../../utils/inventory';

type Summary = { refunded: number; vat: number };
const parse = (data: any) => ({ ...pageOf<PosReturn>(data), extra: (data?.summary ?? null) as Summary | null });

export default function ReturnsScreen() {
  const router = useRouter();
  const [search, setSearch] = useState('');
  const debounced = useDebounced(search.trim(), 400);
  const params = useMemo(() => ({ search: debounced || undefined }), [debounced]);
  const list = usePmsList<PosReturn, Summary | null>({ path: '/pos/returns', params, limit: 40, parse });
  useReloadOnFocus(useCallback(() => { list.reload(); }, [list.reload]));

  const renderItem = useCallback(({ item }: { item: PosReturn }) => (
    <ListRow
      overline={`${item.returnNumber}${item.receiptNumber ? ` · receipt ${item.receiptNumber}` : ''}`}
      title={returnItemsText(item) || 'Return'}
      subtitle={[refundText(item), item.reason].filter(Boolean).join(' · ') || null}
      meta={fmtDateTime(item.createdAt)}
      amount={fmtKES(item.totalRefund)}
      amountTone="danger"
      chevron
      onPress={() => router.push(`/inventory/returns/${item._id}` as any)}
    />
  ), [router]);

  const s = list.extra;
  return (
    <Screen>
      <SearchBar value={search} onChangeText={setSearch} placeholder="Return or receipt number, customer" />
      {list.loading ? <MilikLoader fullscreen /> : (
        <>
          {list.error && list.items.length > 0 ? <ErrorBanner message={list.error} onRetry={list.retry} /> : null}
          <FlatList
            data={list.items}
            keyExtractor={r => r._id}
            renderItem={renderItem}
            ItemSeparatorComponent={RowSeparator}
            contentContainerStyle={listStyles.contentNoFab}
            keyboardShouldPersistTaps="handled"
            refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={theme.color.primary} />}
            {...longList}
            onEndReached={list.loadMore}
            onEndReachedThreshold={0.4}
            ListHeaderComponent={s ? <StatStrip items={[
              { label: 'Returns', value: String(list.total) },
              { label: 'Refunded', value: fmtKES(s.refunded), tone: s.refunded ? 'danger' : undefined },
              { label: 'VAT reversed', value: fmtKES(s.vat) },
            ]} /> : null}
            ListEmptyComponent={list.error ? <ErrorState message={list.error} onRetry={list.retry} /> : (
              <EmptyState icon="return-down-back-outline" title={debounced ? 'No matches' : 'No returns'}
                message={debounced ? 'No returns match your search.' : 'Refunds made at the till appear here.'} />
            )}
            ListFooterComponent={<LoadingFooter visible={list.loadingMore} />}
          />
        </>
      )}
    </Screen>
  );
}
