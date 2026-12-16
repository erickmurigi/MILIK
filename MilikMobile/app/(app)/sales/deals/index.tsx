import { useCallback, useMemo, useState } from 'react';
import { View, Text, StyleSheet, FlatList, Pressable, RefreshControl } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  Screen, SearchBar, FilterTabs, StatusPill, RowSeparator, EmptyState, ErrorState, LoadingFooter, Fab, listStyles, theme, tones,
  longList,
} from '../../../../components/milik';
import { useDebounced, usePmsList, useReloadOnFocus } from '../../../../hooks/usePmsList';
import { useSaleSettings } from '../../../../hooks/useSaleSettings';
import { fmtDate, fmtKES } from '../../../../utils/pmsFormat';
import { DEAL_STATUS_STYLE, dealBalance, dealPct, pageOf, refName } from '../../../../utils/sales';

type Deal = {
  _id:                  string;
  dealNumber?:          string;
  listing?:             { title?: string; listingNumber?: string };
  buyer?:               { fullName?: string; phone?: string };
  agent?:               { fullName?: string };
  agreedPrice:          number;
  totalPaid?:           number;
  balance?:             number;
  status:               string;
  dealDate?:            string;
  expectedClosingDate?: string;
};

const TABS = [
  { key: '',          label: 'All'       },
  { key: 'active',    label: 'Active'    },
  { key: 'closed',    label: 'Closed'    },
  { key: 'cancelled', label: 'Cancelled' },
] as const;
const VALID_STATUS = new Set<string>(TABS.map(t => t.key));

const parse = (data: any) => pageOf<Deal>(data);

export default function DealsScreen() {
  const router = useRouter();
  const { terms: T } = useSaleSettings();
  const params = useLocalSearchParams<{ status?: string }>();

  // The dashboard hands over a status; otherwise open on the deals still in progress.
  const [statusFilter, setStatusFilter] = useState(params.status !== undefined && VALID_STATUS.has(String(params.status)) ? String(params.status) : 'active');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounced(search.trim(), 400);

  const listParams = useMemo(
    () => ({ status: statusFilter || undefined, search: debouncedSearch || undefined }),
    [statusFilter, debouncedSearch],
  );
  const list = usePmsList<Deal>({ path: '/sale/deals', params: listParams, limit: 30, parse });
  useReloadOnFocus(list.reload);

  const renderItem = useCallback(({ item }: { item: Deal }) => {
    const sc      = DEAL_STATUS_STYLE[item.status] ?? DEAL_STATUS_STYLE.active;
    const balance = item.status === 'cancelled' ? 0 : dealBalance(item);
    const pct     = dealPct(item);
    const agent   = refName(item.agent, 'fullName');
    const closing = item.status === 'active' && item.expectedClosingDate ? ` · closing ${fmtDate(item.expectedClosingDate)}` : '';

    return (
      <Pressable
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        onPress={() => router.push(`/sales/deals/${item._id}` as any)}
        accessibilityRole="button"
      >
        <View style={styles.rowTop}>
          <View style={{ flex: 1, minWidth: 0 }}>
            {item.dealNumber ? <Text style={styles.overline}>{item.dealNumber}</Text> : null}
            <Text style={styles.title} numberOfLines={1}>{refName(item.listing, 'title', 'listingNumber') || '—'}</Text>
            <Text style={styles.sub} numberOfLines={1}>{refName(item.buyer, 'fullName') || '—'}{agent ? `  ·  ${agent}` : ''}</Text>
          </View>
          <View style={styles.right}>
            <Text style={styles.amount}>{fmtKES(item.agreedPrice)}</Text>
            <StatusPill label={sc.label} tone={sc.tone} size="sm" />
          </View>
        </View>
        <View style={styles.progressRow}>
          <View style={styles.bar}><View style={[styles.barFill, { width: `${pct}%` }]} /></View>
          <Text style={styles.progressTxt} numberOfLines={1}>
            {pct.toFixed(0)}% paid · <Text style={{ color: balance > 0 ? tones.danger.fg : tones.success.fg }}>bal {fmtKES(balance)}</Text>{closing}
          </Text>
        </View>
      </Pressable>
    );
  }, [router]);

  const empty = debouncedSearch || statusFilter;

  return (
    <Screen>
      <SearchBar
        value={search}
        onChangeText={setSearch}
        placeholder={`${T.saleDeal} no., ${T.saleListing.toLowerCase()}, ${T.saleBuyer.toLowerCase()}, phone`}
      />
      <FilterTabs items={TABS} value={statusFilter} onChange={setStatusFilter} />

      {list.loading ? <MilikLoader fullscreen /> : list.error && list.items.length === 0 ? (
        <ErrorState message={list.error} onRetry={list.retry} />
      ) : (
        <>
          {list.error ? <ErrorBanner message={list.error} onRetry={list.retry} /> : null}
          <FlatList
            data={list.items}
            keyExtractor={d => d._id}
            renderItem={renderItem}
            ItemSeparatorComponent={RowSeparator}
            contentContainerStyle={listStyles.content}
            keyboardShouldPersistTaps="handled"
            refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={theme.color.primary} />}
            {...longList}
            onEndReached={list.loadMore}
            onEndReachedThreshold={0.3}
            ListHeaderComponent={list.total > 0 ? (
              <Text style={styles.count}>{list.total} {(list.total === 1 ? T.saleDeal : T.saleDeals).toLowerCase()}</Text>
            ) : null}
            ListEmptyComponent={
              <EmptyState
                icon="briefcase-outline"
                title={empty ? 'No matches' : `No ${T.saleDeals.toLowerCase()} yet`}
                message={empty ? `No ${T.saleDeals.toLowerCase()} match your filters.` : `${T.saleDeals} you open will appear here.`}
              />
            }
            ListFooterComponent={<LoadingFooter visible={list.loadingMore} />}
          />
        </>
      )}

      <Fab label={`New ${T.saleDeal.toLowerCase()}`} onPress={() => router.push('/sales/deals/new' as any)} />
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  count:    { ...theme.type.overline, paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.sm },
  row:      { backgroundColor: color.surface, paddingHorizontal: space.lg, paddingVertical: 11, gap: 7 },
  pressed:  { backgroundColor: color.pressed },
  rowTop:   { flexDirection: 'row', gap: space.md, alignItems: 'flex-start' },
  overline: { fontSize: 10.5, fontWeight: '700', color: color.textFaint, letterSpacing: 0.4 },
  title:    { fontSize: 14.5, fontWeight: '600', color: color.text },
  sub:      { fontSize: 12.5, color: color.textMuted, marginTop: 1 },
  right:    { alignItems: 'flex-end', gap: 5, maxWidth: '45%' },
  amount:   { fontSize: 14.5, fontWeight: '800', color: color.text, fontVariant: ['tabular-nums'] },

  progressRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  bar:         { width: 64, height: 4, backgroundColor: color.divider, borderRadius: 2, overflow: 'hidden' },
  barFill:     { height: '100%', backgroundColor: color.primary },
  progressTxt: { flex: 1, fontSize: 11.5, color: color.textMuted, fontVariant: ['tabular-nums'] },
});
