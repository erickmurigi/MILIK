import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, TextInput, StyleSheet, FlatList, Pressable, ActivityIndicator, RefreshControl, Modal } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  Screen, SearchBar, FilterTabs, Segmented, StatusPill, Button, IconButton, Notice, RowSeparator,
  EmptyState, ErrorState, LoadingFooter, listStyles, theme, tones,
  longList,
} from '../../../../components/milik';
import type { Tone } from '../../../../components/milik';
import { useDebounced, usePmsList } from '../../../../hooks/usePmsList';
import { apiError, fmtDateTime, fmtKES } from '../../../../utils/pmsFormat';
import { Period, periodRange } from '../../../../utils/pmsBilling';
import { milikAlert } from '../../../../components/milik/dialog';
import { useTerms, currentTerms } from '../../../../utils/terms';

// ── Types ────────────────────────────────────────────────────────────────────
type Collection = {
  _id:              string;
  transactionCode:  string;
  transactionDate:  string;
  amount:           number;
  payerName:        string;
  msisdn:           string;
  accountReference: string;
  billRefNumber:    string;
  matchingStatus:   string;
  tenant?:          { _id?: string; name?: string; unit?: { unitNumber?: string } } | null;
  matchedReceipt?:  { receiptNumber?: string; referenceNumber?: string } | null;
  metadata?:        { autoReceiptSkipReason?: string; manualAssignment?: { assignedByName?: string } };
};
type SummaryRow = { _id: string; count: number; totalAmount: number };
type TenantOption = {
  _id: string; name: string; tenantCode?: string; phone?: string; status?: string;
  unit?: { unitNumber?: string; property?: { propertyName?: string } } | null;
};

// ── Helpers ──────────────────────────────────────────────────────────────────
const STATUS_META: Record<string, { label: string; tone: Tone }> = {
  unmatched:      { label: 'Unmatched', tone: 'warning' },
  matched_tenant: { label: 'Unmatched', tone: 'warning' },
  captured:       { label: 'Captured',  tone: 'success' },
  ignored:        { label: 'Ignored',   tone: 'neutral' },
  duplicate:      { label: 'Duplicate', tone: 'danger'  },
};

const FILTER_TABS = [
  { key: 'all',       label: 'All' },
  { key: 'unmatched', label: 'Pending' },
  { key: 'captured',  label: 'Captured' },
  { key: 'ignored',   label: 'Ignored' },
  { key: 'duplicate', label: 'Duplicate' },
] as const;
type FilterTab = typeof FILTER_TABS[number]['key'];

const PERIOD_TABS: { key: Period; label: string }[] = [
  { key: '1M',  label: '1 mo'    },
  { key: '3M',  label: '3 mo'    },
  { key: '6M',  label: '6 mo'    },
  { key: '1Y',  label: 'This yr' },
  { key: 'All', label: 'All'     },
];

const INACTIVE_TENANT = ['terminated', 'moved_out', 'inactive', 'evicted'];

const isPending  = (c: Collection) => c.matchingStatus === 'unmatched' || c.matchingStatus === 'matched_tenant';
const tenantUnit = (t: TenantOption, unitWord: string) =>
  [t.unit?.unitNumber ? `${unitWord} ${t.unit.unitNumber}` : '', t.unit?.property?.propertyName].filter(Boolean).join(' · ');

const parseCollections = (d: any) => ({
  rows:  (d?.data ?? []) as Collection[],
  pages: d?.pagination?.pages as number | undefined,
  total: d?.pagination?.total as number | undefined,
  extra: (d?.summary ?? []) as SummaryRow[],
});

// ── Screen ───────────────────────────────────────────────────────────────────
export default function MpesaNotificationsScreen() {
  const T = useTerms();
  const [filter, setFilter] = useState<FilterTab>('all');
  const [period, setPeriod] = useState<Period>('All');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounced(search.trim(), 400);
  const [busyId, setBusyId] = useState<string | null>(null);

  const { from: dateFrom, to: dateTo } = periodRange(period);
  const list = usePmsList<Collection, SummaryRow[]>({
    path: '/mpesa-collections',
    params: {
      status: filter === 'all' ? undefined : filter,
      search: debouncedSearch || undefined,
      dateFrom, dateTo,
    },
    parse: parseCollections,
  });
  const { items, reload } = list;

  // Assign-tenant modal
  const [assignTarget, setAssignTarget] = useState<Collection | null>(null);
  const [tenantSearch, setTenantSearch] = useState('');
  const [tenantResults, setTenantResults] = useState<TenantOption[]>([]);
  const [tenantSearching, setTenantSearching] = useState(false);
  const [tenantError, setTenantError] = useState<string | null>(null);
  const [assigning, setAssigning] = useState(false);
  const tenantReq = useRef(0);

  const summary = list.extra ?? [];
  const sumMap = Object.fromEntries(summary.map(s => [s._id, s])) as Record<string, SummaryRow | undefined>;
  const pendingCount = (sumMap.unmatched?.count ?? 0) + (sumMap.matched_tenant?.count ?? 0);

  // ── Tenant search (server side — the tenant list can be far bigger than one page) ──
  const searchTenants = useCallback(async (term: string) => {
    const q = term.trim();
    const id = ++tenantReq.current;
    if (q.length < 2) {
      setTenantResults([]); setTenantSearching(false); setTenantError(null);
      return;
    }
    setTenantSearching(true);
    try {
      const { data } = await api.get('/tenants', { params: { search: q, limit: 25 } });
      if (id !== tenantReq.current) return;
      setTenantResults((data?.data ?? []) as TenantOption[]);
      setTenantError(null);
    } catch (err) {
      if (id !== tenantReq.current) return;
      setTenantResults([]);
      setTenantError(apiError(err, `${currentTerms().tenant} search failed.`));
    } finally {
      if (id === tenantReq.current) setTenantSearching(false);
    }
  }, []);

  const debouncedTenantSearch = useDebounced(tenantSearch, 350);
  useEffect(() => {
    if (assignTarget) searchTenants(debouncedTenantSearch);
  }, [assignTarget, debouncedTenantSearch, searchTenants]);

  const closeAssign = () => {
    if (assigning) return;
    tenantReq.current++;
    setAssignTarget(null);
    setTenantSearch('');
    setTenantResults([]);
    setTenantError(null);
  };

  // ── Actions ───────────────────────────────────────────────────────────────
  const openAssign = (item: Collection) => {
    // Same as web: start with what the payer typed as the account reference.
    setTenantSearch(item.accountReference || item.billRefNumber || '');
    setTenantResults([]);
    setTenantError(null);
    setAssignTarget(item);
  };

  const runAssign = async (item: Collection, tenant: { _id: string; name: string }) => {
    setAssigning(true);
    setBusyId(item._id);
    try {
      const { data } = await api.post(`/mpesa-collections/${item._id}/assign-tenant`, { tenantId: tenant._id });
      const updated = data?.data as Collection | undefined;
      const captured = updated?.matchingStatus === 'captured' && !!updated?.matchedReceipt;
      tenantReq.current++;
      setAssignTarget(null);
      setTenantSearch('');
      setTenantResults([]);
      reload();
      if (captured) {
        milikAlert('Receipt recorded', `${fmtKES(item.amount)} was receipted to ${tenant.name}.`);
      } else {
        const reason = updated?.metadata?.autoReceiptSkipReason;
        milikAlert(
          `Assigned to ${tenant.name}`,
          reason
            ? `No receipt was recorded yet: ${reason}.`
            : 'The payment is linked to the tenant but no receipt has been recorded yet.',
        );
      }
    } catch (err) {
      milikAlert('Not done', apiError(err, 'Failed to assign tenant.'));
    } finally {
      setAssigning(false);
      setBusyId(null);
    }
  };

  const confirmAssign = (tenant: TenantOption) => {
    if (!assignTarget || assigning) return;
    const item = assignTarget;
    const inactive = !!tenant.status && INACTIVE_TENANT.includes(tenant.status);
    milikAlert(
      'Assign payment',
      `Assign ${fmtKES(item.amount)} (${item.transactionCode || 'M-Pesa'}) to ${tenant.name}?\n\n` +
        'A receipt will be recorded against this tenant.' +
        (inactive ? `\n\nNote: this tenant is ${tenant.status?.replace('_', ' ')}.` : ''),
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Assign', onPress: () => runAssign(item, tenant) },
      ],
    );
  };

  const retryReceipt = (item: Collection) => {
    if (!item.tenant?._id || busyId) return;
    const tenant = { _id: item.tenant._id, name: item.tenant.name || 'tenant' };
    milikAlert(
      'Record receipt',
      `Record ${fmtKES(item.amount)} (${item.transactionCode || 'M-Pesa'}) as a receipt for ${tenant.name}?`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Record', onPress: () => runAssign(item, tenant) },
      ],
    );
  };

  const doIgnore = (item: Collection) => {
    milikAlert('Ignore transaction', `Ignore ${fmtKES(item.amount)} from ${item.payerName || item.msisdn || 'this payer'}? You can restore it later.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Ignore', style: 'destructive',
        onPress: async () => {
          setBusyId(item._id);
          try {
            await api.post(`/mpesa-collections/${item._id}/ignore`, {});
            reload();
          } catch (err) {
            milikAlert('Not done', apiError(err, 'Failed to ignore.'));
          } finally { setBusyId(null); }
        },
      },
    ]);
  };

  const doUnignore = async (item: Collection) => {
    if (busyId) return;
    setBusyId(item._id);
    try {
      await api.post(`/mpesa-collections/${item._id}/unignore`, {});
      reload();
    } catch (err) {
      milikAlert('Not done', apiError(err, 'Failed to restore.'));
    } finally { setBusyId(null); }
  };

  // ── Render collection row ──────────────────────────────────────────────────
  const renderItem = ({ item }: { item: Collection }) => {
    const sm = STATUS_META[item.matchingStatus] ?? STATUS_META.unmatched;
    const pending = isPending(item);
    const hasTenant = !!item.tenant?._id;
    const hasReceipt = !!item.matchedReceipt;
    const canAssign = pending && !hasTenant && !hasReceipt;
    const canRecord = pending && hasTenant && !hasReceipt;
    const canIgnore = pending && !hasReceipt;
    const isIgnored = item.matchingStatus === 'ignored';
    const busy = busyId === item._id;
    const hasActions = isIgnored || canIgnore || canAssign || canRecord;

    return (
      <View style={styles.item}>
        <View style={styles.row}>
          <View style={styles.rowMain}>
            <Text style={styles.overline} numberOfLines={1}>{item.transactionCode || item.billRefNumber || '—'}</Text>
            <Text style={styles.title} numberOfLines={1}>{item.payerName || item.msisdn || 'Unknown payer'}</Text>
            {item.accountReference ? <Text style={styles.sub} numberOfLines={1}>Ref {item.accountReference}</Text> : null}
          </View>
          <View style={styles.rowRight}>
            <Text style={styles.amount}>{fmtKES(item.amount)}</Text>
            <StatusPill size="sm" label={sm.label} tone={sm.tone} />
          </View>
        </View>

        {item.tenant?.name ? (
          <View style={styles.infoRow}>
            <Ionicons name="person-outline" size={13} color={theme.color.primary} />
            <Text style={styles.infoText} numberOfLines={1}>
              {item.tenant.name}{item.tenant.unit?.unitNumber ? ` · ${item.tenant.unit.unitNumber}` : ''}
            </Text>
          </View>
        ) : null}
        {item.matchedReceipt ? (
          <View style={styles.infoRow}>
            <Ionicons name="receipt-outline" size={13} color={tones.success.fg} />
            <Text style={[styles.infoText, { color: tones.success.fg }]} numberOfLines={1}>
              {item.matchedReceipt.receiptNumber || item.matchedReceipt.referenceNumber || 'Receipt linked'}
            </Text>
          </View>
        ) : null}
        {pending && item.metadata?.autoReceiptSkipReason ? (
          <View style={styles.infoRow}>
            <Ionicons name="warning-outline" size={13} color={tones.warning.fg} />
            <Text style={[styles.infoText, { color: tones.warning.fg }]}>{item.metadata.autoReceiptSkipReason}</Text>
          </View>
        ) : null}

        <View style={styles.footer}>
          <Text style={styles.meta}>{fmtDateTime(item.transactionDate)}</Text>
          {busy ? (
            <ActivityIndicator size="small" color={theme.color.primary} />
          ) : hasActions ? (
            <View style={styles.footerBtns}>
              {isIgnored ? (
                <Button title="Restore" variant="approve" icon="refresh-outline" compact onPress={() => doUnignore(item)} />
              ) : (
                <>
                  {canIgnore ? (
                    <Button title="Ignore" variant="danger" icon="ban-outline" compact disabled={!!busyId} onPress={() => doIgnore(item)} />
                  ) : null}
                  {canAssign ? (
                    <Button title="Assign" icon="link-outline" compact disabled={!!busyId} onPress={() => openAssign(item)} />
                  ) : null}
                  {canRecord ? (
                    <Button title="Record" icon="receipt-outline" compact disabled={!!busyId} onPress={() => retryReceipt(item)} />
                  ) : null}
                </>
              )}
            </View>
          ) : null}
        </View>
      </View>
    );
  };

  const statusItems = FILTER_TABS.map(f => ({
    key: f.key,
    label: f.label,
    count: f.key === 'all' ? undefined
      : f.key === 'unmatched' ? pendingCount
      : sumMap[f.key]?.count ?? 0,
  }));

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <Screen>
      <SearchBar value={search} onChangeText={setSearch} placeholder="Code, payer, phone, tenant or reference" />
      <FilterTabs items={statusItems} value={filter} onChange={k => setFilter(k as FilterTab)} />
      <Segmented items={PERIOD_TABS} value={period} onChange={setPeriod} icon="calendar-outline" />

      {list.loading ? (
        <MilikLoader fullscreen />
      ) : list.error && items.length === 0 ? (
        <ErrorState message={list.error} onRetry={list.retry} />
      ) : (
        <FlatList
          data={items}
          keyExtractor={item => item._id}
          renderItem={renderItem}
          extraData={busyId}
          ItemSeparatorComponent={RowSeparator}
          contentContainerStyle={listStyles.contentNoFab}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={theme.color.primary} />
          }
          {...longList}
          onEndReached={list.loadMore}
          onEndReachedThreshold={0.3}
          ListHeaderComponent={list.error ? <ErrorBanner message={list.error} onRetry={list.reload} /> : null}
          ListEmptyComponent={
            <EmptyState
              icon="phone-portrait-outline"
              title={debouncedSearch
                ? 'No matching transactions'
                : filter === 'unmatched' ? 'No pending transactions' : 'No transactions found'}
              message={debouncedSearch ? 'Nothing matches this search.' : 'M-Pesa payments received will appear here.'}
            />
          }
          ListFooterComponent={<LoadingFooter visible={list.loadingMore} />}
        />
      )}

      {/* Assign tenant sheet */}
      <Modal
        visible={!!assignTarget}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={closeAssign}
      >
        <SafeAreaView style={styles.modal}>
          <View style={styles.modalHeader}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.modalTitle}>Assign to tenant</Text>
              {assignTarget ? (
                <Text style={styles.modalSub}>
                  {fmtKES(assignTarget.amount)} · {assignTarget.transactionCode}
                </Text>
              ) : null}
            </View>
            {!assigning ? <IconButton icon="close" label="Close" onPress={closeAssign} /> : null}
          </View>

          {assignTarget && (assignTarget.accountReference || assignTarget.billRefNumber) ? (
            <View style={styles.modalNotice}>
              <Notice
                tone="warning"
                icon="alert-circle-outline"
                text={`Payer typed “${assignTarget.accountReference || assignTarget.billRefNumber}” as the reference. Search to find the right tenant.`}
              />
            </View>
          ) : null}

          <View style={styles.modalSearchRow}>
            <View style={styles.modalSearch}>
              <Ionicons name="search" size={16} color={theme.color.textFaint} />
              <TextInput
                style={styles.modalSearchInput}
                placeholder={`${T.tenant} name, code, phone or ID`}
                placeholderTextColor={theme.color.placeholder}
                value={tenantSearch}
                onChangeText={setTenantSearch}
                autoCorrect={false}
                autoFocus
              />
              {tenantSearching ? <ActivityIndicator size="small" color={theme.color.primary} /> : null}
            </View>
          </View>

          {assigning ? (
            <View style={styles.centered}>
              <MilikLoader size="small" />
              <Text style={styles.assigningText}>Assigning…</Text>
            </View>
          ) : (
            <FlatList
              data={tenantResults}
              keyExtractor={item => item._id}
              keyboardShouldPersistTaps="handled"
              ItemSeparatorComponent={RowSeparator}
              contentContainerStyle={listStyles.contentNoFab}
              renderItem={({ item }: { item: TenantOption }) => {
                const inactive = !!item.status && INACTIVE_TENANT.includes(item.status);
                const sub = [tenantUnit(item, T.unit), item.phone].filter(Boolean).join(' · ');
                return (
                  <Pressable
                    style={({ pressed }) => [styles.tenantRow, pressed && styles.tenantRowPressed]}
                    onPress={() => confirmAssign(item)}
                    accessibilityRole="button"
                  >
                    <View style={styles.avatar}>
                      <Text style={styles.avatarText}>{(item.name || '?').charAt(0).toUpperCase()}</Text>
                    </View>
                    <View style={styles.rowMain}>
                      <Text style={styles.title} numberOfLines={1}>
                        {item.name}{item.tenantCode ? `  ·  ${item.tenantCode}` : ''}
                      </Text>
                      {sub ? <Text style={styles.sub} numberOfLines={1}>{sub}</Text> : null}
                    </View>
                    {inactive ? (
                      <StatusPill size="sm" label={(item.status ?? '').replace('_', ' ').replace(/^\w/, ch => ch.toUpperCase())} tone="danger" />
                    ) : null}
                    <Ionicons name="chevron-forward" size={16} color={theme.color.textFaint} />
                  </Pressable>
                );
              }}
              ListEmptyComponent={
                tenantSearching ? null : (
                  <EmptyState
                    icon="people-outline"
                    title={tenantError ? 'Search failed' : tenantSearch.trim().length < 2 ? 'Search tenants' : 'No tenants found'}
                    message={tenantError
                      ? tenantError
                      : tenantSearch.trim().length < 2
                        ? 'Type at least 2 characters to search tenants.'
                        : 'Try a different name, code or phone.'}
                  />
                )
              }
            />
          )}
        </SafeAreaView>
      </Modal>
    </Screen>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────
const { color, space, radius } = theme;
const styles = StyleSheet.create({
  item:     { backgroundColor: color.surface, paddingHorizontal: space.lg, paddingVertical: 11, gap: 6 },
  row:      { flexDirection: 'row', alignItems: 'center', gap: space.md },
  rowMain:  { flex: 1, minWidth: 0, gap: 1 },
  overline: { fontSize: 10.5, fontWeight: '700', color: color.textFaint, letterSpacing: 0.4 },
  title:    { fontSize: 14.5, fontWeight: '600', color: color.text },
  sub:      { fontSize: 12.5, color: color.textMuted },
  rowRight: { alignItems: 'flex-end', gap: 5 },
  amount:   { fontSize: 14.5, fontWeight: '800', color: color.text, fontVariant: ['tabular-nums'] },

  infoRow:  { flexDirection: 'row', alignItems: 'center', gap: 6 },
  infoText: { flex: 1, fontSize: 12.5, fontWeight: '600', color: color.text },

  footer:     { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm, minHeight: 36 },
  meta:       { flex: 1, fontSize: 11.5, color: color.textFaint },
  footerBtns: { flexDirection: 'row', alignItems: 'center', gap: space.sm },

  modal:            { flex: 1, backgroundColor: color.background },
  modalHeader:      { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md, backgroundColor: color.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border },
  modalTitle:       { fontSize: 17, fontWeight: '700', color: color.text },
  modalSub:         { fontSize: 12.5, color: color.textMuted, fontVariant: ['tabular-nums'] },
  modalNotice:      { paddingHorizontal: space.lg, paddingTop: space.md },
  modalSearchRow:   { paddingHorizontal: space.lg, paddingVertical: space.md },
  modalSearch:      { height: 40, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, borderRadius: radius.sm, backgroundColor: color.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: color.border },
  modalSearchInput: { flex: 1, fontSize: 14, color: color.text, paddingVertical: 0 },
  centered:         { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md, paddingTop: 60 },
  assigningText:    { fontSize: 13, color: color.textMuted },

  tenantRow:        { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: 11, minHeight: 56, backgroundColor: color.surface },
  tenantRowPressed: { backgroundColor: color.pressed },
  avatar:           { width: 34, height: 34, borderRadius: radius.sm, backgroundColor: color.primaryTint, alignItems: 'center', justifyContent: 'center' },
  avatarText:       { fontSize: 14, fontWeight: '800', color: color.primary },
});
