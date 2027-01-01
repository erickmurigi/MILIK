// Serial numbers / IMEIs (web Inventory → Serial Numbers): search any unit by part of its serial, or scan it, and see
// where it is and what happened to it. Tapping a unit opens its history (warranty: who bought it and when).
// Opened from a product with ?product=&name= to list that product's units.
import { memo, useCallback, useMemo, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  Screen, SearchBar, FilterTabs, ListRow, RowSeparator, EmptyState, ErrorState, LoadingFooter, listStyles, theme, longList,
} from '../../../../components/milik';
import ScannerSheet from '../../../../components/pos/ScannerSheet';
import { useDebounced, usePmsList, useReloadOnFocus } from '../../../../hooks/usePmsList';
import { pageOf } from '../../../../utils/sales';
import { fmtDate } from '../../../../utils/pmsFormat';
import { SERIAL_FILTERS, SERIAL_STATUS, cleanSerial, nameOf, serialSaleText, type SerialUnit } from '../../../../utils/inventory';

const parse = (data: any) => pageOf<SerialUnit>(data);

const UnitRow = memo(function UnitRow({ item, showProduct, onOpen }: { item: SerialUnit; showProduct: boolean; onOpen: (serial: string) => void }) {
  const st = SERIAL_STATUS[item.status] ?? SERIAL_STATUS.in_stock;
  const sold = item.status === 'sold' || item.status === 'returned';
  return (
    <ListRow
      overline={showProduct ? item.product?.name || undefined : undefined}
      title={item.serial2 ? `${item.serial} · ${item.serial2}` : item.serial}
      subtitle={[nameOf(item.location), item.lastRef].filter(Boolean).join(' · ') || null}
      meta={sold && item.posSale ? `${serialSaleText(item.posSale)}${item.soldAt ? ` · ${fmtDate(item.soldAt)}` : ''}` : item.receivedAt ? `In since ${fmtDate(item.receivedAt)}` : null}
      status={item.status}
      statusLabel={st.label}
      statusTone={st.tone}
      chevron
      onPress={() => onOpen(item.serial)}
    />
  );
});

export default function SerialsScreen() {
  const router = useRouter();
  const p = useLocalSearchParams<{ product?: string; name?: string }>();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState(p.product ? 'in_stock' : '');
  const [scanning, setScanning] = useState(false);
  const debounced = useDebounced(search.trim(), 400);
  const params = useMemo(() => ({ search: debounced || undefined, status: status || undefined, product: p.product || undefined }), [debounced, status, p.product]);
  const list = usePmsList<SerialUnit>({ path: '/inventory/stock-movements/serials', params, limit: 40, parse });
  useReloadOnFocus(useCallback(() => { list.reload(); }, [list.reload]));

  const open = useCallback((serial: string) => router.push({ pathname: '/inventory/serials/[serial]', params: { serial } } as any), [router]);
  // a scanned unit goes straight to its history
  const onScan = useCallback((code: string) => { const s = cleanSerial(code); if (s) { setScanning(false); open(s); } }, [open]);
  const renderItem = useCallback(({ item }: { item: SerialUnit }) => <UnitRow item={item} showProduct={!p.product} onOpen={open} />, [open, p.product]);

  return (
    <Screen>
      <Stack.Screen options={{ title: p.name ? `${p.name} · units` : 'Serial numbers' }} />
      <SearchBar value={search} onChangeText={setSearch} placeholder="Serial / IMEI (part is enough)"
        right={(
          <Pressable onPress={() => setScanning(true)} hitSlop={8} accessibilityLabel="Scan a serial with the camera" style={styles.scan}>
            <Ionicons name="barcode-outline" size={20} color={theme.color.primary} />
          </Pressable>
        )} />
      <FilterTabs items={SERIAL_FILTERS} value={status} onChange={setStatus} />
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
            ListEmptyComponent={list.error ? <ErrorState message={list.error} onRetry={list.retry} /> : (
              <EmptyState icon="barcode-outline" title={debounced ? 'No matches' : 'No serial numbers yet'}
                message={debounced ? 'No unit has a serial like that.' : 'Units of products with the "Serial numbers" item type show here once received.'} />
            )}
            ListFooterComponent={<LoadingFooter visible={list.loadingMore} />}
          />
        </>
      )}
      {scanning ? (
        <ScannerSheet visible onClose={() => setScanning(false)} onCode={onScan}
          placeholder="Or type the serial / IMEI" idle="Point the camera at the serial / IMEI barcode" what="serial numbers" />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  scan: { paddingHorizontal: 4 },
});
