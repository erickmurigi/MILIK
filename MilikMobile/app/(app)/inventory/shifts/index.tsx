// Till shifts (POS sessions): who opened which till, takings, and the cash difference when it was closed.
// Opening and closing shifts is done on the till itself (/pos).
import { useCallback, useMemo, useState } from 'react';
import { FlatList, RefreshControl } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  Screen, FilterTabs, ListRow, RowSeparator, EmptyState, ErrorState, LoadingFooter, StatStrip, listStyles, theme, longList,
} from '../../../../components/milik';
import { usePmsList, useReloadOnFocus } from '../../../../hooks/usePmsList';
import { pageOf } from '../../../../utils/sales';
import { fmtDateTime, fmtKES } from '../../../../utils/pmsFormat';
import { SESSION_FILTERS, nameOf, signedMoney, userName, varianceText, type PosSession } from '../../../../utils/inventory';

type Summary = { open: number; variance: number; sales: number };
const parse = (data: any) => ({ ...pageOf<PosSession>(data), extra: (data?.summary ?? null) as Summary | null });

export default function ShiftsScreen() {
  const router = useRouter();
  const { status: initial } = useLocalSearchParams<{ status?: string }>();
  const [status, setStatus] = useState(() => (SESSION_FILTERS.some(f => f.key === initial) ? String(initial) : ''));
  const params = useMemo(() => ({ status: status || undefined }), [status]);
  const list = usePmsList<PosSession, Summary | null>({ path: '/pos/sessions', params, limit: 30, parse });
  useReloadOnFocus(useCallback(() => { list.reload(); }, [list.reload]));

  const renderItem = useCallback(({ item }: { item: PosSession }) => {
    const open = item.status === 'open';
    const v = Number(item.cashVariance || 0);
    return (
      <ListRow
        overline={item.sessionNumber}
        title={`${nameOf(item.till) || 'Till'} · ${userName(item.openedBy) || '—'}`}
        subtitle={`${nameOf(item.location) || '—'} · ${item.salesCount ?? 0} sale${item.salesCount === 1 ? '' : 's'}`}
        meta={open ? `Opened ${fmtDateTime(item.openedAt)}` : `Closed ${fmtDateTime(item.closedAt)}${v ? ` · cash ${varianceText(v)} ${signedMoney(v)}` : ' · cash balanced'}`}
        amount={fmtKES(item.totalSales ?? 0)}
        status={item.status}
        statusLabel={open ? 'Open' : 'Closed'}
        statusTone={open ? 'warning' : v < 0 ? 'danger' : 'neutral'}
        chevron
        onPress={() => router.push(`/inventory/shifts/${item._id}` as any)}
      />
    );
  }, [router]);

  const s = list.extra;
  return (
    <Screen>
      <FilterTabs items={SESSION_FILTERS} value={status} onChange={setStatus} />
      {list.loading ? <MilikLoader fullscreen /> : (
        <>
          {list.error && list.items.length > 0 ? <ErrorBanner message={list.error} onRetry={list.retry} /> : null}
          <FlatList
            data={list.items}
            keyExtractor={x => x._id}
            renderItem={renderItem}
            ItemSeparatorComponent={RowSeparator}
            contentContainerStyle={listStyles.contentNoFab}
            refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={theme.color.primary} />}
            {...longList}
            onEndReached={list.loadMore}
            onEndReachedThreshold={0.4}
            ListHeaderComponent={s ? <StatStrip items={[
              { label: 'Open now', value: String(s.open), tone: s.open ? 'warning' : undefined },
              { label: 'Sales', value: fmtKES(s.sales) },
              { label: 'Cash difference', value: signedMoney(s.variance), tone: s.variance < 0 ? 'danger' : s.variance > 0 ? 'success' : undefined },
            ]} /> : null}
            ListEmptyComponent={list.error ? <ErrorState message={list.error} onRetry={list.retry} /> : (
              <EmptyState icon="time-outline" title="No shifts" message={status ? 'No shifts match this filter.' : 'Shifts appear here once a till is opened.'} />
            )}
            ListFooterComponent={<LoadingFooter visible={list.loadingMore} />}
          />
        </>
      )}
    </Screen>
  );
}
