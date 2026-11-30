import { useCallback, useState } from 'react';
import {
  View, Text, StyleSheet, FlatList, TextInput, TouchableOpacity,
  ActivityIndicator, RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { ErrorBanner, ErrorState } from '../../../../components/ui/PmsStates';
import { usePagedList, useDebounced, Page } from '../../../../hooks/usePagedList';
import { useSaleSettings } from '../../../../hooks/useSaleSettings';
import { KYC_STATUSES, KYC_STATUS_STYLE, SBG, SC, refName } from '../../../../utils/sales';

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
    usePagedList<BuyerRow>(fetchPage, `${q}|${kycTab}`);

  const renderItem = ({ item }: { item: BuyerRow }) => {
    const sc = KYC_STATUS_STYLE[item.kycStatus] ?? KYC_STATUS_STYLE.pending;
    const agent = refName(item.assignedAgent, 'fullName');
    return (
      <TouchableOpacity
        style={[styles.card, { borderLeftColor: sc.color }]}
        activeOpacity={0.75}
        onPress={() => router.push(`/sales/buyers/${item._id}` as any)}
      >
        <View style={styles.cardTop}>
          <View style={{ flex: 1 }}>
            {item.buyerNumber ? <Text style={styles.buyerNum}>{item.buyerNumber}</Text> : null}
            <Text style={styles.name} numberOfLines={1}>{item.fullName}</Text>
            <Text style={styles.sub} numberOfLines={1}>{item.phone || item.email || '—'}</Text>
          </View>
          <View style={[styles.badge, { backgroundColor: sc.bg }]}>
            <Text style={[styles.badgeTxt, { color: sc.color }]}>{sc.label}</Text>
          </View>
        </View>
        {agent ? (
          <View style={styles.cardBottom}>
            <Ionicons name="person-outline" size={12} color="#94A3B8" />
            <Text style={styles.agentTxt}>{agent}</Text>
          </View>
        ) : null}
      </TouchableOpacity>
    );
  };

  const filtered = !!(kycTab || q);

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <View style={styles.searchWrap}>
        <Ionicons name="search-outline" size={18} color="#94A3B8" />
        <TextInput
          style={styles.searchInput}
          placeholder="Name, phone, email..."
          placeholderTextColor="#94A3B8"
          value={query}
          onChangeText={setQuery}
          returnKeyType="search"
          autoCorrect={false}
        />
        {query ? (
          <TouchableOpacity onPress={() => setQuery('')}>
            <Ionicons name="close-circle" size={18} color="#94A3B8" />
          </TouchableOpacity>
        ) : null}
      </View>

      <FlatList
        horizontal showsHorizontalScrollIndicator={false}
        data={[{ value: '', label: 'All' }, ...KYC_STATUSES.map(s => ({ value: s, label: KYC_STATUS_STYLE[s].label }))]}
        keyExtractor={t => t.value || 'all'}
        style={{ flexGrow: 0 }}
        contentContainerStyle={styles.tabsRow}
        renderItem={({ item: t }) => {
          const active = kycTab === t.value;
          return (
            <TouchableOpacity style={[styles.tab, active && styles.tabActive]} onPress={() => setKycTab(t.value)}>
              <Text style={[styles.tabTxt, active && styles.tabTxtActive]}>{t.label}</Text>
            </TouchableOpacity>
          );
        }}
      />

      {loading ? <MilikLoader fullscreen /> : (
        <>
          {error ? <ErrorBanner message={error} onRetry={retry} /> : null}
          <FlatList
            data={results}
            keyExtractor={b => b._id}
            renderItem={renderItem}
            contentContainerStyle={styles.list}
            ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
            keyboardShouldPersistTaps="handled"
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={SC} />}
            onEndReached={loadMore}
            onEndReachedThreshold={0.3}
            ListEmptyComponent={
              error && results.length === 0 ? (
                <ErrorState message={error} onRetry={retry} />
              ) : (
                <View style={styles.emptyWrap}>
                  <Ionicons name="people-outline" size={48} color="#CBD5E1" />
                  <Text style={styles.emptyTxt}>
                    {filtered
                      ? `No ${T.saleBuyers.toLowerCase()} match your filters`
                      : `No ${T.saleBuyers.toLowerCase()} yet — they appear here once a ${T.saleLead.toLowerCase()} converts.`}
                  </Text>
                </View>
              )
            }
            ListFooterComponent={loadingMore ? <ActivityIndicator color={SC} style={{ padding: 20 }} /> : null}
          />
        </>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: SBG },

  searchWrap: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    margin: 16, marginBottom: 10,
    backgroundColor: '#fff', borderRadius: 14,
    borderWidth: 1.5, borderColor: '#E2E8F0', paddingHorizontal: 14, height: 50,
  },
  searchInput: { flex: 1, fontSize: 15, color: '#0F172A' },

  tabsRow: { paddingHorizontal: 16, paddingBottom: 10, gap: 8, alignItems: 'center' },
  tab:         { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 20, backgroundColor: '#fff', borderWidth: 1, borderColor: '#E2E8F0' },
  tabActive:   { backgroundColor: SC, borderColor: SC },
  tabTxt:      { fontSize: 12, fontWeight: '600', color: '#475569' },
  tabTxtActive:{ color: '#fff' },

  list:      { paddingHorizontal: 16, paddingBottom: 32 },
  emptyWrap: { alignItems: 'center', justifyContent: 'center', gap: 12, paddingTop: 60, paddingHorizontal: 24 },
  emptyTxt:  { fontSize: 15, color: '#94A3B8', textAlign: 'center' },

  card: {
    backgroundColor: '#fff', borderRadius: 14,
    borderWidth: 1, borderColor: '#E2E8F0', borderLeftWidth: 3,
    padding: 14, gap: 8,
  },
  cardTop: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  buyerNum:{ fontSize: 10, fontWeight: '700', color: '#94A3B8', letterSpacing: 0.5, marginBottom: 2 },
  name:    { fontSize: 15, fontWeight: '800', color: '#0F172A' },
  sub:     { fontSize: 12, color: '#64748B', marginTop: 1 },
  badge:   { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, maxWidth: 110 },
  badgeTxt:{ fontSize: 10, fontWeight: '800' },

  cardBottom: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  agentTxt:   { fontSize: 11, color: '#94A3B8' },
});
