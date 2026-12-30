import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, FlatList, RefreshControl } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  Screen, SearchBar, FilterTabs, ListRow, RowSeparator, EmptyState, ErrorState, LoadingFooter, StatusPill, Fab, listStyles, theme,
  longList,
} from '../../../../components/milik';
import { FilterBar, FilterButton, PickSheet } from '../../../../components/milik/pickSheet';
import { useApprovals } from '../../../../hooks/useApprovals';
import { useInvChoices } from '../../../../hooks/useInvChoices';
import { useDebounced, usePmsList, useReloadOnFocus } from '../../../../hooks/usePmsList';
import { getInvCategories, getInvLocations } from '../../../../services/inventoryLookups';
import { fmtKES, fmtMoney } from '../../../../utils/pmsFormat';
import { pageOf } from '../../../../utils/sales';
import {
  fmtQty, invError, isLowStock, itemTypeTag, nameOf,
  type LowStockRow, type Product,
} from '../../../../utils/inventory';

type ActiveFilter = 'active' | 'inactive' | 'all';
const ACTIVE_CHIPS: { key: ActiveFilter; label: string }[] = [
  { key: 'active',   label: 'Active'   },
  { key: 'inactive', label: 'Inactive' },
  { key: 'all',      label: 'All'      },
];

type Summary = { stockValue: number; lowStock: number; marginAlerts?: { belowCost: number; low: number; target: number } } | null;
const parse = (data: any) => ({ ...pageOf<Product>(data), extra: (data?.summary ?? null) as Summary });

const ProductRow = memo(function ProductRow({ item, branch, onOpen }: { item: Product; branch: string; onOpen: (id: string) => void }) {
  const tracked = item.trackStock !== false;
  const onHand = Number(item.stockBalance ?? 0);
  // low / out only means something against the total (the reorder level is for the whole business)
  const low = !branch && isLowStock(item);
  const out = tracked && onHand <= 0;
  const stock = tracked
    ? `${item.stockBalance === undefined ? '—' : fmtQty(onHand)} ${item.unitOfMeasure || 'pcs'}${branch ? ` at ${branch}` : ' on hand'}`
    : 'Service · not counted';
  const state = item.active === false ? 'inactive' : low ? (out ? 'out' : 'low') : branch && out ? 'none' : undefined;
  const codes = [item.brand, item.sku].filter(Boolean).join(' · ');
  const tag = tracked ? itemTypeTag(item) : ''; // Serial / Batches (a service already says so)
  const notAtTill = item.sellOnPos === false;
  const margin = item.marginFlag === 'below_cost' ? 'Below cost' : item.marginFlag === 'low' ? 'Low margin' : '';
  return (
    <ListRow
      overline={codes || undefined}
      title={item.name}
      subtitle={[nameOf(item.category), stock].filter(Boolean).join(' · ')}
      amount={fmtKES(item.sellingPrice)}
      status={state}
      statusLabel={state === 'inactive' ? 'Inactive' : state === 'out' ? 'Out of stock' : state === 'low' ? 'Low stock' : state === 'none' ? 'None here' : undefined}
      statusTone={state === 'inactive' ? 'neutral' : state === 'low' ? 'warning' : 'danger'}
      right={tag || notAtTill || margin ? (
        <View style={styles.tags}>
          {margin ? <StatusPill label={margin} tone={item.marginFlag === 'below_cost' ? 'danger' : 'warning'} size="sm" /> : null}
          {tag ? <StatusPill label={tag} tone="info" size="sm" /> : null}
          {notAtTill ? <StatusPill label="Not at till" tone="neutral" size="sm" /> : null}
        </View>
      ) : undefined}
      onPress={() => onOpen(item._id)}
    />
  );
});

/** Every product, paged, with the toolbar figures (stock value, low stock) over the whole filter. */
function AllProducts({ search, active, category, location, branchName, onOpen }: {
  search: string; active: ActiveFilter; category: string; location: string; branchName: string; onOpen: (id: string) => void;
}) {
  const params = useMemo(() => ({
    search: search || undefined,
    active: active === 'all' ? undefined : active === 'active' ? 'true' : 'false',
    category: category || undefined,
    // one branch: stockBalance is what that branch holds; otherwise the total over every location
    location: location || undefined,
    withStock: location ? undefined : 'true',
    summary: '1',
  }), [search, active, category, location]);

  const list = usePmsList<Product, Summary>({ path: '/inventory/products', params, limit: 40, parse });
  useReloadOnFocus(useCallback(() => { list.reload(); }, [list.reload]));

  const renderItem = useCallback(({ item }: { item: Product }) => <ProductRow item={item} branch={branchName} onOpen={onOpen} />, [onOpen, branchName]);
  const filtered = !!(search || active !== 'active' || category || location);
  const sum = list.extra;

  if (list.loading) return <MilikLoader fullscreen />;
  return (
    <>
      {list.error && list.items.length > 0 ? <ErrorBanner message={list.error} onRetry={list.retry} /> : null}
      <FlatList
        data={list.items}
        keyExtractor={p => p._id}
        renderItem={renderItem}
        contentContainerStyle={listStyles.content}
        ItemSeparatorComponent={RowSeparator}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={theme.color.primary} />}
        {...longList}
        onEndReached={list.loadMore}
        onEndReachedThreshold={0.4}
        ListHeaderComponent={list.items.length ? (
          <Text style={styles.count}>
            {list.total} product{list.total !== 1 ? 's' : ''}
            {sum && !location ? ` · stock value KES ${fmtMoney(sum.stockValue)}${sum.lowStock ? ` · ${sum.lowStock} low` : ''}` : ''}
            {sum?.marginAlerts?.belowCost ? ` · ${sum.marginAlerts.belowCost} below cost` : ''}
            {sum?.marginAlerts?.low ? ` · ${sum.marginAlerts.low} low margin` : ''}
          </Text>
        ) : null}
        ListEmptyComponent={
          list.error ? <ErrorState message={list.error} onRetry={list.retry} /> : (
            <EmptyState
              icon="cube-outline"
              title={filtered ? 'No matches' : 'No products yet'}
              message={filtered ? 'No products match your filters.' : 'Tap + to add your first product.'}
            />
          )
        }
        ListFooterComponent={<LoadingFooter visible={list.loadingMore} />}
      />
    </>
  );
}

/** The server's low-stock report (on hand across all locations <= reorder level), lowest first. */
function LowStockProducts({ search, category, onOpen }: { search: string; category: string; onOpen: (id: string) => void }) {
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
    return rows.filter(p => {
      if (category && String((p.category as { _id?: string } | null)?._id ?? p.category ?? '') !== category) return false;
      const hay = `${p.name} ${p.sku ?? ''} ${p.barcode ?? ''} ${p.brand ?? ''} ${nameOf(p.category)}`.toLowerCase();
      return words.every(w => hay.includes(w));
    });
  }, [rows, search, category]);

  const renderItem = useCallback(({ item }: { item: Product }) => <ProductRow item={item} branch="" onOpen={onOpen} />, [onOpen]);

  if (loading) return <MilikLoader fullscreen />;
  if (error && rows.length === 0) return <ErrorState message={error} onRetry={() => load('initial')} />;
  return (
    <>
      {error ? <ErrorBanner message={error} onRetry={() => load('initial')} /> : null}
      <FlatList
        data={shown}
        keyExtractor={p => p._id}
        renderItem={renderItem}
        contentContainerStyle={listStyles.content}
        ItemSeparatorComponent={RowSeparator}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={theme.color.primary} />}
        {...longList}
        ListHeaderComponent={shown.length ? <Text style={styles.count}>{shown.length} at or below reorder level</Text> : null}
        ListEmptyComponent={
          <EmptyState
            icon="checkmark-circle-outline"
            title={search || category ? 'No matches' : 'Stock is healthy'}
            message={search || category ? 'No low-stock products match your filters.' : 'No products are low on stock.'}
          />
        }
      />
    </>
  );
}

export default function ProductsScreen() {
  const router = useRouter();
  const { low } = useLocalSearchParams<{ low?: string }>();
  const { can } = useApprovals();

  const [search,   setSearch]   = useState('');
  const [active,   setActive]   = useState<ActiveFilter>('active');
  const [lowOnly,  setLowOnly]  = useState(low === '1');
  const [category, setCategory] = useState('');
  const [location, setLocation] = useState('');
  const [sheet,    setSheet]    = useState<'category' | 'location' | null>(null);
  const debounced = useDebounced(search.trim(), 400);

  const cats = useInvChoices(getInvCategories);
  const locs = useInvChoices(getInvLocations);
  const catOptions = useMemo(() => cats.rows.map(c => ({ key: c._id, label: c.name })), [cats.rows]);
  const locOptions = useMemo(() => locs.rows.map(l => ({ key: l._id, label: l.name })), [locs.rows]);
  const catName = catOptions.find(o => o.key === category)?.label ?? '';
  const locName = locOptions.find(o => o.key === location)?.label ?? '';

  const open = useCallback((id: string) => router.push(`/inventory/products/${id}` as any), [router]);

  const tabs = [...ACTIVE_CHIPS, { key: 'low', label: 'Low stock' }];
  const onTab = (k: string) => {
    if (k === 'low') { setLowOnly(true); return; }
    setLowOnly(false);
    setActive(k as ActiveFilter);
  };

  return (
    <Screen>
      <SearchBar value={search} onChangeText={setSearch} placeholder="Name, brand, SKU, barcode" />
      <FilterTabs items={tabs} value={lowOnly ? 'low' : active} onChange={onTab} />
      <FilterBar>
        <FilterButton label="All categories" value={catName} onPress={() => setSheet('category')} />
        {!lowOnly && locOptions.length > 1 ? <FilterButton label="All branches" value={locName} onPress={() => setSheet('location')} /> : null}
      </FilterBar>

      {lowOnly
        ? <LowStockProducts search={debounced} category={category} onOpen={open} />
        : <AllProducts search={debounced} active={active} category={category} location={location} branchName={locName} onOpen={open} />}

      {can('inv-products', 'create', 'inventory') ? (
        <Fab label="New product" onPress={() => router.push('/inventory/products/form' as any)} />
      ) : null}

      <PickSheet
        visible={sheet === 'category'}
        title="Category"
        options={catOptions}
        value={category}
        noneLabel="All categories"
        emptyText={cats.loaded ? 'No categories set up.' : 'Loading…'}
        onPick={setCategory}
        onClose={() => setSheet(null)}
      />
      <PickSheet
        visible={sheet === 'location'}
        title="Stock at branch"
        options={locOptions}
        value={location}
        noneLabel="All branches (total)"
        onPick={setLocation}
        onClose={() => setSheet(null)}
      />
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  count:   { fontSize: 12, color: color.textMuted, paddingHorizontal: space.lg, paddingVertical: space.sm, fontVariant: ['tabular-nums'] },
  tags:    { gap: 4, alignItems: 'flex-end' },
});
