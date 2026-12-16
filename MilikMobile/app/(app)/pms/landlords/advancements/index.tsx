import { useCallback, useMemo } from 'react';
import { FlatList, RefreshControl } from 'react-native';
import { useRouter, useLocalSearchParams, Stack } from 'expo-router';
import api from '../../../../../services/api';
import MilikLoader from '../../../../../components/ui/MilikLoader';
import {
  Screen, StatStrip, ListRow, RowSeparator, EmptyState, ErrorState, LoadingFooter, listStyles, theme,
  longList,
} from '../../../../../components/milik';
import { usePagedList, Page } from '../../../../../hooks/usePagedList';
import { fmtKES } from '../../../../../utils/pmsFormat';
import { ADVANCEMENT_STATUS_CFG, ADVANCE_TYPE_LABEL } from '../../../../../constants/landlordAdvancement';

type Advancement = {
  _id:                string;
  title:              string;
  referenceNo:        string;
  advanceType:        string;
  status:             string; // computed lifecycle status — see serializeAdvancement
  amount:             number;
  balanceOutstanding: number;
  disbursementDate?:  string;
  landlord?:          { landlordName?: string } | null;
  property?:          { propertyName?: string; name?: string } | null;
};

const LIMIT = 30;

export default function LandlordAdvancementsScreen() {
  const router = useRouter();
  const { landlord: landlordParam } = useLocalSearchParams<{ landlord?: string }>();

  const fetchPage = useCallback(async (page: number): Promise<Page<Advancement>> => {
    const params: Record<string, string | number> = { page, limit: LIMIT };
    if (landlordParam) params.landlord = landlordParam;
    // No DB-level status filter sent from this screen — the backend computes "status" per
    // row (resolveLifecycleStatus) rather than storing it, so filtering happens client-side
    // below once the page is in hand, not via a query param.
    const { data } = await api.get('/landlord-advancements', { params });
    const items: Advancement[] = Array.isArray(data?.data) ? data.data : [];
    return { items, hasMore: page < Number(data?.pages ?? 0) };
  }, [landlordParam]);

  const { items, loading, refreshing, loadingMore, error, refresh, retry, loadMore } =
    usePagedList<Advancement>(fetchPage, `${landlordParam ?? ''}`, 'pms/landlords/advancements');

  const totalOutstanding = useMemo(
    () => items.reduce((sum, a) => sum + (a.advanceType === 'future_recoverable' ? Number(a.balanceOutstanding || 0) : 0), 0),
    [items],
  );

  const renderItem = ({ item }: { item: Advancement }) => {
    const sc = ADVANCEMENT_STATUS_CFG[item.status] ?? ADVANCEMENT_STATUS_CFG.draft;
    const propName = item.property?.propertyName ?? item.property?.name ?? '';
    const owing = item.advanceType === 'future_recoverable' && item.balanceOutstanding > 0.009;
    return (
      <ListRow
        overline={item.referenceNo}
        title={item.title}
        subtitle={[
          ADVANCE_TYPE_LABEL[item.advanceType] ?? item.advanceType,
          !landlordParam ? item.landlord?.landlordName : null,
          propName,
        ].filter(Boolean).join(' · ')}
        meta={owing ? `Outstanding ${fmtKES(item.balanceOutstanding)}` : null}
        amount={fmtKES(item.amount)}
        statusLabel={sc.label}
        statusTone={sc.tone}
        onPress={() => router.push(`/pms/landlords/advancements/${item._id}` as any)}
      />
    );
  };

  return (
    <>
      <Stack.Screen options={{ title: 'Advancements' }} />
      <Screen>
        {items.length > 0 ? (
          <StatStrip items={[{ label: 'Outstanding (loaded rows)', value: fmtKES(totalOutstanding), tone: totalOutstanding > 0.009 ? 'warning' : undefined }]} />
        ) : null}

        {loading ? (
          <MilikLoader fullscreen />
        ) : (
          <FlatList
            data={items}
            keyExtractor={a => a._id}
            renderItem={renderItem}
            ItemSeparatorComponent={RowSeparator}
            contentContainerStyle={listStyles.contentNoFab}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={theme.color.primary} />}
            {...longList}
            onEndReached={loadMore}
            onEndReachedThreshold={0.3}
            ListEmptyComponent={
              error
                ? <ErrorState message={error} onRetry={retry} />
                : <EmptyState icon="trending-up-outline" title="No advancements" message="Advances to landlords are created on the web app and show here." />
            }
            ListFooterComponent={<LoadingFooter visible={loadingMore} />}
          />
        )}
      </Screen>
    </>
  );
}
