import { useCallback, useState } from 'react';
import { View, Text, StyleSheet, FlatList, RefreshControl } from 'react-native';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import {
  Screen, SearchBar, FilterTabs, Segmented, StatusPill, RowSeparator, EmptyState, ErrorState, LoadingFooter, listStyles, theme,
  longList,
} from '../../../../components/milik';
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
    usePagedList<Zone>(fetchPage, `${q}|${type}|${active}`, 'pms/zones');

  const renderItem = ({ item }: { item: Zone }) => {
    const officers = item.fieldOfficers ?? [];
    const props = item.propertyCount ?? 0;
    const offs = item.fieldOfficerCount ?? officers.length;
    return (
      <View style={styles.row}>
        <View style={[styles.dot, { backgroundColor: item.color || theme.color.primary }]} />
        <View style={styles.rowMain}>
          <Text style={styles.overline} numberOfLines={1}>
            {item.code}{item.type ? ` · ${TYPE_LABEL[item.type] ?? item.type}` : ''}
          </Text>
          <Text style={styles.title} numberOfLines={1}>{item.name}</Text>
          {item.description ? <Text style={styles.sub} numberOfLines={2}>{item.description}</Text> : null}
          {officers.length > 0 ? (
            <Text style={styles.meta} numberOfLines={1}>{officers.map(officerName).join(', ')}</Text>
          ) : null}
        </View>
        <View style={styles.rowRight}>
          <Text style={styles.count}>{props} {props === 1 ? 'property' : 'properties'}</Text>
          <Text style={styles.countSub}>{offs} {offs === 1 ? 'officer' : 'officers'}</Text>
          {item.isActive === false ? <StatusPill size="sm" label="Inactive" tone="neutral" /> : null}
        </View>
      </View>
    );
  };

  return (
    <Screen>
      <SearchBar value={search} onChangeText={setSearch} placeholder="Zone name or code" />
      <FilterTabs items={TYPE_TABS} value={type} onChange={setType} />
      <Segmented items={ACTIVE_TABS} value={active as typeof ACTIVE_TABS[number]['key']} onChange={setActive} />

      {loading ? (
        <MilikLoader fullscreen />
      ) : error && zones.length === 0 ? (
        <ErrorState message={error} onRetry={retry} />
      ) : (
        <FlatList
          data={zones}
          keyExtractor={item => item._id}
          renderItem={renderItem}
          ItemSeparatorComponent={RowSeparator}
          contentContainerStyle={listStyles.contentNoFab}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={theme.color.primary} />}
          {...longList}
          onEndReached={loadMore}
          onEndReachedThreshold={0.3}
          ListEmptyComponent={
            <EmptyState
              icon="map-outline"
              title="No zones found"
              message={q || type || active ? 'Nothing matches this search or filter.' : 'Zones set up on the web app will appear here.'}
            />
          }
          ListFooterComponent={<LoadingFooter visible={loadingMore} />}
        />
      )}
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  row:      { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: 11, minHeight: 56, backgroundColor: color.surface },
  dot:      { width: 10, height: 10, borderRadius: 5 },
  rowMain:  { flex: 1, minWidth: 0, gap: 1 },
  overline: { fontSize: 10.5, fontWeight: '700', color: color.textFaint, letterSpacing: 0.4 },
  title:    { fontSize: 14.5, fontWeight: '600', color: color.text },
  sub:      { fontSize: 12.5, color: color.textMuted },
  meta:     { fontSize: 11.5, color: color.textFaint, marginTop: 1 },
  rowRight: { alignItems: 'flex-end', gap: 3 },
  count:    { fontSize: 13, fontWeight: '700', color: color.text, fontVariant: ['tabular-nums'] },
  countSub: { fontSize: 11.5, color: color.textMuted, fontVariant: ['tabular-nums'] },
});
