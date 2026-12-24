import { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, FlatList, Pressable, TextInput, ActivityIndicator, RefreshControl, Platform, KeyboardAvoidingView } from 'react-native';
import Modal from '../../../../components/milik/Modal';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Stack } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import DropdownFilter from '../../../../components/ui/DropdownFilter';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  SearchBar, FilterTabs, StatStrip, StatusPill, Button, IconButton, EmptyState, ErrorState, LoadingFooter,
  RowSeparator, Screen, listStyles, theme, tones,
  longList,
} from '../../../../components/milik';
import type { Tone } from '../../../../components/milik';
import { useDebounced, usePmsList, useReloadOnFocus } from '../../../../hooks/usePmsList';
import { cleanDecimal, fmtDateTime, fmtKES } from '../../../../utils/pmsFormat';
import {
  RANGE_CHIPS, cwError, cwMessage, listOf, normalizePlate, paginationOf, rangeParams, round2, type Range,
} from '../../../../utils/carwash';
import { milikAlert } from '../../../../components/milik/dialog';

type Notification = {
  _id:              string;
  transactionCode?: string;
  transactionDate?: string;
  createdAt?:       string;
  amount:           number;
  allocatedAmount?: number;
  senderName?:      string;
  msisdn?:          string;
  maskedMsisdn?:    string;
  billRefNumber?:   string;
  plate?:           string;
  status:           'matched' | 'unmatched' | 'duplicate' | 'rejected' | 'error' | 'stk_pending';
  isReversed?:      boolean;
  resultDesc?:      string;
  notes?:           string;
  matchedJob?:      { jobNumber?: string; plateNumber?: string; customerName?: string } | null;
};

type UnpaidJob = {
  _id: string; jobNumber?: string; plateNumber?: string; customerName?: string;
  serviceName?: string; createdAt?: string; outstanding: number;
};

type StatusSummary = { _id: string; count: number; totalAmount: number };

const TABS = [
  { key: 'unallocated', label: 'Unallocated', status: 'unmatched' },
  { key: 'allocated',   label: 'Allocated',   status: 'matched'   },
  { key: 'all',         label: 'All',         status: ''          },
] as const;
type Tab = typeof TABS[number]['key'];

const STATUS_META: Record<string, { label: string; tone: Tone }> = {
  matched:     { label: 'Matched',     tone: 'success' },
  unmatched:   { label: 'Unmatched',   tone: 'warning' },
  duplicate:   { label: 'Duplicate',   tone: 'info'    },
  rejected:    { label: 'Rejected',    tone: 'danger'  },
  error:       { label: 'Error',       tone: 'neutral' },
  stk_pending: { label: 'STK pending', tone: 'accent'  },
};

const parse = (data: any) => {
  const p = paginationOf(data);
  return {
    rows:  listOf<Notification>(data, 'notifications'),
    pages: p.pages,
    total: p.total,
    extra: (data?.data?.summary ?? data?.summary ?? []) as StatusSummary[],
  };
};

const maskPhone = (n: Notification) =>
  n.msisdn ? `${n.msisdn.slice(0, 4)}***${n.msisdn.slice(-3)}` : n.maskedMsisdn ? 'Number hidden by M-Pesa' : '—';

/** Part of the payment not yet given to a job. */
const remainingOf = (n: Notification) => Math.max(0, round2(Number(n.amount || 0) - Number(n.allocatedAmount || 0)));

const canAllocate = (n: Notification) =>
  !n.isReversed && n.amount > 0 &&
  (n.status === 'unmatched' || n.status === 'error' || (Number(n.allocatedAmount) > 0 && remainingOf(n) > 0.009 && n.status !== 'matched'));

const canAssign = (n: Notification) =>
  !n.isReversed && n.amount > 0 && (n.status === 'unmatched' || n.status === 'error') && !(Number(n.allocatedAmount) > 0);

// ─── Allocate / assign modal ────────────────────────────────────────────────────

function AllocateModal({ notif, mode, onClose, onDone }: {
  notif: Notification; mode: 'allocate' | 'assign'; onClose: () => void; onDone: (message: string) => void;
}) {
  const [jobs,    setJobs]    = useState<UnpaidJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [error,   setError]   = useState<string | null>(null);
  const [search,  setSearch]  = useState('');
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [saving,  setSaving]  = useState(false);

  const available = remainingOf(notif);

  const loadJobs = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const { data } = await api.get('/carwash/mpesa/unpaid-jobs');
      setJobs(listOf<UnpaidJob>(data, 'jobs'));
    } catch (err) {
      setError(cwError(err, 'Could not load the unpaid jobs.'));
    } finally { setLoading(false); }
  }, []);
  useEffect(() => { loadJobs(); }, [loadJobs]);

  const shown = useMemo(() => {
    const q = search.trim().toUpperCase();
    const qPlate = normalizePlate(search);
    const rows = q
      ? jobs.filter(j =>
          normalizePlate(j.plateNumber || '').includes(qPlate || '\u0000') ||
          (j.jobNumber || '').toUpperCase().includes(q) ||
          (j.customerName || '').toUpperCase().includes(q))
      : jobs;
    // Jobs for the plate the payer typed come first.
    const mine = normalizePlate(notif.plate || notif.billRefNumber || '');
    if (!mine) return rows;
    return [...rows].sort((a, b) =>
      Number(normalizePlate(b.plateNumber || '') === mine) - Number(normalizePlate(a.plateNumber || '') === mine));
  }, [jobs, search, notif.plate, notif.billRefNumber]);

  const total    = round2(Object.values(amounts).reduce((s, v) => s + (parseFloat(v) || 0), 0));
  const leftover = round2(available - total);
  const isOver   = total > available + 0.009;

  const fill = (job: UnpaidJob) =>
    setAmounts(prev => {
      const others = Object.entries(prev).reduce((s, [k, v]) => (k === job._id ? s : s + (parseFloat(v) || 0)), 0);
      const room   = Math.max(0, available - others);
      return { ...prev, [job._id]: String(round2(Math.min(job.outstanding, room))) };
    });

  const submitAllocations = () => {
    const entries = Object.entries(amounts)
      .map(([jobId, v]) => ({ jobId, amount: parseFloat(v) || 0 }))
      .filter(a => a.amount > 0);
    if (!entries.length) { milikAlert('Nothing to allocate', 'Enter an amount against at least one job.'); return; }
    if (isOver)          { milikAlert('Too much', `The total is more than the ${fmtKES(available)} available.`); return; }
    const tooMuch = entries.find(a => a.amount > (jobs.find(j => j._id === a.jobId)?.outstanding ?? 0) + 0.009);
    if (tooMuch) {
      const j = jobs.find(x => x._id === tooMuch.jobId);
      milikAlert('Check the amount', `${j?.plateNumber || 'This job'} only owes ${fmtKES(j?.outstanding)}.`);
      return;
    }
    milikAlert(
      'Allocate payment',
      `Give ${fmtKES(total)} of ${notif.transactionCode || 'this payment'} to ${entries.length} job${entries.length > 1 ? 's' : ''}? Payments will be recorded and customers may get an SMS.`,
      [
        { text: 'Back', style: 'cancel' },
        {
          text: 'Allocate',
          onPress: async () => {
            if (saving) return;
            setSaving(true);
            try {
              const { data } = await api.post(`/carwash/mpesa/notifications/${notif._id}/allocate`, { allocations: entries });
              onDone(data?.message || 'Payment allocated.');
            } catch (err) {
              milikAlert('Allocation failed', cwError(err, 'Could not allocate the payment.'));
              setSaving(false);
            }
          },
        },
      ],
    );
  };

  const assignTo = (job: UnpaidJob) =>
    milikAlert(
      'Assign payment',
      `Assign ${notif.transactionCode || 'this payment'} (${fmtKES(notif.amount)}) to ${job.plateNumber || 'this job'}${job.jobNumber ? ` #${job.jobNumber}` : ''}? It records a payment of up to ${fmtKES(job.outstanding)}, what the job still owes.`,
      [
        { text: 'Back', style: 'cancel' },
        {
          text: 'Assign',
          onPress: async () => {
            if (saving) return;
            setSaving(true);
            try {
              await api.patch(`/carwash/mpesa/notifications/${notif._id}/reassign`, { jobId: job._id });
              onDone('Payment assigned.');
            } catch (err) {
              milikAlert('Could not assign the payment', cwError(err, 'Assigning the payment failed.'));
              setSaving(false);
            }
          },
        },
      ],
    );

  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={saving ? undefined : onClose}>
      <SafeAreaView style={styles.modal} edges={['top', 'bottom']}>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <View style={styles.modalHeader}>
            <View style={{ flex: 1 }}>
              <Text style={theme.type.title}>{mode === 'assign' ? 'Assign to a job' : 'Allocate payment'}</Text>
              <Text style={styles.modalSub} numberOfLines={1}>
                {fmtKES(notif.amount)} · {notif.senderName || 'Unknown'} · {notif.transactionCode || '—'}
              </Text>
            </View>
            <IconButton icon="close" label="Close" onPress={saving ? () => {} : onClose} />
          </View>

          {mode === 'allocate' ? (
            <StatStrip items={[
              { label: 'Available',  value: fmtKES(available), tone: 'success' },
              { label: 'Allocating', value: fmtKES(total), tone: isOver ? 'danger' : undefined },
              { label: 'Left over',  value: fmtKES(Math.abs(leftover)), tone: leftover < 0 ? 'danger' : undefined },
            ]} />
          ) : null}

          <SearchBar value={search} onChangeText={setSearch} placeholder="Plate, job # or customer" />

          {loading ? (
            <View style={styles.centered}><MilikLoader size="small" /></View>
          ) : error ? (
            <ErrorState message={error} onRetry={loadJobs} />
          ) : (
            <FlatList
              data={shown}
              keyExtractor={j => j._id}
              extraData={amounts}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              ItemSeparatorComponent={RowSeparator}
              contentContainerStyle={listStyles.contentNoFab}
              ListEmptyComponent={
                <EmptyState icon="car-outline" title={search ? 'No matching jobs' : 'No unpaid jobs'} message={search ? 'No unpaid job matches your search.' : 'Every job is paid up.'} />
              }
              renderItem={({ item: job }) => {
                const match = !!normalizePlate(notif.plate || notif.billRefNumber || '') &&
                  normalizePlate(job.plateNumber || '') === normalizePlate(notif.plate || notif.billRefNumber || '');
                const body = (
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.jobTitle} numberOfLines={1}>
                      {job.plateNumber || '—'}<Text style={styles.jobTitleSub}>{`  ·  ${job.customerName || 'Walk-in'}`}</Text>
                    </Text>
                    <Text style={styles.jobSub} numberOfLines={1}>
                      {[job.jobNumber ? `#${job.jobNumber}` : '', job.serviceName].filter(Boolean).join(' · ')}
                    </Text>
                    <View style={styles.jobOwesRow}>
                      <Text style={styles.jobOwes}>Owes {fmtKES(job.outstanding)}</Text>
                      {match ? <StatusPill label="Plate match" tone="success" size="sm" /> : null}
                    </View>
                  </View>
                );
                if (mode === 'assign') {
                  return (
                    <Pressable style={({ pressed }) => [styles.jobRow, pressed && styles.pressed]} onPress={() => assignTo(job)} disabled={saving}>
                      {body}
                      <Ionicons name="chevron-forward" size={15} color={theme.color.textFaint} />
                    </Pressable>
                  );
                }
                return (
                  <View style={styles.jobRow}>
                    {body}
                    <View style={{ alignItems: 'flex-end', gap: 4 }}>
                      <TextInput
                        style={styles.amtInput}
                        placeholder="0"
                        placeholderTextColor={theme.color.placeholder}
                        value={amounts[job._id] ?? ''}
                        onChangeText={t => setAmounts(prev => ({ ...prev, [job._id]: cleanDecimal(t) }))}
                        keyboardType="decimal-pad"
                        accessibilityLabel={`Amount for ${job.plateNumber || 'job'}`}
                      />
                      <Pressable onPress={() => fill(job)} hitSlop={10} accessibilityLabel={`Fill amount for ${job.plateNumber || 'job'}`}>
                        <Text style={styles.fillTxt}>Fill</Text>
                      </Pressable>
                    </View>
                  </View>
                );
              }}
            />
          )}

          {mode === 'allocate' && !loading && !error ? (
            <View style={styles.modalFooter}>
              <Button
                title={`Allocate ${total > 0 ? fmtKES(total) : ''}`.trim()}
                icon="git-branch-outline"
                loading={saving}
                disabled={saving || total <= 0 || isOver}
                onPress={submitAllocations}
              />
            </View>
          ) : null}
          {mode === 'assign' && saving ? (
            <View style={styles.savingBar}><ActivityIndicator color={theme.color.primary} size="small" /><Text style={styles.savingTxt}>Assigning…</Text></View>
          ) : null}
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}

// ─── Screen ─────────────────────────────────────────────────────────────────────

export default function CarWashMpesaScreen() {
  const [tab,    setTab]    = useState<Tab>('unallocated');
  const [range,  setRange]  = useState<Range>('all');
  const [search, setSearch] = useState('');
  const debounced = useDebounced(search.trim(), 400);
  const [target, setTarget] = useState<{ notif: Notification; mode: 'allocate' | 'assign' } | null>(null);

  const status = TABS.find(t => t.key === tab)!.status;
  const params = useMemo(() => ({
    status: status || undefined,
    search: debounced || undefined,
    ...rangeParams(range),
  }), [status, debounced, range]);

  const list = usePmsList<Notification, StatusSummary[]>({ path: '/carwash/mpesa/notifications', params, limit: 30, parse });
  useReloadOnFocus(list.reload);

  const summary = useMemo(() => Object.fromEntries((list.extra ?? []).map(s => [s._id, s])), [list.extra]);

  const renderItem = ({ item }: { item: Notification }) => {
    const meta      = STATUS_META[item.status] ?? STATUS_META.error;
    const left      = remainingOf(item);
    const partial   = Number(item.allocatedAmount) > 0 && left > 0.009 && item.status !== 'matched';
    const multi     = !item.matchedJob && /multi-allocation/i.test(item.notes || '');
    const plateText = item.plate || item.billRefNumber;
    const allocText = item.matchedJob
      ? `${item.matchedJob.plateNumber || item.matchedJob.customerName}${item.matchedJob.jobNumber ? `  ·  #${item.matchedJob.jobNumber}` : ''}`
      : multi ? (/Allocated to (\d+) job/i.exec(item.notes || '')?.[0] ?? 'Allocated to several jobs') : '';
    const showAllocate = canAllocate(item);
    const showAssign = canAssign(item);
    return (
      <View style={styles.row}>
        <View style={styles.rowTop}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.rowOverline} numberOfLines={1}>{item.transactionCode || '—'}</Text>
            <Text style={styles.rowTitle} numberOfLines={1}>{item.senderName || 'Unknown payer'}</Text>
          </View>
          <View style={{ alignItems: 'flex-end', gap: 5 }}>
            <Text style={styles.rowAmount}>{fmtKES(item.amount)}</Text>
            <View style={{ flexDirection: 'row', gap: 4 }}>
              {item.isReversed ? <StatusPill label="Reversed" tone="danger" size="sm" /> : null}
              <StatusPill label={meta.label} tone={meta.tone} size="sm" />
            </View>
          </View>
        </View>
        <Text style={styles.rowMeta} numberOfLines={1}>
          {[fmtDateTime(item.transactionDate || item.createdAt), maskPhone(item), plateText ? `Ref ${plateText}` : ''].filter(Boolean).join('  ·  ')}
        </Text>

        {partial ? (
          <Text style={styles.partial}>{fmtKES(item.allocatedAmount)} allocated · {fmtKES(left)} still to allocate</Text>
        ) : null}
        {item.status !== 'matched' && item.status !== 'unmatched' && item.resultDesc ? (
          <Text style={styles.resultDesc} numberOfLines={2}>{item.resultDesc}</Text>
        ) : null}
        {allocText ? (
          <View style={styles.allocated}>
            <Ionicons name={item.matchedJob ? 'car-outline' : 'git-branch-outline'} size={12} color={tones.success.fg} />
            <Text style={styles.allocatedTxt} numberOfLines={1}>{allocText}</Text>
          </View>
        ) : null}

        {showAllocate || showAssign ? (
          <View style={styles.actions}>
            {showAllocate ? (
              <Button compact flex title="Allocate" icon="git-branch-outline" variant="approve" onPress={() => setTarget({ notif: item, mode: 'allocate' })} />
            ) : null}
            {showAssign ? (
              <Button compact flex title="Assign to job" icon="link-outline" variant="outline" onPress={() => setTarget({ notif: item, mode: 'assign' })} />
            ) : null}
          </View>
        ) : null}
      </View>
    );
  };

  const unmatched = summary.unmatched;
  const matched   = summary.matched;

  return (
    <>
      <Stack.Screen options={{ title: 'M-Pesa payments' }} />
      <Screen>
        <SearchBar
          value={search}
          onChangeText={setSearch}
          placeholder="Code, name, plate or phone"
          right={list.loading && !list.refreshing ? <ActivityIndicator size="small" color={theme.color.primary} /> : undefined}
        />
        <View style={styles.rangeRow}>
          <DropdownFilter title="Date range" value={range} options={RANGE_CHIPS} onChange={k => setRange(k as Range)} style={{ alignSelf: 'flex-start', minWidth: 150 }} />
        </View>
        <FilterTabs
          items={TABS.map(t => ({
            key: t.key,
            label: t.label,
            count: t.key === 'unallocated' ? unmatched?.count : t.key === 'allocated' ? matched?.count : undefined,
          }))}
          value={tab}
          onChange={k => setTab(k as Tab)}
        />

        {list.loading ? (
          <MilikLoader fullscreen />
        ) : list.error && list.items.length === 0 ? (
          <ErrorState message={cwMessage(list.error)} onRetry={list.retry} />
        ) : (
          <FlatList
            data={list.items}
            keyExtractor={n => n._id}
            renderItem={renderItem}
            ItemSeparatorComponent={RowSeparator}
            contentContainerStyle={listStyles.contentNoFab}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={theme.color.primary} />}
            {...longList}
            onEndReached={list.loadMore}
            onEndReachedThreshold={0.3}
            ListHeaderComponent={list.error ? <ErrorBanner message={cwMessage(list.error)} onRetry={list.refresh} /> : null}
            ListEmptyComponent={
              <EmptyState
                icon="phone-portrait-outline"
                title={debounced ? 'No matches' : tab === 'all' ? 'No M-Pesa payments' : `No ${tab} payments`}
                message={debounced ? 'No payment matches your search.' : 'Payments received on your till or paybill appear here.'}
              />
            }
            ListFooterComponent={<LoadingFooter visible={list.loadingMore} />}
          />
        )}

        {target ? (
          <AllocateModal
            notif={target.notif}
            mode={target.mode}
            onClose={() => setTarget(null)}
            onDone={message => {
              setTarget(null);
              list.reload();
              milikAlert('Done', message);
            }}
          />
        ) : null}
      </Screen>
    </>
  );
}

const { color, space, radius } = theme;
const styles = StyleSheet.create({
  modal:    { flex: 1, backgroundColor: color.background },
  centered: { alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 40 },
  pressed:  { backgroundColor: color.pressed },

  rangeRow: { paddingHorizontal: space.lg, paddingBottom: space.sm, backgroundColor: color.surface },

  row:         { backgroundColor: color.surface, paddingHorizontal: space.lg, paddingVertical: space.md, gap: 5 },
  rowTop:      { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  rowOverline: { fontSize: 10.5, fontWeight: '700', color: color.textFaint, letterSpacing: 0.6, fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace' },
  rowTitle:    { fontSize: 14.5, fontWeight: '600', color: color.text },
  rowAmount:   { fontSize: 15, fontWeight: '800', color: color.text, fontVariant: ['tabular-nums'] },
  rowMeta:     { fontSize: 11.5, color: color.textMuted },
  partial:     { fontSize: 12, fontWeight: '700', color: tones.warning.fg },
  resultDesc:  { fontSize: 12, color: color.textMuted, fontStyle: 'italic' },
  allocated:   { flexDirection: 'row', alignItems: 'center', gap: 5 },
  allocatedTxt:{ flex: 1, fontSize: 12, fontWeight: '600', color: tones.success.fg },
  actions:     { flexDirection: 'row', gap: space.sm, marginTop: 4 },

  modalHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md, padding: space.lg, backgroundColor: color.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border },
  modalSub:    { fontSize: 13, color: color.textMuted, marginTop: 2 },

  jobRow:      { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: 11, backgroundColor: color.surface },
  jobTitle:    { fontSize: 14.5, fontWeight: '700', color: color.text },
  jobTitleSub: { fontWeight: '500', color: color.textSecondary },
  jobSub:      { fontSize: 12, color: color.textMuted, marginTop: 1 },
  jobOwesRow:  { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: 3 },
  jobOwes:     { fontSize: 12, fontWeight: '700', color: tones.danger.fg, fontVariant: ['tabular-nums'] },
  amtInput:    { minWidth: 92, height: 36, textAlign: 'right', backgroundColor: color.surface, borderRadius: radius.sm, borderWidth: 1, borderColor: color.border, paddingHorizontal: space.sm, paddingVertical: 0, fontSize: 14, fontWeight: '700', color: color.text, fontVariant: ['tabular-nums'] },
  fillTxt:     { fontSize: 12, fontWeight: '800', color: color.primary },

  modalFooter: { padding: space.lg, backgroundColor: color.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.border, ...theme.shadow.bar },
  savingBar:   { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, padding: space.md, backgroundColor: color.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.border },
  savingTxt:   { fontSize: 13, color: color.textMuted },
});
