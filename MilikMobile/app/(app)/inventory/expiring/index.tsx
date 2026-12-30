// Expiring stock (the web's InvExpiring): batches with stock that expire within 30 / 60 / 90 days, or already have.
// Soonest first. "Write off" opens a stock entry with exactly that batch ready.
import { useCallback, useMemo, useState } from 'react';
import { FlatList, RefreshControl } from 'react-native';
import { useRouter } from 'expo-router';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  Screen, SearchBar, FilterTabs, ListRow, RowSeparator, EmptyState, ErrorState, LoadingFooter, StatStrip, listStyles, theme, longList,
} from '../../../../components/milik';
import { FilterBar, FilterButton, PickSheet } from '../../../../components/milik/pickSheet';
import { milikAlert } from '../../../../components/milik/dialog';
import { useApprovals } from '../../../../hooks/useApprovals';
import { useInvChoices } from '../../../../hooks/useInvChoices';
import { useDebounced, usePmsList, useReloadOnFocus } from '../../../../hooks/usePmsList';
import { getInvLocations } from '../../../../services/inventoryLookups';
import { pageOf } from '../../../../utils/sales';
import { fmtDate, fmtKES } from '../../../../utils/pmsFormat';
import { EXPIRY_WINDOWS, batchWriteOffDraft, expiryState, fmtQty, nameOf, type InvBatch } from '../../../../utils/inventory';

type Summary = { count: number; qty: number; value: number; expiredCount: number; expiredValue: number };
const parse = (data: any) => ({ ...pageOf<InvBatch>(data), extra: (data?.summary ?? null) as Summary | null });

export default function ExpiringScreen() {
  const router = useRouter();
  const { can } = useApprovals();
  const canWriteOff = can('inv-stock', 'writeoff', 'inventory');
  const [days, setDays] = useState('30');
  const [location, setLocation] = useState('');
  const [pickLoc, setPickLoc] = useState(false);
  const [search, setSearch] = useState('');
  const debounced = useDebounced(search.trim(), 400);
  const locs = useInvChoices(getInvLocations);

  const params = useMemo(() => ({ days, location: location || undefined, search: debounced || undefined }), [days, location, debounced]);
  const list = usePmsList<InvBatch, Summary | null>({ path: '/inventory/stock-movements/expiring', params, limit: 50, parse });
  useReloadOnFocus(useCallback(() => { list.reload(); }, [list.reload]));

  const open = useCallback((b: InvBatch) => {
    const name = b.product?.name ?? 'Product';
    const buttons: { text: string; style?: 'cancel' | 'destructive'; onPress?: () => void }[] = [
      { text: 'Close', style: 'cancel' },
      { text: 'Open product', onPress: () => router.push(`/inventory/products/${b.product?._id}` as any) },
    ];
    if (canWriteOff) {
      buttons.push({
        text: 'Write off', style: 'destructive',
        onPress: () => router.push({ pathname: '/inventory/stock-entries/new', params: batchWriteOffDraft(b) } as any),
      });
    }
    milikAlert(name, `Batch ${b.batchNumber} at ${nameOf(b.location) || '—'}\n${fmtQty(b.qtyOnHand)} on hand · ${fmtKES(b.value ?? 0)}\nExpires ${fmtDate(b.expiryDate)}`, buttons);
  }, [router, canWriteOff]);

  const renderItem = useCallback(({ item }: { item: InvBatch }) => {
    const st = expiryState(item);
    const uom = item.product?.unitOfMeasure ? ` ${item.product.unitOfMeasure}` : '';
    return (
      <ListRow
        overline={`Batch ${item.batchNumber}`}
        title={item.product?.name ?? 'Product'}
        subtitle={`${fmtQty(item.qtyOnHand)}${uom} at ${nameOf(item.location) || '—'}`}
        meta={item.expiryDate ? `Expires ${fmtDate(item.expiryDate)}` : null}
        amount={fmtKES(item.value ?? 0)}
        status={st.tone}
        statusLabel={st.text}
        statusTone={st.tone}
        onPress={() => open(item)}
      />
    );
  }, [open]);

  const s = list.extra;
  const locName = locs.rows.find(l => l._id === location)?.name;
  return (
    <Screen>
      <SearchBar value={search} onChangeText={setSearch} placeholder="Product, SKU, batch" />
      <FilterTabs items={EXPIRY_WINDOWS} value={days} onChange={setDays} />
      {locs.rows.length > 1 ? <FilterBar><FilterButton label="All locations" value={locName ?? ''} onPress={() => setPickLoc(true)} /></FilterBar> : null}
      {list.loading ? <MilikLoader fullscreen /> : (
        <>
          {list.error && list.items.length > 0 ? <ErrorBanner message={list.error} onRetry={list.retry} /> : null}
          <FlatList
            data={list.items}
            keyExtractor={b => b._id}
            renderItem={renderItem}
            ItemSeparatorComponent={RowSeparator}
            contentContainerStyle={listStyles.contentNoFab}
            keyboardShouldPersistTaps="handled"
            refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={theme.color.primary} />}
            {...longList}
            onEndReached={list.loadMore}
            onEndReachedThreshold={0.4}
            ListHeaderComponent={s && s.count ? <StatStrip items={[
              { label: 'Batches', value: String(s.count) },
              { label: 'Value at cost', value: fmtKES(s.value), tone: 'warning' },
              { label: 'Already expired', value: fmtKES(s.expiredValue), tone: s.expiredValue ? 'danger' : undefined },
            ]} /> : null}
            ListEmptyComponent={list.error ? <ErrorState message={list.error} onRetry={list.retry} /> : (
              <EmptyState icon="hourglass-outline" title="Nothing expiring"
                message={days === 'expired' ? 'No expired stock on hand.' : `No batches expire in the next ${days} days.`} />
            )}
            ListFooterComponent={<LoadingFooter visible={list.loadingMore} />}
          />
        </>
      )}
      <PickSheet visible={pickLoc} title="Location" options={locs.rows.map(l => ({ key: l._id, label: l.name }))} value={location}
        noneLabel="All locations" emptyText={locs.loaded ? 'No locations.' : 'Loading…'} onPick={setLocation} onClose={() => setPickLoc(false)} />
    </Screen>
  );
}
