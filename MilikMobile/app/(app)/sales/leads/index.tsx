import { useCallback, useEffect, useMemo, useState } from 'react';
import { Text, StyleSheet, FlatList, Pressable, RefreshControl } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  Screen, SearchBar, FilterTabs, ListRow, RowSeparator, EmptyState, ErrorState, LoadingFooter, Fab, listStyles, theme, tones,
  longList,
} from '../../../../components/milik';
import { useDebounced, usePmsList, useReloadOnFocus } from '../../../../hooks/usePmsList';
import { useSaleSettings } from '../../../../hooks/useSaleSettings';
import { fmtDate, fmtMoney } from '../../../../utils/pmsFormat';
import { followUpOverdue, humanize, leadStatusStyle, pageOf, refName } from '../../../../utils/sales';

type Lead = {
  _id:               string;
  leadNumber?:       string;
  fullName:          string;
  phone?:            string;
  email?:            string;
  source?:           string;
  status:            string;
  budgetMin?:        number;
  budgetMax?:        number;
  nextFollowUpDate?: string;
  assignedAgent?:    { fullName?: string };
};

const budgetText = (min?: number, max?: number) => {
  if (!min && !max) return null;
  if (min && max) return `KES ${fmtMoney(min)} – ${fmtMoney(max)}`;
  return max ? `Up to KES ${fmtMoney(max)}` : `From KES ${fmtMoney(min)}`;
};

const parse = (data: any) => pageOf<Lead>(data);

export default function LeadsScreen() {
  const router = useRouter();
  const { stages, sources, terms: T } = useSaleSettings();
  const params = useLocalSearchParams<{ overdue?: string }>();

  const [statusFilter, setStatusFilter] = useState('');
  const [overdueOnly,  setOverdueOnly]  = useState(params.overdue === '1');
  const [search,       setSearch]       = useState('');
  const debouncedSearch = useDebounced(search.trim(), 400);
  const [counts, setCounts] = useState<Record<string, number>>({});

  const listParams = useMemo(() => ({
    status:      statusFilter || undefined,
    overdueOnly: overdueOnly ? '1' : undefined,
    search:      debouncedSearch || undefined,
  }), [statusFilter, overdueOnly, debouncedSearch]);

  const list = usePmsList<Lead>({ path: '/sale/leads', params: listParams, limit: 30, parse });

  // Lead counts per pipeline stage (tab badges). Purely informational: a failure just hides the numbers.
  const loadCounts = useCallback(async () => {
    try {
      const { data } = await api.get('/sale/leads/pipeline');
      const next: Record<string, number> = {};
      (Array.isArray(data?.pipeline) ? data.pipeline : []).forEach((p: { _id: string; count: number }) => { next[p._id] = p.count; });
      setCounts(next);
    } catch { /* ignore */ }
  }, []);
  useEffect(() => { loadCounts(); }, [loadCounts]);
  useReloadOnFocus(useCallback(() => { list.reload(); loadCounts(); }, [list.reload, loadCounts]));

  const sourceLabel = useMemo(() => {
    const map = new Map(sources.map(s => [s.value, s.label]));
    return (v?: string) => (v ? map.get(v) ?? humanize(v) : '');
  }, [sources]);
  const statusLabel = useMemo(() => {
    const map = new Map(stages.map(s => [s.value, s.label]));
    return (v: string) => map.get(v) ?? humanize(v);
  }, [stages]);

  const tabs = useMemo(() => [{ value: '', label: 'All' }, ...stages], [stages]);
  const total = Object.values(counts).reduce((a, b) => a + b, 0);

  const renderItem = useCallback(({ item }: { item: Lead }) => {
    const sc      = leadStatusStyle(item.status);
    const budget  = budgetText(item.budgetMin, item.budgetMax);
    const overdue = followUpOverdue(item.nextFollowUpDate, item.status);
    const agent   = refName(item.assignedAgent, 'fullName');
    return (
      <ListRow
        overline={item.leadNumber}
        title={item.phone ? `${item.fullName} · ${item.phone}` : item.fullName}
        subtitle={[sourceLabel(item.source), agent, budget].filter(Boolean).join(' · ') || null}
        meta={item.nextFollowUpDate ? `Follow up ${fmtDate(item.nextFollowUpDate)}` : null}
        statusLabel={statusLabel(item.status)}
        statusTone={sc.tone}
        right={overdue ? <Text style={styles.overdue}>Follow-up overdue</Text> : undefined}
        onPress={() => router.push(`/sales/leads/${item._id}` as any)}
      />
    );
  }, [router, sourceLabel, statusLabel]);

  const filtered = !!(statusFilter || overdueOnly || debouncedSearch);
  const hasCounts = Object.keys(counts).length > 0;
  const tabItems = tabs.map(t => ({ key: t.value, label: t.label, count: hasCounts ? (t.value ? counts[t.value] ?? 0 : total) : undefined }));

  return (
    <Screen>
      <SearchBar
        value={search}
        onChangeText={setSearch}
        placeholder="Name, phone, email or number"
        right={
          <Pressable
            onPress={() => setOverdueOnly(v => !v)}
            accessibilityRole="button"
            accessibilityState={{ selected: overdueOnly }}
            accessibilityLabel="Show only follow-ups due"
            style={[styles.dueBtn, overdueOnly && styles.dueBtnOn]}
          >
            <Ionicons name="alarm-outline" size={16} color={overdueOnly ? theme.color.textInverse : tones.danger.fg} />
            <Text style={[styles.dueTxt, overdueOnly && styles.dueTxtOn]}>Due</Text>
          </Pressable>
        }
      />
      <FilterTabs items={tabItems} value={statusFilter} onChange={setStatusFilter} />

      {list.loading ? <MilikLoader fullscreen /> : list.error && list.items.length === 0 ? (
        <ErrorState message={list.error} onRetry={list.retry} />
      ) : (
        <>
          {list.error ? <ErrorBanner message={list.error} onRetry={list.retry} /> : null}
          <FlatList
            data={list.items}
            keyExtractor={l => l._id}
            renderItem={renderItem}
            ItemSeparatorComponent={RowSeparator}
            contentContainerStyle={listStyles.content}
            keyboardShouldPersistTaps="handled"
            refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={() => { list.refresh(); loadCounts(); }} tintColor={theme.color.primary} />}
            {...longList}
            onEndReached={list.loadMore}
            onEndReachedThreshold={0.3}
            ListEmptyComponent={
              <EmptyState
                icon="people-outline"
                title={filtered ? 'No matches' : `No ${T.saleLeads.toLowerCase()} yet`}
                message={filtered ? `No ${T.saleLeads.toLowerCase()} match your filters.` : 'Tap + to add one.'}
              />
            }
            ListFooterComponent={<LoadingFooter visible={list.loadingMore} />}
          />
        </>
      )}

      <Fab label={`New ${T.saleLead.toLowerCase()}`} onPress={() => router.push('/sales/leads/new' as any)} />
    </Screen>
  );
}

const { space, radius } = theme;
const styles = StyleSheet.create({
  overdue:  { fontSize: 10.5, fontWeight: '800', color: tones.danger.fg },
  dueBtn:   { flexDirection: 'row', alignItems: 'center', gap: 4, height: 40, paddingHorizontal: space.md, borderRadius: radius.sm, borderWidth: 1, borderColor: tones.danger.border, backgroundColor: theme.color.surface },
  dueBtnOn: { backgroundColor: tones.danger.fg, borderColor: tones.danger.fg },
  dueTxt:   { fontSize: 12.5, fontWeight: '700', color: tones.danger.fg },
  dueTxtOn: { color: theme.color.textInverse },
});
