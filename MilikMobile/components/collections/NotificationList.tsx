// Payment notifications from one channel (M-Pesa, Co-op or KCB): match to a tenant, record the receipt,
// ignore or restore. Same actions and rules as the web's M-Pesa / Co-op / KCB Collections pages.
import { useState } from 'react';
import { View, Text, StyleSheet, FlatList, ActivityIndicator, RefreshControl } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import api from '../../services/api';
import MilikLoader from '../ui/MilikLoader';
import { ErrorBanner } from '../ui/PmsStates';
import {
  SearchBar, FilterTabs, Segmented, StatusPill, Button, RowSeparator,
  EmptyState, ErrorState, LoadingFooter, listStyles, theme, tones, longList,
} from '../milik';
import type { Tone } from '../milik';
import { useDebounced, usePmsList } from '../../hooks/usePmsList';
import { apiError, fmtDateTime, fmtKES } from '../../utils/pmsFormat';
import { Period, periodRange } from '../../utils/pmsBilling';
import { milikAlert } from '../milik/dialog';
import { CHANNELS, ChannelKey, CollectionRow, isPending, statusCounts } from '../../services/collections';
import TenantPicker, { INACTIVE_TENANT, TenantOption } from './TenantPicker';

const STATUS_META: Record<string, { label: string; tone: Tone }> = {
  unmatched:      { label: 'Unmatched', tone: 'warning' },
  matched_tenant: { label: 'Unmatched', tone: 'warning' },
  captured:       { label: 'Captured',  tone: 'success' },
  ignored:        { label: 'Ignored',   tone: 'neutral' },
  duplicate:      { label: 'Duplicate', tone: 'danger'  },
};
const TAB_LABEL: Record<string, string> = { unmatched: 'Pending', captured: 'Captured', ignored: 'Ignored', duplicate: 'Duplicate' };

const PERIOD_TABS: { key: Period; label: string }[] = [
  { key: '1M', label: '1 mo' }, { key: '3M', label: '3 mo' }, { key: '6M', label: '6 mo' },
  { key: '1Y', label: 'This yr' }, { key: 'All', label: 'All' },
];

export default function NotificationList({ channel }: { channel: Exclude<ChannelKey, 'equity'> }) {
  const ch = CHANNELS[channel];
  const toRow = ch.toRow!;
  const [filter, setFilter] = useState('all');
  const [period, setPeriod] = useState<Period>('All');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounced(search.trim(), 400);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [assignTarget, setAssignTarget] = useState<CollectionRow | null>(null);
  const [assigning, setAssigning] = useState(false);

  const { from: dateFrom, to: dateTo } = periodRange(period);
  const list = usePmsList<CollectionRow, Record<string, number>>({
    path: ch.path,
    params: { status: filter === 'all' ? undefined : filter, search: debouncedSearch || undefined, dateFrom, dateTo },
    parse: (d: any) => ({
      rows: ((d?.data ?? []) as any[]).map(toRow),
      pages: (d?.pagination?.pages ?? d?.pages) as number | undefined,
      total: (d?.pagination?.total ?? d?.total) as number | undefined,
      extra: statusCounts(d?.summary),
    }),
  });
  const { items, reload } = list;
  const counts = list.extra ?? {};
  const label = (item: CollectionRow) => item.code || ch.label;

  const runAssign = async (item: CollectionRow, tenant: { _id: string; name: string }) => {
    setAssigning(true);
    setBusyId(item._id);
    try {
      const { data } = await api.post(`${ch.path}/${item._id}/assign-tenant`, { tenantId: tenant._id });
      const updated = data?.data ? toRow(data.data) : undefined;
      setAssignTarget(null);
      reload();
      if (updated?.matchingStatus === 'captured' && updated.matchedReceipt) {
        milikAlert('Receipt recorded', `${fmtKES(item.amount)} was receipted to ${tenant.name}.`);
      } else {
        milikAlert(`Assigned to ${tenant.name}`, updated?.skipReason
          ? `No receipt was recorded yet: ${updated.skipReason}.`
          : 'The payment is linked to the tenant but no receipt has been recorded yet.');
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
      `Assign ${fmtKES(item.amount)} (${label(item)}) to ${tenant.name}?\n\nA receipt will be recorded against this tenant.` +
        (inactive ? `\n\nNote: this tenant is ${tenant.status?.replace('_', ' ')}.` : ''),
      [{ text: 'Cancel', style: 'cancel' }, { text: 'Assign', onPress: () => runAssign(item, tenant) }],
    );
  };

  const retryReceipt = (item: CollectionRow) => {
    if (!item.tenant?._id || busyId) return;
    const tenant = { _id: item.tenant._id, name: item.tenant.name || 'tenant' };
    milikAlert('Record receipt', `Record ${fmtKES(item.amount)} (${label(item)}) as a receipt for ${tenant.name}?`, [
      { text: 'Cancel', style: 'cancel' }, { text: 'Record', onPress: () => runAssign(item, tenant) },
    ]);
  };

  const post = async (item: CollectionRow, action: 'ignore' | 'unignore', fallback: string) => {
    setBusyId(item._id);
    try {
      await api.post(`${ch.path}/${item._id}/${action}`, {});
      reload();
    } catch (err) {
      milikAlert('Not done', apiError(err, fallback));
    } finally { setBusyId(null); }
  };

  const doIgnore = (item: CollectionRow) => {
    milikAlert('Ignore transaction', `Ignore ${fmtKES(item.amount)} from ${item.payer || 'this payer'}? You can restore it later.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Ignore', style: 'destructive', onPress: () => post(item, 'ignore', 'Failed to ignore.') },
    ]);
  };

  const renderItem = ({ item }: { item: CollectionRow }) => {
    const sm = STATUS_META[item.matchingStatus] ?? STATUS_META.unmatched;
    const pending = isPending(item.matchingStatus);
    const hasTenant = !!item.tenant?._id;
    const hasReceipt = !!item.matchedReceipt;
    const canAssign = pending && !hasTenant && !hasReceipt;
    const canRecord = pending && hasTenant && !hasReceipt;
    const canIgnore = pending && !hasReceipt;
    const isIgnored = item.matchingStatus === 'ignored';
    const busy = busyId === item._id;

    return (
      <View style={s.item}>
        <View style={s.row}>
          <View style={s.rowMain}>
            <Text style={s.overline} numberOfLines={1}>{item.code || '—'}</Text>
            <Text style={s.title} numberOfLines={1}>{item.payer || item.tenant?.name || `${ch.label} payment`}</Text>
            {item.reference ? <Text style={s.sub} numberOfLines={1}>Ref {item.reference}</Text> : null}
          </View>
          <View style={s.rowRight}>
            <Text style={s.amount}>{fmtKES(item.amount)}</Text>
            <StatusPill size="sm" label={sm.label} tone={sm.tone} />
          </View>
        </View>

        {item.tenant?.name ? (
          <View style={s.infoRow}>
            <Ionicons name="person-outline" size={13} color={theme.color.primary} />
            <Text style={s.infoText} numberOfLines={1}>
              {item.tenant.name}{item.tenant.unit?.unitNumber ? ` · ${item.tenant.unit.unitNumber}` : ''}
            </Text>
          </View>
        ) : null}
        {item.matchedReceipt ? (
          <View style={s.infoRow}>
            <Ionicons name="receipt-outline" size={13} color={tones.success.fg} />
            <Text style={[s.infoText, { color: tones.success.fg }]} numberOfLines={1}>
              {item.matchedReceipt.receiptNumber || item.matchedReceipt.referenceNumber || 'Receipt linked'}
            </Text>
          </View>
        ) : null}
        {pending && item.skipReason ? (
          <View style={s.infoRow}>
            <Ionicons name="warning-outline" size={13} color={tones.warning.fg} />
            <Text style={[s.infoText, { color: tones.warning.fg }]}>{item.skipReason}</Text>
          </View>
        ) : null}

        <View style={s.footer}>
          <Text style={s.meta}>{fmtDateTime(item.date)}</Text>
          {busy ? (
            <ActivityIndicator size="small" color={theme.color.primary} />
          ) : isIgnored ? (
            <Button title="Restore" variant="approve" icon="refresh-outline" compact disabled={!!busyId} onPress={() => post(item, 'unignore', 'Failed to restore.')} />
          ) : canIgnore || canAssign || canRecord ? (
            <View style={s.footerBtns}>
              {canIgnore ? <Button title="Ignore" variant="danger" icon="ban-outline" compact disabled={!!busyId} onPress={() => doIgnore(item)} /> : null}
              {canAssign ? <Button title="Assign" icon="link-outline" compact disabled={!!busyId} onPress={() => setAssignTarget(item)} /> : null}
              {canRecord ? <Button title="Record" icon="receipt-outline" compact disabled={!!busyId} onPress={() => retryReceipt(item)} /> : null}
            </View>
          ) : null}
        </View>
      </View>
    );
  };

  const statusItems = [
    { key: 'all', label: 'All' },
    ...ch.statuses.map((k) => ({
      key: k,
      label: TAB_LABEL[k] ?? k,
      count: k === 'unmatched' ? (counts.unmatched ?? 0) + (counts.matched_tenant ?? 0) : counts[k] ?? 0,
    })),
  ];

  return (
    <View style={{ flex: 1 }}>
      <SearchBar value={search} onChangeText={setSearch} placeholder={ch.search} />
      <FilterTabs items={statusItems} value={filter} onChange={setFilter} />
      <Segmented items={PERIOD_TABS} value={period} onChange={setPeriod} icon="calendar-outline" />

      {list.loading ? (
        <MilikLoader fullscreen />
      ) : list.error && items.length === 0 ? (
        <ErrorState message={list.error} onRetry={list.retry} />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => item._id}
          renderItem={renderItem}
          extraData={busyId}
          ItemSeparatorComponent={RowSeparator}
          contentContainerStyle={listStyles.contentNoFab}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={theme.color.primary} />}
          {...longList}
          onEndReached={list.loadMore}
          onEndReachedThreshold={0.3}
          ListHeaderComponent={list.error ? <ErrorBanner message={list.error} onRetry={list.reload} /> : null}
          ListEmptyComponent={
            <EmptyState
              icon="wallet-outline"
              title={debouncedSearch ? 'No matching payments' : filter === 'unmatched' ? 'Nothing waiting to be matched' : 'No payments found'}
              message={debouncedSearch ? 'Nothing matches this search.' : `${ch.label} payments received will appear here.`}
            />
          }
          ListFooterComponent={<LoadingFooter visible={list.loadingMore} />}
        />
      )}

      <TenantPicker
        visible={!!assignTarget}
        title="Assign to tenant"
        subtitle={assignTarget ? `${fmtKES(assignTarget.amount)} · ${label(assignTarget)}` : undefined}
        notice={assignTarget?.reference ? `Payer used “${assignTarget.reference}” as the reference. Search to find the right tenant.` : undefined}
        initialSearch={assignTarget?.reference ?? ''}
        busy={assigning}
        busyText="Assigning…"
        onPick={confirmAssign}
        onClose={() => setAssignTarget(null)}
      />
    </View>
  );
}

const { color, space } = theme;
const s = StyleSheet.create({
  item:       { backgroundColor: color.surface, paddingHorizontal: space.lg, paddingVertical: 11, gap: 6 },
  row:        { flexDirection: 'row', alignItems: 'center', gap: space.md },
  rowMain:    { flex: 1, minWidth: 0, gap: 1 },
  overline:   { fontSize: 10.5, fontWeight: '700', color: color.textFaint, letterSpacing: 0.4 },
  title:      { fontSize: 14.5, fontWeight: '600', color: color.text },
  sub:        { fontSize: 12.5, color: color.textMuted },
  rowRight:   { alignItems: 'flex-end', gap: 5 },
  amount:     { fontSize: 14.5, fontWeight: '800', color: color.text, fontVariant: ['tabular-nums'] },
  infoRow:    { flexDirection: 'row', alignItems: 'center', gap: 6 },
  infoText:   { flex: 1, fontSize: 12.5, fontWeight: '600', color: color.text },
  footer:     { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm, minHeight: 36 },
  meta:       { flex: 1, fontSize: 11.5, color: color.textFaint },
  footerBtns: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
});
