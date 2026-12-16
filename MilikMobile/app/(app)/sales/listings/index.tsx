import { useCallback, useMemo, useState } from 'react';
import { FlatList, RefreshControl } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  Screen, SearchBar, FilterTabs, ListRow, RowSeparator, EmptyState, ErrorState, LoadingFooter, Fab, listStyles, theme,
  longList,
} from '../../../../components/milik';
import { useDebounced, usePmsList, useReloadOnFocus } from '../../../../hooks/usePmsList';
import { useSaleSettings } from '../../../../hooks/useSaleSettings';
import { fmtKES, fmtNumber } from '../../../../utils/pmsFormat';
import { LISTING_STATUS_STYLE, humanize, pageOf, refName } from '../../../../utils/sales';

type Listing = {
  _id:            string;
  listingNumber?: string;
  title:          string;
  propertyType?:  string;
  location?:      string;
  town?:          string;
  size?:          number | null;
  sizeUnit?:      string;
  askingPrice:    number;
  negotiable?:    boolean;
  status:         string;
  unitNumber?:    string;
  block?:         string;
  titleDeedAvailable?: boolean;
  project?:       { name?: string } | null;
  effectiveAgent?: { fullName?: string } | null;
};

type Stats = Record<string, { count?: number }>;

const TABS = [
  { key: '',               label: 'All'            },
  { key: 'available',      label: 'Available'      },
  { key: 'reserved',       label: 'Reserved'       },
  { key: 'under_contract', label: 'Under contract' },
  { key: 'sold',           label: 'Sold'           },
  { key: 'withdrawn',      label: 'Withdrawn'      },
] as const;
const VALID_STATUS = new Set<string>(TABS.map(t => t.key));

const parse = (data: any) => ({ ...pageOf<Listing>(data), extra: (data?.stats ?? {}) as Stats });

export default function ListingsScreen() {
  const router = useRouter();
  const { terms: T } = useSaleSettings();
  const params = useLocalSearchParams<{ status?: string }>();

  const [statusFilter, setStatusFilter] = useState(params.status !== undefined && VALID_STATUS.has(String(params.status)) ? String(params.status) : 'available');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounced(search.trim(), 400);

  const listParams = useMemo(
    () => ({ status: statusFilter || undefined, search: debouncedSearch || undefined }),
    [statusFilter, debouncedSearch],
  );
  const list = usePmsList<Listing, Stats>({ path: '/sale/listings', params: listParams, limit: 30, parse });
  useReloadOnFocus(list.reload);

  const stats = list.extra;
  const totalCount = stats ? Object.values(stats).reduce((a, s) => a + Number(s?.count || 0), 0) : 0;

  const renderItem = useCallback(({ item }: { item: Listing }) => {
    const sc = LISTING_STATUS_STYLE[item.status] ?? LISTING_STATUS_STYLE.available;
    const place = [item.location, item.town].filter(Boolean).join(', ');
    const unit  = [item.project?.name, item.unitNumber ? `${T.saleUnit} ${item.unitNumber}` : '', item.block ? `Block ${item.block}` : ''].filter(Boolean).join(' · ');
    const specs = [
      item.propertyType ? humanize(item.propertyType) : null,
      item.size ? `${fmtNumber(item.size)} ${item.sizeUnit ?? 'sqm'}` : null,
      item.titleDeedAvailable ? 'Title deed' : null,
      item.negotiable ? 'Negotiable' : null,
    ].filter(Boolean).join(' · ');
    const agent = refName(item.effectiveAgent, 'fullName');

    return (
      <ListRow
        overline={item.listingNumber}
        title={item.title}
        subtitle={[unit, place].filter(Boolean).join(' · ') || null}
        meta={[specs, agent].filter(Boolean).join(' · ') || null}
        amount={fmtKES(item.askingPrice)}
        statusLabel={sc.label}
        statusTone={sc.tone}
        onPress={() => router.push(`/sales/listings/${item._id}` as any)}
      />
    );
  }, [router, T.saleUnit]);

  const hasStats = !!stats && Object.keys(stats).length > 0;
  const tabs = TABS.map(t => ({
    key: t.key as string,
    label: t.label,
    count: hasStats ? (t.key ? stats?.[t.key]?.count ?? 0 : totalCount) : undefined,
  }));
  const filtered = !!(debouncedSearch || statusFilter);

  return (
    <Screen>
      <SearchBar value={search} onChangeText={setSearch} placeholder={`Title, ${T.saleUnit.toLowerCase()}, location, type`} />
      <FilterTabs items={tabs} value={statusFilter} onChange={setStatusFilter} />

      {list.loading ? <MilikLoader fullscreen /> : (
        <>
          {list.error && list.items.length > 0 ? <ErrorBanner message={list.error} onRetry={list.retry} /> : null}
          <FlatList
            data={list.items}
            keyExtractor={l => l._id}
            renderItem={renderItem}
            ItemSeparatorComponent={RowSeparator}
            contentContainerStyle={listStyles.content}
            keyboardShouldPersistTaps="handled"
            refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={theme.color.primary} />}
            {...longList}
            onEndReached={list.loadMore}
            onEndReachedThreshold={0.3}
            ListEmptyComponent={
              list.error ? <ErrorState message={list.error} onRetry={list.retry} /> : (
                <EmptyState
                  icon="home-outline"
                  title={filtered ? 'No matches' : `No ${T.saleListings.toLowerCase()} yet`}
                  message={filtered ? `No ${T.saleListings.toLowerCase()} match your filters.` : 'Tap + to add one.'}
                />
              )
            }
            ListFooterComponent={<LoadingFooter visible={list.loadingMore} />}
          />
        </>
      )}

      <Fab label={`New ${T.saleListing.toLowerCase()}`} onPress={() => router.push('/sales/listings/new' as any)} />
    </Screen>
  );
}
