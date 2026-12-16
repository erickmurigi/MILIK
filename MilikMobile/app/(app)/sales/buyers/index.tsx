import { useCallback, useState } from 'react';
import { FlatList, RefreshControl } from 'react-native';
import { useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  Screen, SearchBar, FilterTabs, ListRow, RowSeparator, EmptyState, ErrorState, LoadingFooter, listStyles, theme,
  longList,
} from '../../../../components/milik';
import { usePagedList, useDebounced, Page } from '../../../../hooks/usePagedList';
import { useSaleSettings } from '../../../../hooks/useSaleSettings';
import { KYC_STATUSES, KYC_STATUS_STYLE, refName } from '../../../../utils/sales';

type BuyerRow = {
  _id:           string;
  buyerNumber?:  string;
  fullName:      string;
  phone?:        string;
  email?:        string;
  kycStatus:     string;
  assignedAgent?: { fullName?: string } | null;
};

const LIMIT = 30;

export default function BuyersScreen() {
  const router = useRouter();
  const { terms: T } = useSaleSettings();

  const [query,     setQuery]     = useState('');
  const [kycTab,    setKycTab]    = useState<string>('');
  const q = useDebounced(query.trim(), 400);

  const fetchPage = useCallback(async (page: number): Promise<Page<BuyerRow>> => {
    const params: Record<string, string | number> = { page, limit: LIMIT };
    if (q) params.search = q;
    if (kycTab) params.kycStatus = kycTab;
    const { data } = await api.get('/sale/buyers', { params });
    const items: BuyerRow[] = Array.isArray(data?.data) ? data.data : [];
    return { items, hasMore: page < Number(data?.pages ?? 0) };
  }, [q, kycTab]);

  const { items: results, loading, refreshing, loadingMore, error, refresh, retry, loadMore } =
    usePagedList<BuyerRow>(fetchPage, `${q}|${kycTab}`, 'sales/buyers');

  const renderItem = useCallback(({ item }: { item: BuyerRow }) => {
    const sc = KYC_STATUS_STYLE[item.kycStatus] ?? KYC_STATUS_STYLE.pending;
    const contact = item.phone || item.email;
    return (
      <ListRow
        overline={item.buyerNumber}
        title={contact ? `${item.fullName} · ${contact}` : item.fullName}
        subtitle={refName(item.assignedAgent, 'fullName') || null}
        status={item.kycStatus}
        statusLabel={`KYC ${sc.label.toLowerCase()}`}
        statusTone={sc.tone}
        onPress={() => router.push(`/sales/buyers/${item._id}` as any)}
      />
    );
  }, [router]);

  const filtered = !!(kycTab || q);
  const tabs = [{ key: '', label: 'All' }, ...KYC_STATUSES.map(s => ({ key: s as string, label: `KYC ${KYC_STATUS_STYLE[s].label.toLowerCase()}` }))];

  return (
    <Screen>
      <SearchBar value={query} onChangeText={setQuery} placeholder="Name, phone, email" />
      <FilterTabs items={tabs} value={kycTab} onChange={setKycTab} />

      {loading ? <MilikLoader fullscreen /> : (
        <>
          {error && results.length > 0 ? <ErrorBanner message={error} onRetry={retry} /> : null}
          <FlatList
            data={results}
            keyExtractor={b => b._id}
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
                <EmptyState
                  icon="people-outline"
                  title={filtered ? 'No matches' : `No ${T.saleBuyers.toLowerCase()} yet`}
                  message={filtered
                    ? `No ${T.saleBuyers.toLowerCase()} match your filters.`
                    : `They appear here once a ${T.saleLead.toLowerCase()} converts.`}
                />
              )
            }
            ListFooterComponent={<LoadingFooter visible={loadingMore} />}
          />
        </>
      )}
    </Screen>
  );
}
