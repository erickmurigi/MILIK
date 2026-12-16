import { useCallback, useMemo, useState } from 'react';
import { FlatList, RefreshControl } from 'react-native';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  Screen, SearchBar, FilterTabs, ListRow, RowSeparator, EmptyState, ErrorState, LoadingFooter, listStyles, theme,
  longList,
} from '../../../../components/milik';
import { useDebounced, usePmsList, useReloadOnFocus } from '../../../../hooks/usePmsList';
import { fmtDateTime, fmtKES } from '../../../../utils/pmsFormat';
import { pageOf } from '../../../../utils/sales';
import {
  MOVEMENT_FILTERS, MOVEMENT_STYLE, fmtQty, nameOf, userName, type StockMovement,
} from '../../../../utils/inventory';

const parse = (data: any) => pageOf<StockMovement>(data);

export default function StockMovementsScreen() {
  const [typeFilter, setTypeFilter] = useState('');
  const [search,     setSearch]     = useState('');
  const debounced = useDebounced(search.trim(), 400);

  const params = useMemo(() => ({
    type: typeFilter || undefined,
    search: debounced || undefined,
  }), [typeFilter, debounced]);

  const list = usePmsList<StockMovement>({ path: '/inventory/stock-movements', params, limit: 30, parse });
  useReloadOnFocus(useCallback(() => { list.reload(); }, [list.reload]));

  const renderItem = useCallback(({ item }: { item: StockMovement }) => {
    const tc   = MOVEMENT_STYLE[item.type] ?? MOVEMENT_STYLE.adjustment;
    const qty  = Number(item.qty) || 0;
    const isIn = qty > 0;               // the sign is the direction (an adjustment can go either way)
    const uom  = item.product?.unitOfMeasure || 'pcs';
    const by   = userName(item.createdBy);
    return (
      <ListRow
        leadingIcon={tc.icon}
        title={item.product?.name ?? 'Deleted product'}
        subtitle={[item.product?.sku, nameOf(item.location), item.reference].filter(Boolean).join(' · ') || null}
        meta={[
          fmtDateTime(item.createdAt),
          item.unitCost ? `${fmtKES(item.unitCost)} / unit` : null,
          by ? `by ${by}` : null,
          item.notes || null,
        ].filter(Boolean).join(' · ')}
        amount={`${isIn ? '+' : '−'}${fmtQty(Math.abs(qty))} ${uom}`}
        amountTone={isIn ? 'success' : 'danger'}
        status={item.type}
        statusLabel={tc.label}
        statusTone={tc.tone}
      />
    );
  }, []);

  return (
    <Screen>
      <SearchBar value={search} onChangeText={setSearch} placeholder="Product, SKU, reference" />
      <FilterTabs items={MOVEMENT_FILTERS} value={typeFilter} onChange={setTypeFilter} />

      {list.loading ? <MilikLoader fullscreen /> : (
        <>
          {list.error && list.items.length > 0 ? <ErrorBanner message={list.error} onRetry={list.retry} /> : null}
          <FlatList
            data={list.items}
            keyExtractor={m => m._id}
            renderItem={renderItem}
            ItemSeparatorComponent={RowSeparator}
            contentContainerStyle={listStyles.contentNoFab}
            keyboardShouldPersistTaps="handled"
            refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={theme.color.primary} />}
            {...longList}
            onEndReached={list.loadMore}
            onEndReachedThreshold={0.4}
            ListEmptyComponent={
              list.error ? <ErrorState message={list.error} onRetry={list.retry} /> : (
                <EmptyState
                  icon="swap-vertical-outline"
                  title={typeFilter || debounced ? 'No matches' : 'No stock movements yet'}
                  message={typeFilter || debounced ? 'No movements match your filters.' : undefined}
                />
              )
            }
            ListFooterComponent={<LoadingFooter visible={list.loadingMore} />}
          />
        </>
      )}
    </Screen>
  );
}
