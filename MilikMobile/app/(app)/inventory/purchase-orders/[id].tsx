import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, RefreshControl, KeyboardAvoidingView, Platform } from 'react-native';
import Modal from '../../../../components/milik/Modal';
import { useLocalSearchParams, useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import {
  Screen, SummaryHeader, Section, KeyValue, ListRow, RowSeparator, ActionBar, Button, IconButton, TextField, FieldRow, ErrorState, theme,
  SheetFoot,
} from '../../../../components/milik';
import { useApprovals } from '../../../../hooks/useApprovals';
import { useInvChoices } from '../../../../hooks/useInvChoices';
import { getInvProducts } from '../../../../services/inventoryLookups';
import { SelectField } from '../../../../components/milik/pickSheet';
import { SerialSheet } from '../../../../components/milik/serialSheet';
import { useReloadOnFocus } from '../../../../hooks/usePmsList';
import { DateField } from '../../../../components/ui/DateField';
import { cleanDecimal, fmtDate, fmtDateTime, fmtKES } from '../../../../utils/pmsFormat';
import {
  PO_STATUS, PO_VAT_MODES, canCancelPO, canEditPO, canReceivePO, canSendPO, fmtQty, invError, markSentBody, termsText,
  nameOf, outstanding, poCostLabel, poLineMoney, poReceiptValue, poSupplierExtras, poVatModeOf, receiveBody, round2, serialCountProblem, serialKindOf, serialsText, toNum, userName, type POLine, type PurchaseOrder,
} from '../../../../utils/inventory';
import { milikAlert } from '../../../../components/milik/dialog';

type Row = { qty: string; cost: string; batch?: string; expiry?: string; serials?: string[] };

export default function PurchaseOrderDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { can } = useApprovals();

  const [po,         setPo]         = useState<PurchaseOrder | null>(null);
  const [loading,    setLoading]    = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error,      setError]      = useState<string | null>(null);
  const [acting,     setActing]     = useState(false);
  const actingRef = useRef(false);
  const reqRef = useRef(0);

  const [recvOpen, setRecvOpen] = useState(false);
  const [rows,     setRows]     = useState<Record<string, Row>>({});
  const [grnRef,   setGrnRef]   = useState('');
  const [serialLine, setSerialLine] = useState<string | null>(null);
  // the order's lines don't say whether a product takes serial numbers: the cached product list does (one request)
  const prods = useInvChoices(getInvProducts);
  const serialIds = useMemo(() => new Set(prods.rows.filter(p => p.serialized && p.trackStock !== false).map(p => p._id)), [prods.rows]);
  const isSerialLine = (l: POLine) => !!l.product?.serialized || serialIds.has(String(l.product?._id ?? ''));

  const load = useCallback(async (mode: 'initial' | 'refresh' | 'silent' = 'initial') => {
    const rid = ++reqRef.current;
    if (mode === 'initial') setLoading(true);
    if (mode === 'refresh') setRefreshing(true);
    try {
      const { data } = await api.get(`/inventory/purchase-orders/${id}`);
      if (rid !== reqRef.current) return;
      setPo(data?.data ?? null);
      setError(data?.data ? null : 'Purchase order not found.');
    } catch (e) {
      if (rid !== reqRef.current) return;
      setError(invError(e, 'Could not load this purchase order.'));
    } finally {
      if (rid === reqRef.current) { setLoading(false); setRefreshing(false); }
    }
  }, [id]);

  useEffect(() => { load('initial'); }, [load]);
  // back from editing the order
  useReloadOnFocus(useCallback(() => { load('silent'); }, [load]));

  /** Run one state-changing call; only one at a time, and the order is re-read afterwards (the server may have moved it on). */
  const act = async (call: () => Promise<unknown>, failMsg: string, after?: () => void) => {
    if (actingRef.current) return;
    actingRef.current = true; setActing(true);
    try {
      await call();
      after?.();
    } catch (e) {
      milikAlert('Not done', invError(e, failMsg));
    } finally {
      actingRef.current = false; setActing(false);
      load('silent');
    }
  };

  if (loading) return <MilikLoader fullscreen />;
  if (!po) return <Screen><ErrorState message={error ?? 'Purchase order not found.'} onRetry={() => load('initial')} /></Screen>;

  const lines: POLine[] = po.lines ?? [];
  const sc = PO_STATUS[po.status] ?? PO_STATUS.draft;
  const supplier = po.supplier;
  const openLines = lines.filter(l => outstanding(l) > 0);
  // prices are typed the way the order is (excl. / incl. VAT); stock goes in at the price without VAT
  const vatMode = poVatModeOf(po.vatMode);
  const withVat = vatMode !== 'none';
  const lineMoney = (l: POLine) => poLineMoney(l.qtyOrdered, l.unitCost, l.vatRate, vatMode);
  const subtotal = po.subtotal ?? round2(lines.reduce((s, l) => s + (l.netCost ?? lineMoney(l).net), 0));
  const vatTotal = po.vatTotal ?? round2(lines.reduce((s, l) => s + (l.vatAmount ?? lineMoney(l).vat), 0));

  // ── actions ──────────────────────────────────────────────────────────────────
  const openReceive = () => {
    if (!openLines.length) { milikAlert('Nothing to receive', 'Every line has already been received.'); return; }
    const init: Record<string, Row> = {};
    openLines.forEach(l => { init[l._id] = { qty: String(outstanding(l)), cost: String(l.unitCost ?? 0) }; });
    setRows(init); setGrnRef(''); setRecvOpen(true);
  };

  const recvMoney = (l: POLine) => poLineMoney(toNum(rows[l._id]?.qty ?? ''), toNum(rows[l._id]?.cost ?? ''), l.vatRate, vatMode);
  const recvSums = openLines.reduce((s, l) => { const m = recvMoney(l); return { gross: s.gross + m.gross, vat: s.vat + m.vat }; }, { gross: 0, vat: 0 });
  const receiveTotal = round2(recvSums.gross);
  const receiveVat = round2(recvSums.vat);

  const submitReceive = () => {
    if (actingRef.current) return;
    const entries = openLines.map(l => ({
      line: l, qty: toNum(rows[l._id]?.qty ?? ''), unitCost: toNum(rows[l._id]?.cost ?? ''),
      batchNumber: rows[l._id]?.batch ?? '', expiryDate: rows[l._id]?.expiry ?? '',
      serials: isSerialLine(l) ? rows[l._id]?.serials ?? [] : undefined,
    }));
    const over = entries.find(e => e.qty > outstanding(e.line) + 1e-9);
    if (over) {
      milikAlert('Too many', `${nameOf(over.line.product) || 'A line'}: only ${fmtQty(outstanding(over.line))} still outstanding.`);
      return;
    }
    // batch-tracked products: the server refuses a delivery without its batch number
    const noBatch = entries.find(e => e.qty > 0 && e.line.product?.trackBatches && !e.batchNumber.trim());
    if (noBatch) {
      milikAlert('Batch number needed', `${nameOf(noBatch.line.product)}: enter the batch number printed on the delivery.`);
      return;
    }
    // serial-tracked products: one serial per unit received
    for (const e of entries) {
      if (e.qty <= 0 || !e.serials) continue;
      const bad = serialCountProblem(nameOf(e.line.product) || 'This product', e.qty, e.serials);
      if (bad) { milikAlert('Serial numbers', `${bad}. Tap "Serial numbers" on the line to scan them.`); return; }
    }
    const body = receiveBody(
      entries.map(e => ({ lineId: e.line._id, qty: e.qty, unitCost: e.unitCost, batchNumber: e.batchNumber, expiryDate: e.expiryDate, serials: e.serials })),
      grnRef,
    );
    if (!body.lines.length) { milikAlert('Nothing to receive', 'Enter a quantity above zero for at least one line.'); return; }
    const units = body.lines.reduce((s, l) => s + l.qtyReceived, 0);
    milikAlert(
      'Receive goods',
      `Receive ${fmtQty(units)} unit${units !== 1 ? 's' : ''} across ${body.lines.length} line${body.lines.length !== 1 ? 's' : ''} into ${nameOf(po.location) || 'the receiving location'}?\n\nThis adds stock, blends the cost into each product's average${withVat ? ' (without the VAT, which is claimed back)' : ''} and posts to the accounts.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Receive',
          onPress: () => act(
            () => api.post(`/inventory/purchase-orders/${po._id}/receive-goods`, body),
            'Receiving failed.',
            () => setRecvOpen(false),
          ),
        },
      ],
    );
  };

  const markSent = () => {
    milikAlert('Mark as sent', `Mark ${po.poNumber} as sent to ${nameOf(supplier) || 'the supplier'}?`, [
      { text: 'Not yet', style: 'cancel' },
      { text: 'Mark sent', onPress: () => act(() => api.put(`/inventory/purchase-orders/${po._id}`, markSentBody()), 'Could not mark as sent.') },
    ]);
  };

  const cancelPO = () => {
    milikAlert('Cancel purchase order', `Cancel ${po.poNumber}? This cannot be undone.`, [
      { text: 'Keep it', style: 'cancel' },
      { text: 'Cancel PO', style: 'destructive', onPress: () => act(() => api.post(`/inventory/purchase-orders/${po._id}/cancel`), 'Could not cancel the order.') },
    ]);
  };

  const receipts = po.receipts ?? [];
  const canRecv   = canReceivePO(po.status) && can('inv-purchase-orders', 'receive', 'inventory');
  const canSend   = canSendPO(po.status) && can('inv-purchase-orders', 'create', 'inventory');
  const canCancel = canCancelPO(po.status) && can('inv-purchase-orders', 'cancel', 'inventory');
  const canEdit   = canEditPO(po.status) && can('inv-purchase-orders', 'create', 'inventory');
  const showActions = canRecv || canSend || canCancel || canEdit;
  const lockedOut = !showActions && (canReceivePO(po.status) || canSendPO(po.status) || canCancelPO(po.status));
  const by = userName(po.createdBy);

  return (
    <Screen>
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={theme.color.primary} />}
      >
        <SummaryHeader
          overline={po.poNumber}
          title={nameOf(supplier) || 'No supplier'}
          subtitle={`Receiving at ${nameOf(po.location) || '—'}`}
          status={sc.label}
          statusTone={sc.tone}
          amount={fmtKES(po.totalAmount)}
          amountCaption={`${lines.length} line${lines.length === 1 ? '' : 's'}`}
          meta={[
            { icon: 'call-outline', text: supplier?.phone || null },
            { icon: 'card-outline', text: supplier ? termsText(supplier.paymentTermsDays) : null },
            { icon: 'calendar-outline', text: po.orderDate ? `Ordered ${fmtDate(po.orderDate)}` : null },
            { icon: 'time-outline', text: po.expectedDate ? `Expected ${fmtDate(po.expectedDate)}` : null },
            { icon: 'checkmark-circle-outline', text: po.receivedAt ? `Received ${fmtDate(po.receivedAt)}` : null },
          ]}
        />

        <Section title="Order lines" right={<Text style={styles.count}>{fmtKES(po.totalAmount)}</Text>} padded={false}>
          {lines.map((line, i) => {
            const full = Number(line.qtyReceived) >= Number(line.qtyOrdered);
            const partial = Number(line.qtyReceived) > 0 && !full;
            const uom = line.product?.unitOfMeasure ?? '';
            return (
              <View key={line._id}>
                {i > 0 ? <RowSeparator /> : null}
                <ListRow
                  title={line.product?.name ?? 'Deleted product'}
                  subtitle={`${line.product?.sku ? `${line.product.sku} · ` : ''}${fmtQty(line.qtyOrdered)}${uom ? ` ${uom}` : ''} @ ${fmtKES(line.unitCost)}${withVat ? ` · ${Number(line.vatRate) ? `VAT ${Number(line.vatRate)}%` : 'exempt'}` : ''}`}
                  meta={`${fmtQty(line.qtyReceived)} of ${fmtQty(line.qtyOrdered)} received`}
                  amount={fmtKES(line.totalCost ?? lineMoney(line).gross)}
                  status={full ? 'received' : partial ? 'partial' : undefined}
                  statusLabel={full ? 'Received' : partial ? 'Partial' : undefined}
                  statusTone={full ? 'success' : 'warning'}
                />
              </View>
            );
          })}
          {withVat ? (
            <View style={styles.totals}>
              <KeyValue label={`Before VAT · prices ${PO_VAT_MODES.find(m => m.key === vatMode)?.label.toLowerCase()}`} value={fmtKES(subtotal)} />
              <KeyValue label="VAT you can claim" value={fmtKES(vatTotal)} />
              <KeyValue label="Order total incl. VAT" value={fmtKES(po.totalAmount)} strong last />
            </View>
          ) : null}
        </Section>

        {receipts.length > 0 ? (
          <Section title="Goods received" right={<Text style={styles.count}>{receipts.length}</Text>} padded={false}>
            {receipts.map((r, i) => {
              const units = (r.lines ?? []).reduce((s, l) => s + Number(l.qty || 0), 0);
              // stock cost (no VAT) + the VAT; the supplier's own extra charges are owed to them too
              const stock = round2((r.lines ?? []).reduce((s, l) => s + Number(l.qty || 0) * Number(l.unitCost || 0), 0));
              const vat = round2((r.lines ?? []).reduce((s, l) => s + Number(l.vatAmount || 0), 0));
              const extras = poSupplierExtras(r);
              const value = round2(poReceiptValue(r) + extras);
              const cancelled = r.status === 'cancelled';
              return (
                <View key={r._id}>
                  {i > 0 ? <RowSeparator /> : null}
                  <ListRow
                    overline={r.grnRef || undefined}
                    title={fmtDateTime(r.receivedAt)}
                    subtitle={`${fmtQty(units)} unit${units !== 1 ? 's' : ''} · stock ${fmtKES(stock)}${vat ? ` + VAT ${fmtKES(vat)}` : ''}${extras ? ` + charges ${fmtKES(extras)}` : ''}${cancelled && r.cancelReason ? ` · ${r.cancelReason}` : ''}`}
                    meta={serialsText((r.lines ?? []).flatMap(l => l.serials ?? [])) || null}
                    amount={fmtKES(value)}
                    status={cancelled ? 'cancelled' : 'received'}
                    statusLabel={cancelled ? 'Cancelled' : 'Received'}
                    statusTone={cancelled ? 'neutral' : 'success'}
                  />
                </View>
              );
            })}
          </Section>
        ) : null}

        {po.notes || by ? (
          <Section title="Other">
            <KeyValue label="Created by" value={by} last={!po.notes} />
            {po.notes ? <Text style={styles.note}><Text style={styles.noteLabel}>Notes  </Text>{po.notes}</Text> : null}
          </Section>
        ) : null}
      </ScrollView>

      {showActions || lockedOut ? (
        <ActionBar note={lockedOut ? "You don't have the right to change purchase orders." : undefined}>
          {canCancel ? <Button title="Cancel" icon="close-circle-outline" variant="danger" flex disabled={acting} onPress={cancelPO} /> : null}
          {canEdit ? <Button title="Edit" icon="create-outline" variant="outline" flex disabled={acting} onPress={() => router.push({ pathname: '/inventory/purchase-orders/form', params: { id: po._id } } as any)} /> : null}
          {canSend ? <Button title="Mark sent" icon="paper-plane-outline" variant="outline" flex disabled={acting} onPress={markSent} /> : null}
          {canRecv ? <Button title="Receive goods" icon="checkmark-done-outline" variant="approve" flex loading={acting} onPress={openReceive} /> : null}
        </ActionBar>
      ) : null}

      {/* Receive goods */}
      <Modal visible={recvOpen} animationType="slide" transparent onRequestClose={() => !acting && setRecvOpen(false)} statusBarTranslucent>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
          <Pressable style={styles.backdrop} onPress={() => !acting && setRecvOpen(false)} accessibilityLabel="Close" />
          <View style={styles.sheet}>
            <View style={styles.grip} />
            <View style={styles.sheetHead}>
              <Text style={[theme.type.title, { flex: 1 }]}>Receive goods</Text>
              <IconButton icon="close" label="Close" onPress={() => !acting && setRecvOpen(false)} />
            </View>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.sheetBody}>
              <Text style={styles.help}>Quantities start at what is still outstanding. Lower them for a partial delivery; the rest stays open.{withVat ? ` Prices are ${vatMode === 'inclusive' ? 'incl.' : 'excl.'} VAT, as on the order; stock goes in without the VAT.` : ''}</Text>
              {openLines.map(l => (
                <View key={l._id} style={styles.recvLine}>
                  <Text style={styles.recvName} numberOfLines={1}>
                    {l.product?.name ?? 'Deleted product'}
                    <Text style={styles.recvSub}> · {fmtQty(outstanding(l))} {l.product?.unitOfMeasure ?? ''} outstanding</Text>
                  </Text>
                  <FieldRow>
                    <TextField
                      label="Receive now"
                      keyboardType="decimal-pad"
                      value={rows[l._id]?.qty ?? ''}
                      onChangeText={t => setRows(r => ({ ...r, [l._id]: { ...(r[l._id] ?? { cost: '' }), qty: cleanDecimal(t) } }))}
                      placeholder="0"
                      containerStyle={{ flex: 1 }}
                    />
                    <TextField
                      label={poCostLabel(vatMode)}
                      prefix="KES"
                      keyboardType="decimal-pad"
                      value={rows[l._id]?.cost ?? ''}
                      onChangeText={t => setRows(r => ({ ...r, [l._id]: { ...(r[l._id] ?? { qty: '' }), cost: cleanDecimal(t) } }))}
                      placeholder="0.00"
                      containerStyle={{ flex: 1 }}
                    />
                  </FieldRow>
                  {(() => {
                    const m = recvMoney(l);
                    if (!m.gross) return null;
                    return (
                      <Text style={styles.recvValue}>
                        {withVat ? (Number(l.vatRate) ? `VAT ${Number(l.vatRate)}% ${fmtKES(m.vat)} · ` : 'Exempt / zero-rated · ') : ''}
                        {withVat ? 'Value incl. VAT ' : 'Value '}<Text style={styles.recvValueAmt}>{fmtKES(m.gross)}</Text>
                      </Text>
                    );
                  })()}
                  {isSerialLine(l) ? (() => {
                    const got = rows[l._id]?.serials ?? [];
                    const want = toNum(rows[l._id]?.qty ?? '');
                    return (
                      <SelectField label="Serial numbers" required value={got.length ? `${got.length} of ${want} · ${serialsText(got, 2)}` : ''}
                        placeholder={`Scan ${want || 'the'} serial${want === 1 ? '' : 's'}`} onPress={() => setSerialLine(l._id)}
                        error={want > 0 && got.length !== want ? `${got.length} of ${want} entered` : null} />
                    );
                  })() : null}
                  {l.product?.trackBatches ? (
                    <FieldRow>
                      <TextField
                        label="Batch number"
                        required
                        value={rows[l._id]?.batch ?? ''}
                        onChangeText={t => setRows(r => ({ ...r, [l._id]: { ...(r[l._id] ?? { qty: '', cost: '' }), batch: t } }))}
                        placeholder="On the delivery"
                        containerStyle={{ flex: 1 }}
                      />
                      <View style={{ flex: 1 }}>
                        <DateField
                          label="Expiry"
                          optional
                          value={rows[l._id]?.expiry ?? ''}
                          onChange={v => setRows(r => ({ ...r, [l._id]: { ...(r[l._id] ?? { qty: '', cost: '' }), expiry: v } }))}
                        />
                      </View>
                    </FieldRow>
                  ) : null}
                </View>
              ))}
              <TextField label="Delivery note / GRN ref" value={grnRef} onChangeText={setGrnRef} placeholder="e.g. DN-00123 (optional)" maxLength={60} />
              <View style={styles.recvTotal}>
                <Text style={styles.recvTotalLbl}>{withVat ? 'Value received incl. VAT' : 'Value received'}</Text>
                <Text style={styles.recvTotalVal}>{fmtKES(receiveTotal)}</Text>
              </View>
              {withVat && receiveVat > 0 ? <Text style={styles.recvVat}>Includes VAT you can claim back: {fmtKES(receiveVat)}</Text> : null}
              <View style={styles.sheetActions}>
                <Button title="Back" variant="outline" flex disabled={acting} onPress={() => setRecvOpen(false)} />
                <Button title="Review and receive" variant="approve" flex loading={acting} onPress={submitReceive} />
              </View>
            </ScrollView>
            <SheetFoot />
          </View>
        </KeyboardAvoidingView>
        {/* inside the receive sheet: iOS shows a modal over a modal only when it is drawn inside it */}
        {serialLine ? (() => {
          const l = openLines.find(x => x._id === serialLine);
          const want = toNum(rows[serialLine]?.qty ?? '');
          const pid = String(l?.product?._id ?? '');
          const p = prods.rows.find(x => x._id === pid);
          return (
            <SerialSheet mode="enter" title={l?.product?.name ?? 'Serial numbers'} subtitle={`Scan the ${want} unit${want === 1 ? '' : 's'} arriving`}
              value={rows[serialLine]?.serials ?? []} target={want}
              incoming product={pid || undefined} kind={serialKindOf(p)} codes={{ barcode: p?.barcode, sku: p?.sku }}
              onClose={() => setSerialLine(null)}
              onDone={list => { setRows(r => ({ ...r, [serialLine]: { ...(r[serialLine] ?? { qty: '', cost: '' }), serials: list } })); setSerialLine(null); }} />
          );
        })() : null}
      </Modal>
    </Screen>
  );
}

const { color, space, radius } = theme;
const styles = StyleSheet.create({
  scroll:    { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  count:     { fontSize: 12, color: color.textMuted, fontVariant: ['tabular-nums'] },
  note:      { fontSize: 13.5, lineHeight: 20, color: color.textSecondary, paddingVertical: space.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.divider },
  noteLabel: { fontSize: 13, color: color.textMuted },

  backdrop:     { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)' },
  sheet:        { backgroundColor: color.surface, borderTopLeftRadius: radius.lg + 4, borderTopRightRadius: radius.lg + 4, maxHeight: '92%' },
  grip:         { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: color.border, marginTop: space.sm },
  sheetHead:    { flexDirection: 'row', alignItems: 'center', paddingLeft: space.lg, paddingRight: space.sm },
  sheetBody:    { paddingHorizontal: space.lg, paddingBottom: space.xxl + 8, gap: space.md },
  sheetActions: { flexDirection: 'row', gap: space.sm },
  help:         { fontSize: 12.5, lineHeight: 18, color: color.textMuted },
  recvLine:     { gap: space.sm, paddingBottom: space.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.divider },
  recvName:     { fontSize: 14, fontWeight: '600', color: color.text },
  recvSub:      { fontSize: 12, fontWeight: '400', color: color.textMuted },
  totals:       { paddingHorizontal: space.lg, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.divider },
  recvValue:    { fontSize: 12, color: color.textMuted, textAlign: 'right' },
  recvValueAmt: { fontSize: 13, fontWeight: '700', color: color.text, fontVariant: ['tabular-nums'] },
  recvVat:      { fontSize: 12, color: color.textMuted, marginTop: -space.sm },
  recvTotal:    { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: space.xs },
  recvTotalLbl: { fontSize: 13, color: color.textSecondary },
  recvTotalVal: { fontSize: 16, fontWeight: '700', color: color.text, fontVariant: ['tabular-nums'] },
});
