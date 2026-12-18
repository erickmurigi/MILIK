import { useState } from 'react';
import { FlatList, RefreshControl, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import MilikLoader from '../../../../components/ui/MilikLoader';
import DropdownFilter from '../../../../components/ui/DropdownFilter';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  Screen, SearchBar, FilterTabs, ListRow, RowSeparator, EmptyState, ErrorState, LoadingFooter, Fab, listStyles, theme,
  longList,
} from '../../../../components/milik';
import type { Tone } from '../../../../components/milik';
import { useDebounced, usePmsList, useReloadOnFocus } from '../../../../hooks/usePmsList';
import { fmtDate } from '../../../../utils/pmsFormat';
import { useTerms } from '../../../../utils/terms';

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

const STATUS_TONE: Record<string, Tone> = {
  scheduled:   'warning',
  in_progress: 'brand',
  completed:   'success',
  cancelled:   'neutral',
};

const STATUS_LABELS: Record<string, string> = {
  scheduled:   'Scheduled',
  in_progress: 'In progress',
  completed:   'Completed',
  cancelled:   'Cancelled',
};

const TYPE_LABELS: Record<string, string> = {
  routine:   'Routine',
  move_in:   'Move in',
  move_out:  'Move out',
  safety:    'Safety',
  emergency: 'Emergency',
  custom:    'Custom',
};

const FILTER_TABS = ['all', 'scheduled', 'in_progress', 'completed', 'cancelled'] as const;
type FilterTab = typeof FILTER_TABS[number];

const TYPE_TABS = ['all', 'routine', 'move_in', 'move_out', 'safety', 'emergency', 'custom'] as const;
type TypeTab = typeof TYPE_TABS[number];
const STATUS_ITEMS = FILTER_TABS.map(f => ({ key: f, label: f === 'all' ? 'All' : (STATUS_LABELS[f] ?? f) }));
const TYPE_ITEMS = TYPE_TABS.map(t => ({ key: t as string, label: t === 'all' ? 'All types' : (TYPE_LABELS[t] ?? t) }));

export default function InspectionsScreen() {
  const T = useTerms();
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
    const prop = item.unit?.property?.propertyName ?? item.unit?.property?.name
      ?? item.property?.propertyName ?? item.property?.name ?? '';

    return (
      <ListRow
        overline={item.inspectionNumber || 'Inspection'}
        title={[item.unit?.unitNumber ? `${T.unit} ${item.unit.unitNumber}` : null, prop].filter(Boolean).join(' · ') || (TYPE_LABELS[item.type] ?? item.type)}
        subtitle={[TYPE_LABELS[item.type] ?? item.type, item.inspectorName].filter(Boolean).join(' · ')}
        meta={item.status === 'completed' && item.completedDate ? `Completed ${fmtDate(item.completedDate)}` : `Scheduled ${fmtDate(item.scheduledDate)}`}
        amount={typeof item.score === 'number' ? `Score ${item.score}` : undefined}
        statusLabel={STATUS_LABELS[item.status] ?? item.status?.replace(/_/g, ' ')}
        statusTone={STATUS_TONE[item.status] ?? 'warning'}
        onPress={() => router.push(`/pms/inspections/${item._id}` as any)}
      />
    );
  };

  const filtered = !!(debouncedSearch || filter !== 'all' || type !== 'all');

  return (
    <Screen>
      <SearchBar
        value={search}
        onChangeText={setSearch}
        placeholder="Inspection number or notes"
        right={<DropdownFilter title="Type" value={type} options={TYPE_ITEMS} onChange={k => setType(k as TypeTab)} style={styles.filter} />}
      />
      <FilterTabs items={STATUS_ITEMS} value={filter} onChange={k => setFilter(k as FilterTab)} />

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
              icon="clipboard-outline"
              title={filtered ? 'No matching inspections' : 'No inspections yet'}
              message={filtered ? 'Nothing matches this search or filter.' : 'Inspections you schedule will appear here.'}
            />
          }
          ListFooterComponent={<LoadingFooter visible={list.loadingMore} />}
        />
      )}

      <Fab label="New inspection" onPress={() => router.push('/pms/inspections/new' as any)} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  filter: { maxWidth: 130, height: 40 },
});
