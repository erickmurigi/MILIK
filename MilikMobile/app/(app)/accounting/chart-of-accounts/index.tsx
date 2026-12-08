import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, SectionList, RefreshControl, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import {
  Screen, SearchBar, FilterTabs, ListRow, RowSeparator, EmptyState, ErrorState, listStyles, theme,
} from '../../../../components/milik';
import { fmtKES, apiError } from '../../../../utils/pmsFormat';

type Account = {
  _id: string;
  code: string;
  name: string;
  type: string;   // asset|liability|equity|income|expense
  group: string;
  subGroup?: string;
  balance: number;
  isHeader?: boolean;
  isPosting?: boolean;
  isActive?: boolean;
  normalBalanceSide?: 'debit' | 'credit';
};

const TYPE_ORDER = ['asset', 'liability', 'equity', 'income', 'expense'];
const TYPE_LABEL: Record<string, string> = {
  asset: 'Assets', liability: 'Liabilities', equity: 'Equity', income: 'Income', expense: 'Expenses',
};
const TYPE_FILTERS = ['all', ...TYPE_ORDER];

export default function ChartOfAccountsScreen() {
  const router = useRouter();
  const [accounts,   setAccounts]   = useState<Account[]>([]);
  const [loading,    setLoading]    = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error,      setError]      = useState<string | null>(null);
  const [search,     setSearch]     = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const hasLoaded = useRef(false);

  const load = useCallback(async (mode: 'initial' | 'refresh' = 'initial') => {
    mode === 'refresh' ? setRefreshing(true) : setLoading(true);
    try {
      const { data } = await api.get('/chart-of-accounts', {
        params: {
          search: search.trim() || undefined,
          type: typeFilter !== 'all' ? typeFilter : undefined,
        },
      });
      setAccounts(Array.isArray(data) ? data : []);
      setError(null);
    } catch (err) {
      setError(apiError(err, 'Could not load the chart of accounts.'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [search, typeFilter]);

  useEffect(() => {
    const t = setTimeout(() => load('initial'), 300);
    return () => clearTimeout(t);
  }, [load]);

  const sections = useMemo(() => {
    const byType = new Map<string, Account[]>();
    for (const acct of accounts) {
      if (acct.isActive === false) continue;
      const key = TYPE_ORDER.includes(acct.type) ? acct.type : 'asset';
      if (!byType.has(key)) byType.set(key, []);
      byType.get(key)!.push(acct);
    }
    return TYPE_ORDER
      .filter(t => byType.has(t))
      .map(t => ({
        title: TYPE_LABEL[t],
        data: byType.get(t)!.sort((a, b) => a.code.localeCompare(b.code)),
      }));
  }, [accounts]);

  const renderItem = useCallback(({ item }: { item: Account }) => (
    <ListRow
      title={item.name}
      subtitle={`${item.code}${item.subGroup ? ` · ${item.subGroup}` : ''}`}
      amount={fmtKES(item.balance)}
      amountTone={item.balance < 0 ? 'danger' : undefined}
      chevron
      onPress={() => router.push(`/accounting/chart-of-accounts/${item._id}` as any)}
    />
  ), [router]);

  // Only the very first load blanks the screen. Search and type changes reload in place, so the
  // search box keeps focus while the user types (it used to unmount on every keystroke).
  const firstLoad = loading && !hasLoaded.current;
  if (!loading) hasLoaded.current = true;

  const header = (
    <>
      <SearchBar value={search} onChangeText={setSearch} placeholder="Search by name or code" right={loading && !firstLoad ? <ActivityIndicator size="small" color={theme.color.textMuted} /> : undefined} />
      <FilterTabs items={TYPE_FILTERS.map(t => ({ key: t, label: t === 'all' ? 'All' : TYPE_LABEL[t] }))} value={typeFilter} onChange={setTypeFilter} />
    </>
  );

  if (firstLoad) return <Screen>{header}<MilikLoader fullscreen /></Screen>;

  return (
    <Screen>
      {header}
      {error ? (
        <ErrorState message={error} onRetry={() => load('initial')} />
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(item) => item._id}
          contentContainerStyle={listStyles.contentNoFab}
          keyboardShouldPersistTaps="handled"
          stickySectionHeadersEnabled={false}
          ItemSeparatorComponent={RowSeparator}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={theme.color.primary} />}
          renderSectionHeader={({ section }) => (
            <View style={styles.sectionHead}>
              <Text style={theme.type.overline}>{section.title}</Text>
              <Text style={styles.sectionCount}>{section.data.length}</Text>
            </View>
          )}
          renderItem={renderItem}
          ListEmptyComponent={
            <EmptyState
              icon="file-tray-outline"
              title="No accounts found"
              message={search.trim() || typeFilter !== 'all' ? 'No accounts match your filters.' : undefined}
            />
          }
        />
      )}
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  sectionHead:  { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.lg, paddingTop: space.lg, paddingBottom: space.sm, backgroundColor: color.background, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border },
  sectionCount: { fontSize: 12, color: color.textMuted, fontVariant: ['tabular-nums'] },
});
