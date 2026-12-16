import { useCallback, useMemo } from 'react';
import { FlatList, RefreshControl } from 'react-native';
import { useRouter } from 'expo-router';
import MilikLoader from '../../../components/ui/MilikLoader';
import { ErrorBanner } from '../../../components/ui/PmsStates';
import {
  Screen, ListRow, RowSeparator, StatStrip, EmptyState, ErrorState, LoadingFooter, listStyles, theme,
  longList,
} from '../../../components/milik';
import { usePmsList, useReloadOnFocus } from '../../../hooks/usePmsList';
import { fmtDate, fmtKES } from '../../../utils/pmsFormat';
import { pageOf } from '../../../utils/sales';

type Instalment = {
  _id: string; dealId?: string; dealNumber?: string; buyerName?: string; unit?: string;
  installmentNumber?: number; description?: string; dueDate?: string; daysLate: number; amount: number;
};

const parse = (data: any) => pageOf<Instalment>(data);

export default function OverdueInstalmentsScreen() {
  const router = useRouter();
  const listParams = useMemo(() => ({}), []);
  const list = usePmsList<Instalment>({ path: '/sale/reports/overdue-installments', params: listParams, limit: 30, parse });
  useReloadOnFocus(list.reload);

  const totalAmount = list.items.reduce((s, i) => s + Number(i.amount || 0), 0);

  const renderItem = useCallback(({ item }: { item: Instalment }) => {
    const what = item.description || (item.installmentNumber ? `Instalment #${item.installmentNumber}` : 'Instalment');
    return (
      <ListRow
        overline={item.dealNumber}
        title={item.buyerName || '—'}
        subtitle={item.unit ? `${what} · ${item.unit}` : what}
        meta={`Due ${fmtDate(item.dueDate)}`}
        amount={fmtKES(item.amount)}
        amountTone="danger"
        statusLabel={`${item.daysLate} day${item.daysLate === 1 ? '' : 's'} late`}
        statusTone={item.daysLate > 30 ? 'danger' : 'warning'}
        onPress={item.dealId ? () => router.push(`/sales/deals/${item.dealId}` as any) : undefined}
      />
    );
  }, [router]);

  return (
    <Screen>
      {list.loading ? <MilikLoader fullscreen /> : (
        <>
          {list.error && list.items.length > 0 ? <ErrorBanner message={list.error} onRetry={list.retry} /> : null}
          <FlatList
            data={list.items}
            keyExtractor={i => i._id}
            renderItem={renderItem}
            ItemSeparatorComponent={RowSeparator}
            contentContainerStyle={listStyles.contentNoFab}
            refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={theme.color.primary} />}
            {...longList}
            onEndReached={list.loadMore}
            onEndReachedThreshold={0.3}
            ListHeaderComponent={list.total > 0 ? (
              <StatStrip items={[
                { label: 'Overdue instalments', value: String(list.total) },
                { label: 'Amount shown', value: fmtKES(totalAmount), tone: 'danger' },
              ]} />
            ) : null}
            ListEmptyComponent={
              list.error ? <ErrorState message={list.error} onRetry={list.retry} /> : (
                <EmptyState icon="checkmark-circle-outline" title="Nothing overdue" message="Every instalment is up to date." />
              )
            }
            ListFooterComponent={<LoadingFooter visible={list.loadingMore} />}
          />
        </>
      )}
    </Screen>
  );
}
