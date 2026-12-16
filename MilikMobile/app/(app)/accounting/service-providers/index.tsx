import { useCallback, useState } from 'react';
import { FlatList, RefreshControl } from 'react-native';
import { useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import {
  Screen, SearchBar, FilterTabs, ListRow, RowSeparator, EmptyState, ErrorState, LoadingFooter, listStyles, theme,
  longList,
} from '../../../../components/milik';
import { usePagedList, useDebounced, Page } from '../../../../hooks/usePagedList';
import { fmtKES } from '../../../../utils/pmsFormat';

type Provider = {
  _id:           string;
  providerCode?: string;
  name:          string;
  category?:     string;
  phone?:        string;
  email?:        string;
  isActive:      boolean;
  outstanding:   number;
};

const TABS = [
  { key: '',       label: 'All'      },
  { key: 'true',   label: 'Active'   },
  { key: 'false',  label: 'Inactive' },
] as const;

export default function ServiceProvidersScreen() {
  const router = useRouter();
  const [activeFilter, setActiveFilter] = useState('true');
  const [search,        setSearch]       = useState('');
  const q = useDebounced(search.trim(), 400);

  const LIMIT = 30;

  const fetchPage = useCallback(async (page: number): Promise<Page<Provider>> => {
    const p: Record<string, string> = { page: String(page), limit: String(LIMIT) };
    if (activeFilter) p.active = activeFilter;
    if (q) p.search = q;
    const { data } = await api.get('/service-providers', { params: p });
    const items: Provider[] = Array.isArray(data?.data) ? data.data : [];
    return { items, hasMore: page < Number(data?.pages ?? 0) };
  }, [activeFilter, q]);

  const { items, loading, refreshing, loadingMore, error, refresh, retry, loadMore } =
    usePagedList<Provider>(fetchPage, `${activeFilter}|${q}`, 'accounting/service-providers');

  const renderItem = useCallback(({ item }: { item: Provider }) => {
    const owed = item.outstanding > 0.009;
    const contact = item.phone || item.email;
    return (
      <ListRow
        overline={item.providerCode}
        title={contact ? `${item.name} · ${contact}` : item.name}
        subtitle={item.category || null}
        amount={owed ? fmtKES(item.outstanding) : 'No balance'}
        amountTone={owed ? 'danger' : 'neutral'}
        status={!item.isActive ? 'inactive' : undefined}
        statusLabel={!item.isActive ? 'Inactive' : undefined}
        statusTone="neutral"
        onPress={() => router.push(`/accounting/service-providers/${item._id}` as any)}
      />
    );
  }, [router]);

  return (
    <Screen>
      <SearchBar value={search} onChangeText={setSearch} placeholder="Name, code, phone" />
      <FilterTabs items={TABS} value={activeFilter} onChange={setActiveFilter} />

      {loading ? <MilikLoader fullscreen /> : (
        <FlatList
          data={items}
          keyExtractor={p => p._id}
          renderItem={renderItem}
          ItemSeparatorComponent={RowSeparator}
          contentContainerStyle={listStyles.contentNoFab}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={theme.color.primary} />}
          {...longList}
          onEndReached={loadMore}
          onEndReachedThreshold={0.3}
          ListEmptyComponent={
            error ? <ErrorState message={error} onRetry={retry} /> : (
              <EmptyState icon="business-outline" title="No service providers" message={q || activeFilter !== 'true' ? 'No providers match your filters.' : undefined} />
            )
          }
          ListFooterComponent={<LoadingFooter visible={loadingMore} />}
        />
      )}
    </Screen>
  );
}
