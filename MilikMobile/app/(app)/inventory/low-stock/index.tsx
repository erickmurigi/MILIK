// Low stock (the web's InvLowStock): products at or below their reorder level, lowest first. Tick the ones to buy and
// "Order these" opens a new purchase order with the suggested quantities and costs already filled in.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, FlatList, RefreshControl, Pressable } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import {
  Screen, SearchBar, StatStrip, RowSeparator, EmptyState, ErrorState, ActionBar, Button, StatusPill, listStyles, theme, longList,
} from '../../../../components/milik';
import { useApprovals } from '../../../../hooks/useApprovals';
import { useReloadOnFocus } from '../../../../hooks/usePmsList';
import { fmtKES } from '../../../../utils/pmsFormat';
import { fmtQty, invError, lowStockOrder, nameOf, round2, setPoDraft, suggestQty, type LowStockRow } from '../../../../utils/inventory';

export default function LowStockScreen() {
  const router = useRouter();
  const { can } = useApprovals();
  const canOrder = can('inv-purchase-orders', 'create', 'inventory');

  const [items, setItems] = useState<LowStockRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const reqRef = useRef(0);

  const load = useCallback(async (mode: 'initial' | 'refresh' | 'silent' = 'initial') => {
    const rid = ++reqRef.current;
    if (mode === 'refresh') setRefreshing(true);
    try {
      const { data } = await api.get('/inventory/stock-movements/low-stock');
      if (rid !== reqRef.current) return;
      const rows: LowStockRow[] = Array.isArray(data?.data) ? data.data : [];
      setItems(rows);
      setError(null);
      // drop ticks for products no longer low
      setPicked(p => new Set([...p].filter(id => rows.some(r => String(r.product._id) === id))));
    } catch (e) {
      if (rid === reqRef.current) setError(invError(e, 'Could not load the low stock list.'));
    } finally {
      if (rid === reqRef.current) { setLoading(false); setRefreshing(false); }
    }
  }, []);
  useEffect(() => { load('initial'); }, [load]);
  useReloadOnFocus(useCallback(() => { load('silent'); }, [load]));

  const q = search.trim().toLowerCase();
  const shown = useMemo(() => (q ? items.filter(i =>
    [i.product.name, i.product.sku, i.product.barcode, nameOf(i.product.category), nameOf(i.product.preferredSupplier)]
      .some(v => String(v || '').toLowerCase().includes(q))) : items), [items, q]);

  const out = items.filter(i => Number(i.balance) <= 0).length;
  const estCost = (rows: LowStockRow[]) => round2(rows.reduce((s, i) => s + suggestQty(i) * Number(i.product.costPrice || 0), 0));
  const chosen = items.filter(i => picked.has(String(i.product._id)));

  const toggle = useCallback((id: string) => setPicked(p => {
    const n = new Set(p);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  }), []);

  const order = (rows: LowStockRow[]) => {
    if (!rows.length) return;
    setPoDraft(lowStockOrder(rows));
    router.push({ pathname: '/inventory/purchase-orders/form', params: { fromLow: '1' } } as any);
  };

  const renderItem = useCallback(({ item }: { item: LowStockRow }) => {
    const id = String(item.product._id);
    const on = picked.has(id);
    const empty = Number(item.balance) <= 0;
    const uom = item.product.unitOfMeasure ? ` ${item.product.unitOfMeasure}` : '';
    const sup = nameOf(item.product.preferredSupplier);
    return (
      <Pressable
        onPress={() => (canOrder ? toggle(id) : router.push(`/inventory/products/${id}` as any))}
        onLongPress={() => router.push(`/inventory/products/${id}` as any)}
        accessibilityRole={canOrder ? 'checkbox' : 'button'}
        accessibilityState={canOrder ? { checked: on } : undefined}
        style={({ pressed }) => [styles.row, pressed && { backgroundColor: theme.color.surfaceAlt }]}
      >
        {canOrder ? <Ionicons name={on ? 'checkbox' : 'square-outline'} size={20} color={on ? theme.color.primary : theme.color.textFaint} /> : null}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.name} numberOfLines={1}>{item.product.name}</Text>
          <Text style={styles.sub} numberOfLines={1}>
            {[item.product.sku, sup ? `from ${sup}` : 'no supplier set'].filter(Boolean).join(' · ')}
          </Text>
          <Text style={styles.meta} numberOfLines={1}>
            On hand {fmtQty(item.balance)}{uom} · reorder at {fmtQty(item.reorderLevel)} · order {fmtQty(suggestQty(item))}
          </Text>
        </View>
        <View style={styles.right}>
          <StatusPill status={empty ? 'out' : 'low'} label={empty ? 'Out' : 'Low'} tone={empty ? 'danger' : 'warning'} size="sm" />
          <Text style={styles.cost}>{fmtKES(suggestQty(item) * Number(item.product.costPrice || 0))}</Text>
        </View>
      </Pressable>
    );
  }, [picked, canOrder, toggle, router]);

  if (loading) return <MilikLoader fullscreen />;
  const allShownPicked = shown.length > 0 && shown.every(i => picked.has(String(i.product._id)));

  return (
    <Screen>
      <SearchBar value={search} onChangeText={setSearch} placeholder="Product, SKU, category, supplier" />
      <FlatList
        data={shown}
        keyExtractor={i => String(i.product._id)}
        renderItem={renderItem}
        extraData={picked}
        ItemSeparatorComponent={RowSeparator}
        contentContainerStyle={listStyles.contentNoFab}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={theme.color.primary} />}
        {...longList}
        ListHeaderComponent={items.length ? (
          <View>
            <StatStrip items={[
              { label: 'Low', value: String(items.length - out), tone: 'warning' },
              { label: 'Out of stock', value: String(out), tone: out ? 'danger' : undefined },
              { label: 'Est. to restock', value: fmtKES(estCost(items)) },
            ]} />
            <View style={styles.head}>
              <Text style={styles.count}>{shown.length} product{shown.length !== 1 ? 's' : ''}{canOrder ? ' · tap to pick, hold to open' : ''}</Text>
              {canOrder && shown.length ? (
                <Pressable hitSlop={8} onPress={() => setPicked(p => {
                  const n = new Set(p);
                  shown.forEach(i => (allShownPicked ? n.delete(String(i.product._id)) : n.add(String(i.product._id))));
                  return n;
                })}>
                  <Text style={styles.link}>{allShownPicked ? 'Clear' : 'Pick all'}</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        ) : null}
        ListEmptyComponent={
          error ? <ErrorState message={error} onRetry={() => load('initial')} /> : (
            <EmptyState icon="checkmark-circle-outline" title={q ? 'No matches' : 'Nothing low'}
              message={q ? 'No low products match your search.' : 'Every product is above its reorder level.'} />
          )
        }
      />
      {items.length ? (
        <ActionBar note={!canOrder ? "You don't have the right to raise purchase orders." : chosen.length ? `${chosen.length} picked · about ${fmtKES(estCost(chosen))}` : undefined}>
          <Button title="Order all" variant="outline" flex disabled={!canOrder} onPress={() => order(shown)} />
          <Button title={chosen.length ? `Order these (${chosen.length})` : 'Order these'} icon="cart-outline" flex disabled={!canOrder || !chosen.length} onPress={() => order(chosen)} />
        </ActionBar>
      ) : null}
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  row:   { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md, backgroundColor: color.surface },
  name:  { fontSize: 14.5, fontWeight: '600', color: color.text },
  sub:   { fontSize: 12.5, color: color.textSecondary, marginTop: 1 },
  meta:  { fontSize: 11.5, color: color.textMuted, marginTop: 2, fontVariant: ['tabular-nums'] },
  right: { alignItems: 'flex-end', gap: 4 },
  cost:  { fontSize: 13, fontWeight: '700', color: color.text, fontVariant: ['tabular-nums'] },
  head:  { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.lg, paddingVertical: space.sm },
  count: { fontSize: 12, color: color.textMuted, flex: 1 },
  link:  { fontSize: 12.5, fontWeight: '700', color: color.primary },
});
