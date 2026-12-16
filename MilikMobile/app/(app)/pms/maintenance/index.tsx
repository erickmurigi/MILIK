import { useState } from 'react';
import { FlatList, RefreshControl } from 'react-native';
import { useRouter } from 'expo-router';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  Screen, SearchBar, FilterTabs, Segmented, ListRow, RowSeparator, StatusPill, EmptyState, ErrorState, LoadingFooter, Fab, listStyles, theme,
  longList,
} from '../../../../components/milik';
import type { Tone } from '../../../../components/milik';
import { useDebounced, usePmsList, useReloadOnFocus } from '../../../../hooks/usePmsList';
import { fmtDate } from '../../../../utils/pmsFormat';

type MaintenanceItem = {
  _id:         string;
  title:       string;
  description: string;
  priority:    string;
  status:      string;
  createdAt:   string;
  tenant?:     { name?: string; phone?: string } | null;
  unit?:       { unitNumber?: string; property?: { propertyName?: string; name?: string } | null } | null;
};

const PRIORITY_TONE: Record<string, Tone> = {
  emergency: 'danger',
  high:      'danger',
  medium:    'warning',
  low:       'neutral',
};

const STATUS_TONE: Record<string, Tone> = {
  pending:     'danger',
  in_progress: 'warning',
  completed:   'success',
  cancelled:   'neutral',
};

const STATUS_LABELS: Record<string, string> = {
  pending:     'Pending',
  in_progress: 'In progress',
  completed:   'Completed',
  cancelled:   'Cancelled',
};

const FILTER_TABS = ['all', 'pending', 'in_progress', 'completed', 'cancelled'] as const;
type FilterTab = typeof FILTER_TABS[number];
const STATUS_ITEMS = FILTER_TABS.map(f => ({ key: f, label: f === 'all' ? 'All' : f === 'in_progress' ? 'In progress' : f.charAt(0).toUpperCase() + f.slice(1) }));

const PRIORITY_TABS = ['all', 'low', 'medium', 'high', 'emergency'] as const;
type PriorityTab = typeof PRIORITY_TABS[number];
const PRIORITY_TAB_LABEL: Record<PriorityTab, string> = {
  all: 'All', low: 'Low', medium: 'Medium', high: 'High', emergency: 'Emergency',
};
const PRIORITY_ITEMS = PRIORITY_TABS.map(p => ({ key: p, label: PRIORITY_TAB_LABEL[p] }));

export default function MaintenanceScreen() {
  const router = useRouter();
  const [search,   setSearch]   = useState('');
  const [filter,   setFilter]   = useState<FilterTab>('pending');
  const [priority, setPriority] = useState<PriorityTab>('all');
  const debouncedSearch = useDebounced(search.trim(), 400);

  const list = usePmsList<MaintenanceItem>({
    path: '/maintenances',
    params: {
      status:   filter === 'all' ? undefined : filter,
      priority: priority === 'all' ? undefined : priority,
      search:   debouncedSearch || undefined,
    },
    parse: d => ({ rows: d?.data ?? [], pages: d?.pages, total: d?.total }),
  });
  useReloadOnFocus(list.reload);

  const renderItem = ({ item }: { item: MaintenanceItem }) => {
    const prop = item.unit?.property?.propertyName ?? item.unit?.property?.name ?? '';
    const priority = item.priority ?? 'medium';
    const urgent = priority === 'high' || priority === 'emergency';

    return (
      <ListRow
        title={item.title || 'Untitled request'}
        subtitle={[item.unit?.unitNumber, prop, item.tenant?.name].filter(Boolean).join(' · ') || null}
        meta={[fmtDate(item.createdAt), urgent ? null : `${PRIORITY_TAB_LABEL[priority as PriorityTab] ?? priority} priority`].filter(Boolean).join(' · ')}
        statusLabel={STATUS_LABELS[item.status] ?? item.status?.replace(/_/g, ' ')}
        statusTone={STATUS_TONE[item.status] ?? 'danger'}
        right={urgent ? <StatusPill label={PRIORITY_TAB_LABEL[priority as PriorityTab]} tone={PRIORITY_TONE[priority]} size="sm" /> : undefined}
        onPress={() => router.push(`/pms/maintenance/${item._id}` as any)}
      />
    );
  };

  const filtered = !!(debouncedSearch || filter !== 'all' || priority !== 'all');

  return (
    <Screen>
      <SearchBar value={search} onChangeText={setSearch} placeholder="Title, unit, property or tenant" />
      <FilterTabs items={STATUS_ITEMS} value={filter} onChange={k => setFilter(k as FilterTab)} />
      <Segmented items={PRIORITY_ITEMS} value={priority} onChange={setPriority} icon="flag-outline" />

      {list.loading ? (
        <MilikLoader fullscreen />
      ) : list.error && list.items.length === 0 ? (
        <ErrorState message={list.error} onRetry={list.retry} />
      ) : (
        <FlatList
          data={list.items}
          keyExtractor={item => item._id}
          renderItem={renderItem}
          ItemSeparatorComponent={RowSeparator}
          contentContainerStyle={listStyles.content}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={theme.color.primary} />}
          {...longList}
          onEndReached={list.loadMore}
          onEndReachedThreshold={0.3}
          ListHeaderComponent={list.error ? <ErrorBanner message={list.error} onRetry={list.reload} /> : null}
          ListEmptyComponent={
            <EmptyState
              icon="construct-outline"
              title={filtered ? 'No matching requests' : 'No maintenance requests'}
              message={filtered ? 'Nothing matches this search or filter.' : 'Requests you log will appear here.'}
            />
          }
          ListFooterComponent={<LoadingFooter visible={list.loadingMore} />}
        />
      )}

      <Fab label="New maintenance request" onPress={() => router.push('/pms/maintenance/new' as any)} />
    </Screen>
  );
}
