import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Text, StyleSheet, FlatList, RefreshControl } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  Screen, SearchBar, FilterTabs, ListRow, RowSeparator, EmptyState, ErrorState, LoadingFooter, listStyles, theme,
  longList,
} from '../../../../components/milik';
import { useDebounced, usePmsList, useReloadOnFocus } from '../../../../hooks/usePmsList';
import { fmtKES } from '../../../../utils/pmsFormat';
import { pageOf } from '../../../../utils/sales';
import {
  fmtQty, invError, isLowStock, nameOf,
  type LowStockRow, type Product,
} from '../../../../utils/inventory';

type ActiveFilter = 'active' | 'inactive' | 'all';
const ACTIVE_CHIPS: { key: ActiveFilter; label: string }[] = [
  { key: 'active',   label: 'Active'   },
  { key: 'inactive', label: 'Inactive' },
  { key: 'all',      label: 'All'      },
];

const parse = (data: any) => pageOf<Product>(data);

const ProductRow = memo(function ProductRow({ item, onOpen }: { item: Product; onOpen: (id: string) => void }) {
  const low = isLowStock(item);
  const out = !!item.trackStock && Number(item.stockBalance ?? 0) <= 0;
  const stock = item.trackStock
    ? `${item.stockBalance === undefined ? '—' : fmtQty(item.stockBalance)} ${item.unitOfMeasure || 'pcs'} in stock`
    : 'Stock not tracked';
  const state = item.active === false ? 'inactive' : low ? (out ? 'out' : 'low') : undefined;
  return (
    <ListRow
      overline={item.sku || undefined}
      title={item.name}
      subtitle={[nameOf(item.category), stock].filter(Boolean).join(' · ')}
      amount={fmtKES(item.sellingPrice)}
      status={state}
      statusLabel={state === 'inactive' ? 'Inactive' : state === 'out' ? 'Out of stock' : state === 'low' ? 'Low stock' : undefined}
      statusTone={state === 'inactive' ? 'neutral' : state === 'out' ? 'danger' : 'warning'}
      onPress={() => onOpen(item._id)}
    />
  );
});

/** Every product, paged, filtered by the search box and the Active / Inactive chips. */
function AllProducts({ search, active, onOpen }: { search: string; active: ActiveFilter; onOpen: (id: string) => void }) {
  const params = useMemo(() => ({
    search: search || undefined,
    active: active === 'all' ? undefined : active === 'active' ? 'true' : 'false',
    withStock: 'true',
  }), [search, active]);

  const list = usePmsList<Product>({ path: '/inventory/products', params, limit: 40, parse });
  useReloadOnFocus(useCallback(() => { list.reload(); }, [list.reload]));

  const renderItem = useCallback(({ item }: { item: Product }) => <ProductRow item={item} onOpen={onOpen} />, [onOpen]);

  if (list.loading) return <MilikLoader fullscreen />;
  return (
    <>
      {list.error && list.items.length > 0 ? <ErrorBanner message={list.error} onRetry={list.retry} /> : null}
      <FlatList
        data={list.items}
        keyExtractor={p => p._id}
        renderItem={renderItem}
        contentContainerStyle={listStyles.contentNoFab}
        ItemSeparatorComponent={RowSeparator}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={theme.color.primary} />}
        {...longList}
        onEndReached={list.loadMore}
        onEndReachedThreshold={0.4}
        ListHeaderComponent={list.items.length ? <Text style={styles.count}>{list.total} product{list.total !== 1 ? 's' : ''}</Text> : null}
        ListEmptyComponent={
          list.error ? <ErrorState message={list.error} onRetry={list.retry} /> : (
            <EmptyState
              icon="cube-outline"
              title={search || active !== 'active' ? 'No matches' : 'No products yet'}
              message={search || active !== 'active' ? 'No products match your filters.' : 'Products added on the web appear here.'}
            />
          )
        }
        ListFooterComponent={<LoadingFooter visible={list.loadingMore} />}
      />
    </>
  );
}

/** The server's low-stock report (on hand across all locations <= reorder level), lowest first. */
function LowStockProducts({ search, onOpen }: { search: string; onOpen: (id: string) => void }) {
  const [rows, setRows] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reqRef = useRef(0);

  const load = useCallback(async (mode: 'initial' | 'refresh' | 'silent') => {
    const id = ++reqRef.current;
    if (mode === 'initial') setLoading(true);
    if (mode === 'refresh') setRefreshing(true);
    try {
      const { data } = await api.get('/inventory/stock-movements/low-stock');
      if (id !== reqRef.current) return;
      const list: LowStockRow[] = Array.isArray(data?.data) ? data.data : [];
      setRows(list.filter(r => r?.product).map(r => ({ ...r.product, stockBalance: r.balance })));
      setError(null);
    } catch (e) {
      if (id !== reqRef.current) return;
      setError(invError(e, 'Could not load the low-stock report.'));
    } finally {
      if (id === reqRef.current) { setLoading(false); setRefreshing(false); }
    }
  }, []);

  useEffect(() => { load('initial'); }, [load]);
  useReloadOnFocus(useCallback(() => { load('silent'); }, [load]));

  // the report has no search; it is short (only products at or below their reorder level) so filter here, every word must match
  const shown = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return rows;
    return rows.filter(p => {
      const hay = `${p.name} ${p.sku ?? ''} ${p.barcode ?? ''} ${nameOf(p.category)}`.toLowerCase();
      return words.every(w => hay.includes(w));
    });
  }, [rows, search]);

  const renderItem = useCallback(({ item }: { item: Product }) => <ProductRow item={item} onOpen={onOpen} />, [onOpen]);

  if (loading) return <MilikLoader fullscreen />;
  if (error && rows.length === 0) return <ErrorState message={error} onRetry={() => load('initial')} />;
  return (
    <>
      {error ? <ErrorBanner message={error} onRetry={() => load('initial')} /> : null}
      <FlatList
        data={shown}
        keyExtractor={p => p._id}
        renderItem={renderItem}
        contentContainerStyle={listStyles.contentNoFab}
        ItemSeparatorComponent={RowSeparator}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={theme.color.primary} />}
        ListHeaderComponent={shown.length ? <Text style={styles.count}>{shown.length} at or below reorder level</Text> : null}
        ListEmptyComponent={
          <EmptyState
            icon="checkmark-circle-outline"
            title={search ? 'No matches' : 'Stock is healthy'}
            message={search ? 'No low-stock products match your search.' : 'No products are low on stock.'}
          />
        }
      />
    </>
  );
}

export default function ProductsScreen() {
  const router = useRouter();
  const { low } = useLocalSearchParams<{ low?: string }>();

  const [search,   setSearch]   = useState('');
  const [active,   setActive]   = useState<ActiveFilter>('active');
  const [lowOnly,  setLowOnly]  = useState(low === '1');
  const debounced = useDebounced(search.trim(), 400);

  const open = useCallback((id: string) => router.push(`/inventory/products/${id}` as any), [router]);

  const tabs = [...ACTIVE_CHIPS, { key: 'low', label: 'Low stock' }];
  const onTab = (k: string) => {
    if (k === 'low') { setLowOnly(true); return; }
    setLowOnly(false);
    setActive(k as ActiveFilter);
  };

  return (
    <Screen>
      <SearchBar value={search} onChangeText={setSearch} placeholder="Name, SKU, barcode" />
      <FilterTabs items={tabs} value={lowOnly ? 'low' : active} onChange={onTab} />

      {lowOnly
        ? <LowStockProducts search={debounced} onOpen={open} />
        : <AllProducts search={debounced} active={active} onOpen={open} />}
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  count: { fontSize: 12, color: color.textMuted, paddingHorizontal: space.lg, paddingVertical: space.sm, fontVariant: ['tabular-nums'] },
});
