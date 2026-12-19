import { useEffect, useMemo, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet } from 'react-native';
import { useRouter, useLocalSearchParams, Stack } from 'expo-router';
import { getActivePropertyChoices } from '../../../../services/lookups';
import MilikLoader from '../../../../components/ui/MilikLoader';
import DropdownFilter from '../../../../components/ui/DropdownFilter';
import {
  Screen, SearchBar, FilterTabs, Segmented, ListRow, RowSeparator, EmptyState, ErrorState, LoadingFooter, listStyles, theme,
  longList,
} from '../../../../components/milik';
import { usePmsList, useDebounced, useReloadOnFocus } from '../../../../hooks/usePmsList';
import { fmtKES } from '../../../../utils/pmsFormat';
import { useTerms, lower } from '../../../../utils/terms';
import { unitStatusLabel, unitStatusTone, vacantFor } from '../../../../utils/units';

type Unit = {
  _id:            string;
  unitNumber:     string;
  unitType?:      string;
  rent?:          number;
  status?:        string;
  vacantSince?:   string | null;
  property?:      { _id?: string; propertyName?: string; propertyCode?: string } | string | null;
  currentTenant?: { _id?: string; name?: string; phone?: string } | null;
};

type Property = { _id: string; propertyName: string };

// The server filters on the unit's stored status (GET /units ?status=).
const STATUS_TABS = [
  { key: '',         label: 'All'      },
  { key: 'vacant',   label: 'Vacant'   },
  { key: 'occupied', label: 'Occupied' },
] as const;
type StatusKey = typeof STATUS_TABS[number]['key'];

// GET /units searches either the unit number or the occupying tenant's name, not both at once.
type SearchBy = 'unit' | 'tenant';

const parse = (data: any) => ({
  rows:  Array.isArray(data?.data) ? (data.data as Unit[]) : [],
  pages: Number(data?.pages ?? 0),
  total: Number(data?.total ?? 0),
});

export default function UnitsScreen() {
  const T = useTerms();
  const router = useRouter();
  const { status: statusParam, property: propertyParam, propertyName: propertyNameParam } =
    useLocalSearchParams<{ status?: string; property?: string; propertyName?: string }>();

  const [query,          setQuery]          = useState('');
  const [searchBy,       setSearchBy]       = useState<SearchBy>('unit');
  const [status,         setStatus]         = useState<StatusKey>(statusParam === 'vacant' || statusParam === 'occupied' ? statusParam : '');
  const [propertyFilter, setPropertyFilter] = useState(propertyParam ?? '');
  const [properties,     setProperties]     = useState<Property[]>([]);
  const q = useDebounced(query.trim(), 400);

  useEffect(() => {
    getActivePropertyChoices().then(setProperties).catch(() => {});
  }, []);

  const params = useMemo(() => ({
    status:     status || undefined,
    property:   propertyFilter || undefined,
    unitNumber: q && searchBy === 'unit' ? q : undefined,
    tenantName: q && searchBy === 'tenant' ? q : undefined,
  }), [status, propertyFilter, q, searchBy]);

  const list = usePmsList<Unit>({ path: '/units', params, limit: 30, parse });
  useReloadOnFocus(list.reload);
  const { items, total, loading, refreshing, loadingMore, error, refresh, retry, loadMore } = list;

  // A property passed in from another screen stays selectable even if it is not in the active list.
  const propertyOptions = useMemo(() => {
    const opts = [{ key: '', label: `All ${lower(T.properties)}` }, ...properties.map(p => ({ key: p._id, label: p.propertyName }))];
    if (propertyParam && propertyNameParam && !properties.some(p => p._id === propertyParam)) {
      opts.push({ key: propertyParam, label: propertyNameParam });
    }
    return opts;
  }, [properties, propertyParam, propertyNameParam, T.properties]);

  // The count shows on the selected tab only: it comes free with the page already loaded.
  const tabs = useMemo(
    () => STATUS_TABS.map(t => (t.key === status && !loading && !error ? { ...t, count: total } : t)),
    [status, total, loading, error],
  );

  const renderItem = ({ item }: { item: Unit }) => {
    const prop     = item.property && typeof item.property === 'object' ? item.property : null;
    const st       = item.status || 'vacant';
    const occupant = item.currentTenant?.name;
    const extra    = occupant || vacantFor(st, item.vacantSince);
    return (
      <ListRow
        title={`${T.unit} ${item.unitNumber}`}
        subtitle={[prop?.propertyName, item.unitType, extra].filter(Boolean).join(' · ') || null}
        amount={fmtKES(item.rent)}
        status={st}
        statusLabel={unitStatusLabel(st)}
        statusTone={unitStatusTone(st)}
        onPress={() => router.push(`/pms/units/${item._id}` as any)}
      />
    );
  };

  const filtered = !!(q || status || propertyFilter);

  return (
    <>
      <Stack.Screen options={{ title: status === 'vacant' ? 'Vacancies' : T.units }} />
      <Screen>
        <SearchBar
          value={query}
          onChangeText={setQuery}
          placeholder={searchBy === 'unit' ? `${T.unit} number` : `${T.tenant} name`}
          right={propertyOptions.length > 1 ? (
            <DropdownFilter title={T.property} value={propertyFilter} options={propertyOptions} onChange={setPropertyFilter} style={styles.propFilter} />
          ) : null}
        />
        {query ? (
          <Segmented
            icon="search"
            items={[{ key: 'unit', label: `${T.unit} no.` }, { key: 'tenant', label: `${T.tenant} name` }] as const}
            value={searchBy}
            onChange={setSearchBy}
          />
        ) : null}
        <FilterTabs items={tabs} value={status} onChange={k => setStatus(k as StatusKey)} />

        {loading ? (
          <MilikLoader fullscreen />
        ) : (
          <FlatList
            data={items}
            keyExtractor={u => u._id}
            renderItem={renderItem}
            contentContainerStyle={listStyles.contentNoFab}
            keyboardShouldPersistTaps="handled"
            ItemSeparatorComponent={RowSeparator}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={theme.color.primary} />}
            {...longList}
            onEndReached={loadMore}
            onEndReachedThreshold={0.3}
            ListEmptyComponent={
              error
                ? <ErrorState message={error} onRetry={retry} />
                : <EmptyState
                    icon="grid-outline"
                    title={status === 'vacant' ? `No vacant ${lower(T.units)}` : `No ${lower(T.units)} found`}
                    message={filtered ? 'Nothing matches this search or filter.' : `${T.units} you add on the web will appear here.`}
                  />
            }
            ListFooterComponent={<LoadingFooter visible={loadingMore} />}
          />
        )}
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  propFilter: { maxWidth: 140, height: 40 },
});
