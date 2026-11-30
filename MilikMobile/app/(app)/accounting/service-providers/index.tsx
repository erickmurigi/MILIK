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
import ListErrorState from '../../../../components/ui/ListErrorState';
import { usePagedList, useDebounced, Page } from '../../../../hooks/usePagedList';
import { fmtKES } from '../../../../utils/pmsFormat';

const AC  = '#064E3B';

type Provider = {
  _id:           string;
  providerCode?: string;
  name:          string;
  category?:     string;
  phone?:        string;
  email?:        string;
  isActive:      boolean;
  outstanding:   number;
};

const TABS = [
  { key: '',       label: 'All'      },
  { key: 'true',   label: 'Active'   },
  { key: 'false',  label: 'Inactive' },
] as const;

export default function ServiceProvidersScreen() {
  const router = useRouter();
  const [activeFilter, setActiveFilter] = useState('true');
  const [search,        setSearch]       = useState('');
  const q = useDebounced(search.trim(), 400);

  const LIMIT = 30;

  const fetchPage = useCallback(async (page: number): Promise<Page<Provider>> => {
    const p: Record<string, string> = { page: String(page), limit: String(LIMIT) };
    if (activeFilter) p.active = activeFilter;
    if (q) p.search = q;
    const { data } = await api.get('/service-providers', { params: p });
    const items: Provider[] = Array.isArray(data?.data) ? data.data : [];
    return { items, hasMore: page < Number(data?.pages ?? 0) };
  }, [activeFilter, q]);

  const { items, loading, refreshing, loadingMore, error, refresh, retry, loadMore } =
    usePagedList<Provider>(fetchPage, `${activeFilter}|${q}`);

  const renderItem = ({ item }: { item: Provider }) => (
    <TouchableOpacity
      style={styles.card}
      onPress={() => router.push(`/accounting/service-providers/${item._id}` as any)}
      activeOpacity={0.75}
    >
      <View style={styles.cardTop}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.name} numberOfLines={1}>{item.name}</Text>
          <Text style={styles.meta}>
            {[item.providerCode, item.category].filter(Boolean).join(' · ')}
          </Text>
        </View>
        {!item.isActive ? (
          <View style={styles.inactiveBadge}>
            <Text style={styles.inactiveBadgeTxt}>INACTIVE</Text>
          </View>
        ) : null}
      </View>
      <View style={styles.cardBottom}>
        <Text style={styles.phone}>{item.phone || item.email || '—'}</Text>
        <Text style={[styles.outstanding, item.outstanding > 0.009 && { color: '#DC2626' }]}>
          {item.outstanding > 0.009 ? `Owed ${fmtKES(item.outstanding)}` : 'No balance'}
        </Text>
      </View>
    </TouchableOpacity>
  );

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <View style={styles.searchWrap}>
        <Ionicons name="search-outline" size={18} color="#94A3B8" />
        <TextInput
          style={styles.searchInput}
          placeholder="Name, code, phone..."
          placeholderTextColor="#94A3B8"
          value={search}
          onChangeText={setSearch}
        />
        {search ? <TouchableOpacity onPress={() => setSearch('')}><Ionicons name="close-circle" size={18} color="#94A3B8" /></TouchableOpacity> : null}
      </View>

      <View style={styles.tabsRow}>
        {TABS.map(t => (
          <TouchableOpacity
            key={t.key}
            style={[styles.tab, activeFilter === t.key && styles.tabActive]}
            onPress={() => setActiveFilter(t.key)}
          >
            <Text style={[styles.tabTxt, activeFilter === t.key && styles.tabTxtActive]}>{t.label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {loading ? <MilikLoader fullscreen /> : (
        <FlatList
          data={items}
          keyExtractor={p => p._id}
          renderItem={renderItem}
          contentContainerStyle={styles.list}
          ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={AC} />}
          onEndReached={loadMore}
          onEndReachedThreshold={0.3}
          ListEmptyComponent={
            error ? (
              <ListErrorState message={error} onRetry={retry} />
            ) : (
              <View style={styles.emptyWrap}>
                <Ionicons name="business-outline" size={48} color="#CBD5E1" />
                <Text style={styles.emptyTxt}>No service providers found</Text>
              </View>
            )
          }
          ListFooterComponent={loadingMore ? <ActivityIndicator color={AC} style={{ padding: 20 }} /> : null}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#F0FDF4' },

  searchWrap: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    margin: 16, marginBottom: 10,
    backgroundColor: '#fff', borderRadius: 14,
    borderWidth: 1.5, borderColor: '#E2E8F0', paddingHorizontal: 14, height: 50,
  },
  searchInput: { flex: 1, fontSize: 15, color: '#0F172A' },

  tabsRow: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingBottom: 10 },
  tab:      { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 20, backgroundColor: '#fff', borderWidth: 1, borderColor: '#E2E8F0' },
  tabActive:    { backgroundColor: AC, borderColor: AC },
  tabTxt:       { fontSize: 12, fontWeight: '600', color: '#475569' },
  tabTxtActive: { color: '#fff' },

  list:      { paddingHorizontal: 16, paddingBottom: 40 },
  emptyWrap: { alignItems: 'center', justifyContent: 'center', gap: 12, paddingTop: 60 },
  emptyTxt:  { fontSize: 15, color: '#94A3B8' },

  card: {
    backgroundColor: '#fff', borderRadius: 14,
    borderWidth: 1, borderColor: '#E2E8F0',
    padding: 14, gap: 8,
  },
  cardTop:    { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  name:       { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  meta:       { fontSize: 11, color: '#94A3B8' },
  inactiveBadge:    { backgroundColor: '#F1F5F9', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3 },
  inactiveBadgeTxt: { fontSize: 9, fontWeight: '800', color: '#64748B' },
  cardBottom: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  phone:      { fontSize: 12, color: '#64748B' },
  outstanding:{ fontSize: 12, fontWeight: '700', color: '#64748B' },
});
