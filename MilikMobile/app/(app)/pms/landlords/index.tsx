import { useCallback, useState } from 'react';
import { FlatList, RefreshControl } from 'react-native';
import { useRouter, Stack } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import {
  Screen, SearchBar, FilterTabs, ListRow, RowSeparator, EmptyState, ErrorState, LoadingFooter, Fab, listStyles, theme,
  longList,
} from '../../../../components/milik';
import { usePagedList, useDebounced, Page } from '../../../../hooks/usePagedList';
import { fmtKES } from '../../../../utils/pmsFormat';
import { useTerms, lower } from '../../../../utils/terms';

type Landlord = {
  _id:                 string;
  landlordName:        string;
  landlordCode:         string;
  landlordType?:        string;
  status?:              string;
  phoneNumber?:          string | null;
  email?:                string;
  activeProperties?:     number;
  archivedProperties?:   number;
  balance?:              number;
};

const FILTER_TABS = [
  { key: '',         label: 'All'      },
  { key: 'Active',   label: 'Active'   },
  { key: 'Archived', label: 'Archived' },
] as const;
type FilterKey = typeof FILTER_TABS[number]['key'];

const LIMIT = 30;

export default function LandlordsScreen() {
  const T = useTerms();
  const router = useRouter();

  const [query,        setQuery]        = useState('');
  const [statusFilter, setStatusFilter] = useState<FilterKey>('');
  const q = useDebounced(query.trim(), 400);

  const fetchPage = useCallback(async (page: number): Promise<Page<Landlord>> => {
    const params: Record<string, string | number> = { page, limit: LIMIT };
    if (q) params.search = q;
    if (statusFilter) params.status = statusFilter;

    const { data } = await api.get('/landlords', { params });
    const items: Landlord[] = Array.isArray(data?.data) ? data.data : [];
    // { success, data, total, page, pages } — top-level page/pages, no nested pagination object.
    return { items, hasMore: page < Number(data?.pages ?? 0) };
  }, [q, statusFilter]);

  const { items: results, loading, refreshing, loadingMore, error, refresh, retry, loadMore } =
    usePagedList<Landlord>(fetchPage, `${q}|${statusFilter}`, 'pms/landlords');

  const renderItem = ({ item }: { item: Landlord }) => {
    const bal  = Number(item.balance || 0);
    const owed = bal > 0.009;

    return (
      <ListRow
        title={item.landlordName || 'Unnamed landlord'}
        subtitle={[
          item.landlordCode,
          typeof item.activeProperties === 'number' ? `${item.activeProperties} ${item.activeProperties === 1 ? 'property' : 'properties'}` : null,
          item.phoneNumber,
        ].filter(Boolean).join(' · ')}
        amount={owed ? fmtKES(bal) : undefined}
        amountTone="danger"
        status={item.status && item.status !== 'Active' ? item.status : null}
        onPress={() => router.push(`/pms/landlords/${item._id}` as any)}
      />
    );
  };

  return (
    <>
      <Stack.Screen options={{ title: T.landlords }} />
      <Screen>
        <SearchBar value={query} onChangeText={setQuery} placeholder="Name, code, email or phone" />
        <FilterTabs items={FILTER_TABS} value={statusFilter} onChange={k => setStatusFilter(k as FilterKey)} />

        {loading ? (
          <MilikLoader fullscreen />
        ) : (
          <FlatList
            data={results}
            keyExtractor={l => l._id}
            renderItem={renderItem}
            ItemSeparatorComponent={RowSeparator}
            contentContainerStyle={listStyles.content}
            keyboardShouldPersistTaps="handled"
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={theme.color.primary} />}
            {...longList}
            onEndReached={loadMore}
            onEndReachedThreshold={0.3}
            ListEmptyComponent={
              error
                ? <ErrorState message={error} onRetry={retry} />
                : <EmptyState icon="home-outline" title={`No ${lower(T.landlords)} found`} message={q || statusFilter ? 'Nothing matches this search or filter.' : 'Landlords you add will appear here.'} />
            }
            ListFooterComponent={<LoadingFooter visible={loadingMore} />}
          />
        )}

        <Fab label="New landlord" onPress={() => router.push('/pms/landlords/new' as any)} />
      </Screen>
    </>
  );
}
