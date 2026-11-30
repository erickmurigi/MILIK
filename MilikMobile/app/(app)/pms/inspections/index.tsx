import { useState } from 'react';
import {
  View, Text, StyleSheet, FlatList, TextInput, TouchableOpacity,
  ActivityIndicator, RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { Colors } from '../../../../constants/colors';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { ErrorBanner, ErrorState } from '../../../../components/ui/PmsStates';
import { useDebounced, usePmsList, useReloadOnFocus } from '../../../../hooks/usePmsList';
import { fmtDate } from '../../../../utils/pmsFormat';

type InspectionItem = {
  _id:              string;
  inspectionNumber: string;
  type:             string;
  status:           string;
  inspectorName:    string;
  scheduledDate:    string;
  completedDate?:   string;
  score?:           number | null;
  createdAt:        string;
  tenant?:          { name?: string } | null;
  unit?:            { unitNumber?: string; property?: { propertyName?: string; name?: string } | null } | null;
  property?:        { propertyName?: string; name?: string } | null;
};

const STATUS_COLORS: Record<string, { bg: string; text: string }> = {
  scheduled:   { bg: Colors.warningLight, text: Colors.warning },
  in_progress: { bg: Colors.primaryFaded, text: Colors.primary },
  completed:   { bg: Colors.successLight, text: Colors.success },
  cancelled:   { bg: Colors.borderLight,  text: Colors.textMuted },
};

const STATUS_LABELS: Record<string, string> = {
  scheduled:   'Scheduled',
  in_progress: 'In Progress',
  completed:   'Completed',
  cancelled:   'Cancelled',
};

const TYPE_LABELS: Record<string, string> = {
  routine:   'Routine',
  move_in:   'Move In',
  move_out:  'Move Out',
  safety:    'Safety',
  emergency: 'Emergency',
  custom:    'Custom',
};

const FILTER_TABS = ['all', 'scheduled', 'in_progress', 'completed', 'cancelled'] as const;
type FilterTab = typeof FILTER_TABS[number];

const TYPE_TABS = ['all', 'routine', 'move_in', 'move_out', 'safety', 'emergency', 'custom'] as const;
type TypeTab = typeof TYPE_TABS[number];

export default function InspectionsScreen() {
  const router = useRouter();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FilterTab>('scheduled');
  const [type,   setType]   = useState<TypeTab>('all');
  const debouncedSearch = useDebounced(search.trim(), 400);

  const list = usePmsList<InspectionItem>({
    path: '/inspections',
    params: {
      status: filter === 'all' ? undefined : filter,
      type:   type === 'all' ? undefined : type,
      search: debouncedSearch || undefined,
    },
    parse: d => ({ rows: d?.data ?? [], pages: d?.pages, total: d?.total }),
  });
  useReloadOnFocus(list.reload);

  const renderItem = ({ item }: { item: InspectionItem }) => {
    const sc = STATUS_COLORS[item.status] ?? STATUS_COLORS.scheduled;
    const prop = item.unit?.property?.propertyName ?? item.unit?.property?.name
      ?? item.property?.propertyName ?? item.property?.name ?? '';

    return (
      <TouchableOpacity style={styles.card} onPress={() => router.push(`/pms/inspections/${item._id}` as any)} activeOpacity={0.75}>
        <View style={styles.cardTop}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={styles.cardTitle} numberOfLines={1}>
              {item.inspectionNumber || 'Inspection'} · {TYPE_LABELS[item.type] ?? item.type}
            </Text>
            <Text style={styles.meta} numberOfLines={1}>
              {[item.unit?.unitNumber, prop].filter(Boolean).join(' · ')}
            </Text>
            <Text style={styles.meta} numberOfLines={1}>{item.inspectorName}</Text>
          </View>
          <View style={{ alignItems: 'flex-end', gap: 4 }}>
            <View style={[styles.badge, { backgroundColor: sc.bg }]}>
              <Text style={[styles.badgeText, { color: sc.text }]}>
                {(STATUS_LABELS[item.status] ?? item.status?.replace(/_/g, ' ') ?? '').toUpperCase()}
              </Text>
            </View>
            {typeof item.score === 'number' ? (
              <Text style={styles.scoreText}>Score {item.score}</Text>
            ) : null}
          </View>
        </View>
        <Text style={styles.date}>
          {item.status === 'completed' && item.completedDate ? `Completed ${fmtDate(item.completedDate)}` : fmtDate(item.scheduledDate)}
        </Text>
      </TouchableOpacity>
    );
  };

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      {/* Search */}
      <View style={styles.searchRow}>
        <View style={styles.searchBox}>
          <Ionicons name="search-outline" size={16} color={Colors.textMuted} />
          <TextInput
            style={styles.searchInput}
            placeholder="Inspection number or notes..."
            placeholderTextColor={Colors.textMuted}
            value={search}
            onChangeText={setSearch}
            returnKeyType="search"
            autoCorrect={false}
          />
          {search ? (
            <TouchableOpacity onPress={() => setSearch('')}>
              <Ionicons name="close-circle" size={16} color={Colors.textMuted} />
            </TouchableOpacity>
          ) : null}
        </View>
      </View>

      {/* Status filter tabs */}
      <View style={styles.tabs}>
        {FILTER_TABS.map(f => (
          <TouchableOpacity
            key={f}
            style={[styles.tab, filter === f && styles.tabActive]}
            onPress={() => setFilter(f)}
          >
            <Text style={[styles.tabText, filter === f && styles.tabTextActive]}>
              {f === 'all' ? 'All' : (STATUS_LABELS[f] ?? f)}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {/* Type filter tabs */}
      <View style={[styles.tabs, { paddingTop: 0 }]}>
        {TYPE_TABS.map(t => (
          <TouchableOpacity
            key={t}
            style={[styles.tab, type === t && styles.tabActive]}
            onPress={() => setType(t)}
          >
            <Text style={[styles.tabText, type === t && styles.tabTextActive]}>
              {t === 'all' ? 'All' : (TYPE_LABELS[t] ?? t)}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {list.loading ? (
        <MilikLoader fullscreen />
      ) : list.error && list.items.length === 0 ? (
        <ErrorState message={list.error} onRetry={list.retry} />
      ) : (
        <FlatList
          data={list.items}
          keyExtractor={item => item._id}
          renderItem={renderItem}
          contentContainerStyle={styles.list}
          refreshControl={
            <RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={Colors.primary} />
          }
          onEndReached={list.loadMore}
          onEndReachedThreshold={0.3}
          ListHeaderComponent={list.error ? <ErrorBanner message={list.error} onRetry={list.reload} /> : null}
          ListEmptyComponent={
            <View style={styles.centered}>
              <Ionicons name="clipboard-outline" size={48} color={Colors.border} />
              <Text style={styles.emptyText}>
                {debouncedSearch || filter !== 'all' || type !== 'all' ? 'No matching inspections' : 'No inspections yet'}
              </Text>
            </View>
          }
          ListFooterComponent={
            list.loadingMore ? (
              <View style={{ padding: 20, alignItems: 'center' }}>
                <ActivityIndicator size="small" color={Colors.primary} />
              </View>
            ) : null
          }
        />
      )}

      {/* FAB */}
      <TouchableOpacity
        style={styles.fab}
        onPress={() => router.push('/pms/inspections/new' as any)}
        activeOpacity={0.85}
      >
        <Ionicons name="add" size={26} color={Colors.white} />
      </TouchableOpacity>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe:      { flex: 1, backgroundColor: Colors.background },
  centered:  { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  emptyText: { fontSize: 15, color: Colors.textMuted },
  list:      { paddingBottom: 100 },

  fab: {
    position: 'absolute', bottom: 28, right: 20,
    width: 56, height: 56, borderRadius: 28,
    backgroundColor: Colors.primary,
    alignItems: 'center', justifyContent: 'center',
    shadowColor: '#000', shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25, shadowRadius: 8, elevation: 8,
  },

  searchRow: { paddingHorizontal: 16, paddingVertical: 10 },
  searchBox: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: Colors.white, borderRadius: 12,
    borderWidth: 1, borderColor: Colors.border,
    paddingHorizontal: 12, height: 42,
  },
  searchInput: { flex: 1, fontSize: 14, color: Colors.text },

  tabs: { flexDirection: 'row', paddingHorizontal: 16, gap: 6, paddingBottom: 10, flexWrap: 'wrap' },
  tab: {
    paddingHorizontal: 12, paddingVertical: 6,
    borderRadius: 20, backgroundColor: Colors.white,
    borderWidth: 1, borderColor: Colors.border,
  },
  tabActive:     { backgroundColor: Colors.primary, borderColor: Colors.primary },
  tabText:       { fontSize: 11, fontWeight: '600', color: Colors.textSecondary },
  tabTextActive: { color: Colors.white },

  card: {
    marginHorizontal: 16, marginBottom: 10,
    backgroundColor: Colors.white, borderRadius: 14,
    borderWidth: 1, borderColor: Colors.border,
    padding: 14, gap: 6,
  },
  cardTop:   { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  cardTitle: { fontSize: 14, fontWeight: '700', color: Colors.text },
  meta:      { fontSize: 11, color: Colors.textMuted },
  date:      { fontSize: 10, color: Colors.textMuted, alignSelf: 'flex-end' },
  scoreText: { fontSize: 11, fontWeight: '700', color: Colors.text },

  badge:     { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6 },
  badgeText: { fontSize: 9, fontWeight: '800', letterSpacing: 0.4 },
});
