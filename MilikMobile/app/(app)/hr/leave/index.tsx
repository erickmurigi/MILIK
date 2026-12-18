import { useCallback, useMemo, useState } from 'react';
import { View, Text, StyleSheet, FlatList, RefreshControl } from 'react-native';
import { useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  Screen, SearchBar, FilterTabs, StatusPill, Button, EmptyState, ErrorState, LoadingFooter, Fab, ReasonSheet, RowSeparator, listStyles, theme,
  longList,
} from '../../../../components/milik';
import type { Tone } from '../../../../components/milik';
import { useApprovals } from '../../../../hooks/useApprovals';
import { useDebounced, usePmsList, useReloadOnFocus } from '../../../../hooks/usePmsList';
import { fmtDate } from '../../../../utils/pmsFormat';
import { LEAVE_STATUSES, applicationsOf, hrError, personName, type LeaveApp } from '../../../../utils/hr';
import { milikAlert } from '../../../../components/milik/dialog';

const STATUS_TONE: Record<string, Tone> = {
  Pending: 'warning', Approved: 'success', Rejected: 'danger', Cancelled: 'neutral', Draft: 'info',
};

type Action = 'approve' | 'reject' | 'cancel';
type Target = { app: LeaveApp; action: Action } | null;

const VERB: Record<Action, { title: string; ok: string }> = {
  approve: { title: 'Approve leave', ok: 'Approve' },
  reject:  { title: 'Reject leave',  ok: 'Reject' },
  cancel:  { title: 'Cancel leave',  ok: 'Cancel leave' },
};

const parse = (data: any) => applicationsOf(data);
const emailOf = (e: LeaveApp['employee']) => (e && typeof e === 'object' ? (e as { email?: string }).email : undefined);

export default function LeaveScreen() {
  const router = useRouter();
  const { can, selfBlock } = useApprovals();
  const canApprove = can('hrLeave', 'approve', 'hr');
  const canCancel = can('hrLeave', 'create', 'hr');

  const [statusFilter, setStatusFilter] = useState<string>('Pending');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounced(search.trim(), 400);
  const [acting, setActing] = useState<string | null>(null);
  const [target, setTarget] = useState<Target>(null);

  const listParams = useMemo(() => ({
    status: statusFilter || undefined,
    search: debouncedSearch || undefined,
  }), [statusFilter, debouncedSearch]);

  const list = usePmsList<LeaveApp>({ path: '/hr/leave-applications', params: listParams, limit: 30, parse });
  // a request submitted on the New screen (or handled elsewhere) shows up when we come back
  useReloadOnFocus(useCallback(() => { list.reload(); }, [list.reload]));

  const ask = (app: LeaveApp, action: Action) => {
    if (acting) return;
    if (action === 'approve') {
      const who = `${personName(app.employee)}'s ${typeof app.leaveType === 'object' ? app.leaveType?.name ?? 'leave' : 'leave'} (${app.days} day${app.days !== 1 ? 's' : ''})`;
      milikAlert('Approve leave', `Approve ${who}?`, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Approve', onPress: () => run(app, 'approve', '') },
      ]);
      return;
    }
    setTarget({ app, action }); // reject / cancel ask for an optional reason first
  };

  const run = async (app: LeaveApp, action: Action, note: string) => {
    if (acting) return;
    setActing(app._id);
    try {
      const body = action === 'approve' ? (note ? { notes: note } : {}) : (note ? { reason: note } : {});
      await api.patch(`/hr/leave-applications/${app._id}/${action}`, body);
      list.reload();
    } catch (err) {
      milikAlert('Not done', hrError(err, `Could not ${action} this application.`));
      list.reload(); // it may already have been handled by someone else
    } finally { setActing(null); }
  };

  const renderItem = ({ item }: { item: LeaveApp }) => {
    const type = typeof item.leaveType === 'object' ? item.leaveType : null;
    const empNo = typeof item.employee === 'object' ? item.employee?.employeeNumber : '';
    const busy = acting === item._id;
    const note = item.status === 'Rejected' ? item.rejectionReason
      : item.status === 'Cancelled' ? item.cancelReason
      : item.status === 'Approved' ? item.approvalNotes : '';
    const own = item.status === 'Pending' ? selfBlock(emailOf(item.employee), 'leave application') : '';
    const showApprove = item.status === 'Pending' && canApprove;
    const showCancel = (item.status === 'Pending' || item.status === 'Approved') && canCancel;

    return (
      <View style={styles.row}>
        <View style={styles.rowTop}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.name} numberOfLines={1}>{personName(item.employee)}</Text>
            <Text style={styles.sub} numberOfLines={1}>
              {[type?.name, type?.isPaid === false ? 'Unpaid' : null, empNo].filter(Boolean).join(' · ')}
            </Text>
          </View>
          <View style={{ alignItems: 'flex-end', gap: 5 }}>
            <Text style={styles.days}>{item.days} day{item.days !== 1 ? 's' : ''}</Text>
            <StatusPill label={item.status} tone={STATUS_TONE[item.status] ?? 'neutral'} size="sm" />
          </View>
        </View>
        <Text style={styles.meta}>
          {fmtDate(item.startDate)} → {fmtDate(item.endDate)}{item.createdAt ? `  ·  applied ${fmtDate(item.createdAt)}` : ''}
        </Text>
        {item.reason ? <Text style={styles.reason} numberOfLines={3}>{item.reason}</Text> : null}
        {note ? <Text style={styles.note}>{item.status === 'Rejected' ? 'Rejected: ' : item.status === 'Cancelled' ? 'Cancelled: ' : 'Note: '}{note}</Text> : null}

        {showApprove || showCancel ? (
          <View style={{ gap: 6, marginTop: 4 }}>
            {own ? <Text style={styles.blocked}>{own}</Text> : null}
            <View style={styles.actions}>
              {showCancel ? <Button compact flex title="Cancel" variant="outline" disabled={!!acting} onPress={() => ask(item, 'cancel')} /> : null}
              {showApprove ? <Button compact flex title="Reject" variant="danger" disabled={!!acting} onPress={() => ask(item, 'reject')} /> : null}
              {showApprove ? <Button compact flex title="Approve" variant="approve" icon="checkmark" disabled={!!own || !!acting} loading={busy} onPress={() => ask(item, 'approve')} /> : null}
            </View>
          </View>
        ) : null}
      </View>
    );
  };

  const tabs = useMemo(() => [{ key: '', label: 'All' }, ...LEAVE_STATUSES.map(s => ({ key: s as string, label: s as string }))], []);
  const filtered = !!(statusFilter || debouncedSearch);
  const v = target ? VERB[target.action] : null;

  return (
    <Screen>
      <SearchBar value={search} onChangeText={setSearch} placeholder="Search employee, number or department" />
      <FilterTabs items={tabs} value={statusFilter} onChange={setStatusFilter} />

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
            refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={theme.color.primary} />}
            {...longList}
            onEndReached={list.loadMore}
            onEndReachedThreshold={0.3}
            ListEmptyComponent={
              <EmptyState
                icon="calendar-outline"
                title={debouncedSearch ? 'No matches' : statusFilter === 'Pending' ? 'No pending requests' : 'No leave applications'}
                message={debouncedSearch ? 'No leave applications match your search.' : filtered ? `Nothing in ${statusFilter.toLowerCase() || 'this list'}.` : 'Leave requests will appear here.'}
              />
            }
            ListFooterComponent={<LoadingFooter visible={list.loadingMore} />}
          />
        </>
      )}

      <Fab label="New leave application" onPress={() => router.push('/hr/leave/new' as any)} />

      <ReasonSheet
        visible={!!target}
        title={v?.title ?? ''}
        message={target ? `${personName(target.app.employee)} · ${fmtDate(target.app.startDate)} → ${fmtDate(target.app.endDate)}` : undefined}
        confirmLabel={v?.ok ?? ''}
        confirmVariant="danger"
        onCancel={() => setTarget(null)}
        onConfirm={(text) => { const t = target!; setTarget(null); run(t.app, t.action, text); }}
      />
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  row:     { backgroundColor: color.surface, paddingHorizontal: space.lg, paddingVertical: space.md, gap: 5 },
  rowTop:  { flexDirection: 'row', gap: space.md, alignItems: 'flex-start' },
  name:    { fontSize: 14.5, fontWeight: '700', color: color.text },
  sub:     { fontSize: 12.5, color: color.textMuted, marginTop: 1 },
  days:    { fontSize: 13.5, fontWeight: '800', color: color.text, fontVariant: ['tabular-nums'] },
  meta:    { fontSize: 12, color: color.textSecondary },
  reason:  { fontSize: 12.5, color: color.textSecondary, lineHeight: 18 },
  note:    { fontSize: 12, color: color.textMuted, fontStyle: 'italic', lineHeight: 17 },
  blocked: { fontSize: 11.5, color: color.textMuted },
  actions: { flexDirection: 'row', gap: space.sm },
});
