import { useCallback, useState } from 'react';
import { FlatList, RefreshControl } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import {
  Screen, SearchBar, FilterTabs, ListRow, RowSeparator, EmptyState, ErrorState, LoadingFooter, Fab, StatusPill, listStyles, theme,
  longList,
} from '../../../../components/milik';
import { usePagedList, useDebounced, Page } from '../../../../hooks/usePagedList';
import { fmtDate, fmtKES } from '../../../../utils/pmsFormat';
import { REQUISITION_PRIORITY_OPTIONS, REQUISITION_STATUS_CFG } from '../../../../constants/accounting';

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

const PRIORITY = Object.fromEntries(REQUISITION_PRIORITY_OPTIONS.map(p => [p.key, p]));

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
    usePagedList<Requisition>(fetchPage, `${statusFilter}|${q}`, 'accounting/requisitions');

  const renderItem = ({ item }: { item: Requisition }) => {
    const sc = REQUISITION_STATUS_CFG[item.status] ?? REQUISITION_STATUS_CFG.draft;
    const pri = item.priority === 'high' || item.priority === 'urgent' ? PRIORITY[item.priority] : null;
    return (
      <ListRow
        overline={item.requisitionNo}
        title={item.title}
        meta={[fmtDate(item.requestDate ?? item.createdAt), personName(item.requestedBy)].filter(Boolean).join(' · ')}
        amount={fmtKES(item.amount)}
        statusLabel={sc.label}
        statusTone={sc.tone}
        right={pri ? <StatusPill label={pri.label} tone={pri.tone} size="sm" /> : undefined}
        onPress={() => router.push(`/accounting/requisitions/${item._id}` as any)}
      />
    );
  };

  return (
    <Screen>
      <SearchBar value={search} onChangeText={setSearch} placeholder="Search purpose or requester" />
      <FilterTabs items={TABS} value={statusFilter} onChange={setStatusFilter} />

      {loading ? <MilikLoader fullscreen /> : (
        <FlatList
          data={items}
          keyExtractor={r => r._id}
          renderItem={renderItem}
          ItemSeparatorComponent={RowSeparator}
          contentContainerStyle={listStyles.content}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={theme.color.primary} />}
          {...longList}
          onEndReached={loadMore}
          onEndReachedThreshold={0.3}
          ListEmptyComponent={
            error
              ? <ErrorState message={error} onRetry={retry} />
              : <EmptyState icon="clipboard-outline" title="No requisitions" message={q || statusFilter ? 'Nothing matches this filter.' : 'Expense requests will appear here.'} />
          }
          ListFooterComponent={<LoadingFooter visible={loadingMore} />}
        />
      )}

      <Fab label="New requisition" onPress={() => router.push('/accounting/requisitions/new' as any)} />
    </Screen>
  );
}
