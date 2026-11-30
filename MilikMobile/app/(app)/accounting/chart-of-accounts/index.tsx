import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View, Text, StyleSheet, TextInput, TouchableOpacity, SectionList, RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import ListErrorState from '../../../../components/ui/ListErrorState';
import { fmtKES, apiError } from '../../../../utils/pmsFormat';

const AC = '#064E3B';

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

  if (loading) {
    return <SafeAreaView style={styles.safe} edges={['bottom']}><MilikLoader fullscreen /></SafeAreaView>;
  }

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <View style={styles.searchRow}>
        <Ionicons name="search" size={16} color="#94A3B8" />
        <TextInput
          style={styles.searchInput}
          placeholder="Search by name or code..."
          placeholderTextColor="#94A3B8"
          value={search}
          onChangeText={setSearch}
        />
      </View>

      <View style={styles.filterRow}>
        {TYPE_FILTERS.map(t => (
          <TouchableOpacity
            key={t}
            style={[styles.filterChip, typeFilter === t && styles.filterChipActive]}
            onPress={() => setTypeFilter(t)}
          >
            <Text style={[styles.filterChipText, typeFilter === t && styles.filterChipTextActive]}>
              {t === 'all' ? 'All' : TYPE_LABEL[t]}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {error ? (
        <ListErrorState message={error} onRetry={() => load('initial')} />
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(item) => item._id}
          contentContainerStyle={styles.listContent}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={AC} />}
          renderSectionHeader={({ section }) => (
            <Text style={styles.sectionHeader}>{section.title.toUpperCase()}</Text>
          )}
          renderItem={({ item }) => (
            <TouchableOpacity
              style={styles.row}
              activeOpacity={0.7}
              onPress={() => router.push(`/accounting/chart-of-accounts/${item._id}` as any)}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.rowName}>{item.name}</Text>
                <Text style={styles.rowCode}>{item.code}{item.subGroup ? ` · ${item.subGroup}` : ''}</Text>
              </View>
              <Text style={[styles.rowBalance, item.balance < 0 && { color: '#DC2626' }]}>
                {fmtKES(item.balance)}
              </Text>
              <Ionicons name="chevron-forward" size={16} color="#CBD5E1" />
            </TouchableOpacity>
          )}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Ionicons name="file-tray-outline" size={36} color="#CBD5E1" />
              <Text style={styles.emptyText}>No accounts found</Text>
            </View>
          }
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#F8FAFC' },
  searchRow: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: '#fff', borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0',
    marginHorizontal: 16, marginTop: 12, paddingHorizontal: 12, paddingVertical: 10,
  },
  searchInput: { flex: 1, fontSize: 14, color: '#0F172A' },
  filterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 16, paddingVertical: 10 },
  filterChip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 20, backgroundColor: '#fff', borderWidth: 1, borderColor: '#E2E8F0' },
  filterChipActive: { backgroundColor: AC, borderColor: AC },
  filterChipText: { fontSize: 12, fontWeight: '700', color: '#475569' },
  filterChipTextActive: { color: '#fff' },
  listContent: { paddingHorizontal: 16, paddingBottom: 32 },
  sectionHeader: {
    fontSize: 11, fontWeight: '800', letterSpacing: 1, color: '#94A3B8',
    marginTop: 16, marginBottom: 6,
  },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    backgroundColor: '#fff', borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0',
    paddingHorizontal: 14, paddingVertical: 12, marginBottom: 8,
  },
  rowName:    { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  rowCode:    { fontSize: 11, color: '#94A3B8', marginTop: 2 },
  rowBalance: { fontSize: 13, fontWeight: '800', color: '#0F172A' },
  empty: { alignItems: 'center', paddingTop: 60, gap: 10 },
  emptyText: { fontSize: 13, color: '#94A3B8' },
});
