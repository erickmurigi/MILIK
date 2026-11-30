import { useCallback, useState } from 'react';
import {
  View, Text, StyleSheet, TextInput, FlatList,
  TouchableOpacity, ActivityIndicator, RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, Stack } from 'expo-router';
import { Colors } from '../../../../constants/colors';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import ListErrorState from '../../../../components/ui/ListErrorState';
import { usePagedList, useDebounced, Page } from '../../../../hooks/usePagedList';
import { fmtKES } from '../../../../utils/pmsFormat';

type Landlord = {
  _id:                 string;
  landlordName:        string;
  landlordCode:         string;
  landlordType?:        string;
  status?:              string;
  phoneNumber?:          string | null;
  email?:                string;
  activeProperties?:     number;
  archivedProperties?:   number;
  balance?:              number;
};

const STATUS_COLOR: Record<string, string> = {
  Active:   Colors.success,
  Archived: Colors.textMuted,
};

const FILTER_TABS = [
  { key: '',         label: 'All'      },
  { key: 'Active',   label: 'Active'   },
  { key: 'Archived', label: 'Archived' },
] as const;
type FilterKey = typeof FILTER_TABS[number]['key'];

const LIMIT = 30;

export default function LandlordsScreen() {
  const router = useRouter();

  const [query,        setQuery]        = useState('');
  const [statusFilter, setStatusFilter] = useState<FilterKey>('');
  const q = useDebounced(query.trim(), 400);

  const fetchPage = useCallback(async (page: number): Promise<Page<Landlord>> => {
    const params: Record<string, string | number> = { page, limit: LIMIT };
    if (q) params.search = q;
    if (statusFilter) params.status = statusFilter;

    const { data } = await api.get('/landlords', { params });
    const items: Landlord[] = Array.isArray(data?.data) ? data.data : [];
    // { success, data, total, page, pages } — top-level page/pages, no nested pagination object.
    return { items, hasMore: page < Number(data?.pages ?? 0) };
  }, [q, statusFilter]);

  const { items: results, loading, refreshing, loadingMore, error, refresh, retry, loadMore } =
    usePagedList<Landlord>(fetchPage, `${q}|${statusFilter}`);

  const renderItem = ({ item }: { item: Landlord }) => {
    const statusColor = STATUS_COLOR[item.status || ''] || Colors.textMuted;
    const name        = item.landlordName || 'Unnamed landlord';
    const bal         = Number(item.balance || 0);
    const owed        = bal > 0.009;

    return (
      <TouchableOpacity
        style={styles.card}
        onPress={() => router.push(`/pms/landlords/${item._id}` as any)}
        activeOpacity={0.75}
      >
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>{name.charAt(0).toUpperCase()}</Text>
        </View>

        <View style={styles.cardBody}>
          <View style={styles.cardTop}>
            <Text style={styles.name} numberOfLines={1}>{name}</Text>
            {owed ? (
              <Text style={styles.balance}>{fmtKES(bal)} due</Text>
            ) : null}
          </View>
          <View style={styles.cardMeta}>
            <View style={[styles.statusDot, { backgroundColor: statusColor }]} />
            <Text style={styles.metaText} numberOfLines={1}>
              {item.landlordCode}
              {typeof item.activeProperties === 'number' ? ` · ${item.activeProperties} properties` : ''}
            </Text>
          </View>
          {item.phoneNumber ? <Text style={styles.phone}>{item.phoneNumber}</Text> : null}
        </View>

        <Ionicons name="chevron-forward" size={16} color={Colors.textMuted} />
      </TouchableOpacity>
    );
  };

  return (
    <>
      <Stack.Screen
        options={{
          title: 'Landlords',
          headerRight: () => (
            <TouchableOpacity onPress={() => router.push('/pms/landlords/new' as any)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Ionicons name="add" size={26} color={Colors.white} />
            </TouchableOpacity>
          ),
        }}
      />
      <SafeAreaView style={styles.safe} edges={['bottom']}>

        <View style={styles.searchWrap}>
          <Ionicons name="search-outline" size={18} color={Colors.textMuted} />
          <TextInput
            style={styles.searchInput}
            placeholder="Name, code, email or phone..."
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
          {FILTER_TABS.map(f => (
            <TouchableOpacity
              key={f.key}
              style={[styles.tab, statusFilter === f.key && styles.tabActive]}
              onPress={() => setStatusFilter(f.key)}
            >
              <Text style={[styles.tabText, statusFilter === f.key && styles.tabTextActive]}>
                {f.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {loading ? (
          <MilikLoader fullscreen />
        ) : (
          <FlatList
            data={results}
            keyExtractor={l => l._id}
            renderItem={renderItem}
            contentContainerStyle={styles.list}
            keyboardShouldPersistTaps="handled"
            ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
            refreshControl={
              <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={Colors.primary} />
            }
            onEndReached={loadMore}
            onEndReachedThreshold={0.3}
            ListEmptyComponent={
              error ? (
                <ListErrorState message={error} onRetry={retry} />
              ) : (
                <View style={styles.centered}>
                  <Ionicons name="home-outline" size={48} color={Colors.border} />
                  <Text style={styles.emptyText}>No landlords found</Text>
                </View>
              )
            }
            ListFooterComponent={
              loadingMore ? (
                <View style={{ padding: 20, alignItems: 'center' }}>
                  <ActivityIndicator size="small" color={Colors.primary} />
                </View>
              ) : null
            }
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

  tabsRow: { flexDirection: 'row', flexGrow: 0, paddingHorizontal: 16, gap: 8, marginBottom: 10 },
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
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: Colors.white,
    borderRadius: 14, borderWidth: 1, borderColor: Colors.border,
    padding: 14,
  },
  avatar: {
    width: 44, height: 44, borderRadius: 22,
    backgroundColor: Colors.primaryFaded,
    alignItems: 'center', justifyContent: 'center',
  },
  avatarText: { fontSize: 18, fontWeight: '800', color: Colors.primary },

  cardBody: { flex: 1 },
  cardTop: {
    flexDirection: 'row', alignItems: 'center',
    justifyContent: 'space-between', marginBottom: 3,
  },
  name:    { fontSize: 15, fontWeight: '700', color: Colors.text, flex: 1, marginRight: 8 },
  balance: { fontSize: 12, fontWeight: '800', color: Colors.danger },

  cardMeta:  { flexDirection: 'row', alignItems: 'center', gap: 6 },
  statusDot: { width: 7, height: 7, borderRadius: 4, flexShrink: 0 },
  metaText:  { fontSize: 12, color: Colors.textMuted, flex: 1 },
  phone:     { fontSize: 11, color: Colors.textMuted, marginTop: 2 },
});
