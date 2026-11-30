import { useCallback, useMemo, useState } from 'react';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity, Switch, ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, Stack } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import ListErrorState from '../../../../components/ui/ListErrorState';
import { DateField } from '../../../../components/ui/DateField';
import { fmtKES, fmtDate, apiError } from '../../../../utils/pmsFormat';
import { usePagedList, type Page } from '../../../../hooks/usePagedList';

const AC = '#064E3B';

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

  const [startDate,      setStartDate]       = useState('');
  const [endDate,        setEndDate]         = useState('');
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

  const { items, loading, refreshing, loadingMore, error, refresh, retry, loadMore } = usePagedList(fetchPage, resetKey);

  if (headerLoading && loading) {
    return (
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <Stack.Screen options={{ title: 'Account Activity' }} />
        <MilikLoader fullscreen />
      </SafeAreaView>
    );
  }

  if (error && items.length === 0) {
    return (
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <Stack.Screen options={{ title: 'Account Activity' }} />
        <ListErrorState message={headerError ?? error} onRetry={retry} />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <Stack.Screen options={{ title: account?.name ?? 'Account Activity' }} />

      <FlatList
        data={items}
        keyExtractor={(item) => item._id}
        onRefresh={refresh}
        refreshing={refreshing}
        onEndReachedThreshold={0.4}
        onEndReached={loadMore}
        contentContainerStyle={styles.listContent}
        ListHeaderComponent={
          <View>
            <View style={styles.heroCard}>
              <Text style={styles.heroCode}>{account?.code}</Text>
              <Text style={styles.heroName}>{account?.name}</Text>
              <View style={styles.heroRow}>
                <View style={styles.heroCell}>
                  <Text style={styles.heroLabel}>Opening</Text>
                  <Text style={styles.heroValue}>{fmtKES(opening)}</Text>
                </View>
                <View style={styles.heroCell}>
                  <Text style={styles.heroLabel}>Closing</Text>
                  <Text style={[styles.heroValue, { color: '#A7F3D0' }]}>{fmtKES(closing)}</Text>
                </View>
              </View>
              <View style={styles.heroRow}>
                <View style={styles.heroCell}>
                  <Text style={styles.heroLabel}>Debit</Text>
                  <Text style={styles.heroValueSmall}>{fmtKES(totals.debit)}</Text>
                </View>
                <View style={styles.heroCell}>
                  <Text style={styles.heroLabel}>Credit</Text>
                  <Text style={styles.heroValueSmall}>{fmtKES(totals.credit)}</Text>
                </View>
              </View>
            </View>

            <View style={styles.filtersCard}>
              <View style={styles.dateRow}>
                <View style={{ flex: 1 }}><DateField label="FROM" value={startDate} onChange={setStartDate} optional /></View>
                <View style={{ flex: 1 }}><DateField label="TO" value={endDate} onChange={setEndDate} optional /></View>
              </View>
              <View style={styles.chipRow}>
                {(['all', 'debit', 'credit'] as Direction[]).map(d => (
                  <TouchableOpacity
                    key={d}
                    style={[styles.chip, direction === d && styles.chipActive]}
                    onPress={() => setDirection(d)}
                  >
                    <Text style={[styles.chipText, direction === d && styles.chipTextActive]}>
                      {d === 'all' ? 'All' : d === 'debit' ? 'Debit' : 'Credit'}
                    </Text>
                  </TouchableOpacity>
                ))}
                <View style={styles.reversedToggle}>
                  <Text style={styles.reversedLabel}>Include reversed</Text>
                  <Switch value={includeReversed} onValueChange={setIncludeReversed} trackColor={{ false: '#E2E8F0', true: AC }} thumbColor="#fff" />
                </View>
              </View>
            </View>

            {error && items.length > 0 ? (
              <Text style={styles.inlineError}>{error}</Text>
            ) : null}
          </View>
        }
        renderItem={({ item }) => (
          <View style={[styles.entryRow, item.isReversedOriginal && styles.entryRowDimmed]}>
            <View style={{ flex: 1 }}>
              <Text style={styles.entryNarration} numberOfLines={2}>
                {item.displayNarration || item.category || 'Transaction'}
              </Text>
              <Text style={styles.entryMeta}>
                {fmtDate(item.transactionDate)}
                {item.createdByName ? ` · ${item.createdByName}` : ''}
                {item.isReversalEntry ? ' · Reversal' : ''}
                {item.isReversedOriginal ? ' · Reversed' : ''}
              </Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              {item.debit > 0 ? <Text style={styles.debitText}>+{fmtKES(item.debit)}</Text> : null}
              {item.credit > 0 ? <Text style={styles.creditText}>-{fmtKES(item.credit)}</Text> : null}
              {item.runningBalance != null ? (
                <Text style={styles.runningBalance}>{fmtKES(item.runningBalance)}</Text>
              ) : null}
            </View>
          </View>
        )}
        ListFooterComponent={loadingMore ? <ActivityIndicator color={AC} style={{ marginVertical: 16 }} /> : null}
        ListEmptyComponent={
          !loading ? (
            <View style={styles.empty}>
              <Ionicons name="receipt-outline" size={36} color="#CBD5E1" />
              <Text style={styles.emptyText}>No transactions in this range</Text>
            </View>
          ) : null
        }
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#F8FAFC' },
  listContent: { padding: 16, paddingBottom: 32 },

  heroCard: { backgroundColor: AC, borderRadius: 18, padding: 18, gap: 4 },
  heroCode: { fontSize: 11, fontWeight: '700', color: 'rgba(255,255,255,0.6)', letterSpacing: 1 },
  heroName: { fontSize: 18, fontWeight: '900', color: '#fff', marginBottom: 8 },
  heroRow:  { flexDirection: 'row', gap: 10, marginTop: 6 },
  heroCell: { flex: 1 },
  heroLabel: { fontSize: 10, color: 'rgba(255,255,255,0.55)', fontWeight: '700', letterSpacing: 0.5 },
  heroValue: { fontSize: 18, fontWeight: '900', color: '#fff', marginTop: 2 },
  heroValueSmall: { fontSize: 13, fontWeight: '700', color: 'rgba(255,255,255,0.85)', marginTop: 2 },

  filtersCard: {
    backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E2E8F0',
    padding: 14, gap: 12, marginTop: 14,
  },
  dateRow: { flexDirection: 'row', gap: 10 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 20, backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0' },
  chipActive: { backgroundColor: AC, borderColor: AC },
  chipText: { fontSize: 12, fontWeight: '700', color: '#475569' },
  chipTextActive: { color: '#fff' },
  reversedToggle: { flexDirection: 'row', alignItems: 'center', gap: 6, marginLeft: 'auto' },
  reversedLabel: { fontSize: 12, fontWeight: '600', color: '#475569' },

  inlineError: { color: '#DC2626', fontSize: 12, marginTop: 10, textAlign: 'center' },

  entryRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    backgroundColor: '#fff', borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0',
    paddingHorizontal: 14, paddingVertical: 12, marginTop: 10,
  },
  entryRowDimmed: { opacity: 0.55 },
  entryNarration: { fontSize: 13, fontWeight: '700', color: '#0F172A' },
  entryMeta: { fontSize: 11, color: '#94A3B8', marginTop: 2 },
  debitText:  { fontSize: 13, fontWeight: '800', color: '#059669' },
  creditText: { fontSize: 13, fontWeight: '800', color: '#DC2626' },
  runningBalance: { fontSize: 11, color: '#94A3B8', marginTop: 2 },

  empty: { alignItems: 'center', paddingTop: 60, gap: 10 },
  emptyText: { fontSize: 13, color: '#94A3B8' },
});
