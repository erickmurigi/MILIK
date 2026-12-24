import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, FlatList, Pressable, ActivityIndicator, RefreshControl} from 'react-native';
import Modal from '../../../../components/milik/Modal';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import api from '../../../../services/api';
import { getPropertyChoices } from '../../../../services/lookups';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { DateField } from '../../../../components/ui/DateField';
import DropdownFilter from '../../../../components/ui/DropdownFilter';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  Screen, Section, KeyValue, FilterTabs, Segmented, ListRow, RowSeparator, StatusPill, ActionBar, Button, IconButton, Fab,
  EmptyState, ErrorState, LoadingFooter, listStyles, theme, tones,
  longList,
} from '../../../../components/milik';
import type { Tone } from '../../../../components/milik';
import { apiError, fmtDate, fmtMoney, todayISO } from '../../../../utils/pmsFormat';
import { Period, periodRange } from '../../../../utils/pmsBilling';
import { usePagedList, Page } from '../../../../hooks/usePagedList';
import { milikAlert } from '../../../../components/milik/dialog';
import { useTerms } from '../../../../utils/terms';

// ── Types (shapes as returned by /late-penalties/*) ───────────────────────────
type Rule = {
  _id:                string;
  ruleName:           string;
  active:             boolean;
  effectiveFrom?:     string;
  graceDays?:         number;
  minimumOverdueDays?: number;
  penalizeItem?:      string;
  calculationType?:   string;
  rateOrAmount?:      number;
  maximumPenaltyCap?: number;
};

type BatchItem = {
  _id:                  string;
  status:               string;   // processed | skipped | duplicate | failed | reversed | deleted
  calculatedPenalty:    number;
  overdueDays?:         number;
  outstandingBalance?:  number;
  reason?:              string;
  isDeleted?:           boolean;
  reversedAt?:          string | null;
  sourceInvoiceNumber?: string;
  tenant?:              { name?: string } | null;
  unit?:                { unitNumber?: string } | null;
  property?:            { propertyName?: string } | null;
  penaltyInvoice?:      { invoiceNumber?: string; status?: string } | null;
};

type Batch = {
  _id:                  string;
  batchName?:           string;
  ruleName?:            string;
  rule?:                { ruleName?: string } | null;
  runDate:              string;
  createdAt:            string;
  totalPenaltyAmount:   number;
  invoicesCreatedCount: number;
  status:               string;   // processed | partial | failed | reversed_ready
  canDeleteBatch?:      boolean;
  items?:               BatchItem[];
};

type PreviewRow = {
  sourceInvoiceId:     string;
  sourceInvoiceNumber: string;
  tenantName:          string;
  unitNumber:          string;
  propertyName:        string;
  overdueDays:         number;
  outstandingBalance:  number;
  calculatedPenalty:   number;
  skippedReason:       string;
};

type Preview = {
  summary: { totalRows: number; eligibleCount: number; skippedCount: number; totalPenaltyAmount: number };
  rows:    PreviewRow[];
};

// ── Labels ────────────────────────────────────────────────────────────────────
const CALC_LABEL = (r: Rule) => {
  const v = Number(r.rateOrAmount || 0);
  switch (r.calculationType) {
    case 'flat_amount':                return `KES ${fmtMoney(v)} flat`;
    case 'percentage_overdue_balance': return `${v}% of overdue balance`;
    case 'daily_fixed_amount':         return `KES ${fmtMoney(v)} per day overdue`;
    case 'daily_percentage':           return `${v}% of balance per day`;
    default:                           return `${v}`;
  }
};

const PENALIZE_LABEL: Record<string, string> = {
  rent_only:                         'Rent only',
  current_period_rent_only:          'Current-period rent',
  current_period_bill_balance_only:  'Current-period bills',
  all_arrears:                       'All arrears',
  outstanding_invoice_balance:       'Outstanding invoice balance',
};

const ruleSummary = (r: Rule) =>
  [
    CALC_LABEL(r),
    `grace ${Number(r.graceDays || 0)}d`,
    r.penalizeItem ? PENALIZE_LABEL[r.penalizeItem] ?? r.penalizeItem : '',
    Number(r.maximumPenaltyCap || 0) > 0 ? `cap KES ${fmtMoney(r.maximumPenaltyCap)}` : '',
  ].filter(Boolean).join(' · ');

const BATCH_STATUS: Record<string, { label: string; tone: Tone }> = {
  processed:      { label: 'Processed', tone: 'success' },
  partial:        { label: 'Partial',   tone: 'warning' },
  failed:         { label: 'Failed',    tone: 'danger'  },
  reversed_ready: { label: 'Reversed',  tone: 'neutral' },
};

const ITEM_STATUS: Record<string, { label: string; tone: Tone }> = {
  processed: { label: 'Processed', tone: 'success' },
  reversed:  { label: 'Reversed',  tone: 'neutral' },
  deleted:   { label: 'Deleted',   tone: 'neutral' },
  failed:    { label: 'Failed',    tone: 'danger'  },
  duplicate: { label: 'Duplicate', tone: 'warning' },
  skipped:   { label: 'Skipped',   tone: 'warning' },
};

const itemStatus = (it: BatchItem) =>
  it.isDeleted ? 'deleted' : it.reversedAt ? 'reversed' : (it.status || 'processed');

const STATUS_TABS = [
  { key: '',              label: 'All'       },
  { key: 'processed',     label: 'Processed' },
  { key: 'partial',       label: 'Partial'   },
  { key: 'failed',        label: 'Failed'    },
  { key: 'reversed_ready',label: 'Reversed'  },
] as const;

const PERIOD_TABS: { key: Period; label: string }[] = [
  { key: '1M',  label: '1 mo'    },
  { key: '3M',  label: '3 mo'    },
  { key: '6M',  label: '6 mo'    },
  { key: '1Y',  label: 'This yr' },
  { key: 'All', label: 'All'     },
];

// ── Screen ────────────────────────────────────────────────────────────────────
const BATCH_LIMIT = 20;

export default function PenaltiesScreen() {
  const T = useTerms();
  const [rules,      setRules]      = useState<Rule[]>([]);
  const [rulesError, setRulesError] = useState<string | null>(null);
  const reqRef = useRef(0);

  // Batch filters
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [period,        setPeriod]       = useState<Period>('All');
  const [ruleFilterId,    setRuleFilterId]    = useState('');
  const [properties,      setProperties]      = useState<{ key: string; label: string }[]>([]);
  const [propFilterId,    setPropFilterId]    = useState('');

  // Run-batch modal state
  const [modalOpen,    setModalOpen]    = useState(false);
  const [selectedRule, setSelectedRule] = useState<Rule | null>(null);
  const [runDate,      setRunDate]      = useState(todayISO());
  const [preview,      setPreview]      = useState<Preview | null>(null);
  const [selected,     setSelected]     = useState<Set<string>>(new Set());
  const [showSkipped,  setShowSkipped]  = useState(false);
  const [previewing,   setPreviewing]   = useState(false);
  const [processing,   setProcessing]   = useState(false);

  // Batch detail modal
  const [detailId,  setDetailId]  = useState<string | null>(null);
  const [batchBusy, setBatchBusy] = useState<string | null>(null); // item id or 'batch'

  const loadRules = useCallback(async () => {
    const id = ++reqRef.current;
    try {
      const { data } = await api.get('/late-penalties/rules');
      if (id !== reqRef.current) return;
      setRules(Array.isArray(data?.rules) ? data.rules : []);
      setRulesError(null);
    } catch (err) {
      if (id !== reqRef.current) return;
      setRulesError(apiError(err, 'Could not load penalty rules.'));
    }
  }, []);

  useEffect(() => { loadRules(); }, [loadRules]);

  useEffect(() => {
    getPropertyChoices()
      .then((rows) =>
        setProperties(rows.map((p: { _id: string; propertyName?: string }) => ({
          key: p._id, label: p.propertyName ?? '',
        })))
      )
      .catch(() => {});
  }, []);

  const { from: dateFrom, to: dateTo } = periodRange(period);
  const fetchBatchesPage = useCallback(async (page: number): Promise<Page<Batch>> => {
    const params: Record<string, string | number> = { page, limit: BATCH_LIMIT };
    if (statusFilter) params.status = statusFilter;
    if (ruleFilterId) params.rule = ruleFilterId;
    if (propFilterId) params.property = propFilterId;
    if (dateFrom) params.dateFrom = dateFrom;
    if (dateTo) params.dateTo = dateTo;
    const { data } = await api.get('/late-penalties/batches', { params });
    const items: Batch[] = Array.isArray(data?.batches) ? data.batches : [];
    return { items, hasMore: page < Number(data?.pagination?.pages ?? 0) };
  }, [statusFilter, ruleFilterId, propFilterId, dateFrom, dateTo]);

  const {
    items: batches, loading, refreshing, loadingMore, error, refresh, retry, loadMore,
  } = usePagedList<Batch>(fetchBatchesPage, `${statusFilter}|${ruleFilterId}|${propFilterId}|${period}`, 'pms/penalties');

  const ruleOptions = useMemo(() => [{ key: '', label: 'All rules' }, ...rules.map(r => ({ key: r._id, label: r.ruleName }))], [rules]);
  const propertyOptions = useMemo(() => [{ key: '', label: 'All properties' }, ...properties], [properties]);
  const activeRules = useMemo(() => rules.filter(r => r.active), [rules]);
  const detailBatch = useMemo(() => batches.find(b => b._id === detailId) ?? null, [batches, detailId]);

  // ── Run batch ────────────────────────────────────────────────────────────
  const resetPreview = () => { setPreview(null); setSelected(new Set()); setShowSkipped(false); };

  const openModal = () => {
    setSelectedRule(activeRules[0] ?? null);
    setRunDate(todayISO());
    resetPreview();
    setModalOpen(true);
  };

  const closeModal = () => { if (!processing) setModalOpen(false); };

  const runPreview = async () => {
    if (!selectedRule || previewing) return;
    if (runDate > todayISO()) { milikAlert('Invalid date', 'The run date cannot be in the future.'); return; }
    if (selectedRule.effectiveFrom && runDate < selectedRule.effectiveFrom.slice(0, 10)) {
      milikAlert('Invalid date', `This rule only becomes effective on ${fmtDate(selectedRule.effectiveFrom)}.`);
      return;
    }
    setPreviewing(true);
    try {
      const { data } = await api.post('/late-penalties/preview', { ruleId: selectedRule._id, runDate }, { timeout: 120_000 });
      const p: Preview = { summary: data?.summary, rows: Array.isArray(data?.rows) ? data.rows : [] };
      setPreview(p);
      setSelected(new Set(p.rows.filter(r => !r.skippedReason && r.calculatedPenalty > 0).map(r => r.sourceInvoiceId)));
      setShowSkipped(false);
    } catch (err) {
      milikAlert('Not done', apiError(err, 'Could not generate preview.'));
    } finally { setPreviewing(false); }
  };

  const eligibleRows = useMemo(
    () => (preview?.rows ?? []).filter(r => !r.skippedReason && r.calculatedPenalty > 0),
    [preview],
  );
  const skippedRows = useMemo(() => (preview?.rows ?? []).filter(r => !!r.skippedReason), [preview]);
  const selectedTotal = useMemo(
    () => eligibleRows.reduce((s, r) => (selected.has(r.sourceInvoiceId) ? s + r.calculatedPenalty : s), 0),
    [eligibleRows, selected],
  );

  const toggleRow = (id: string) =>
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });

  const allSelected = eligibleRows.length > 0 && selected.size === eligibleRows.length;
  const toggleAll = () =>
    setSelected(allSelected ? new Set() : new Set(eligibleRows.map(r => r.sourceInvoiceId)));

  const applyPenalties = () => {
    if (!selectedRule || !preview || processing) return;
    if (selected.size === 0) { milikAlert('Nothing selected', 'Select at least one tenant to charge.'); return; }
    milikAlert(
      'Apply late penalties',
      `Create ${selected.size} penalty invoice${selected.size === 1 ? '' : 's'} totalling KES ${fmtMoney(selectedTotal)} ` +
        `using "${selectedRule.ruleName}" as at ${fmtDate(runDate)}?\n\nThese are posted to the ledger. You can reverse them later from the batch.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Apply',
          style: 'destructive',
          onPress: async () => {
            setProcessing(true);
            try {
              const { data } = await api.post('/late-penalties/process', {
                ruleId: selectedRule._id,
                runDate,
                // must be non-empty: the server treats an empty list as "process everything"
                selectedSourceInvoiceIds: [...selected],
                batchName: `Late Penalties ${runDate}`,
              }, { timeout: 120_000 });
              const s = data?.summary ?? {};
              setModalOpen(false);
              resetPreview();
              retry();
              const parts = [`${s.processedCount ?? 0} penalty invoice(s) created`];
              if (s.duplicateCount) parts.push(`${s.duplicateCount} already existed`);
              if (s.failedCount) parts.push(`${s.failedCount} failed`);
              milikAlert(s.failedCount ? 'Processed with issues' : 'Done', `${parts.join(', ')}. Total KES ${fmtMoney(s.totalPenaltyAmount)}.`);
            } catch (err) {
              milikAlert('Not done', apiError(err, 'Failed to apply penalties.'));
            } finally { setProcessing(false); }
          },
        },
      ],
    );
  };

  // ── Batch actions ────────────────────────────────────────────────────────
  const reverseItem = (batch: Batch, item: BatchItem) => {
    if (batchBusy) return;
    milikAlert(
      'Reverse penalty',
      `Reverse the KES ${fmtMoney(item.calculatedPenalty)} penalty for ${item.tenant?.name ?? 'this tenant'}? ` +
        `The penalty invoice${item.penaltyInvoice?.invoiceNumber ? ` ${item.penaltyInvoice.invoiceNumber}` : ''} will be reversed in the ledger.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Reverse',
          style: 'destructive',
          onPress: async () => {
            setBatchBusy(item._id);
            try {
              await api.post('/late-penalties/reverse', { itemIds: [item._id], reason: 'Reversed from mobile app' });
              retry();
            } catch (err) {
              milikAlert('Not done', apiError(err, 'Failed to reverse penalty.'));
            } finally { setBatchBusy(null); }
          },
        },
      ],
    );
  };

  const deleteBatch = (batch: Batch) => {
    if (batchBusy) return;
    if (!batch.canDeleteBatch) {
      milikAlert('Cannot delete', 'Reverse every active penalty invoice in this batch first.');
      return;
    }
    milikAlert('Delete batch', `Delete "${batch.batchName || 'this batch'}"? All its penalty invoices are already cleared, so only the batch record is removed.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          setBatchBusy('batch');
          try {
            await api.delete(`/late-penalties/batches/${batch._id}`);
            setDetailId(null);
            retry();
          } catch (err) {
            milikAlert('Not done', apiError(err, 'Failed to delete batch.'));
          } finally { setBatchBusy(null); }
        },
      },
    ]);
  };

  // ── Render ───────────────────────────────────────────────────────────────
  const renderBatch = ({ item }: { item: Batch }) => {
    const st = BATCH_STATUS[item.status] ?? BATCH_STATUS.processed;
    return (
      <ListRow
        overline={`Run ${fmtDate(item.runDate)}`}
        title={item.rule?.ruleName ?? item.ruleName ?? item.batchName ?? 'Penalty batch'}
        subtitle={`${item.invoicesCreatedCount} invoice${item.invoicesCreatedCount === 1 ? '' : 's'}`}
        meta={`Created ${fmtDate(item.createdAt)}`}
        amount={`KES ${fmtMoney(item.totalPenaltyAmount)}`}
        statusLabel={st.label}
        statusTone={st.tone}
        onPress={() => setDetailId(item._id)}
      />
    );
  };

  const renderPreviewRow = ({ item }: { item: PreviewRow }) => {
    const skipped = !!item.skippedReason;
    const on = selected.has(item.sourceInvoiceId);
    return (
      <Pressable
        style={({ pressed }) => [styles.lineRow, pressed && !skipped && styles.lineRowPressed]}
        onPress={() => !skipped && toggleRow(item.sourceInvoiceId)}
        disabled={skipped}
        accessibilityRole={skipped ? undefined : 'checkbox'}
        accessibilityState={skipped ? undefined : { checked: on }}
      >
        {!skipped ? (
          <Ionicons name={on ? 'checkbox' : 'square-outline'} size={20} color={on ? theme.color.primary : theme.color.textFaint} />
        ) : null}
        <View style={styles.rowMain}>
          <Text style={styles.lineTitle} numberOfLines={1}>
            {item.tenantName}{item.unitNumber && item.unitNumber !== '-' ? ` · ${item.unitNumber}` : ''}
          </Text>
          <Text style={styles.lineSub} numberOfLines={1}>
            {[item.propertyName, item.sourceInvoiceNumber, `${item.overdueDays}d after grace`, `bal ${fmtMoney(item.outstandingBalance)}`].filter(Boolean).join(' · ')}
          </Text>
          {skipped ? <Text style={[styles.lineSub, { color: tones.warning.fg }]}>{item.skippedReason}</Text> : null}
        </View>
        {!skipped ? <Text style={styles.lineAmount}>{fmtMoney(item.calculatedPenalty)}</Text> : null}
      </Pressable>
    );
  };

  const modalHeader = (
    <View style={styles.modalBody}>
      <Section title="Rule">
        {rules.map((r, i) => {
          const on = selectedRule?._id === r._id;
          return (
            <Pressable
              key={r._id}
              style={({ pressed }) => [styles.ruleRow, i > 0 && styles.ruleRowDivider, !r.active && styles.disabled, pressed && styles.lineRowPressed]}
              disabled={!r.active}
              onPress={() => { setSelectedRule(r); resetPreview(); }}
              accessibilityRole="radio"
              accessibilityState={{ checked: on, disabled: !r.active }}
            >
              <Ionicons name={on ? 'radio-button-on' : 'radio-button-off'} size={18} color={on ? theme.color.primary : theme.color.textFaint} />
              <View style={styles.rowMain}>
                <Text style={[styles.ruleName, on && { color: theme.color.primary }]}>{r.ruleName}{r.active ? '' : '  (inactive)'}</Text>
                <Text style={styles.lineSub}>{ruleSummary(r)}</Text>
              </View>
            </Pressable>
          );
        })}
      </Section>

      <Section title="Run date">
        <View style={styles.sectionBody}>
          <DateField label="Run date" value={runDate} onChange={(v) => { setRunDate(v); resetPreview(); }} required />
          <Text style={styles.lineSub}>Penalties are calculated on invoices overdue as at this date (not in the future).</Text>
        </View>
      </Section>

      {preview ? (
        <>
          <Section title="Preview">
            <KeyValue label="Eligible invoices" value={String(preview.summary?.eligibleCount ?? eligibleRows.length)} />
            <KeyValue label="Skipped" value={String(preview.summary?.skippedCount ?? skippedRows.length)} />
            <KeyValue label={`Selected (${selected.size})`} value={`KES ${fmtMoney(selectedTotal)}`} strong last />
          </Section>

          <View style={styles.previewTabs}>
            <View style={{ flex: 1 }}>
              <FilterTabs
                items={[
                  { key: 'eligible', label: 'Eligible', count: eligibleRows.length },
                  { key: 'skipped',  label: 'Skipped',  count: skippedRows.length },
                ]}
                value={showSkipped ? 'skipped' : 'eligible'}
                onChange={k => setShowSkipped(k === 'skipped')}
              />
            </View>
            {!showSkipped && eligibleRows.length > 0 ? (
              <Pressable onPress={toggleAll} hitSlop={10} style={styles.selectAll} accessibilityRole="button">
                <Text style={styles.link}>{allSelected ? 'Select none' : 'Select all'}</Text>
              </Pressable>
            ) : null}
          </View>
        </>
      ) : null}
    </View>
  );

  return (
    <Screen>
      {loading ? (
        <MilikLoader fullscreen />
      ) : error && batches.length === 0 ? (
        <ErrorState message={error} onRetry={retry} />
      ) : (
        <>
          <View style={styles.toolbar}>
            <DropdownFilter title="Rule" value={ruleFilterId} options={ruleOptions} onChange={setRuleFilterId} style={styles.toolbarFilter} />
            <DropdownFilter title={T.property} value={propFilterId} options={propertyOptions} onChange={setPropFilterId} style={styles.toolbarFilter} />
          </View>
          <FilterTabs items={STATUS_TABS} value={statusFilter} onChange={setStatusFilter} />
          <Segmented items={PERIOD_TABS} value={period} onChange={setPeriod} icon="calendar-outline" />

          <FlatList
            data={batches}
            keyExtractor={item => item._id}
            renderItem={renderBatch}
            ItemSeparatorComponent={RowSeparator}
            contentContainerStyle={listStyles.content}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={theme.color.primary} />}
            {...longList}
            onEndReached={loadMore}
            onEndReachedThreshold={0.3}
            ListHeaderComponent={
              <View style={styles.listHeader}>
                {error ? <ErrorBanner message={error} onRetry={retry} /> : null}
                <Section title="Penalty rules">
                  {rulesError ? (
                    <Text style={[styles.muted, { color: tones.danger.fg }]}>{rulesError}</Text>
                  ) : rules.length === 0 ? (
                    <Text style={styles.muted}>No rules yet. Create a late penalty rule on the web app first.</Text>
                  ) : rules.map((r, i) => (
                    <View key={r._id} style={[styles.ruleRow, i > 0 && styles.ruleRowDivider]}>
                      <Ionicons name={r.active ? 'checkmark-circle' : 'ellipse-outline'} size={16} color={r.active ? tones.success.fg : theme.color.textFaint} />
                      <View style={styles.rowMain}>
                        <Text style={[styles.ruleName, !r.active && { color: theme.color.textMuted }]}>{r.ruleName}</Text>
                        <Text style={styles.lineSub}>{ruleSummary(r)}</Text>
                      </View>
                    </View>
                  ))}
                </Section>
                {batches.length > 0 ? <Text style={styles.overline}>RECENT BATCHES</Text> : null}
              </View>
            }
            ListFooterComponent={<LoadingFooter visible={loadingMore} />}
            ListEmptyComponent={
              <EmptyState icon="alert-circle-outline" title="No penalty batches yet" message="Batches you run will appear here." />
            }
          />
        </>
      )}

      {!loading && activeRules.length > 0 ? <Fab label="Run penalties" onPress={openModal} /> : null}

      {/* Run batch sheet */}
      <Modal visible={modalOpen} animationType="slide" presentationStyle="pageSheet" onRequestClose={closeModal}>
        <SafeAreaView style={styles.modal} edges={['bottom']}>
          <View style={styles.modalHeader}>
            <Text style={[styles.modalTitle, { flex: 1 }]}>Run penalty batch</Text>
            {!processing ? <IconButton icon="close" label="Close" onPress={closeModal} /> : null}
          </View>
          <FlatList
            data={preview ? (showSkipped ? skippedRows : eligibleRows) : []}
            keyExtractor={r => r.sourceInvoiceId}
            renderItem={renderPreviewRow}
            extraData={selected}
            ItemSeparatorComponent={RowSeparator}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.modalList}
            ListHeaderComponent={modalHeader}
            ListEmptyComponent={
              preview ? (
                <Text style={[styles.muted, styles.centerText]}>
                  {showSkipped ? 'No skipped invoices.' : 'Nothing is eligible for penalties on this date.'}
                </Text>
              ) : null
            }
          />
          <ActionBar>
            {preview ? (
              <>
                <Button title="Recalculate" variant="outline" flex disabled={processing} onPress={resetPreview} />
                <Button
                  title={`Apply ${selected.size} penalt${selected.size === 1 ? 'y' : 'ies'}`}
                  variant="danger"
                  flex
                  loading={processing}
                  disabled={selected.size === 0}
                  onPress={applyPenalties}
                />
              </>
            ) : (
              <Button title="Preview penalties" icon="eye-outline" flex loading={previewing} disabled={!selectedRule} onPress={runPreview} />
            )}
          </ActionBar>
        </SafeAreaView>
      </Modal>

      {/* Batch detail sheet */}
      <Modal visible={!!detailBatch} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setDetailId(null)}>
        <SafeAreaView style={styles.modal} edges={['bottom']}>
          <View style={styles.modalHeader}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.modalTitle} numberOfLines={1}>{detailBatch?.batchName || 'Penalty batch'}</Text>
              {detailBatch ? (
                <Text style={styles.modalSub} numberOfLines={2}>
                  {detailBatch.rule?.ruleName ?? detailBatch.ruleName} · run {fmtDate(detailBatch.runDate)} · KES {fmtMoney(detailBatch.totalPenaltyAmount)}
                </Text>
              ) : null}
            </View>
            <IconButton icon="close" label="Close" onPress={() => setDetailId(null)} />
          </View>
          <FlatList
            data={detailBatch?.items ?? []}
            keyExtractor={it => it._id}
            extraData={batchBusy}
            ItemSeparatorComponent={RowSeparator}
            contentContainerStyle={listStyles.contentNoFab}
            renderItem={({ item }) => {
              const st = itemStatus(item);
              const meta = ITEM_STATUS[st] ?? ITEM_STATUS.processed;
              const canReverse = st === 'processed' && !!detailBatch;
              return (
                <View style={styles.lineRow}>
                  <View style={styles.rowMain}>
                    <Text style={styles.lineTitle} numberOfLines={1}>
                      {item.tenant?.name ?? T.tenant}{item.unit?.unitNumber ? ` · ${item.unit.unitNumber}` : ''}
                    </Text>
                    <Text style={styles.lineSub} numberOfLines={1}>
                      {[item.property?.propertyName, item.sourceInvoiceNumber, item.penaltyInvoice?.invoiceNumber].filter(Boolean).join(' · ')}
                    </Text>
                    {item.reason && st !== 'processed' ? <Text style={styles.lineSub}>{item.reason}</Text> : null}
                  </View>
                  <View style={styles.lineRight}>
                    <Text style={[styles.lineAmount, st !== 'processed' && { color: theme.color.textMuted }]}>{fmtMoney(item.calculatedPenalty)}</Text>
                    <StatusPill size="sm" label={meta.label} tone={meta.tone} />
                    {canReverse ? (
                      batchBusy === item._id ? (
                        <ActivityIndicator size="small" color={theme.color.primary} />
                      ) : (
                        <Button title="Reverse" variant="danger" compact disabled={!!batchBusy} onPress={() => detailBatch && reverseItem(detailBatch, item)} />
                      )
                    ) : null}
                  </View>
                </View>
              );
            }}
            ListEmptyComponent={<Text style={[styles.muted, styles.centerText]}>This batch has no items.</Text>}
          />
          {detailBatch ? (
            <ActionBar note={detailBatch.canDeleteBatch ? undefined : 'Reverse every active penalty invoice in this batch before deleting it.'}>
              <Button
                title="Delete batch"
                variant="danger"
                icon="trash-outline"
                flex
                loading={batchBusy === 'batch'}
                disabled={!!batchBusy && batchBusy !== 'batch'}
                onPress={() => deleteBatch(detailBatch)}
              />
            </ActionBar>
          ) : null}
        </SafeAreaView>
      </Modal>
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  toolbar:       { flexDirection: 'row', gap: space.sm, paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.xs, backgroundColor: color.surface },
  toolbarFilter: { flex: 1, height: 40 },
  listHeader:    { padding: space.lg, gap: space.md },
  overline:      { ...theme.type.overline },
  muted:         { fontSize: 13, color: color.textMuted, paddingVertical: space.md },
  centerText:    { textAlign: 'center', paddingHorizontal: space.lg },
  disabled:      { opacity: 0.5 },
  link:          { fontSize: 12.5, fontWeight: '700', color: color.primary },

  rowMain:        { flex: 1, minWidth: 0, gap: 2 },
  ruleRow:        { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md, minHeight: 44 },
  ruleRowDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.divider },
  ruleName:       { fontSize: 14, fontWeight: '600', color: color.text },

  lineRow:        { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: 11, minHeight: 56, backgroundColor: color.surface },
  lineRowPressed: { backgroundColor: color.pressed },
  lineTitle:      { fontSize: 14, fontWeight: '600', color: color.text },
  lineSub:        { fontSize: 12, color: color.textMuted },
  lineRight:      { alignItems: 'flex-end', gap: 5 },
  lineAmount:     { fontSize: 14, fontWeight: '800', color: tones.danger.fg, fontVariant: ['tabular-nums'] },

  modal:       { flex: 1, backgroundColor: color.background },
  modalHeader: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md, backgroundColor: color.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border },
  modalTitle:  { fontSize: 17, fontWeight: '700', color: color.text },
  modalSub:    { fontSize: 12.5, color: color.textMuted, fontVariant: ['tabular-nums'] },
  modalBody:   { padding: space.lg, gap: space.md },
  modalList:   { paddingBottom: space.xxl },
  sectionBody: { paddingVertical: space.md, gap: space.sm },
  previewTabs: { flexDirection: 'row', alignItems: 'center', backgroundColor: color.surface, marginHorizontal: -space.lg, marginBottom: -space.md },
  selectAll:   { paddingHorizontal: space.lg, justifyContent: 'center', minHeight: 44 },
});
