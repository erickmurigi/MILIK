import { useCallback, useState } from 'react';
import { FlatList, RefreshControl } from 'react-native';
import { useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  Screen, SearchBar, FilterTabs, ListRow, RowSeparator, EmptyState, ErrorState, LoadingFooter, Fab, listStyles, theme,
  longList,
} from '../../../../components/milik';
import { usePagedList, useDebounced, Page } from '../../../../hooks/usePagedList';
import { useSaleSettings } from '../../../../hooks/useSaleSettings';
import { fmtDate, fmtKES } from '../../../../utils/pmsFormat';
import { OFFER_STATUSES, OFFER_STATUS_STYLE, refName } from '../../../../utils/sales';

type OfferRow = {
  _id:                string;
  offerNumber?:       string;
  offerAmount:        number;
  counterOfferAmount?: number | null;
  status:             string;
  offerDate?:         string;
  listing?:           { title?: string; listingNumber?: string } | null;
  buyer?:             { fullName?: string } | null;
};

const LIMIT = 30;

export default function OffersScreen() {
  const router = useRouter();
  const { terms: T } = useSaleSettings();

  const [query,       setQuery]       = useState('');
  const [statusTab,   setStatusTab]   = useState<string>('');
  const q = useDebounced(query.trim(), 400);

  const fetchPage = useCallback(async (page: number): Promise<Page<OfferRow>> => {
    const params: Record<string, string | number> = { page, limit: LIMIT };
    if (q) params.search = q;
    if (statusTab) params.status = statusTab;
    const { data } = await api.get('/sale/offers', { params });
    const items: OfferRow[] = Array.isArray(data?.data) ? data.data : [];
    return { items, hasMore: page < Number(data?.pages ?? 0) };
  }, [q, statusTab]);

  const { items: results, loading, refreshing, loadingMore, error, refresh, retry, loadMore } =
    usePagedList<OfferRow>(fetchPage, `${q}|${statusTab}`, 'sales/offers');

  const renderItem = useCallback(({ item }: { item: OfferRow }) => {
    const sc = OFFER_STATUS_STYLE[item.status] ?? OFFER_STATUS_STYLE.pending;
    return (
      <ListRow
        overline={item.offerNumber}
        title={item.listing?.title || item.listing?.listingNumber || '—'}
        subtitle={refName(item.buyer, 'fullName') || null}
        meta={item.offerDate ? fmtDate(item.offerDate) : null}
        amount={fmtKES(item.counterOfferAmount ?? item.offerAmount)}
        statusLabel={sc.label}
        statusTone={sc.tone}
        onPress={() => router.push(`/sales/offers/${item._id}` as any)}
      />
    );
  }, [router]);

  const filtered = !!(statusTab || q);
  const tabs = [{ key: '', label: 'All' }, ...OFFER_STATUSES.map(s => ({ key: s as string, label: OFFER_STATUS_STYLE[s].label }))];

  return (
    <Screen>
      <SearchBar value={query} onChangeText={setQuery} placeholder={`${T.saleOffer} no., ${T.saleBuyer.toLowerCase()}, ${T.saleListing.toLowerCase()}`} />
      <FilterTabs items={tabs} value={statusTab} onChange={setStatusTab} />

      {loading ? <MilikLoader fullscreen /> : (
        <>
          {error && results.length > 0 ? <ErrorBanner message={error} onRetry={retry} /> : null}
          <FlatList
            data={results}
            keyExtractor={o => o._id}
            renderItem={renderItem}
            ItemSeparatorComponent={RowSeparator}
            contentContainerStyle={listStyles.content}
            keyboardShouldPersistTaps="handled"
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={theme.color.primary} />}
            {...longList}
            onEndReached={loadMore}
            onEndReachedThreshold={0.3}
            ListEmptyComponent={
              error ? <ErrorState message={error} onRetry={retry} /> : (
                <EmptyState
                  icon="pricetags-outline"
                  title={filtered ? 'No matches' : `No ${T.saleOffers.toLowerCase()} yet`}
                  message={filtered ? `No ${T.saleOffers.toLowerCase()} match your filters.` : 'Tap + to add one.'}
                />
              )
            }
            ListFooterComponent={<LoadingFooter visible={loadingMore} />}
          />
        </>
      )}

      <Fab label={`New ${T.saleOffer.toLowerCase()}`} onPress={() => router.push('/sales/offers/new' as any)} />
    </Screen>
  );
}
