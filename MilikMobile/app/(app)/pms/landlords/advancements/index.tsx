import { useCallback, useMemo } from 'react';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity, ActivityIndicator, RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, useLocalSearchParams, Stack } from 'expo-router';
import { Colors } from '../../../../../constants/colors';
import api from '../../../../../services/api';
import MilikLoader from '../../../../../components/ui/MilikLoader';
import ListErrorState from '../../../../../components/ui/ListErrorState';
import { usePagedList, Page } from '../../../../../hooks/usePagedList';
import { fmtKES } from '../../../../../utils/pmsFormat';
import { ADVANCEMENT_STATUS_CFG, ADVANCE_TYPE_LABEL } from '../../../../../constants/landlordAdvancement';

type Advancement = {
  _id:                string;
  title:              string;
  referenceNo:        string;
  advanceType:        string;
  status:             string; // computed lifecycle status — see serializeAdvancement
  amount:             number;
  balanceOutstanding: number;
  disbursementDate?:  string;
  landlord?:          { landlordName?: string } | null;
  property?:          { propertyName?: string; name?: string } | null;
};

const LIMIT = 30;

export default function LandlordAdvancementsScreen() {
  const router = useRouter();
  const { landlord: landlordParam } = useLocalSearchParams<{ landlord?: string }>();

  const fetchPage = useCallback(async (page: number): Promise<Page<Advancement>> => {
    const params: Record<string, string | number> = { page, limit: LIMIT };
    if (landlordParam) params.landlord = landlordParam;
    // No DB-level status filter sent from this screen — the backend computes "status" per
    // row (resolveLifecycleStatus) rather than storing it, so filtering happens client-side
    // below once the page is in hand, not via a query param.
    const { data } = await api.get('/landlord-advancements', { params });
    const items: Advancement[] = Array.isArray(data?.data) ? data.data : [];
    return { items, hasMore: page < Number(data?.pages ?? 0) };
  }, [landlordParam]);

  const { items, loading, refreshing, loadingMore, error, refresh, retry, loadMore } =
    usePagedList<Advancement>(fetchPage, `${landlordParam ?? ''}`);

  const totalOutstanding = useMemo(
    () => items.reduce((sum, a) => sum + (a.advanceType === 'future_recoverable' ? Number(a.balanceOutstanding || 0) : 0), 0),
    [items],
  );

  const renderItem = ({ item }: { item: Advancement }) => {
    const sc = ADVANCEMENT_STATUS_CFG[item.status] ?? ADVANCEMENT_STATUS_CFG.draft;
    const propName = item.property?.propertyName ?? item.property?.name ?? '';
    return (
      <TouchableOpacity
        style={styles.card}
        activeOpacity={0.75}
        onPress={() => router.push(`/pms/landlords/advancements/${item._id}` as any)}
      >
        <View style={styles.cardTop}>
          <Text style={styles.title} numberOfLines={1}>{item.title}</Text>
          <View style={[styles.badge, { backgroundColor: sc.bg }]}>
            <Text style={[styles.badgeText, { color: sc.color }]}>{sc.label.toUpperCase()}</Text>
          </View>
        </View>
        <Text style={styles.meta} numberOfLines={1}>
          {item.referenceNo} · {ADVANCE_TYPE_LABEL[item.advanceType] ?? item.advanceType}
          {!landlordParam && item.landlord?.landlordName ? ` · ${item.landlord.landlordName}` : ''}
          {propName ? ` · ${propName}` : ''}
        </Text>
        <View style={styles.cardBottom}>
          <Text style={styles.amount}>{fmtKES(item.amount)}</Text>
          {item.advanceType === 'future_recoverable' && item.balanceOutstanding > 0.009 ? (
            <Text style={styles.outstanding}>Outstanding {fmtKES(item.balanceOutstanding)}</Text>
          ) : null}
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <>
      <Stack.Screen options={{ title: 'Advancements' }} />
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        {items.length > 0 ? (
          <View style={styles.summaryBar}>
            <Text style={styles.summaryLabel}>TOTAL OUTSTANDING (THIS PAGE)</Text>
            <Text style={styles.summaryValue}>{fmtKES(totalOutstanding)}</Text>
          </View>
        ) : null}

        {loading ? (
          <MilikLoader fullscreen />
        ) : (
          <FlatList
            data={items}
            keyExtractor={a => a._id}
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
                  <Ionicons name="trending-up-outline" size={48} color={Colors.border} />
                  <Text style={styles.emptyText}>No advancements found</Text>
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
  list:      { padding: 16, paddingBottom: 32 },

  summaryBar: {
    marginHorizontal: 16, marginTop: 16, marginBottom: 4,
    backgroundColor: Colors.white, borderRadius: 12,
    borderWidth: 1, borderColor: Colors.border,
    paddingVertical: 10, paddingHorizontal: 14,
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
  },
  summaryLabel: { fontSize: 10, fontWeight: '700', letterSpacing: 0.6, color: Colors.textMuted },
  summaryValue: { fontSize: 14, fontWeight: '800', color: Colors.text },

  card: {
    backgroundColor: Colors.white, borderRadius: 14,
    borderWidth: 1, borderColor: Colors.border, padding: 14, gap: 6,
  },
  cardTop:  { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  title:    { fontSize: 14, fontWeight: '700', color: Colors.text, flex: 1 },
  badge:    { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 7 },
  badgeText:{ fontSize: 9, fontWeight: '800', letterSpacing: 0.3 },
  meta:     { fontSize: 12, color: Colors.textMuted },

  cardBottom: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 2 },
  amount:     { fontSize: 15, fontWeight: '800', color: Colors.text },
  outstanding:{ fontSize: 12, fontWeight: '700', color: Colors.warning },
});
