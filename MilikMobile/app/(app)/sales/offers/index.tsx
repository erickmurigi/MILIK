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
import { fmtDate, fmtKES } from '../../../../utils/pmsFormat';
import { OFFER_STATUSES, OFFER_STATUS_STYLE, SBG, SC, refName } from '../../../../utils/sales';

type OfferRow = {
  _id:                string;
  offerNumber?:       string;
  offerAmount:        number;
  counterOfferAmount?: number | null;
  status:             string;
  offerDate?:         string;
  listing?:           { title?: string; listingNumber?: string } | null;
  buyer?:             { fullName?: string } | null;
};

const LIMIT = 30;

export default function OffersScreen() {
  const router = useRouter();
  const { terms: T } = useSaleSettings();

  const [query,       setQuery]       = useState('');
  const [statusTab,   setStatusTab]   = useState<string>('');
  const q = useDebounced(query.trim(), 400);

  const fetchPage = useCallback(async (page: number): Promise<Page<OfferRow>> => {
    const params: Record<string, string | number> = { page, limit: LIMIT };
    if (q) params.search = q;
    if (statusTab) params.status = statusTab;
    const { data } = await api.get('/sale/offers', { params });
    const items: OfferRow[] = Array.isArray(data?.data) ? data.data : [];
    return { items, hasMore: page < Number(data?.pages ?? 0) };
  }, [q, statusTab]);

  const { items: results, loading, refreshing, loadingMore, error, refresh, retry, loadMore } =
    usePagedList<OfferRow>(fetchPage, `${q}|${statusTab}`);

  const renderItem = ({ item }: { item: OfferRow }) => {
    const sc = OFFER_STATUS_STYLE[item.status] ?? OFFER_STATUS_STYLE.pending;
    const amount = item.counterOfferAmount ?? item.offerAmount;
    return (
      <TouchableOpacity
        style={[styles.card, { borderLeftColor: sc.color }]}
        activeOpacity={0.75}
        onPress={() => router.push(`/sales/offers/${item._id}` as any)}
      >
        <View style={styles.cardTop}>
          <View style={{ flex: 1 }}>
            {item.offerNumber ? <Text style={styles.offerNum}>{item.offerNumber}</Text> : null}
            <Text style={styles.listingTitle} numberOfLines={1}>
              {item.listing?.title || item.listing?.listingNumber || '—'}
            </Text>
            <Text style={styles.buyer} numberOfLines={1}>{refName(item.buyer, 'fullName') || '—'}</Text>
          </View>
          <View style={[styles.badge, { backgroundColor: sc.bg }]}>
            <Text style={[styles.badgeTxt, { color: sc.color }]}>{sc.label}</Text>
          </View>
        </View>
        <View style={styles.cardBottom}>
          <Text style={styles.amount}>{fmtKES(amount)}</Text>
          {item.offerDate ? <Text style={styles.date}>{fmtDate(item.offerDate)}</Text> : null}
        </View>
      </TouchableOpacity>
    );
  };

  const filtered = !!(statusTab || q);

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <View style={styles.searchWrap}>
        <Ionicons name="search-outline" size={18} color="#94A3B8" />
        <TextInput
          style={styles.searchInput}
          placeholder="Offer no., buyer, listing..."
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
        data={[{ value: '', label: 'All' }, ...OFFER_STATUSES.map(s => ({ value: s, label: OFFER_STATUS_STYLE[s].label }))]}
        keyExtractor={t => t.value || 'all'}
        style={{ flexGrow: 0 }}
        contentContainerStyle={styles.tabsRow}
        renderItem={({ item: t }) => {
          const active = statusTab === t.value;
          return (
            <TouchableOpacity style={[styles.tab, active && styles.tabActive]} onPress={() => setStatusTab(t.value)}>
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
            keyExtractor={o => o._id}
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
                  <Ionicons name="pricetags-outline" size={48} color="#CBD5E1" />
                  <Text style={styles.emptyTxt}>
                    {filtered ? `No ${T.saleOffers.toLowerCase()} match your filters` : `No ${T.saleOffers.toLowerCase()} yet. Tap + to add one.`}
                  </Text>
                </View>
              )
            }
            ListFooterComponent={loadingMore ? <ActivityIndicator color={SC} style={{ padding: 20 }} /> : null}
          />
        </>
      )}

      <TouchableOpacity style={styles.fab} onPress={() => router.push('/sales/offers/new' as any)} activeOpacity={0.85}>
        <Ionicons name="add" size={26} color="#fff" />
      </TouchableOpacity>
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

  list:      { paddingHorizontal: 16, paddingBottom: 100 },
  emptyWrap: { alignItems: 'center', justifyContent: 'center', gap: 12, paddingTop: 60, paddingHorizontal: 24 },
  emptyTxt:  { fontSize: 15, color: '#94A3B8', textAlign: 'center' },

  card: {
    backgroundColor: '#fff', borderRadius: 14,
    borderWidth: 1, borderColor: '#E2E8F0', borderLeftWidth: 3,
    padding: 14, gap: 8,
  },
  cardTop:     { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  offerNum:    { fontSize: 10, fontWeight: '700', color: '#94A3B8', letterSpacing: 0.5, marginBottom: 2 },
  listingTitle:{ fontSize: 15, fontWeight: '800', color: '#0F172A' },
  buyer:       { fontSize: 12, color: '#64748B', marginTop: 1 },
  badge:       { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, maxWidth: 110 },
  badgeTxt:    { fontSize: 10, fontWeight: '800' },

  cardBottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  amount:     { fontSize: 14, fontWeight: '800', color: '#0F172A' },
  date:       { fontSize: 11, color: '#94A3B8' },

  fab: {
    position: 'absolute', bottom: 28, right: 20,
    width: 56, height: 56, borderRadius: 28, backgroundColor: SC,
    alignItems: 'center', justifyContent: 'center',
    shadowColor: '#000', shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25, shadowRadius: 8, elevation: 8,
  },
});
