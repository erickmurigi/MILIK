import { useCallback, useState } from 'react';
import {
  View, Text, StyleSheet, FlatList, TextInput, TouchableOpacity,
  ActivityIndicator, RefreshControl, ScrollView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, useLocalSearchParams, Stack } from 'expo-router';
import { Colors } from '../../../../../constants/colors';
import api from '../../../../../services/api';
import MilikLoader from '../../../../../components/ui/MilikLoader';
import ListErrorState from '../../../../../components/ui/ListErrorState';
import { usePagedList, useDebounced, Page } from '../../../../../hooks/usePagedList';
import { fmtKES, fmtDate } from '../../../../../utils/pmsFormat';
import { RECEIPT_STATUS_CFG, RECEIPT_CATEGORY_OPTIONS } from '../../../../../constants/landlordReceipt';

type LandlordReceiptRow = {
  _id:              string;
  receiptNumber:    string;
  receiptDate:      string;
  amount:           number;
  category:         string;
  status:           string;
  referenceNumber?: string;
  landlord?:        { landlordName?: string } | null;
  property?:        { propertyName?: string; propertyCode?: string } | null;
};

const STATUS_TABS = ['all', 'draft', 'posted', 'reversed'] as const;
type StatusTab = typeof STATUS_TABS[number];

const CATEGORY_LABEL = Object.fromEntries(RECEIPT_CATEGORY_OPTIONS.map(c => [c.key, c.label]));

const LIMIT = 30;

export default function LandlordReceiptsScreen() {
  const router = useRouter();
  const { landlord: landlordParam, landlordName } = useLocalSearchParams<{ landlord?: string; landlordName?: string }>();

  const [query,        setQuery]        = useState('');
  const [statusTab,    setStatusTab]    = useState<StatusTab>('all');
  const [categoryTab,  setCategoryTab]  = useState('all');
  const q = useDebounced(query.trim(), 400);

  const fetchPage = useCallback(async (page: number): Promise<Page<LandlordReceiptRow>> => {
    const params: Record<string, string | number> = { page, limit: LIMIT };
    if (q) params.search = q;
    if (landlordParam) params.landlord = landlordParam;
    if (categoryTab !== 'all') params.category = categoryTab;
    // The backend already hides reversed receipts by default unless includeReversed=true —
    // only pass a status filter for a specific tab, never force "not reversed" ourselves.
    if (statusTab === 'reversed') { params.status = 'reversed'; params.includeReversed = 'true'; }
    else if (statusTab !== 'all') params.status = statusTab;

    const { data } = await api.get('/landlord-receipts', { params });
    const items: LandlordReceiptRow[] = Array.isArray(data?.data) ? data.data : [];
    return { items, hasMore: page < Number(data?.pages ?? 0) };
  }, [q, statusTab, categoryTab, landlordParam]);

  const { items: results, loading, refreshing, loadingMore, error, refresh, retry, loadMore } =
    usePagedList<LandlordReceiptRow>(fetchPage, `${q}|${statusTab}|${categoryTab}|${landlordParam ?? ''}`);

  const renderItem = ({ item }: { item: LandlordReceiptRow }) => {
    const sc = RECEIPT_STATUS_CFG[item.status] ?? RECEIPT_STATUS_CFG.draft;
    return (
      <TouchableOpacity
        style={styles.card}
        activeOpacity={0.75}
        onPress={() => router.push(`/pms/landlords/receipts/${item._id}` as any)}
      >
        <View style={styles.cardBody}>
          <View style={styles.cardTop}>
            <Text style={styles.receiptNum} numberOfLines={1}>{item.receiptNumber}</Text>
            <View style={[styles.badge, { backgroundColor: sc.bg }]}>
              <Text style={[styles.badgeTxt, { color: sc.color }]}>{sc.label}</Text>
            </View>
          </View>
          <Text style={styles.meta} numberOfLines={1}>
            {[item.landlord?.landlordName, item.property?.propertyName].filter(Boolean).join(' · ') || '—'}
          </Text>
          <View style={styles.cardBottom}>
            <Text style={styles.category}>{CATEGORY_LABEL[item.category] ?? item.category}</Text>
            <Text style={styles.amount}>{fmtKES(item.amount)}</Text>
          </View>
          <Text style={styles.date}>{fmtDate(item.receiptDate)}</Text>
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <>
      <Stack.Screen options={{ title: landlordName ? `Receipts · ${landlordName}` : 'Landlord Receipts' }} />
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <View style={styles.searchWrap}>
          <Ionicons name="search-outline" size={18} color={Colors.textMuted} />
          <TextInput
            style={styles.searchInput}
            placeholder="Receipt no., reference, narration..."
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

        <View style={styles.tabsRow}>
          {STATUS_TABS.map(s => (
            <TouchableOpacity key={s} style={[styles.tab, statusTab === s && styles.tabActive]} onPress={() => setStatusTab(s)}>
              <Text style={[styles.tabText, statusTab === s && styles.tabTextActive]}>
                {s === 'all' ? 'All' : (RECEIPT_STATUS_CFG[s]?.label ?? s)}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        <ScrollView
          horizontal showsHorizontalScrollIndicator={false}
          style={{ flexGrow: 0 }} contentContainerStyle={styles.chipsRow}
          keyboardShouldPersistTaps="handled"
        >
          <TouchableOpacity style={[styles.chip, categoryTab === 'all' && styles.chipActive]} onPress={() => setCategoryTab('all')}>
            <Text style={[styles.chipText, categoryTab === 'all' && styles.chipTextActive]}>All Categories</Text>
          </TouchableOpacity>
          {RECEIPT_CATEGORY_OPTIONS.map(c => (
            <TouchableOpacity key={c.key} style={[styles.chip, categoryTab === c.key && styles.chipActive]} onPress={() => setCategoryTab(c.key)}>
              <Text style={[styles.chipText, categoryTab === c.key && styles.chipTextActive]}>{c.label}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        {loading ? (
          <MilikLoader fullscreen />
        ) : (
          <FlatList
            data={results}
            keyExtractor={r => r._id}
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
                  <Ionicons name="receipt-outline" size={48} color={Colors.border} />
                  <Text style={styles.emptyText}>No landlord receipts found</Text>
                </View>
              )
            }
            ListFooterComponent={loadingMore ? (
              <View style={{ padding: 20, alignItems: 'center' }}><ActivityIndicator size="small" color={Colors.primary} /></View>
            ) : null}
          />
        )}

        <TouchableOpacity
          style={styles.fab}
          activeOpacity={0.85}
          onPress={() => router.push({
            pathname: '/pms/landlords/receipts/new' as any,
            params: landlordParam ? { landlord: landlordParam, landlordName: landlordName ?? '' } : {},
          })}
        >
          <Ionicons name="add" size={26} color={Colors.white} />
        </TouchableOpacity>
      </SafeAreaView>
    </>
  );
}

const styles = StyleSheet.create({
  safe:      { flex: 1, backgroundColor: Colors.background },
  centered:  { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, paddingTop: 60 },
  emptyText: { fontSize: 15, color: Colors.textMuted },
  list:      { paddingHorizontal: 16, paddingBottom: 100 },

  searchWrap: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    margin: 16, marginBottom: 10,
    backgroundColor: Colors.white,
    borderRadius: 14, borderWidth: 1.5, borderColor: Colors.border,
    paddingHorizontal: 14, height: 50,
  },
  searchInput: { flex: 1, fontSize: 15, color: Colors.text },

  tabsRow: { flexDirection: 'row', flexGrow: 0, paddingHorizontal: 16, gap: 8, marginBottom: 10 },
  tab: {
    paddingHorizontal: 14, paddingVertical: 7,
    borderRadius: 20, backgroundColor: Colors.white,
    borderWidth: 1, borderColor: Colors.border,
  },
  tabActive:     { backgroundColor: Colors.primary, borderColor: Colors.primary },
  tabText:       { fontSize: 12, fontWeight: '600', color: Colors.textSecondary },
  tabTextActive: { color: Colors.white },

  chipsRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingBottom: 10, gap: 8 },
  chip: {
    paddingHorizontal: 12, height: 32, borderRadius: 16,
    backgroundColor: Colors.white, borderWidth: 1, borderColor: Colors.border,
    alignItems: 'center', justifyContent: 'center',
  },
  chipActive:     { backgroundColor: Colors.primary, borderColor: Colors.primary },
  chipText:       { fontSize: 12, fontWeight: '600', color: Colors.textSecondary },
  chipTextActive: { color: Colors.white },

  card: {
    backgroundColor: Colors.white, borderRadius: 14,
    borderWidth: 1, borderColor: Colors.border, padding: 14,
  },
  cardBody: { gap: 4 },
  cardTop:  { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  receiptNum: { fontSize: 15, fontWeight: '700', color: Colors.text, flex: 1, marginRight: 8 },
  badge:      { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 7 },
  badgeTxt:   { fontSize: 10, fontWeight: '800' },
  meta:       { fontSize: 12, color: Colors.textMuted },
  cardBottom: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 2 },
  category:   { fontSize: 12, fontWeight: '600', color: Colors.textSecondary },
  amount:     { fontSize: 15, fontWeight: '800', color: Colors.success },
  date:       { fontSize: 11, color: Colors.textMuted },

  fab: {
    position: 'absolute', bottom: 28, right: 20,
    width: 56, height: 56, borderRadius: 28,
    backgroundColor: Colors.primary,
    alignItems: 'center', justifyContent: 'center',
    shadowColor: '#000', shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25, shadowRadius: 8, elevation: 8,
  },
});
