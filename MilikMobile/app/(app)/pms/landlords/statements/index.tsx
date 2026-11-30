import { useCallback, useState } from 'react';
import {
  View, Text, StyleSheet, TextInput, FlatList,
  TouchableOpacity, ActivityIndicator, RefreshControl, ScrollView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, useLocalSearchParams, Stack } from 'expo-router';
import { useSelector } from 'react-redux';
import { RootState } from '../../../../../redux/store';
import { Colors } from '../../../../../constants/colors';
import api from '../../../../../services/api';
import MilikLoader from '../../../../../components/ui/MilikLoader';
import ListErrorState from '../../../../../components/ui/ListErrorState';
import { usePagedList, useDebounced, Page } from '../../../../../hooks/usePagedList';
import { fmtKES, fmtDate } from '../../../../../utils/pmsFormat';
import { STATEMENT_STATUS_CFG, STATEMENT_TABS } from '../../../../../constants/processedStatement';

type Statement = {
  _id:                string;
  periodStart?:       string;
  periodEnd?:          string;
  status:              string;
  isNegativeStatement?: boolean;
  netAmountDue?:       number;
  balanceDue?:         number;
  amountPayableByLandlordToManager?: number;
  amountRecovered?:    number;
  commissionGrossAmount?: number;
  landlord?: { landlordName?: string } | null;
  property?: { propertyCode?: string; propertyName?: string; name?: string } | null;
};

const LIMIT = 30;
type TabKey = typeof STATEMENT_TABS[number]['key'];

export default function ProcessedStatementsListScreen() {
  const router = useRouter();
  const { company } = useSelector((s: RootState) => s.auth);
  const { landlordId: landlordIdParam, landlordName } =
    useLocalSearchParams<{ landlordId?: string; landlordName?: string }>();

  const [query, setQuery] = useState('');
  const [tab,   setTab]   = useState<TabKey>('all');
  const q = useDebounced(query.trim(), 400);
  const businessId = company?._id;

  const fetchPage = useCallback(async (page: number): Promise<Page<Statement>> => {
    if (!businessId) return { items: [], hasMore: false };
    const params: Record<string, string | number> = { page, limit: LIMIT };
    if (q) params.search = q;
    if (tab !== 'all') params.tab = tab;
    if (landlordIdParam) params.landlord = landlordIdParam;

    const { data } = await api.get(`/processed-statements/business/${businessId}`, { params });
    const items: Statement[] = Array.isArray(data?.statements) ? data.statements : [];
    return { items, hasMore: page < Number(data?.pages ?? 0) };
  }, [businessId, q, tab, landlordIdParam]);

  const { items: results, loading, refreshing, loadingMore, error, refresh, retry, loadMore } =
    usePagedList<Statement>(fetchPage, `${businessId}|${q}|${tab}|${landlordIdParam}`);

  const renderItem = ({ item }: { item: Statement }) => {
    const sc = STATEMENT_STATUS_CFG[item.status] ?? STATEMENT_STATUS_CFG.unpaid;
    const propName = item.property?.propertyName || item.property?.name || '';
    const isNegative = !!item.isNegativeStatement;
    const amount = isNegative
      ? Number(item.amountPayableByLandlordToManager ?? 0) - Number(item.amountRecovered ?? 0)
      : Number(item.balanceDue ?? 0);

    return (
      <TouchableOpacity
        style={styles.card}
        activeOpacity={0.75}
        onPress={() => router.push(`/pms/landlords/statements/${item._id}` as any)}
      >
        <View style={styles.cardBody}>
          <View style={styles.cardTop}>
            <Text style={styles.landlordName} numberOfLines={1}>{item.landlord?.landlordName || 'Unknown Landlord'}</Text>
            <View style={[styles.badge, { backgroundColor: sc.bg }]}>
              <Text style={[styles.badgeText, { color: sc.color }]}>{sc.label.toUpperCase()}</Text>
            </View>
          </View>
          <Text style={styles.meta} numberOfLines={1}>
            {propName}{item.periodStart ? ` · ${fmtDate(item.periodStart)} – ${fmtDate(item.periodEnd)}` : ''}
          </Text>
          <Text style={[styles.amount, { color: isNegative ? Colors.danger : amount > 0.009 ? Colors.danger : Colors.success }]}>
            {isNegative ? 'Landlord owes: ' : amount > 0.009 ? 'Balance due: ' : ''}{fmtKES(amount < 0 ? 0 : amount)}
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={16} color={Colors.textMuted} />
      </TouchableOpacity>
    );
  };

  return (
    <>
      <Stack.Screen options={{ title: landlordName ? `Statements · ${landlordName}` : 'Landlord Statements' }} />
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <View style={styles.searchWrap}>
          <Ionicons name="search-outline" size={18} color={Colors.textMuted} />
          <TextInput
            style={styles.searchInput}
            placeholder="Landlord, property, invoice no..."
            placeholderTextColor={Colors.textMuted}
            value={query}
            onChangeText={setQuery}
            returnKeyType="search"
            autoCorrect={false}
          />
          {query ? (
            <TouchableOpacity onPress={() => setQuery('')} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Ionicons name="close-circle" size={18} color={Colors.textMuted} />
            </TouchableOpacity>
          ) : null}
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ flexGrow: 0 }}
          contentContainerStyle={styles.tabsRow}
        >
          {STATEMENT_TABS.map(t => (
            <TouchableOpacity
              key={t.key}
              style={[styles.tab, tab === t.key && styles.tabActive]}
              onPress={() => setTab(t.key)}
            >
              <Text style={[styles.tabText, tab === t.key && styles.tabTextActive]}>{t.label}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        {loading ? (
          <MilikLoader fullscreen />
        ) : (
          <FlatList
            data={results}
            keyExtractor={s => s._id}
            renderItem={renderItem}
            contentContainerStyle={styles.list}
            ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={Colors.primary} />}
            onEndReached={loadMore}
            onEndReachedThreshold={0.3}
            ListEmptyComponent={
              error ? (
                <ListErrorState message={error} onRetry={retry} />
              ) : (
                <View style={styles.centered}>
                  <Ionicons name="document-text-outline" size={48} color={Colors.border} />
                  <Text style={styles.emptyText}>No statements found</Text>
                </View>
              )
            }
            ListFooterComponent={loadingMore ? (
              <View style={{ padding: 20, alignItems: 'center' }}>
                <ActivityIndicator size="small" color={Colors.primary} />
              </View>
            ) : null}
          />
        )}
      </SafeAreaView>
    </>
  );
}

const styles = StyleSheet.create({
  safe:      { flex: 1, backgroundColor: Colors.background },
  centered:  { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, paddingTop: 60 },
  emptyText: { fontSize: 15, color: Colors.textMuted },

  searchWrap: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    margin: 16, marginBottom: 10,
    backgroundColor: Colors.white,
    borderRadius: 14, borderWidth: 1.5, borderColor: Colors.border,
    paddingHorizontal: 14, height: 50,
  },
  searchInput: { flex: 1, fontSize: 15, color: Colors.text },

  tabsRow: { flexDirection: 'row', paddingHorizontal: 16, gap: 8, marginBottom: 10 },
  tab: {
    paddingHorizontal: 14, paddingVertical: 7,
    borderRadius: 20, backgroundColor: Colors.white,
    borderWidth: 1, borderColor: Colors.border,
  },
  tabActive:     { backgroundColor: Colors.primary, borderColor: Colors.primary },
  tabText:       { fontSize: 12, fontWeight: '600', color: Colors.textSecondary },
  tabTextActive: { color: Colors.white },

  list: { paddingHorizontal: 16, paddingBottom: 32 },

  card: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    backgroundColor: Colors.white,
    borderRadius: 14, borderWidth: 1, borderColor: Colors.border,
    padding: 14,
  },
  cardBody: { flex: 1, gap: 4 },
  cardTop:  { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  landlordName: { fontSize: 15, fontWeight: '700', color: Colors.text, flex: 1 },
  badge:     { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  badgeText: { fontSize: 9, fontWeight: '800', letterSpacing: 0.3 },
  meta:      { fontSize: 12, color: Colors.textMuted },
  amount:    { fontSize: 13, fontWeight: '800' },
});
