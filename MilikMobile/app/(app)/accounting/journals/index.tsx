import { useCallback, useState } from 'react';
import { FlatList, RefreshControl } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import {
  Screen, SearchBar, FilterTabs, Segmented, ListRow, RowSeparator, EmptyState, ErrorState, LoadingFooter, Fab, listStyles, theme,
  longList,
} from '../../../../components/milik';
import type { Tone } from '../../../../components/milik';
import { fmtDate, fmtKES } from '../../../../utils/pmsFormat';
import { usePagedList, useDebounced, Page } from '../../../../hooks/usePagedList';

type Journal = {
  _id:            string;
  reference?:     string;
  narration:      string;
  date:           string;
  status:         string;
  approvalStatus?: string;
  journalNo?:     string;
  amount:         number;
  createdBy?:     { surname?: string; otherNames?: string };
};

// JournalEntry.status is the posting state: draft | posted | reversed
// approvalStatus (pending_review / reviewed / approved) is a separate workflow field
const STATUS_CFG: Record<string, { tone: Tone; label: string }> = {
  draft:    { tone: 'neutral', label: 'Draft'    },
  posted:   { tone: 'success', label: 'Posted'   },
  reversed: { tone: 'danger',  label: 'Reversed' },
};
// While a draft is in the approval workflow, that is what the row shows.
const APPROVAL_CFG: Record<string, { tone: Tone; label: string }> = {
  pending_review: { tone: 'warning', label: 'Awaiting review' },
  reviewed:       { tone: 'info',    label: 'Reviewed'        },
  approved:       { tone: 'brand',   label: 'Approved'        },
  rejected:       { tone: 'danger',  label: 'Rejected'        },
};

const TABS = [
  { key: '',         label: 'All'      },
  { key: 'draft',    label: 'Draft'    },
  { key: 'posted',   label: 'Posted'   },
  { key: 'reversed', label: 'Reversed' },
] as const;

type Period = '1M' | '3M' | '6M' | '1Y' | 'All';

const PERIOD_TABS: { key: Period; label: string }[] = [
  { key: '1M',  label: '1 Mo'    },
  { key: '3M',  label: '3 Mo'    },
  { key: '6M',  label: '6 Mo'    },
  { key: '1Y',  label: 'This Yr' },
  { key: 'All', label: 'All'     },
];

const getPeriodDates = (p: Period): { startDate?: string; endDate?: string } => {
  if (p === 'All') return {};
  const today = new Date();
  const endDate = today.toISOString().slice(0, 10);
  let from: Date;
  if      (p === '1M') from = new Date(today.getFullYear(), today.getMonth(),     1);
  else if (p === '3M') from = new Date(today.getFullYear(), today.getMonth() - 2, 1);
  else if (p === '6M') from = new Date(today.getFullYear(), today.getMonth() - 5, 1);
  else                 from = new Date(today.getFullYear(), 0, 1);
  return { startDate: from.toISOString().slice(0, 10), endDate };
};

export default function JournalsScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ status?: string }>();

  const [statusFilter, setStatusFilter] = useState(params.status ?? '');
  const [period,       setPeriod]       = useState<Period>('3M');
  const [search,       setSearch]       = useState('');
  const q = useDebounced(search.trim(), 400);

  const LIMIT = 30;

  const fetchPage = useCallback(async (page: number): Promise<Page<Journal>> => {
    const p: Record<string, string> = { page: String(page), limit: String(LIMIT) };
    if (statusFilter) p.status = statusFilter;
    const { startDate, endDate } = getPeriodDates(period);
    if (startDate) p.startDate = startDate;
    if (endDate)   p.endDate   = endDate;
    if (q) p.search = q;
    const { data } = await api.get('/journals', { params: p });
    const items: Journal[] = Array.isArray(data?.data) ? data.data : [];
    return { items, hasMore: page < Number(data?.pages ?? 0) };
  }, [statusFilter, period, q]);

  const { items, loading, refreshing, loadingMore, error, refresh, retry, loadMore } =
    usePagedList<Journal>(fetchPage, `${statusFilter}|${period}|${q}`, 'accounting/journals');

  const renderItem = ({ item }: { item: Journal }) => {
    const sc = (item.status === 'draft' && item.approvalStatus && APPROVAL_CFG[item.approvalStatus])
      || STATUS_CFG[item.status] || STATUS_CFG.draft;
    const by = item.createdBy ? [item.createdBy.otherNames, item.createdBy.surname].filter(Boolean).join(' ') : '';
    return (
      <ListRow
        overline={[item.journalNo, item.reference].filter(Boolean).join(' · ') || undefined}
        title={item.narration || 'Journal entry'}
        meta={[fmtDate(item.date), by].filter(Boolean).join(' · ')}
        amount={fmtKES(item.amount)}
        statusLabel={sc.label}
        statusTone={sc.tone}
        onPress={() => router.push(`/accounting/journals/${item._id}` as any)}
      />
    );
  };

  return (
    <Screen>
      <SearchBar value={search} onChangeText={setSearch} placeholder="Search reference or narration" />
      <FilterTabs items={TABS} value={statusFilter} onChange={setStatusFilter} />
      <Segmented items={PERIOD_TABS} value={period} onChange={setPeriod} icon="calendar-outline" />

      {loading ? <MilikLoader fullscreen /> : (
        <FlatList
          data={items}
          keyExtractor={j => j._id}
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
              : <EmptyState icon="document-text-outline" title="No journal entries" message="Try a longer period or clear the search." />
          }
          ListFooterComponent={<LoadingFooter visible={loadingMore} />}
        />
      )}

      <Fab label="New journal" onPress={() => router.push('/accounting/journals/new' as any)} />
    </Screen>
  );
}
