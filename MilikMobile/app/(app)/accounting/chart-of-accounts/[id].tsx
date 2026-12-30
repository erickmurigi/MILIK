// One account's ledger, read-only: quick periods (month / quarter / year / all / custom), opening and closing balance,
// period debits and credits, a running balance on every row, newest first, a page at a time.
import { useCallback, useMemo, useState } from 'react';
import { View, Text, StyleSheet, FlatList, Switch } from 'react-native';
import { useLocalSearchParams, Stack } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import {
  Screen, SummaryHeader, Section, StatStrip, Segmented, FieldRow, ListRow, RowSeparator, Notice, EmptyState, ErrorState, LoadingFooter,
  listStyles, theme,
  longList,
} from '../../../../components/milik';
import { DateField } from '../../../../components/ui/DateField';
import { fmtKES, fmtDate, QUICK_PERIODS, periodCaption, quickPeriodRange, type QuickPeriod } from '../../../../utils/pmsFormat';
import { usePagedList, type Page } from '../../../../hooks/usePagedList';

type Account = { _id: string; code: string; name: string; type: string; normalBalanceSide?: 'debit' | 'credit' };

type Entry = {
  _id: string;
  transactionDate: string;
  debit: number;
  credit: number;
  runningBalance: number | null;
  displayNarration: string | null;
  category?: string;
  status?: string;
  isReversalEntry?: boolean;
  isReversedOriginal?: boolean;
  createdByName?: string | null;
};

type Direction = 'all' | 'debit' | 'credit';

export default function ChartAccountActivityScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [account,        setAccount]        = useState<Account | null>(null);
  const [opening,        setOpening]         = useState(0);
  const [closing,        setClosing]         = useState(0);
  const [totals,         setTotals]          = useState({ debit: 0, credit: 0 });
  const [headerLoading,  setHeaderLoading]   = useState(true);
  const [headerError,    setHeaderError]     = useState<string | null>(null);

  const [period,         setPeriod]          = useState<QuickPeriod>('all');
  const [custom,         setCustom]          = useState({ from: '', to: '' });
  const { from: startDate, to: endDate } = quickPeriodRange(period, custom);
  const pickPeriod = (p: QuickPeriod) => {
    // Custom starts from the dates on screen, so they can be adjusted
    if (p === 'custom') setCustom({ from: startDate, to: endDate });
    setPeriod(p);
  };
  const setDate = (k: 'from' | 'to', v: string) => { setCustom({ from: startDate, to: endDate, [k]: v }); setPeriod('custom'); };
  const [direction,      setDirection]       = useState<Direction>('all');
  const [includeReversed,setIncludeReversed] = useState(false);

  const fetchPage = useCallback(async (page: number): Promise<Page<Entry>> => {
    const { data } = await api.get(`/chart-of-accounts/${id}/activity`, {
      params: {
        page,
        limit: 30,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        direction: direction !== 'all' ? direction : undefined,
        includeReversed: includeReversed ? 'true' : undefined,
      },
    });
    const d = data?.data ?? {};
    setAccount(d.account ?? null);
    setOpening(Number(d.openingBalance ?? 0));
    setClosing(Number(d.closingBalance ?? 0));
    setTotals({ debit: Number(d.totals?.debit ?? 0), credit: Number(d.totals?.credit ?? 0) });
    setHeaderError(null);
    setHeaderLoading(false);
    return { items: d.entries ?? [], hasMore: page < Number(d.pages ?? 1) };
  }, [id, startDate, endDate, direction, includeReversed]);

  const resetKey = useMemo(
    () => `${startDate}|${endDate}|${direction}|${includeReversed}`,
    [startDate, endDate, direction, includeReversed],
  );

  const { items, loading, refreshing, loadingMore, error, refresh, retry, loadMore } = usePagedList(fetchPage, resetKey, 'accounting/chart-of-accounts/[id]');

  const renderItem = useCallback(({ item }: { item: Entry }) => {
    const isDebit = item.debit > 0;
    return (
      <View style={item.isReversedOriginal ? { opacity: 0.55 } : undefined}>
        <ListRow
          title={item.displayNarration || item.category || 'Transaction'}
          subtitle={[fmtDate(item.transactionDate), item.createdByName].filter(Boolean).join(' · ')}
          meta={item.runningBalance != null ? `Balance ${fmtKES(item.runningBalance)}` : null}
          amount={isDebit ? `Dr ${fmtKES(item.debit)}` : item.credit > 0 ? `Cr ${fmtKES(item.credit)}` : fmtKES(0)}
          status={item.isReversalEntry ? 'reversal' : item.isReversedOriginal ? 'reversed' : undefined}
          statusLabel={item.isReversalEntry ? 'Reversal' : item.isReversedOriginal ? 'Reversed' : undefined}
          statusTone="neutral"
        />
      </View>
    );
  }, []);

  if (headerLoading && loading) {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Account activity' }} />
        <MilikLoader fullscreen />
      </Screen>
    );
  }

  if (error && items.length === 0) {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Account activity' }} />
        <ErrorState message={headerError ?? error} onRetry={retry} />
      </Screen>
    );
  }

  return (
    <Screen>
      <Stack.Screen options={{ title: account?.name ?? 'Account activity' }} />

      <FlatList
        data={items}
        keyExtractor={(item) => item._id}
        renderItem={renderItem}
        ItemSeparatorComponent={RowSeparator}
        onRefresh={refresh}
        refreshing={refreshing}
        onEndReachedThreshold={0.4}
        {...longList}
        onEndReached={loadMore}
        contentContainerStyle={listStyles.contentNoFab}
        ListHeaderComponent={
          <View style={styles.head}>
            <SummaryHeader
              overline={account?.code}
              title={account?.name ?? '—'}
              subtitle={account?.type ? `${account.type.charAt(0).toUpperCase()}${account.type.slice(1)} account` : undefined}
              amount={fmtKES(closing)}
              amountCaption="closing balance"
            />
            <Section title="Period" right={<Text style={styles.caption}>{periodCaption(period, { from: startDate, to: endDate })}</Text>}>
              <View style={styles.body}>
                <Segmented items={QUICK_PERIODS} value={period} onChange={pickPeriod} icon="calendar-outline" />
                {period === 'custom' ? (
                  <FieldRow>
                    <View style={{ flex: 1 }}><DateField key={`f${startDate}`} label="From" value={startDate} onChange={v => setDate('from', v)} optional /></View>
                    <View style={{ flex: 1 }}><DateField key={`t${endDate}`} label="To" value={endDate} onChange={v => setDate('to', v)} optional /></View>
                  </FieldRow>
                ) : null}
                <StatStrip items={[
                  { label: 'Opening', value: fmtKES(opening) },
                  { label: 'Debits', value: fmtKES(totals.debit) },
                  { label: 'Credits', value: fmtKES(totals.credit) },
                  { label: 'Closing', value: fmtKES(closing) },
                ]} />
                <Segmented
                  items={[{ key: 'all', label: 'All' }, { key: 'debit', label: 'Debits' }, { key: 'credit', label: 'Credits' }] as const}
                  value={direction}
                  onChange={setDirection}
                />
                <View style={styles.switchRow}>
                  <Text style={styles.switchTxt}>Include reversed entries</Text>
                  <Switch value={includeReversed} onValueChange={setIncludeReversed} accessibilityLabel="Include reversed entries"
                    trackColor={{ false: theme.color.border, true: theme.color.primary }} thumbColor={theme.color.surface} />
                </View>
              </View>
            </Section>
            {error && items.length > 0 ? <Notice tone="danger" text={error} /> : null}
            <Text style={[theme.type.overline, styles.listTitle]}>Transactions</Text>
          </View>
        }
        ListFooterComponent={<LoadingFooter visible={loadingMore} />}
        ListEmptyComponent={
          !loading ? <EmptyState icon="receipt-outline" title="No transactions" message="Nothing posted in this range." /> : <LoadingFooter visible />
        }
      />
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  head:      { padding: space.lg, paddingBottom: 0, gap: space.md },
  body:      { paddingVertical: space.md, gap: space.md },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44 },
  switchTxt: { flex: 1, fontSize: 13.5, color: color.text },
  caption:   { fontSize: 12, color: color.textMuted },
  listTitle: { marginTop: space.sm, marginBottom: space.sm },
});
