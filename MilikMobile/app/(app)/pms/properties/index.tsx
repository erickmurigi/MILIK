import { useCallback, useState } from 'react';
import { FlatList, RefreshControl } from 'react-native';
import { useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import {
  Screen, SearchBar, FilterTabs, ListRow, RowSeparator, EmptyState, ErrorState, LoadingFooter, listStyles, theme,
  longList,
} from '../../../../components/milik';
import type { Tone } from '../../../../components/milik';
import { usePagedList, useDebounced, Page } from '../../../../hooks/usePagedList';

type Property = {
  _id:            string;
  propertyName:   string;
  propertyCode?:  string;
  address?:       string;
  townCityState?: string;
  propertyType?:  string;
  status?:        string;
  landlords?:     {
    isPrimary?:  boolean;
    name?:       string;
    landlordId?: { landlordName?: string; firstName?: string; lastName?: string } | string | null;
  }[];
  totalUnits?:    number;
  occupiedUnits?: number;
  vacantUnits?:   number;
};

const STATUS_TONE: Record<string, Tone> = {
  active:      'success',
  maintenance: 'warning',
  closed:      'danger',
  archived:    'neutral',
};

// The server only knows active | maintenance | closed | archived (lowercase).
const STATUS_TABS = [
  { key: 'active',      label: 'Active'      },
  { key: 'maintenance', label: 'Maintenance' },
  { key: 'closed',      label: 'Closed'      },
  { key: 'archived',    label: 'Archived'    },
  { key: '',            label: 'All'         },
] as const;

const LIMIT = 20;

const pct = (occ = 0, total = 0) =>
  total > 0 ? Math.round((occ / total) * 100) : 0;

// Properties can have several landlords; show the primary one (+ N more).
const landlordName = (list?: Property['landlords']) => {
  if (!list?.length) return '';
  const primary = list.find(l => l.isPrimary) ?? list[0];
  const ref = primary.landlordId && typeof primary.landlordId === 'object' ? primary.landlordId : null;
  const name = primary.name || ref?.landlordName || [ref?.firstName, ref?.lastName].filter(Boolean).join(' ');
  if (!name) return '';
  return list.length > 1 ? `${name} +${list.length - 1} more` : name;
};

export default function PropertiesScreen() {
  const router = useRouter();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<string>('active');
  const q = useDebounced(search.trim(), 400);

  const fetchPage = useCallback(async (page: number): Promise<Page<Property>> => {
    const params: Record<string, string | number> = { page, limit: LIMIT };
    if (q)      params.search = q;
    if (status) params.status = status;
    const { data } = await api.get('/properties', { params });
    const items: Property[] = Array.isArray(data?.data) ? data.data : [];
    return { items, hasMore: page < Number(data?.pagination?.pages ?? 0) };
  }, [q, status]);

  const { items: properties, loading, refreshing, loadingMore, error, refresh, retry, loadMore } =
    usePagedList<Property>(fetchPage, `${q}|${status}`, 'pms/properties');

  const renderItem = ({ item }: { item: Property }) => {
    const occ    = item.occupiedUnits ?? 0;
    const total  = item.totalUnits    ?? 0;
    const vac    = item.vacantUnits   ?? Math.max(0, total - occ);
    const p      = pct(occ, total);
    const status = item.status ?? 'active';
    const owner  = landlordName(item.landlords);
    const loc    = [item.address, item.townCityState].filter(Boolean).join(', ');

    return (
      <ListRow
        overline={[item.propertyCode, item.propertyType].filter(Boolean).join(' · ') || undefined}
        title={item.propertyName}
        subtitle={[owner, loc].filter(Boolean).join(' · ') || null}
        meta={total > 0 ? `${total} units · ${occ} occupied · ${vac} vacant` : null}
        amount={total > 0 ? `${p}%` : undefined}
        amountTone={p >= 80 ? 'success' : p >= 50 ? 'warning' : 'danger'}
        status={status !== 'active' ? status : null}
        statusTone={STATUS_TONE[status]}
        onPress={() => router.push(`/pms/properties/${item._id}` as any)}
      />
    );
  };

  return (
    <Screen>
      <SearchBar value={search} onChangeText={setSearch} placeholder="Search name, code or LR number" />
      <FilterTabs items={STATUS_TABS} value={status} onChange={setStatus} />

      {loading ? (
        <MilikLoader fullscreen />
      ) : (
        <FlatList
          data={properties}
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
            error
              ? <ErrorState message={error} onRetry={retry} />
              : <EmptyState icon="business-outline" title="No properties found" message={q ? 'Nothing matches this search.' : 'No properties with this status.'} />
          }
          ListFooterComponent={<LoadingFooter visible={loadingMore} />}
        />
      )}
    </Screen>
  );
}
