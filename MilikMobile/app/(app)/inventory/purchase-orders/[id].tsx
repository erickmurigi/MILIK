import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, RefreshControl, KeyboardAvoidingView, Platform } from 'react-native';
import Modal from '../../../../components/milik/Modal';
import { useLocalSearchParams } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import {
  Screen, SummaryHeader, Section, KeyValue, ListRow, RowSeparator, ActionBar, Button, IconButton, TextField, FieldRow, ErrorState, theme,
  SheetFoot,
} from '../../../../components/milik';
import { useApprovals } from '../../../../hooks/useApprovals';
import { cleanDecimal, fmtDate, fmtDateTime, fmtKES } from '../../../../utils/pmsFormat';
import {
  PO_STATUS, canCancelPO, canReceivePO, canSendPO, fmtQty, invError, markSentBody,
  nameOf, outstanding, receiveBody, round2, toNum, userName, type POLine, type PurchaseOrder,
} from '../../../../utils/inventory';
import { milikAlert } from '../../../../components/milik/dialog';

type Row = { qty: string; cost: string };

export default function PurchaseOrderDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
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

  // ── actions ──────────────────────────────────────────────────────────────────
  const openReceive = () => {
    if (!openLines.length) { milikAlert('Nothing to receive', 'Every line has already been received.'); return; }
    const init: Record<string, Row> = {};
    openLines.forEach(l => { init[l._id] = { qty: String(outstanding(l)), cost: String(l.unitCost ?? 0) }; });
    setRows(init); setGrnRef(''); setRecvOpen(true);
  };

  const receiveTotal = round2(openLines.reduce((s, l) => s + toNum(rows[l._id]?.qty ?? '') * toNum(rows[l._id]?.cost ?? ''), 0));

  const submitReceive = () => {
    if (actingRef.current) return;
    const entries = openLines.map(l => ({ line: l, qty: toNum(rows[l._id]?.qty ?? ''), unitCost: toNum(rows[l._id]?.cost ?? '') }));
    const over = entries.find(e => e.qty > outstanding(e.line) + 1e-9);
    if (over) {
      milikAlert('Too many', `${nameOf(over.line.product) || 'A line'}: only ${fmtQty(outstanding(over.line))} still outstanding.`);
      return;
    }
    const body = receiveBody(
      entries.map(e => ({ lineId: e.line._id, qty: e.qty, unitCost: e.unitCost })),
      grnRef,
    );
    if (!body.lines.length) { milikAlert('Nothing to receive', 'Enter a quantity above zero for at least one line.'); return; }
    const units = body.lines.reduce((s, l) => s + l.qtyReceived, 0);
    milikAlert(
      'Receive goods',
      `Receive ${fmtQty(units)} unit${units !== 1 ? 's' : ''} across ${body.lines.length} line${body.lines.length !== 1 ? 's' : ''} into ${nameOf(po.location) || 'the receiving location'}?\n\nThis adds stock, sets each product's cost to the unit cost entered and posts to the accounts.`,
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
  const showActions = canRecv || canSend || canCancel;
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
                  subtitle={`${line.product?.sku ? `${line.product.sku} · ` : ''}${fmtQty(line.qtyOrdered)}${uom ? ` ${uom}` : ''} @ ${fmtKES(line.unitCost)}`}
                  meta={`${fmtQty(line.qtyReceived)} of ${fmtQty(line.qtyOrdered)} received`}
                  amount={fmtKES(line.totalCost)}
                  status={full ? 'received' : partial ? 'partial' : undefined}
                  statusLabel={full ? 'Received' : partial ? 'Partial' : undefined}
                  statusTone={full ? 'success' : 'warning'}
                />
              </View>
            );
          })}
        </Section>

        {receipts.length > 0 ? (
          <Section title="Goods received" right={<Text style={styles.count}>{receipts.length}</Text>} padded={false}>
            {receipts.map((r, i) => {
              const units = (r.lines ?? []).reduce((s, l) => s + Number(l.qty || 0), 0);
              const value = (r.lines ?? []).reduce((s, l) => s + Number(l.qty || 0) * Number(l.unitCost || 0), 0);
              const cancelled = r.status === 'cancelled';
              return (
                <View key={r._id}>
                  {i > 0 ? <RowSeparator /> : null}
                  <ListRow
                    overline={r.grnRef || undefined}
                    title={fmtDateTime(r.receivedAt)}
                    subtitle={`${fmtQty(units)} unit${units !== 1 ? 's' : ''}${cancelled && r.cancelReason ? ` · ${r.cancelReason}` : ''}`}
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
              <Text style={styles.help}>Quantities start at what is still outstanding. Lower them for a partial delivery; the rest stays open.</Text>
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
                      label="Unit cost"
                      prefix="KES"
                      keyboardType="decimal-pad"
                      value={rows[l._id]?.cost ?? ''}
                      onChangeText={t => setRows(r => ({ ...r, [l._id]: { ...(r[l._id] ?? { qty: '' }), cost: cleanDecimal(t) } }))}
                      placeholder="0.00"
                      containerStyle={{ flex: 1 }}
                    />
                  </FieldRow>
                </View>
              ))}
              <TextField label="Delivery note / GRN ref" value={grnRef} onChangeText={setGrnRef} placeholder="e.g. DN-00123 (optional)" maxLength={60} />
              <View style={styles.recvTotal}>
                <Text style={styles.recvTotalLbl}>Value received</Text>
                <Text style={styles.recvTotalVal}>{fmtKES(receiveTotal)}</Text>
              </View>
              <View style={styles.sheetActions}>
                <Button title="Back" variant="outline" flex disabled={acting} onPress={() => setRecvOpen(false)} />
                <Button title="Review and receive" variant="approve" flex loading={acting} onPress={submitReceive} />
              </View>
            </ScrollView>
            <SheetFoot />
          </View>
        </KeyboardAvoidingView>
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
  recvTotal:    { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: space.xs },
  recvTotalLbl: { fontSize: 13, color: color.textSecondary },
  recvTotalVal: { fontSize: 16, fontWeight: '700', color: color.text, fontVariant: ['tabular-nums'] },
});
