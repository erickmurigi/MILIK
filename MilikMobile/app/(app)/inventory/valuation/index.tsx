// Stock valuation: what is on hand × each product's average cost, by location, plus stock in transit between
// locations. The grand total is what the Inventory account in the books should carry.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, SectionList, RefreshControl } from 'react-native';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import {
  Screen, SearchBar, ListRow, RowSeparator, EmptyState, ErrorState, StatStrip, listStyles, theme, longList,
} from '../../../../components/milik';
import { FilterBar, FilterButton, PickSheet } from '../../../../components/milik/pickSheet';
import { useInvChoices } from '../../../../hooks/useInvChoices';
import { useReloadOnFocus } from '../../../../hooks/usePmsList';
import { getInvLocations } from '../../../../services/inventoryLookups';
import { fmtKES } from '../../../../utils/pmsFormat';
import { fmtQty, invError, valuationGroups, type ValuationRow } from '../../../../utils/inventory';

type Data = { rows: ValuationRow[]; grandTotal: number; inTransitValue: number };

export default function ValuationScreen() {
  const [location, setLocation] = useState('');
  const [pickLoc, setPickLoc] = useState(false);
  const [search, setSearch] = useState('');
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reqRef = useRef(0);
  const locs = useInvChoices(getInvLocations);

  const load = useCallback(async (mode: 'initial' | 'refresh' | 'silent' = 'initial') => {
    const rid = ++reqRef.current;
    if (mode === 'initial') setLoading(true);
    if (mode === 'refresh') setRefreshing(true);
    try {
      const { data: d } = await api.get('/inventory/stock-movements/valuation', { params: { location: location || undefined } });
      if (rid !== reqRef.current) return;
      setData({ rows: Array.isArray(d?.data) ? d.data : [], grandTotal: Number(d?.grandTotal || 0), inTransitValue: Number(d?.inTransitValue || 0) });
      setError(null);
    } catch (e) {
      if (rid === reqRef.current) setError(invError(e, 'Could not load the valuation.'));
    } finally {
      if (rid === reqRef.current) { setLoading(false); setRefreshing(false); }
    }
  }, [location]);
  useEffect(() => { load('initial'); }, [load]);
  useReloadOnFocus(useCallback(() => { load('silent'); }, [load]));

  const q = search.trim().toLowerCase();
  const sections = useMemo(() => valuationGroups((data?.rows ?? []).filter(r =>
    !q || [r.product?.name, r.product?.sku].some(v => String(v || '').toLowerCase().includes(q))))
    .map(g => ({ ...g, data: g.rows })), [data, q]);

  const renderItem = useCallback(({ item }: { item: ValuationRow }) => (
    <ListRow
      title={item.product?.name ?? 'Product'}
      subtitle={`${item.product?.sku ? `${item.product.sku} · ` : ''}${fmtQty(item.balance)}${item.product?.unitOfMeasure ? ` ${item.product.unitOfMeasure}` : ''} @ ${fmtKES(item.unitCost)}`}
      meta={item.inTransit && item.transfers?.length ? item.transfers.join(', ') : null}
      amount={fmtKES(item.totalValue)}
    />
  ), []);

  if (loading && !data) return <MilikLoader fullscreen />;
  const locName = locs.rows.find(l => l._id === location)?.name ?? '';
  const onHand = (data?.grandTotal ?? 0) - (data?.inTransitValue ?? 0);
  return (
    <Screen>
      <SearchBar value={search} onChangeText={setSearch} placeholder="Product or SKU" />
      {locs.rows.length > 1 ? <FilterBar><FilterButton label="All locations" value={locName} onPress={() => setPickLoc(true)} /></FilterBar> : null}
      <SectionList
        sections={sections}
        keyExtractor={(r, i) => `${r.location?._id ?? 'transit'}-${r.product?._id ?? i}`}
        renderItem={renderItem}
        renderSectionHeader={({ section }) => (
          <View style={styles.head}>
            <Text style={styles.headName}>{section.name}</Text>
            <Text style={styles.headVal}>{fmtKES(section.total)}</Text>
          </View>
        )}
        stickySectionHeadersEnabled
        ItemSeparatorComponent={RowSeparator}
        contentContainerStyle={listStyles.contentNoFab}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={theme.color.primary} />}
        {...longList}
        ListHeaderComponent={data ? (
          <View>
            <StatStrip items={[
              { label: location ? `At ${locName || 'location'}` : 'On hand', value: fmtKES(onHand) },
              { label: 'In transit', value: fmtKES(data.inTransitValue), tone: data.inTransitValue ? 'info' : undefined },
              { label: 'Total', value: fmtKES(data.grandTotal) },
            ]} />
            <Text style={styles.note}>Quantity × average cost. The total should match the Inventory account in the books.</Text>
          </View>
        ) : null}
        ListEmptyComponent={error ? <ErrorState message={error} onRetry={() => load('initial')} /> : (
          <EmptyState icon="cube-outline" title={q ? 'No matches' : 'No stock on hand'} message={q ? 'No products match your search.' : 'Receive goods or post opening stock to see a value here.'} />
        )}
      />
      <PickSheet visible={pickLoc} title="Location" options={locs.rows.map(l => ({ key: l._id, label: l.name }))} value={location}
        noneLabel="All locations" onPick={setLocation} onClose={() => setPickLoc(false)} />
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  head:     { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: space.lg, paddingVertical: space.sm, backgroundColor: color.background, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border },
  headName: { ...theme.type.overline },
  headVal:  { fontSize: 12.5, fontWeight: '700', color: color.text, fontVariant: ['tabular-nums'] },
  note:     { fontSize: 11.5, color: color.textMuted, paddingHorizontal: space.lg, paddingVertical: space.sm },
});
