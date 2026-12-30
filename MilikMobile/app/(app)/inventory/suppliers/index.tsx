import { useCallback, useMemo, useState } from 'react';
import { Text, StyleSheet, FlatList, RefreshControl } from 'react-native';
import { useRouter } from 'expo-router';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  Screen, SearchBar, FilterTabs, ListRow, RowSeparator, EmptyState, ErrorState, LoadingFooter, Fab, listStyles, theme, longList,
} from '../../../../components/milik';
import { useApprovals } from '../../../../hooks/useApprovals';
import { useDebounced, usePmsList, useReloadOnFocus } from '../../../../hooks/usePmsList';
import { pageOf } from '../../../../utils/sales';
import { termsText, type Supplier } from '../../../../utils/inventory';

const TABS = [
  { key: 'active', label: 'Active' },
  { key: 'inactive', label: 'Inactive' },
  { key: '', label: 'All' },
];
const parse = (data: any) => pageOf<Supplier>(data);

export default function SuppliersScreen() {
  const router = useRouter();
  const { can } = useApprovals();
  const [status, setStatus] = useState('active');
  const [search, setSearch] = useState('');
  const debounced = useDebounced(search.trim(), 400);

  const params = useMemo(() => ({
    search: debounced || undefined,
    active: status === 'active' ? 'true' : status === 'inactive' ? 'false' : undefined,
  }), [debounced, status]);
  const list = usePmsList<Supplier>({ path: '/inventory/suppliers', params, limit: 40, parse });
  useReloadOnFocus(useCallback(() => { list.reload(); }, [list.reload]));

  const renderItem = useCallback(({ item }: { item: Supplier }) => (
    <ListRow
      overline={item.kraPin || undefined}
      title={item.name}
      subtitle={[item.contactName, item.phone && item.phone !== '-' ? item.phone : null, item.city].filter(Boolean).join(' · ') || item.email || null}
      meta={[termsText(item.paymentTermsDays), Number(item.leadTimeDays) > 0 ? `delivers in ${item.leadTimeDays} days` : null].filter(Boolean).join(' · ')}
      status={item.active === false ? 'inactive' : undefined}
      statusLabel={item.active === false ? 'Inactive' : undefined}
      chevron
      onPress={() => router.push(`/inventory/suppliers/${item._id}` as any)}
    />
  ), [router]);

  const filtered = !!debounced || status !== 'active';
  return (
    <Screen>
      <SearchBar value={search} onChangeText={setSearch} placeholder="Name, contact, email, phone" />
      <FilterTabs items={TABS} value={status} onChange={setStatus} />
      {list.loading ? <MilikLoader fullscreen /> : (
        <>
          {list.error && list.items.length > 0 ? <ErrorBanner message={list.error} onRetry={list.retry} /> : null}
          <FlatList
            data={list.items}
            keyExtractor={s => s._id}
            renderItem={renderItem}
            ItemSeparatorComponent={RowSeparator}
            contentContainerStyle={listStyles.content}
            keyboardShouldPersistTaps="handled"
            refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={theme.color.primary} />}
            {...longList}
            onEndReached={list.loadMore}
            onEndReachedThreshold={0.4}
            ListHeaderComponent={list.items.length ? <Text style={styles.count}>{list.total} supplier{list.total !== 1 ? 's' : ''}</Text> : null}
            ListEmptyComponent={
              list.error ? <ErrorState message={list.error} onRetry={list.retry} /> : (
                <EmptyState icon="people-outline" title={filtered ? 'No matches' : 'No suppliers yet'}
                  message={filtered ? 'No suppliers match your filters.' : 'Add the businesses you buy stock from.'} />
              )
            }
            ListFooterComponent={<LoadingFooter visible={list.loadingMore} />}
          />
        </>
      )}
      {can('inv-suppliers', 'manage', 'inventory') ? <Fab label="New supplier" onPress={() => router.push('/inventory/suppliers/form' as any)} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  count: { fontSize: 12, color: theme.color.textMuted, paddingHorizontal: theme.space.lg, paddingVertical: theme.space.sm, fontVariant: ['tabular-nums'] },
});
