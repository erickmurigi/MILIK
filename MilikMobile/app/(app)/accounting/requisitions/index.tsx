import { useCallback, useState } from 'react';
import {
  View, Text, StyleSheet, FlatList, TextInput, TouchableOpacity,
  ActivityIndicator, RefreshControl, Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import ListErrorState from '../../../../components/ui/ListErrorState';
import { usePagedList, useDebounced, Page } from '../../../../hooks/usePagedList';
import { apiError, fmtDate, fmtKES } from '../../../../utils/pmsFormat';
import { REQUISITION_PRIORITY_OPTIONS, REQUISITION_STATUS_CFG } from '../../../../constants/accounting';

const AC = '#064E3B';

type Person = { surname?: string; otherNames?: string; firstName?: string; lastName?: string; username?: string; email?: string };
const personName = (p?: Person | null) => {
  if (!p) return '';
  return [p.otherNames, p.surname].filter(Boolean).join(' ')
    || [p.firstName, p.lastName].filter(Boolean).join(' ')
    || p.username || p.email || '';
};

type Requisition = {
  _id:             string;
  requisitionNo?:  string;
  title:           string;
  amount:          number;
  requestedBy?:    Person;
  requestDate?:    string;
  createdAt:       string;
  status:          string;
  priority?:       string;
};

const PRIORITY_COLOR = Object.fromEntries(REQUISITION_PRIORITY_OPTIONS.map(p => [p.key, p.color]));

const TABS = [
  { key: '',          label: 'All'       },
  { key: 'draft',     label: 'Draft'     },
  { key: 'submitted', label: 'Submitted' },
  { key: 'approved',  label: 'Approved'  },
  { key: 'converted', label: 'Converted' },
] as const;

export default function RequisitionsScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ status?: string }>();

  const [statusFilter, setStatusFilter] = useState(params.status ?? '');
  const [search,       setSearch]       = useState('');
  const q = useDebounced(search.trim(), 400);

  const LIMIT = 30;

  const fetchPage = useCallback(async (page: number): Promise<Page<Requisition>> => {
    const p: Record<string, string> = { page: String(page), limit: String(LIMIT) };
    if (statusFilter) p.status = statusFilter;
    if (q) p.search = q;
    const { data } = await api.get('/expense-requisitions', { params: p });
    const items: Requisition[] = Array.isArray(data?.data) ? data.data : [];
    return { items, hasMore: page < Number(data?.pages ?? 0) };
  }, [statusFilter, q]);

  const { items, loading, refreshing, loadingMore, error, refresh, retry, loadMore } =
    usePagedList<Requisition>(fetchPage, `${statusFilter}|${q}`);

  const quickApprove = (item: Requisition) => {
    Alert.alert('Approve Requisition', `Approve "${item.title}"?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Approve',
        onPress: async () => {
          try {
            await api.put(`/expense-requisitions/${item._id}/status`, { status: 'approved' });
            refresh();
          } catch (err: unknown) {
            Alert.alert('Error', apiError(err, 'Failed to approve requisition.'));
          }
        },
      },
    ]);
  };

  const renderItem = ({ item }: { item: Requisition }) => {
    const sc  = REQUISITION_STATUS_CFG[item.status] ?? REQUISITION_STATUS_CFG.draft;
    const pri = item.priority ? PRIORITY_COLOR[item.priority] : null;
    const submitter = personName(item.requestedBy) || null;
    return (
      <TouchableOpacity
        style={[styles.card, { borderLeftColor: sc.color }]}
        onPress={() => router.push(`/accounting/requisitions/${item._id}` as any)}
        activeOpacity={0.75}
      >
        <View style={styles.cardTop}>
          <View style={{ flex: 1 }}>
            {item.requisitionNo ? <Text style={styles.numTxt}>{item.requisitionNo}</Text> : null}
            <Text style={styles.purpose} numberOfLines={2}>{item.title}</Text>
            {submitter ? (
              <View style={styles.byRow}>
                <Ionicons name="person-outline" size={11} color="#94A3B8" />
                <Text style={styles.byTxt}>{submitter}</Text>
              </View>
            ) : null}
          </View>
          <View style={{ alignItems: 'flex-end', gap: 6 }}>
            <View style={[styles.badge, { backgroundColor: sc.bg }]}>
              <Text style={[styles.badgeTxt, { color: sc.color }]}>{sc.label}</Text>
            </View>
            <Text style={styles.amount}>{fmtKES(item.amount)}</Text>
            {pri && item.priority && (
              <Text style={[styles.urgencyTxt, { color: pri }]}>{item.priority.toUpperCase()}</Text>
            )}
          </View>
        </View>
        <View style={styles.cardBottom}>
          <Text style={styles.dateTxt}>{fmtDate(item.requestDate ?? item.createdAt)}</Text>
          {item.status === 'submitted' && (
            <TouchableOpacity style={styles.approveBtn} onPress={() => quickApprove(item)}>
              <Ionicons name="checkmark" size={13} color={AC} />
              <Text style={styles.approveBtnTxt}>Approve</Text>
            </TouchableOpacity>
          )}
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <View style={styles.searchWrap}>
        <Ionicons name="search-outline" size={18} color="#94A3B8" />
        <TextInput style={styles.searchInput} placeholder="Purpose, requester..." placeholderTextColor="#94A3B8" value={search} onChangeText={setSearch} />
        {search ? <TouchableOpacity onPress={() => setSearch('')}><Ionicons name="close-circle" size={18} color="#94A3B8" /></TouchableOpacity> : null}
      </View>

      <FlatList
        horizontal data={TABS as any} keyExtractor={t => t.key}
        showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={styles.tabsRow}
        renderItem={({ item: t }) => (
          <TouchableOpacity style={[styles.tab, statusFilter === t.key && styles.tabActive]} onPress={() => setStatusFilter(t.key)}>
            <Text style={[styles.tabTxt, statusFilter === t.key && styles.tabTxtActive]}>{t.label}</Text>
          </TouchableOpacity>
        )}
      />

      {loading ? <MilikLoader fullscreen /> : (
        <FlatList
          data={items} keyExtractor={r => r._id} renderItem={renderItem}
          contentContainerStyle={styles.list}
          ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={AC} />}
          onEndReached={loadMore}
          onEndReachedThreshold={0.3}
          ListEmptyComponent={
            error ? (
              <ListErrorState message={error} onRetry={retry} />
            ) : (
              <View style={styles.emptyWrap}><Ionicons name="list-circle-outline" size={48} color="#CBD5E1" /><Text style={styles.emptyTxt}>No requisitions</Text></View>
            )
          }
          ListFooterComponent={loadingMore ? <ActivityIndicator color={AC} style={{ padding: 20 }} /> : null}
        />
      )}

      <TouchableOpacity style={styles.fab} onPress={() => router.push('/accounting/requisitions/new' as any)}>
        <Ionicons name="add" size={26} color="#fff" />
      </TouchableOpacity>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#F0FDF4' },
  searchWrap: { flexDirection: 'row', alignItems: 'center', gap: 10, margin: 16, marginBottom: 10, backgroundColor: '#fff', borderRadius: 14, borderWidth: 1.5, borderColor: '#E2E8F0', paddingHorizontal: 14, height: 50 },
  searchInput: { flex: 1, fontSize: 15, color: '#0F172A' },
  tabsRow: { paddingHorizontal: 16, paddingBottom: 10, gap: 8 },
  tab:     { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 20, backgroundColor: '#fff', borderWidth: 1, borderColor: '#E2E8F0' },
  tabActive:    { backgroundColor: AC, borderColor: AC },
  tabTxt:       { fontSize: 12, fontWeight: '600', color: '#475569' },
  tabTxtActive: { color: '#fff' },
  list:      { paddingHorizontal: 16, paddingBottom: 100 },
  emptyWrap: { alignItems: 'center', justifyContent: 'center', gap: 12, paddingTop: 60 },
  emptyTxt:  { fontSize: 15, color: '#94A3B8' },
  card: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E2E8F0', borderLeftWidth: 3, padding: 14, gap: 8 },
  cardTop:  { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  numTxt:   { fontSize: 10, fontWeight: '700', color: '#94A3B8', letterSpacing: 0.5, marginBottom: 2 },
  purpose:  { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  byRow:    { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 3 },
  byTxt:    { fontSize: 11, color: '#94A3B8' },
  badge:    { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  badgeTxt: { fontSize: 10, fontWeight: '800' },
  amount:   { fontSize: 15, fontWeight: '900', color: '#0F172A' },
  urgencyTxt: { fontSize: 9, fontWeight: '800', letterSpacing: 0.5 },
  cardBottom: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  dateTxt:    { fontSize: 11, color: '#94A3B8' },
  approveBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#ECFDF5', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 5, borderWidth: 1, borderColor: '#6EE7B7' },
  approveBtnTxt: { fontSize: 12, fontWeight: '700', color: AC },
  fab: { position: 'absolute', bottom: 28, right: 20, width: 56, height: 56, borderRadius: 28, backgroundColor: AC, alignItems: 'center', justifyContent: 'center', shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.25, shadowRadius: 8, elevation: 8 },
});
