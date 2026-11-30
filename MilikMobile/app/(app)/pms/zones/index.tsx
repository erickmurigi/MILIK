import { useCallback, useState } from 'react';
import {
  View, Text, StyleSheet, FlatList, TextInput, TouchableOpacity,
  ActivityIndicator, RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Colors } from '../../../../constants/colors';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import ListErrorState from '../../../../components/ui/ListErrorState';
import { usePagedList, useDebounced, Page } from '../../../../hooks/usePagedList';

type OfficerRef = { _id: string; surname?: string; otherNames?: string };

type Zone = {
  _id:               string;
  name:               string;
  code:               string;
  description?:       string;
  type?:              string;
  color?:             string;
  isActive?:          boolean;
  fieldOfficers?:     OfficerRef[];
  propertyCount?:     number;
  fieldOfficerCount?: number;
};

const TYPE_LABEL: Record<string, string> = {
  geographic:  'Geographic',
  performance: 'Performance',
  portfolio:   'Portfolio',
  other:       'Other',
};

const officerName = (o: OfficerRef) => [o.surname, o.otherNames].filter(Boolean).join(' ') || 'Unnamed';

const TYPE_TABS = [
  { key: '',            label: 'All'         },
  { key: 'geographic',  label: 'Geographic'  },
  { key: 'performance', label: 'Performance' },
  { key: 'portfolio',   label: 'Portfolio'   },
  { key: 'other',       label: 'Other'       },
] as const;

const ACTIVE_TABS = [
  { key: '',      label: 'All'      },
  { key: 'true',  label: 'Active'   },
  { key: 'false', label: 'Inactive' },
] as const;

const LIMIT = 50;

export default function ZonesScreen() {
  const [search, setSearch] = useState('');
  const [type,   setType]   = useState<string>('');
  const [active, setActive] = useState<string>('');
  const q = useDebounced(search.trim(), 400);

  const fetchPage = useCallback(async (page: number): Promise<Page<Zone>> => {
    const params: Record<string, string | number> = { page, limit: LIMIT };
    if (q) params.search = q;
    if (type) params.type = type;
    if (active) params.isActive = active;
    const { data } = await api.get('/zones', { params });
    const items: Zone[] = Array.isArray(data?.zones) ? data.zones : [];
    return { items, hasMore: page < Number(data?.pages ?? 0) };
  }, [q, type, active]);

  const { items: zones, loading, refreshing, loadingMore, error, refresh, retry, loadMore } =
    usePagedList<Zone>(fetchPage, `${q}|${type}|${active}`);

  const renderItem = ({ item }: { item: Zone }) => {
    const officers = item.fieldOfficers ?? [];
    return (
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <View style={[styles.colorDot, { backgroundColor: item.color || Colors.primary }]} />
          <View style={{ flex: 1 }}>
            <Text style={styles.zoneName} numberOfLines={1}>{item.name}</Text>
            <Text style={styles.zoneCode} numberOfLines={1}>
              {item.code}{item.type ? ` · ${TYPE_LABEL[item.type] ?? item.type}` : ''}
            </Text>
          </View>
          {item.isActive === false ? (
            <View style={[styles.badge, { backgroundColor: Colors.borderLight }]}>
              <Text style={[styles.badgeText, { color: Colors.textMuted }]}>INACTIVE</Text>
            </View>
          ) : null}
        </View>

        {item.description ? (
          <Text style={styles.description} numberOfLines={2}>{item.description}</Text>
        ) : null}

        <View style={styles.statsRow}>
          <View style={styles.stat}>
            <Text style={styles.statValue}>{item.propertyCount ?? 0}</Text>
            <Text style={styles.statLabel}>Properties</Text>
          </View>
          <View style={[styles.stat, styles.statBorder]}>
            <Text style={styles.statValue}>{item.fieldOfficerCount ?? officers.length}</Text>
            <Text style={styles.statLabel}>Officers</Text>
          </View>
        </View>

        {officers.length > 0 ? (
          <View style={styles.officerRow}>
            <Ionicons name="person-outline" size={13} color={Colors.textMuted} />
            <Text style={styles.officerText} numberOfLines={1}>
              {officers.map(officerName).join(', ')}
            </Text>
          </View>
        ) : null}
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <View style={styles.searchRow}>
        <View style={styles.searchBox}>
          <Ionicons name="search-outline" size={16} color={Colors.textMuted} />
          <TextInput
            style={styles.searchInput}
            placeholder="Search zone name or code..."
            placeholderTextColor={Colors.textMuted}
            value={search}
            onChangeText={setSearch}
            returnKeyType="search"
            autoCorrect={false}
          />
          {search ? (
            <TouchableOpacity onPress={() => setSearch('')} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Ionicons name="close-circle" size={16} color={Colors.textMuted} />
            </TouchableOpacity>
          ) : null}
        </View>
      </View>

      <FlatList
        horizontal
        data={TYPE_TABS}
        keyExtractor={t => t.key || 'all-type'}
        showsHorizontalScrollIndicator={false}
        style={{ flexGrow: 0 }}
        contentContainerStyle={styles.tabsRow}
        renderItem={({ item: t }) => (
          <TouchableOpacity
            style={[styles.tab, type === t.key && styles.tabActive]}
            onPress={() => setType(t.key)}
          >
            <Text style={[styles.tabText, type === t.key && styles.tabTextActive]}>{t.label}</Text>
          </TouchableOpacity>
        )}
      />

      <FlatList
        horizontal
        data={ACTIVE_TABS}
        keyExtractor={t => t.key || 'all-active'}
        showsHorizontalScrollIndicator={false}
        style={{ flexGrow: 0 }}
        contentContainerStyle={[styles.tabsRow, { paddingBottom: 8 }]}
        renderItem={({ item: t }) => (
          <TouchableOpacity
            style={[styles.tab, active === t.key && styles.tabActive]}
            onPress={() => setActive(t.key)}
          >
            <Text style={[styles.tabText, active === t.key && styles.tabTextActive]}>{t.label}</Text>
          </TouchableOpacity>
        )}
      />

      {loading ? (
        <MilikLoader fullscreen />
      ) : (
        <FlatList
          data={zones}
          keyExtractor={item => item._id}
          renderItem={renderItem}
          contentContainerStyle={styles.list}
          ItemSeparatorComponent={() => <View style={{ height: 12 }} />}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={Colors.primary} />}
          onEndReached={loadMore}
          onEndReachedThreshold={0.3}
          ListEmptyComponent={
            error ? (
              <ListErrorState message={error} onRetry={retry} />
            ) : (
              <View style={styles.centered}>
                <Ionicons name="map-outline" size={48} color={Colors.border} />
                <Text style={styles.emptyText}>No zones found</Text>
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
  );
}

const styles = StyleSheet.create({
  safe:      { flex: 1, backgroundColor: Colors.background },
  centered:  { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, paddingTop: 80 },
  emptyText: { fontSize: 15, color: Colors.textMuted },

  searchRow: { paddingHorizontal: 16, paddingVertical: 10 },
  searchBox: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: Colors.white, borderRadius: 12,
    borderWidth: 1, borderColor: Colors.border,
    paddingHorizontal: 12, height: 44,
  },
  searchInput: { flex: 1, fontSize: 14, color: Colors.text },

  tabsRow: { paddingHorizontal: 16, paddingBottom: 4, gap: 7 },
  tab: {
    paddingHorizontal: 13, paddingVertical: 6, borderRadius: 20,
    backgroundColor: Colors.white, borderWidth: 1, borderColor: Colors.border,
  },
  tabActive:     { backgroundColor: Colors.primary, borderColor: Colors.primary },
  tabText:       { fontSize: 12, fontWeight: '600', color: Colors.textSecondary },
  tabTextActive: { color: Colors.white },

  list: { paddingHorizontal: 16, paddingBottom: 40, paddingTop: 4 },

  card: {
    backgroundColor: Colors.white,
    borderRadius: 16, borderWidth: 1, borderColor: Colors.border,
    padding: 16, gap: 10,
  },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  colorDot:   { width: 14, height: 14, borderRadius: 7 },
  zoneName:   { fontSize: 15, fontWeight: '800', color: Colors.text },
  zoneCode:   { fontSize: 12, color: Colors.textMuted, marginTop: 2 },

  badge:     { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  badgeText: { fontSize: 10, fontWeight: '800', letterSpacing: 0.4 },

  description: { fontSize: 12, color: Colors.textSecondary },

  statsRow: { flexDirection: 'row' },
  stat:       { flex: 1, alignItems: 'center', gap: 2 },
  statBorder: { borderLeftWidth: 1, borderColor: Colors.border },
  statValue:  { fontSize: 16, fontWeight: '900', color: Colors.text },
  statLabel:  { fontSize: 10, color: Colors.textMuted, fontWeight: '600' },

  officerRow:  { flexDirection: 'row', alignItems: 'center', gap: 6 },
  officerText: { fontSize: 12, color: Colors.textMuted, flex: 1 },
});
